const mongoose = require('mongoose');
const { redisCache } = require('../services/redisCache');
const { metricsService } = require('../services/metricsService');

const getMetrics = async (req, res) => {
    const cacheStats = redisCache.getStats();
    const payload = metricsService.getDashboardPayload(cacheStats);
    return res.status(200).json(payload);
};

const getPrometheusMetrics = async (req, res) => {
    const cacheStats = redisCache.getStats();
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return res.status(200).send(metricsService.getPrometheusText(cacheStats));
};

const getHealth = async (req, res) => {
    const redisHealth = await redisCache.healthCheck();
    const mongoStates = {
        0: 'disconnected',
        1: 'connected',
        2: 'connecting',
        3: 'disconnecting'
    };
    const mongoState = mongoStates[mongoose.connection.readyState] || 'unknown';

    let mlService = { configured: false, status: 'local-fallback' };
    if (process.env.ML_SERVICE_URL) {
        try {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 1500);
            const resp = await fetch(`${process.env.ML_SERVICE_URL.replace(/\/$/, '')}/health`, {
                signal: controller.signal
            });
            clearTimeout(timeout);
            mlService = {
                configured: true,
                status: resp.ok ? 'healthy' : `unhealthy (${resp.status})`
            };
        } catch (err) {
            mlService = {
                configured: true,
                status: 'unreachable',
                error: err.message
            };
        }
    }

    return res.status(200).json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        services: {
            redis: redisHealth,
            mongodb: mongoState,
            mlService
        }
    });
};

const flushTmdbCache = async (req, res) => {
    const clearedKeys = await redisCache.delPattern('tmdb:*');
    return res.status(200).json({
        success: true,
        clearedKeys,
        message: `Cleared ${clearedKeys} cached TMDB entries.`
    });
};

module.exports = {
    getMetrics,
    getPrometheusMetrics,
    getHealth,
    flushTmdbCache
};
