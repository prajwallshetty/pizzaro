'use client'
import { useEffect, useMemo, useState } from 'react'
import { calcDiscount, configKey, needsDiscountApproval, resolveLine } from '@/lib/cart'
import { newRef } from '@/lib/client'
import { calcBill } from '@/lib/pricing'
import type { Settings } from '@/lib/settings'
import type { Comp } from './comp-form'
import type { CartLine, DiscountChoice, Menu, OrderDTO, OrderType } from '@/lib/types'

export type TillCustomer = NonNullable<OrderDTO['customer']>
export type Draft = {
  clientRef: string
  version: number
  /** Set once the order exists on the server. */
  saved: { id: number; orderNo: string; status: 'held' | 'open'; sent: Record<number, number>; /** What the server has, to see what is not saved yet. */ items?: CartLine[]; head?: string } | null
  type: OrderType
  tableName: string
  customer: TillCustomer | null
  customerName: string
  mobile: string
  address: string
  note: string
  lines: CartLine[]
  discount: DiscountChoice
  points: number
}
/** Everything about an order apart from its items. */
const headOf = (d: Pick<Draft, 'type' | 'tableName' | 'customer' | 'customerName' | 'mobile' | 'address' | 'note' | 'discount' | 'points'>) =>
  JSON.stringify([d.type, d.tableName.trim(), d.customer?.id ?? null, d.customerName, d.mobile, d.address, d.note, d.discount.kind, d.discount.value, d.discount.offerId, d.points])
export const NO_DISCOUNT: DiscountChoice = { kind: 'none', value: 0, offerId: null }
const fresh = (type: OrderType): Draft => ({
  clientRef: newRef(), version: 0, saved: null, type, tableName: '', customer: null, customerName: '', mobile: '', address: '', note: '', lines: [], discount: NO_DISCOUNT, points: 0,
})
export const fromOrder = (o: OrderDTO): Draft => {
  const d = plain(o)
  return { ...d, saved: { ...d.saved!, items: d.lines, head: headOf(d) } }
}
const plain = (o: OrderDTO): Draft => ({
  clientRef: o.clientRef, version: o.version, type: o.type, tableName: o.tableName, customer: o.customer, customerName: o.customerName, mobile: o.mobile, address: o.address, note: o.note,
  saved: { id: o.id, orderNo: o.orderNo, status: o.status as 'held' | 'open', sent: Object.fromEntries(o.items.map((i) => [i.id, i.sentQty])) },
  lines: o.items.map((i) => ({ ...i.config, qty: i.qty, itemId: i.id })), discount: o.discountChoice, points: o.points,
})

const KEY = 'pizzaro-cart-3'

export function useTill(menu: Menu, s: Settings, today: string) {
  const [draft, setDraft] = useState<Draft | null>(null)
  // The cart survives a refresh or a closed tab.
  useEffect(() => {
    let old: Draft | null = null
    try {
      old = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    } catch {}
    setDraft(old?.clientRef && Array.isArray(old.lines) ? { ...fresh(s.pos.defaultType), ...old } : fresh(s.pos.defaultType))
  }, [s.pos.defaultType])
  useEffect(() => {
    if (draft) localStorage.setItem(KEY, JSON.stringify(draft))
  }, [draft])

  const d = draft ?? { ...EMPTY, type: s.pos.defaultType }
  const view = useMemo(() => {
    const lines = d.lines.map((line) => ({ line, r: resolveLine(menu, line, { defaultBps: s.tax.defaultBps }) }))
    const good = lines.flatMap((l) => (typeof l.r === 'string' ? [] : [l.r]))
    const subtotal = good.reduce((a, r) => a + r.unit * r.line.qty, 0)
    const off = calcDiscount(d.discount, d.points, { subtotal, date: today, offers: menu.offers, customer: d.customer, loyalty: s.loyalty })
    const totals = calcBill(good.map((r) => ({ unit: r.unit, qty: r.line.qty, gstBps: r.gstBps })), off.bill + off.pointsDiscount, s.tax)
    const problem = lines.map((l) => l.r).find((r) => typeof r === 'string') as string | undefined
    const soldOut = good.find((r) => r.soldOut.length && r.line.qty > (r.line.itemId ? (d.saved?.sent[r.line.itemId] ?? 0) : 0))
    // What the kitchen does not know yet. Items whose choices changed are taken off and added again.
    const name = (l: CartLine) => menu.products.find((p) => p.id === l.productId)?.name ?? 'Item'
    const left = new Map(d.lines.flatMap((l) => (l.itemId ? [[l.itemId, l.qty] as const] : [])))
    const sent = d.saved?.sent ?? {}
    const added = d.lines.map((l) => ({ ...l, itemId: undefined, qty: l.qty - (l.itemId ? (sent[l.itemId] ?? 0) : 0), name: name(l) })).filter((l) => l.qty > 0)
    const removed = (d.saved?.items ?? []).map((l) => ({ name: name(l), qty: (sent[l.itemId!] ?? 0) - (left.get(l.itemId!) ?? 0) })).filter((l) => l.qty > 0)
    return {
      changes: { added, removed, details: !!d.saved?.head && d.saved.head !== headOf(d) },
      lines, off, totals, /** What the menu asks for all of it, free or not, before GST is added. */ worth: good.reduce((a, r) => a + (r.unit || r.freeValue) * r.line.qty, 0), count: d.lines.reduce((a, l) => a + l.qty, 0),
      problem: problem ?? (soldOut ? `${soldOut.soldOut[0]} is sold out` : null) ?? off.problem,
      newFree: d.lines.some((l) => l.free && !l.itemId),
      needsApproval: needsDiscountApproval(d.discount.kind, off.bill, subtotal, s.pos.cashierMaxDiscountBps),
    }
  }, [d, menu, s, today])

  const set = (x: Partial<Draft>) => setDraft((p) => p && { ...p, ...x })
  const edit = (fn: (lines: CartLine[]) => CartLine[]) => setDraft((p) => p && { ...p, lines: fn(p.lines) })
  return {
    ready: !!draft, draft: d, ...view, set,
    reset: () => setDraft(fresh(s.pos.defaultType)),
    /** Leave the sent order alone and go on with only what was added. */
    fork: () => setDraft({ ...fresh(d.type), lines: view.changes.added.map(({ name: _, ...l }) => l) }),
    load: (o: OrderDTO) => setDraft(fromOrder(o)),
    add: (line: CartLine) =>
      edit((ls) => {
        const key = configKey(line)
        const at = ls.findIndex((l) => l.free === line.free && configKey(l) === key)
        return at < 0 ? [...ls, line] : ls.map((l, i) => (i === at ? { ...l, qty: Math.min(99, l.qty + line.qty) } : l))
      }),
    replace: (at: number, line: CartLine) =>
      edit((ls) => ls.map((l, i) => (i === at ? { ...line, itemId: configKey(l) === configKey(line) ? l.itemId : undefined } : l))),
    setQty: (at: number, qty: number) => edit((ls) => (qty < 1 ? ls.filter((_, i) => i !== at) : ls.map((l, i) => (i === at ? { ...l, qty: Math.min(99, qty) } : l)))),
    payload: (mode: 'hold' | 'kitchen' | 'bill', payments: { method: string; amount: number; ref: string }[] = [], pin?: string, quoteId?: number, comp?: Comp) => ({
      clientRef: d.clientRef, version: d.version, mode, type: d.type, tableName: d.type === 'dine_in' ? d.tableName : '', customerId: d.customer?.id ?? null,
      customerName: d.customerName, mobile: d.mobile, address: d.address, note: d.note, lines: d.lines, discount: d.discount, points: view.off.points, payments, expectedTotal: view.totals.total, pin, quoteId,
      ...(comp && {
        comp: { reason: comp.reason, note: comp.note }, expectedTotal: 0, payments: [], customerName: comp.name, mobile: comp.mobile,
        // Typed over, it is somebody else than the customer chosen before.
        customerId: comp.name === d.customerName && comp.mobile === d.mobile ? (d.customer?.id ?? null) : null,
      }),
    }),
  }
}
export type Till = ReturnType<typeof useTill>
const EMPTY: Draft = { clientRef: '', version: 0, saved: null, type: 'takeaway', tableName: '', customer: null, customerName: '', mobile: '', address: '', note: '', lines: [], discount: NO_DISCOUNT, points: 0 }
