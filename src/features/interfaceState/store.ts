/**
 * The Interface_State_Store (design AD-9 "Read before first paint").
 *
 * This is the only module that touches `localStorage` for Interface_State.
 * `readInterfaceStateSync()` is called once from `src/main.tsx`, *before*
 * `createRoot(...).render(...)`, so the restored values are available to
 * resolve the very first style/paint rather than being applied in a
 * post-mount effect (which would mean one wrong frame followed by a
 * correction — the failure mode AD-9 rules out, R12 C6).
 *
 * The parsed state is cached in a module-level singleton: `localStorage` is
 * read at most once per session. Field writers below update the cache and
 * persist synchronously, so later readers (e.g. `App.tsx` in task 7.3) always
 * see the latest value without re-reading storage.
 */

import {
  type InterfaceState,
  type SectionId,
  DEFAULT_INTERFACE_STATE,
  clampSidebarWidth,
  parseInterfaceState,
} from './model'

/** Glossary: Interface_State_Store key, shared with design.md §"Storage keys". */
const STORAGE_KEY = 'bilo-interface-state'

/** Module-level singleton. `null` until the first read. */
let cached: InterfaceState | null = null

const readStorage = (): string | null => {
  try {
    return localStorage.getItem(STORAGE_KEY)
  } catch {
    // Storage can throw (disabled storage, privacy mode, quota). Treat as
    // absent so startup never raises (R12 C8).
    return null
  }
}

const writeStorage = (state: InterfaceState): void => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Persisting is best-effort; a write failure must not crash the app.
  }
}

/**
 * Reads, clamps, and (when needed) rewrites the Interface_State_Store, then
 * caches the result for the rest of the session. Safe to call more than
 * once — subsequent calls return the cached value without touching
 * `localStorage` again.
 *
 * Call this exactly once, before `createRoot(...).render(...)`, so the
 * first commit already reflects the restored state (R12 C5, C6).
 */
export const readInterfaceStateSync = (): InterfaceState => {
  if (cached !== null) {
    return cached
  }

  const { state, rewriteNeeded } = parseInterfaceState(readStorage())
  cached = state

  if (rewriteNeeded) {
    writeStorage(state)
  }

  return cached
}

/** Returns the cached state, reading it synchronously first if needed. */
const currentState = (): InterfaceState => cached ?? readInterfaceStateSync()

const persist = (next: InterfaceState): InterfaceState => {
  cached = next
  writeStorage(next)
  return next
}

/** Writes the Sidebar_Open_State (R12 C1). */
export const writeSidebarOpen = (open: boolean): InterfaceState =>
  persist({ ...currentState(), sidebarOpen: open })

/** Writes the Sidebar_Pinned_State (R12 C2). */
export const writeSidebarPinned = (pinned: boolean): InterfaceState =>
  persist({ ...currentState(), sidebarPinned: pinned })

/**
 * Writes the Sidebar_Width. Clamps out-of-range values rather than trusting
 * the caller, mirroring the store-level guarantee in R12 C7.
 */
export const writeSidebarWidth = (width: number): InterfaceState => {
  const { width: clamped } = clampSidebarWidth(width)
  return persist({ ...currentState(), sidebarWidth: clamped })
}

/** Writes the Section_Collapse_State (R12 C4, C9). */
export const writeCollapsedSectionIds = (ids: readonly SectionId[]): InterfaceState =>
  persist({ ...currentState(), collapsedSectionIds: ids })

/** Returns the current cached Interface_State without touching storage. */
export const getInterfaceState = (): InterfaceState => currentState()

/** Test-only escape hatch: resets the module singleton between test cases. */
export const __resetInterfaceStateCacheForTests = (): void => {
  cached = null
}

export { DEFAULT_INTERFACE_STATE }
