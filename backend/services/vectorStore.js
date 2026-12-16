const crypto = require('crypto');

const EMBEDDING_DIM = 128;

/**
 * Semantic concept clusters mapping natural-language intents, moods, and tropes
 * onto canonical latent dimensions so queries match by meaning beyond exact keywords.
 */
const SEMANTIC_CLUSTERS = {
    space_exploration: [
        'space', 'cosmos', 'galaxy', 'astronaut', 'planet', 'mars', 'interstellar',
        'universe', 'wormhole', 'orbit', 'rocket', 'starship', 'voyage', 'moon'
    ],
    alien_contact: [
        'alien', 'extraterrestrial', 'ufo', 'invasion', 'first contact', 'linguist',
        'spaceship', 'creature', 'otherworldly'
    ],
    time_manipulation: [
        'time travel', 'time loop', 'timeline', 'past', 'future', 'time machine',
        'time dilation', 'relativity', 'destiny', 'fate', 'alternate reality', 'century'
    ],
    ai_robotics: [
        'robot', 'android', 'ai', 'artificial intelligence', 'machine', 'cybernetic',
        'replicant', 'operating system', 'sentient', 'automation', 'cyberpunk', 'hacker', 'simulation'
    ],
    emotional_heartfelt: [
        'emotional', 'heartfelt', 'moving', 'tearjerker', 'cry', 'grief', 'loss',
        'bittersweet', 'heartwarming', 'touching', 'family', 'father', 'mother', 'friendship', 'soul'
    ],
    romance_love: [
        'love', 'romance', 'relationship', 'couple', 'heartbreak', 'breakup', 'soulmate',
        'falling in love', 'affection', 'passion'
    ],
    mind_bending_mystery: [
        'mind bending', 'mind-bending', 'twist', 'psychological', 'dream', 'subconscious',
        'reality', 'memory', 'illusion', 'surreal', 'mystery', 'whodunit', 'detective', 'puzzle', 'clue'
    ],
    heist_crime: [
        'heist', 'robbery', 'caper', 'con artist', 'thief', 'espionage', 'steal',
        'crime', 'criminal', 'gangster', 'prison', 'escape', 'bounty'
    ],
    horror_suspense: [
        'scary', 'horror', 'terrifying', 'supernatural', 'ghost', 'monster', 'paranoia',
        'haunted', 'creepy', 'thriller', 'suspense', 'psychological horror', 'dark'
    ],
    comedy_satire: [
        'funny', 'comedy', 'humorous', 'satire', 'hilarious', 'dark comedy', 'quirky',
        'whimsical', 'witty', 'laugh'
    ],
    survival_resilience: [
        'survival', 'survive', 'stranded', 'isolated', 'lonely', 'alone', 'apocalyptic',
        'wasteland', 'ruined', 'rescue', 'escape', 'hope', 'redemption', 'courage'
    ],
    music_art: [
        'music', 'musician', 'jazz', 'drummer', 'band', 'song', 'concert', 'art', 'obsessed', 'ambition'
    ],
    fantasy_animation: [
        'anime', 'animated', 'animation', 'magic', 'magical', 'spirits', 'fantasy',
        'dragon', 'afterlife', 'dead', 'enchanted', 'ghibli'
    ],
    social_drama: [
        'class', 'wealth', 'inequality', 'society', 'political', 'true story', 'biography',
        'historical', 'justice', 'revenge', 'redemption', 'mentor', 'underdog', 'inspiring'
    ]
};

const STOP_WORDS = new Set([
    'a', 'an', 'and', 'are', 'about', 'as', 'at', 'based', 'be', 'but', 'by',
    'can', 'do', 'for', 'from', 'have', 'he', 'her', 'his', 'how', 'i', 'in',
    'into', 'is', 'it', 'its', 'like', 'me', 'movie', 'movies', 'film', 'films',
    'my', 'of', 'on', 'or', 'out', 'she', 'so', 'some', 'story', 'that', 'the',
    'their', 'them', 'there', 'they', 'this', 'to', 'up', 'very', 'want', 'watch',
    'what', 'when', 'where', 'which', 'who', 'with', 'would', 'you', 'your'
]);

const tokenize = (value = '') =>
    String(value).toLowerCase().match(/[a-z0-9]+/g) || [];

const stemToken = (token) => {
    if (token.length <= 3) return token;
    return token
        .replace(/(ing|edly|ed|ies|es|s|ly|ment|tion|ness)$/, (m) => (m === 'ies' ? 'y' : ''))
        || token;
};

/**
 * Deterministic feature hashing projection into a dense L2-normalized embedding vector.
 * Combines semantic cluster concepts, stemmed unigrams, and word bigrams.
 */
const hashFeatureIndex = (feature) => {
    const digest = crypto.createHash('sha256').update(feature).digest();
    const index = digest.readUInt32BE(0) % EMBEDDING_DIM;
    const sign = (digest[4] & 1) === 0 ? 1 : -1;
    return { index, sign };
};

const normalizeVector = (vec) => {
    let sumSq = 0;
    for (let i = 0; i < vec.length; i++) {
        sumSq += vec[i] * vec[i];
    }
    const mag = Math.sqrt(sumSq);
    if (!mag) return vec;
    for (let i = 0; i < vec.length; i++) {
        vec[i] = vec[i] / mag;
    }
    return vec;
};

const extractMatchedClusters = (text) => {
    const normalized = String(text || '').toLowerCase();
    const tokens = new Set(tokenize(normalized));
    const stemmed = new Set([...tokens].map(stemToken));
    const matches = [];

    for (const [clusterName, terms] of Object.entries(SEMANTIC_CLUSTERS)) {
        let hits = 0;
        for (const term of terms) {
            if (term.includes(' ')) {
                if (normalized.includes(term)) hits += 1.5;
            } else if (tokens.has(term) || stemmed.has(stemToken(term))) {
                hits += 1;
            }
        }
        if (hits > 0) {
            matches.push({ clusterName, weight: Math.min(2.5, hits) });
        }
    }
    return matches;
};

const buildTextEmbedding = (text, options = {}) => {
    const vec = new Float64Array(EMBEDDING_DIM);
    const boost = options.weight || 1;
    const rawText = String(text || '').trim();
    if (!rawText) return vec;

    // 1. Semantic cluster projection (first 32 dedicated/hashed semantic features, high weight)
    const clusters = extractMatchedClusters(rawText);
    for (const { clusterName, weight } of clusters) {
        for (let k = 0; k < 3; k++) {
            const { index, sign } = hashFeatureIndex(`cluster:${clusterName}:${k}`);
            vec[index] += sign * weight * 2.2 * boost;
        }
    }

    // 2. Filtered unigram & stemmed token features
    const tokens = tokenize(rawText).filter((t) => !STOP_WORDS.has(t));
    for (const token of tokens) {
        const stem = stemToken(token);
        const f1 = hashFeatureIndex(`tok:${token}`);
        vec[f1.index] += f1.sign * 1.0 * boost;
        if (stem !== token) {
            const f2 = hashFeatureIndex(`stem:${stem}`);
            vec[f2.index] += f2.sign * 0.8 * boost;
        }
    }

    // 3. Bigrams for phrase context (e.g., "time travel", "lonely robot")
    for (let i = 0; i < tokens.length - 1; i++) {
        const bigram = `${tokens[i]}_${tokens[i + 1]}`;
        const f = hashFeatureIndex(`bi:${bigram}`);
        vec[f.index] += f.sign * 1.35 * boost;
    }

    return normalizeVector(vec);
};

const buildMovieEmbedding = (movie, genreNames = []) => {
    const title = movie.title || movie.name || '';
    const overview = movie.overview || '';
    const genresText = genreNames.join(' ');
    const keywordsText = Array.isArray(movie.keywords) ? movie.keywords.join(' ') : '';

    const titleVec = buildTextEmbedding(title, { weight: 1.3 });
    const genreVec = buildTextEmbedding(genresText, { weight: 1.4 });
    const overviewVec = buildTextEmbedding(`${overview} ${keywordsText}`, { weight: 1.8 });

    const combined = new Float64Array(EMBEDDING_DIM);
    for (let i = 0; i < EMBEDDING_DIM; i++) {
        combined[i] = titleVec[i] * 0.25 + genreVec[i] * 0.25 + overviewVec[i] * 0.5;
    }
    return normalizeVector(combined);
};

const cosineSimilarity = (vecA, vecB) => {
    if (!vecA || !vecB || vecA.length !== vecB.length) return 0;
    let dot = 0;
    let magA = 0;
    let magB = 0;
    for (let i = 0; i < vecA.length; i++) {
        dot += vecA[i] * vecB[i];
        magA += vecA[i] * vecA[i];
        magB += vecB[i] * vecB[i];
    }
    if (!magA || !magB) return 0;
    return dot / (Math.sqrt(magA) * Math.sqrt(magB));
};

/**
 * Vector Store supporting in-memory dense cosine index + optional PostgreSQL pgvector backend.
 */
class VectorStore {
    constructor() {
        this.vectors = new Map(); // id -> { movie, embedding, genres, updatedAt }
        this.pgVectorInitialized = false;
    }

    upsertMovies(movies = [], genresById = new Map()) {
        let count = 0;
        for (const movie of movies) {
            if (!movie || !movie.id) continue;
            const genreNames = Array.isArray(movie.genres)
                ? movie.genres.map((g) => g.name || g).filter(Boolean)
                : (movie.genre_ids || []).map((id) => genresById.get(id)).filter(Boolean);
            const embedding = buildMovieEmbedding(movie, genreNames);
            this.vectors.set(Number(movie.id), {
                movie,
                genres: genreNames,
                embedding,
                updatedAt: Date.now()
            });
            count++;
        }
        return count;
    }

    async syncToPgVector(movies = [], genresById = new Map()) {
        if (process.env.PGVECTOR_ENABLED !== 'true') return false;
        try {
            const prisma = require('../prisma/prisma');
            if (!this.pgVectorInitialized) {
                await prisma.$executeRawUnsafe('CREATE EXTENSION IF NOT EXISTS vector');
                await prisma.$executeRawUnsafe(`
                    CREATE TABLE IF NOT EXISTS movie_embeddings (
                        movie_id INTEGER PRIMARY KEY,
                        title TEXT NOT NULL,
                        overview TEXT,
                        genres TEXT[],
                        embedding vector(${EMBEDDING_DIM}),
                        updated_at TIMESTAMPTZ DEFAULT NOW()
                    )
                `);
                this.pgVectorInitialized = true;
            }

            for (const movie of movies) {
                if (!movie || !movie.id) continue;
                const genreNames = (movie.genre_ids || []).map((id) => genresById.get(id)).filter(Boolean);
                const embedding = buildMovieEmbedding(movie, genreNames);
                const vectorLiteral = `[${Array.from(embedding).map((v) => v.toFixed(6)).join(',')}]`;
                await prisma.$executeRawUnsafe(
                    `INSERT INTO movie_embeddings (movie_id, title, overview, genres, embedding, updated_at)
                     VALUES ($1, $2, $3, $4, $5::vector, NOW())
                     ON CONFLICT (movie_id) DO UPDATE SET
                       title = EXCLUDED.title,
                       overview = EXCLUDED.overview,
                       genres = EXCLUDED.genres,
                       embedding = EXCLUDED.embedding,
                       updated_at = NOW()`,
                    Number(movie.id),
                    movie.title || movie.name || '',
                    movie.overview || '',
                    genreNames,
                    vectorLiteral
                );
            }
            return true;
        } catch (err) {
            console.warn('pgvector sync skipped:', err.message);
            return false;
        }
    }

    async queryPgVector(queryEmbedding, limit = 20) {
        if (process.env.PGVECTOR_ENABLED !== 'true') return null;
        try {
            const prisma = require('../prisma/prisma');
            const vectorLiteral = `[${Array.from(queryEmbedding).map((v) => v.toFixed(6)).join(',')}]`;
            const rows = await prisma.$queryRawUnsafe(
                `SELECT movie_id, title, overview, genres,
                        1 - (embedding <=> $1::vector) AS similarity
                 FROM movie_embeddings
                 ORDER BY embedding <=> $1::vector
                 LIMIT $2`,
                vectorLiteral,
                limit
            );
            return rows;
        } catch {
            return null;
        }
    }

    searchByVector(queryText, limit = 20, candidateFilterIds = null) {
        const queryEmbedding = buildTextEmbedding(queryText, { weight: 1.5 });
        const queryClusters = extractMatchedClusters(queryText);
        const queryTokens = new Set(
            tokenize(queryText).filter((t) => !STOP_WORDS.has(t)).map(stemToken)
        );

        const scored = [];
        for (const [id, entry] of this.vectors.entries()) {
            if (candidateFilterIds && !candidateFilterIds.has(id)) continue;
            const vectorSim = Math.max(0, cosineSimilarity(queryEmbedding, entry.embedding));

            // Semantic cluster alignment bonus
            const movieText = `${entry.movie.title || ''} ${entry.movie.overview || ''} ${entry.genres.join(' ')} ${(entry.movie.keywords || []).join(' ')}`;
            const movieClusters = new Map(
                extractMatchedClusters(movieText).map((c) => [c.clusterName, c.weight])
            );
            let clusterBonus = 0;
            if (queryClusters.length > 0) {
                let matched = 0;
                for (const qc of queryClusters) {
                    if (movieClusters.has(qc.clusterName)) {
                        matched += Math.min(1, movieClusters.get(qc.clusterName) / 1.5);
                    }
                }
                clusterBonus = matched / queryClusters.length;
            }

            // Stemmed lexical bonus
            const movieTokens = new Set(tokenize(movieText).map(stemToken));
            let lexicalHits = 0;
            for (const qt of queryTokens) {
                if (movieTokens.has(qt)) lexicalHits++;
            }
            const lexicalBonus = queryTokens.size > 0 ? lexicalHits / queryTokens.size : 0;

            const combinedScore = vectorSim * 0.58 + clusterBonus * 0.27 + lexicalBonus * 0.15;
            const relevance = Math.min(99, Math.round(combinedScore * 135));

            if (relevance > 12) {
                scored.push({
                    movie: entry.movie,
                    genres: entry.genres,
                    vectorSimilarity: Number(vectorSim.toFixed(4)),
                    relevance
                });
            }
        }

        return scored
            .sort((a, b) => b.relevance - a.relevance || (b.movie.popularity || 0) - (a.movie.popularity || 0))
            .slice(0, limit);
    }

    size() {
        return this.vectors.size;
    }
}

const vectorStore = new VectorStore();

module.exports = {
    EMBEDDING_DIM,
    SEMANTIC_CLUSTERS,
    STOP_WORDS,
    tokenize,
    stemToken,
    extractMatchedClusters,
    buildTextEmbedding,
    buildMovieEmbedding,
    cosineSimilarity,
    VectorStore,
    vectorStore
};
