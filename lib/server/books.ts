import { AppError } from '../errors'
import { rupees } from '../pricing'
import type { Settings } from '../settings'
import { businessDate } from '../time'
import { audit, getSettings, inTx, Prisma, type Actor, type DB, type Tx } from './db'

/*
 * Double-entry books. Everything that moves money or stock posts here, in the same
 * transaction as the thing itself, so the two cannot disagree. `source` names what
 * an entry was made for and is unique, so nothing is posted twice. Entries are never
 * changed: the database refuses it. A mistake is undone by a second, opposite entry.
 */

export type Party = { customerId?: number | null; supplierId?: number | null; employeeId?: number | null }
/** Positive amounts are debits, negative ones credits. */
export type Side = { account: number | string; amount: number } & Party
type Entry = { date: string; kind: string; source?: string; memo: string; user: string; sides: Side[]; reversesId?: number; at?: number }

/** Payment method for customers who pay later. It is owed, not received. */
export const ON_ACCOUNT = 'credit'

export async function post(tx: Tx, e: Entry): Promise<number | null> {
  const sides = e.sides.filter((s) => s.amount !== 0)
  if (!sides.length) return null
  const sum = sides.reduce((a, s) => a + s.amount, 0)
  if (sum !== 0) throw new Error(`${e.source ?? e.memo} does not balance by ${sum} paise`)
  if (e.source && (await tx.journalEntry.findUnique({ where: { source: e.source } }))) return null
  const lines = []
  for (const s of sides) {
    const accountId = typeof s.account === 'number' ? s.account : await openAccount(tx, s.account)
    lines.push({
      accountId, debit: Math.max(0, s.amount), credit: Math.max(0, -s.amount),
      customerId: s.customerId ?? null, supplierId: s.supplierId ?? null, employeeId: s.employeeId ?? null,
    })
  }
  const entry = await tx.journalEntry.create({
    data: { businessDate: e.date, kind: e.kind, source: e.source, memo: e.memo.slice(0, 200), userName: e.user, reversesId: e.reversesId, at: new Date(e.at ?? Date.now()) },
  })
  await tx.journalLine.createMany({ data: lines.map((l) => ({ ...l, entryId: entry.id })) })
  return entry.id
}

/** The opposite of an entry. Things from before the accounts started have none, and need none. */
export async function reverse(tx: Tx, which: { source: string } | { id: number }, x: { date: string; memo: string; user: string }): Promise<boolean> {
  const old = await tx.journalEntry.findUnique({ where: which, include: { lines: { orderBy: { id: 'asc' } }, reversedBy: true } })
  if (!old || old.reversedBy) return false
  await post(tx, {
    ...x, kind: 'reversal', source: old.source ? `${old.source}:undone` : undefined, reversesId: old.id,
    sides: old.lines.map((l) => ({ account: l.accountId, amount: l.credit - l.debit, customerId: l.customerId, supplierId: l.supplierId, employeeId: l.employeeId })),
  })
  return true
}

/** Accounts for payment methods and expense categories are opened the first time they are used. */
async function openAccount(tx: Tx, key: string): Promise<number> {
  const found = await tx.account.findUnique({ where: { key } })
  if (found) return found.id
  const [, type, name] = /^(pay|expense):(.+)$/.exec(key) ?? []
  if (!type) throw new Error(`There is no account for ${key}`)
  const label = type === 'expense' ? name[0].toUpperCase() + name.slice(1) : `${(await getSettings(tx)).payments.find((m) => m.id === name)?.label ?? name} received, not yet matched with the bank`
  const from = type === 'expense' ? 5300 : 1024
  // Two tills may open the same new account at once: one waits here and then finds it.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(740192)`
  await tx.$executeRaw`
    INSERT INTO "Account" (code, name, kind, key)
    SELECT (SELECT min(c)::text FROM generate_series(${from}::int, ${from}::int + 2000) c WHERE c::text NOT IN (SELECT code FROM "Account")), ${label}, ${type === 'expense' ? 'expense' : 'asset'}, ${key}
    ON CONFLICT (key) DO NOTHING`
  return (await tx.account.findUniqueOrThrow({ where: { key } })).id
}

export const expenseKey = (category: string) => `expense:${category.trim().toLowerCase()}`
/** Where money from a customer lands. UPI and card money reaches the bank later, see settle(). */
export const receivedInto = (method: string) => (method === 'cash' ? 'cash' : method === ON_ACCOUNT ? 'receivable' : `pay:${method}`)
/** Where money the restaurant pays comes from. */
export const paidFrom = (method: string) => (method === 'cash' ? 'cash' : 'bank')

/** Entries may not land in a month the accountant has closed. Tills always post to today, so this never stops a bill. */
export function checkOpen(s: Settings, date: string) {
  if (s.accounts.lockedUntil && date <= s.accounts.lockedUntil) throw new AppError(409, 'LOCKED', `The accounts are closed up to ${s.accounts.lockedUntil}. Choose a later date.`)
}

type Bill = { id: number; invoiceNo: string | null; customerId: number | null; discount: number; taxable: number; cgst: number; sgst: number; roundOff: number; total: number }
export const postSale = (tx: Tx, o: Bill, payments: { method: string; amount: number }[], date: string, user: string, at: number) => {
  // With prices that include GST the discount does too; the books show both without.
  const withTax = o.taxable + o.cgst + o.sgst
  const discount = withTax ? Math.round((o.discount * o.taxable) / withTax) : o.discount
  return post(tx, {
    date, kind: 'sale', source: `sale:${o.id}`, memo: `Bill ${o.invoiceNo}`, user, at,
    sides: [
      ...payments.map((p) => ({ account: receivedInto(p.method), amount: p.amount, ...(p.method === ON_ACCOUNT && { customerId: o.customerId }) })),
      { account: 'discounts', amount: discount }, { account: 'sales', amount: -(o.taxable + discount) },
      { account: 'cgst', amount: -o.cgst }, { account: 'sgst', amount: -o.sgst }, { account: 'round_off', amount: -o.roundOff },
    ],
  })
}

/**
 * Move the cost of what was given away out of the cost of what was sold. Packaging is not kept in
 * stock: it became an expense when it was bought, so its part only moves from there. No sale, no
 * GST and no money is posted for any of it.
 */
export const postGiven = (tx: Tx, o: { id: number; invoiceNo: string | null }, cost: { ingredients: number; packaging: number }, why: string, date: string, user: string, at: number) =>
  post(tx, {
    date, kind: 'given', source: `given:${o.id}`, memo: `Complimentary on ${o.invoiceNo}: ${why}`, user, at,
    sides: [{ account: 'given', amount: cost.ingredients + cost.packaging }, { account: 'cogs', amount: -cost.ingredients }, { account: 'given_pack', amount: -cost.packaging }],
  })

type Back = { id: number; number: string; method: string; amount: number; offDue: number; taxable: number; cgst: number; sgst: number; businessDate: string; userName: string }
export const postRefund = (tx: Tx, r: Back, customerId: number | null, at: number) =>
  post(tx, {
    date: r.businessDate, kind: 'refund', source: `refund:${r.id}`, memo: `Credit note ${r.number}`, user: r.userName, at,
    sides: [
      { account: 'returns', amount: r.taxable }, { account: 'cgst', amount: r.cgst }, { account: 'sgst', amount: r.sgst },
      { account: 'receivable', amount: -r.offDue, customerId },
      { account: receivedInto(r.method), amount: r.offDue - r.amount, ...(r.method === ON_ACCOUNT && { customerId }) },
    ],
  })

const STOCK: Record<string, [account: string, memo: string]> = {
  sale: ['cogs', 'Ingredients used'], sale_return: ['cogs', 'Ingredients put back'], wastage: ['waste', 'Waste'], adjustment: ['stock_fix', 'Stock corrected'], opening: ['opening', 'First stock count'],
}
/** Stock that was used, wasted or counted differently. Purchases post themselves; moving stock between places changes nothing. */
export async function postStock(tx: Tx, moves: { id: number; kind: string; value: number }[], date: string, user: string, about: string) {
  for (const [kind, ms] of Map.groupBy(moves.filter((m) => STOCK[m.kind]), (m) => m.kind)) {
    const value = ms.reduce((a, m) => a + m.value, 0)
    const [account, memo] = STOCK[kind]
    await post(tx, { date, kind: 'stock', source: `stock:${ms[0].id}`, memo: about ? `${memo}: ${about}` : memo, user, sides: [{ account: 'stock', amount: value }, { account, amount: -value }] })
  }
}

export const postCashMove = (tx: Tx, m: { id: number; amount: number; party: string; reason: string; userName: string }, date: string) =>
  post(tx, {
    date, kind: 'cash', source: `cash:${m.id}`, memo: m.reason, user: m.userName,
    sides: [{ account: 'cash', amount: m.amount }, { account: m.party === 'bank' ? 'bank' : m.party === 'owner' ? (m.amount > 0 ? 'capital' : 'drawings') : 'suspense', amount: -m.amount }],
  })

export type Balance = { id: number; code: string; name: string; kind: string; key: string | null; active: boolean; debit: number; credit: number; balance: number }
/** Every account with what went in and out between two dates. balance is debit less credit. */
export async function balances(db: Tx, to: string, from = '', closingOnly = false): Promise<Balance[]> {
  const rows = await db.$queryRaw<Balance[]>`
    SELECT a.id, a.code, a.name, a.kind, a.key, a.active, COALESCE(sum(l.debit), 0)::float8 AS debit, COALESCE(sum(l.credit), 0)::float8 AS credit, COALESCE(sum(l.debit - l.credit), 0)::float8 AS balance
    FROM "Account" a LEFT JOIN ("JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" AND e."businessDate" BETWEEN ${from} AND ${to}) ON l."accountId" = a.id
    GROUP BY a.id ORDER BY a.code`
  return closingOnly ? rows.filter((r) => r.balance) : rows
}

/** What one person or firm still owes (or is owed), from the ledger. */
export async function owed(db: Tx, key: 'receivable' | 'payable' | 'advances' | 'salaries_due', who: Party): Promise<number> {
  const a = await db.account.findUniqueOrThrow({ where: { key } })
  const s = await db.journalLine.aggregate({ where: { accountId: a.id, ...who }, _sum: { debit: true, credit: true } })
  const net = (s._sum.debit ?? 0) - (s._sum.credit ?? 0)
  return key === 'receivable' || key === 'advances' ? net : -net || 0
}

/** Written by hand: opening balances, corrections, loans, tax payments. */
export type ManualInput = { date: string; memo: string; opening: boolean; lines: { accountId: number; debit: number; credit: number; customerId: number | null; supplierId: number | null }[] }
export const manualEntry = (db: DB, x: ManualInput, who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    const s = await getSettings(tx)
    checkOpen(s, x.date)
    if (x.date > businessDate(now, s.numbering.dayStartHour)) throw new AppError(400, 'FUTURE', 'The date is in the future.')
    const sides: Side[] = x.lines.map((l) => ({ account: l.accountId, amount: l.debit - l.credit, customerId: l.customerId, supplierId: l.supplierId }))
    if (x.lines.some((l) => (l.debit > 0) === (l.credit > 0))) throw new AppError(400, 'SIDES', 'Every line needs an amount on one side.')
    const debit = x.lines.reduce((a, l) => a + l.debit, 0)
    const credit = x.lines.reduce((a, l) => a + l.credit, 0)
    if (x.opening) sides.push({ account: 'opening', amount: credit - debit })
    else if (debit !== credit) throw new AppError(400, 'UNBALANCED', `Debits are ${rupees(debit)} and credits ${rupees(credit)}. They must be equal.`)
    const used = await tx.account.findMany({ where: { id: { in: x.lines.map((l) => l.accountId) } } })
    for (const l of x.lines) {
      const a = used.find((y) => y.id === l.accountId)
      if (!a?.active) throw new AppError(404, 'NOT_FOUND', 'Account not found.')
      // Otherwise the total owed and the list of who owes it would drift apart.
      if (a.key === 'receivable' && !l.customerId) throw new AppError(400, 'WHO', `Choose the customer for "${a.name}".`)
      if (a.key === 'payable' && !l.supplierId) throw new AppError(400, 'WHO', `Choose the supplier for "${a.name}".`)
      if (a.key === 'advances' || a.key === 'salaries_due') throw new AppError(400, 'STAFF', 'Advances and salaries are recorded under Attendance and pay.')
      if (a.key === 'stock') throw new AppError(400, 'STOCK', 'Change the stock value under Inventory, by a purchase or a count.')
    }
    const id = await post(tx, { date: x.date, kind: x.opening ? 'opening' : 'manual', memo: x.memo, user: who.name, sides })
    if (!id) throw new AppError(400, 'EMPTY', 'Enter an amount.')
    await audit(tx, who, 'books.entry', `Entry ${id}: ${x.memo}, ${rupees(Math.max(debit, credit))}`)
    return id
  })

/** Only entries made by hand. Bills, purchases and the rest are undone where they were made, so both sides stay together. */
export const undoEntry = (db: DB, id: number, reason: string, who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    const s = await getSettings(tx)
    const e = await tx.journalEntry.findUnique({ where: { id } })
    if (!e) throw new AppError(404, 'NOT_FOUND', 'Entry not found.')
    if (e.kind !== 'manual' && e.kind !== 'opening') throw new AppError(409, 'NOT_MANUAL', 'This entry was made automatically. Cancel or refund the bill, purchase or payment itself.')
    const date = businessDate(now, s.numbering.dayStartHour)
    if (!(await reverse(tx, { id }, { date, memo: `Entry ${id} undone: ${reason}`, user: who.name }))) throw new AppError(409, 'DONE', 'This entry was already undone.')
    await audit(tx, who, 'books.undo', `Entry ${id} undone: ${reason}`)
  })

export type EntryRow = { id: number; date: string; kind: string; memo: string; user: string; undone: boolean; canUndo: boolean; amount: number; lines: { account: string; code: string; party: string; debit: number; credit: number }[] }
export async function journal(db: Tx, f: { from: string; to: string; before?: number; q?: string }): Promise<{ rows: EntryRow[]; more: boolean }> {
  const found = await db.journalEntry.findMany({
    where: { businessDate: { gte: f.from, lte: f.to }, id: f.before ? { lt: f.before } : undefined, ...(f.q && { memo: { contains: f.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const } }) },
    include: { reversedBy: { select: { id: true } }, lines: { orderBy: { id: 'asc' }, include: { account: true, customer: true, supplier: true, employee: true } } }, orderBy: { id: 'desc' }, take: 51,
  })
  return {
    more: found.length > 50,
    rows: found.slice(0, 50).map((e) => ({
      id: e.id, date: e.businessDate, kind: e.kind, memo: e.memo, user: e.userName, undone: !!e.reversedBy, canUndo: !e.reversedBy && (e.kind === 'manual' || (e.kind === 'opening' && !e.source)),
      amount: e.lines.reduce((a, l) => a + l.debit, 0),
      lines: e.lines.map((l) => ({ account: l.account.name, code: l.account.code, party: l.customer?.name ?? l.supplier?.name ?? l.employee?.name ?? '', debit: l.debit, credit: l.credit })),
    })),
  }
}

/** One account, or one person's part of it, with a running balance. */
export async function ledger(db: Tx, f: { accountId: number; from: string; to: string } & Party) {
  const account = await db.account.findUnique({ where: { id: f.accountId } })
  if (!account) throw new AppError(404, 'NOT_FOUND', 'Account not found.')
  const who = Prisma.sql`l."accountId" = ${f.accountId} ${f.customerId ? Prisma.sql`AND l."customerId" = ${f.customerId}` : Prisma.empty} ${f.supplierId ? Prisma.sql`AND l."supplierId" = ${f.supplierId}` : Prisma.empty} ${f.employeeId ? Prisma.sql`AND l."employeeId" = ${f.employeeId}` : Prisma.empty}`
  const [{ opening }] = await db.$queryRaw<{ opening: number }[]>`SELECT COALESCE(sum(l.debit - l.credit), 0)::float8 AS opening FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" WHERE ${who} AND e."businessDate" < ${f.from}`
  const rows = await db.$queryRaw<{ id: number; date: string; memo: string; party: string; debit: number; credit: number; balance: number }[]>`
    SELECT e.id, e."businessDate" AS date, e.memo, COALESCE(c.name, s.name, p.name, '') AS party, l.debit, l.credit,
      (${opening}::float8 + sum(l.debit - l.credit) OVER (ORDER BY e."businessDate", e.id, l.id))::float8 AS balance
    FROM "JournalLine" l JOIN "JournalEntry" e ON e.id = l."entryId" LEFT JOIN "Customer" c ON c.id = l."customerId" LEFT JOIN "Supplier" s ON s.id = l."supplierId" LEFT JOIN "Employee" p ON p.id = l."employeeId"
    WHERE ${who} AND e."businessDate" BETWEEN ${f.from} AND ${f.to} ORDER BY e."businessDate", e.id, l.id`
  return { account: { id: account.id, code: account.code, name: account.name, kind: account.kind, key: account.key }, opening, rows, closing: rows.at(-1)?.balance ?? opening }
}

/** Everyone with an open balance: customers who owe, suppliers and staff to be paid. */
export async function openBalances(db: Tx) {
  return db.$queryRaw<{ key: 'receivable' | 'payable' | 'salaries_due' | 'advances'; id: number; name: string; mobile: string; amount: number; since: string }[]>`
    SELECT a.key, COALESCE(c.id, s.id, p.id) AS id, COALESCE(c.name, s.name, p.name) AS name, COALESCE(c.mobile, s.mobile, p.mobile) AS mobile,
      (CASE WHEN a.kind = 'asset' THEN 1 ELSE -1 END * sum(l.debit - l.credit))::float8 AS amount, max(e."businessDate") AS since
    FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" JOIN "JournalEntry" e ON e.id = l."entryId"
      LEFT JOIN "Customer" c ON c.id = l."customerId" LEFT JOIN "Supplier" s ON s.id = l."supplierId" LEFT JOIN "Employee" p ON p.id = l."employeeId"
    WHERE a.key IN ('receivable', 'payable', 'salaries_due', 'advances') AND COALESCE(c.id, s.id, p.id) IS NOT NULL
    GROUP BY a.key, a.kind, c.id, s.id, p.id HAVING sum(l.debit - l.credit) <> 0 ORDER BY 5 DESC`
}
