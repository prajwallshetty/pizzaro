import { z } from 'zod'
import { STATUSES } from '../../attendance'
import { AppError } from '../../errors'
import { can } from '../../perms'
import { businessDate, clock, formatWhen } from '../../time'
import { approvePayslip, cancelPayslip, CLOCK, clockAction, markOpenDays, monthSheet, payroll, setDay, todayBoard } from '../staffing'
import { audit, getSettings, inTx, isUniqueError, type Tx } from '../db'
import { command, query } from './define'
import { date } from './office'

const id = z.number().int().positive()
const text = (n: number) => z.string().trim().max(n)
const money = z.number().int().min(0).max(1_00_00_000_00)
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time')
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month')
const none = z.object({})
const todayOf = async (db: Tx, now: number) => businessDate(now, (await getSettings(db)).numbering.dayStartHour)

export const people = {
  'attendance.today': query('attendance', none, async ({ db, now }) => todayBoard(db, now)),
  /** For someone's own check-in, when their login is linked to an employee. */
  'attendance.mine': query('any', none, async ({ db, user, now }) => {
    const e = await db.employee.findFirst({ where: { userId: user.id, active: true } })
    if (!e) return { me: null }
    const a = await db.attendance.findFirst({ where: { employeeId: e.id, checkIn: { gt: new Date(now - 20 * 3_600_000) }, checkOut: null }, orderBy: { id: 'desc' } })
    const done = a ? null : await db.attendance.findFirst({ where: { employeeId: e.id, date: await todayOf(db, now), checkOut: { not: null } } })
    return { me: { id: e.id, name: e.name, since: a?.checkIn ? clock(a.checkIn) : null, resting: (a?.breaks as { end: number | null }[] | undefined)?.at(-1)?.end === null, done: !!done } }
  }),
  'attendance.clock': command('any', z.object({ employeeId: id, what: z.enum(CLOCK) }), async ({ db, input, user, now }) => {
    if (!can(user, 'attendance') && !(await db.employee.count({ where: { id: input.employeeId, userId: user.id } }))) throw new AppError(403, 'FORBIDDEN', 'You can only check yourself in and out.')
    await clockAction(db, input.employeeId, input.what, user, now)
  }),
  'attendance.month': query('attendance', z.object({ month }), async ({ db, input, now }) => monthSheet(db, input.month, await todayOf(db, now))),
  'attendance.setDay': command('attendance', z.object({ employeeId: id, date, status: z.enum(STATUSES), workShiftId: id.nullable(), checkIn: hhmm.nullable(), checkOut: hhmm.nullable(), breakMinutes: z.number().int().min(0).max(600), note: text(140) }), async ({ db, input, user, now }) => setDay(db, input, user, now)),
  'attendance.fill': command('attendance', z.object({ employeeId: id, month, status: z.enum(['present', 'absent']) }), async ({ db, input, user, now }) => ({ days: await markOpenDays(db, input.employeeId, input.month, input.status, user, now) })),

  'employees.list': query('attendance', none, async ({ db, user }) => {
    const pay = can(user, 'payroll')
    const rows = await db.employee.findMany({ include: { workShift: true, roster: true, user: { select: { id: true, name: true, role: true } } }, orderBy: [{ active: 'desc' }, { name: 'asc' }] })
    return {
      canPay: pay,
      employees: rows.map((e) => ({
        id: e.id, code: e.code, name: e.name, mobile: e.mobile, designation: e.designation, joinedOn: e.joinedOn, leftOn: e.leftOn, active: e.active, workShiftId: e.workShiftId, shift: e.workShift?.name ?? '', login: e.user,
        roster: e.roster.map((r) => ({ weekday: r.weekday, workShiftId: r.workShiftId })), pay: pay ? { payBasis: e.payBasis as 'monthly' | 'daily' | 'hourly', salary: e.salary, overtimeRate: e.overtimeRate } : null,
      })),
      shifts: await db.workShift.findMany({ orderBy: { start: 'asc' } }),
      holidays: await db.holiday.findMany({ orderBy: { date: 'desc' }, take: 100 }),
      logins: await db.user.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } }),
    }
  }),
  'employees.save': command(
    'attendance',
    z.object({
      id: id.nullable(), code: text(20).min(1, 'Enter an employee ID'), name: text(60).min(1, 'Enter a name'), mobile: text(15).regex(/^(\+?\d{10,14})?$/, 'Enter a valid mobile number'), designation: text(40), joinedOn: date, leftOn: date.nullable(),
      workShiftId: id.nullable(), userId: id.nullable(), pay: z.object({ payBasis: z.enum(['monthly', 'daily', 'hourly']), salary: money, overtimeRate: money }).nullable(),
      /** Only days that differ from the normal shift. */
      roster: z.array(z.object({ weekday: z.number().int().min(0).max(6), workShiftId: id.nullable() })).max(7),
    }).refine((e) => !e.leftOn || e.leftOn >= e.joinedOn, 'The last day is before the first'),
    async ({ db, input: { id: eid, pay, roster, ...x }, user, now }) => {
      if (pay && !can(user, 'payroll')) throw new AppError(403, 'FORBIDDEN', 'You may not change salaries.')
      const active = !x.leftOn || x.leftOn >= (await todayOf(db, now))
      try {
        return await inTx(db, async (tx) => {
          const old = eid ? await tx.employee.findUniqueOrThrow({ where: { id: eid } }) : null
          const e = old ? await tx.employee.update({ where: { id: old.id }, data: { ...x, ...pay, active } }) : await tx.employee.create({ data: { ...x, payBasis: 'monthly', salary: 0, ...pay, active } })
          await tx.rosterDay.deleteMany({ where: { employeeId: e.id } })
          await tx.rosterDay.createMany({ data: roster.map((r) => ({ ...r, employeeId: e.id })) })
          const raised = pay && old && (old.salary !== pay.salary || old.payBasis !== pay.payBasis || old.overtimeRate !== pay.overtimeRate)
          await audit(tx, user, 'employee.save', `Employee ${e.name} ${old ? 'changed' : 'added'}${raised ? ', salary changed' : ''}`)
          return { id: e.id }
        })
      } catch (e) {
        if (isUniqueError(e)) throw new AppError(409, 'TAKEN', 'The employee ID or the login already belongs to another employee.')
        throw e
      }
    },
  ),
  'shifts.save': command('attendance', z.object({ id: id.nullable(), name: text(30).min(1, 'Enter a name'), start: hhmm, end: hhmm, breakMinutes: z.number().int().min(0).max(480), graceMinutes: z.number().int().min(0).max(120), active: z.boolean() }), async ({ db, input: { id: sid, ...data }, user }) => {
    // Days already worked keep the hours that were worked out then.
    if (sid) await db.workShift.update({ where: { id: sid }, data })
    else await db.workShift.create({ data })
    await audit(db, user, 'shift.save', `Shift ${data.name}, ${data.start} to ${data.end}`)
  }),
  'holidays.save': command('attendance', z.object({ date, name: text(60).min(1, 'Enter a name') }), async ({ db, input, user }) => {
    await db.holiday.upsert({ where: { date: input.date }, create: input, update: { name: input.name } })
    await audit(db, user, 'holiday', `Holiday ${input.name} on ${input.date}`)
  }),
  'holidays.delete': command('attendance', z.object({ id }), async ({ db, input, user }) => {
    const h = await db.holiday.delete({ where: { id: input.id } })
    await audit(db, user, 'holiday', `Holiday ${h.name} on ${h.date} removed`)
  }),

  'payroll.month': query('payroll', z.object({ month }), async ({ db, input, now }) => payroll(db, input.month, await todayOf(db, now))),
  'payroll.approve': command('payroll', z.object({ employeeId: id, month, bonus: money, deduction: money, advance: money.nullable(), note: text(140) }), async ({ db, input, user, now }) => ({ id: await approvePayslip(db, input, user, now) })),
  'payroll.cancel': command('payroll', z.object({ id }), async ({ db, input, user, now }) => cancelPayslip(db, input.id, user, now)),
  'payroll.person': query('payroll', z.object({ id }), async ({ db, input }) => ({
    slips: (await db.payslip.findMany({ where: { employeeId: input.id }, orderBy: { id: 'desc' }, take: 36, include: { payments: { where: { voidedAt: null } } } })).map((p) => ({ id: p.id, number: p.number, month: p.month, gross: p.gross, advance: p.advance, net: p.net, cancelled: !!p.cancelledAt, paid: p.payments.reduce((a, x) => a + x.amount, 0), when: formatWhen(p.at) })),
  })),
}
