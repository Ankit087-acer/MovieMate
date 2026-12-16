const { redisCache } = require('./redisCache');

const TMDB_BASE_URL = 'https://api.themoviedb.org/3';
const inFlightRequests = new Map();

/**
 * Determine optimal Redis TTL (in seconds) based on TMDB endpoint volatility.
 */
const getCacheTTL = (tmdbPath = '') => {
    const clean = tmdbPath.replace(/^\/+/, '');
    if (clean.startsWith('genre/') || clean.startsWith('configuration/')) {
        return 86400; // 24 hours for static genres/languages
    }
    if (clean.startsWith('search/')) {
        return 300; // 5 minutes for search queries
    }
    if (
        clean.startsWith('discover/') ||
        clean.startsWith('trending/') ||
        clean.endsWith('/popular') ||
        clean.endsWith('/top_rated') ||
        clean.endsWith('/now_playing') ||
        clean.endsWith('/upcoming')
    ) {
        return 900; // 15 minutes for discovery & popular lists
    }
    if (/^(movie|tv)\/\d+/.test(clean)) {
        return 3600; // 1 hour for movie/tv details, credits, providers
    }
    return 600; // 10 minutes default
};

const buildCacheKey = (tmdbPath, params = {}) => {
    const cleanPath = String(tmdbPath || '').replace(/^\/+/, '');
    const entries = Object.entries(params)
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .sort(([a], [b]) => a.localeCompare(b));
    const qs = new URLSearchParams(entries).toString();
    return qs ? `tmdb:${cleanPath}?${qs}` : `tmdb:${cleanPath}`;
};

/**
 * Fetch TMDB data with Redis caching and concurrent in-flight request coalescing.
 */
const fetchTMDBWithCache = async (tmdbPath, params = {}, options = {}) => {
    const cleanPath = String(tmdbPath || '').replace(/^\/+/, '');
    const cacheKey = buildCacheKey(cleanPath, params);
    const ttl = options.ttl || getCacheTTL(cleanPath);

    if (!options.bypassCache) {
        const cached = await redisCache.get(cacheKey);
        if (cached !== null) {
            return {
                data: cached,
                cacheStatus: 'HIT',
                ttl,
                cacheKey
            };
        }
    }

    if (inFlightRequests.has(cacheKey)) {
        const data = await inFlightRequests.get(cacheKey);
        return {
            data,
            cacheStatus: 'HIT',
            ttl,
            cacheKey
        };
    }

    const requestPromise = (async () => {
        if (!process.env.TMDB_API_TOKEN) {
            const error = new Error('TMDB_API_TOKEN is not configured on the server.');
            error.status = 503;
            throw error;
        }

        const url = new URL(`${TMDB_BASE_URL}/${cleanPath}`);
        Object.entries(params).forEach(([key, value]) => {
            if (value !== undefined && value !== null && value !== '') {
                url.searchParams.set(key, String(value));
            }
        });

        const fetchImpl = options.fetchImpl || fetch;
        const response = await fetchImpl(url.toString(), {
            headers: {
                accept: 'application/json',
                Authorization: `Bearer ${process.env.TMDB_API_TOKEN}`
            }
        });

        if (!response.ok) {
            const error = new Error(`TMDB Error: ${response.status}`);
            error.status = response.status === 401 ? 503 : response.status;
            throw error;
        }

        const data = await response.json();
        await redisCache.set(cacheKey, data, ttl);
        return data;
    })();

    inFlightRequests.set(cacheKey, requestPromise);

    try {
        const data = await requestPromise;
        return {
            data,
            cacheStatus: 'MISS',
            ttl,
            cacheKey
        };
    } finally {
        inFlightRequests.delete(cacheKey);
    }
};

module.exports = {
    fetchTMDBWithCache,
    getCacheTTL,
    buildCacheKey
};
