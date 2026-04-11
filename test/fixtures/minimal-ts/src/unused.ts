/**
 * Internal helper functions — not exported, not part of public API.
 * Tests private visibility detection.
 */

interface InternalCache {
  entries: Map<string, unknown>;
  maxSize: number;
}

function createCache(maxSize: number): InternalCache {
  return {
    entries: new Map(),
    maxSize,
  };
}

function getCacheEntry(cache: InternalCache, key: string): unknown | undefined {
  return cache.entries.get(key);
}

function setCacheEntry(cache: InternalCache, key: string, value: unknown): void {
  if (cache.entries.size >= cache.maxSize) {
    // Evict oldest entry
    const firstKey = cache.entries.keys().next().value;
    if (firstKey !== undefined) {
      cache.entries.delete(firstKey);
    }
  }
  cache.entries.set(key, value);
}

// Module-level cache instance
const _defaultCache = createCache(1000);

function warmupCache(): void {
  // Pre-populate with common values
  setCacheEntry(_defaultCache, 'initialized', true);
}

warmupCache();
