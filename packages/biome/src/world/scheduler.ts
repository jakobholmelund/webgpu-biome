// Deterministic tile key helpers and LRU cache for multi-layer world streaming.

export type TileKey = string;

export function tileKey(tx: number, tz: number): TileKey {
  return `${tx},${tz}`;
}

export interface TileCacheStats {
  size: number;
  maxEntries: number;
  hits: number;
  misses: number;
  evictions: number;
}

/** Bounded LRU cache keyed by `(tx, tz)` with optional eviction disposal hook. */
export class LruTileCache<V> {
  private readonly map = new Map<TileKey, V>();
  private readonly maxEntries: number;
  private readonly onEvict?: (key: TileKey, value: V) => void;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxEntries: number, onEvict?: (key: TileKey, value: V) => void) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries));
    this.onEvict = onEvict;
  }

  has(key: TileKey): boolean {
    return this.map.has(key);
  }

  delete(key: TileKey): boolean {
    return this.map.delete(key);
  }

  get(key: TileKey): V | undefined {
    const val = this.map.get(key);
    if (val === undefined) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    // Refresh recency.
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: TileKey, value: V): V {
    if (this.map.has(key)) {
      const prev = this.map.get(key)!;
      this.map.delete(key);
      if (prev !== value) this.onEvict?.(key, prev);
    }
    this.map.set(key, value);
    this.evictOverflow();
    return value;
  }

  getOrCreate(key: TileKey, factory: () => V): V {
    const existing = this.get(key);
    if (existing !== undefined) return existing;
    const created = factory();
    this.map.set(key, created);
    this.evictOverflow();
    return created;
  }

  prune(keepPredicate: (key: TileKey, value: V) => boolean): number {
    let removed = 0;
    for (const [k, v] of this.map.entries()) {
      if (!keepPredicate(k, v)) {
        this.map.delete(k);
        this.onEvict?.(k, v);
        this.evictions++;
        removed++;
      }
    }
    return removed;
  }

  clear(): void {
    for (const [k, v] of this.map.entries()) {
      this.onEvict?.(k, v);
    }
    this.map.clear();
  }

  stats(): TileCacheStats {
    return {
      size: this.map.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }

  private evictOverflow(): void {
    while (this.map.size > this.maxEntries) {
      const oldest = this.map.entries().next();
      if (oldest.done) break;
      const [k, v] = oldest.value;
      this.map.delete(k);
      this.onEvict?.(k, v);
      this.evictions++;
    }
  }
}
