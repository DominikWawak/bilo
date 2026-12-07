/**
 * Spacing_Scale static CSS audit.
 *
 * `src/App.css`, `src/index.css`, and every `*.module.css` under `src/` are
 * parsed with postcss. Rules are scoped by the Control_Inventory's
 * `cssSelectorPrefixes` plus the Note_Editor selectors, and every px margin,
 * padding, gap, and height value in those rules is checked against
 * `SPACING_SCALE` — read from `src/design/spacing.ts`, never from a copy. Each
 * failure names the file, the selector, the property, and the offending value.
 *
 * ── Why there is a baseline, and when it goes away ────────────────────────────
 *
 * The stylesheets are not on the Spacing_Scale yet. Moving them there is the
 * work of tasks 4.1, 4.2, 5.1, 5.2, 5.3, and 5.4; this task only builds the
 * check. So `cssAudit.baseline.json` records the violations that exist today,
 * each annotated with the task expected to remove it, and this suite enforces
 * the baseline in both directions:
 *
 * - any violation absent from the baseline fails the run (no new drift);
 * - any baseline entry that no longer violates also fails the run, so the
 *   baseline can only shrink and cannot rot into a list of stale excuses.
 *
 * The baseline exists only until tasks 4.x and 5.x land. It must hold zero
 * entries by the Phase A checkpoint (task 6), which asserts exactly that
 * through `remainingBaselineCount()`.
 *
 * Requirements: 1.11, 1.12, 1.21
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { SPACING_SCALE } from '../spacing'
import {
  AUDITED_PROPERTIES,
  NOTE_EDITOR_SELECTOR_PREFIXES,
  auditSpacing,
  auditedStylesheets,
  describeBaselineEntry,
  describeViolation,
  diffAgainstBaseline,
  isOnSpacingScale,
  loadBaseline,
  remainingBaselineCount,
  scopeOwners,
  selectorMatchesPrefix,
} from './cssAudit'

const violations = auditSpacing()
const baseline = loadBaseline()
const diff = diffAgainstBaseline(violations, baseline)

describe('Spacing_Scale CSS audit — scope', () => {
  it('reads the app stylesheets and every css module', () => {
    const files = auditedStylesheets()
    expect(files).toContain('src/App.css')
    expect(files).toContain('src/index.css')
    for (const file of files) expect(file.endsWith('.css')).toBe(true)
  })

  it('puts Control_Inventory and Note_Editor selectors in scope, and nothing else', () => {
    expect(scopeOwners('.sp-select')).toEqual([
      { kind: 'control', controlId: 'sp-select', prefix: '.sp-select' },
    ])
    expect(scopeOwners('.sp-btn:hover')).toHaveLength(1)
    expect(
      scopeOwners(".tiptap-editor .ProseMirror ul[data-type='taskList'] li").some(
        (owner) => owner.kind === 'noteEditor',
      ),
    ).toBe(true)
    expect(scopeOwners('.unrelated-marketing-banner')).toEqual([])
  })

  it('matches a class prefix at a class boundary only', () => {
    // `.log-block` is a Note_Editor selector; `.cal-log-block` is not.
    expect(selectorMatchesPrefix('.log-block-header', '.log-block')).toBe(true)
    expect(selectorMatchesPrefix('.cal-log-block', '.log-block')).toBe(false)
    expect(scopeOwners('.cal-log-block')).toEqual([])
  })

  it('judges the margin, padding, gap, and height families', () => {
    for (const prop of ['margin-top', 'padding-inline-start', 'gap', 'height', 'max-height']) {
      expect(AUDITED_PROPERTIES, `${prop} is not audited`).toContain(prop)
    }
    expect(NOTE_EDITOR_SELECTOR_PREFIXES.length).toBeGreaterThan(0)
  })
})

describe('Spacing_Scale CSS audit — permitted values', () => {
  it('permits exactly the values SPACING_SCALE enumerates', () => {
    for (const step of SPACING_SCALE) expect(isOnSpacingScale(step), `${step}px`).toBe(true)
    for (const px of [1, 2, 3, 5, 6, 7, 9, 10, 13, 14, 0.5, 300]) {
      expect(isOnSpacingScale(px), `${px}px should not be permitted`).toBe(false)
    }
  })

  it('treats a negative offset by its magnitude', () => {
    expect(isOnSpacingScale(-8)).toBe(true)
    expect(isOnSpacingScale(-2)).toBe(false)
  })
})

describe('Spacing_Scale CSS audit — the audit itself', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'bilo-css-audit-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const audit = (css: string) => {
    const file = path.join(dir, `${Math.random().toString(36).slice(2)}.css`)
    writeFileSync(file, css)
    return auditSpacing([file]).map((v) => `${v.selector} { ${v.property}: ${v.value} } x${v.count}`)
  }

  it('flags an off-scale px value in an in-scope rule', () => {
    expect(audit('.sp-btn { padding: 5px 8px }')).toEqual(['.sp-btn { padding: 5px } x1'])
  })

  it('accepts a scale value, a custom property, and a non-px unit', () => {
    expect(
      audit(
        '.sp-btn { padding: 8px; gap: var(--sp-12); height: 32px; margin: 0 }' +
          ".tiptap-editor .ProseMirror p { margin-top: 0.5em; height: auto }",
      ),
    ).toEqual([])
  })

  it('ignores a rule no Control_Inventory or Note_Editor prefix claims', () => {
    expect(audit('.unrelated-marketing-banner { padding: 5px; height: 13px }')).toEqual([])
  })

  it('ignores an animation step inside @keyframes', () => {
    expect(audit('@keyframes x { from { height: 3px } to { height: 5px } }')).toEqual([])
  })

  it('counts a value that repeats inside one shorthand', () => {
    expect(audit('.sp-btn { padding: 1px 8px 1px 8px }')).toEqual(['.sp-btn { padding: 1px } x2'])
  })

  it('reports the selector as written, across every property family', () => {
    expect(
      audit(".tiptap-editor .ProseMirror ul[data-type='taskList'] li { margin-inline-start: 7px }"),
    ).toEqual([
      ".tiptap-editor .ProseMirror ul[data-type='taskList'] li { margin-inline-start: 7px } x1",
    ])
  })
})

describe('Spacing_Scale CSS audit — baseline enforcement', () => {
  it('fails a baselined violation that has been fixed, and one that occurs less often', () => {
    // Built entirely from synthetic violations (not from the committed
    // baseline, which may legitimately hold zero entries once tasks 4.x/5.x
    // land) so this test stays meaningful regardless of baseline size.
    const syntheticViolations = [
      ...violations,
      {
        file: 'src/App.css',
        selector: '.sp-fixture-a',
        property: 'padding',
        value: '778px',
        count: 1,
        lines: [1],
        owners: ['test'],
      },
      {
        file: 'src/App.css',
        selector: '.sp-fixture-b',
        property: 'gap',
        value: '779px',
        count: 3,
        lines: [1],
        owners: ['test'],
      },
    ]
    const mutated = {
      note: baseline.note,
      entries: [
        ...baseline.entries,
        {
          file: 'src/App.css',
          selector: '.sp-fixture-a',
          property: 'padding',
          value: '778px',
          count: 1,
          task: '5.2',
        },
        {
          file: 'src/App.css',
          selector: '.sp-fixture-b',
          property: 'gap',
          value: '779px',
          count: 8,
          task: '5.2',
        },
        {
          file: 'src/App.css',
          selector: '.sp-btn',
          property: 'padding',
          value: '777px',
          count: 1,
          task: '5.2',
        },
      ],
    }
    const mutatedDiff = diffAgainstBaseline(syntheticViolations, mutated)
    expect(mutatedDiff.resolved.map((e) => e.value)).toEqual(['777px'])
    expect(mutatedDiff.decreased).toHaveLength(1)
    expect(mutatedDiff.decreased[0].entry.value).toBe('779px')
    expect(mutatedDiff.unbaselined).toEqual([])
  })

  it('fails a violation the baseline does not record', () => {
    const emptied = { note: baseline.note, entries: [] }
    const emptiedDiff = diffAgainstBaseline(violations, emptied)
    expect(emptiedDiff.unbaselined).toHaveLength(violations.length)
    expect(emptiedDiff.resolved).toEqual([])
  })
})

describe('Spacing_Scale CSS audit — stylesheets', () => {
  it('reports no spacing value outside the committed baseline', () => {
    const lines = [
      ...diff.unbaselined.map((v) => `NEW      ${describeViolation(v)}`),
      ...diff.increased.map(
        ({ violation, baseline: was }) =>
          `MORE     ${describeViolation(violation)} — baseline recorded ${was}`,
      ),
    ]
    expect(
      lines,
      lines.length === 0
        ? ''
        : [
            `${lines.length} Spacing_Scale violation(s) are not in the baseline.`,
            `Permitted values: ${SPACING_SCALE.join(', ')} (px), from src/design/spacing.ts.`,
            'Use a var(--sp-*) custom property instead of a literal px value.',
            '',
            ...lines,
          ].join('\n'),
    ).toEqual([])
  })

  it('keeps the baseline honest — every entry still violates', () => {
    const lines = [
      ...diff.resolved.map((entry) => `FIXED    ${describeBaselineEntry(entry)}`),
      ...diff.decreased.map(
        ({ entry, actual }) =>
          `FEWER    ${describeBaselineEntry(entry)} — now occurs ${actual} time(s)`,
      ),
    ]
    expect(
      lines,
      lines.length === 0
        ? ''
        : [
            `${lines.length} baseline entry/entries no longer match the stylesheets.`,
            'Nice — the violation is gone. Now delete (or decrement) the entry in',
            'src/design/__tests__/cssAudit.baseline.json so the baseline keeps shrinking.',
            '',
            ...lines,
          ].join('\n'),
    ).toEqual([])
  })
})

describe('Spacing_Scale CSS audit — baseline bookkeeping', () => {
  it('records a known fixing task and a non-scale value for every entry', () => {
    for (const entry of baseline.entries) {
      expect(entry.count, `${describeBaselineEntry(entry)} has a non-positive count`)
        .toBeGreaterThan(0)
      expect(
        entry.task,
        `${describeBaselineEntry(entry)} names a task outside 4.x/5.x`,
      ).toMatch(/^(4\.1|4\.2|5\.1|5\.2|5\.3|5\.4)$/)
      const px = Number(entry.value.replace(/px$/, ''))
      expect(
        isOnSpacingScale(px),
        `${describeBaselineEntry(entry)} is already on the scale and should not be baselined`,
      ).toBe(false)
    }
  })

  it('holds no duplicate keys', () => {
    const keys = baseline.entries.map((e) => `${e.file}|${e.selector}|${e.property}|${e.value}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('reports its outstanding count for the Phase A checkpoint', () => {
    // Not an upper bound — task 6 is where this is asserted to be 0. Here we
    // only check the exported count agrees with the committed file.
    expect(remainingBaselineCount()).toBe(baseline.entries.length)
  })
})
