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

export const formatWhen = (at: number | Date) => {
  const p = Object.fromEntries(whenFmt.formatToParts(at).map((x) => [x.type, x.value]))
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} ${p.dayPeriod.toUpperCase()}`
}

/** Financial year of a date: 2026-12-29 -> "26-27" (April start) or "26" (January start). */
export function financialYear(date: string, startMonth = 4): string {
  const [y, m] = date.split('-').map(Number)
  const two = (n: number) => String(n % 100).padStart(2, '0')
  if (startMonth === 1) return two(y)
  const start = m >= startMonth ? y : y - 1
  return `${two(start)}-${two(start + 1)}`
}

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** "2026-12-29" -> "Tue 29 Dec" */
export const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' })

/** Hour 0-23 in the shop's timezone. */
export const localHour = (ms: number) =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(ms))

/** The moment a clock in the shop shows this time on this date. */
export function shopTime(date: string, hhmm: string): number {
  const wall = Date.parse(`${date}T${hhmm}:00Z`)
  const seen = (ms: number) => {
    const p = Object.fromEntries(clockFmt.formatToParts(ms).map((x) => [x.type, x.value]))
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`)
  }
  // Two rounds settle places where the clocks change.
  let at = wall
  for (let i = 0; i < 2; i++) at += wall - seen(at)
  return at
}
const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** "09:05" on the shop's clock. */
export const clock = (at: number | Date) => {
  const p = Object.fromEntries(clockFmt.formatToParts(at).map((x) => [x.type, x.value]))
  return `${p.hour}:${p.minute}`
}
