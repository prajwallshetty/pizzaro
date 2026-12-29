import { money, pct } from '../pricing'
import type { Closing, DayReport } from '../reports'
import type { Settings } from '../settings'
import { PAYMENT_LABEL, type Order } from '../types'

/** One printed row. `big` doubles height; `wide` doubles width too, so half as many characters fit. */
export type Row = { text: string; bold?: boolean; big?: boolean; wide?: boolean; center?: boolean }
export type Doc = Row[]

/** Word-wrap; words longer than a row are split rather than cut off. */
export function wrap(text: string, width: number): string[] {
  const out: string[] = []
  for (const para of text.split(/\r?\n/)) {
    let row = ''
    for (let word of para.split(/\s+/).filter(Boolean)) {
      if (row && row.length + 1 + word.length > width) {
        out.push(row)
        row = ''
      }
      while (word.length > width) {
        if (row) (out.push(row), (row = ''))
        out.push(word.slice(0, width))
        word = word.slice(width)
      }
      if (word) row = row ? `${row} ${word}` : word
    }
    if (row) out.push(row)
  }
  return out
}

class Builder {
  rows: Doc = []
  constructor(public cols: number) {}
  line(text: string, style: Omit<Row, 'text'> = {}, indent = 0) {
    const width = (style.wide ? Math.floor(this.cols / 2) : this.cols) - indent
    for (const t of wrap(text, width)) this.rows.push({ text: ' '.repeat(indent) + t, ...style })
    return this
  }
  rule(ch = '-') {
    this.rows.push({ text: ch.repeat(this.cols) })
    return this
  }
  /** Label on the left, amount on the right; the label wraps, the amount never does. */
  pair(left: string, right: string, style: Omit<Row, 'text'> = {}, indent = 0) {
    const width = style.wide ? Math.floor(this.cols / 2) : this.cols
    const rows = wrap(left, width - right.length - 1 - indent)
    if (!rows.length) rows.push('')
    rows.forEach((l, i) => {
      const t = ' '.repeat(indent) + l
      this.rows.push({ text: i === 0 ? t.padEnd(width - right.length) + right : t, ...style })
    })
    return this
  }
}

export function kotDoc(o: Order, s: Settings, opts: { reprint?: boolean; cancelled?: boolean } = {}): Doc {
  const b = new Builder(s.printers.kitchen.columns)
  b.line(s.shop.name, { center: true, bold: true })
  if (opts.cancelled) b.line('*** CANCELLED ***', { center: true, bold: true, wide: true, big: true })
  if (opts.cancelled) b.line('DO NOT PREPARE', { center: true, bold: true })
  if (opts.reprint) b.line('** REPRINT **', { center: true, bold: true, big: true })
  b.line(`ORDER ${o.orderNo}`, { center: true, bold: true, wide: true, big: true })
  b.line(o.when, { center: true }).rule('=')
  o.items.forEach((i, n) => {
    if (n) b.rule()
    b.line(`${i.qty} x ${i.name}`, { bold: true, big: true })
    const spec = [i.size, i.crust?.name].filter(Boolean).join(' | ')
    if (spec) b.line(spec.toUpperCase(), { bold: true }, 4)
    for (const t of i.toppings) b.line(`+ ${t.name}`, {}, 4)
    if (i.note) b.line(`>> ${i.note}`, { bold: true }, 4)
    if (s.kot.showPrices) b.pair('', money(i.lineTotal))
  })
  b.rule('=')
  if (o.note) b.line(`NOTE: ${o.note}`, { bold: true, big: true }).rule()
  if (opts.cancelled && o.cancelReason) b.line(`Reason: ${o.cancelReason}`)
  if (s.kot.showPrices) b.pair('Bill total', money(o.total))
  b.line(`Total items: ${o.items.reduce((a, i) => a + i.qty, 0)}`, { bold: true })
  return b.rows
}

export function receiptDoc(o: Order, s: Settings, opts: { reprint?: boolean } = {}): Doc {
  const cols = s.printers.customer.columns
  const b = new Builder(cols)
  // Shop details as they were when the bill was made.
  const shop = o.shop
  b.line(shop.name, { center: true, bold: true, wide: true, big: true })
  if (s.receipt.header) b.line(s.receipt.header, { center: true })
  if (shop.address) b.line(shop.address, { center: true })
  if (shop.phone) b.line(`Ph: ${shop.phone}`, { center: true })
  if (shop.gstin) b.line(`GSTIN: ${shop.gstin}`, { center: true })
  if (shop.fssai) b.line(`FSSAI: ${shop.fssai}`, { center: true })
  b.rule()
  b.line(shop.gstin && o.taxGroups.length ? 'TAX INVOICE' : 'BILL', { center: true, bold: true })
  if (o.status === 'cancelled') b.line('*** CANCELLED ***', { center: true, bold: true, big: true })
  if (opts.reprint) b.line('(Duplicate copy)', { center: true })
  b.line(`Invoice: ${o.invoiceNo}`).line(`Order: ${o.orderNo}`, { bold: true }).line(`Date: ${o.when}`)
  b.rule()

  const wide = cols >= 42
  // 42+ columns: item | qty | rate | amount. Narrow paper: name, then "qty x rate   amount".
  const nameW = cols - 24
  const cells = (q: string, r: string, a: string) => q.padStart(4) + r.padStart(10) + a.padStart(10)
  if (wide) b.rows.push({ text: 'Item'.padEnd(nameW) + cells('Qty', 'Rate', 'Amount'), bold: true })
  else b.pair('Item', 'Amount', { bold: true })
  b.rule()
  for (const i of o.items) {
    const name = i.size ? `${i.name} (${i.size})` : i.name
    // The amount column shows the whole line; add-ons below explain the rate.
    if (wide) {
      wrap(name, nameW - 1).forEach((t, n) =>
        b.rows.push({
          text: n ? t : t.padEnd(nameW) + cells(String(i.qty), money(i.unitPrice), money(i.lineTotal)),
        }),
      )
    } else {
      b.line(name).pair(`${i.qty} x ${money(i.unitPrice)}`, money(i.lineTotal), {}, 1)
    }
    const extras = [...(i.crust ? [i.crust] : []), ...i.toppings]
    for (const x of extras) b.line(`+ ${x.name}${x.price ? ` @ ${money(x.price)}` : ''}`, {}, 2)
  }
  b.rule()
  b.pair('Subtotal', money(o.subtotal))
  if (o.discount)
    b.pair(
      `Discount${o.discountRule.type === 'percent' ? ` (${pct(o.discountRule.value)})` : ''}`,
      `-${money(o.discount)}`,
    )
  if (o.taxGroups.length) {
    if (o.discount || o.gstInclusive) b.pair('Taxable value', money(o.taxable))
    for (const g of o.taxGroups) {
      b.pair(`CGST @ ${pct(g.bps / 2)}`, money(g.cgst))
      b.pair(`SGST @ ${pct(g.bps / 2)}`, money(g.sgst))
    }
  }
  if (o.roundOff) b.pair('Round off', money(o.roundOff))
  b.rule('=')
  b.pair('TOTAL', `Rs.${money(o.total)}`, { bold: true, big: true })
  b.rule('=')
  if (o.taxGroups.length && o.gstInclusive) b.line('Prices include GST')
  b.pair('Paid by', PAYMENT_LABEL[o.paymentMethod] + (o.paymentNote ? ` (${o.paymentNote})` : ''))
  if (s.receipt.footer) (b.rows.push({ text: '' }), b.line(s.receipt.footer, { center: true }))
  return b.rows
}

export function closingDoc(r: DayReport, closing: Closing | null, s: Settings): Doc {
  const b = new Builder(s.printers.customer.columns)
  b.line(s.shop.name, { center: true, bold: true }).line('DAILY CLOSING REPORT', { center: true, bold: true, big: true })
  b.line(`Business date: ${r.date}`, { center: true })
  if (closing) b.line(`Closed: ${closing.closedAt}`, { center: true })
  b.rule()
  b.pair('Bills', String(r.bills)).pair('Items sold', String(r.itemsSold))
  if (r.firstInvoice) b.line(`Invoices: ${r.firstInvoice} to ${r.lastInvoice}`)
  b.rule().pair('Item sales', money(r.subtotal)).pair('Discounts', money(-r.discount))
  b.pair('Taxable value', money(r.taxable))
  for (const g of r.taxGroups) b.pair(`GST @ ${pct(g.bps)} (CGST+SGST)`, money(g.cgst + g.sgst))
  b.pair('Round off', money(r.roundOff)).pair('NET SALES', `Rs.${money(r.total)}`, { bold: true, big: true }).rule()
  for (const p of r.payments) b.pair(`${PAYMENT_LABEL[p.method]} (${p.bills})`, money(p.total))
  if (closing && closing.countedCash !== null) {
    const expected = r.payments.find((p) => p.method === 'cash')?.total ?? 0
    b.rule().pair('Cash counted', money(closing.countedCash))
    b.pair('Difference', money(closing.countedCash - expected), { bold: true })
  }
  b.rule().pair(`Cancelled bills (${r.cancelled.length})`, money(r.cancelled.reduce((a, c) => a + c.total, 0)))
  b.pair('Reprints', String(r.reprints.length))
  if (closing?.note) b.rule().line(closing.note)
  return b.rows
}

export function testDoc(role: string, columns: number, when: string): Doc {
  const b = new Builder(columns)
  b.line('PRINTER TEST', { center: true, bold: true, wide: true, big: true })
  b.line(`${role} printer is working`, { center: true }).line(when, { center: true }).rule('=')
  b.line(`If this row fits on one line, ${columns} columns is right:`)
  b.rows.push({ text: '1234567890'.repeat(5).slice(0, columns) })
  b.rule('=')
  return b.rows
}

/** Plain text version, for previews on screen and for the "save to file" printer. */
export function docText(doc: Doc, columns: number): string {
  return doc
    .map((r) => {
      const width = r.wide ? Math.floor(columns / 2) : columns
      const t = r.center ? ' '.repeat(Math.max(0, Math.floor((width - r.text.length) / 2))) + r.text : r.text
      return r.wide ? ' '.repeat(Math.max(0, Math.floor((columns - r.text.length) / 2))) + r.text : t
    })
    .join('\n')
}
