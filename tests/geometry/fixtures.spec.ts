import { expect, test } from '@playwright/test'
import { CONTROL_INVENTORY } from '../../src/design/controlInventory'
import { LAYOUT_TOKENS } from '../../src/design/spacing'

/**
 * Smoke cover for the harness itself.
 *
 * The geometry assertions live in the per-concern specs alongside the fixes they
 * guard. This file only asserts the harness is intact: that the fixtures route
 * built, served, and rendered one fixture per Control_Inventory entry plus the
 * Note_Editor fixture with the cases the later specs measure. If the inventory
 * grows a type and nobody adds a fixture, this fails here rather than silently
 * reducing the coverage of every spec that iterates the inventory.
 *
 * Requirements: 1.10, 1.20
 */

const PROSE_SIZE_COUNT = LAYOUT_TOKENS.proseSizeMax - LAYOUT_TOKENS.proseSizeMin + 1
const MAX_TASK_DEPTH = 5

test.beforeEach(async ({ page }) => {
  await page.goto('/fixtures.html')
  await expect(page.locator('[data-fixtures-ready="true"]')).toBeVisible()
})

test('renders one fixture per Control_Inventory entry', async ({ page }) => {
  const rendered = await page.locator('[data-fixture-id]').evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute('data-fixture-id')),
  )

  for (const entry of CONTROL_INVENTORY) {
    expect(rendered, `no fixture for Control_Inventory entry "${entry.id}" (${entry.sourceFile})`)
      .toContain(entry.id)
  }

  // A fixture that is declared but not implemented renders an explicit marker.
  await expect(page.locator('.fixture-missing')).toHaveCount(0)
})

test('every control fixture renders at least one of its recorded selectors', async ({ page }) => {
  for (const entry of CONTROL_INVENTORY) {
    const host = page.locator(`[data-fixture-id="${entry.id}"]`)
    const counts = await Promise.all(
      entry.cssSelectorPrefixes.map((selector) => host.locator(selector).count()),
    )
    expect(
      counts.reduce((a, b) => a + b, 0),
      `fixture "${entry.id}" renders none of ${entry.cssSelectorPrefixes.join(', ')}`,
    ).toBeGreaterThan(0)
  }
})

test('Note_Editor fixture covers depths 1-5, wrapping, every prose size, both directions', async ({
  page,
}) => {
  const editor = page.locator('[data-fixture-id="note-editor"]')

  for (const dir of ['ltr', 'rtl'] as const) {
    await expect(editor.locator(`[data-note-editor-canvas][data-dir="${dir}"]`)).toHaveCount(
      PROSE_SIZE_COUNT,
    )
  }

  for (let size = LAYOUT_TOKENS.proseSizeMin; size <= LAYOUT_TOKENS.proseSizeMax; size++) {
    await expect(editor.locator(`[data-note-editor-canvas][data-prose-size="${size}"]`)).toHaveCount(2)
  }

  // One canvas per direction per size, each carrying depths 1-5 and a wrapped label.
  const canvases = PROSE_SIZE_COUNT * 2
  for (let depth = 1; depth <= MAX_TASK_DEPTH; depth++) {
    await expect(editor.locator(`li[data-type="taskItem"][data-depth="${depth}"]`).first()).toBeVisible()
  }
  await expect(editor.locator('li[data-wrapped="true"]')).toHaveCount(canvases)

  // The wrapped label really does wrap: taller than a single line box.
  const wrapped = editor.locator('li[data-wrapped="true"]').first()
  const size = await wrapped.locator('p').boundingBox()
  expect(size).not.toBeNull()
  expect(size!.height).toBeGreaterThan(LAYOUT_TOKENS.proseSizeMin * LAYOUT_TOKENS.proseLineHeight * 1.5)
})
