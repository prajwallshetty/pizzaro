import { AppError } from '../errors'
import type { CartLine, Mod, Part, StockKind } from '../types'
import { postStock } from './books'
import { Prisma, type Tx } from './db'

const r3 = (n: number) => Math.round(n * 1000) / 1000

export type Move = { ingredientId: number; locationId: number; kind: StockKind; qty: number; value?: number }
export type MoveInfo = { businessDate: string; userName: string; note?: string; orderId?: number; purchaseId?: number }

/** Change stock and write the ledger together. Every stock change goes through here. */
export async function applyMoves(tx: Tx, moves: Move[], info: MoveInfo) {
  // A fixed order, so two tills selling at once cannot deadlock.
  const list = moves.filter((m) => r3(m.qty) !== 0).sort((a, b) => a.ingredientId - b.ingredientId || a.locationId - b.locationId)
  if (!list.length) return 0
  const costs = await tx.ingredient.findMany({ where: { id: { in: list.map((m) => m.ingredientId) } }, select: { id: true, avgCost: true } })
  const cost = new Map(costs.map((c) => [c.id, Number(c.avgCost)]))
  let value = 0
  const rows: Prisma.StockMoveCreateManyInput[] = []
  for (const m of list) {
    const qty = r3(m.qty)
    await tx.$executeRaw`
      INSERT INTO "Stock" ("ingredientId", "locationId", qty) VALUES (${m.ingredientId}, ${m.locationId}, ${qty})
      ON CONFLICT ("ingredientId", "locationId") DO UPDATE SET qty = "Stock".qty + excluded.qty`
    const v = m.value ?? Math.round(qty * (cost.get(m.ingredientId) ?? 0))
    value += v
    rows.push({ ...info, note: info.note ?? '', ingredientId: m.ingredientId, locationId: m.locationId, kind: m.kind, qty, value: v })
  }
  const saved = await tx.stockMove.createManyAndReturn({ data: rows, select: { id: true, kind: true, value: true } })
  await postStock(tx, saved, info.businessDate, info.userName, info.note ?? '')
  return value
}

export type Sold = { parts: Part[]; mods: Mod[]; config: CartLine; qty: number }

/** Ingredients each of the sold items uses, from the recipes and with what is lost while preparing. Items without a recipe use nothing. */
export async function usageEach(tx: Tx, items: Sold[]): Promise<Map<number, number>[]> {
  const productIds = [...new Set(items.flatMap((i) => i.parts.map((p) => p.productId)))]
  const modIds = [...new Set(items.flatMap((i) => i.mods.map((m) => m.id)))]
  const lines = await tx.recipeLine.findMany({ where: { OR: [{ productId: { in: productIds } }, { modifierId: { in: modIds } }] } })
  return items.map((i) => {
    const used = new Map<number, number>()
    const add = (match: (l: (typeof lines)[number]) => boolean, sizeId: number | null) => {
      for (const l of lines)
        if (match(l) && (l.sizeId === null || l.sizeId === sizeId))
          used.set(l.ingredientId, (used.get(l.ingredientId) ?? 0) + Number(l.qty) * (1 + l.wasteBps / 10000) * i.qty)
    }
    for (const p of i.parts) add((l) => l.productId === p.productId, p.sizeId)
    for (const m of i.mods) add((l) => l.modifierId === m.id, i.config.sizeId)
    return used
  })
}
export async function usageOf(tx: Tx, items: Sold[]): Promise<Map<number, number>> {
  const all = new Map<number, number>()
  for (const one of await usageEach(tx, items)) for (const [id, qty] of one) all.set(id, (all.get(id) ?? 0) + qty)
  return all
}

/** Share out what a bill's ingredients cost over its lines, by today's cost of each. The shares add up to exactly the total. */
export async function costShares(tx: Tx, items: Sold[], total: number): Promise<number[]> {
  const used = await usageEach(tx, items)
  const rows = await tx.ingredient.findMany({ where: { id: { in: [...new Set(used.flatMap((u) => [...u.keys()]))] } }, select: { id: true, avgCost: true } })
  const cost = new Map(rows.map((r) => [r.id, Number(r.avgCost)]))
  const weights = used.map((u) => [...u].reduce((a, [id, qty]) => a + qty * (cost.get(id) ?? 0), 0))
  const all = weights.reduce((a, b) => a + b, 0)
  let seen = 0
  let given = 0
  return weights.map((w) => {
    seen += w
    const upTo = all ? Math.round((total * seen) / all) : 0
    const share = upTo - given
    given = upTo
    return share
  })
}

export async function defaultLocation(tx: Tx): Promise<number> {
  const l = await tx.location.findFirst({ where: { active: true }, orderBy: [{ isDefault: 'desc' }, { id: 'asc' }] })
  return (l ?? (await tx.location.create({ data: { name: 'Kitchen', isDefault: true } }))).id
}

/** Take the ingredients of sold items out of stock (or put them back). Returns their cost in paise. */
export async function consume(tx: Tx, items: Sold[], kind: 'sale' | 'sale_return' | 'wastage', info: MoveInfo): Promise<number> {
  if (!items.length) return 0
  const used = await usageOf(tx, items)
  if (!used.size) return 0
  const locationId = await defaultLocation(tx)
  const sign = kind === 'sale_return' ? 1 : -1
  return Math.abs(
    await applyMoves(tx, [...used].map(([ingredientId, qty]) => ({ ingredientId, locationId, kind, qty: sign * qty })), info),
  )
}

export type PurchaseInput = {
  clientRef: string
  supplierId: number | null
  billNo: string
  date: string
  locationId: number
  note: string
  /** GST on the bill that can be claimed back. Otherwise it is part of the price. */
  gst: number
  lines: { ingredientId: number; qty: number; amount: number }[]
}

/** Record a purchase: stock goes up and the average cost is worked out again. */
export async function recordPurchase(tx: Tx, p: PurchaseInput, userName: string) {
  const purchase = await tx.purchase.create({
    data: {
      clientRef: p.clientRef, supplierId: p.supplierId, billNo: p.billNo, businessDate: p.date, locationId: p.locationId,
      note: p.note, userName, gst: p.gst, total: p.gst + p.lines.reduce((a, l) => a + l.amount, 0),
      lines: { create: p.lines },
    },
  })
  for (const l of [...p.lines].sort((a, b) => a.ingredientId - b.ingredientId)) {
    const [ing] = await tx.$queryRaw<{ avgCost: Prisma.Decimal }[]>`SELECT "avgCost" FROM "Ingredient" WHERE id = ${l.ingredientId} FOR UPDATE`
    if (!ing) throw new AppError(404, 'NOT_FOUND', 'Ingredient not found.')
    const have = Math.max(0, Number((await tx.stock.aggregate({ where: { ingredientId: l.ingredientId }, _sum: { qty: true } }))._sum.qty ?? 0))
    const avg = (have * Number(ing.avgCost) + l.amount) / (have + l.qty)
    await tx.ingredient.update({ where: { id: l.ingredientId }, data: { avgCost: avg.toFixed(4) } })
    await tx.ingredientPrice.create({ data: { ingredientId: l.ingredientId, businessDate: p.date, price: (l.amount / l.qty).toFixed(4), avgCost: avg.toFixed(4), source: 'purchase', userName } })
  }
  await applyMoves(
    tx,
    p.lines.map((l) => ({ ingredientId: l.ingredientId, locationId: p.locationId, kind: 'purchase' as const, qty: l.qty, value: l.amount })),
    { businessDate: p.date, userName, purchaseId: purchase.id, note: p.billNo },
  )
  return purchase
}

export type StockRow = {
  id: number
  name: string
  unit: string
  lowLevel: number
  avgCost: number
  active: boolean
  buyUnit: string
  buySize: number
  /** What one unit cost the last time it was bought, or as typed in. */
  lastPrice: number | null
  total: number
  value: number
  low: boolean
  byLocation: Record<number, number>
}
export async function stockList(db: Tx): Promise<StockRow[]> {
  const rows = await db.ingredient.findMany({ orderBy: { name: 'asc' }, include: { stock: true, prices: { orderBy: { id: 'desc' }, take: 1 } } })
  return rows.map((r) => {
    const total = r3(r.stock.reduce((a, s) => a + Number(s.qty), 0))
    const lowLevel = Number(r.lowLevel)
    return {
      id: r.id, name: r.name, unit: r.unit, lowLevel, avgCost: Number(r.avgCost), active: r.active, buyUnit: r.buyUnit, buySize: Number(r.buySize), lastPrice: r.prices[0] ? Number(r.prices[0].price) : null, total,
      value: Math.round(Math.max(0, total) * Number(r.avgCost)),
      low: r.active && lowLevel > 0 && total <= lowLevel,
      byLocation: Object.fromEntries(r.stock.map((s) => [s.locationId, Number(s.qty)])),
    }
  })
}
