import { useCallback, useMemo, useState } from 'react'
import { createEmptySection, type Section } from './model'

const STORAGE_KEY = 'bilo-sections-store'

const readFromStorage = (): Section[] => {
  const raw = localStorage.getItem(STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as Partial<Section>[]
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is Partial<Section> & { id: string; name: string } =>
        typeof item.id === 'string' && typeof item.name === 'string',
      )
      .map((item) => ({
        id: item.id,
        name: item.name,
        createdAt: item.createdAt ?? 0,
        showOnCalendar: item.showOnCalendar ?? false,
      }))
      .sort((a, b) => a.createdAt - b.createdAt)
  } catch {
    return []
  }
}

export const useSectionsStore = () => {
  const [sections, setSections] = useState<Section[]>(() => readFromStorage())

  // Functional updates, so two changes in one tick (for example an agent
  // creating a section right after the user renamed one) never overwrite
  // each other.
  const persist = useCallback((fn: (current: Section[]) => Section[]) => {
    setSections((current) => {
      const next = fn(current)
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      return next
    })
  }, [])

  const createSection = useCallback(
    (name: string) => {
      const section = createEmptySection(name)
      persist((current) => [...current, section])
      return section
    },
    [persist],
  )

  /** Adds a fully formed section (used by the agent relay). Replaces one with the same id. */
  const addSection = useCallback(
    (section: Section) => persist((current) => [...current.filter((s) => s.id !== section.id), section]),
    [persist],
  )

  const renameSection = useCallback(
    (id: string, name: string) => {
      persist((current) => current.map((s) => (s.id === id ? { ...s, name: name.trim() || s.name } : s)))
    },
    [persist],
  )

  const removeSection = useCallback(
    (id: string) => {
      persist((current) => current.filter((s) => s.id !== id))
    },
    [persist],
  )

  const toggleCalendar = useCallback(
    (id: string) => {
      persist((current) => current.map((s) => (s.id === id ? { ...s, showOnCalendar: !s.showOnCalendar } : s)))
    },
    [persist],
  )

  return useMemo(
    () => ({ sections, createSection, addSection, renameSection, removeSection, toggleCalendar }),
    [sections, createSection, addSection, renameSection, removeSection, toggleCalendar],
  )
}
