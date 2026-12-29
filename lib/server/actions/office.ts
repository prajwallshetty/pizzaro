import { rupees } from '../../pricing'
import { z } from 'zod'
import { AppError } from '../../errors'
import { businessDate, formatWhen } from '../../time'
import { PAY_METHODS } from '../../types'
import { audit, getSettings, inTx, isUniqueError } from '../db'
import { addExpense, closeShift, currentShift, moveCash, openShift, voidExpense } from '../register'
import { dashboard, REPORTS, runReport } from '../reports'
import { applyMoves, recordPurchase, stockList, type Move } from '../stock'
import { command, query } from './define'
import { enqueue, receiptPrinter } from '../jobs'

const id = z.number().int().positive()
const text = (n: number) => z.string().trim().max(n)
const money = z.number().int().min(0).max(1_00_00_000_00)
export const date = z.string().regex(/^\d{4}-(0\d|1[0-2])-([0-2]\d|3[01])$/, 'Choose a date')
const qty = z.number().positive('Enter a quantity').max(1e8)
const none = z.object({})
const method = z.enum(PAY_METHODS as ['cash', 'upi', 'card', 'other'])

export const office = {
  'dashboard.get': query('dashboard', none, async ({ db, now }) => {
    const s = await getSettings(db)
    return { ...(await dashboard(db, businessDate(now, s.numbering.dayStartHour))), shift: await currentShift(db) }
  }),
  'reports.list': query('reports', none, async () => REPORTS.map(({ run: _, ...r }) => r)),
  'reports.run': query('reports', z.object({ id: text(30), from: date, to: date }).refine((r) => r.from <= r.to, 'The start date is after the end date'), async ({ db, input }) => runReport(db, input.id, input)),

  'register.get': query('register', none, async ({ db }) => {
    const past = await db.shift.findMany({ where: { closedAt: { not: null } }, orderBy: { id: 'desc' }, take: 30 })
    const last = past[0]
    return {
      current: await currentShift(db), lastCounted: last?.countedCash ?? null,
      past: past.map((s) => ({ id: s.id, opened: formatWhen(s.openedAt), closed: formatWhen(s.closedAt!), closedBy: s.closedBy!, expected: s.expectedCash!, counted: s.countedCash!, note: s.note, sales: (s.summary as { sales: number } | null)?.sales ?? 0 })),
    }
  }),
  'register.state': query('register', none, async ({ db }) => {
    const [open, last] = [await db.shift.count({ where: { closedAt: null } }), await db.shift.findFirst({ where: { closedAt: { not: null } }, orderBy: { id: 'desc' } })]
    return { open: open > 0, lastCounted: last?.countedCash ?? null }
  }),
  'register.open': command('register', z.object({ openingCash: money }), async ({ db, input, user, now }) => openShift(db, input.openingCash, user, now)),
  'register.move': command('register', z.object({ amount: money.min(1, 'Enter an amount'), out: z.boolean(), reason: text(100).min(3, 'Say what it is for') }), async ({ db, input, user }) =>
    moveCash(db, input.out ? -input.amount : input.amount, input.reason, user),
  ),
  'register.close': command('register', z.object({ countedCash: money, note: text(200) }), async ({ db, input, user }) => ({ id: await closeShift(db, input.countedCash, input.note, user) })),
  'register.print': command('register', z.object({ id }), async ({ db, input }) => {
    const printer = await receiptPrinter(db)
    if (!printer) throw new AppError(409, 'NO_PRINTER', 'Set up a customer bill printer in Settings first.')
    await enqueue(db, { kind: 'shift', printerId: printer.id, payload: { shiftId: input.id }, isReprint: true })
  }),

  'expenses.list': query('expenses', z.object({ from: date, to: date }), async ({ db, input }) =>
    (await db.expense.findMany({ where: { voidedAt: null, businessDate: { gte: input.from, lte: input.to } }, orderBy: { id: 'desc' }, take: 300 })).map((e) => ({
      id: e.id, date: e.businessDate, category: e.category, amount: e.amount, method: e.method, note: e.note, fromDrawer: !!e.shiftId, userName: e.userName,
    })),
  ),
  'expenses.add': command('expenses', z.object({ date: date.nullable(), category: text(40).min(1, 'Choose a category'), amount: money.min(1, 'Enter an amount'), method, note: text(200), fromDrawer: z.boolean() }), async ({ db, input, user, now }) => addExpense(db, input, user, now)),
  'expenses.void': command('expenses.void', z.object({ id }), async ({ db, input, user }) => voidExpense(db, input.id, user)),

  'inventory.get': query('inventory', none, async ({ db }) => ({
    items: await stockList(db),
    locations: await db.location.findMany({ where: { active: true }, orderBy: { id: 'asc' } }),
    suppliers: await db.supplier.findMany({ where: { active: true }, orderBy: { name: 'asc' } }),
  })),
  'inventory.purchases': query('inventory', none, async ({ db }) =>
    (await db.purchase.findMany({ include: { supplier: true, location: true, lines: { include: { ingredient: true } } }, orderBy: { id: 'desc' }, take: 100 })).map((p) => ({
      id: p.id, date: p.businessDate, supplier: p.supplier?.name ?? '', billNo: p.billNo, location: p.location.name, total: p.total, user: p.userName, note: p.note,
      lines: p.lines.map((l) => ({ name: l.ingredient.name, unit: l.ingredient.unit, qty: Number(l.qty), amount: l.amount })),
    })),
  ),
  'inventory.moves': query('inventory', z.object({ ingredientId: id.nullable() }), async ({ db, input }) =>
    (await db.stockMove.findMany({ where: { ingredientId: input.ingredientId ?? undefined }, include: { ingredient: true, location: true }, orderBy: { id: 'desc' }, take: 200 })).map((m) => ({
      id: m.id, when: formatWhen(m.at), name: m.ingredient.name, unit: m.ingredient.unit, location: m.location.name, kind: m.kind, qty: Number(m.qty), value: m.value, note: m.note, user: m.userName, orderId: m.orderId,
    })),
  ),
  'inventory.saveItem': command('inventory', z.object({ id: id.nullable(), name: text(60).min(1, 'Enter a name'), unit: text(10).min(1, 'Enter a unit'), lowLevel: z.number().min(0).max(1e8), active: z.boolean() }), async ({ db, input: { id: iid, ...data }, user }) =>
    unique('ingredient', () => inTx(db, async (tx) => {
      const old = iid ? await tx.ingredient.findUniqueOrThrow({ where: { id: iid } }) : null
      if (old && old.unit !== data.unit && (await tx.stockMove.count({ where: { ingredientId: old.id } }))) throw new AppError(409, 'UNIT', 'The unit cannot change once there is stock. Add a new ingredient instead.')
      const saved = old ? await tx.ingredient.update({ where: { id: old.id }, data }) : await tx.ingredient.create({ data })
      if (!old) await audit(tx, user, 'stock.item', `Ingredient ${data.name} added`)
      return { id: saved.id }
    })),
  ),
  'inventory.saveSupplier': command('inventory', z.object({ id: id.nullable(), name: text(60).min(1, 'Enter a name'), mobile: text(15), gstin: text(15), address: text(200), active: z.boolean() }), async ({ db, input: { id: sid, ...data } }) =>
    unique('supplier', async () => ({ id: (sid ? await db.supplier.update({ where: { id: sid }, data }) : await db.supplier.create({ data })).id })),
  ),
  'inventory.saveLocation': command('inventory', z.object({ id: id.nullable(), name: text(40).min(1, 'Enter a name'), isDefault: z.boolean() }), async ({ db, input: { id: lid, ...data } }) =>
    unique('location', () => inTx(db, async (tx) => {
      if (data.isDefault) await tx.location.updateMany({ data: { isDefault: false } })
      return { id: (lid ? await tx.location.update({ where: { id: lid }, data }) : await tx.location.create({ data })).id }
    })),
  ),
  'inventory.purchase': command(
    'inventory',
    z.object({
      clientRef: z.string().regex(/^[0-9a-f]{32}$/), supplierId: id.nullable(), billNo: text(40), date, locationId: id, note: text(200),
      lines: z.array(z.object({ ingredientId: id, qty, amount: money })).min(1, 'Add at least one item').max(200),
    }),
    async ({ db, input, user }) => {
      try {
        await inTx(db, async (tx) => {
          await recordPurchase(tx, input, user.name)
          await audit(tx, user, 'stock.purchase', `Purchase of ${rupees(input.lines.reduce((a, l) => a + l.amount, 0))}${input.billNo && ` (bill ${input.billNo})`}`)
        })
      } catch (e) {
        if (!isUniqueError(e)) throw e // the same purchase sent twice is saved once
      }
    },
  ),
  'inventory.change': command(
    'inventory',
    z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('wastage'), ingredientId: id, locationId: id, qty, note: text(140).min(3, 'Give a reason') }),
      z.object({ kind: z.literal('count'), ingredientId: id, locationId: id, qty: z.number().min(0).max(1e8), note: text(140) }),
      z.object({ kind: z.literal('transfer'), ingredientId: id, locationId: id, toId: id, qty, note: text(140) }),
    ]),
    async ({ db, input: c, user, now }) =>
      inTx(db, async (tx) => {
        const s = await getSettings(tx)
        const item = await tx.ingredient.findUniqueOrThrow({ where: { id: c.ingredientId } })
        const [row] = await tx.$queryRaw<{ qty: string }[]>`SELECT qty::text FROM "Stock" WHERE "ingredientId" = ${c.ingredientId} AND "locationId" = ${c.locationId} FOR UPDATE`
        const have = Number(row?.qty ?? 0)
        const at = { ingredientId: c.ingredientId, locationId: c.locationId }
        let moves: Move[]
        if (c.kind === 'count') {
          const first = !(await tx.stockMove.count({ where: at }))
          moves = [{ ...at, kind: first ? 'opening' : 'adjustment', qty: c.qty - have }]
        } else if (c.kind === 'wastage') moves = [{ ...at, kind: 'wastage', qty: -c.qty }]
        else {
          if (c.toId === c.locationId) throw new AppError(400, 'SAME', 'Choose two different places.')
          if (c.qty > have) throw new AppError(409, 'NOT_ENOUGH', `There is only ${have} ${item.unit} there.`)
          moves = [{ ...at, kind: 'transfer_out', qty: -c.qty }, { ...at, locationId: c.toId, kind: 'transfer_in', qty: c.qty }]
        }
        await applyMoves(tx, moves, { businessDate: businessDate(now, s.numbering.dayStartHour), userName: user.name, note: c.note })
        const what = { count: `counted as ${c.qty}`, wastage: `${c.qty} wasted`, transfer: `${c.qty} moved` }[c.kind]
        await audit(tx, user, `stock.${c.kind}`, `${item.name}: ${what} ${item.unit}${c.note && ` (${c.note})`}`)
      }),
  ),
  'recipes.get': query('inventory', z.object({ productId: id.nullable(), modifierId: id.nullable() }), async ({ db, input }) =>
    (await db.recipeLine.findMany({ where: { productId: input.productId, modifierId: input.modifierId }, orderBy: { id: 'asc' } })).map((l) => ({ ingredientId: l.ingredientId, sizeId: l.sizeId, qty: Number(l.qty) })),
  ),
  'recipes.covered': query('inventory', none, async ({ db }) => {
    const rows = await db.recipeLine.findMany({ distinct: ['productId', 'modifierId'], select: { productId: true, modifierId: true } })
    return { products: rows.flatMap((r) => r.productId ?? []), modifiers: rows.flatMap((r) => r.modifierId ?? []) }
  }),
  'recipes.save': command(
    'inventory',
    z.object({ productId: id.nullable(), modifierId: id.nullable(), lines: z.array(z.object({ ingredientId: id, sizeId: id.nullable(), qty })).max(300) })
      .refine((r) => (r.productId === null) !== (r.modifierId === null), 'Choose a product or an extra'),
    async ({ db, input: { lines, ...owner }, user }) =>
      inTx(db, async (tx) => {
        await tx.recipeLine.deleteMany({ where: owner })
        await tx.recipeLine.createMany({ data: lines.map((l) => ({ ...l, ...owner })) })
        const name = owner.productId ? (await tx.product.findUniqueOrThrow({ where: { id: owner.productId } })).name : (await tx.modifier.findUniqueOrThrow({ where: { id: owner.modifierId! } })).name
        await audit(tx, user, 'recipe.save', `Recipe for ${name} changed`)
      }),
  ),
}

async function unique<T>(what: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (e) {
    if (isUniqueError(e)) throw new AppError(409, 'TAKEN', `That ${what} name is already used.`)
    throw e
  }
}
