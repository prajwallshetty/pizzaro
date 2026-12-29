import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { calcPay, workDay, type PayInput } from '@/lib/attendance'
import { balances, owed } from '@/lib/server/books'
import { addPayment } from '@/lib/server/money'
import { approvePayslip, cancelPayslip, clockAction, markOpenDays, monthSheet, payroll, setDay, todayBoard } from '@/lib/server/staffing'
import { clock, shopTime } from '@/lib/time'
import { newShop, ref, type Shop } from './helpers'

const at = (date: string, t: string) => shopTime(date, t)
const day = { start: '09:00', end: '17:00', breakMinutes: 30, graceMinutes: 10 }
const T = '2026-12-01' // a Tuesday

describe('working time', () => {
  const calc = (a: string, b: string, rest: [string, string][] = [], shift = day, next = false) =>
    workDay({ checkIn: at(T, a), checkOut: at(next ? '2026-12-02' : T, b), breaks: rest.map(([x, y]) => ({ start: at(T, x), end: at(T, y) })), shift, start: at(T, shift.start) })
  it('allows the grace time and then counts all of it', () => {
    expect(calc('09:10', '17:00', [['12:00', '12:30']])).toEqual({ worked: 440, late: 0, early: 0, overtime: 0 })
    expect(calc('09:11', '17:00', [['12:00', '12:30']]).late).toBe(11)
  })
  it('counts early leaving, breaks and overtime', () => {
    expect(calc('09:00', '16:15', [['12:00', '12:30']])).toEqual({ worked: 405, late: 0, early: 45, overtime: 0 })
    expect(calc('09:00', '19:00', [['12:00', '12:30']])).toMatchObject({ worked: 570, overtime: 120 })
  })
  it('handles a shift over midnight', () => {
    expect(calc('17:00', '02:00', [], { start: '17:00', end: '01:00', breakMinutes: 0, graceMinutes: 0 }, true)).toEqual({ worked: 540, late: 0, early: 0, overtime: 60 })
  })
  it('knows the clock of the shop', () => expect(clock(at(T, '23:59'))).toBe('23:59'))
})

describe('pay', () => {
  const base: PayInput = { basis: 'monthly', salary: 31000_00, overtimeRate: 0, daysInMonth: 31, employed: 31, present: 24, half: 0, paidLeave: 1, unpaidLeave: 0, absent: 0, holiday: 1, off: 5, unmarked: 0, worked: 0, overtime: 0 }
  it('pays a full month without missed days', () => expect(calcPay(base)).toEqual({ days: 31, basic: 31000_00, leaveDeduction: 0, overtimePay: 0 }))
  it('takes off a day for each day missed, half for a half day', () => {
    expect(calcPay({ ...base, absent: 1, unpaidLeave: 1, half: 1 })).toMatchObject({ days: 28.5, basic: 28500_00, leaveDeduction: 2500_00 })
  })
  it('pays joiners from the day they came', () => expect(calcPay({ ...base, employed: 10 })).toMatchObject({ basic: 10000_00, leaveDeduction: 0 }))
  it('pays daily and hourly staff for what they worked', () => {
    expect(calcPay({ ...base, basis: 'daily', salary: 800_00, present: 20, half: 1, paidLeave: 1 })).toMatchObject({ days: 21.5, basic: 17200_00 })
    expect(calcPay({ ...base, basis: 'hourly', salary: 60_00, worked: 6000, overtime: 600, overtimeRate: 90_00 })).toMatchObject({ basic: 5400_00, overtimePay: 900_00 })
    expect(calcPay({ ...base, basis: 'hourly', salary: 60_00, worked: 6000, overtime: 600 })).toMatchObject({ basic: 6000_00, overtimePay: 0 })
  })
})

describe('attendance and payroll', () => {
  let shop: Shop
  let emp: number
  const bal = async (key: string) => (await balances(shop.db, '2099-01-01')).find((b) => b.key === key)?.balance ?? 0
  beforeAll(async () => {
    shop = await newShop()
    const shift = await shop.db.workShift.create({ data: { name: 'Day', ...day } })
    emp = (await shop.db.employee.create({ data: { code: 'E1', name: 'Kiran', joinedOn: '2026-12-01', payBasis: 'monthly', salary: 31000_00, overtimeRate: 100_00, workShiftId: shift.id, roster: { create: { weekday: 0, workShiftId: null } } } })).id
    await shop.db.holiday.create({ data: { date: '2026-12-25', name: 'Christmas' } })
  })
  afterAll(() => shop.close())

  it('checks in and out once, with a break', async () => {
    const c = (what: Parameters<typeof clockAction>[2], t: string) => clockAction(shop.db, emp, what, shop.who, at(T, t))
    await expect(c('out', '09:00')).rejects.toThrow('not checked in')
    await c('in', '09:20')
    await expect(c('in', '09:21')).rejects.toThrow('already checked in')
    await c('break', '12:00')
    await expect(c('break', '12:05')).rejects.toThrow('already on a break')
    expect((await todayBoard(shop.db, at(T, '12:10'))).rows[0]).toMatchObject({ state: 'break', late: 20 })
    await c('resume', '12:30')
    await c('out', '18:00')
    await expect(c('in', '18:30')).rejects.toThrow('already worked')
    const a = await shop.db.attendance.findFirstOrThrow()
    expect(a).toMatchObject({ date: T, worked: 490, late: 20, overtime: 40 })
    expect((await todayBoard(shop.db, at(T, '19:00'))).totals).toMatchObject({ present: 1, late: 1, working: 0, percent: 100 })
  })
  it('does not let two screens check in the same person', async () => {
    const e = await shop.db.employee.create({ data: { code: 'E2', name: 'Lata', joinedOn: '2026-12-01', leftOn: '2026-12-05', payBasis: 'daily', salary: 500_00 } })
    const r = await Promise.allSettled([1, 2, 3].map(() => clockAction(shop.db, e.id, 'in', shop.who, at(T, '10:00'))))
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1)
    await clockAction(shop.db, e.id, 'out', shop.who, at('2026-12-02', '01:00')) // after midnight, still the same day
    expect((await shop.db.attendance.findFirstOrThrow({ where: { employeeId: e.id } })).worked).toBe(900)
  })
  it('knows the schedule, holidays and unmarked days', async () => {
    const set = (date: string, status: 'absent' | 'leave_paid') => setDay(shop.db, { employeeId: emp, date, status, workShiftId: null, checkIn: null, checkOut: null, breakMinutes: 0, note: '' }, shop.who, at('2026-12-31', '20:00'))
    await set('2026-12-02', 'absent')
    await set('2026-12-03', 'leave_paid')
    const [s] = await monthSheet(shop.db, '2026-12', '2026-12-31', emp)
    expect(s.totals).toMatchObject({ employed: 31, off: 4, holiday: 1, present: 1, absent: 1, paidLeave: 1, unmarked: 22 })
    await markOpenDays(shop.db, emp, '2026-12', 'present', shop.who, at('2026-12-31', '20:00'))
    expect((await monthSheet(shop.db, '2026-12', '2026-12-31', emp))[0].totals).toMatchObject({ present: 23, unmarked: 0 })
  })
  it('approves once, posts the cost, takes the advance off and pays', async () => {
    const now = at('2027-01-02', '12:00')
    await addPayment(shop.db, { clientRef: ref(), kind: 'advance', employeeId: emp, amount: 2000_00, method: 'upi', date: '2026-12-20', fromDrawer: false, note: '' }, shop.who, now)
    await markOpenDays(shop.db, emp, '2026-12', 'present', shop.who, now) // the 31st
    const row = (await payroll(shop.db, '2026-12', '2027-01-02')).find((p) => p.id === emp)!
    // One absent day off 31,000, and 40 minutes of overtime at 100 an hour.
    expect(row).toMatchObject({ basic: 30000_00, leaveDeduction: 1000_00, overtimePay: 67_00, advance: 2000_00, net: 28067_00 })
    const approve = () => approvePayslip(shop.db, { employeeId: emp, month: '2026-12', bonus: 500_00, deduction: 0, advance: null, note: '' }, shop.who, now)
    const done = await Promise.allSettled([approve(), approve()])
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1)
    const slip = await shop.db.payslip.findFirstOrThrow()
    expect(slip).toMatchObject({ gross: 30567_00, advance: 2000_00, net: 28567_00, businessDate: '2026-12-31' })
    expect([await bal('expense:salaries'), await bal('advances'), await bal('salaries_due')]).toEqual([30567_00, 0, -28567_00])
    await expect(setDay(shop.db, { employeeId: emp, date: '2026-12-02', status: 'present', workShiftId: null, checkIn: null, checkOut: null, breakMinutes: 0, note: '' }, shop.who, now)).rejects.toThrow('approved')
    const pay = (amount: number) => addPayment(shop.db, { clientRef: ref(), kind: 'salary', employeeId: emp, payslipId: slip.id, amount, method: 'upi', date: null, fromDrawer: false, note: '' }, shop.who, now)
    await expect(pay(28568_00)).rejects.toThrow('is left to pay')
    await pay(28567_00)
    await expect(pay(1)).rejects.toThrow('already paid')
    expect(await owed(shop.db, 'salaries_due', { employeeId: emp })).toBe(0)
    await expect(cancelPayslip(shop.db, slip.id, shop.who, now)).rejects.toThrow('already paid')
  })
  it('cancels an unpaid payslip with a reversal and lets it be made again', async () => {
    const now = at('2027-01-02', '12:00')
    const e = (await shop.db.employee.findUniqueOrThrow({ where: { code: 'E2' } })).id
    const make = () => approvePayslip(shop.db, { employeeId: e, month: '2026-12', bonus: 0, deduction: 0, advance: null, note: '' }, shop.who, now)
    const before = await bal('expense:salaries')
    const id = await make()
    expect((await bal('expense:salaries')) - before).toBe(500_00)
    await cancelPayslip(shop.db, id, shop.who, now)
    expect(await bal('expense:salaries')).toBe(before)
    await make()
  })
})
