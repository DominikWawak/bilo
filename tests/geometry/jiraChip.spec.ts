import { expect, test, type Locator, type Page } from '@playwright/test'

/**
 * Jira_Chip geometry and deletion specs.
 *
 * Two kinds of assertion live here, and they need two different fixtures:
 *
 * 1. The 4-12px horizontal gap (criterion 1.1) between a Jira_Chip's outer
 *    edge and the nearest edge of the next non-whitespace character,
 *    including chip-followed-by-chip. This is answerable from a static
 *    fixture (`jira-chip-gap`) carrying the real `.jira-inline-chip` markup
 *    `JiraTicketNodeView`/`JiraTicketNode.renderHTML` produce, because the gap
 *    is purely a function of the committed stylesheet and layout — no editor
 *    interaction is involved in measuring it.
 *
 * 2. The two Backspace behaviours (criteria 1.13, 1.14). These are decisions
 *    made inside a real ProseMirror transaction by the `JiraChipBackspace`
 *    keymap in TiptapEditor.tsx, reading live editor state. A static fixture
 *    cannot exercise that — there is no editor, no transaction, no keymap.
 *    `src/features/notes/__tests__/jiraInsert.property.test.ts` already covers
 *    the pure decision (`planJiraBackspace`) at the unit level across
 *    generated inputs; what remains uniquely answerable by rendering is
 *    whether the real keymap actually fires against a real document. The
 *    `jira-chip-backspace` fixture mounts the real exported `TiptapEditor`
 *    component (same extensions, same keymap, same node view) so this spec
 *    drives real keyboard input against it.
 *
 * Trade-off, documented rather than hidden: the live fixture skips exercising
 * `openUrl`/reminder paths that call Tauri's `invoke()`, since neither runs on
 * caret placement or Backspace. The spec never clicks the chip itself.
 *
 * Requirements: 1.1, 1.10, 1.13, 1.14
 */

const MIN_GAP_PX = 4
const MAX_GAP_PX = 12

test.beforeEach(async ({ page }) => {
  await page.goto('/fixtures.html')
  await expect(page.locator('[data-fixtures-ready="true"]')).toBeVisible()
})

/** Horizontal gap between the right edge of `a` and the left edge of `b` (LTR). */
const horizontalGap = async (a: Locator, b: Locator): Promise<number> => {
  const [boxA, boxB] = await Promise.all([a.boundingBox(), b.boundingBox()])
  expect(boxA, 'first element has no layout box').not.toBeNull()
  expect(boxB, 'second element has no layout box').not.toBeNull()
  return boxB!.x - (boxA!.x + boxA!.width)
}

/**
 * Gap between the chip's right edge and the first non-whitespace character
 * that follows it OUTSIDE the chip's own subtree. The chip itself contains
 * text nodes (the ticket key, in `.jira-ic-key`) — walking every text node in
 * the paragraph without excluding the chip's subtree would find that text
 * first, since it is earlier in document order than the sibling content.
 */
const measureGapAfterChip = (para: Locator): Promise<number | null> =>
  para.evaluate((el) => {
    const chipWrapper = el.querySelector('.jira-inline-chip')!.closest('span')!
    const chipEl = el.querySelector('.jira-inline-chip') as HTMLElement
    const chipRect = chipEl.getBoundingClientRect()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let targetRect: DOMRect | null = null
    let node: Node | null
    while ((node = walker.nextNode())) {
      // Skip text nodes inside the chip's own subtree (e.g. the ticket key).
      if (chipWrapper.contains(node)) continue
      const text = node.textContent ?? ''
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]
        if (ch && !/\s/u.test(ch)) {
          const range = document.createRange()
          range.setStart(node, i)
          range.setEnd(node, i + 1)
          targetRect = range.getBoundingClientRect()
          break
        }
      }
      if (targetRect) break
    }
    if (!targetRect) return null
    return targetRect.left - chipRect.right
  })

/* ── Criterion 1.1 — the gap ─────────────────────────────────────── */

test.describe('Jira_Chip horizontal gap', () => {
  test('chip followed by a letter renders 4-12px of gap', async ({ page }) => {
    const host = page.locator('[data-fixture-id="jira-chip-gap"]')
    const para = host.locator('p[data-gap-case="chip-then-letter"]')

    // The next non-whitespace character is the first glyph of "next word".
    // Measure against the text node's own box via a zero-width probe span is
    // unnecessary here: the paragraph's own text starts immediately after the
    // chip and its nbsp, so bounding the chip and the paragraph's right-hand
    // text run brackets the gap. Use the browser to find the first non-space
    // character's client rect through a Range.
    const gap = await measureGapAfterChip(para)

    expect(gap, 'no non-whitespace character found after the chip').not.toBeNull()
    expect(gap!).toBeGreaterThanOrEqual(MIN_GAP_PX)
    expect(gap!).toBeLessThanOrEqual(MAX_GAP_PX)
  })

  test('chip followed by punctuation renders 4-12px of gap', async ({ page }) => {
    const host = page.locator('[data-fixture-id="jira-chip-gap"]')
    const para = host.locator('p[data-gap-case="chip-then-punctuation"]')

    const gap = await measureGapAfterChip(para)

    expect(gap, 'no non-whitespace character found after the chip').not.toBeNull()
    expect(gap!).toBeGreaterThanOrEqual(MIN_GAP_PX)
    expect(gap!).toBeLessThanOrEqual(MAX_GAP_PX)
  })

  test('chip followed by a second chip renders 4-12px of gap', async ({ page }) => {
    const host = page.locator('[data-fixture-id="jira-chip-gap"]')
    const para = host.locator('p[data-gap-case="chip-then-chip"]')
    const chips = para.locator('.jira-inline-chip')

    const gap = await horizontalGap(chips.nth(0), chips.nth(1))
    expect(gap).toBeGreaterThanOrEqual(MIN_GAP_PX)
    expect(gap).toBeLessThanOrEqual(MAX_GAP_PX)
  })
})

/* ── Criteria 1.13 / 1.14 — Backspace around the chip ────────────── */

/** Place the caret immediately before the last occurrence of `word` in the
 * paragraph the way a user would: click the paragraph's trailing edge (clear
 * of the chip), press End, then ArrowLeft once per character of `word`. This
 * goes through ProseMirror's own selection handling, so the editor state and
 * the DOM selection agree before the next key press. Setting a DOM Range
 * directly does not: ProseMirror syncs it asynchronously, and a Backspace
 * pressed straight away acts on the stale selection from the click. */
const placeCaretAtStartOfWord = async (page: Page, paragraph: Locator, word: string) => {
  const box = await paragraph.boundingBox()
  expect(box).not.toBeNull()
  const text = await paragraph.evaluate((el) => el.textContent ?? '')
  expect(text.endsWith(word), `paragraph text ${JSON.stringify(text)} must end with ${JSON.stringify(word)}`).toBe(true)
  await paragraph.click({ position: { x: box!.width - 2, y: box!.height / 2 } })
  // Under a loaded parallel run the click can land before the editor has
  // focus, and keys pressed then are lost. Wait for focus, then confirm the
  // caret really sits right before `word` before handing back.
  await expect(paragraph.locator('xpath=ancestor::*[contains(@class,"ProseMirror")][1]')).toHaveClass(/ProseMirror-focused/)
  const textAfterCaret = () =>
    paragraph.evaluate((el) => {
      const sel = window.getSelection()
      if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null
      const range = document.createRange()
      range.setStart(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset)
      range.setEnd(el, el.childNodes.length)
      return range.toString()
    })
  await expect
    .poll(async () => {
      await page.keyboard.press('End')
      for (let i = 0; i < [...word].length; i++) await page.keyboard.press('ArrowLeft')
      return textAfterCaret()
    }, { message: `caret before ${JSON.stringify(word)}` })
    .toBe(word)
}

test.describe('Jira_Chip Backspace behaviour', () => {
  test('Backspace right after the separator deletes only the separator, chip stays intact', async ({
    page,
  }) => {
    const host = page.locator('[data-fixture-id="jira-chip-backspace"]')
    const para = host.locator('.ProseMirror p').first()
    await expect(para.locator('.jira-inline-chip')).toHaveCount(1)

    // Caret immediately after the nbsp separator: the start of "after".
    await placeCaretAtStartOfWord(page, para, 'after')
    await page.keyboard.press('Backspace')

    // The chip survives as one intact node, with its attributes untouched.
    // The React NodeView does not mirror node attrs onto DOM attributes, so
    // the attrs are read back through what the NodeView renders from them:
    // the ticket key text, the status-category class, and the open-link title.
    const chip = para.locator('.jira-inline-chip')
    await expect(chip).toHaveCount(1)
    await expect(chip.locator('.jira-ic-key')).toHaveText('LM-4040')
    await expect(chip).toHaveClass(/jira-cat-inProgress/)
    await expect(chip).toHaveAttribute('title', 'Click to open LM-4040 in Jira')

    // Only the separator is gone: "Before <chip>after" — no space between the
    // chip's rendered text and "after" any more, and surrounding text intact.
    const text = await para.evaluate((el) => el.textContent ?? '')
    expect(text.startsWith('Before ')).toBe(true)
    expect(text.endsWith('after')).toBe(true)
    expect(text.includes('\u00A0after') || text.includes(' after')).toBe(false)
  })

  test('Backspace right after the chip removes the whole node, surrounding text unchanged', async ({
    page,
  }) => {
    const host = page.locator('[data-fixture-id="jira-chip-backspace"]')
    const para = host.locator('.ProseMirror p').first()
    await expect(para.locator('.jira-inline-chip')).toHaveCount(1)

    // Caret immediately before the separator == immediately after the chip.
    // Place it at the start of the nbsp+"after" run, then the chip is the
    // inline node directly behind that position.
    await placeCaretAtStartOfWord(page, para, '\u00A0after')
    await page.keyboard.press('Backspace')

    // The whole node is gone in one keystroke.
    await expect(para.locator('.jira-inline-chip')).toHaveCount(0)

    // Surrounding text is untouched: "Before " and the separator + "after" remain.
    const text = await para.evaluate((el) => el.textContent ?? '')
    expect(text).toBe('Before \u00A0after')
  })
})
