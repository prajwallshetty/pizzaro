// Bill arithmetic. Used by the browser (live cart totals) and by the server
// (authoritative totals), so both always agree. All money is integer paise and
// all rates are integer basis points (5% = 500); no floats are ever stored.

export type Discount = { type: 'flat' | 'percent'; value: number }
export type PricedLine = { unit: number; qty: number; gstBps: number }
export type TaxRules = { enabled: boolean; inclusive: boolean; roundOff: boolean }
export type TaxGroup = { bps: number; taxable: number; cgst: number; sgst: number }
export type Totals = {
  subtotal: number
  discount: number
  taxable: number
  cgst: number
  sgst: number
  roundOff: number
  total: number
  groups: TaxGroup[]
}

export function calcBill(lines: PricedLine[], discount: Discount, tax: TaxRules): Totals {
  const gross = lines.map((l) => l.unit * l.qty)
  const subtotal = gross.reduce((a, b) => a + b, 0)
  const wanted =
    discount.type === 'percent' ? Math.round((subtotal * discount.value) / 10000) : discount.value
  const off = Math.max(0, Math.min(subtotal, wanted))

  // Spread the discount over lines proportionally. Rounding the running total
  // (not each share) guarantees the shares add up to exactly `off`.
  const net = new Map<number, number>()
  let running = 0
  let given = 0
  lines.forEach((l, i) => {
    running += gross[i]
    const upTo = subtotal ? Math.round((off * running) / subtotal) : 0
    const bps = tax.enabled ? l.gstBps : 0
    net.set(bps, (net.get(bps) ?? 0) + gross[i] - (upTo - given))
    given = upTo
  })

  const groups: TaxGroup[] = [...net]
    .sort((a, b) => a[0] - b[0])
    .map(([bps, amount]) => {
      // CGST and SGST are always equal halves of the rate.
      const half = tax.inclusive
        ? Math.round((amount * bps) / (10000 + bps) / 2)
        : Math.round((amount * bps) / 20000)
      return { bps, taxable: tax.inclusive ? amount - 2 * half : amount, cgst: half, sgst: half }
    })

  const sum = (k: 'taxable' | 'cgst' | 'sgst') => groups.reduce((a, g) => a + g[k], 0)
  const exact = sum('taxable') + sum('cgst') + sum('sgst')
  const total = tax.roundOff ? Math.round(exact / 100) * 100 : exact
  return {
    subtotal,
    discount: off,
    taxable: sum('taxable'),
    cgst: sum('cgst'),
    sgst: sum('sgst'),
    roundOff: total - exact,
    total,
    groups: groups.filter((g) => g.bps > 0),
  }
}

/** 123456 -> "1,234.56" (Indian digit grouping) */
export function money(paise: number): string {
  const sign = paise < 0 ? '-' : ''
  const [r, p] = (Math.abs(paise) / 100).toFixed(2).split('.')
  return `${sign}${Number(r).toLocaleString('en-IN')}.${p}`
}

/** For screens: whole rupees lose the decimals. */
export const rupees = (paise: number) =>
  paise % 100 === 0 ? `₹${money(paise).slice(0, -3)}` : `₹${money(paise)}`

/** "12.5" -> 1250. Returns null for anything that is not a non-negative amount. */
export function toPaise(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,7}(\.\d{0,2})?$/.test(t)) return null
  return Math.round(Number(t) * 100)
}

export const pct = (bps: number) => `${bps / 100}%`
