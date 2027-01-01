import { money, pct } from '../pricing'
import type { DayReportData } from '../server/day'
import type { ShiftSummary } from '../server/register'
import type { Settings } from '../settings'
import { LATER, payLabel, payStatus, received, TYPE_LABEL, type KotLine, type OrderDTO, type OrderType, type RefundDTO } from '../types'

/** One printed row. `big` doubles height; `wide` doubles width too, so half as many characters fit. */
export type Row = { text: string; bold?: boolean; big?: boolean; wide?: boolean; center?: boolean; logo?: true | Dots; /** Text of a QR code. */ qr?: string }
export type Dots = { width: number; height: number; bits: string }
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

export type KotTicket = {
  shop: string
  title: string
  orderNo: string
  number: number
  kind: 'new' | 'change' | 'cancel'
  type: OrderType
  tableName: string
  customer: string
  when: string
  note: string
  lines: KotLine[]
  reprint: boolean
  quote?: string
}

export function kotDoc(k: KotTicket, columns: number): Doc {
  const b = new Builder(columns)
  const loud = { center: true, bold: true, big: true }
  b.line(k.shop, { center: true, bold: true })
  if (k.title) b.line(k.title, { center: true })
  if (k.kind === 'cancel') b.line('*** CANCELLED ***', { ...loud, wide: true }).line('DO NOT PREPARE', { center: true, bold: true })
  if (k.kind === 'change') b.line('* ORDER CHANGED *', { ...loud, wide: true })
  if (k.reprint) b.line('** REPRINT **', loud)
  b.line(`ORDER ${k.orderNo}`, { ...loud, wide: true })
  b.line(k.tableName ? `${TYPE_LABEL[k.type].toUpperCase()} - TABLE ${k.tableName}` : TYPE_LABEL[k.type].toUpperCase(), loud)
  b.line(`KOT ${k.number}   ${k.when}`, { center: true })
  if (k.customer) b.line(k.customer, { center: true })
  b.rule('=')
  k.lines.forEach((l, n) => {
    if (n) b.rule()
    if (!l.qty) return void b.line(l.name, { bold: true, big: true }) // a message, not food
    const qty = Math.abs(l.qty)
    // In a changed order each row says what to do.
    const verb = k.kind === 'change' ? (l.qty < 0 ? 'CANCEL ' : 'ADD ') : ''
    b.line(`${verb}${qty} x ${l.name}`, { bold: true, big: true })
    if (l.size) b.line(l.size.toUpperCase(), { bold: true }, 4)
    for (const p of l.parts) b.line(`- ${p}`, { bold: true }, 4)
    for (const m of l.mods) b.line(`+ ${m}`, {}, 4)
    if (l.note) b.line(`>> ${l.note}`, { bold: true }, 4)
  })
  b.rule('=')
  if (k.note) b.line(`${k.kind === 'cancel' ? 'Reason' : 'NOTE'}: ${k.note}`, { bold: true, big: k.kind !== 'cancel' })
  if (k.kind !== 'change') b.line(`Total items: ${k.lines.reduce((a, l) => a + Math.abs(l.qty), 0)}`, { bold: true })
  if (k.quote && k.kind === 'new') b.rule().line(k.quote, { center: true })
  return b.rows
}

type Opts = { reprint?: boolean; logo?: Dots | null; /** Address for the QR code. */ feedback?: string }
function header(b: Builder, s: Settings, o: OrderDTO, own: Dots | null | undefined) {
  const shop = o.shop ?? s.shop // details as they were when the bill was made
  const compact = s.receipt.template === 'compact'
  const logo = s.receipt.showLogo ? (own ?? true) : undefined
  if (logo) b.rows.push({ text: '', logo })
  // The built-in logo already carries the name.
  if (logo !== true || shop.name.toLowerCase() !== 'pizzaro')
    b.line(shop.name, { center: true, bold: true, wide: !compact, big: true })
  if (s.receipt.header) b.line(s.receipt.header, { center: true })
  if (shop.address) b.line(shop.address, { center: true })
  if (shop.phone) b.line(`Ph: ${shop.phone}`, { center: true })
  if (shop.gstin) b.line(`GSTIN: ${shop.gstin}`, { center: true })
  if (shop.fssai) b.line(`FSSAI: ${shop.fssai}`, { center: true })
  b.rule()
  return shop
}

export function receiptDoc(o: OrderDTO, s: Settings, columns: number, opts: Opts = {}): Doc {
  const b = new Builder(columns)
  const compact = s.receipt.template === 'compact'
  const detailed = s.receipt.template === 'detailed'
  const shop = header(b, s, o, opts.logo)
  // Shown at menu prices with all of it taken off again, so nobody takes it for a bill that is still open.
  const comp = !!o.compReason
  if (comp) b.line('COMPLIMENTARY', { center: true, bold: true, big: true }).line('NOT FOR PAYMENT', { center: true, bold: true })
  else b.line(!o.invoiceNo ? 'ESTIMATE - NOT A BILL' : shop.gstin && o.taxGroups.length ? 'TAX INVOICE' : 'BILL', { center: true, bold: true })
  if (o.status === 'cancelled') b.line('*** CANCELLED ***', { center: true, bold: true, big: true })
  if (opts.reprint) b.line('(Duplicate copy)', { center: true })
  if (o.invoiceNo) b.line(`Invoice: ${o.invoiceNo}`)
  b.line(`Order: ${o.orderNo}  ${TYPE_LABEL[o.type]}${o.tableName && `, table ${o.tableName}`}`, { bold: true })
  b.line(`Date: ${o.confirmedWhen ?? o.createdWhen}`)
  if (!compact) b.line(`Cashier: ${o.userName}`)
  if (o.customerName || o.mobile) b.line(`Customer: ${[o.customerName, o.mobile].filter(Boolean).join(', ')}`)
  if (o.customer?.gstin) b.line(`Customer GSTIN: ${o.customer.gstin}`)
  if (o.type === 'delivery' && o.address) b.line(`Deliver to: ${o.address}`)
  b.rule()

  const wide = columns >= 42
  // 42+ columns: item | qty | rate | amount. Narrow paper: name, then "qty x rate   amount".
  const nameW = columns - 24
  const cells = (q: string, r: string, a: string) => q.padStart(4) + r.padStart(10) + a.padStart(10)
  if (wide) b.rows.push({ text: 'Item'.padEnd(nameW) + cells('Qty', 'Rate', 'Amount'), bold: true })
  else b.pair('Item', 'Amount', { bold: true })
  b.rule()
  for (const i of o.items.map((x) => (comp ? { ...x, unitPrice: x.freeValue, lineTotal: x.freeValue * x.qty } : x))) {
    const name = i.size ? `${i.name} (${i.size})` : i.name
    if (wide)
      wrap(name, nameW - 1).forEach((t, n) =>
        b.rows.push({ text: n ? t : t.padEnd(nameW) + cells(String(i.qty), money(i.unitPrice), money(i.lineTotal)) }),
      )
    else b.line(name).pair(`${i.qty} x ${money(i.unitPrice)}`, money(i.lineTotal), {}, 1)
    if (i.config.choices.length) for (const p of i.parts) b.line(`- ${p.name}`, {}, 2)
    if (compact && i.mods.length) b.line(`+ ${i.mods.map((m) => m.name).join(', ')}`, {}, 2)
    if (!compact) for (const m of i.mods) b.line(`+ ${m.name}${m.price ? ` @ ${money(m.price)}` : ''}`, {}, 2)
    if (i.freeValue && !comp) b.line('Complimentary', {}, 2)
    if (detailed) b.line([i.hsn && `HSN ${i.hsn}`, `GST ${pct(i.gstBps)}`].filter(Boolean).join('  '), {}, 2)
  }
  if (comp) {
    b.rule().pair('Original menu value', money(o.worth)).pair('Complimentary discount', `-${money(o.worth)}`)
    b.rule('=').pair('AMOUNT PAYABLE', `Rs.${money(o.total)}`, { bold: true, big: true }).rule('=').line('COMPLIMENTARY - NOT FOR PAYMENT', { center: true, bold: true })
  } else {
    b.rule().pair('Subtotal', money(o.subtotal))
    if (o.billDiscount) b.pair(o.discountLabel || 'Discount', `-${money(o.billDiscount)}`)
    if (o.pointsDiscount) b.pair(`Loyalty points (${o.points})`, `-${money(o.pointsDiscount)}`)
    if (o.taxGroups.length) {
      if (o.discount || o.gstInclusive || detailed) b.pair('Taxable value', money(o.taxable))
      for (const g of o.taxGroups) {
        if (detailed && o.taxGroups.length > 1) b.line(`On ${money(g.taxable)}:`)
        b.pair(`CGST @ ${pct(g.bps / 2)}`, money(g.cgst)).pair(`SGST @ ${pct(g.bps / 2)}`, money(g.sgst))
      }
    }
    if (o.roundOff) b.pair('Round off', money(o.roundOff))
    b.rule('=').pair('TOTAL', `Rs.${money(o.total)}`, { bold: true, big: true }).rule('=')
    if (o.taxGroups.length && o.gstInclusive) b.line('Prices include GST')
    for (const p of received(o)) b.pair(`Paid by ${payLabel(s.payments, p.method)}${p.ref && ` (${p.ref})`}`, money(p.amount))
    for (const r of o.refunds) b.pair(`Refunded ${r.number}`, `-${money(r.amount)}`)
    const pay = o.status === 'confirmed' ? payStatus(o) : null
    if (pay === 'unpaid' || pay === 'partial') b.pair('TO BE PAID', `Rs.${money(o.due)}`, { bold: true }).line(pay === 'unpaid' ? 'PAYMENT PENDING' : 'PARTIALLY PAID', { center: true, bold: true, big: true })
    else if (pay) b.line(pay === 'paid' ? 'PAID' : 'REFUNDED', { center: true, bold: true })
  }
  if (o.customer && o.pointsEarned) b.line(`Points earned: ${o.pointsEarned}`)
  // The last thing on the paper, below everything that has to be there.
  if (o.quote) (b.rows.push({ text: '' }), b.line(`"${o.quote}"`, { center: true }))
  if (opts.feedback) (b.rows.push({ text: '' }), b.line(s.feedback.caption, { center: true }), b.rows.push({ text: '', qr: opts.feedback }))
  if (s.receipt.footer) (b.rows.push({ text: '' }), b.line(s.receipt.footer, { center: true }))
  return b.rows
}

export function refundDoc(o: OrderDTO, r: RefundDTO, s: Settings, columns: number, opts: Opts = {}): Doc {
  const b = new Builder(columns)
  header(b, s, o, opts.logo)
  b.line(s.refundSlip.title, { center: true, bold: true, big: true })
  if (opts.reprint) b.line('(Duplicate copy)', { center: true })
  b.line(`No: ${r.number}`).line(`Date: ${r.when}`).line(`Against invoice: ${o.invoiceNo}`).rule()
  for (const i of r.items) b.pair(`${i.qty} x ${i.name}`, money(i.amount))
  b.rule()
  if (r.cgst || r.sgst) b.line('Includes GST:').pair('CGST', money(r.cgst), {}, 1).pair('SGST', money(r.sgst), {}, 1)
  b.rule('=').pair('REFUND', `Rs.${money(r.amount)}`, { bold: true, big: true }).rule('=')
  if (r.offDue) b.pair('Taken off what was open', money(r.offDue))
  if (r.amount > r.offDue) b.pair(`Paid back by ${payLabel(s.payments, r.method)}`, money(r.amount - r.offDue))
  b.line(`Reason: ${r.reason}`)
  if (s.refundSlip.footer) b.rows.push({ text: '' }), b.line(s.refundSlip.footer, { center: true })
  if (s.refundSlip.signature) b.rows.push({ text: '' }, { text: '' }), b.line('Customer signature: ______________')
  return b.rows
}

/** Given to the customer, or kept with the day's papers, when a paid bill is cancelled. */
export function cancelDoc(o: OrderDTO, s: Settings, columns: number, opts: Opts = {}): Doc {
  const b = new Builder(columns)
  header(b, s, o, opts.logo)
  b.line(s.cancelSlip.title, { center: true, bold: true, big: true })
  if (opts.reprint) b.line('(Duplicate copy)', { center: true })
  if (o.invoiceNo) b.line(`Invoice: ${o.invoiceNo}`)
  b.line(`Order: ${o.orderNo}  ${TYPE_LABEL[o.type]}`).line(`Billed: ${o.confirmedWhen ?? o.createdWhen}`).line(`Cancelled: ${o.cancelledWhen}`).rule()
  for (const i of o.items) b.pair(`${i.qty} x ${i.size ? `${i.name} (${i.size})` : i.name}`, money(i.lineTotal))
  b.rule('=').pair('CANCELLED', `Rs.${money(o.total)}`, { bold: true, big: true }).rule('=')
  for (const p of received(o)) b.pair(`Pay back, ${payLabel(s.payments, p.method)}`, money(p.amount))
  if (o.payments.some((p) => p.method === LATER) && !received(o).length) b.line('Was not paid, nothing to give back')
  b.line(`Reason: ${o.cancelReason}`).line(`Approved by: ${o.cancelledBy}`)
  if (s.cancelSlip.footer) b.rows.push({ text: '' }), b.line(s.cancelSlip.footer, { center: true })
  return b.rows
}

/** For money taken after the bill was made. `ref` is the one taking, which can be cash and card together. */
export function paymentDoc(o: OrderDTO, ref: string, s: Settings, columns: number, opts: Opts = {}): Doc {
  const b = new Builder(columns)
  header(b, s, o, opts.logo)
  const now = o.collected.filter((c) => c.ref === ref)
  b.line('PAYMENT RECEIPT', { center: true, bold: true, big: true })
  if (opts.reprint) b.line('(Duplicate copy)', { center: true })
  if (now[0]) b.line(`No: P${now[0].id}`).line(`Date: ${now[0].when}`).line(`Received by: ${now[0].user}`)
  b.line(`For invoice: ${o.invoiceNo}`).line(`Order: ${o.orderNo}`)
  if (o.customerName) b.line(`Customer: ${o.customerName}`)
  b.rule()
  for (const c of now) b.pair(payLabel(s.payments, c.method), money(c.amount))
  b.rule('=').pair('RECEIVED', `Rs.${money(now.reduce((a, c) => a + c.amount, 0))}`, { bold: true, big: true }).rule('=')
  b.pair('Bill total', money(o.total))
  if (o.refunded) b.pair('Refunded', `-${money(o.refunded)}`)
  if (o.due) b.pair('STILL TO BE PAID', money(o.due), { bold: true })
  else b.line('PAID IN FULL', { center: true, bold: true })
  if (s.receipt.footer) (b.rows.push({ text: '' }), b.line(s.receipt.footer, { center: true }))
  return b.rows
}

export type ShiftReport = {
  openedBy: string
  openedWhen: string
  closedBy: string | null
  closedWhen: string | null
  openingCash: number
  countedCash: number | null
  note: string
  summary: ShiftSummary
}

export function shiftDoc(r: ShiftReport, s: Settings, columns: number): Doc {
  const b = new Builder(columns)
  const x = r.summary
  b.line(s.shop.name, { center: true, bold: true }).line('SHIFT REPORT', { center: true, bold: true, big: true })
  b.line(`Opened: ${r.openedWhen} by ${r.openedBy}`)
  if (r.closedWhen) b.line(`Closed: ${r.closedWhen} by ${r.closedBy}`)
  b.rule().pair(`Sales (${x.bills} bills)`, money(x.sales), { bold: true })
  for (const p of x.payments) if (p.amount) b.pair(payLabel(s.payments, p.method), money(p.amount), {}, 2)
  for (const p of x.refunds) if (p.amount) b.pair(`Refunds, ${payLabel(s.payments, p.method)}`, money(-p.amount))
  if (x.cancelled.count) b.pair(`Cancelled (${x.cancelled.count})`, money(x.cancelled.amount))
  b.rule().line('CASH DRAWER', { bold: true })
  b.pair('Opening cash', money(r.openingCash)).pair('Cash sales', money(x.payments.find((p) => p.method === 'cash')?.amount ?? 0))
  b.pair('Cash in', money(x.cashIn)).pair('Cash out', money(-x.cashOut)).pair('Withdrawn', money(-(x.withdrawn ?? 0))).pair('Cash expenses', money(-x.cashExpenses)).pair('Cash refunds', money(-(x.refunds.find((p) => p.method === 'cash')?.amount ?? 0)))
  if (x.duesIn) b.pair('Dues received', money(x.duesIn))
  if (x.partiesOut) b.pair('Suppliers and staff', money(-x.partiesOut))
  b.rule().pair('EXPECTED', money(x.expectedCash), { bold: true, big: true })
  if (r.countedCash !== null) b.pair('COUNTED', money(r.countedCash), { bold: true, big: true }).pair('Difference', money(r.countedCash - x.expectedCash), { bold: true })
  if (r.note) b.rule().line(r.note)
  return b.rows
}

/** The end-of-day report: everything the owner wants to see, on one strip. */
export function dayDoc(d: DayReportData, day: string, s: Settings, columns: number): Doc {
  const b = new Builder(columns)
  const part = (title: string) => b.rule().line(title, { bold: true })
  b.line(s.shop.name, { center: true, bold: true }).line('DAY REPORT', { center: true, bold: true, big: true }).line(day, { center: true })
  part('SALES').pair('Item total', money(d.gross)).pair('Discounts', money(-d.discount)).pair('GST', money(d.cgst + d.sgst)).pair('Round off', money(d.roundOff))
  b.pair(`Sales (${d.bills} bills)`, money(d.sales), { bold: true }).pair('Refunds', money(-d.refunded)).pair('NET SALES', money(d.net), { bold: true, big: true }).pair('Average bill', money(d.average))
  if (d.cancelled.count) b.pair(`Cancelled (${d.cancelled.count})`, money(d.cancelled.amount))
  if (d.free) b.pair(`Given free${d.given?.bills ? ` (${d.given.bills} ${d.given.bills === 1 ? 'bill' : 'bills'})` : ''}, worth`, money(d.free))
  if (d.given?.cost) b.pair('Given free, what it cost', money(d.given.cost))
  part('PAYMENTS')
  for (const p of d.payments) b.pair(payLabel(s.payments, p.method), money(p.amount - p.refunded))
  for (const [title, rows] of [['ORDER TYPES', d.types], ['CATEGORIES', d.categories], ['CASHIERS', d.cashiers], ['BEST SELLERS', d.top]] as const) {
    if (rows.length) part(title)
    for (const r of rows) b.pair(`${r.name} (${r.count})`, money(r.amount))
  }
  if (d.expenses.length) part('EXPENSES')
  for (const e of d.expenses) b.pair(e.category, money(e.amount))
  if (d.parties?.length) part('OTHER MONEY')
  for (const e of d.parties ?? []) b.pair(e.label, money(e.amount))
  if (d.outstanding) {
    const { all, today, collected } = d.outstanding
    part('STILL TO BE PAID').pair(`From today (${today.count})`, money(today.amount)).pair(`All open bills (${all.count})`, money(all.amount), { bold: true })
    for (const c of collected) b.pair(`Collected, ${payLabel(s.payments, c.method)}`, money(c.amount))
  }
  if (d.shifts.length) part('CASH')
  for (const x of d.shifts) {
    b.line(`${x.opened} to ${x.closed ?? 'still open'}`).pair('Expected', money(x.expected), {}, 2)
    if (x.counted !== null) b.pair('Counted', money(x.counted), {}, 2).pair('Difference', money(x.counted - x.expected), { bold: true }, 2)
  }
  return b.rows
}

/** Shows everything a ticket can hold, so one test tells whether the printer can do it all. */
export function testDoc(name: string, columns: number, when: string, logo: Dots | null = null): Doc {
  const b = new Builder(columns)
  b.rows.push({ text: '', logo: logo ?? true })
  b.line('PRINTER TEST', { center: true, bold: true, wide: true, big: true })
  b.line(`${name} is working`, { center: true }).line(when, { center: true }).rule('=')
  b.line(`If this row fits on one line, ${columns} columns is right:`)
  b.rows.push({ text: '1234567890'.repeat(5).slice(0, columns) })
  b.rule()
  b.line('Left').line('Centre', { center: true }).rows.push({ text: 'Right'.padStart(columns) })
  b.line('Bold text', { bold: true }).line('QR code:', { center: true })
  b.rows.push({ text: '', qr: 'PIZZARO POS test' })
  b.rule('=')
  b.line('The paper is cut below this line', { center: true })
  return b.rows
}

/** Plain text version, for previews on screen and for the "save to file" printer. */
export function docText(doc: Doc, columns: number): string {
  return doc
    .map((r) => {
      if (r.logo) return ''
      if (r.qr) return ' '.repeat(Math.max(0, Math.floor((columns - 9) / 2))) + '[QR code]'
      const width = r.wide ? Math.floor(columns / 2) : columns
      const t = r.center ? ' '.repeat(Math.max(0, Math.floor((width - r.text.length) / 2))) + r.text : r.text
      return r.wide ? ' '.repeat(Math.max(0, Math.floor((columns - r.text.length) / 2))) + r.text : t
    })
    .join('\n')
}
