/**
 * Module-scope cache. Blunts repeated polling; imperfect across cold
 * starts, which is fine — it's not a correctness guarantee, just a damper.
 */

const DEFAULT_TTL_MS = 60_000;

interface Entry<T> {
  expiresAt: number;
  value: Promise<T>;
}

const store = new Map<string, Entry<unknown>>();

export async function cached<T>(key: string, fn: () => Promise<T>, ttlMs = DEFAULT_TTL_MS): Promise<T> {
  const now = Date.now();
  const hit = store.get(key) as Entry<T> | undefined;
  if (hit && hit.expiresAt > now) {
    return hit.value;
  }

  const value = fn().catch((err: unknown) => {
    store.delete(key);
    throw err;
  });

  store.set(key, { expiresAt: now + ttlMs, value });
  return value;
}
