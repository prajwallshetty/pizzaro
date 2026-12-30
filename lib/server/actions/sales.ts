import { z } from 'zod'
import { AppError } from '../../errors'
import { can } from '../../perms'
import { formatWhen } from '../../time'
import { ORDER_STEPS, type KotLine } from '../../types'
import { approver, confirmOwnPin, type SessionUser } from '../auth'
import { audit, inTx, type DB } from '../db'
import { acknowledgeJob, jobsForOrder, printStatus, requestPrint, retryJob } from '../jobs'
import { owed } from '../books'
import { prepareShare, revokeLinks, sharesOf } from '../share'
import { attachCustomer, attachSchema, cancelOrder, cancelSchema, deleteOrder, getOrder, listOrders, listSchema, mergeOrders, mergeSchema, offerUsedUp, refundOrder, refundSchema, saveOrder, saveSchema, splitOrder, splitSchema } from '../orders'
import { command, query } from './define'

const id = z.number().int().positive()
const byId = z.object({ id })
/** A manager's PIN typed on the cashier's screen to allow one action. */
const pin = z.string().max(12).optional()

const need = async (db: DB, user: SessionUser, perm: 'bill.cancel' | 'bill.refund' | 'bill.free', p: string | undefined) => {
  const by = await approver(db, user, perm, p)
  if (!by) throw new AppError(403, 'APPROVAL_NEEDED', "This needs a manager's PIN.")
  return by
}

export const sales = {
  'orders.save': command('pos', saveSchema.and(z.object({ pin })), async ({ db, input: { pin: p, ...o }, user, now }) => {
    const by = await approver(db, user, 'discount.any', p)
    const byFree = o.lines.some((l) => l.free) ? await approver(db, user, 'bill.free', p) : null
    const r = await saveOrder(db, o, user, { discount: !!by, free: !!byFree }, now)
    const helper = [by, byFree].find((x) => x && x.id !== user.id)
    if (p && helper) await audit(db, user, 'bill.approved', `Order ${r.order.orderNo}: approved by ${helper.name}`, { orderId: r.order.id })
    return r
  }),
  'orders.get': query('pos', byId, async ({ db, input }) => getOrder(db, input.id)),
  'orders.detail': query('pos', byId, async ({ db, input }) => {
    const order = await getOrder(db, input.id)
    const jobs = await jobsForOrder(db, input.id)
    const kots = await db.kot.findMany({ where: { orderId: input.id }, orderBy: { id: 'asc' } })
    const log = await db.auditLog.findMany({ where: { orderId: input.id }, orderBy: { id: 'asc' } })
    return {
      order, jobs,
      kots: kots.map((k) => ({ id: k.id, number: k.number, kind: k.kind, when: formatWhen(k.at), lines: k.lines as KotLine[] })),
      log: log.map((l) => ({ id: l.id, when: formatWhen(l.at), user: l.userName, text: l.summary })),
    }
  }),
  'orders.list': query('pos', listSchema, async ({ db, input, user }) => {
    if (input.status === 'deleted' && !can(user, 'bill.delete')) throw new AppError(403, 'FORBIDDEN', 'You may not see deleted bills.')
    return listOrders(db, input)
  }),
  'orders.delete': command('bill.delete', cancelSchema.and(z.object({ pin: z.string().min(1, 'Type your PIN').max(12) })), async ({ db, input: { pin: p, ...c }, user, now }) => {
    await confirmOwnPin(db, user, p)
    await deleteOrder(db, c, user, now)
  }),
  'orders.cancel': command('pos', cancelSchema.and(z.object({ pin })), async ({ db, input: { pin: p, ...c }, user, now }) => {
    const { status } = await getOrder(db, c.orderId)
    const by = status === 'held' ? user : await need(db, user, 'bill.cancel', p)
    return cancelOrder(db, c, user, by.name, status !== 'held', now)
  }),
  'orders.refund': command('pos', refundSchema.and(z.object({ pin })), async ({ db, input: { pin: p, ...r }, user, now }) =>
    refundOrder(db, r, user, (await need(db, user, 'bill.refund', p)).name, now),
  ),
  'orders.split': command('pos', splitSchema, async ({ db, input, user, now }) => splitOrder(db, input, user, now)),
  'orders.merge': command('pos', mergeSchema, async ({ db, input, user, now }) => mergeOrders(db, input, user, now)),
  /** Look up what a customer's coupon is for. The rules are checked again when the bill is saved. */
  'coupons.find': query('pos', z.object({ code: z.string().trim().min(1, 'Enter the code').max(20), customerId: id.nullable() }), async ({ db, input }) => {
    const offer = await db.offer.findFirst({ where: { code: input.code.toUpperCase(), active: true } })
    if (!offer) throw new AppError(404, 'NOT_FOUND', 'There is no coupon with this code.')
    const problem = await offerUsedUp(db, offer, input.customerId)
    if (problem) throw new AppError(409, 'DISCOUNT', problem)
    return { offerId: offer.id, code: offer.code!, name: offer.name }
  }),
  /** After billing: whose bill it was. Never needed, and never changes the bill. */
  'orders.customer': command('customers', attachSchema, async ({ db, input, user }) => attachCustomer(db, input, user)),
  /** Get the WhatsApp message ready and note that it was opened. Sending is up to the cashier. */
  'orders.share': command('pos', z.object({ orderId: id, mobile: z.string().trim().min(1, 'Enter a mobile number').max(20), name: z.string().trim().max(60).default('') }), async ({ db, input, user, now }) => prepareShare(db, input, user, now)),
  'orders.unshare': command('bill.cancel', byId, async ({ db, input, user }) => ({ count: await revokeLinks(db, input.id, user) })),
  'orders.shares': query('pos', byId, async ({ db, input }) => ({ shares: await sharesOf(db, { orderId: input.id }), links: await db.invoiceLink.count({ where: { orderId: input.id, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] } }) })),
  'orders.print': command(
    'pos',
    z.discriminatedUnion('kind', [z.object({ kind: z.literal('receipt'), orderId: id }), z.object({ kind: z.literal('cancel'), orderId: id }), z.object({ kind: z.literal('kot'), orderId: id, kotId: id.optional() }), z.object({ kind: z.literal('refund'), orderId: id, refundId: id }), z.object({ kind: z.literal('payment'), orderId: id, ref: z.string().regex(/^[0-9a-f]{32}$/) })]),
    async ({ db, input: { orderId, ...what }, user }) => {
      const result = await requestPrint(db, orderId, what)
      if (result === 'queued') await audit(db, user, 'print', `${{ receipt: 'Customer bill', cancel: 'Cancellation slip', kot: 'KOT', refund: 'Refund receipt', payment: 'Payment receipt' }[what.kind]} printed by hand`, { orderId })
      return { result }
    },
  ),

  'print.status': query('any', z.object({ orderId: id.nullable() }), async ({ db, input }) => printStatus(db, input.orderId)),
  'print.retry': command('kitchen', byId, async ({ db, input }) => ({ queued: await retryJob(db, input.id) })),
  'print.ack': command('kitchen', z.object({ id, didPrint: z.boolean() }), async ({ db, input }) => acknowledgeJob(db, input.id, input.didPrint)),

  'kitchen.board': query('kitchen', z.object({}), async ({ db, now }) => {
    const rows = await db.order.findMany({
      where: { status: { in: ['open', 'confirmed'] }, kitchenStatus: { in: ['queued', 'preparing', 'ready'] }, createdAt: { gt: new Date(now - 18 * 3_600_000) } },
      include: { items: { orderBy: { id: 'asc' } }, kots: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' }, take: 100,
    })
    return rows.map((o) => ({
      id: o.id, orderNo: o.orderNo, type: o.type, tableName: o.tableName, customerName: o.customerName, note: o.note, status: o.kitchenStatus, changed: o.kots.some((k) => k.kind === 'change'),
      minutes: Math.max(0, Math.floor((now - (o.kots[0]?.at ?? o.createdAt).getTime()) / 60000)),
      items: o.items.filter((i) => i.sentQty).map((i) => ({
        id: i.id, qty: i.sentQty, name: i.name, size: i.size, note: i.note, mods: (i.mods as { name: string }[]).map((m) => m.name),
        parts: (i.config as { choices: number[] }).choices.length ? (i.parts as { name: string }[]).map((p) => p.name) : [],
      })),
    }))
  }),
  'kitchen.status': command('kitchen', z.object({ id, status: z.enum(ORDER_STEPS) }), async ({ db, input }) => {
    await db.order.updateMany({ where: { id: input.id, status: { in: ['open', 'confirmed'] } }, data: { kitchenStatus: input.status } })
  }),

  'customers.search': query('customers', z.object({ q: z.string().trim().max(40) }), async ({ db, input }) => {
    const contains = { contains: input.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
    return db.customer.findMany({ where: { active: true, OR: [{ mobile: contains }, { name: contains }] }, orderBy: { id: 'desc' }, take: 8 })
  }),
  'customers.list': query('customers', z.object({ q: z.string().trim().max(40), inactive: z.boolean().default(false) }), async ({ db, input }) => {
    const like = `%${input.q.replace(/[\\%_]/g, '\\$&')}%`
    return db.$queryRaw<{ id: number; name: string; mobile: string; points: number; discountBps: number; bills: number; total: number; due: number; last: string | null }[]>`
      SELECT c.id, c.name, c.mobile, c.points, c."discountBps", count(o.id)::int AS bills, COALESCE(sum(o.total - o.refunded), 0)::float8 AS total, max(o."invoiceDate") AS last,
        COALESCE((SELECT sum(l.debit - l.credit) FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" WHERE l."customerId" = c.id AND a.key = 'receivable'), 0)::float8 AS due
      FROM "Customer" c LEFT JOIN "Order" o ON o."customerId" = c.id AND o.status = 'confirmed'
      WHERE c.active = ${!input.inactive} AND (c.name ILIKE ${like} OR c.mobile LIKE ${like}) GROUP BY c.id ORDER BY total DESC, c.id DESC LIMIT 200`
  }),
  'customers.get': query('customers', byId, async ({ db, input }) => {
    const customer = await db.customer.findUnique({ where: { id: input.id }, include: { entries: { orderBy: { id: 'desc' }, take: 30 } } })
    if (!customer) throw new AppError(404, 'NOT_FOUND', 'Customer not found.')
    const favourites = await db.$queryRaw<{ name: string; qty: number }[]>`
      SELECT i.name, sum(i.qty)::int AS qty FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId" WHERE o."customerId" = ${input.id} AND o.status = 'confirmed' GROUP BY 1 ORDER BY 2 DESC LIMIT 5`
    const { entries, ...c } = customer
    const [sums] = await db.$queryRaw<{ bills: number; total: number; first: string | null; last: string | null }[]>`
      SELECT count(*)::int AS bills, COALESCE(sum(total - refunded), 0)::float8 AS total, min("invoiceDate") AS first, max("invoiceDate") AS last FROM "Order" WHERE "customerId" = ${input.id} AND status = 'confirmed'`
    return { customer: c, sums, due: await owed(db, 'receivable', { customerId: input.id }), shares: await sharesOf(db, { customerId: input.id }), favourites, points: entries.map((e) => ({ id: e.id, points: e.points, reason: e.reason, when: formatWhen(e.at) })), orders: (await listOrders(db, { customerId: input.id })).orders }
  }),
  'customers.save': command(
    'customers',
    z.object({
      id: id.nullable(), name: z.string().trim().min(1, 'Enter a name').max(60), mobile: z.string().trim().regex(/^\+?\d{10,14}$/, 'Enter a 10-digit mobile number'),
      address: z.string().trim().max(200), gstin: z.string().trim().max(15), note: z.string().trim().max(200), discountBps: z.number().int().min(0).max(10000),
      birthday: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Choose the day and month of the birthday').nullable(),
    }),
    async ({ db, input: { id: cid, ...data }, user }) => {
      const old = cid ? await db.customer.findUnique({ where: { id: cid } }) : null
      // A standing discount applies without any further approval, so only managers set it.
      if (!can(user, 'customers.edit') && data.discountBps !== (old?.discountBps ?? 0)) throw new AppError(403, 'FORBIDDEN', 'Only a manager can set a standing discount.')
      const taken = await db.customer.findUnique({ where: { mobile: data.mobile } })
      // Someone who was removed comes back with their history.
      if (taken && !taken.active && !cid) return db.customer.update({ where: { id: taken.id }, data: { ...data, active: true } })
      if (taken && taken.id !== cid) throw new AppError(409, 'TAKEN', `${data.mobile} already belongs to ${taken.name}.`)
      return inTx(db, async (tx) => {
        const c = cid ? await tx.customer.update({ where: { id: cid }, data }) : await tx.customer.create({ data })
        if (data.discountBps !== (old?.discountBps ?? 0)) await audit(tx, user, 'customer.discount', `${c.name}: standing discount set to ${data.discountBps / 100}%`)
        return c
      })
    },
  ),
  /** Someone with bills is only hidden, so old bills keep their customer. Someone without any is deleted. */
  'customers.remove': command('customers.edit', byId, async ({ db, input, user }) =>
    inTx(db, async (tx) => {
      const c = await tx.customer.findUnique({ where: { id: input.id }, include: { _count: { select: { orders: true, entries: true, shares: true, payments: true, journal: true } } } })
      if (!c) throw new AppError(404, 'NOT_FOUND', 'Customer not found.')
      if (await owed(tx, 'receivable', { customerId: c.id })) throw new AppError(409, 'OWES', `${c.name} still has an open balance.`)
      const deleted = Object.values(c._count).every((n) => n === 0)
      if (deleted) await tx.customer.delete({ where: { id: c.id } })
      else await tx.customer.update({ where: { id: c.id }, data: { active: false } })
      await audit(tx, user, 'customer.remove', `${c.name} ${deleted ? 'deleted' : 'removed from the list'}`)
      return { deleted }
    }),
  ),
  'customers.restore': command('customers.edit', byId, async ({ db, input }) => void (await db.customer.update({ where: { id: input.id }, data: { active: true } }))),
}
