const crypto = require('crypto');
const Library = require('../models/Library');
const Note = require('../models/Note');
const Review = require('../models/Review');
const { fetchTMDBWithCache } = require('../services/tmdbService');
const { redisCache } = require('../services/redisCache');
const { CURATED_MOVIES } = require('../data/curatedMovies');
const { vectorStore } = require('../services/vectorStore');
const {
    semanticSearchMovies,
    buildUserTasteProfile,
    generateHybridRecommendations
} = require('../services/movieIntelligence');

const ML_SERVICE_TIMEOUT_MS = Number(process.env.ML_SERVICE_TIMEOUT_MS) || 4000;

const fetchTMDB = async (path, params = {}) => {
    const { data } = await fetchTMDBWithCache(path, params);
    return data;
};

const callPythonMLService = async (endpoint, payload) => {
    const baseUrl = process.env.ML_SERVICE_URL;
    if (!baseUrl) return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), ML_SERVICE_TIMEOUT_MS);
    try {
        const response = await fetch(`${baseUrl.replace(/\/$/, '')}${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: controller.signal
        });
        if (!response.ok) return null;
        return await response.json();
    } catch {
        return null;
    } finally {
        clearTimeout(timeout);
    }
};

const loadCandidateCatalog = async (query = '') => {
    const tmdbCalls = [
        fetchTMDB('genre/movie/list'),
        fetchTMDB('movie/popular', { page: 1 }),
        fetchTMDB('movie/popular', { page: 2 }),
        fetchTMDB('movie/top_rated', { page: 1 }),
        fetchTMDB('trending/movie/week')
    ];
    if (query) {
        tmdbCalls.unshift(fetchTMDB('search/movie', { query, include_adult: false, page: 1 }));
    }

    const settled = await Promise.allSettled(tmdbCalls);
    let idx = 0;
    const searchResults = query ? (settled[idx++]?.value?.results || []) : [];
    const genreList = settled[idx++]?.value?.genres || [];
    const popular1 = settled[idx++]?.value?.results || [];
    const popular2 = settled[idx++]?.value?.results || [];
    const topRated = settled[idx++]?.value?.results || [];
    const trending = settled[idx++]?.value?.results || [];

    // Fallback genre map if TMDB is unreachable or unconfigured
    const fallbackGenres = [
        [28, 'Action'], [12, 'Adventure'], [16, 'Animation'], [35, 'Comedy'],
        [80, 'Crime'], [99, 'Documentary'], [18, 'Drama'], [10751, 'Family'],
        [14, 'Fantasy'], [36, 'History'], [27, 'Horror'], [10402, 'Music'],
        [9648, 'Mystery'], [10749, 'Romance'], [878, 'Science Fiction'],
        [53, 'Thriller'], [10752, 'War'], [37, 'Western']
    ];
    const genresById = new Map(genreList.length ? genreList.map((g) => [g.id, g.name]) : fallbackGenres);

    const moviesById = new Map();
    for (const movie of [...CURATED_MOVIES, ...searchResults, ...trending, ...topRated, ...popular1, ...popular2]) {
        if (movie && movie.id && !movie.adult) {
            const existing = moviesById.get(movie.id);
            moviesById.set(movie.id, existing ? { ...movie, ...existing, keywords: existing.keywords || movie.keywords } : movie);
        }
    }

    const candidates = [...moviesById.values()];
    vectorStore.upsertMovies(candidates, genresById);
    // Optional pgvector sync (no-op unless PGVECTOR_ENABLED=true)
    vectorStore.syncToPgVector(candidates, genresById).catch(() => {});

    return { candidates, genresById };
};

const searchSemantically = async (req, res, next) => {
    try {
        const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
        if (query.length < 3 || query.length > 200) {
            return res.status(400).json({ message: 'Search text must be between 3 and 200 characters.' });
        }

        const cacheKey = `intel:semantic:${crypto.createHash('sha1').update(query.toLowerCase()).digest('hex')}`;
        const cached = await redisCache.get(cacheKey);
        if (cached) {
            res.setHeader('X-Cache', 'HIT');
            return res.json(cached);
        }

        const { candidates, genresById } = await loadCandidateCatalog(query);

        // Try Python FastAPI FAISS/Scikit-learn microservice first when configured
        const mlResponse = await callPythonMLService('/semantic-search', {
            query,
            limit: 20,
            movies: candidates.map((m) => ({
                ...m,
                genres: (m.genre_ids || []).map((id) => genresById.get(id)).filter(Boolean)
            }))
        });

        const results = mlResponse && Array.isArray(mlResponse.results) && mlResponse.results.length > 0
            ? mlResponse.results
            : semanticSearchMovies(query, candidates, genresById, 20);

        const payload = {
            query,
            engine: mlResponse ? 'fastapi-faiss' : 'vector-cosine',
            results
        };

        await redisCache.set(cacheKey, payload, 300);
        res.setHeader('X-Cache', 'MISS');
        return res.json(payload);
    } catch (error) {
        return next(error);
    }
};

const gatherUserSignalsAndPeers = async (userId) => {
    const [library, notes, reviews] = await Promise.all([
        Library.find({
            userId,
            category: { $in: ['history', 'favorites', 'watchlist'] }
        }).sort({ updatedAt: -1 }).limit(80).lean(),
        Note.find({ userId }).sort({ updatedAt: -1 }).limit(50).lean(),
        Review.find({ userId }).sort({ updatedAt: -1 }).limit(50).lean()
    ]);

    const seedMovieIds = [...new Set([
        ...library.map((i) => Number(i.movieId)),
        ...notes.map((i) => Number(i.mediaId)),
        ...reviews.map((i) => Number(i.mediaId))
    ])].slice(0, 15);

    // Collaborative filtering: find peer users who also saved/favorited at least one of the user's seeds
    const collaborativeCounts = new Map();
    if (seedMovieIds.length > 0) {
        const peerDocs = await Library.find({
            userId: { $ne: userId },
            movieId: { $in: seedMovieIds },
            category: { $in: ['favorites', 'history'] }
        }).select('userId').limit(100).lean();

        const peerUserIds = [...new Set(peerDocs.map((d) => String(d.userId)))].slice(0, 30);
        if (peerUserIds.length > 0) {
            const peerMovies = await Library.find({
                userId: { $in: peerUserIds },
                category: { $in: ['favorites', 'history'] }
            }).select('movieId category').limit(300).lean();

            for (const pm of peerMovies) {
                const mid = Number(pm.movieId);
                if (!seedMovieIds.includes(mid)) {
                    const weight = pm.category === 'favorites' ? 2 : 1;
                    collaborativeCounts.set(mid, (collaborativeCounts.get(mid) || 0) + weight);
                }
            }
        }
    }

    return { library, notes, reviews, seedMovieIds, collaborativeCounts };
};

const loadSeedDetails = async (seedMovieIds, candidates) => {
    const candidateMap = new Map(candidates.map((m) => [Number(m.id), m]));
    const seedDetails = new Map();

    await Promise.all(
        seedMovieIds.map(async (movieId) => {
            if (candidateMap.has(movieId)) {
                seedDetails.set(movieId, candidateMap.get(movieId));
                return;
            }
            try {
                const detail = await fetchTMDB(`movie/${movieId}`);
                seedDetails.set(movieId, detail);
            } catch {
                // Skip unresolvable seed ID
            }
        })
    );

    return seedDetails;
};

const getRecommendations = async (req, res, next) => {
    try {
        const cacheKey = `intel:recs:${req.user.id}`;
        const cached = await redisCache.get(cacheKey);
        if (cached) {
            res.setHeader('X-Cache', 'HIT');
            return res.json(cached);
        }

        const [{ library, notes, reviews, seedMovieIds, collaborativeCounts }, { candidates, genresById }] =
            await Promise.all([
                gatherUserSignalsAndPeers(req.user.id),
                loadCandidateCatalog()
            ]);

        const seedDetails = await loadSeedDetails(seedMovieIds, candidates);
        const userProfile = buildUserTasteProfile({
            library,
            notes,
            reviews,
            seedDetails,
            genresById
        });

        // Try Python FastAPI Scikit-learn recommender if configured
        const mlResponse = await callPythonMLService('/recommendations', {
            userId: String(req.user.id),
            library,
            notes,
            reviews,
            collaborativeCounts: Object.fromEntries(collaborativeCounts),
            seedDetails: Object.fromEntries(seedDetails),
            genres: Object.fromEntries(genresById),
            candidates
        });

        const recommendations = mlResponse && Array.isArray(mlResponse.recommendations)
            ? mlResponse.recommendations
            : generateHybridRecommendations({
                userProfile,
                candidateMovies: candidates,
                collaborativeCounts,
                genresById,
                limit: 20
            });

        const payload = {
            recommendations,
            tasteProfile: mlResponse?.tasteProfile || {
                topGenres: userProfile.topGenres,
                topThemes: userProfile.topThemes,
                tasteShift: userProfile.tasteShift
            }
        };

        await redisCache.set(cacheKey, payload, 120);
        res.setHeader('X-Cache', 'MISS');
        return res.json(payload);
    } catch (error) {
        return next(error);
    }
};

const getTasteProfile = async (req, res, next) => {
    try {
        const [{ library, notes, reviews, seedMovieIds }, { candidates, genresById }] = await Promise.all([
            gatherUserSignalsAndPeers(req.user.id),
            loadCandidateCatalog()
        ]);
        const seedDetails = await loadSeedDetails(seedMovieIds, candidates);
        const profile = buildUserTasteProfile({
            library,
            notes,
            reviews,
            seedDetails,
            genresById
        });

        return res.json({
            totalSignals: profile.signalsList.length,
            topGenres: profile.topGenres,
            topThemes: profile.topThemes,
            tasteShift: profile.tasteShift
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    searchSemantically,
    getRecommendations,
    getTasteProfile
};
