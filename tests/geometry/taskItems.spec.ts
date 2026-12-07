import { expect, test, type Page } from '@playwright/test'
import { LAYOUT_TOKENS, SPACING_SCALE } from '../../src/design/spacing'

/**
 * Task_Item checkbox centering and nesting geometry.
 *
 * Requirements: 1.5, 1.6, 1.7, 1.8, 1.9
 */

const PROSE_SIZE_MIN = LAYOUT_TOKENS.proseSizeMin
const PROSE_SIZE_MAX = LAYOUT_TOKENS.proseSizeMax
const MAX_TASK_DEPTH = 5
const CENTER_TOLERANCE = 1 // px — criterion 5
const GAP_TOLERANCE = 0.5 // px — criteria 6, 7

const EIGHT_PX_GAP = SPACING_SCALE.find((s) => s === 8)!
const TWENTY_PX_STEP = SPACING_SCALE.find((s) => s === 20)!

test.beforeEach(async ({ page }) => {
  await page.goto('/fixtures.html')
  await expect(page.locator('[data-fixtures-ready="true"]')).toBeVisible()
})

const canvas = (page: Page, dir: 'ltr' | 'rtl', size: number) =>
  page
    .locator('[data-fixture-id="note-editor"]')
    .locator(`[data-note-editor-canvas][data-dir="${dir}"][data-prose-size="${size}"]`)

/**
 * Asserts the checkbox's vertical centre and the first line box's vertical
 * centre land on a common horizontal centre line, within `CENTER_TOLERANCE`.
 *
 * The first line box of the label is taken as the bounding box of the
 * content `<p>` — in the fixture (and the real editor) its text never wraps
 * past the first line except for the dedicated wrapped-label case, where the
 * `<p>`'s own box spans every wrapped line, so the *first* line's centre is
 * approximated from its own line-height rather than the whole paragraph's
 * box. Using `getBoundingClientRect()` on the checkbox and comparing to the
 * line box computed from the first line's rendered top + (line-height / 2)
 * keeps the assertion correct whether or not the label wraps.
 */
const assertCheckboxCenteredOnFirstLine = async (li: ReturnType<Page['locator']>) => {
  const checkboxBox = await li.locator('> label > input[type="checkbox"]').boundingBox()
  expect(checkboxBox).not.toBeNull()

  const firstLineCenter = await li.locator('> div > p').first().evaluate((p) => {
    const rect = p.getBoundingClientRect()
    const lineHeight = parseFloat(getComputedStyle(p).lineHeight)
    // Top of the paragraph box plus half of one line box = centre of the
    // first line, independent of how many lines the paragraph wraps to.
    return rect.top + lineHeight / 2
  })

  const checkboxCenter = checkboxBox!.y + checkboxBox!.height / 2
  expect(Math.abs(checkboxCenter - firstLineCenter)).toBeLessThanOrEqual(CENTER_TOLERANCE)
}

test.describe('checkbox / first-line-box centering (criterion 5)', () => {
  for (const dir of ['ltr', 'rtl'] as const) {
    test(`holds at every prose size, depths 1-5, ${dir}`, async ({ page }) => {
      for (let size = PROSE_SIZE_MIN; size <= PROSE_SIZE_MAX; size++) {
        const root = canvas(page, dir, size)
        for (let depth = 1; depth <= MAX_TASK_DEPTH; depth++) {
          const li = root.locator(`li[data-type="taskItem"][data-depth="${depth}"]`).first()
          await assertCheckboxCenteredOnFirstLine(li)
        }
      }
    })

    test(`holds for the wrapped-label case, ${dir}`, async ({ page }) => {
      for (let size = PROSE_SIZE_MIN; size <= PROSE_SIZE_MAX; size++) {
        const wrapped = canvas(page, dir, size).locator('li[data-wrapped="true"]').first()
        await assertCheckboxCenteredOnFirstLine(wrapped)
      }
    })
  }
})

test.describe('checkbox-to-text gap and nesting step (criteria 6, 7)', () => {
  for (const dir of ['ltr', 'rtl'] as const) {
    test(`8px checkbox-to-text gap holds in ${dir}`, async ({ page }) => {
      const root = canvas(page, dir, LAYOUT_TOKENS.proseSizeDefault)
      const li = root.locator('li[data-type="taskItem"][data-depth="1"]').first()

      const checkboxBox = await li.locator('> label > input[type="checkbox"]').boundingBox()
      const textBox = await li.locator('> div').boundingBox()
      expect(checkboxBox).not.toBeNull()
      expect(textBox).not.toBeNull()

      // Inline-end edge of the checkbox to inline-start edge of the text,
      // resolved per direction since "inline-start" flips in RTL.
      const gap =
        dir === 'ltr'
          ? textBox!.x - (checkboxBox!.x + checkboxBox!.width)
          : checkboxBox!.x - (textBox!.x + textBox!.width)

      expect(Math.abs(gap - EIGHT_PX_GAP)).toBeLessThanOrEqual(GAP_TOLERANCE)
    })

    test(`20px-per-depth nesting step holds across depths 1-5 in ${dir}`, async ({ page }) => {
      // Criterion 7: a nested task list starts 20px from the inline-start
      // edge of its parent Task_Item's text. Measured per depth as
      // (nested list inline-start) - (parent text inline-start). Comparing
      // text edge to text edge instead would also count the nested item's
      // own checkbox and 8px gap, which criterion 7 does not cover.
      const root = canvas(page, dir, LAYOUT_TOKENS.proseSizeDefault)

      for (let depth = 1; depth < MAX_TASK_DEPTH; depth++) {
        const parent = root.locator(`li[data-type="taskItem"][data-depth="${depth}"]`).first()
        const parentText = await parent.locator('> div').boundingBox()
        const nestedList = await parent.locator('> div > ul[data-type="taskList"]').first().boundingBox()
        expect(parentText).not.toBeNull()
        expect(nestedList).not.toBeNull()

        const offset =
          dir === 'ltr'
            ? nestedList!.x - parentText!.x
            : parentText!.x + parentText!.width - (nestedList!.x + nestedList!.width)

        expect(
          Math.abs(offset - TWENTY_PX_STEP),
          `depth ${depth} -> ${depth + 1}: nested list offset ${offset}px, expected ${TWENTY_PX_STEP}px`,
        ).toBeLessThanOrEqual(GAP_TOLERANCE)
      }
    })
  }
})
