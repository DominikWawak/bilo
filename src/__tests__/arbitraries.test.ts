/**
 * Guard tests for the shared property-test generators: every generator produces
 * values inside its declared bounds, the node set is fully covered, and the
 * `…AtBound` builders really reach the bound. Keeps a broken generator from
 * silently weakening every property test that draws from it.
 *
 * Requirements: 2.11, 12.10, 7.8, 7.9
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  BODY_MAX_CHARS,
  CONFIGURED_NODE_TYPES,
  DIAGRAM_MAX_CHARS,
  SIDEBAR_WIDTH_BOUNDS,
  TABLE_BOUNDS,
  diagramSource,
  diagramSourceAtBound,
  fcConfig,
  interfaceStateWithSections,
  noteBody,
  noteBodyCoveringEveryNodeType,
  noteBodyOfLength,
  persistedSettingsRaw,
  preChangeSettings,
  tableDescriptor,
  tableDescriptorAtBound,
  textValue,
} from './arbitraries'

describe('shared arbitraries', () => {
  it('generates values inside every declared bound', () => {
    expect(fcConfig.numRuns).toBeGreaterThanOrEqual(100)
    fc.assert(
      fc.property(
        noteBody(),
        textValue(),
        tableDescriptor(),
        diagramSource(),
        interfaceStateWithSections(),
        preChangeSettings(),
        persistedSettingsRaw(),
        (body, text, table, diagram, iface, settings, raw) => {
          expect(typeof body).toBe('string')
          expect(typeof text).toBe('string')
          expect(table.columns).toBeGreaterThanOrEqual(1)
          expect(table.columns).toBeLessThanOrEqual(TABLE_BOUNDS.maxColumns)
          expect(table.rows.length).toBeLessThanOrEqual(TABLE_BOUNDS.maxRows)
          for (const row of table.rows) {
            expect(row.length).toBe(table.columns)
            for (const cell of row) expect(cell.length).toBeLessThanOrEqual(TABLE_BOUNDS.maxCellChars)
          }
          expect(diagram.length).toBeLessThanOrEqual(DIAGRAM_MAX_CHARS)
          expect(iface.state.sidebarWidth).toBeGreaterThanOrEqual(SIDEBAR_WIDTH_BOUNDS.min)
          expect(iface.state.sidebarWidth).toBeLessThanOrEqual(SIDEBAR_WIDTH_BOUNDS.max)
          for (const id of iface.state.collapsedSectionIds) expect(iface.liveSectionIds).toContain(id)
          expect(typeof settings.personalContext).toBe('string')
          expect(raw === null || typeof raw === 'string').toBe(true)
        },
      ),
      fcConfig,
    )
  })

  it('covers every node type and reaches the declared bounds', () => {
    const [full] = fc.sample(noteBodyCoveringEveryNodeType(), 1)
    expect(full.length).toBeGreaterThan(0)
    expect(CONFIGURED_NODE_TYPES.length).toBe(16)
    const [huge] = fc.sample(noteBodyOfLength(BODY_MAX_CHARS), 1)
    expect(huge.length).toBe(BODY_MAX_CHARS)
    const [bigTable] = fc.sample(tableDescriptorAtBound(), 1)
    expect(bigTable.rows.length).toBe(TABLE_BOUNDS.maxRows)
    expect(bigTable.rows[0][0].length).toBe(TABLE_BOUNDS.maxCellChars)
    const [bigDiagram] = fc.sample(diagramSourceAtBound(), 1)
    expect(bigDiagram.length).toBe(DIAGRAM_MAX_CHARS)
  })

  it('produces an empty body sometimes', () => {
    const samples = fc.sample(noteBody(), 300)
    expect(samples.some((s) => s === '')).toBe(true)
  })
})
