import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

import { createDocumentApi } from '../document'
import { webviewCodec as browserCodec } from '../document/browserCodec'
import type { Note, Section } from '../notes/model'
import type { Settings } from '../settings/useSettings'
import { handleRelayRequest, type RelayDeps, type RelayEnvelope } from './relayHandler'

type Options = {
  readonly notes: readonly Note[]
  readonly sections: readonly Section[]
  readonly settings: Settings
  readonly activeNoteId: string | null
  readonly upsertNote: (note: Note) => void
  readonly addSection: (section: Section) => void
  readonly openNote: (noteId: string) => void
  readonly notify: (label: string) => void
}

const docApi = createDocumentApi(browserCodec)

const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

/**
 * Builds the relay dependencies over App's live stores and, inside Tauri,
 * answers every `bilo:relay-request` event. The refs are updated both after
 * each render and synchronously on each relay write, so consecutive agent
 * calls always see each other's writes even before React re-renders.
 */
export const useAgentRelay = (options: Options): RelayDeps => {
  const notesRef = useRef<readonly Note[]>(options.notes)
  const sectionsRef = useRef<readonly Section[]>(options.sections)
  const latest = useRef(options)

  useLayoutEffect(() => {
    notesRef.current = options.notes
    sectionsRef.current = options.sections
    latest.current = options
  })

  const deps = useMemo<RelayDeps>(
    () => ({
      getNotes: () => notesRef.current,
      getSections: () => sectionsRef.current,
      writeNote: (note) => {
        notesRef.current = [...notesRef.current.filter((n) => n.id !== note.id), note]
        latest.current.upsertNote(note)
      },
      writeSection: (section) => {
        sectionsRef.current = [...sectionsRef.current.filter((s) => s.id !== section.id), section]
        latest.current.addSection(section)
      },
      openNote: (noteId) => latest.current.openNote(noteId),
      getActiveNoteId: () => latest.current.activeNoteId,
      getSettings: () => latest.current.settings,
      notify: (label) => latest.current.notify(label),
      now: () => new Date(),
      codec: browserCodec,
      docApi,
    }),
    [],
  )

  useEffect(() => {
    if (!inTauri()) return
    let disposed = false
    let unlisten: (() => void) | undefined
    // Process strictly in order even if events ever arrive faster than replies.
    let chain: Promise<void> = Promise.resolve()

    listen<RelayEnvelope>('bilo:relay-request', (event) => {
      const { requestId, request } = event.payload
      chain = chain.then(async () => {
        const response = await handleRelayRequest(request, deps).catch((err: unknown) => ({
          ok: false as const,
          error: { code: 'internal', message: err instanceof Error ? err.message : String(err) },
        }))
        await invoke('relay_reply', { reply: { requestId, response } }).catch(() => {})
      })
    }).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [deps])

  return deps
}
