// Simple in-memory TTL cache shared across API routes (per server process).

interface Entry<T> {
  value: T;
  expires: number;
  storedAt: number;
}

// Shared on globalThis: Next.js bundles each route separately, so module-level state would not be shared.
const g = globalThis as unknown as { __fnoCache?: Map<string, Entry<unknown>> };
const store: Map<string, Entry<unknown>> = (g.__fnoCache ??= new Map());

export function cacheGet<T>(key: string): { value: T; age: number } | undefined {
  const e = store.get(key) as Entry<T> | undefined;
  if (!e) return undefined;
  if (Date.now() > e.expires) {
    store.delete(key);
    return undefined;
  }
  return { value: e.value, age: Date.now() - e.storedAt };
}

/** Return a stale value even past expiry (for fallback when upstream fails). */
export function cacheGetStale<T>(key: string): T | undefined {
  const e = store.get(key) as Entry<T> | undefined;
  return e?.value;
}

const MAX_ENTRIES = 1000;

export function cacheSet<T>(key: string, value: T, ttlMs: number): void {
  store.delete(key); // re-insert so Map order tracks recency
  store.set(key, { value, expires: Date.now() + ttlMs, storedAt: Date.now() });
  // Bound memory: evict the least recently written entries (Map iterates in insertion order).
  while (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export function cacheSize(): number {
  return store.size;
}

export const TTL = {
  chain: 20_000,
  expiries: 5 * 60_000,
  futures: 30_000,
  indices: 30_000,
  universe: 60_000,
  fiidii: 10 * 60_000,
  lots: 24 * 3600_000,
  banlist: 60 * 60_000,
  participants: 60 * 60_000,
  calendar: 30 * 60_000,
};
