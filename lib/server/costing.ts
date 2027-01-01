import { AppError } from '../errors'
import { businessDate } from '../time'
import { post } from './books'
import { audit, getSettings, Prisma, type Actor, type Tx } from './db'
import { addUp, givenRows } from './given'
import { getMenu } from './menu'
import { usageEach, type Sold } from './stock'

/*
 * What products cost and what they leave over.
 *
 *   contribution = price without GST - ingredients - packaging - other costs per piece
 *
 * It is what a product adds towards rent, salaries and the rest. It is not profit, and
 * no screen calls it that. Sold items keep the costs of their own day (see keepCosts),
 * so nothing here ever changes the past.
 */

type Which = { productId: number; sizeId: number | null }
/** Packaging and other costs for one piece of each product: those of its size, or those for every size. */
export async function packagingOf(db: Tx, items: Which[]) {
  const rows = await db.productCost.findMany({ where: { productId: { in: [...new Set(items.map((i) => i.productId))] } } })
  return items.map((i) => {
    const own = rows.filter((r) => r.productId === i.productId)
    const r = own.find((x) => x.sizeId !== null && x.sizeId === i.sizeId) ?? own.find((x) => x.sizeId === null)
    return { packaging: r?.packaging ?? 0, other: r?.other ?? 0, originalPrice: r?.originalPrice ?? null }
  })
}

export const withoutGst = (amount: number, bps: number) => Math.round((amount * 10000) / (10000 + bps))
export const margin = (contribution: number, revenue: number) => (revenue > 0 ? Math.round((contribution / revenue) * 1000) / 10 : null)

export type CostRow = {
  productId: number; sizeId: number | null; name: string; size: string; category: string
  price: number; originalPrice: number | null; gstBps: number; net: number
  ingredients: number; packaging: number; other: number; contribution: number; margin: number | null
  /** False: there is no recipe, so what it costs is not known. */
  costed: boolean
}

/** Every product and size on the menu with what it costs today. Combos are left out: it depends on what is chosen. */
export async function costSheet(db: Tx, ingredientCosts?: Map<number, number>): Promise<CostRow[]> {
  const menu = await getMenu(db)
  const { tax } = await getSettings(db)
  const list = menu.products.filter((p) => !p.isCombo).flatMap((p) => {
    const kinds = p.price !== null ? [{ size: null, price: p.price }] : menu.sizes.filter((z) => p.prices[z.id] !== undefined).map((size) => ({ size, price: p.prices[size.id] }))
    return kinds.map((k) => ({ p, ...k }))
  })
  const sold: Sold[] = list.map(({ p, size }) => ({ qty: 1, mods: [], parts: [{ productId: p.id, sizeId: size?.id ?? null, name: p.name }], config: { productId: p.id, sizeId: size?.id ?? null, modIds: [], choices: [], note: '', free: false, qty: 1 } }))
  const used = await usageEach(db, sold)
  const cost = ingredientCosts ?? new Map((await db.ingredient.findMany({ select: { id: true, avgCost: true } })).map((i) => [i.id, Number(i.avgCost)]))
  const extra = await packagingOf(db, list.map(({ p, size }) => ({ productId: p.id, sizeId: size?.id ?? null })))
  return list.map(({ p, size, price }, n) => {
    const gstBps = tax.enabled ? (p.gstBps ?? tax.defaultBps) : 0
    const net = tax.inclusive ? withoutGst(price, gstBps) : price
    const ingredients = Math.round([...used[n]].reduce((a, [id, qty]) => a + qty * (cost.get(id) ?? 0), 0))
    const { packaging, other, originalPrice } = extra[n]
    const contribution = net - ingredients - packaging - other
    return {
      productId: p.id, sizeId: size?.id ?? null, name: p.name, size: size?.name ?? '', category: menu.categories.find((c) => c.id === p.categoryId)?.name ?? '',
      price, originalPrice, gstBps, net, ingredients, packaging, other, contribution, margin: margin(contribution, net), costed: ingredients > 0,
    }
  })
}

export type ProductCostInput = { productId: number; rows: { sizeId: number | null; originalPrice: number | null; packaging: number; other: number }[] }
/** For bills from now on. Bills already made keep what they had. */
export async function saveProductCosts(tx: Tx, x: ProductCostInput, who: Actor) {
  const p = await tx.product.findUnique({ where: { id: x.productId } })
  if (!p) throw new AppError(404, 'NOT_FOUND', 'Product not found.')
  await tx.productCost.deleteMany({ where: { productId: p.id } })
  await tx.productCost.createMany({ data: x.rows.filter((r) => r.packaging || r.other || r.originalPrice).map((r) => ({ ...r, productId: p.id })) })
  await audit(tx, who, 'cost.save', `Costs of ${p.name} changed`)
}

/** Type in what an ingredient costs, without a purchase. What is on the shelf is valued again, and the books follow. */
export async function setIngredientCost(tx: Tx, ingredientId: number, price: number, who: Actor, now: number) {
  const [i] = await tx.$queryRaw<{ name: string; avgCost: Prisma.Decimal }[]>`SELECT name, "avgCost" FROM "Ingredient" WHERE id = ${ingredientId} FOR UPDATE`
  if (!i) throw new AppError(404, 'NOT_FOUND', 'Ingredient not found.')
  const old = Number(i.avgCost)
  if (Math.abs(old - price) < 0.00005) return
  const date = businessDate(now, (await getSettings(tx)).numbering.dayStartHour)
  await tx.ingredient.update({ where: { id: ingredientId }, data: { avgCost: price.toFixed(4) } })
  const entry = await tx.ingredientPrice.create({ data: { ingredientId, businessDate: date, price: price.toFixed(4), avgCost: price.toFixed(4), source: 'manual', userName: who.name, at: new Date(now) } })
  const have = Number((await tx.stock.aggregate({ where: { ingredientId }, _sum: { qty: true } }))._sum.qty ?? 0)
  const change = Math.round(have * price) - Math.round(have * old)
  await post(tx, { date, kind: 'stock', source: `reprice:${entry.id}`, memo: `${i.name} valued again`, user: who.name, sides: [{ account: 'stock', amount: change }, { account: 'stock_fix', amount: -change }] })
  await audit(tx, who, 'stock.price', `${i.name}: cost per unit changed from ₹${(old / 100).toFixed(2)} to ₹${(price / 100).toFixed(2)}`)
}

type Range = { from: string; to: string }
type SoldRow = { productId: number; name: string; size: string; category: string; qty: number; revenue: number; ingredients: number; packaging: number; other: number }
export type Earned = SoldRow & { contribution: number; margin: number | null; costed: boolean; perPiece: number; /** Sold on bills without a known cost, and not in the other figures. */ without: { qty: number; revenue: number } }

/**
 * What was sold on bills of these days, after discounts, refunds and without GST, against
 * the costs kept on each bill. A refunded item that went back into stock costs nothing;
 * one that was thrown away still does, and its packaging is always gone. Bills made
 * before a product had a recipe are counted apart, so they do not make it look cheaper.
 * What was given away was not sold; it has its own page (see given.ts).
 */
export async function earnings(db: Tx, r: Range) {
  const rows = await db.$queryRaw<(SoldRow & { known: boolean; withoutQty: number; withoutRevenue: number })[]>`
    WITH back AS (
      SELECT (x->>'itemId')::int AS id, sum((x->>'qty')::int) AS qty FROM "Refund" f, jsonb_array_elements(f.items) x WHERE f.restocked GROUP BY 1
    ), net AS (
      SELECT i.*, o.taxable, i."netTotal" * 10000.0 / (10000 + i."gstBps") AS part
      FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE o.status = 'confirmed' AND o."invoiceDate" BETWEEN ${r.from} AND ${r.to} AND i."freeValue" = 0
    ), sold AS (
      -- Each line's share of the bill's taxable value, so the lines add up to it without the rounding.
      SELECT i.*, COALESCE(i.taxable * i.part / NULLIF(sum(i.part) OVER (PARTITION BY i."orderId"), 0), 0) * (i.qty - i."refundedQty") / i.qty AS revenue, 1 - COALESCE(b.qty, 0)::numeric / i.qty AS lost, COALESCE(i.cost, 0) > 0 AS known
      FROM net i LEFT JOIN back b ON b.id = i.id
    )
    SELECT "productId", max(name) AS name, COALESCE(size, '') AS size, max("categoryName") AS category, COALESCE(sum(qty - "refundedQty") FILTER (WHERE known), 0)::int AS qty, round(COALESCE(sum(revenue) FILTER (WHERE known), 0))::float8 AS revenue,
      round(COALESCE(sum(cost * lost) FILTER (WHERE known), 0))::float8 AS ingredients, COALESCE(sum("packCost") FILTER (WHERE known), 0)::float8 AS packaging, COALESCE(sum("otherCost") FILTER (WHERE known), 0)::float8 AS other,
      bool_or(known) AS known, COALESCE(sum(qty - "refundedQty") FILTER (WHERE NOT known), 0)::int AS "withoutQty", round(COALESCE(sum(revenue) FILTER (WHERE NOT known), 0))::float8 AS "withoutRevenue"
    FROM sold GROUP BY "productId", COALESCE(size, '') ORDER BY sum(revenue) DESC`
  return rows.map(({ known, withoutQty, withoutRevenue, ...x }): Earned => {
    const contribution = x.revenue - x.ingredients - x.packaging - x.other
    return { ...x, contribution, margin: margin(contribution, x.revenue), costed: known, perPiece: x.qty ? Math.round(contribution / x.qty) : 0, without: { qty: withoutQty, revenue: withoutRevenue } }
  })
}
const sum = (rows: Earned[]) => {
  const t = { qty: 0, revenue: 0, ingredients: 0, packaging: 0, other: 0, contribution: 0 }
  for (const x of rows) for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += x[k]
  return { ...t, margin: margin(t.contribution, t.revenue) }
}

/** Everything on the Profitability page. */
export async function profitability(db: Tx, r: Range) {
  const products = await earnings(db, r)
  const known = products.filter((p) => p.costed)
  const categories = [...Map.groupBy(known, (p) => p.category)].map(([name, ps]) => ({ name, ...sum(ps) })).sort((a, b) => b.contribution - a.contribution)
  const waste = await db.stockMove.groupBy({ by: ['ingredientId'], where: { kind: 'wastage', businessDate: { gte: r.from, lte: r.to } }, _sum: { value: true, qty: true } })
  const names = new Map((await db.ingredient.findMany({ select: { id: true, name: true, unit: true } })).map((i) => [i.id, i]))
  // Costs that are there whatever is sold. Kept apart: contribution has to pay for them.
  const spent = await db.expense.groupBy({ by: ['category'], where: { businessDate: { gte: r.from, lte: r.to }, voidedAt: null }, _sum: { amount: true } })
  const pay = (await db.payslip.aggregate({ where: { cancelledAt: null, businessDate: { gte: r.from, lte: r.to } }, _sum: { gross: true } }))._sum.gross ?? 0
  const overheads = [...spent.map((e) => ({ name: e.category, amount: e._sum.amount ?? 0 })), ...(pay ? [{ name: 'Salaries from approved payslips', amount: pay }] : [])].sort((a, b) => b.amount - a.amount)
  const { cost, worth } = addUp(await givenRows(db, r))
  return {
    given: { cost, worth }, products, categories, totals: sum(known), uncosted: { count: products.filter((p) => p.without.qty).length, revenue: products.reduce((a, p) => a + p.without.revenue, 0) },
    waste: { total: -waste.reduce((a, w) => a + (w._sum.value ?? 0), 0), items: waste.map((w) => ({ name: names.get(w.ingredientId)?.name ?? '', unit: names.get(w.ingredientId)?.unit ?? '', qty: -Number(w._sum.qty ?? 0), value: -(w._sum.value ?? 0) })).sort((a, b) => b.value - a.value) },
    overheads: { total: overheads.reduce((a, o) => a + o.amount, 0), items: overheads },
    ...(await costChanges(db, r)),
  }
}

/** How prices of ingredients moved between the day before the period and its end, and what that did to each product. */
export async function costChanges(db: Tx, r: Range) {
  const rows = await db.$queryRaw<{ id: number; name: string; unit: string; avg: number; before: number | null; after: number | null; at: string | null; changes: number }[]>`
    SELECT i.id, i.name, i.unit, i."avgCost"::float8 AS avg,
      COALESCE((SELECT COALESCE(p."avgCost", p.price) FROM "IngredientPrice" p WHERE p."ingredientId" = i.id AND p."businessDate" < ${r.from} ORDER BY p."businessDate" DESC, p.id DESC LIMIT 1),
        (SELECT COALESCE(p."avgCost", p.price) FROM "IngredientPrice" p WHERE p."ingredientId" = i.id AND p."businessDate" BETWEEN ${r.from} AND ${r.to} ORDER BY p."businessDate", p.id LIMIT 1))::float8 AS before,
      (SELECT COALESCE(p."avgCost", p.price) FROM "IngredientPrice" p WHERE p."ingredientId" = i.id AND p."businessDate" <= ${r.to} ORDER BY p."businessDate" DESC, p.id DESC LIMIT 1)::float8 AS after,
      (SELECT max(p."businessDate") FROM "IngredientPrice" p WHERE p."ingredientId" = i.id AND p."businessDate" <= ${r.to}) AS at,
      (SELECT count(*)::int FROM "IngredientPrice" p WHERE p."ingredientId" = i.id AND p."businessDate" BETWEEN ${r.from} AND ${r.to}) AS changes
    FROM "Ingredient" i WHERE i.active`
  const at = (k: 'before' | 'after') => new Map(rows.map((x) => [x.id, x[k] ?? x.avg]))
  const [was, now] = [await costSheet(db, at('before')), await costSheet(db, at('after'))]
  const percent = (a: number, b: number) => (a ? Math.round(((b - a) / a) * 1000) / 10 : null)
  return {
    ingredientChanges: rows.filter((x) => x.changes && x.before !== null && x.after !== null && Math.abs(x.after - x.before) >= 0.005)
      .map((x) => ({ name: x.name, unit: x.unit, before: x.before!, after: x.after!, percent: percent(x.before!, x.after!), at: x.at! })).sort((a, b) => Math.abs(b.percent ?? 0) - Math.abs(a.percent ?? 0)),
    productChanges: now.map((n, i) => ({ name: n.name, size: n.size, before: was[i].ingredients, after: n.ingredients, percent: percent(was[i].ingredients, n.ingredients), margin: n.margin }))
      .filter((x) => x.before !== x.after).sort((a, b) => Math.abs(b.after - b.before) - Math.abs(a.after - a.before)),
  }
}
