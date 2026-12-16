const { fetchTMDBWithCache } = require('../services/tmdbService');

const fetchFromTMDB = async (req, res, next) => {
    try {
        const tmdbPath = req.path.replace(/^\//, '');
        if (!tmdbPath) {
            return res.status(400).json({ message: 'TMDB endpoint path is required.' });
        }

        const bypassCache = req.query.refresh === 'true' || req.headers['x-cache-bypass'] === 'true';
        const queryParams = { ...req.query };
        delete queryParams.refresh;

        const { data, cacheStatus, ttl, cacheKey } = await fetchTMDBWithCache(
            tmdbPath,
            queryParams,
            { bypassCache }
        );

        res.setHeader('X-Cache', cacheStatus);
        res.setHeader('X-Cache-Key', cacheKey);
        res.setHeader('X-Cache-TTL', String(ttl));

        return res.status(200).json(data);
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    fetchFromTMDB
};
