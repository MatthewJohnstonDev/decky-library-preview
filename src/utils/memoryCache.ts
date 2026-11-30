export interface AsyncLruCacheOptions<V> {
  maxEntries: number;
  shouldCache?: (value: V) => boolean;
  getTtlMs?: (value: V) => number | null;
  now?: () => number;
}

interface CacheEntry<V> {
  value: V;
  expiresAt: number | null;
}

/**
 * In-memory LRU cache with optional per-value TTL, in-flight request deduplication,
 * and generation-safe invalidation so cleared or deleted in-flight fetches cannot
 * repopulate stale results.
 */
export class AsyncLruCache<K, V> {
  private readonly maxEntries: number;
  private readonly shouldCache: (value: V) => boolean;
  private readonly getTtlMs: (value: V) => number | null;
  private readonly now: () => number;

  private entries: Map<K, CacheEntry<V>> = new Map();
  private inflight: Map<K, Promise<V>> = new Map();
  private generation = 0;

  constructor(options: AsyncLruCacheOptions<V>) {
    this.maxEntries = Math.max(1, options.maxEntries);
    this.shouldCache = options.shouldCache ?? (() => true);
    this.getTtlMs = options.getTtlMs ?? (() => null);
    this.now = options.now ?? (() => Date.now());
  }

  get(key: K): V | undefined {
    const cached = this.entries.get(key);
    if (cached === undefined) {
      return undefined;
    }
    if (cached.expiresAt !== null && this.now() >= cached.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, cached);
    return cached.value;
  }

  getOrFetch(key: K, fetcher: () => Promise<V>): Promise<V> {
    const cached = this.get(key);
    if (cached !== undefined) {
      return Promise.resolve(cached);
    }

    const existing = this.inflight.get(key);
    if (existing !== undefined) {
      return existing;
    }

    const requestGeneration = this.generation;
    let promise!: Promise<V>;
    promise = fetcher()
      .then((value) => {
        if (
          this.generation === requestGeneration &&
          this.inflight.get(key) === promise &&
          this.shouldCache(value)
        ) {
          const ttlMs = this.getTtlMs(value);
          if (ttlMs === null || ttlMs > 0) {
            const expiresAt = ttlMs === null ? null : this.now() + ttlMs;
            this.setEntry(key, value, expiresAt);
          }
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, promise);
    return promise;
  }

  delete(key: K): void {
    this.entries.delete(key);
    this.inflight.delete(key);
  }

  clear(): void {
    this.generation += 1;
    this.entries.clear();
    this.inflight.clear();
  }

  get size(): number {
    return this.entries.size;
  }

  private setEntry(key: K, value: V, expiresAt: number | null): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    } else if (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey !== undefined) {
        this.entries.delete(oldestKey);
      }
    }
    this.entries.set(key, { value, expiresAt });
  }
}
