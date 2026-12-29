import { calcBill } from '../pricing'
import type { Settings } from '../settings'
import type { CartLine, KotLine, OrderDTO } from '../types'
import type { KotTicket } from './layout'

/** A made-up order, only for the previews in Settings. It is never saved. */
export function sampleOrder(s: Settings): OrderDTO {
  const line = { productId: 0, sizeId: null, halfId: null, modIds: [], choices: [], note: '', qty: 1 } satisfies CartLine
  const gstBps = s.tax.enabled ? s.tax.defaultBps : 0
  const items = [
    { name: 'Margherita', size: 'Medium', unitPrice: 339_00, qty: 2, mods: [{ id: 1, name: 'Extra Cheese', price: 60_00 }] },
    { name: 'Cola', size: null, unitPrice: 60_00, qty: 1, mods: [] },
  ].map((i, n) => ({ ...i, id: n, productId: 0, config: line, parts: [], note: '', sentQty: 0, lineTotal: i.unitPrice * i.qty, gstBps, hsn: '996331', netTotal: 0, refundedQty: 0 }))
  const t = calcBill(items.map((i) => ({ unit: i.unitPrice, qty: i.qty, gstBps: s.tax.defaultBps })), 0, s.tax)
  return {
    id: 0, clientRef: '', version: 1, orderNo: `${s.numbering.orderPrefix}012`, businessDate: '', type: 'takeaway', status: 'confirmed', kitchenStatus: 'queued', tableName: '', customer: null, customerName: '', mobile: '', address: '', note: '',
    subtotal: t.subtotal, discountChoice: { kind: 'none', value: 0, offerId: null }, discountLabel: '', billDiscount: 0, points: 0, pointsDiscount: 0, discount: 0, taxable: t.taxable, cgst: t.cgst, sgst: t.sgst, roundOff: t.roundOff, total: t.total,
    gstInclusive: s.tax.inclusive, taxGroups: t.groups, invoiceNo: `${s.numbering.invoicePrefix}/26-27/000012`, shop: s.shop, pointsEarned: 0, refunded: 0, userName: 'Cashier', createdAt: '', createdWhen: '', confirmedWhen: '01 Jan, 7:30 pm',
    shiftOpen: true, cancelledWhen: null, cancelReason: null, cancelledBy: null, items, payments: [{ method: 'upi', amount: t.total, ref: '' }], refunds: [],
  }
}
export function sampleKot(s: Settings): KotTicket {
  const l: KotLine = { qty: 2, name: 'Margherita', size: 'Medium', mods: ['Extra Cheese'], parts: [], note: 'No onion', printerId: null, amount: 678_00 }
  return { shop: s.shop.name, orderNo: `${s.numbering.orderPrefix}012`, number: 12, kind: 'new', type: 'dine_in', tableName: '4', customer: '', when: '01 Jan, 7:30 pm', note: '', lines: [l], reprint: false, showPrices: s.kot.showPrices }
}
