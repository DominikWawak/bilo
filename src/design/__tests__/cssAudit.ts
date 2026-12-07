/**
 * Spacing_Scale static CSS audit — implementation.
 *
 * Parses the committed stylesheets with postcss (a real parser, not a regex
 * over whole files), scopes the rules it judges to the Control_Inventory's
 * `cssSelectorPrefixes` plus the Note_Editor selectors, and reports every px
 * margin / padding / gap / height value that is absent from `SPACING_SCALE`.
 *
 * The permitted values are read from `SPACING_SCALE` directly. There is no copy
 * of the scale in this file, so the audit cannot disagree with the source of
 * truth.
 *
 * This module holds the logic and the baseline accessors; the assertions live in
 * `cssAudit.test.ts`. It sits in `__tests__/` so it is type-checked by
 * `tsconfig.test.json` (where `node` types exist) and is never reachable from
 * application code.
 *
 * Requirements: 1.11, 1.12, 1.21
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import { CONTROL_INVENTORY } from '../controlInventory'
import { SPACING_SCALE } from '../spacing'

export const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))

/** Stylesheets the audit always reads, repository-relative. */
const FIXED_STYLESHEETS = ['src/App.css', 'src/index.css'] as const

/**
 * Note_Editor selectors, which Requirement 1 criterion 11 puts in scope
 * independently of the Control_Inventory.
 *
 * The Note_Editor is the Tiptap editor in `src/features/notes/TiptapEditor.tsx`
 * together with its stylesheet rules: the editor canvas and its prose nodes
 * (`taskItem`, `listItem`, `paragraph`, heading), the `logBlock` node view, and
 * the Jira_Chip. Overlays the editor owns (`.slash-menu`) are already in scope
 * through the Control_Inventory, so they are not repeated here.
 */
export const NOTE_EDITOR_SELECTOR_PREFIXES: readonly string[] = [
  '.tiptap-editor',
  '.tiptap-editor-wrap',
  '.ProseMirror',
  '.log-block',
  '.jira-inline-chip',
]

/**
 * Declaration properties the audit judges: the px margin / padding / gap /
 * height values the task names, including their logical-property and grid
 * spellings so a rule cannot escape the audit by changing spelling.
 */
export const AUDITED_PROPERTIES: readonly string[] = [
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'margin-block',
  'margin-block-start',
  'margin-block-end',
  'margin-inline',
  'margin-inline-start',
  'margin-inline-end',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'padding-block',
  'padding-block-start',
  'padding-block-end',
  'padding-inline',
  'padding-inline-start',
  'padding-inline-end',
  'gap',
  'row-gap',
  'column-gap',
  'grid-gap',
  'grid-row-gap',
  'grid-column-gap',
  'height',
  'min-height',
  'max-height',
]

const AUDITED_PROPERTY_SET = new Set(AUDITED_PROPERTIES)

/** Every px length in a declaration value, e.g. `0 8px 2px` -> [8, 2]. */
const PX_LENGTH = /(-?\d*\.?\d+)px/gi

/** A single scope decision: which inventory entry (or the editor) pulled a rule in. */
export type ScopeOwner =
  | { readonly kind: 'control'; readonly controlId: string; readonly prefix: string }
  | { readonly kind: 'noteEditor'; readonly prefix: string }

export type SpacingViolation = {
  /** Repository-relative stylesheet path. */
  readonly file: string
  /** The full selector of the offending rule, as written. */
  readonly selector: string
  readonly property: string
  /** The offending token exactly as written, e.g. `2px`. */
  readonly value: string
  /** How many times this file/selector/property/value appears. */
  readonly count: number
  /** Source lines, ascending, for the human reading the failure. */
  readonly lines: readonly number[]
  /** What put the rule in scope. */
  readonly owners: readonly string[]
}

export type BaselineEntry = {
  readonly file: string
  readonly selector: string
  readonly property: string
  readonly value: string
  readonly count: number
  /** Spec task expected to remove this entry, where it can be inferred. */
  readonly task: string
}

export type Baseline = {
  readonly note: string
  readonly entries: readonly BaselineEntry[]
}

/** `true` when `px` is a value the Spacing_Scale enumerates. */
export const isOnSpacingScale = (px: number): boolean =>
  (SPACING_SCALE as readonly number[]).includes(Math.abs(px))

/**
 * Does `selector` contain `prefix` as a selector fragment?
 *
 * The fragment has to appear verbatim, and a class fragment has to start at a
 * real class boundary, so `.log-block` is not matched by `.cal-log-block`.
 * Trailing characters are allowed, because a prefix is meant to cover the
 * variants of its control: `.sp-btn` covers `.sp-btn.primary` and
 * `.sp-btn:hover`.
 */
export const selectorMatchesPrefix = (selector: string, prefix: string): boolean => {
  let from = 0
  for (;;) {
    const at = selector.indexOf(prefix, from)
    if (at === -1) return false
    const before = at === 0 ? '' : selector[at - 1]
    // A `.`/`[`-anchored prefix is self-delimiting at its start; for a bare
    // element prefix (`ul[data-type=…]`) require a non-identifier char before.
    const anchored = prefix.startsWith('.') || prefix.startsWith('#') || prefix.startsWith('[')
    if (anchored || before === '' || !/[A-Za-z0-9_-]/.test(before)) return true
    from = at + 1
  }
}

/** Which prefixes put this selector in scope. Empty means out of scope. */
export const scopeOwners = (selector: string): ScopeOwner[] => {
  const owners: ScopeOwner[] = []
  for (const prefix of NOTE_EDITOR_SELECTOR_PREFIXES) {
    if (selectorMatchesPrefix(selector, prefix)) owners.push({ kind: 'noteEditor', prefix })
  }
  for (const entry of CONTROL_INVENTORY) {
    for (const prefix of entry.cssSelectorPrefixes) {
      if (selectorMatchesPrefix(selector, prefix)) {
        owners.push({ kind: 'control', controlId: entry.id, prefix })
      }
    }
  }
  return owners
}

const describeOwner = (owner: ScopeOwner): string =>
  owner.kind === 'control' ? `control:${owner.controlId}` : 'noteEditor'

/** Recursively collect every `*.module.css` under `src/`. */
const findModuleStylesheets = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) findModuleStylesheets(full, out)
    else if (name.endsWith('.module.css')) out.push(path.relative(REPO_ROOT, full))
  }
  return out
}

/** Every stylesheet the audit reads, repository-relative, in a stable order. */
export const auditedStylesheets = (): string[] => [
  ...FIXED_STYLESHEETS,
  ...findModuleStylesheets(path.join(REPO_ROOT, 'src')).sort(),
]

const violationKey = (v: {
  file: string
  selector: string
  property: string
  value: string
}): string => `${v.file}|${v.selector}|${v.property}|${v.value}`

export const baselineKey = (entry: BaselineEntry): string => violationKey(entry)
export const keyOf = (v: SpacingViolation): string => violationKey(v)

/** Collapse a selector written across several lines into one readable line. */
const normaliseSelector = (selector: string): string =>
  selector.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * Run the audit over every audited stylesheet.
 *
 * A declaration is judged when its rule is in scope and its property is in
 * `AUDITED_PROPERTIES`; every px length in the value is checked against
 * `SPACING_SCALE`. Results are aggregated by file/selector/property/value so a
 * repeated offender is one entry carrying a count.
 */
export const auditSpacing = (
  files: readonly string[] = auditedStylesheets(),
): SpacingViolation[] => {
  const found = new Map<
    string,
    { base: Omit<SpacingViolation, 'count' | 'lines' | 'owners'>; lines: number[]; owners: Set<string> }
  >()

  for (const file of files) {
    // `resolve`, not `join`, so a test can point the audit at an absolute path.
    const css = readFileSync(path.resolve(REPO_ROOT, file), 'utf8')
    const root = postcss.parse(css, { from: file })

    root.walkDecls((decl) => {
      if (!AUDITED_PROPERTY_SET.has(decl.prop.toLowerCase())) return
      const rule = decl.parent
      if (!rule || rule.type !== 'rule') return
      // Rules inside @keyframes are animation steps, not layout rules.
      if (rule.parent?.type === 'atrule' && /keyframes$/i.test((rule.parent as postcss.AtRule).name)) {
        return
      }

      const selector = normaliseSelector((rule as postcss.Rule).selector)
      const owners = scopeOwners(selector)
      if (owners.length === 0) return

      PX_LENGTH.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = PX_LENGTH.exec(decl.value)) !== null) {
        const px = Number(match[1])
        if (Number.isNaN(px) || isOnSpacingScale(px)) continue
        const value = `${match[1]}px`
        const key = violationKey({ file, selector, property: decl.prop.toLowerCase(), value })
        const existing = found.get(key)
        const line = decl.source?.start?.line ?? 0
        if (existing) {
          existing.lines.push(line)
          for (const owner of owners) existing.owners.add(describeOwner(owner))
        } else {
          found.set(key, {
            base: { file, selector, property: decl.prop.toLowerCase(), value },
            lines: [line],
            owners: new Set(owners.map(describeOwner)),
          })
        }
      }
    })
  }

  return [...found.values()]
    .map(({ base, lines, owners }) => ({
      ...base,
      count: lines.length,
      lines: [...lines].sort((a, b) => a - b),
      owners: [...owners].sort(),
    }))
    .sort(
      (a, b) =>
        a.file.localeCompare(b.file) ||
        (a.lines[0] ?? 0) - (b.lines[0] ?? 0) ||
        a.property.localeCompare(b.property) ||
        a.value.localeCompare(b.value),
    )
}

const BASELINE_PATH = fileURLToPath(new URL('./cssAudit.baseline.json', import.meta.url))

/** The committed baseline of violations that the 4.x/5.x tasks will remove. */
export const loadBaseline = (): Baseline =>
  JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Baseline

/**
 * The baseline entries still outstanding. The Phase A checkpoint (task 6)
 * asserts this is empty: by then tasks 4.1, 4.2, 5.1, 5.2, 5.3, and 5.4 have
 * moved every one of these rules onto the Spacing_Scale.
 */
export const remainingBaselineEntries = (): readonly BaselineEntry[] => loadBaseline().entries

/** Count of outstanding baseline entries. Must reach 0 by task 6. */
export const remainingBaselineCount = (): number => remainingBaselineEntries().length

/** One-line human description used in every failure message. */
export const describeViolation = (v: SpacingViolation): string =>
  `${v.file}:${v.lines.join(',')}  ${v.selector} { ${v.property}: ${v.value} }` +
  ` (x${v.count}, scope: ${v.owners.join(', ')})`

export const describeBaselineEntry = (entry: BaselineEntry): string =>
  `${entry.file}  ${entry.selector} { ${entry.property}: ${entry.value} }` +
  ` (x${entry.count}, expected fixed by task ${entry.task})`

export type AuditDiff = {
  /** In the stylesheets, absent from the baseline: new drift. */
  readonly unbaselined: readonly SpacingViolation[]
  /** Baselined, but occurring more often than the baseline records. */
  readonly increased: readonly { readonly violation: SpacingViolation; readonly baseline: number }[]
  /** Baselined, but no longer violating at all: the baseline has rotted. */
  readonly resolved: readonly BaselineEntry[]
  /** Baselined, now violating fewer times: the baseline count is stale. */
  readonly decreased: readonly { readonly entry: BaselineEntry; readonly actual: number }[]
}

/** Compare the live audit against the committed baseline. */
export const diffAgainstBaseline = (
  violations: readonly SpacingViolation[] = auditSpacing(),
  baseline: Baseline = loadBaseline(),
): AuditDiff => {
  const byKey = new Map(baseline.entries.map((entry) => [baselineKey(entry), entry]))
  const actualByKey = new Map(violations.map((v) => [keyOf(v), v]))

  const unbaselined: SpacingViolation[] = []
  const increased: { violation: SpacingViolation; baseline: number }[] = []
  for (const violation of violations) {
    const entry = byKey.get(keyOf(violation))
    if (!entry) unbaselined.push(violation)
    else if (violation.count > entry.count) increased.push({ violation, baseline: entry.count })
  }

  const resolved: BaselineEntry[] = []
  const decreased: { entry: BaselineEntry; actual: number }[] = []
  for (const entry of baseline.entries) {
    const violation = actualByKey.get(baselineKey(entry))
    if (!violation) resolved.push(entry)
    else if (violation.count < entry.count) decreased.push({ entry, actual: violation.count })
  }

  return { unbaselined, increased, resolved, decreased }
}
