import { describe, expect, it } from 'vitest'
import { calcBill, inWords, money, rupees, toPaise } from '@/lib/pricing'
import { financialYear } from '@/lib/time'

const tax = { enabled: true, inclusive: false, roundOff: true }

describe('calcBill', () => {
  it('adds 5% GST as equal CGST and SGST and rounds to the rupee', () => {
    const t = calcBill([{ unit: 27900, qty: 1, gstBps: 500 }], 0, tax)
    expect(t).toMatchObject({ subtotal: 27900, taxable: 27900, cgst: 698, sgst: 698, roundOff: 4, total: 29300 })
  })
  it('applies the discount before tax', () => {
    const t = calcBill([{ unit: 10000, qty: 2, gstBps: 500 }], 2000, tax)
    expect(t).toMatchObject({ discount: 2000, taxable: 18000, cgst: 450, total: 18900 })
  })
  it('extracts GST from inclusive prices without changing the total', () => {
    const t = calcBill([{ unit: 10500, qty: 1, gstBps: 500 }], 0, { ...tax, inclusive: true })
    expect(t).toMatchObject({ taxable: 10000, cgst: 250, sgst: 250, total: 10500 })
  })
  it('never discounts below zero', () => {
    expect(calcBill([{ unit: 5000, qty: 1, gstBps: 500 }], 9900, tax).total).toBe(0)
  })
  it('charges no tax when GST is off', () => {
    const t = calcBill([{ unit: 5050, qty: 1, gstBps: 500 }], 0, { ...tax, enabled: false, roundOff: false })
    expect(t).toMatchObject({ total: 5050, groups: [] })
  })
  it('always adds up, for many random carts', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 3000; i++) {
      const lines = Array.from({ length: 1 + rnd(6) }, () => ({
        unit: rnd(90000), qty: 1 + rnd(5), gstBps: [0, 500, 1200, 1800][rnd(4)],
      }))
      const inclusive = !!rnd(2)
      const t = calcBill(lines, rnd(100001), { ...tax, inclusive })
      expect(t.taxable + t.cgst + t.sgst + t.roundOff).toBe(t.total)
      expect(t.cgst).toBe(t.sgst)
      expect(t.nets.reduce((a, b) => a + b, 0)).toBe(t.total)
      expect(Math.min(...t.nets)).toBeGreaterThanOrEqual(0)
      expect(Math.abs(t.roundOff)).toBeLessThanOrEqual(50)
      expect(t.total % 100).toBe(0)
      if (inclusive) expect(t.taxable + t.cgst + t.sgst).toBe(t.subtotal - t.discount)
      else expect(t.taxable).toBe(t.subtotal - t.discount)
    }
  })
})

it('formats and parses money', () => {
  expect(money(12345678)).toBe('1,23,456.78')
  expect(money(-46)).toBe('-0.46')
  expect(rupees(14900)).toBe('₹149')
  expect(toPaise('149.5')).toBe(14950)
  expect(toPaise('abc')).toBeNull()
  expect(toPaise('-5')).toBeNull()
})

it('knows the financial year', () => {
  expect(financialYear('2026-12-29')).toBe('26-27')
  expect(financialYear('2027-03-31')).toBe('26-27')
  expect(financialYear('2027-04-01')).toBe('27-28')
  expect(financialYear('2027-04-01', 1)).toBe('27')
})

it('writes amounts in words the Indian way', () => {
  expect(inWords(12345650)).toBe('One Lakh Twenty Three Thousand Four Hundred Fifty Six Rupees and Fifty Paise only')
  expect(inWords(20_00)).toBe('Twenty Rupees only')
  expect(inWords(0)).toBe('Zero Rupees only')
})
