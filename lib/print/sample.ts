import { calcBill } from '../pricing'
import type { Settings } from '../settings'
import type { CartLine, KotLine, OrderDTO, RefundDTO } from '../types'
import type { KotTicket } from './layout'

/** A made-up order, only for the previews in Settings. It is never saved. */
export function sampleOrder(s: Settings): OrderDTO {
  const line = { productId: 0, sizeId: null, modIds: [], choices: [], note: '', free: false, qty: 1 } satisfies CartLine
  const gstBps = s.tax.enabled ? s.tax.defaultBps : 0
  const items = [
    { name: 'Paneer Curry', size: 'Full', unitPrice: 339_00, qty: 2, mods: [{ id: 1, name: 'Extra gravy', price: 60_00 }] },
    { name: 'Lime Soda', size: null, unitPrice: 60_00, qty: 1, mods: [] },
  ].map((i, n) => ({ ...i, id: n, productId: 0, config: line, parts: [], note: '', sentQty: 0, freeValue: 0, lineTotal: i.unitPrice * i.qty, gstBps, hsn: '996331', netTotal: 0, refundedQty: 0 }))
  const t = calcBill(items.map((i) => ({ unit: i.unitPrice, qty: i.qty, gstBps: s.tax.defaultBps })), 0, s.tax)
  return {
    id: 0, clientRef: '', version: 1, orderNo: `${s.numbering.orderPrefix}012`, businessDate: '', type: 'takeaway', status: 'confirmed', tableName: '', customer: null, customerName: '', mobile: '', address: '', note: '',
    subtotal: t.subtotal, discountChoice: { kind: 'none', value: 0, offerId: null }, discountLabel: '', couponCode: '', billDiscount: 0, points: 0, pointsDiscount: 0, discount: 0, taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, roundOff: t.roundOff, total: t.total,
    gstInclusive: s.tax.inclusive, taxGroups: t.groups, invoiceNo: `${s.numbering.invoicePrefix}/26-27/000012`, shop: s.shop, pointsEarned: 0, refunded: 0, due: 0, collected: [], userName: 'Cashier', createdAt: '', createdWhen: '', confirmedWhen: '01 Jan, 7:30 pm',
    shiftOpen: true, cancelledWhen: null, cancelReason: null, cancelledBy: null, compReason: null, compNote: '', freeBy: '', worth: 0, deletedWhen: null, deletedBy: null, mergedIntoId: null, quote: s.quotes.enabled ? 'Slow down. Taste this moment.' : '', items, payments: [{ method: 'upi', amount: t.total, ref: '' }], refunds: [],
  }
}
export const sampleCancelled = (s: Settings): OrderDTO => ({ ...sampleOrder(s), status: 'cancelled', cancelledWhen: '01 Jan, 7:42 pm', cancelReason: 'Wrong item entered', cancelledBy: 'Manager' })
export const sampleFree = (s: Settings): OrderDTO => {
  const o = sampleOrder(s)
  return { ...o, invoiceNo: 'COMP/26-27/000007', compReason: 'Family', worth: o.subtotal, items: o.items.map((i) => ({ ...i, freeValue: i.unitPrice, unitPrice: 0, lineTotal: 0 })), subtotal: 0, cgst: 0, sgst: 0, taxable: 0, roundOff: 0, total: 0, taxGroups: [], payments: [] }
}
export const sampleRefund = (s: Settings): RefundDTO => {
  const half = calcBill([{ unit: 339_00, qty: 1, gstBps: s.tax.defaultBps }], 0, s.tax)
  return { id: 0, number: `${s.numbering.refundPrefix}/26-27/000003`, amount: half.total, taxable: half.taxable, cgst: half.cgst, sgst: half.sgst, method: 'cash', offDue: 0, reason: 'Item was cold', items: [{ itemId: 0, name: 'Paneer Curry - Full', qty: 1, amount: half.total }], userName: 'Cashier', when: '01 Jan, 8:05 pm' }
}
export function sampleKot(s: Settings): KotTicket {
  const l: KotLine = { qty: 2, name: 'Paneer Curry', size: 'Full', mods: ['Extra gravy'], parts: [], note: 'No onion', printerId: null, amount: 678_00 }
  return { shop: s.shop.name, title: s.kot.title, orderNo: `${s.numbering.orderPrefix}012`, number: 12, kind: 'new', type: 'dine_in', tableName: '4', customer: s.kot.showCustomer ? 'Asha Rao' : '', when: '01 Jan, 7:30 pm', note: '', lines: [l], reprint: false, quote: s.quotes.onKot ? 'Slow down. Taste this moment.' : '' }
}
