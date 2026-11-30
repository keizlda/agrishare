// A small in-memory cache for page data (per loader function), so returning
// to a page shows its last data at once while a fresh copy loads quietly,
// and hovering a menu link can start a page's load early. Cleared when
// anyone signs in or out (each account sees different records).
const entries = new Map(); // loader -> { data, at, promise }
const FRESH_MS = 15_000;

// The last data the loader returned (undefined: never loaded).
export const peek = (loader) => entries.get(loader)?.data;

// The loader's data: a load already on its way is shared (no duplicate
// request); `force` starts a new one.
export function fetchCached(loader, { force = false } = {}) {
  const entry = entries.get(loader);
  if (!force && entry?.promise) return entry.promise;
  const promise = loader().then(
    (data) => {
      entries.set(loader, { data, at: Date.now(), promise: null });
      return data;
    },
    (err) => {
      const cur = entries.get(loader);
      if (cur) cur.promise = null;
      throw err;
    },
  );
  entries.set(loader, { ...(entry ?? {}), promise });
  return promise;
}

// The loader's data if it's at most `maxAgeMs` old, otherwise a fresh load.
export function fetchFresh(loader, maxAgeMs) {
  const entry = entries.get(loader);
  if (entry?.data !== undefined && Date.now() - entry.at <= maxAgeMs) return Promise.resolve(entry.data);
  return fetchCached(loader);
}

// Start loading ahead (a menu link hovered) unless the data is fresh or on its way.
export function prefetch(loader) {
  const entry = entries.get(loader);
  if (entry?.promise || (entry && Date.now() - entry.at < FRESH_MS)) return;
  fetchCached(loader).catch(() => {});
}

// A page changed its list locally (after saving): keep the cache in step.
export function remember(loader, data) {
  const entry = entries.get(loader);
  entries.set(loader, { data, at: entry?.at ?? Date.now(), promise: entry?.promise ?? null });
}

export function clearDataCache() {
  entries.clear();
}
