// Bill arithmetic. Used by the browser (live cart totals) and by the server
// (authoritative totals), so both always agree. All money is integer paise and
// all rates are integer basis points (5% = 500); no floats are ever stored.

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
  /** Each line's share of the total, for refunds. Adds up to exactly `total`. */
  nets: number[]
}

export function calcBill(lines: PricedLine[], discount: number, tax: TaxRules): Totals {
  const gross = lines.map((l) => l.unit * l.qty)
  const subtotal = gross.reduce((a, b) => a + b, 0)
  const off = Math.max(0, Math.min(subtotal, discount))

  // Spread the discount over lines proportionally. Rounding the running total
  // (not each share) guarantees the shares add up to exactly `off`.
  const net = new Map<number, number>()
  let running = 0
  let given = 0
  const weights: number[] = []
  lines.forEach((l, i) => {
    running += gross[i]
    const upTo = subtotal ? Math.round((off * running) / subtotal) : 0
    const bps = tax.enabled ? l.gstBps : 0
    const after = gross[i] - (upTo - given)
    net.set(bps, (net.get(bps) ?? 0) + after)
    weights.push(tax.inclusive ? after : after * (1 + bps / 10000))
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
  const allWeights = weights.reduce((a, b) => a + b, 0)
  let seen = 0
  let shared = 0
  const nets = weights.map((w, i) => {
    seen += w
    const upTo = i === weights.length - 1 ? total : allWeights ? Math.round((total * seen) / allWeights) : 0
    const share = upTo - shared
    shared = upTo
    return share
  })
  return {
    nets,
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

/** GST contained in an amount that includes it. */
export function taxInside(amount: number, bps: number): TaxGroup {
  const half = Math.round((amount * bps) / (10000 + bps) / 2)
  return { bps, taxable: amount - 2 * half, cgst: half, sgst: half }
}

/** For screens: whole rupees lose the decimals. */
export const rupees = (paise: number) => {
  const t = `₹${money(Math.abs(paise)).replace(/\.00$/, '')}`
  return paise < 0 ? `-${t}` : t
}

/** "12.5" -> 1250. Returns null for anything that is not a non-negative amount. */
export function toPaise(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,7}(\.\d{0,2})?$/.test(t)) return null
  return Math.round(Number(t) * 100)
}

export const pct = (bps: number) => `${bps / 100}%`

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
function words(n: number): string {
  if (n < 20) return ONES[n]
  if (n < 100) return `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}`
  for (const [size, name] of [[1e7, 'Crore'], [1e5, 'Lakh'], [1000, 'Thousand'], [100, 'Hundred']] as const)
    if (n >= size) return `${words(Math.floor(n / size))} ${name} ${words(n % size)}`
  return ''
}
/** 12345600 -> "One Lakh Twenty Three Thousand Four Hundred Fifty Six Rupees only" */
export function inWords(paise: number): string {
  const [r, p] = [Math.floor(paise / 100), paise % 100]
  const text = `${r ? words(r) : 'Zero'} Rupees${p ? ` and ${words(p)} Paise` : ''} only`
  return text.replace(/\s+/g, ' ').trim()
}
