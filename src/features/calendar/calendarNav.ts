/**
 * Calendar_Cursor stepping for the calendar's previous / next buttons
 * (app-polish Requirement 7.5).
 *
 * `Date.prototype.setMonth` overflows: 31 January + 1 month is 3 March, so the
 * old "next" button skipped February whenever the cursor sat on a day the
 * target month does not have. Year and month steps here keep the day of month
 * when the target month has it and otherwise clamp to that month's last day.
 * Week and day steps move by 7 and 1 calendar days.
 *
 * All arithmetic is on local calendar dates (year, month, day). The returned
 * Date is local midnight, so a DST change between two dates cannot shift the
 * result by an hour into the neighbouring day.
 */

export type CalView = 'year' | 'month' | 'week' | 'day'

const daysInMonth = (year: number, month: number): number => new Date(year, month + 1, 0).getDate()

/** Adds `months` to a local date, clamping the day to the target month's length. */
export const addMonthsClamped = (date: Date, months: number): Date => {
  const total = date.getFullYear() * 12 + date.getMonth() + months
  const year = Math.floor(total / 12)
  const month = total - year * 12
  const day = Math.min(date.getDate(), daysInMonth(year, month))
  return new Date(year, month, day)
}

/** Adds `days` calendar days to a local date. */
export const addDaysLocal = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

/** The cursor after one previous (-1) or next (+1) step in `view`. */
export const stepCursor = (cursor: Date, view: CalView, dir: -1 | 1): Date => {
  switch (view) {
    case 'year':
      return addMonthsClamped(cursor, 12 * dir)
    case 'month':
      return addMonthsClamped(cursor, dir)
    case 'week':
      return addDaysLocal(cursor, 7 * dir)
    case 'day':
      return addDaysLocal(cursor, dir)
  }
}
