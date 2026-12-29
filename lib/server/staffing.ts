import { calcPay, workDay, type Break, type DayStatus, type PayBasis, type PayInput } from '../attendance'
import { AppError } from '../errors'
import { rupees } from '../pricing'
import { addDays, businessDate, clock, financialYear, shopTime } from '../time'
import type { ShopInfo } from '../types'
import { checkOpen, owed, post, reverse } from './books'
import { audit, getSettings, inTx, isUniqueError, nextNumber, Prisma, type Actor, type DB, type Tx } from './db'

const withPlan = { workShift: true, roster: { include: { workShift: true } } } satisfies Prisma.EmployeeInclude
type Planned = Prisma.EmployeeGetPayload<{ include: typeof withPlan }>
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

/** The shift someone should work on a date, or null for a day off. */
export function planFor(e: Planned, date: string) {
  const row = e.roster.find((r) => r.weekday === weekday(date))
  if (row && !row.workShiftId) return { off: true, shift: null }
  return { off: false, shift: row?.workShift ?? e.workShift }
}

/** Someone still at work may have come yesterday: a night shift ends the next morning. */
const openDay = (tx: Tx, employeeId: number, now: number) =>
  tx.attendance.findFirst({ where: { employeeId, checkIn: { gt: new Date(now - 20 * 3_600_000) }, checkOut: null }, include: { workShift: true }, orderBy: { id: 'desc' } })

type Row = Prisma.AttendanceGetPayload<{ include: { workShift: true } }>
const times = (a: Pick<Row, 'date' | 'workShift'>, checkIn: number, checkOut: number | null, breaks: Break[]) =>
  workDay({ checkIn, checkOut, breaks, shift: a.workShift, start: a.workShift ? shopTime(a.date, a.workShift.start) : null })

export const CLOCK = ['in', 'out', 'break', 'resume'] as const
export async function clockAction(db: DB, employeeId: number, what: (typeof CLOCK)[number], who: Actor, now = Date.now()) {
  await inTx(db, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Employee" WHERE id = ${employeeId} FOR UPDATE`
    const e = await tx.employee.findUnique({ where: { id: employeeId }, include: withPlan })
    if (!e?.active) throw new AppError(404, 'NOT_FOUND', 'Employee not found.')
    const s = await getSettings(tx)
    const open = await openDay(tx, employeeId, now)
    if (what === 'in') {
      if (open) throw new AppError(409, 'ALREADY_IN', `${e.name} is already checked in since ${clock(open.checkIn!)}.`)
      const date = businessDate(now, s.numbering.dayStartHour)
      const old = await tx.attendance.findUnique({ where: { employeeId_date: { employeeId, date } } })
      if (old?.checkIn) throw new AppError(409, 'ALREADY_DONE', `${e.name} already worked ${clock(old.checkIn)} to ${clock(old.checkOut!)} today. Correct the day instead.`)
      const { shift } = planFor(e, date)
      const day = { date, workShift: shift }
      const data = { status: 'present', workShiftId: shift?.id ?? null, checkIn: new Date(now), checkOut: null, breaks: [], userName: who.name, ...times(day, now, null, []) }
      await tx.attendance.upsert({ where: { employeeId_date: { employeeId, date } }, create: { employeeId, date, ...data }, update: data })
    } else {
      if (!open) throw new AppError(409, 'NOT_IN', `${e.name} is not checked in.`)
      const breaks = structuredClone(open.breaks) as Break[]
      const resting = breaks.at(-1)?.end === null
      if (what === 'break') {
        if (resting) throw new AppError(409, 'RESTING', `${e.name} is already on a break.`)
        breaks.push({ start: now, end: null })
      } else if (resting) breaks.at(-1)!.end = now
      else if (what === 'resume') throw new AppError(409, 'NOT_RESTING', `${e.name} is not on a break.`)
      await tx.attendance.update({ where: { id: open.id }, data: { breaks, ...(what === 'out' && { checkOut: new Date(now), ...times(open, open.checkIn!.getTime(), now, breaks) }) } })
    }
  })
}

export type DayInput = { employeeId: number; date: string; status: DayStatus; workShiftId: number | null; checkIn: string | null; checkOut: string | null; breakMinutes: number; note: string }
/** Enter or correct a day by hand. Always logged; months with an approved payslip are closed. */
export const setDay = (db: DB, x: DayInput, who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    const e = await tx.employee.findUnique({ where: { id: x.employeeId } })
    if (!e) throw new AppError(404, 'NOT_FOUND', 'Employee not found.')
    if (x.date < e.joinedOn || (e.leftOn && x.date > e.leftOn)) throw new AppError(400, 'NOT_EMPLOYED', `${e.name} did not work here on that date.`)
    const today = businessDate(now, (await getSettings(tx)).numbering.dayStartHour)
    const works = x.status === 'present' || x.status === 'half'
    if (works && x.date > today) throw new AppError(400, 'FUTURE', 'That day is still to come. Only leave and days off can be planned.')
    if (await tx.payslip.count({ where: { employeeId: e.id, month: x.date.slice(0, 7), cancelledAt: null } })) throw new AppError(409, 'PAID', 'The payslip for that month is approved. Cancel it first.')
    const workShift = x.workShiftId ? await tx.workShift.findUniqueOrThrow({ where: { id: x.workShiftId } }) : null
    let clocks: Pick<Row, 'checkIn' | 'checkOut' | 'worked' | 'late' | 'early' | 'overtime'> & { breaks: Break[] } = { checkIn: null, checkOut: null, breaks: [], worked: 0, late: 0, early: 0, overtime: 0 }
    if (works && x.checkIn) {
      const start = shopTime(x.date, x.checkIn)
      const end = x.checkOut ? shopTime(x.checkOut < x.checkIn ? addDays(x.date, 1) : x.date, x.checkOut) : null
      if (start > now || (end && end > now)) throw new AppError(400, 'FUTURE', 'That time is still to come.')
      if (!end && x.date < today) throw new AppError(400, 'NO_END', 'Enter when they left.')
      if (end && x.breakMinutes * 60_000 >= end - start) throw new AppError(400, 'BREAK', 'The break is longer than the working time.')
      const breaks = x.breakMinutes && end ? [{ start, end: start + x.breakMinutes * 60_000 }] : []
      clocks = { checkIn: new Date(start), checkOut: end ? new Date(end) : null, breaks, ...times({ date: x.date, workShift }, start, end, breaks) }
    }
    const data = { status: x.status, workShiftId: x.workShiftId, note: x.note, userName: who.name, ...clocks }
    await tx.attendance.upsert({ where: { employeeId_date: { employeeId: e.id, date: x.date } }, create: { employeeId: e.id, date: x.date, ...data }, update: data })
    await audit(tx, who, 'attendance.set', `${e.name}, ${x.date}: ${x.status.replace('_', ' ')}${x.checkIn ? ` ${x.checkIn} to ${x.checkOut ?? ''}` : ''}${x.note && ` (${x.note})`}`)
  })

const monthDays = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()
const daysOf = (month: string) => Array.from({ length: monthDays(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)

export type DayCell = { date: string; status: DayStatus | 'unmarked' | 'coming' | 'away'; worked: number; late: number; early: number; overtime: number; checkIn: string; checkOut: string; note: string; workShiftId: number | null }

/** Everyone's month, day by day: what was marked, and what the schedule says for the rest. */
export async function monthSheet(db: Tx, month: string, today: string, only?: number) {
  const days = daysOf(month)
  const people = await db.employee.findMany({
    where: { id: only, joinedOn: { lte: days.at(-1) }, OR: [{ leftOn: null }, { leftOn: { gte: days[0] } }] },
    include: { ...withPlan, attendance: { where: { date: { startsWith: month } } } }, orderBy: { name: 'asc' },
  })
  const holidays = new Map((await db.holiday.findMany({ where: { date: { startsWith: month } } })).map((h) => [h.date, h.name]))
  return people.map((e) => {
    const cells: DayCell[] = days.map((date) => {
      const a = e.attendance.find((x) => x.date === date)
      const plan = planFor(e, date)
      const base = { date, worked: 0, late: 0, early: 0, overtime: 0, checkIn: '', checkOut: '', note: holidays.get(date) ?? '', workShiftId: plan.shift?.id ?? null }
      if (date < e.joinedOn || (e.leftOn && date > e.leftOn)) return { ...base, status: 'away' }
      if (a) return { date, status: a.status as DayStatus, worked: a.worked, late: a.late, early: a.early, overtime: a.overtime, checkIn: a.checkIn ? clock(a.checkIn) : '', checkOut: a.checkOut ? clock(a.checkOut) : '', note: a.note, workShiftId: a.workShiftId }
      if (holidays.has(date)) return { ...base, status: 'holiday' }
      if (plan.off) return { ...base, status: 'off' }
      return { ...base, status: date >= today ? 'coming' : 'unmarked' }
    })
    const n = (s: DayCell['status']) => cells.filter((c) => c.status === s).length
    const sum = (k: 'worked' | 'late' | 'early' | 'overtime') => cells.reduce((a, c) => a + c[k], 0)
    const totals = {
      employed: cells.length - n('away'), present: n('present'), half: n('half'), absent: n('absent'), paidLeave: n('leave_paid'), unpaidLeave: n('leave_unpaid'), holiday: n('holiday'), off: n('off'),
      unmarked: n('unmarked'), worked: sum('worked'), lateDays: cells.filter((c) => c.late).length, late: sum('late'), early: sum('early'), overtime: sum('overtime'),
    }
    const due = totals.present + totals.half + totals.absent + totals.unpaidLeave + totals.unmarked
    return { id: e.id, code: e.code, name: e.name, designation: e.designation, cells, totals, attendance: due ? Math.round(((totals.present + totals.half / 2) / due) * 100) : null }
  })
}

/** Who is here now, who is late and who is missing. */
export async function todayBoard(db: Tx, now: number) {
  const date = businessDate(now, (await getSettings(db)).numbering.dayStartHour)
  const people = await db.employee.findMany({ where: { active: true, joinedOn: { lte: date } }, include: { ...withPlan, attendance: { where: { date: { gte: addDays(date, -1), lte: date } }, include: { workShift: true } } }, orderBy: { name: 'asc' } })
  const holiday = await db.holiday.findUnique({ where: { date } })
  const rows = people.map((e) => {
    const last = e.attendance.find((a) => a.checkIn && !a.checkOut && a.checkIn.getTime() > now - 20 * 3_600_000)
    const a = last ?? e.attendance.find((x) => x.date === date)
    const plan = planFor(e, date)
    const breaks = (a?.breaks ?? []) as Break[]
    const working = !!a?.checkIn && !a.checkOut
    const state = working ? (breaks.at(-1)?.end === null ? ('break' as const) : ('working' as const)) : a?.checkOut ? ('left' as const) : a ? (a.status as DayStatus) : holiday ? ('holiday' as const) : plan.off ? ('off' as const) : ('missing' as const)
    const shift = a?.workShift ?? plan.shift
    return {
      id: e.id, code: e.code, name: e.name, designation: e.designation, state, shift: shift ? `${shift.name}, ${shift.start} to ${shift.end}` : '', due: state === 'missing' && !!shift && shopTime(date, shift.start) + shift.graceMinutes * 60_000 < now,
      checkIn: a?.checkIn ? clock(a.checkIn) : '', checkOut: a?.checkOut ? clock(a.checkOut) : '', late: a?.late ?? 0, early: a?.early ?? 0, overtime: a?.overtime ?? 0,
      worked: working ? workDay({ checkIn: a!.checkIn!.getTime(), checkOut: now, breaks, shift: null, start: null }).worked : (a?.worked ?? 0),
    }
  })
  const count = (...s: string[]) => rows.filter((r) => s.includes(r.state)).length
  const here = count('working', 'break', 'left', 'present', 'half')
  const expected = rows.length - count('off', 'holiday', 'leave_paid')
  return { date, holiday: holiday?.name ?? null, rows, totals: { present: here, absent: count('missing', 'absent', 'leave_unpaid'), late: rows.filter((r) => r.late).length, working: count('working', 'break'), worked: rows.reduce((a, r) => a + r.worked, 0), percent: expected > 0 ? Math.min(100, Math.round((here / expected) * 100)) : null } }
}

/** Mark all days nobody filled in, for people who were there but do not check in. */
export const markOpenDays = (db: DB, employeeId: number, month: string, status: 'present' | 'absent', who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    if (await tx.payslip.count({ where: { employeeId, month, cancelledAt: null } })) throw new AppError(409, 'PAID', 'The payslip for that month is approved. Cancel it first.')
    const [sheet] = await monthSheet(tx, month, businessDate(now, (await getSettings(tx)).numbering.dayStartHour), employeeId)
    const open = sheet?.cells.filter((c) => c.status === 'unmarked') ?? []
    await tx.attendance.createMany({ data: open.map((c) => ({ employeeId, date: c.date, status, workShiftId: c.workShiftId, userName: who.name })), skipDuplicates: true })
    if (open.length) await audit(tx, who, 'attendance.fill', `${sheet.name}, ${month}: ${open.length} days marked ${status}`)
    return open.length
  })

// --- Pay ---

export type PayExtras = { bonus: number; deduction: number; advance: number | null; note: string }
export type SlipDetail = Omit<PayInput, 'salary'> & ReturnType<typeof calcPay> & { salary: number; bonus: number; deduction: number; note: string; name: string; code: string; designation: string; joinedOn: string; shop: ShopInfo }

/** What an employee's month comes to, before anything is saved. */
async function workOut(tx: Tx, e: Prisma.EmployeeModel, sheet: Awaited<ReturnType<typeof monthSheet>>[number], month: string, x: PayExtras) {
  const t = sheet.totals
  const input: PayInput = {
    basis: e.payBasis as PayBasis, salary: e.salary, overtimeRate: e.overtimeRate, daysInMonth: monthDays(month), employed: t.employed, present: t.present, half: t.half, paidLeave: t.paidLeave,
    unpaidLeave: t.unpaidLeave, absent: t.absent, holiday: t.holiday, off: t.off, unmarked: t.unmarked, worked: t.worked, overtime: t.overtime,
  }
  const pay = calcPay(input)
  const gross = pay.basic + pay.overtimePay + x.bonus - x.deduction
  const outstanding = await owed(tx, 'advances', { employeeId: e.id })
  const advance = x.advance ?? Math.max(0, Math.min(outstanding, gross))
  return { input, pay, gross, outstanding, advance, net: gross - advance }
}
const NO_EXTRAS: PayExtras = { bonus: 0, deduction: 0, advance: null, note: '' }

export async function payroll(db: Tx, month: string, today: string) {
  const sheets = await monthSheet(db, month, today)
  const people = await db.employee.findMany({ where: { id: { in: sheets.map((s) => s.id) } } })
  const slips = await db.payslip.findMany({ where: { month, cancelledAt: null }, include: { payments: { where: { voidedAt: null } } } })
  return Promise.all(sheets.map(async (sheet) => {
    const e = people.find((p) => p.id === sheet.id)!
    const slip = slips.find((p) => p.employeeId === e.id)
    const w = await workOut(db, e, sheet, month, NO_EXTRAS)
    const paid = slip?.payments.reduce((a, p) => a + p.amount, 0) ?? 0
    return {
      id: e.id, name: e.name, code: e.code, designation: e.designation, basis: e.payBasis as PayBasis, salary: e.salary, totals: sheet.totals, ...w.pay, gross: w.gross, advance: w.advance, net: w.net, outstanding: w.outstanding,
      slip: slip ? { id: slip.id, number: slip.number, gross: slip.gross, advance: slip.advance, net: slip.net, paid, left: slip.net - paid } : null,
    }
  }))
}

/** Fix the month: the cost of the work and the debt to the employee go into the books. */
export async function approvePayslip(db: DB, x: { employeeId: number; month: string } & PayExtras, who: Actor, now = Date.now()) {
  try {
    return await inTx(db, async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Employee" WHERE id = ${x.employeeId} FOR UPDATE`
      const s = await getSettings(tx)
      const today = businessDate(now, s.numbering.dayStartHour)
      if (x.month > today.slice(0, 7)) throw new AppError(400, 'FUTURE', 'That month has not started.')
      const e = await tx.employee.findUniqueOrThrow({ where: { id: x.employeeId } })
      const [sheet] = await monthSheet(tx, x.month, today, e.id)
      if (!sheet) throw new AppError(409, 'NOT_EMPLOYED', `${e.name} did not work here in that month.`)
      if (await tx.attendance.count({ where: { employeeId: e.id, date: { startsWith: x.month }, checkIn: { not: null }, checkOut: null } })) throw new AppError(409, 'STILL_IN', `${e.name} is still checked in. Check out or correct the day first.`)
      const w = await workOut(tx, e, sheet, x.month, x)
      if (w.gross <= 0) throw new AppError(409, 'NOTHING', `There is nothing to pay ${e.name} for this month.`)
      if (w.advance > Math.max(0, w.outstanding)) throw new AppError(409, 'ADVANCE', `${e.name} has only ${rupees(Math.max(0, w.outstanding))} of advances left to take off.`)
      if (w.net < 0) throw new AppError(409, 'NEGATIVE', 'The advance is more than the pay.')
      // Work done in a past month belongs to that month, unless its accounts are closed.
      const end = `${x.month}-${String(monthDays(x.month)).padStart(2, '0')}`
      const date = end < today && !(s.accounts.lockedUntil && end <= s.accounts.lockedUntil) ? end : today
      checkOpen(s, date)
      const fy = financialYear(date, s.numbering.yearStartMonth)
      const number = `PAY/${fy}/${String(await nextNumber(tx, `payslip:${fy}`)).padStart(4, '0')}`
      const detail: SlipDetail = { ...w.input, ...w.pay, bonus: x.bonus, deduction: x.deduction, note: x.note, name: e.name, code: e.code, designation: e.designation, joinedOn: e.joinedOn, shop: s.shop }
      const slip = await tx.payslip.create({ data: { number, employeeId: e.id, month: x.month, businessDate: date, gross: w.gross, advance: w.advance, net: w.net, detail, userName: who.name, at: new Date(now) } })
      await post(tx, {
        date, kind: 'payroll', source: `payslip:${slip.id}`, memo: `Salary ${x.month}, ${e.name}`, user: who.name,
        sides: [{ account: 'expense:salaries', amount: w.gross }, { account: 'advances', amount: -w.advance, employeeId: e.id }, { account: 'salaries_due', amount: -w.net, employeeId: e.id }],
      })
      await audit(tx, who, 'payroll.approve', `Payslip ${number} for ${e.name}, ${x.month}: ${rupees(w.net)}`)
      return slip.id
    })
  } catch (e) {
    if (isUniqueError(e)) throw new AppError(409, 'DONE', 'This month is already approved.')
    throw e
  }
}

export const cancelPayslip = (db: DB, id: number, who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    const p = await tx.payslip.findUnique({ where: { id }, include: { employee: true, payments: { where: { voidedAt: null } } } })
    if (!p || p.cancelledAt) throw new AppError(404, 'NOT_FOUND', 'Payslip not found.')
    if (p.payments.length) throw new AppError(409, 'PAID', 'Money was already paid on it. Remove that payment first.')
    await tx.payslip.update({ where: { id }, data: { cancelledAt: new Date(now) } })
    const s = await getSettings(tx)
    await reverse(tx, { source: `payslip:${id}` }, { date: businessDate(now, s.numbering.dayStartHour), memo: `Payslip ${p.number} cancelled`, user: who.name })
    await audit(tx, who, 'payroll.cancel', `Payslip ${p.number} for ${p.employee.name} cancelled`)
  })
