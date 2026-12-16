const { redisCache } = require('../services/redisCache');
const { metricsService } = require('../services/metricsService');

const getClientIdentifier = (req) => {
    if (req.user && req.user.id) return `user:${req.user.id}`;
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
        return `ip:${forwarded.split(',')[0].trim()}`;
    }
    return `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
};

/**
 * Distributed Redis-backed rate limiter (with automatic in-memory fallback).
 */
const createRateLimiter = ({
    windowSeconds = 60,
    maxRequests = 120,
    keyPrefix = 'ratelimit:api',
    message = 'Too many requests, please slow down and try again shortly.',
    skip = null
} = {}) => {
    return async (req, res, next) => {
        if (req.method === 'OPTIONS') return next();
        if (typeof skip === 'function' && skip(req)) return next();

        const identifier = getClientIdentifier(req);
        const key = `${keyPrefix}:${identifier}`;

        try {
            const { count, ttlSeconds } = await redisCache.incrWithExpire(key, windowSeconds);
            const remaining = Math.max(0, maxRequests - count);
            const resetAt = Math.ceil(Date.now() / 1000) + ttlSeconds;

            res.setHeader('X-RateLimit-Limit', String(maxRequests));
            res.setHeader('X-RateLimit-Remaining', String(remaining));
            res.setHeader('X-RateLimit-Reset', String(resetAt));

            if (count > maxRequests) {
                metricsService.recordRateLimited();
                res.setHeader('Retry-After', String(ttlSeconds));
                return res.status(429).json({
                    success: false,
                    message,
                    retryAfter: ttlSeconds
                });
            }
        } catch {
            // Fail open if rate-limit backend encounters an unexpected error
        }

        return next();
    };
};

const apiRateLimiter = createRateLimiter({
    windowSeconds: Number(process.env.RATE_LIMIT_WINDOW_SEC) || 60,
    maxRequests: Number(process.env.RATE_LIMIT_MAX) || 120,
    keyPrefix: 'ratelimit:api',
    skip: (req) => {
        const url = req.originalUrl || req.url || '';
        return url.startsWith('/api/monitoring') || url === '/api/ping' || url === '/api/wakeup';
    }
});

const tmdbRateLimiter = createRateLimiter({
    windowSeconds: 60,
    maxRequests: Number(process.env.TMDB_RATE_LIMIT_MAX) || 90,
    keyPrefix: 'ratelimit:tmdb',
    message: 'TMDB proxy rate limit exceeded. Please wait before sending more movie requests.'
});

const authRateLimiter = createRateLimiter({
    windowSeconds: 60,
    maxRequests: Number(process.env.AUTH_RATE_LIMIT_MAX) || 25,
    keyPrefix: 'ratelimit:auth',
    message: 'Too many authentication attempts. Please wait a minute and try again.'
});

const intelligenceRateLimiter = createRateLimiter({
    windowSeconds: 60,
    maxRequests: Number(process.env.INTELLIGENCE_RATE_LIMIT_MAX) || 40,
    keyPrefix: 'ratelimit:intelligence',
    message: 'AI search and recommendation rate limit reached. Please try again shortly.'
});

module.exports = {
    createRateLimiter,
    apiRateLimiter,
    tmdbRateLimiter,
    authRateLimiter,
    intelligenceRateLimiter
};
