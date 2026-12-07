/**
 * Guard tests for the Control_Inventory single source of truth.
 *
 * The inventory bounds the set of controls that Requirement 1's criteria 16
 * through 20 apply to, so it has to stay honest: every recorded `sourceFile`
 * must exist on disk, and every `id` must be unique because the fixtures route
 * and the geometry test key off it.
 *
 * Requirements: 1.15
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CONTROL_INVENTORY } from '../controlInventory'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))

describe('Control_Inventory', () => {
  it('is non-empty', () => {
    expect(CONTROL_INVENTORY.length).toBeGreaterThan(0)
  })

  it('records a source file that exists on disk for every entry', () => {
    const missing = CONTROL_INVENTORY.filter(
      (entry) => !existsSync(path.join(REPO_ROOT, entry.sourceFile)),
    ).map((entry) => `${entry.id} -> ${entry.sourceFile}`)
    expect(missing, `source files not found: ${missing.join(', ')}`).toEqual([])
  })

  it('uses a unique id for every entry', () => {
    const seen = new Map<string, number>()
    for (const entry of CONTROL_INVENTORY) {
      seen.set(entry.id, (seen.get(entry.id) ?? 0) + 1)
    }
    const duplicates = [...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id)
    expect(duplicates, `duplicate control ids: ${duplicates.join(', ')}`).toEqual([])
    expect(seen.size).toBe(CONTROL_INVENTORY.length)
  })

  it('declares at least one css selector prefix per entry, and an item selector for overlays', () => {
    for (const entry of CONTROL_INVENTORY) {
      expect(entry.cssSelectorPrefixes.length, `${entry.id} has no selector prefix`).toBeGreaterThan(
        0,
      )
      for (const prefix of entry.cssSelectorPrefixes) {
        expect(prefix.trim(), `${entry.id} has a blank selector prefix`).not.toBe('')
      }
      if (entry.kind === 'overlay') {
        expect(entry.overlayItemSelector, `${entry.id} is an overlay without an item selector`)
          .toBeTruthy()
      }
    }
  })
})
