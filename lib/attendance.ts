// Working time and pay. Plain arithmetic, used by the server and shown as it is on screen.
// Minutes for time, integer paise for money.

export const STATUSES = ['present', 'half', 'absent', 'leave_paid', 'leave_unpaid', 'holiday', 'off'] as const
export type DayStatus = (typeof STATUSES)[number]
export const STATUS_LABEL: Record<DayStatus, string> = { present: 'Present', half: 'Half day', absent: 'Absent', leave_paid: 'Paid leave', leave_unpaid: 'Unpaid leave', holiday: 'Holiday', off: 'Weekly off' }
export type PayBasis = 'monthly' | 'daily' | 'hourly'
export const BASIS_LABEL: Record<PayBasis, string> = { monthly: 'per month', daily: 'per day', hourly: 'per hour' }

export type ShiftTimes = { start: string; end: string; breakMinutes: number; graceMinutes: number }
export type Break = { start: number; end: number | null }

export const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))
/** How long the shift is, without its break. Ends the next day when the end is before the start. */
export const shiftLength = (s: ShiftTimes) => ((minutesOf(s.end) - minutesOf(s.start) + 1440) % 1440 || 1440) - s.breakMinutes

/**
 * What one day's times come to. `start` is the moment the shift begins (null without a shift).
 * Being a few minutes late within the grace time does not count; after it, all of it does.
 */
export function workDay(x: { checkIn: number; checkOut: number | null; breaks: Break[]; shift: ShiftTimes | null; start: number | null }) {
  const min = (ms: number) => Math.max(0, Math.floor(ms / 60_000))
  const late = x.shift && x.start !== null ? min(x.checkIn - x.start) : 0
  const zero = { worked: 0, late: late > (x.shift?.graceMinutes ?? 0) ? late : 0, early: 0, overtime: 0 }
  if (x.checkOut === null) return zero
  const rest = x.breaks.reduce((a, b) => a + Math.max(0, (b.end ?? x.checkOut!) - b.start), 0)
  const worked = min(x.checkOut - x.checkIn - rest)
  if (!x.shift || x.start === null) return { ...zero, worked }
  const planned = shiftLength(x.shift)
  const end = x.start + (planned + x.shift.breakMinutes) * 60_000
  return { ...zero, worked, early: min(end - x.checkOut), overtime: Math.max(0, worked - planned) }
}

export type PayInput = {
  basis: PayBasis
  salary: number
  overtimeRate: number
  daysInMonth: number
  /** Days of this month the person was employed. */
  employed: number
  present: number
  half: number
  paidLeave: number
  unpaidLeave: number
  absent: number
  holiday: number
  off: number
  /** Working days that are over but that nobody marked. They are not paid. */
  unmarked: number
  worked: number
  overtime: number
}
const rupee = (paise: number) => Math.round(paise / 100) * 100

/** Salary for the month. Monthly staff lose a day's share for each day missed; others are paid for what they worked. */
export function calcPay(p: PayInput) {
  const missed = p.absent + p.unpaidLeave + p.unmarked + p.half / 2
  const days = p.basis === 'monthly' ? Math.max(0, p.employed - missed) : p.present + p.half / 2 + p.paidLeave
  const full = p.basis === 'monthly' ? rupee((p.salary * p.employed) / p.daysInMonth) : 0
  // Overtime with a rate of its own is paid at that rate only, not twice.
  const plainMinutes = p.worked - (p.overtimeRate ? p.overtime : 0)
  const basic = p.basis === 'monthly' ? rupee((p.salary * days) / p.daysInMonth) : p.basis === 'daily' ? rupee(p.salary * days) : rupee((p.salary * plainMinutes) / 60)
  return { days, basic, leaveDeduction: p.basis === 'monthly' ? full - basic : 0, overtimePay: rupee((p.overtimeRate * p.overtime) / 60) }
}
export const hours = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`
