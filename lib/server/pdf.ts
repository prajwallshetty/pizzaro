import fs from 'node:fs'
import { getDb } from './db'
import { readImage } from './images'
import path from 'node:path'
import PDFDocument from 'pdfkit'
import { BASIS_LABEL, hours } from '../attendance'
import { inWords, money, pct } from '../pricing'
import { qrPath } from '../print/qr'
import type { Settings } from '../settings'
import { payLabel, payStatus, received, TYPE_LABEL, type OrderDTO, type ShopInfo } from '../types'
import type { Column, Report } from './reports'
import type { SlipDetail } from './staffing'

// A4 documents. DejaVu Sans is bundled because the fonts built into PDF have no rupee sign.

const INK = '#0a1a38'
const SOFT = '#5b6478'
const LINE = '#d9dde6'
const M = 42
type Doc = PDFKit.PDFDocument
const font = (name: string) => path.join(/*turbopackIgnore: true*/ process.cwd(), 'node_modules/dejavu-fonts-ttf/ttf', `${name}.ttf`)

/** Letters the font has. Emoji and scripts it cannot shape would come out as boxes. */
const plain = (t: string) => t.replace(/[^\u0020-\u024f\u2010-\u2027\u20b9\n]/g, '').replace(/ {2,}/g, ' ').trim()

function start(title: string, landscape = false): { d: Doc; done: Promise<Buffer> } {
  const d = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margins: { top: M, bottom: M, left: M, right: M }, bufferPages: true, info: { Title: title, Creator: 'PIZZARO POS' } })
  d.registerFont('r', font('DejaVuSans')).registerFont('b', font('DejaVuSans-Bold'))
  const parts: Buffer[] = []
  d.on('data', (b: Buffer) => parts.push(b))
  return { d, done: new Promise((ok, bad) => (d.on('end', () => ok(Buffer.concat(parts))), d.on('error', bad))) }
}
const width = (d: Doc) => d.page.width - 2 * M
const bottom = (d: Doc) => d.page.height - M - 14
const say = (d: Doc, t: string, x: number, y: number, o: PDFKit.Mixins.TextOptions & { b?: boolean; size?: number; color?: string } = {}) => {
  const { b, size = 9, color = INK, ...rest } = o
  d.font(b ? 'b' : 'r').fontSize(size).fillColor(color).text(plain(t), x, y, rest)
  return d.y
}
const rule = (d: Doc, y: number, color = LINE, w = 0.7) => d.moveTo(M, y).lineTo(d.page.width - M, y).lineWidth(w).strokeColor(color).stroke()
function finish(d: Doc, note: string) {
  const { count } = d.bufferedPageRange()
  for (let i = 0; i < count; i++) {
    d.switchToPage(i)
    d.page.margins.bottom = 0 // the footer sits below the text area
    say(d, note, M, d.page.height - M + 6, { size: 7, color: SOFT, width: width(d) - 80, lineBreak: false })
    say(d, `Page ${i + 1} of ${count}`, d.page.width - M - 80, d.page.height - M + 6, { size: 7, color: SOFT, width: 80, align: 'right', lineBreak: false })
  }
  d.end()
}

/** The restaurant's own logo, or the PIZZARO one when it has none. */
async function logoBytes(url: string | undefined): Promise<Buffer | null> {
  const own = /\/api\/images\/([0-9a-f]{32})$/.exec(url ?? '')?.[1]
  if (!own) return fs.readFileSync(path.join(/*turbopackIgnore: true*/ process.cwd(), 'public/brand/logo.png'))
  try {
    return await readImage(getDb(), own)
  } catch {
    return null
  }
}

/** The logo, then the restaurant's details. Returns where the text below may start. */
function letterhead(d: Doc, shop: ShopInfo, logo: Buffer | null): number {
  let y = M
  // Only JPEG and PNG can go into a PDF; older uploads were WebP.
  if (logo && (logo[0] === 0xff || logo[0] === 0x89)) (d.image(logo, M, y, { fit: [150, 62] }), (y += 70))
  y = say(d, shop.name, M, y, { b: true, size: 13, width: 260 }) + 2
  for (const t of [shop.address, shop.phone && `Phone ${shop.phone}`, shop.gstin && `GSTIN ${shop.gstin}`, shop.fssai && `FSSAI ${shop.fssai}`]) if (t) y = say(d, t, M, y, { size: 8.5, color: SOFT, width: 260 }) + 1
  return y
}
type Cell = { t: string; w: number; right?: boolean }
/** A row that wraps, and starts a new page (with `again` on top) when it does not fit. */
function row(d: Doc, y: number, cells: Cell[], o: { b?: boolean; size?: number; again?: (y: number) => number; line?: boolean } = {}): number {
  const size = o.size ?? 8.5
  d.font(o.b ? 'b' : 'r').fontSize(size)
  const h = Math.max(size, ...cells.map((c) => d.heightOfString(plain(c.t) || ' ', { width: c.w - 6 }))) + 8
  if (y + h > bottom(d)) {
    d.addPage()
    y = o.again ? o.again(M) : M
  }
  let x = M
  for (const c of cells) {
    say(d, c.t, x + (c.right ? 6 : 0), y + 4, { b: o.b, size, width: c.w - 6, align: c.right ? 'right' : 'left' })
    x += c.w
  }
  if (o.line !== false) rule(d, y + h)
  return y + h
}

/**
 * The bill as a PDF. `open` is for links anyone with the address can use: it shows
 * the buyer's name but never the phone number or home address.
 */
export async function invoicePdf(o: OrderDTO, s: Settings, open = false, feedback = ''): Promise<Buffer> {
  const { d, done } = start(`Invoice ${o.invoiceNo}`)
  const shop = o.shop ?? s.shop
  const taxed = o.taxGroups.length > 0
  const W = width(d)
  const right = { width: 220, align: 'right' as const }
  const left = letterhead(d, shop, await logoBytes(shop.logo || s.shop.logo))
  let y = say(d, o.compReason ? 'Complimentary bill' : shop.gstin && taxed ? 'Tax invoice' : 'Bill', M + W - 220, M, { ...right, b: true, size: 17 }) + 4
  y = say(d, o.invoiceNo ?? '', M + W - 220, y, { ...right, b: true, size: 10 }) + 2
  y = say(d, o.confirmedWhen ?? '', M + W - 220, y, right) + 2
  y = say(d, `Order ${o.orderNo}, ${TYPE_LABEL[o.type]}${o.tableName && `, table ${o.tableName}`}`, M + W - 220, y, right)
  y = Math.max(left, y) + 10
  rule(d, y, INK, 1.4)
  y += 10
  if (o.customerName || (!open && o.mobile)) {
    y = say(d, 'Billed to', M, y, { size: 8, color: SOFT }) + 1
    if (o.customerName) y = say(d, o.customerName, M, y, { b: true }) + 1
    for (const t of open ? [] : [o.mobile, o.address]) if (t) y = say(d, t, M, y, { width: 300 }) + 1
    if (o.customer?.gstin) y = say(d, `GSTIN ${o.customer.gstin}`, M, y) + 1
    y += 8
  }

  const cols: [string, number, boolean][] = taxed ? [['Item', W - 280, false], ['HSN', 50, false], ['GST', 40, true], ['Qty', 40, true], ['Rate', 70, true], ['Amount', 80, true]] : [['Item', W - 190, false], ['Qty', 40, true], ['Rate', 70, true], ['Amount', 80, true]]
  const head = (at: number) => row(d, at, cols.map(([t, w, r]) => ({ t, w, right: r })), { b: true })
  y = head(y)
  for (const i of o.items.map((x) => (o.compReason ? { ...x, unitPrice: x.freeValue, lineTotal: x.freeValue * x.qty, freeValue: 0 } : x))) {
    const more = [...(i.config.choices.length ? i.parts.map((p) => p.name) : []), ...i.mods.map((m) => m.name), ...(i.freeValue ? [`complimentary, worth ${money(i.freeValue)}`] : [])].join(', ')
    const name = [i.name, i.size].filter(Boolean).join(', ') + (more && `\n${more}`)
    const v = [name, ...(taxed ? [i.hsn ?? '', pct(i.gstBps)] : []), String(i.qty), money(i.unitPrice), money(i.lineTotal)]
    y = row(d, y, cols.map(([, w, r], n) => ({ t: v[n], w, right: r })), { again: head })
  }

  const sums: [string, number][] = o.compReason ? [['Original menu value', o.worth], ['Complimentary discount', -o.worth]] : [['Subtotal', o.subtotal], [o.discountLabel || 'Discount', -o.billDiscount], ['Loyalty points', -o.pointsDiscount], ...(taxed ? ([['Taxable value', o.taxable], ['CGST', o.cgst], ['SGST', o.sgst]] as [string, number][]) : []), ['Round off', o.roundOff]]
  const shown = sums.filter(([l, v]) => v || l === 'Subtotal')
  if (y + shown.length * 14 + 120 > bottom(d)) (d.addPage(), (y = M))
  y += 10
  const top = y
  const sx = M + W - 220
  for (const [l, v] of shown) (say(d, l, sx, y, { color: SOFT, width: 130 }), say(d, money(v), sx + 120, y, { width: 100, align: 'right' }), (y += 14))
  d.moveTo(sx, y + 1).lineTo(M + W, y + 1).lineWidth(1.4).strokeColor(INK).stroke()
  say(d, o.compReason ? 'Payable' : 'Total', sx, y + 7, { b: true, size: 12 })
  say(d, `₹${money(o.total)}`, sx + 60, y + 7, { b: true, size: 12, width: 160, align: 'right' })
  y += 28
  if (taxed && o.gstInclusive) y = say(d, 'Prices include GST', sx, y, { size: 7.5, color: SOFT, width: 220, align: 'right' })

  let ly = top
  if (taxed) {
    const tx = [46, 78, 58, 58]
    const line = (v: string[], b = false) => {
      v.reduce((x, t, n) => (say(d, t, x, ly, { size: 7.5, b, width: tx[n], align: n ? 'right' : 'left', color: b ? SOFT : INK }), x + tx[n]), M)
      ly += 12
    }
    line(['GST', 'Taxable', 'CGST', 'SGST'], true)
    for (const g of o.taxGroups) line([pct(g.bps), money(g.taxable), money(g.cgst), money(g.sgst)])
    ly += 6
  }
  ly = say(d, `In words: ${inWords(o.total)}`, M, ly, { width: 260, size: 8.5 }) + 4
  const pay = o.status === 'confirmed' ? payStatus(o) : null
  if (pay) ly = say(d, { paid: 'PAID', partial: 'PARTIALLY PAID', unpaid: 'PAYMENT PENDING', refunded: 'REFUNDED', free: 'COMPLIMENTARY - NOT FOR PAYMENT' }[pay], M, ly, { width: 260, size: 10, b: true }) + 2
  const got = received(o)
  if (got.length) ly = say(d, `Paid by ${got.map((p) => `${payLabel(s.payments, p.method)} ${money(p.amount)}`).join(', ')}`, M, ly, { width: 260, size: 8.5 }) + 4
  if (pay && o.due) ly = say(d, `Still to be paid: ₹${money(o.due)}`, M, ly, { width: 260, size: 8.5, b: true }) + 4
  for (const r of o.refunds) ly = say(d, `Refunded ${money(r.amount)} on ${r.when}, credit note ${r.number}`, M, ly, { width: 260, size: 8.5 }) + 3

  y = Math.max(y, ly) + 22
  if (y + 60 > bottom(d)) (d.addPage(), (y = M))
  if (o.quote) y = say(d, `“${o.quote}”`, M, y, { width: W, align: 'center', size: 10.5, b: true }) + 6
  if (feedback) {
    const side = 74
    if (y + side + 50 > bottom(d)) (d.addPage(), (y = M))
    y = say(d, s.feedback.caption, M, y + 6, { width: W, align: 'center', color: SOFT }) + 6
    const q = qrPath(feedback)
    const x = M + (W - side) / 2
    d.save().translate(x, y).scale(side / q.size).path(q.d).fill('#000').restore()
    d.link(x, y, side, side, feedback) // on a phone, tapping is easier than scanning
    y += side + 10
  }
  if (s.receipt.footer) say(d, s.receipt.footer, M, y, { width: W, align: 'center', color: SOFT })
  if (o.status === 'cancelled') {
    const { count } = d.bufferedPageRange()
    for (let i = 0; i < count; i++) {
      d.switchToPage(i)
      d.save().rotate(-24, { origin: [d.page.width / 2, d.page.height / 2] }).opacity(0.5)
      say(d, 'CANCELLED', 0, d.page.height / 2 - 40, { b: true, size: 64, color: '#c62828', width: d.page.width, align: 'center' })
      d.restore()
    }
  }
  finish(d, 'Computer generated, no signature needed')
  return done
}

/** Any report as a table. */
export async function reportPdf(r: Report & { title: string; from: string; to: string }, shop: ShopInfo): Promise<Buffer> {
  const wide = r.columns.length > 6
  const { d, done } = start(r.title, wide)
  const W = width(d)
  say(d, shop.name, M, M, { size: 9, color: SOFT })
  say(d, r.title, M, M + 13, { b: true, size: 16 })
  let y = say(d, r.from === r.to ? r.from : `${r.from} to ${r.to}`, M, M + 36, { color: SOFT }) + 10
  const show = (v: string | number | null | undefined, c: Column) => (typeof v !== 'number' ? (v ?? '') : c.type === 'money' ? money(v) : c.type === 'percent' ? `${v.toFixed(1)}%` : v.toLocaleString('en-IN', { maximumFractionDigits: 3 }))
  const size = r.columns.length > 10 ? 6.5 : 8
  // Columns get room for their longest word, and what is left goes to the ones with long text.
  d.font('b').fontSize(size)
  const all = [...r.rows.slice(0, 400), ...(r.totals ? [r.totals] : [])]
  const word = (t: string) => Math.max(...t.split(/\s+/).map((x) => d.widthOfString(plain(x))))
  const min = r.columns.map((c) => Math.max(word(c.label), ...all.map((x) => (c.type ? d.widthOfString(plain(show(x[c.key], c))) : Math.min(110, word(show(x[c.key], c)))))) + 9)
  const want = r.columns.map((c, i) => (c.type ? min[i] : Math.max(min[i], ...all.map((x) => Math.min(260, d.widthOfString(plain(show(x[c.key], c))) + 9)))))
  const base = min.reduce((a, b) => a + b, 0)
  const extra = want.map((w, i) => w - min[i])
  const wish = extra.reduce((a, b) => a + b, 0)
  const spare = Math.max(0, W - base)
  const ws = min.map((w, i) => (base > W ? (w * W) / base : w + (wish ? Math.min(1, spare / wish) * extra[i] : 0)))
  const left = W - ws.reduce((a, b) => a + b, 0)
  if (left > 0) ws[0] += left
  const cells = (get: (c: Column) => string) => r.columns.map((c, i) => ({ t: get(c), w: ws[i], right: !!c.type }))
  const head = (at: number) => row(d, at, cells((c) => c.label), { b: true, size })
  y = head(y)
  if (!r.rows.length) y = say(d, 'Nothing in this period.', M, y + 8, { color: SOFT })
  for (const x of r.rows) y = row(d, y, cells((c) => show(x[c.key], c)), { size, again: head, b: x.strong === 1 })
  if (r.totals) y = row(d, y, cells((c) => show(r.totals![c.key], c)), { size, b: true, again: head })
  if (r.note) {
    if (y + 40 > bottom(d)) (d.addPage(), (y = M))
    say(d, r.note, M, y + 10, { size: 8, color: SOFT, width: W })
  }
  finish(d, `${shop.name}, ${r.title}`)
  return done
}

type Slip = { number: string; month: string; businessDate: string; gross: number; advance: number; net: number; cancelled: boolean; paid: number; detail: SlipDetail }
export async function payslipPdf(p: Slip, logo: string): Promise<Buffer> {
  const { d, done } = start(`Payslip ${p.number}`)
  const x = p.detail
  const W = width(d)
  const right = { width: 220, align: 'right' as const }
  const left = letterhead(d, x.shop, await logoBytes(x.shop.logo || logo))
  let y = say(d, 'Payslip', M + W - 220, M, { ...right, b: true, size: 17 }) + 4
  y = say(d, new Date(`${p.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }), M + W - 220, y, { ...right, b: true, size: 11 }) + 2
  y = say(d, p.number, M + W - 220, y, right) + 2
  if (p.cancelled) y = say(d, 'CANCELLED', M + W - 220, y, { ...right, b: true, color: '#c62828' })
  y = Math.max(left, y) + 10
  rule(d, y, INK, 1.4)
  y += 12
  const pairs = (rows: [string, string][], at: number, px: number) => {
    for (const [a, b] of rows) (say(d, a, px, at, { color: SOFT, width: 110 }), say(d, b, px + 112, at, { width: W / 2 - 122, b: true }), (at = Math.max(d.y, at + 11) + 3))
    return at
  }
  const n = (v: number) => String(Math.round(v * 10) / 10)
  const a = pairs([['Employee', x.name], ['Employee ID', x.code], ['Designation', x.designation || '-'], ['Joined on', x.joinedOn], ['Salary', `₹${money(x.salary)} ${BASIS_LABEL[x.basis]}`]], y, M)
  const b = pairs([['Days in the month', n(x.daysInMonth)], ['Days present', n(x.present + x.half / 2)], ['Days off, holidays', n(x.off + x.holiday)], ['Paid leave', n(x.paidLeave)], ['Unpaid and absent', n(x.unpaidLeave + x.absent + x.unmarked + x.half / 2)], ['Hours worked', hours(x.worked)], ['Overtime', hours(x.overtime)]], y, M + W / 2 + 10)
  y = Math.max(a, b) + 14
  const line = (l: string, v: number, bold = false) => (y = row(d, y, [{ t: l, w: W - 120 }, { t: money(v), w: 120, right: true }], { b: bold, size: bold ? 10 : 9 }))
  line(x.basis === 'monthly' ? 'Salary for the full month' : `Salary for ${x.basis === 'daily' ? `${n(x.days)} days` : hours(x.worked - (x.overtimeRate ? x.overtime : 0))}`, x.basic + x.leaveDeduction)
  if (x.leaveDeduction) line('Less days not worked', -x.leaveDeduction)
  if (x.overtimePay) line(`Overtime, ${hours(x.overtime)}`, x.overtimePay)
  if (x.bonus) line('Bonus', x.bonus)
  if (x.deduction) line('Other deduction', -x.deduction)
  line('Earned', p.gross, true)
  if (p.advance) line('Less advance already received', -p.advance)
  line('To be paid', p.net, true)
  y += 10
  y = say(d, `In words: ${inWords(p.net)}`, M, y, { width: W }) + 4
  y = say(d, p.paid ? `Paid so far: ₹${money(p.paid)}` : 'Not paid yet', M, y, { width: W }) + 4
  if (x.note) y = say(d, `Note: ${x.note}`, M, y, { width: W })
  y += 50
  say(d, 'Employee signature: ____________________', M, y, { width: W / 2 })
  say(d, 'For the employer: ____________________', M + W / 2, y, { width: W / 2, align: 'right' })
  finish(d, `${x.shop.name}, payslip ${p.number}`)
  return done
}
