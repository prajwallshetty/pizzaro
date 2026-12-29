export const TZ = process.env.POS_TIMEZONE || 'Asia/Kolkata'

const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, dateStyle: 'short' })
const whenFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
})

/** Calendar date in the shop's timezone, YYYY-MM-DD. */
export const localDate = (ms: number) => dateFmt.format(ms)

/** A sale at 00:40 belongs to the previous day when the shop's day starts at 4. */
export const businessDate = (ms: number, dayStartHour: number) =>
  localDate(ms - dayStartHour * 3_600_000)

export const formatWhen = (ms: number) => {
  const p = Object.fromEntries(whenFmt.formatToParts(ms).map((x) => [x.type, x.value]))
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${p.dayPeriod.toUpperCase()}`
}

/** Indian financial year (April to March) of a date: 2026-12-29 -> "26-27". */
export function financialYear(date: string): string {
  const [y, m] = date.split('-').map(Number)
  const start = m >= 4 ? y : y - 1
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`
}
