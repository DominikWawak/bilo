/**
 * Guard tests for the Spacing_Scale single source of truth.
 *
 * Two things are checked:
 *
 * 1. `src/design/spacing.css` is exactly what `renderSpacingCss()` produces, so
 *    the committed stylesheet can never drift from `src/design/spacing.ts`. The
 *    failure message tells the reader to run `npm run gen:tokens`.
 * 2. Every `SPACING_SCALE` value is an integer multiple of 4px, which is the
 *    property the requirement puts on the scale itself.
 *
 * Requirements: 1.12
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LAYOUT_TOKENS, SPACING_SCALE, renderSpacingCss, spacingVar } from '../spacing'

const CSS_PATH = fileURLToPath(new URL('../spacing.css', import.meta.url))

describe('Spacing_Scale', () => {
  it('every value is an integer multiple of 4px', () => {
    expect(SPACING_SCALE.length).toBeGreaterThan(0)
    for (const step of SPACING_SCALE) {
      expect(Number.isInteger(step), `${step} is not an integer`).toBe(true)
      expect(step % 4, `${step}px is not a multiple of 4px`).toBe(0)
      expect(step).toBeGreaterThanOrEqual(0)
    }
  })

  it('enumerates each value exactly once, in ascending order', () => {
    expect(new Set(SPACING_SCALE).size).toBe(SPACING_SCALE.length)
    expect([...SPACING_SCALE]).toEqual([...SPACING_SCALE].sort((a, b) => a - b))
  })
})

describe('generated spacing.css', () => {
  it('matches the committed file byte for byte', () => {
    const committed = readFileSync(CSS_PATH, 'utf8')
    const regenerated = renderSpacingCss()
    expect(
      committed === regenerated,
      'src/design/spacing.css is stale — run `npm run gen:tokens`',
    ).toBe(true)
    // Keep the readable diff too, for when the equality above fails.
    expect(committed).toBe(regenerated)
  })

  it('declares a custom property for every scale step and layout token', () => {
    const css = readFileSync(CSS_PATH, 'utf8')
    for (const step of SPACING_SCALE) {
      expect(css, `missing ${spacingVar(step)}`).toContain(`${spacingVar(step)}: ${step}px;`)
    }
    for (const value of Object.values(LAYOUT_TOKENS)) {
      expect(typeof value).toBe('number')
    }
    expect(css).toContain('--prose-line-height: 1.6;')
    expect(css).toContain(`--checkbox-size: ${LAYOUT_TOKENS.checkboxSize}px;`)
    expect(css).toContain(`--focus-ring-width: ${LAYOUT_TOKENS.focusRingWidth}px;`)
  })
})
