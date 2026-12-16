const { metricsService } = require('../services/metricsService');

/**
 * Express middleware that tracks API response times (injects X-Response-Time header)
 * and records latency, status code, and error rates into MetricsService.
 */
const performanceMonitor = (req, res, next) => {
    if (req.method === 'OPTIONS') {
        return next();
    }

    const pathOnly = (req.originalUrl || req.url || '/').split('?')[0];
    // Avoid monitoring dashboard polling skewing live traffic telemetry
    if (pathOnly.startsWith('/api/monitoring')) {
        return next();
    }

    const startNs = process.hrtime.bigint();
    const originalWriteHead = res.writeHead;

    res.writeHead = function writeHeadWithTiming(...args) {
        const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        if (!res.headersSent) {
            res.setHeader('X-Response-Time', `${durationMs.toFixed(2)}ms`);
        }
        return originalWriteHead.apply(this, args);
    };

    res.on('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
        metricsService.recordRequest({
            method: req.method,
            path: pathOnly,
            statusCode: res.statusCode,
            durationMs
        });
    });

    return next();
};

module.exports = performanceMonitor;
