import { useSyncExternalStore } from 'react'

/**
 * A tiny localStorage-backed store with synchronous reads and writes, for
 * state that both React components and the agent relay handler touch.
 * Synchronous `get()` matters: the relay handler answers one request before
 * the next arrives, and must see its own previous write even if React has
 * not re-rendered yet.
 */
export type PersistedStore<T> = {
  readonly get: () => T
  readonly set: (next: T) => void
  readonly update: (fn: (current: T) => T) => T
  readonly subscribe: (listener: () => void) => () => void
}

export const createPersistedStore = <T>(key: string, parse: (raw: unknown) => T): PersistedStore<T> => {
  const listeners = new Set<() => void>()
  let cache: T | undefined

  const read = (): T => {
    try {
      const raw = localStorage.getItem(key)
      return parse(raw === null ? undefined : JSON.parse(raw))
    } catch {
      return parse(undefined)
    }
  }

  const get = (): T => {
    if (cache === undefined) cache = read()
    return cache
  }

  const set = (next: T) => {
    cache = next
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Storage full or unavailable: keep the in-memory value for this session.
    }
    for (const listener of listeners) listener()
  }

  // Another window (or a sync pull) changed the value.
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (event) => {
      if (event.key !== key) return
      cache = undefined
      for (const listener of listeners) listener()
    })
  }

  return {
    get,
    set,
    update: (fn) => {
      const next = fn(get())
      set(next)
      return next
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export const usePersistedStore = <T>(store: PersistedStore<T>): T =>
  useSyncExternalStore(store.subscribe, store.get, store.get)
