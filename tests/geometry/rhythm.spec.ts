import { expect, test, type Locator, type Page } from '@playwright/test'
import { SPACING_SCALE } from '../../src/design/spacing'

/**
 * Editor vertical rhythm — paragraph/heading/logBlock gaps on the
 * Spacing_Scale, at the Note_Editor's default prose font size.
 *
 * Requirements: 1.8, 1.9
 */

const GAP_TOLERANCE = 0.5 // px

/** Vertical gap between the bottom edge of `above` and the top edge of `below`. */
const verticalGap = async (above: Locator, below: Locator): Promise<number> => {
  const aboveBox = await above.boundingBox()
  const belowBox = await below.boundingBox()
  expect(aboveBox).not.toBeNull()
  expect(belowBox).not.toBeNull()
  return belowBox!.y - (aboveBox!.y + aboveBox!.height)
}

/** The nearest Spacing_Scale value to `value`, for reporting on failure. */
const nearestScaleValue = (value: number): number =>
  SPACING_SCALE.reduce((closest, step) => (Math.abs(step - value) < Math.abs(closest - value) ? step : closest))

const assertOnScale = (value: number, label: string) => {
  const nearest = nearestScaleValue(value)
  expect(Math.abs(value - nearest), `${label}: ${value}px is not within tolerance of a Spacing_Scale value`)
    .toBeLessThanOrEqual(GAP_TOLERANCE)
  return nearest
}

test.beforeEach(async ({ page }) => {
  await page.goto('/fixtures.html')
  await expect(page.locator('[data-fixtures-ready="true"]')).toBeVisible()
})

const rhythmFixture = (page: Page) => page.locator('[data-fixture-id="editor-rhythm"]')

test('paragraph-to-paragraph gap resolves to a Spacing_Scale value', async ({ page }) => {
  const root = rhythmFixture(page)
  const gap = await verticalGap(root.locator('[data-rhythm="p-1"]'), root.locator('[data-rhythm="p-2"]'))
  assertOnScale(gap, 'paragraph-to-paragraph gap')
})

test('heading-to-paragraph gaps resolve to Spacing_Scale values', async ({ page }) => {
  const root = rhythmFixture(page)

  const h1Gap = await verticalGap(root.locator('[data-rhythm="h1"]'), root.locator('[data-rhythm="after-h1"]'))
  assertOnScale(h1Gap, 'h1-to-paragraph gap')

  const h2Gap = await verticalGap(root.locator('[data-rhythm="h2"]'), root.locator('[data-rhythm="after-h2"]'))
  assertOnScale(h2Gap, 'h2-to-paragraph gap')

  const h3Gap = await verticalGap(root.locator('[data-rhythm="h3"]'), root.locator('[data-rhythm="after-h3"]'))
  assertOnScale(h3Gap, 'h3-to-paragraph gap')
})

test('logBlock-to-paragraph gap resolves to a Spacing_Scale value and is 1x/2x/3x the paragraph gap', async ({
  page,
}) => {
  const root = rhythmFixture(page)

  const paragraphGap = await verticalGap(root.locator('[data-rhythm="p-1"]'), root.locator('[data-rhythm="p-2"]'))
  assertOnScale(paragraphGap, 'paragraph-to-paragraph gap')

  const logBlockGap = await verticalGap(
    root.locator('[data-rhythm="log-block"]'),
    root.locator('[data-rhythm="after-log-block"]'),
  )
  assertOnScale(logBlockGap, 'logBlock-to-paragraph gap')

  const ratio = logBlockGap / paragraphGap
  const nearestRatio = [1, 2, 3].reduce((closest, r) => (Math.abs(r - ratio) < Math.abs(closest - ratio) ? r : closest))
  expect(
    Math.abs(logBlockGap - nearestRatio * paragraphGap),
    `logBlock gap (${logBlockGap}px) is not within tolerance of ${nearestRatio}x the paragraph gap (${paragraphGap}px)`,
  ).toBeLessThanOrEqual(GAP_TOLERANCE)
})
