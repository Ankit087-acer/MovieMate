const {
    EMBEDDING_DIM,
    STOP_WORDS,
    tokenize,
    stemToken,
    extractMatchedClusters,
    buildMovieEmbedding,
    cosineSimilarity,
    VectorStore,
    vectorStore
} = require('./vectorStore');

const HALF_LIFE_DAYS = 30;

/**
 * Compute semantic match score (0-100) between a natural-language query and a movie.
 * Preserves backward compatibility while using dense semantic embeddings and concept matching.
 */
const scoreSemanticMatch = (query, movie, genreNames = []) => {
    const tokens = tokenize(query).filter((token) => !STOP_WORDS.has(token));
    const clusters = extractMatchedClusters(query);
    if (!tokens.length && !clusters.length) return 0;

    const store = new VectorStore();
    store.upsertMovies([{ ...movie, id: movie.id || 1, genres: genreNames }], new Map());
    const results = store.searchByVector(query, 1);
    if (!results.length) {
        // Fallback check for direct concept/token intersection
        const text = `${movie.title || movie.name || ''} ${movie.overview || ''} ${genreNames.join(' ')}`.toLowerCase();
        const textTokens = new Set(tokenize(text).map(stemToken));
        const hits = tokens.filter((t) => textTokens.has(stemToken(t))).length;
        return hits > 0 ? Math.min(95, Math.round((hits / tokens.length) * 65)) : 0;
    }
    return results[0].relevance;
};

/**
 * Search a pool of candidate movies using dense embeddings and vector similarity.
 */
const semanticSearchMovies = (query, candidateMovies = [], genresById = new Map(), limit = 20) => {
    const cleanQuery = String(query || '').trim();
    const meaningfulTokens = tokenize(cleanQuery).filter((t) => !STOP_WORDS.has(t));
    const clusters = extractMatchedClusters(cleanQuery);
    if (!meaningfulTokens.length && !clusters.length) return [];

    const localStore = new VectorStore();
    localStore.upsertMovies(candidateMovies, genresById);
    const matches = localStore.searchByVector(cleanQuery, limit);

    // Also update shared vector store asynchronously/incrementally
    vectorStore.upsertMovies(candidateMovies, genresById);

    return matches.map(({ movie, genres, vectorSimilarity, relevance }) => ({
        ...movie,
        genres,
        year: (movie.release_date || movie.first_air_date || '').slice(0, 4),
        poster: movie.poster_path
            ? `https://image.tmdb.org/t/p/w500${movie.poster_path}`
            : '',
        vectorSimilarity,
        relevance
    }));
};

const computeDecayWeight = (timestamp, now = Date.now()) => {
    if (!timestamp) return 0.7;
    const ms = new Date(timestamp).getTime();
    if (!Number.isFinite(ms)) return 0.7;
    const ageDays = Math.max(0, (now - ms) / (1000 * 60 * 60 * 24));
    return Math.exp((-Math.LN2 * ageDays) / HALF_LIFE_DAYS);
};

/**
 * Build a rich user preference profile from Library, Notes, and Reviews,
 * including temporal decay and changing-taste shift detection.
 */
const buildUserTasteProfile = ({
    library = [],
    notes = [],
    reviews = [],
    seedDetails = new Map(),
    genresById = new Map(),
    now = Date.now()
} = {}) => {
    const movieSignals = new Map();

    const addSignal = (movieId, { title, weight, timestamp, category, rating }) => {
        const id = Number(movieId);
        if (!Number.isFinite(id)) return;
        const decay = computeDecayWeight(timestamp, now);
        const existing = movieSignals.get(id) || {
            movieId: id,
            title: title || '',
            rawWeight: 0,
            decayedWeight: 0,
            latestAt: 0,
            categories: new Set(),
            ratings: []
        };
        existing.title = existing.title || title || '';
        existing.rawWeight += weight;
        existing.decayedWeight += weight * decay;
        const ts = timestamp ? new Date(timestamp).getTime() : 0;
        if (Number.isFinite(ts)) existing.latestAt = Math.max(existing.latestAt, ts);
        if (category) existing.categories.add(category);
        if (Number.isFinite(rating) && rating > 0) existing.ratings.push(rating);
        movieSignals.set(id, existing);
    };

    for (const item of library) {
        const baseWeight = item.category === 'favorites' ? 3.2 : item.category === 'history' ? 2.0 : 1.2;
        addSignal(item.movieId, {
            title: item.title,
            weight: baseWeight,
            timestamp: item.updatedAt || item.createdAt,
            category: item.category
        });
    }

    for (const note of notes) {
        const ratingBoost = note.rating ? (note.rating >= 7 ? 2.5 : note.rating >= 5 ? 1.0 : -1.0) : 1.0;
        const favBoost = note.isFavorite ? 2.0 : 0;
        addSignal(note.mediaId, {
            title: note.title,
            weight: Math.max(0.2, ratingBoost + favBoost),
            timestamp: note.updatedAt || note.createdAt,
            category: note.isFavorite ? 'favorites' : 'rated',
            rating: note.rating
        });
    }

    for (const review of reviews) {
        const normalized10 = Number(review.rating || 0) * 2;
        const weight = normalized10 >= 7 ? 2.4 : normalized10 >= 5 ? 1.0 : 0.3;
        addSignal(review.mediaId, {
            title: review.title,
            weight,
            timestamp: review.updatedAt || review.createdAt,
            category: 'reviewed',
            rating: normalized10
        });
    }

    const signalsList = [...movieSignals.values()].sort((a, b) => b.decayedWeight - a.decayedWeight);
    const seenIds = new Set(signalsList.map((s) => s.movieId));

    // Aggregate genre weights, embedding profile, and recent vs baseline comparison
    const genreWeights = new Map();
    const recentGenreShare = new Map();
    const olderGenreShare = new Map();
    const themeWeights = new Map();
    const seedByGenre = new Map();
    const userEmbedding = new Float64Array(EMBEDDING_DIM);

    const recentCutoffMs = now - 30 * 24 * 60 * 60 * 1000;
    let recentTotal = 0;
    let olderTotal = 0;

    for (const signal of signalsList) {
        const detail = seedDetails.get(signal.movieId);
        if (!detail) continue;

        const reverseGenreIds = new Map(
            [...genresById.entries()].map(([id, name]) => [String(name).toLowerCase(), id])
        );
        const movieGenres = Array.isArray(detail.genres) && detail.genres.length
            ? detail.genres.map((g) => (
                typeof g === 'string'
                    ? { id: reverseGenreIds.get(g.toLowerCase()), name: g }
                    : g
            )).filter((g) => g && g.id !== undefined)
            : (detail.genre_ids || []).map((id) => ({ id, name: genresById.get(id) })).filter((g) => g.name);
        const genreNames = movieGenres.map((g) => g.name).filter(Boolean);
        const movieVec = buildMovieEmbedding(detail, genreNames);

        for (let i = 0; i < EMBEDDING_DIM; i++) {
            userEmbedding[i] += movieVec[i] * signal.decayedWeight;
        }

        const isRecent = !signal.latestAt || signal.latestAt >= recentCutoffMs;

        for (const g of movieGenres) {
            genreWeights.set(g.id, (genreWeights.get(g.id) || 0) + signal.decayedWeight);
            if (!seedByGenre.has(g.id)) {
                seedByGenre.set(g.id, {
                    movieId: signal.movieId,
                    title: detail.title || signal.title,
                    categories: [...signal.categories]
                });
            }

            if (isRecent) {
                recentGenreShare.set(g.id, (recentGenreShare.get(g.id) || 0) + signal.rawWeight);
                recentTotal += signal.rawWeight;
            } else {
                olderGenreShare.set(g.id, (olderGenreShare.get(g.id) || 0) + signal.rawWeight);
                olderTotal += signal.rawWeight;
            }
        }

        const clusters = extractMatchedClusters(`${detail.title || ''} ${detail.overview || ''}`);
        for (const { clusterName, weight } of clusters) {
            themeWeights.set(clusterName, (themeWeights.get(clusterName) || 0) + weight * signal.decayedWeight);
        }
    }

    // Normalize userEmbedding
    let normSq = 0;
    for (let i = 0; i < EMBEDDING_DIM; i++) normSq += userEmbedding[i] * userEmbedding[i];
    const norm = Math.sqrt(normSq);
    if (norm > 0) {
        for (let i = 0; i < EMBEDDING_DIM; i++) userEmbedding[i] /= norm;
    }

    // Detect changing movie tastes (rising vs fading genres)
    const risingGenres = [];
    const fadingGenres = [];
    if (recentTotal > 0 && olderTotal > 0) {
        const allGenreIds = new Set([...recentGenreShare.keys(), ...olderGenreShare.keys()]);
        for (const gId of allGenreIds) {
            const rPct = (recentGenreShare.get(gId) || 0) / recentTotal;
            const oPct = (olderGenreShare.get(gId) || 0) / olderTotal;
            const delta = rPct - oPct;
            const name = genresById.get(gId) || `Genre ${gId}`;
            if (delta >= 0.08) {
                risingGenres.push({ id: gId, name, deltaPct: Math.round(delta * 100) });
            } else if (delta <= -0.08) {
                fadingGenres.push({ id: gId, name, deltaPct: Math.round(delta * 100) });
            }
        }
        risingGenres.sort((a, b) => b.deltaPct - a.deltaPct);
        fadingGenres.sort((a, b) => a.deltaPct - b.deltaPct);
    }

    const topGenres = [...genreWeights.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([id, weight]) => ({
            id,
            name: genresById.get(id) || `Genre ${id}`,
            weight: Number(weight.toFixed(2))
        }));

    const topThemes = [...themeWeights.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([theme, weight]) => ({
            theme: theme.replace(/_/g, ' '),
            weight: Number(weight.toFixed(2))
        }));

    let tasteShiftSummary = 'Your taste profile is currently steady across your library.';
    if (risingGenres.length > 0 && fadingGenres.length > 0) {
        tasteShiftSummary = `Trending toward ${risingGenres[0].name} (+${risingGenres[0].deltaPct}%) and away from ${fadingGenres[0].name}.`;
    } else if (risingGenres.length > 0) {
        tasteShiftSummary = `Growing recent interest in ${risingGenres.map((g) => g.name).slice(0, 2).join(' & ')}.`;
    } else if (signalsList.length === 0) {
        tasteShiftSummary = 'Add movies to your library, favorites, or ratings to track your evolving taste.';
    }

    return {
        seenIds,
        signalsList,
        genreWeights,
        seedByGenre,
        userEmbedding,
        hasEmbedding: norm > 0,
        topGenres,
        topThemes,
        tasteShift: {
            risingGenres: risingGenres.slice(0, 3),
            fadingGenres: fadingGenres.slice(0, 3),
            summary: tasteShiftSummary
        }
    };
};

/**
 * Hybrid Recommendation Engine combining:
 * 1. Content-Based dense embedding similarity + genre overlap
 * 2. Collaborative Filtering co-occurrence signals across peer users
 * 3. Quality / popularity prior + rising taste-shift boost
 * 4. Explainability & lightweight diversity re-ranking
 */
const generateHybridRecommendations = ({
    userProfile,
    candidateMovies = [],
    collaborativeCounts = new Map(),
    genresById = new Map(),
    limit = 20
} = {}) => {
    const genreTotal = [...userProfile.genreWeights.values()].reduce((sum, w) => sum + w, 0);
    const risingGenreIds = new Set((userProfile.tasteShift?.risingGenres || []).map((g) => g.id));
    const maxCollab = Math.max(1, ...[...collaborativeCounts.values()]);

    const scoredCandidates = candidateMovies
        .filter((movie) => movie && movie.id && !movie.adult && !userProfile.seenIds.has(Number(movie.id)))
        .map((movie) => {
            const movieGenres = movie.genre_ids || (movie.genres || []).map((g) => g.id);
            const genreNames = movieGenres.map((id) => genresById.get(id)).filter(Boolean);

            // 1. Content-Based Score (embedding cosine + genre overlap)
            const movieEmbedding = buildMovieEmbedding(movie, genreNames);
            const embeddingSim = userProfile.hasEmbedding
                ? Math.max(0, cosineSimilarity(userProfile.userEmbedding, movieEmbedding))
                : 0;
            const overlapWeight = movieGenres.reduce((sum, id) => sum + (userProfile.genreWeights.get(id) || 0), 0);
            const genreMatch = genreTotal ? Math.min(1, overlapWeight / (genreTotal * 0.6)) : 0;
            const contentScore = userProfile.hasEmbedding
                ? embeddingSim * 0.55 + genreMatch * 0.45
                : genreMatch;

            // 2. Collaborative Filtering Score
            const collabCount = collaborativeCounts.get(Number(movie.id)) || 0;
            const collaborativeScore = collabCount > 0 ? Math.min(1, collabCount / maxCollab) : 0;

            // 3. Quality & Popularity Prior
            const ratingScore = Math.min(Number(movie.vote_average || 0) / 10, 1);
            const popularityScore = Math.min(Number(movie.popularity || 0) / 120, 1);
            const priorScore = ratingScore * 0.7 + popularityScore * 0.3;

            // 4. Changing-taste alignment bonus
            const matchesRisingGenre = movieGenres.find((id) => risingGenreIds.has(id));
            const tasteShiftBoost = matchesRisingGenre ? 0.08 : 0;

            const rawHybrid = genreTotal > 0 || userProfile.hasEmbedding
                ? contentScore * 0.58 + collaborativeScore * 0.22 + priorScore * 0.20 + tasteShiftBoost
                : priorScore * 0.85 + collaborativeScore * 0.15;

            const matchScore = Math.min(99, Math.max(35, Math.round(rawHybrid * 100)));

            // Build grounded explanation
            const sortedMovieGenres = [...movieGenres].sort(
                (a, b) => (userProfile.genreWeights.get(b) || 0) - (userProfile.genreWeights.get(a) || 0)
            );
            const bestGenreId = sortedMovieGenres[0];
            const bestGenreName = genresById.get(bestGenreId);
            const seed = userProfile.seedByGenre.get(bestGenreId);

            let reason = 'Highly rated and trending pick while we learn your movie taste.';
            if (matchesRisingGenre && genresById.get(matchesRisingGenre)) {
                const risingName = genresById.get(matchesRisingGenre);
                reason = seed
                    ? `Matches your recent shift toward ${risingName} and connects with ${seed.title}.`
                    : `Matches your growing recent interest in ${risingName} movies.`;
            } else if (bestGenreName && seed) {
                const actionWord = seed.categories.includes('favorites')
                    ? 'favorited'
                    : seed.categories.includes('rated')
                        ? 'rated'
                        : seed.categories.includes('history')
                            ? 'watched'
                            : 'saved';
                reason = collaborativeScore > 0.35
                    ? `Because you ${actionWord} ${seed.title} (${bestGenreName}) and viewers with similar taste also loved it.`
                    : `Because you ${actionWord} ${seed.title} and enjoy ${bestGenreName} movies.`;
            } else if (collaborativeScore > 0.35) {
                reason = 'Popular among MovieMate viewers with similar watch history and ratings.';
            } else if (bestGenreName) {
                reason = `Matches your affinity for ${bestGenreName} storytelling.`;
            }

            return {
                ...movie,
                genres: genreNames,
                matchScore,
                reason,
                scoreBreakdown: {
                    content: Number(contentScore.toFixed(3)),
                    collaborative: Number(collaborativeScore.toFixed(3)),
                    prior: Number(priorScore.toFixed(3)),
                    tasteShiftBoost
                }
            };
        });

    // Diversity-aware greedy re-ranking so one primary genre doesn't monopolize all slots
    const sorted = scoredCandidates.sort((a, b) => b.matchScore - a.matchScore);
    const selected = [];
    const genreCounts = new Map();
    const deferred = [];

    for (const item of sorted) {
        const primaryGenre = (item.genre_ids || [])[0] || 'other';
        const seenCount = genreCounts.get(primaryGenre) || 0;
        if (seenCount < 4) {
            selected.push(item);
            genreCounts.set(primaryGenre, seenCount + 1);
        } else {
            deferred.push(item);
        }
        if (selected.length >= limit) break;
    }

    while (selected.length < limit && deferred.length > 0) {
        selected.push(deferred.shift());
    }

    return selected;
};

module.exports = {
    scoreSemanticMatch,
    semanticSearchMovies,
    buildUserTasteProfile,
    generateHybridRecommendations,
    computeDecayWeight
};
