// Small localStorage cache. iTunes allows ~20 requests a minute, so every
// network read goes through here.

const PREFIX = 'aura:c:'

export async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const k = PREFIX + key
  try {
    const raw = localStorage.getItem(k)
    if (raw) {
      const { t, v } = JSON.parse(raw)
      if (Date.now() - t < ttlMs) return v as T
    }
  } catch {
    /* storage unavailable */
  }
  const inflight = pending.get(k)
  if (inflight) return inflight as Promise<T>
  const p = load().then((v) => {
    try {
      localStorage.setItem(k, JSON.stringify({ t: Date.now(), v }))
    } catch {
      pruneCache()
    }
    return v
  })
  pending.set(k, p)
  // Cleanup on success or failure; the caller handles the failure itself, so this
  // copy of it must not surface as an unhandled rejection.
  const done = () => void pending.delete(k)
  p.then(done, done)
  return p
}

const pending = new Map<string, Promise<unknown>>()

/** Storage is full: drop the oldest half of the cache, keeping recent lookups. */
function pruneCache() {
  try {
    const entries = Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX))
      .map((k) => {
        try {
          return { k, t: JSON.parse(localStorage.getItem(k) ?? '{}').t ?? 0 }
        } catch {
          return { k, t: 0 }
        }
      })
      .sort((a, b) => a.t - b.t)
    entries.slice(0, Math.ceil(entries.length / 2)).forEach(({ k }) => localStorage.removeItem(k))
  } catch {
    /* ignore */
  }
}

/** Rough size of cached catalog data, in bytes (strings are UTF-16). */
export function cacheSize() {
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX))
      .reduce((n, k) => n + (k.length + (localStorage.getItem(k)?.length ?? 0)) * 2, 0)
  } catch {
    return 0
  }
}

export const clearCache = pruneCache

/**
 * Save something that must not be lost (the library, history, sync bookkeeping).
 * If storage is full, make room by dropping cached lookups, which can be fetched
 * again, and try again. Returns false only if it still doesn't fit.
 */
export function storeSafely(key: string, value: string): boolean {
  for (let i = 0; i < 6; i++) {
    try {
      localStorage.setItem(key, value)
      return true
    } catch {
      const before = cacheSize()
      pruneCache()
      if (i > 0 && cacheSize() === before) break
    }
  }
  console.warn('[storage] full, could not save', key)
  return false
}

/** A persist storage (zustand) that writes through storeSafely. */
export function safeJSONStorage<T>() {
  return {
    getItem: (name: string) => {
      try {
        const raw = localStorage.getItem(name)
        return raw ? (JSON.parse(raw) as { state: T; version?: number }) : null
      } catch {
        return null
      }
    },
    setItem: (name: string, value: { state: T; version?: number }) => void storeSafely(name, JSON.stringify(value)),
    removeItem: (name: string) => localStorage.removeItem(name),
  }
}

export const HOUR = 60 * 60 * 1000
export const DAY = 24 * HOUR
