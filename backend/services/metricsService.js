/**
 * Real-time API Performance & Observability Metrics Service.
 * Tracks request volume, latency percentiles, error rate, rate limits,
 * and sliding time-series history for the Monitoring Dashboard & Prometheus.
 */
class MetricsService {
    constructor(options = {}) {
        this.maxDurations = options.maxDurations || 500;
        this.maxHistoryPoints = options.maxHistoryPoints || 20;
        this.bucketMs = options.bucketMs || 2000;
        this.reset();
    }

    reset() {
        this.startedAt = Date.now();
        this.totalRequests = 0;
        this.errorRequests = 0;
        this.serverErrors = 0;
        this.rateLimited = 0;
        this.totalDurationMs = 0;
        this.minResponseTime = null;
        this.maxResponseTime = 0;
        this.recentDurations = [];
        this.endpoints = new Map();
        this.history = [];
        this.currentBucket = null;
    }

    _normalizePath(rawPath = '/') {
        const clean = String(rawPath).split('?')[0];
        return clean
            .replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/:id')
            .replace(/\/\d+(?=\/|$)/g, '/:id');
    }

    _formatTimeLabel(timestamp) {
        return new Date(timestamp).toTimeString().split(' ')[0];
    }

    _flushBucketIfNeeded(now = Date.now()) {
        if (!this.currentBucket) {
            this.currentBucket = {
                startedAt: now,
                requests: 0,
                latencySum: 0,
                errors: 0,
                rateLimited: 0
            };
            return;
        }

        if (now - this.currentBucket.startedAt >= this.bucketMs) {
            const avgLatency = this.currentBucket.requests > 0
                ? Math.round(this.currentBucket.latencySum / this.currentBucket.requests)
                : 0;
            this.history.push({
                time: this._formatTimeLabel(this.currentBucket.startedAt),
                requests: this.currentBucket.requests,
                totalRequests: this.totalRequests,
                latency: avgLatency,
                errors: this.currentBucket.errors,
                rateLimited: this.currentBucket.rateLimited
            });
            if (this.history.length > this.maxHistoryPoints) {
                this.history.shift();
            }
            this.currentBucket = {
                startedAt: now,
                requests: 0,
                latencySum: 0,
                errors: 0,
                rateLimited: 0
            };
        }
    }

    recordRequest({ method = 'GET', path = '/', statusCode = 200, durationMs = 0 }) {
        const now = Date.now();
        const duration = Math.max(0, Number(durationMs) || 0);
        this._flushBucketIfNeeded(now);

        this.totalRequests++;
        this.totalDurationMs += duration;
        this.minResponseTime = this.minResponseTime === null
            ? duration
            : Math.min(this.minResponseTime, duration);
        this.maxResponseTime = Math.max(this.maxResponseTime, duration);

        this.recentDurations.push(duration);
        if (this.recentDurations.length > this.maxDurations) {
            this.recentDurations.shift();
        }

        const isError = statusCode >= 400;
        if (isError) this.errorRequests++;
        if (statusCode >= 500) this.serverErrors++;

        this.currentBucket.requests++;
        this.currentBucket.latencySum += duration;
        if (isError) this.currentBucket.errors++;

        const routeKey = `${method.toUpperCase()} ${this._normalizePath(path)}`;
        const existing = this.endpoints.get(routeKey) || {
            route: routeKey,
            count: 0,
            totalLatencyMs: 0,
            errors: 0,
            lastStatus: statusCode
        };
        existing.count++;
        existing.totalLatencyMs += duration;
        if (isError) existing.errors++;
        existing.lastStatus = statusCode;
        this.endpoints.set(routeKey, existing);
    }

    recordRateLimited() {
        this._flushBucketIfNeeded(Date.now());
        this.rateLimited++;
        this.currentBucket.rateLimited++;
    }

    getPercentile(p) {
        if (this.recentDurations.length === 0) return 0;
        const sorted = [...this.recentDurations].sort((a, b) => a - b);
        const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
        return Math.round(sorted[index]);
    }

    getDashboardPayload(cacheStats = { hits: 0, misses: 0, hitRatio: 0, mode: 'in-memory-fallback', connected: false }) {
        this._flushBucketIfNeeded(Date.now());

        const avgResponseTime = this.totalRequests > 0
            ? Math.round(this.totalDurationMs / this.totalRequests)
            : 0;
        const errorRate = this.totalRequests > 0
            ? Number(((this.errorRequests / this.totalRequests) * 100).toFixed(2))
            : 0;

        const totalCacheRequests = (cacheStats.hits || 0) + (cacheStats.misses || 0);
        const cacheHitRatio = totalCacheRequests === 0
            ? '0.0'
            : ((cacheStats.hits / totalCacheRequests) * 100).toFixed(1);

        const activeHistory = [...this.history];
        if (this.currentBucket && this.currentBucket.requests > 0) {
            activeHistory.push({
                time: this._formatTimeLabel(this.currentBucket.startedAt),
                requests: this.currentBucket.requests,
                totalRequests: this.totalRequests,
                latency: Math.round(this.currentBucket.latencySum / this.currentBucket.requests),
                errors: this.currentBucket.errors,
                rateLimited: this.currentBucket.rateLimited
            });
        }

        const topEndpoints = [...this.endpoints.values()]
            .sort((a, b) => b.count - a.count)
            .slice(0, 15)
            .map((ep) => ({
                route: ep.route,
                count: ep.count,
                avgLatencyMs: Math.round(ep.totalLatencyMs / ep.count),
                errors: ep.errors,
                lastStatus: ep.lastStatus
            }));

        return {
            metrics: {
                totalRequests: this.totalRequests,
                avgResponseTime,
                errorRate,
                cacheHits: cacheStats.hits || 0,
                cacheMisses: cacheStats.misses || 0,
                rateLimited: this.rateLimited
            },
            cacheHitRatio,
            history: activeHistory.slice(-this.maxHistoryPoints),
            details: {
                p95ResponseTime: this.getPercentile(95),
                minResponseTime: this.minResponseTime === null ? 0 : Math.round(this.minResponseTime),
                maxResponseTime: Math.round(this.maxResponseTime),
                serverErrors: this.serverErrors,
                uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
                redis: cacheStats,
                endpoints: topEndpoints
            }
        };
    }

    getPrometheusText(cacheStats = { hits: 0, misses: 0 }) {
        const avg = this.totalRequests > 0 ? this.totalDurationMs / this.totalRequests : 0;
        return [
            '# HELP moviemate_http_requests_total Total HTTP API requests processed',
            '# TYPE moviemate_http_requests_total counter',
            `moviemate_http_requests_total ${this.totalRequests}`,
            '# HELP moviemate_http_errors_total Total HTTP 4xx/5xx responses',
            '# TYPE moviemate_http_errors_total counter',
            `moviemate_http_errors_total ${this.errorRequests}`,
            '# HELP moviemate_http_request_duration_ms_avg Average API response latency in ms',
            '# TYPE moviemate_http_request_duration_ms_avg gauge',
            `moviemate_http_request_duration_ms_avg ${avg.toFixed(2)}`,
            '# HELP moviemate_http_request_duration_ms_p95 95th percentile API response latency in ms',
            '# TYPE moviemate_http_request_duration_ms_p95 gauge',
            `moviemate_http_request_duration_ms_p95 ${this.getPercentile(95)}`,
            '# HELP moviemate_rate_limited_requests_total Requests rejected with HTTP 429',
            '# TYPE moviemate_rate_limited_requests_total counter',
            `moviemate_rate_limited_requests_total ${this.rateLimited}`,
            '# HELP moviemate_redis_cache_hits_total Total Redis cache hits',
            '# TYPE moviemate_redis_cache_hits_total counter',
            `moviemate_redis_cache_hits_total ${cacheStats.hits || 0}`,
            '# HELP moviemate_redis_cache_misses_total Total Redis cache misses',
            '# TYPE moviemate_redis_cache_misses_total counter',
            `moviemate_redis_cache_misses_total ${cacheStats.misses || 0}`,
            ''
        ].join('\n');
    }
}

const metricsService = new MetricsService();

module.exports = {
    metricsService,
    MetricsService
};
