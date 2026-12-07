/**
 * Spacing_Scale — the single documented source of truth for spacing values.
 *
 * Every value is an integer multiple of 4px. Stylesheets consume these values
 * through the generated custom properties in `spacing.css` (run
 * `npm run gen:tokens` after editing this file); tests read them from here.
 *
 * Requirements: 1.12
 */
export const SPACING_SCALE = [0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64] as const

/** A permitted spacing value, in CSS pixels. */
export type SpacingStep = (typeof SPACING_SCALE)[number]

/** CSS custom property name for a step, e.g. `8` -> `'--sp-8'`. */
export const spacingVar = (step: SpacingStep): string => `--sp-${step}`

/**
 * Non-spacing tokens the layout rules depend on, declared here so CSS, the
 * components, and the tests cannot disagree about them.
 */
export const LAYOUT_TOKENS = {
  /** Line height of editor prose, unitless. */
  proseLineHeight: 1.6,
  /** Smallest selectable prose font size, px. */
  proseSizeMin: 12,
  /** Largest selectable prose font size, px. */
  proseSizeMax: 24,
  /** Default prose font size, px. */
  proseSizeDefault: 17,
  /** Edge length of a task-item checkbox, px. */
  checkboxSize: 16,
  /** Minimum width of the shared focus ring, px. */
  focusRingWidth: 2,
} as const

export type LayoutToken = keyof typeof LAYOUT_TOKENS

/**
 * CSS custom property name and unit for each layout token. The values are read
 * from `LAYOUT_TOKENS`, never copied, so the CSS cannot drift from the TS.
 */
const LAYOUT_TOKEN_CSS: readonly (readonly [LayoutToken, string, 'px' | ''])[] = [
  ['proseLineHeight', '--prose-line-height', ''],
  ['proseSizeMin', '--prose-size-min', 'px'],
  ['proseSizeMax', '--prose-size-max', 'px'],
  ['proseSizeDefault', '--prose-size-default', 'px'],
  ['checkboxSize', '--checkbox-size', 'px'],
  ['focusRingWidth', '--focus-ring-width', 'px'],
]

/** Header written at the top of the generated stylesheet. */
const GENERATED_HEADER = [
  '/* GENERATED FILE — do not edit by hand.',
  ' * Written by `npm run gen:tokens` (scripts/gen-tokens.mjs) from',
  ' * src/design/spacing.ts, which is the single source of truth for the',
  ' * Spacing_Scale. A guard test regenerates this file and diffs it. */',
].join('\n')

/**
 * Render the contents of `src/design/spacing.css`: every Spacing_Scale step and
 * every layout token as a `:root` custom property. Deterministic, so a test can
 * regenerate and diff against the committed file.
 */
export const renderSpacingCss = (): string => {
  const lines: string[] = [GENERATED_HEADER, ':root {']
  for (const step of SPACING_SCALE) lines.push(`  ${spacingVar(step)}: ${step}px;`)
  lines.push('', '  /* Layout tokens — LAYOUT_TOKENS in src/design/spacing.ts. */')
  for (const [token, name, unit] of LAYOUT_TOKEN_CSS) {
    lines.push(`  ${name}: ${LAYOUT_TOKENS[token]}${unit};`)
  }
  lines.push('}', '')
  return lines.join('\n')
}
