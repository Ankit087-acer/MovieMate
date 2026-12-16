const net = require('net');
const tls = require('tls');

/**
 * Lightweight Redis client with RESP2 protocol support and automatic
 * in-memory LRU + TTL fallback when Redis is unavailable or unconfigured.
 */
class InMemoryStore {
    constructor(maxEntries = 2000) {
        this.maxEntries = maxEntries;
        this.store = new Map();
    }

    _purgeIfExpired(key, entry) {
        if (!entry) return true;
        if (entry.expiresAt && entry.expiresAt <= Date.now()) {
            this.store.delete(key);
            return true;
        }
        return false;
    }

    get(key) {
        const entry = this.store.get(key);
        if (this._purgeIfExpired(key, entry)) return null;
        // Refresh LRU position
        this.store.delete(key);
        this.store.set(key, entry);
        return entry.value;
    }

    set(key, value, ttlSeconds = 0) {
        if (this.store.has(key)) {
            this.store.delete(key);
        } else if (this.store.size >= this.maxEntries) {
            const oldestKey = this.store.keys().next().value;
            this.store.delete(oldestKey);
        }
        const expiresAt = ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0;
        this.store.set(key, { value, expiresAt });
    }

    del(key) {
        return this.store.delete(key) ? 1 : 0;
    }

    delPattern(pattern) {
        const regex = new RegExp(
            '^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$'
        );
        let removed = 0;
        for (const key of this.store.keys()) {
            if (regex.test(key)) {
                this.store.delete(key);
                removed++;
            }
        }
        return removed;
    }

    incrWithExpire(key, windowSeconds) {
        const existing = this.store.get(key);
        const now = Date.now();
        if (!existing || (existing.expiresAt && existing.expiresAt <= now)) {
            const expiresAt = now + windowSeconds * 1000;
            this.store.set(key, { value: '1', expiresAt });
            return { count: 1, ttlSeconds: windowSeconds };
        }
        const nextCount = Number(existing.value || 0) + 1;
        existing.value = String(nextCount);
        const remainingSeconds = Math.max(1, Math.ceil((existing.expiresAt - now) / 1000));
        return { count: nextCount, ttlSeconds: remainingSeconds };
    }

    size() {
        const now = Date.now();
        for (const [key, entry] of this.store.entries()) {
            if (entry.expiresAt && entry.expiresAt <= now) {
                this.store.delete(key);
            }
        }
        return this.store.size;
    }

    clear() {
        this.store.clear();
    }
}

class RespRedisClient {
    constructor(redisUrl) {
        this.redisUrl = redisUrl;
        this.socket = null;
        this.connected = false;
        this.connecting = null;
        this.buffer = Buffer.alloc(0);
        this.pending = [];
    }

    static encodeCommand(args) {
        let out = `*${args.length}\r\n`;
        for (const arg of args) {
            const str = String(arg);
            out += `$${Buffer.byteLength(str)}\r\n${str}\r\n`;
        }
        return out;
    }

    static parseResponse(buf) {
        if (!buf.length) return null;
        const type = String.fromCharCode(buf[0]);
        const lineEnd = buf.indexOf('\r\n');
        if (lineEnd === -1) return null;

        if (type === '+' || type === '-' || type === ':') {
            const payload = buf.slice(1, lineEnd).toString('utf8');
            const rest = buf.slice(lineEnd + 2);
            if (type === '-') {
                return { value: new Error(payload), isError: true, rest };
            }
            return { value: type === ':' ? Number(payload) : payload, rest };
        }

        if (type === '$') {
            const len = Number(buf.slice(1, lineEnd).toString('utf8'));
            if (len === -1) {
                return { value: null, rest: buf.slice(lineEnd + 2) };
            }
            const start = lineEnd + 2;
            const end = start + len;
            if (buf.length < end + 2) return null;
            return {
                value: buf.slice(start, end).toString('utf8'),
                rest: buf.slice(end + 2)
            };
        }

        if (type === '*') {
            const count = Number(buf.slice(1, lineEnd).toString('utf8'));
            if (count === -1) {
                return { value: null, rest: buf.slice(lineEnd + 2) };
            }
            let cursor = buf.slice(lineEnd + 2);
            const items = [];
            for (let i = 0; i < count; i++) {
                const parsed = RespRedisClient.parseResponse(cursor);
                if (!parsed) return null;
                if (parsed.isError) return parsed;
                items.push(parsed.value);
                cursor = parsed.rest;
            }
            return { value: items, rest: cursor };
        }

        return { value: new Error(`Unsupported RESP prefix: ${type}`), isError: true, rest: Buffer.alloc(0) };
    }

    async connect() {
        if (this.connected) return true;
        if (this.connecting) return this.connecting;

        this.connecting = new Promise((resolve, reject) => {
            let parsedUrl;
            try {
                parsedUrl = new URL(this.redisUrl);
            } catch (err) {
                this.connecting = null;
                return reject(err);
            }

            const isTls = parsedUrl.protocol === 'rediss:';
            const host = parsedUrl.hostname || '127.0.0.1';
            const port = Number(parsedUrl.port) || 6379;
            const password = decodeURIComponent(parsedUrl.password || '');
            const username = decodeURIComponent(parsedUrl.username || '');
            const dbIndex = parsedUrl.pathname && parsedUrl.pathname.length > 1
                ? Number(parsedUrl.pathname.slice(1))
                : 0;

            const socket = isTls
                ? tls.connect({ host, port, servername: host })
                : net.createConnection({ host, port });

            socket.setTimeout(3000);

            const cleanupPending = (err) => {
                while (this.pending.length) {
                    const { reject: rej } = this.pending.shift();
                    rej(err);
                }
            };

            socket.on('data', (chunk) => {
                this.buffer = Buffer.concat([this.buffer, chunk]);
                while (this.pending.length) {
                    const parsed = RespRedisClient.parseResponse(this.buffer);
                    if (!parsed) break;
                    this.buffer = parsed.rest;
                    const waiter = this.pending.shift();
                    if (parsed.isError) waiter.reject(parsed.value);
                    else waiter.resolve(parsed.value);
                }
            });

            socket.on('error', (err) => {
                this.connected = false;
                this.connecting = null;
                cleanupPending(err);
                reject(err);
            });

            socket.on('close', () => {
                this.connected = false;
                this.connecting = null;
                cleanupPending(new Error('Redis connection closed'));
            });

            socket.on('connect', async () => {
                this.socket = socket;
                this.connected = true;
                socket.setTimeout(0);
                try {
                    if (password) {
                        if (username) await this.command(['AUTH', username, password]);
                        else await this.command(['AUTH', password]);
                    }
                    if (Number.isInteger(dbIndex) && dbIndex > 0) {
                        await this.command(['SELECT', dbIndex]);
                    }
                    this.connecting = null;
                    resolve(true);
                } catch (authErr) {
                    this.close();
                    this.connecting = null;
                    reject(authErr);
                }
            });
        });

        return this.connecting;
    }

    command(args) {
        return new Promise((resolve, reject) => {
            if (!this.socket || !this.connected) {
                return reject(new Error('Redis socket is not connected'));
            }
            this.pending.push({ resolve, reject });
            this.socket.write(RespRedisClient.encodeCommand(args));
        });
    }

    close() {
        this.connected = false;
        if (this.socket) {
            this.socket.destroy();
            this.socket = null;
        }
    }
}

class RedisCacheService {
    constructor(options = {}) {
        this.redisUrl = options.redisUrl !== undefined
            ? options.redisUrl
            : this._resolveRedisUrl();
        this.memory = new InMemoryStore(options.maxEntries || 2000);
        this.client = this.redisUrl ? new RespRedisClient(this.redisUrl) : null;
        this.lastConnectAttempt = 0;
        this.reconnectCooldownMs = 15000;
        this.stats = {
            hits: 0,
            misses: 0,
            sets: 0,
            errors: 0
        };
    }

    _resolveRedisUrl() {
        if (process.env.NODE_ENV === 'test' && !process.env.REDIS_TEST_URL) {
            return '';
        }
        if (process.env.REDIS_URL) return process.env.REDIS_URL;
        if (process.env.REDIS_HOST) {
            const port = process.env.REDIS_PORT || '6379';
            const auth = process.env.REDIS_PASSWORD
                ? `:${encodeURIComponent(process.env.REDIS_PASSWORD)}@`
                : '';
            return `redis://${auth}${process.env.REDIS_HOST}:${port}`;
        }
        return '';
    }

    async _ensureRedis() {
        if (!this.client) return false;
        if (this.client.connected) return true;
        const now = Date.now();
        if (now - this.lastConnectAttempt < this.reconnectCooldownMs) {
            return false;
        }
        this.lastConnectAttempt = now;
        try {
            await this.client.connect();
            return true;
        } catch {
            return false;
        }
    }

    async get(key) {
        try {
            if (await this._ensureRedis()) {
                const raw = await this.client.command(['GET', key]);
                if (raw !== null) {
                    this.stats.hits++;
                    return JSON.parse(raw);
                }
                this.stats.misses++;
                return null;
            }
        } catch {
            this.stats.errors++;
        }

        const cached = this.memory.get(key);
        if (cached !== null) {
            this.stats.hits++;
            return JSON.parse(cached);
        }
        this.stats.misses++;
        return null;
    }

    async set(key, value, ttlSeconds = 600) {
        const serialized = JSON.stringify(value);
        try {
            if (await this._ensureRedis()) {
                if (ttlSeconds > 0) {
                    await this.client.command(['SET', key, serialized, 'EX', String(ttlSeconds)]);
                } else {
                    await this.client.command(['SET', key, serialized]);
                }
                this.stats.sets++;
                return true;
            }
        } catch {
            this.stats.errors++;
        }

        this.memory.set(key, serialized, ttlSeconds);
        this.stats.sets++;
        return true;
    }

    async del(key) {
        let removed = 0;
        try {
            if (await this._ensureRedis()) {
                removed = await this.client.command(['DEL', key]);
            }
        } catch {
            this.stats.errors++;
        }
        removed = Math.max(removed, this.memory.del(key));
        return removed;
    }

    async delPattern(pattern) {
        let removed = 0;
        try {
            if (await this._ensureRedis()) {
                const keys = await this.client.command(['KEYS', pattern]);
                if (Array.isArray(keys) && keys.length > 0) {
                    removed += await this.client.command(['DEL', ...keys]);
                }
            }
        } catch {
            this.stats.errors++;
        }
        removed = Math.max(removed, this.memory.delPattern(pattern));
        return removed;
    }

    async incrWithExpire(key, windowSeconds) {
        try {
            if (await this._ensureRedis()) {
                const count = await this.client.command(['INCR', key]);
                let ttl = await this.client.command(['TTL', key]);
                if (count === 1 || ttl < 0) {
                    await this.client.command(['EXPIRE', key, String(windowSeconds)]);
                    ttl = windowSeconds;
                }
                return { count: Number(count), ttlSeconds: Math.max(1, Number(ttl)) };
            }
        } catch {
            this.stats.errors++;
        }
        return this.memory.incrWithExpire(key, windowSeconds);
    }

    async healthCheck() {
        if (await this._ensureRedis()) {
            try {
                const pong = await this.client.command(['PING']);
                return { status: pong === 'PONG' ? 'healthy' : 'degraded', mode: 'redis', connected: true };
            } catch {
                this.stats.errors++;
            }
        }
        return {
            status: 'healthy',
            mode: 'in-memory-fallback',
            connected: false
        };
    }

    getHitRatio() {
        const total = this.stats.hits + this.stats.misses;
        if (total === 0) return 0;
        return Number(((this.stats.hits / total) * 100).toFixed(1));
    }

    getStats() {
        return {
            mode: this.client && this.client.connected ? 'redis' : 'in-memory-fallback',
            connected: Boolean(this.client && this.client.connected),
            hits: this.stats.hits,
            misses: this.stats.misses,
            sets: this.stats.sets,
            errors: this.stats.errors,
            hitRatio: this.getHitRatio(),
            memoryKeys: this.memory.size()
        };
    }

    resetStats() {
        this.stats = { hits: 0, misses: 0, sets: 0, errors: 0 };
        this.memory.clear();
    }

    close() {
        if (this.client) this.client.close();
    }
}

const redisCache = new RedisCacheService();

module.exports = {
    redisCache,
    RedisCacheService,
    InMemoryStore,
    RespRedisClient
};
