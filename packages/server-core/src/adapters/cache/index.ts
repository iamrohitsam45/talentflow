import type { Redis } from 'ioredis';

export interface CacheAdapter {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  increment(key: string): Promise<number>;
}
export class RedisCache implements CacheAdapter {
  constructor(private readonly redis: Redis) {}
  async get<T>(key: string) {
    const v = await this.redis.get(`cache:${key}`);
    return v ? (JSON.parse(v) as T) : null;
  }
  async set(key: string, value: unknown, ttl: number) {
    await this.redis.set(`cache:${key}`, JSON.stringify(value), 'EX', ttl);
  }
  increment(key: string) {
    return this.redis.incr(`cache:${key}`);
  }
}
export class MemoryCache implements CacheAdapter {
  private readonly store = new Map<string, { value: string; expires: number }>();
  async get<T>(key: string) {
    const hit = this.store.get(key);
    return hit && hit.expires > Date.now() ? (JSON.parse(hit.value) as T) : null;
  }
  async set(key: string, value: unknown, ttl: number) {
    this.store.set(key, { value: JSON.stringify(value), expires: Date.now() + ttl * 1000 });
  }
  async increment(key: string) {
    const next = ((await this.get<number>(key)) ?? 0) + 1;
    this.store.set(key, { value: String(next), expires: Infinity });
    return next;
  }
}
