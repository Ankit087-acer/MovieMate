const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const { RedisCacheService, RespRedisClient } = require('../../services/redisCache');
const { MetricsService } = require('../../services/metricsService');
const { createRateLimiter } = require('../../middleware/rateLimiter');
const { fetchTMDBWithCache, getCacheTTL, buildCacheKey } = require('../../services/tmdbService');
const registerWatchParty = require('../../socket/watchParty');
const { CURATED_MOVIES } = require('../../data/curatedMovies');
const {
    scoreSemanticMatch,
    semanticSearchMovies,
    buildUserTasteProfile,
    generateHybridRecommendations
} = require('../../services/movieIntelligence');

const GENRES_MAP = new Map([
    [12, 'Adventure'],
    [16, 'Animation'],
    [18, 'Drama'],
    [28, 'Action'],
    [35, 'Comedy'],
    [53, 'Thriller'],
    [80, 'Crime'],
    [878, 'Science Fiction'],
    [9648, 'Mystery'],
    [10402, 'Music'],
    [10749, 'Romance'],
    [10751, 'Family']
]);

describe('1. Redis Caching + Performance Monitoring + Rate Limiting', () => {
    it('tracks cache hits, misses, hit ratio, TTL expiration, and pattern deletes', async () => {
        const cache = new RedisCacheService({ redisUrl: '' });
        assert.equal(await cache.get('tmdb:missing'), null);

        await cache.set('tmdb:movie/popular?page=1', { results: [{ id: 1 }] }, 60);
        await cache.set('tmdb:movie/27205', { id: 27205 }, 60);

        const hit = await cache.get('tmdb:movie/popular?page=1');
        assert.deepEqual(hit, { results: [{ id: 1 }] });

        const stats = cache.getStats();
        assert.equal(stats.hits, 1);
        assert.equal(stats.misses, 1);
        assert.equal(stats.hitRatio, 50);

        const removed = await cache.delPattern('tmdb:movie/*');
        assert.equal(removed, 2);
        assert.equal(await cache.get('tmdb:movie/27205'), null);
    });

    it('supports real TCP RESP2 Redis protocol communication', async () => {
        const store = new Map();
        const server = net.createServer((socket) => {
            let buf = '';
            socket.on('data', (chunk) => {
                buf += chunk.toString('utf8');
                while (buf.includes('\r\n')) {
                    const lines = buf.split('\r\n');
                    if (!lines[0].startsWith('*')) break;
                    const count = Number(lines[0].slice(1));
                    if (lines.length < 1 + count * 2 + 1) break;
                    const args = [];
                    for (let i = 0; i < count; i++) {
                        args.push(lines[2 + i * 2]);
                    }
                    buf = lines.slice(1 + count * 2).join('\r\n');
                    const cmd = args[0].toUpperCase();
                    if (cmd === 'PING') socket.write('+PONG\r\n');
                    else if (cmd === 'SET') {
                        store.set(args[1], args[2]);
                        socket.write('+OK\r\n');
                    } else if (cmd === 'GET') {
                        const val = store.get(args[1]);
                        socket.write(val !== undefined ? `$${Buffer.byteLength(val)}\r\n${val}\r\n` : '$-1\r\n');
                    } else if (cmd === 'INCR') {
                        const next = Number(store.get(args[1]) || 0) + 1;
                        store.set(args[1], String(next));
                        socket.write(`:${next}\r\n`);
                    } else if (cmd === 'TTL') {
                        socket.write(':60\r\n');
                    } else if (cmd === 'EXPIRE') {
                        socket.write(':1\r\n');
                    } else {
                        socket.write('+OK\r\n');
                    }
                }
            });
        });

        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const { port } = server.address();
        const cache = new RedisCacheService({ redisUrl: `redis://127.0.0.1:${port}` });

        try {
            const health = await cache.healthCheck();
            assert.equal(health.mode, 'redis');
            assert.equal(health.connected, true);

            await cache.set('tmdb:test', { ok: true }, 60);
            const val = await cache.get('tmdb:test');
            assert.deepEqual(val, { ok: true });

            const rl = await cache.incrWithExpire('ratelimit:test', 60);
            assert.equal(rl.count, 1);
        } finally {
            cache.close();
            await new Promise((resolve) => server.close(resolve));
        }
    });

    it('computes smart TTLs, deterministic cache keys, and coalesces concurrent TMDB misses', async () => {
        assert.equal(getCacheTTL('genre/movie/list'), 86400);
        assert.equal(getCacheTTL('search/movie'), 300);
        assert.equal(getCacheTTL('movie/popular'), 900);
        assert.equal(getCacheTTL('movie/27205'), 3600);

        assert.equal(
            buildCacheKey('/movie/popular', { page: 2, language: 'en-US' }),
            'tmdb:movie/popular?language=en-US&page=2'
        );

        process.env.TMDB_API_TOKEN = 'test-token';
        let fetchCount = 0;
        const mockFetch = async () => {
            fetchCount++;
            await new Promise((r) => setTimeout(r, 20));
            return {
                ok: true,
                status: 200,
                json: async () => ({ id: 999001, title: 'Cached Movie' })
            };
        };

        const [first, second] = await Promise.all([
            fetchTMDBWithCache('movie/999001', {}, { fetchImpl: mockFetch, bypassCache: true }),
            fetchTMDBWithCache('movie/999001', {}, { fetchImpl: mockFetch, bypassCache: false })
        ]);

        assert.equal(fetchCount, 1);
        assert.equal(first.data.title, 'Cached Movie');
        assert.equal(second.data.title, 'Cached Movie');

        const third = await fetchTMDBWithCache('movie/999001', {}, { fetchImpl: mockFetch });
        assert.equal(third.cacheStatus, 'HIT');
        assert.equal(fetchCount, 1);
    });

    it('tracks API response latency, error rate, Prometheus format, and enforces rate limits', async () => {
        const metrics = new MetricsService({ bucketMs: 10 });
        metrics.recordRequest({ method: 'GET', path: '/api/tmdb/movie/popular', statusCode: 200, durationMs: 15 });
        metrics.recordRequest({ method: 'GET', path: '/api/tmdb/movie/999', statusCode: 404, durationMs: 45 });

        const payload = metrics.getDashboardPayload({ hits: 8, misses: 2, mode: 'redis', connected: true });
        assert.equal(payload.metrics.totalRequests, 2);
        assert.equal(payload.metrics.avgResponseTime, 30);
        assert.equal(payload.metrics.errorRate, 50);
        assert.equal(payload.cacheHitRatio, '80.0');
        assert.equal(payload.details.p95ResponseTime, 45);

        const prom = metrics.getPrometheusText({ hits: 8, misses: 2 });
        assert.match(prom, /moviemate_http_requests_total 2/);
        assert.match(prom, /moviemate_redis_cache_hits_total 8/);

        // Test rate limiter middleware
        const limiter = createRateLimiter({ windowSeconds: 60, maxRequests: 2, keyPrefix: 'test-rl' });
        const makeReqRes = () => {
            const headers = {};
            let statusCode = 200;
            let body = null;
            return {
                req: { method: 'GET', headers: {}, ip: '10.0.0.1' },
                res: {
                    setHeader: (k, v) => { headers[k] = v; },
                    status: (code) => {
                        statusCode = code;
                        return { json: (obj) => { body = obj; } };
                    }
                },
                getResult: () => ({ headers, statusCode, body })
            };
        };

        let nextCalls = 0;
        const r1 = makeReqRes();
        await limiter(r1.req, r1.res, () => { nextCalls++; });
        const r2 = makeReqRes();
        await limiter(r2.req, r2.res, () => { nextCalls++; });
        const r3 = makeReqRes();
        await limiter(r3.req, r3.res, () => { nextCalls++; });

        assert.equal(nextCalls, 2);
        assert.equal(r3.getResult().statusCode, 429);
        assert.ok(r3.getResult().headers['Retry-After']);
    });
});

describe('2. Real-Time Watch Party Socket Handlers', () => {
    const createMockSocket = (id) => {
        const handlers = {};
        const emittedToRoom = [];
        const emittedSelf = [];
        return {
            id,
            data: {},
            handlers,
            emittedToRoom,
            emittedSelf,
            joined: new Set(),
            on: (ev, fn) => { handlers[ev] = fn; },
            join: (room) => { },
            leave: (room) => { },
            emit: (ev, payload) => { emittedSelf.push({ ev, payload }); },
            to: (room) => ({
                emit: (ev, payload) => { emittedToRoom.push({ room, ev, payload }); }
            })
        };
    };

    it('creates private rooms, syncs play/pause/seek, replays chat history, and transfers host', () => {
        const broadcasts = [];
        const io = {
            to: (room) => ({
                emit: (ev, payload) => { broadcasts.push({ room, ev, payload }); }
            })
        };

        const host = createMockSocket('host-1');
        const friend = createMockSocket('friend-1');
        const outsider = createMockSocket('outsider-1');
        registerWatchParty(io, host);
        registerWatchParty(io, friend);
        registerWatchParty(io, outsider);

        let createAck;
        host.handlers['create-room']({ hostName: 'Alice', videoUrl: 'https://example.com/film.mp4' }, (res) => {
            createAck = res;
        });
        assert.equal(createAck.success, true);
        assert.equal(createAck.users.length, 1);

        host.handlers['send-message']({ roomCode: createAck.roomCode, message: 'Welcome!' });
        assert.equal(broadcasts[0].ev, 'receive-message');
        assert.equal(broadcasts[0].payload.userName, 'Alice');

        let joinAck;
        friend.handlers['join-room']({ roomCode: createAck.roomCode, userName: 'Bob' }, (res) => {
            joinAck = res;
        });
        assert.equal(joinAck.success, true);
        assert.equal(joinAck.users.length, 2);
        assert.equal(joinAck.messages.length, 1);

        friend.handlers['sync-video']({ roomCode: createAck.roomCode, action: 'play', currentTime: 120 });
        assert.equal(friend.emittedToRoom.some((e) => e.ev === 'video-synced' && e.payload.action === 'play'), true);

        let syncAck;
        friend.handlers['request-sync']({ roomCode: createAck.roomCode }, (res) => { syncAck = res; });
        assert.equal(syncAck.success, true);
        assert.equal(syncAck.videoState.action, 'play');

        // Outsider cannot control room
        outsider.handlers['sync-video']({ roomCode: createAck.roomCode, action: 'pause', currentTime: 0 });
        assert.equal(outsider.emittedToRoom.length, 0);

        // Host leaves -> Bob becomes host
        host.handlers['leave-room']();
        const leftBroadcast = broadcasts.find((b) => b.ev === 'user-left');
        assert.equal(leftBroadcast.payload.users[0].name, 'Bob');
        assert.equal(leftBroadcast.payload.users[0].isHost, true);
    });
});

describe('3. AI Semantic Movie Search (Embeddings & Vector Search)', () => {
    it('finds movies by meaning and context beyond exact keyword matching', () => {
        const robotResults = semanticSearchMovies(
            'a lonely robot cleaning up a ruined earth falls in love',
            CURATED_MOVIES,
            GENRES_MAP,
            5
        );
        assert.ok(robotResults.length > 0);
        assert.equal(robotResults[0].title, 'WALL-E');

        const dreamResults = semanticSearchMovies(
            'stealing corporate secrets inside dreams and subconscious',
            CURATED_MOVIES,
            GENRES_MAP,
            5
        );
        assert.ok(dreamResults.length > 0);
        assert.equal(dreamResults[0].title, 'Inception');

        const score = scoreSemanticMatch('time travel emotional father', CURATED_MOVIES[9], ['Drama', 'Romance']);
        assert.ok(score > 20);
        assert.equal(scoreSemanticMatch('movies about the', { title: 'Test' }), 0);
    });
});

describe('4. Smart Movie Intelligence Engine (Hybrid + Taste Shift + Explainability)', () => {
    it('tracks changing movie tastes, computes hybrid scores, and explains recommendations', () => {
        const now = Date.now();
        const daysAgo = (d) => new Date(now - d * 24 * 60 * 60 * 1000).toISOString();

        // Older history: Comedy/Family, Recent history/favorites: Sci-Fi/Mystery
        const library = [
            { movieId: 120467, title: 'The Grand Budapest Hotel', category: 'history', updatedAt: daysAgo(90) },
            { movieId: 14160, title: 'Up', category: 'history', updatedAt: daysAgo(75) },
            { movieId: 27205, title: 'Inception', category: 'favorites', updatedAt: daysAgo(3) },
            { movieId: 329865, title: 'Arrival', category: 'favorites', updatedAt: daysAgo(2) }
        ];
        const notes = [
            { mediaId: 27205, title: 'Inception', rating: 9, isFavorite: true, updatedAt: daysAgo(3) }
        ];
        const reviews = [
            { mediaId: 329865, title: 'Arrival', rating: 5, content: 'Incredible sci-fi', updatedAt: daysAgo(2) }
        ];

        const seedDetails = new Map(CURATED_MOVIES.map((m) => [m.id, m]));
        const profile = buildUserTasteProfile({
            library,
            notes,
            reviews,
            seedDetails,
            genresById: GENRES_MAP,
            now
        });

        assert.ok(profile.tasteShift.risingGenres.some((g) => g.name === 'Science Fiction'));
        assert.match(profile.tasteShift.summary, /Science Fiction/);

        const collaborativeCounts = new Map([
            [157336, 9], // Interstellar
            [335984, 5]  // Blade Runner 2049
        ]);

        const recs = generateHybridRecommendations({
            userProfile: profile,
            candidateMovies: CURATED_MOVIES,
            collaborativeCounts,
            genresById: GENRES_MAP,
            limit: 10
        });

        assert.ok(recs.length > 0);
        // Should not recommend already seen movies
        assert.equal(recs.some((r) => r.id === 27205 || r.id === 329865), false);
        // Interstellar should rank very high due to Sci-Fi shift + content similarity + collaborative signal
        assert.ok(recs.slice(0, 3).some((r) => r.title === 'Interstellar'));
        assert.ok(recs[0].reason.length > 10);
        assert.ok(recs[0].matchScore >= 35 && recs[0].matchScore <= 99);
    });
});
