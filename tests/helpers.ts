import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { inject } from 'vitest'
import { calcDiscount, resolveLine } from '@/lib/cart'
import { calcBill } from '@/lib/pricing'
import { connect, getSettings, type DB } from '@/lib/server/db'
import { getMenu } from '@/lib/server/menu'
import { saveOrder, type SaveOrder } from '@/lib/server/orders'
import { openShift } from '@/lib/server/register'
import { DEFAULT_SETTINGS, type Settings } from '@/lib/settings'
import { businessDate } from '@/lib/time'
import type { CartLine, Menu } from '@/lib/types'
import { addTestMenu } from './menu'

export const ref = () => randomBytes(16).toString('hex')
export const NOON = Date.parse('2026-12-30T12:00:00+05:30')

/** A new empty database. */
export async function newDb(): Promise<{ db: DB; url: string }> {
  const base = inject('pg')
  const name = `t_${ref().slice(0, 12)}`
  const c = new pg.Client({ connectionString: base.replace(/\/[^/]*$/, '/postgres') })
  await c.connect()
  for (let i = 0; ; i++) {
    try {
      await c.query(`CREATE DATABASE ${name} TEMPLATE template_pos`)
      break
    } catch (e) {
      if (i > 50) throw e // another file is copying the template right now
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  await c.end()
  const url = base.replace(/\/[^/]*$/, `/${name}`)
  return { db: connect(url), url }
}

export type Shop = Awaited<ReturnType<typeof newShop>>

/** A shop with the test menu, two kitchen printers, a bill printer, one cashier and an open register. */
export async function newShop(change: (s: Settings) => void = () => {}) {
  const { db, url } = await newDb()
  await db.$transaction(addTestMenu)
  const settings = structuredClone(DEFAULT_SETTINGS)
  change(settings)
  await db.setting.create({ data: { id: 'settings', value: settings } })
  const user = await db.user.create({ data: { name: 'Asha', role: 'cashier', pinHash: '' } })
  const who = { id: user.id, name: user.name }
  const file = { type: 'file', port: 9100 }
  const oven = await db.printer.create({ data: { name: 'Oven', use: 'kitchen', isDefault: true, ...file } })
  const bar = await db.printer.create({ data: { name: 'Bar', use: 'kitchen', ...file } })
  const till = await db.printer.create({ data: { name: 'Till', use: 'receipt', ...file } })
  await db.category.updateMany({ where: { name: 'Drinks' }, data: { printerId: bar.id } })
  await openShift(db, 1000_00, who, NOON)
  const menu = await getMenu(db)
  const id = (name: string) => menu.products.find((p) => p.name === name)!.id
  const mod = (name: string) => menu.groups.flatMap((g) => g.modifiers).find((m) => m.name === name)!.id
  const size = (short: string) => menu.sizes.find((s) => s.short === short)!.id
  const line = (name: string, x: Partial<CartLine> & { s?: string } = {}): CartLine => {
    const { s, ...rest } = x
    return { productId: id(name), sizeId: s ? size(s) : null, modIds: [], choices: [], note: '', free: false, qty: 1, ...rest }
  }
  return { db, url, who, menu, id, mod, size, line, oven, bar, till, close: () => db.$disconnect() }
}

/** What the till would show and send for a cart. */
export async function draft(shop: { db: DB; menu: Menu }, lines: CartLine[], x: Partial<SaveOrder> = {}, now = NOON): Promise<SaveOrder> {
  const s = await getSettings(shop.db)
  const menu = await getMenu(shop.db)
  const r = lines.map((l) => {
    const out = resolveLine(menu, l, { defaultBps: s.tax.defaultBps })
    if (typeof out === 'string') throw new Error(out)
    return out
  })
  const o: SaveOrder = {
    clientRef: ref(), version: 0, mode: 'bill', type: 'takeaway', tableName: '', customerId: null, customerName: '', mobile: '', address: '', note: '',
    lines, discount: { kind: 'none', value: 0, offerId: null }, points: 0, payments: [], expectedTotal: 0, ...x,
  }
  const customer = o.customerId ? await shop.db.customer.findUnique({ where: { id: o.customerId } }) : null
  const subtotal = r.reduce((a, l) => a + l.unit * l.line.qty, 0)
  const d = calcDiscount(o.discount, o.points, { subtotal, date: businessDate(now, 4), offers: menu.offers, customer, loyalty: s.loyalty })
  o.expectedTotal = x.expectedTotal ?? calcBill(r.map((l) => ({ unit: l.unit, qty: l.line.qty, gstBps: l.gstBps })), d.bill + d.pointsDiscount, s.tax).total
  if (o.mode === 'bill' && !x.payments) o.payments = [{ method: 'cash', amount: o.expectedTotal, ref: '' }]
  return o
}
export const sell = async (shop: Shop, lines: CartLine[], x: Partial<SaveOrder> = {}, now = NOON) =>
  (await saveOrder(shop.db, await draft(shop, lines, x, now), shop.who, { discount: true, free: true }, now)).order

/** An order as it was before orders closed with their KOT: the kitchen has it, there is no bill. */
export async function sentWithoutBill(shop: Shop, lines: CartLine[], x: Partial<SaveOrder> = {}) {
  const a = await draft(shop, lines, { ...x, mode: 'hold' })
  const held = (await saveOrder(shop.db, a, shop.who, undefined, NOON)).order
  await shop.db.order.update({ where: { id: held.id }, data: { status: 'open' } })
  return (await saveOrder(shop.db, { ...a, mode: 'kitchen', version: held.version, lines: held.items.map((i) => ({ ...i.config, itemId: i.id, qty: i.qty })) }, shop.who, undefined, NOON)).order
}
