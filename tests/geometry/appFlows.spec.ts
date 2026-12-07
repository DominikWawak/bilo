import { expect, test, type Page } from '@playwright/test'

/**
 * End-to-end checks of the user-facing flows the app-polish pass changed,
 * run against the real app (`/`) with seeded storage.
 *
 * app-polish Requirements 4.2, 4.3, 5.2, 5.3, 5.4, 5.5, 5.9, 7.5.
 */

type SeedNote = { id: string; title: string; body: string; sectionId: string | null; linkedDateKey?: string | null; calendarOnly?: boolean }

const seed = async (page: Page, notes: SeedNote[], sections: { id: string; name: string }[] = []) => {
  await page.addInitScript(
    ({ notes, sections }) => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', '1')
      localStorage.clear()
      localStorage.setItem('bilo-welcome-shown', '1')
      localStorage.setItem(
        'bilo-notes-store',
        JSON.stringify(notes.map((n, i) => ({ linkedDateKey: null, calendarOnly: false, ...n, updatedAt: 1_700_000_000_000 - i }))),
      )
      localStorage.setItem(
        'bilo-sections-store',
        JSON.stringify(sections.map((s, i) => ({ ...s, createdAt: i, showOnCalendar: false }))),
      )
      localStorage.setItem(
        'bilo-interface-state',
        JSON.stringify({ sidebarOpen: true, sidebarPinned: true, sidebarWidth: 280, collapsedSectionIds: [] }),
      )
    },
    { notes, sections },
  )
  await page.goto('/')
}

const sidebar = (page: Page) => page.locator('.sidebar-drawer')
const noteRow = (page: Page, title: string) => sidebar(page).locator('.notes-list li', { hasText: title })

test.describe('section deletion keeps its notes', () => {
  test('asks first, defaults to Cancel, then moves the notes out', async ({ page }) => {
    await seed(
      page,
      [
        { id: 'n1', title: 'Alpha', body: '<p>Alpha</p>', sectionId: 's1' },
        { id: 'n2', title: 'Beta', body: '<p>Beta</p>', sectionId: 's1' },
        { id: 'n3', title: 'Loose', body: '<p>Loose</p>', sectionId: null },
      ],
      [{ id: 's1', name: 'Work' }],
    )

    const header = sidebar(page).locator('.section-group-header', { hasText: 'Work' })
    await header.locator('.section-menu-btn').click()
    await page.getByRole('button', { name: 'Delete section' }).click()

    const dialog = page.getByRole('alertdialog', { name: 'Delete “Work”?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('2 notes')
    // Destructive dialog: initial focus on Cancel, so Enter does not delete.
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(header).toBeVisible()

    // Escape also cancels.
    await header.locator('.section-menu-btn').click()
    await page.getByRole('button', { name: 'Delete section' }).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('alertdialog')).toBeHidden()
    await expect(header).toBeVisible()

    // Tab stays inside the dialog.
    await header.locator('.section-menu-btn').click()
    await page.getByRole('button', { name: 'Delete section' }).click()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Delete section' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' })).toBeFocused()

    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete section' }).click()
    await expect(page.getByRole('alertdialog')).toBeHidden()
    await expect(sidebar(page).locator('.section-group-header', { hasText: 'Work' })).toHaveCount(0)
    for (const title of ['Alpha', 'Beta', 'Loose']) await expect(noteRow(page, title)).toHaveCount(1)

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('bilo-notes-store') ?? '[]'))
    expect(stored.map((n: { sectionId: string | null }) => n.sectionId)).toEqual([null, null, null])

    // Survives a reload.
    await page.reload()
    for (const title of ['Alpha', 'Beta', 'Loose']) await expect(noteRow(page, title)).toHaveCount(1)
  })

  test('an empty section is deleted without a dialog', async ({ page }) => {
    await seed(page, [{ id: 'n1', title: 'Only', body: '<p>Only</p>', sectionId: null }], [{ id: 's1', name: 'Empty one' }])
    const header = sidebar(page).locator('.section-group-header', { hasText: 'Empty one' })
    await expect(sidebar(page)).toContainText('No notes in this section')
    await header.locator('.section-menu-btn').click()
    await page.getByRole('button', { name: 'Delete section' }).click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(header).toHaveCount(0)
  })
})

test.describe('note deletion can be undone', () => {
  test('Restore brings the note back exactly, with its section', async ({ page }) => {
    await seed(
      page,
      [
        { id: 'n1', title: 'Keep me', body: '<p>Important <strong>text</strong></p>', sectionId: 's1' },
        { id: 'n2', title: 'Other', body: '<p>Other</p>', sectionId: null },
      ],
      [{ id: 's1', name: 'Work' }],
    )
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem('bilo-notes-store') ?? '[]').find((n: { id: string }) => n.id === 'n1'))

    const row = noteRow(page, 'Keep me')
    await row.hover()
    await row.getByRole('button', { name: 'Delete note' }).click()
    await expect(noteRow(page, 'Keep me')).toHaveCount(0)

    const notice = page.getByRole('status').filter({ hasText: 'Deleted “Keep me”' })
    await expect(notice).toBeVisible()
    await notice.getByRole('button', { name: 'Restore' }).click()
    await expect(notice).toBeHidden()

    const workGroup = sidebar(page).locator('.section-group', { hasText: 'Work' })
    await expect(workGroup.locator('.notes-list li', { hasText: 'Keep me' })).toHaveCount(1)
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('bilo-notes-store') ?? '[]').find((n: { id: string }) => n.id === 'n1'))
    expect(after).toEqual(before)
  })

  test('the notice stays for at least 5 seconds', async ({ page }) => {
    await seed(page, [{ id: 'n1', title: 'Gone soon', body: '<p>x</p>', sectionId: null }, { id: 'n2', title: 'Stay', body: '<p>y</p>', sectionId: null }])
    const row = noteRow(page, 'Gone soon')
    await row.hover()
    await row.getByRole('button', { name: 'Delete note' }).click()
    await page.mouse.move(0, 0)
    const notice = page.getByRole('status').filter({ hasText: 'Deleted' })
    await page.waitForTimeout(5000)
    await expect(notice).toBeVisible()
  })
})

test.describe('empty states', () => {
  test('deleting the last note leaves real empty states, not a dead editor', async ({ page }) => {
    await seed(page, [{ id: 'n1', title: 'Last', body: '<p>Last</p>', sectionId: null }])
    const row = noteRow(page, 'Last')
    await row.hover()
    await row.getByRole('button', { name: 'Delete note' }).click()

    await expect(page.getByRole('heading', { name: 'No note open' })).toBeVisible()
    await expect(sidebar(page)).toContainText('No notes yet.')
    await expect(page.locator('.ProseMirror')).toHaveCount(0)

    // The welcome note does not come back on reload.
    await page.reload()
    await expect(page.getByRole('heading', { name: 'No note open' })).toBeVisible()

    await page.locator('.workspace-empty').getByRole('button', { name: 'New note' }).click()
    await expect(page.locator('.ProseMirror')).toBeVisible()
    await expect(sidebar(page).locator('.notes-list li')).toHaveCount(1)
  })

  test('Search notes from the empty workspace opens the palette', async ({ page }) => {
    await seed(page, [{ id: 'n1', title: 'Last', body: '<p>Last</p>', sectionId: null }])
    const row = noteRow(page, 'Last')
    await row.hover()
    await row.getByRole('button', { name: 'Delete note' }).click()
    await page.locator('.workspace-empty').getByRole('button', { name: 'Search notes' }).click()
    await expect(page.locator('.search-palette, [class*="search-"] input').first()).toBeVisible()
  })
})

test('the /agent statement appears in the app, Escape returns to the caret, body unchanged', async ({ page }) => {
  let dialogSeen = false
  page.on('dialog', async (d) => { dialogSeen = true; await d.dismiss() })
  await seed(page, [{ id: 'n1', title: 'Doc', body: '<p>Hello world</p>', sectionId: null }])

  const pm = page.locator('.ProseMirror')
  await pm.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.keyboard.type('/agent')
  await page.keyboard.press('Enter')

  const info = page.locator('.editor-info-bar')
  await expect(info).toContainText('MCP tools')
  await expect(info.getByRole('button', { name: 'Close' })).toBeFocused()
  await page.keyboard.type('zz')
  await page.keyboard.press('Escape')
  await expect(info).toBeHidden()
  expect(dialogSeen).toBe(false)

  // Focus is back in the editor at the same place: typing lands on the new line.
  await page.keyboard.type('next')
  await expect(pm.locator('p').nth(0)).toHaveText('Hello world')
  await expect(pm.locator('p').nth(1)).toHaveText('next')
  await expect(pm).not.toContainText('zz')
})

test('calendar next from 31 January lands on February, not March', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2025, 0, 31, 10, 0, 0))
  await seed(page, [{ id: 'n1', title: 'Doc', body: '<p>x</p>', sectionId: null }])
  await sidebar(page).getByRole('button', { name: 'Calendar' }).click()
  const period = page.locator('.cal-period')
  await expect(period).toHaveText('January 2025')
  await page.locator('.cal-nav-btn').nth(1).click()
  await expect(period).toHaveText('February 2025')
  await page.locator('.cal-nav-btn').nth(1).click()
  await expect(period).toHaveText('March 2025')
  await page.locator('.cal-nav-btn').nth(0).click()
  await page.locator('.cal-nav-btn').nth(0).click()
  await expect(period).toHaveText('January 2025')
})
