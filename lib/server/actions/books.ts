import { z } from 'zod'
import { AppError } from '../../errors'
import { can, type Perm } from '../../perms'
import { addDays, businessDate } from '../../time'
import { balanceSheet, profitAndLoss } from '../book-reports'
import { balances, journal, ledger, manualEntry, openBalances, undoEntry } from '../books'
import { audit, getSettings, isUniqueError, type Tx } from '../db'
import { addPayment, paymentsList, voidPayment, type PartyKind } from '../money'
import { command, query } from './define'
import { date } from './office'

const id = z.number().int().positive()
const text = (n: number) => z.string().trim().max(n)
const money = z.number().int().min(0).max(1_00_00_000_00)
const range = z.object({ from: date, to: date })
const KINDS = ['supplier', 'customer', 'salary', 'advance', 'settlement'] as const
/** Who may record which kind of payment. */
const PAY_PERM: Record<PartyKind, Perm> = { supplier: 'accounts', customer: 'customers.due', salary: 'payroll', advance: 'payroll', settlement: 'accounts' }
const mayPay = (user: { perms: Perm[] }, kind: PartyKind) => {
  if (!can(user, PAY_PERM[kind])) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.')
}
const todayOf = async (db: Tx, now: number) => businessDate(now, (await getSettings(db)).numbering.dayStartHour)

/** What a period came to and where the money is now. */
async function overview(db: Tx, r: { from: string; to: string }) {
  const [period, now, pnl, sheet] = [await balances(db, r.to, r.from), await balances(db, r.to), await profitAndLoss(db, r), await balanceSheet(db, r.to)]
  const of = (rows: typeof now, ...keys: string[]) => rows.filter((b) => b.key && keys.includes(b.key)).reduce((a, b) => a + b.balance, 0)
  const gst = -of(period, 'cgst', 'sgst')
  const [{ upi }] = await db.$queryRaw<{ upi: number }[]>`
    SELECT COALESCE(sum(l.debit - l.credit), 0)::float8 AS upi FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" JOIN "JournalEntry" e ON e.id = l."entryId"
    LEFT JOIN "PartyPayment" p ON e.source = 'pay:' || p.id OR e.source = 'pay:' || p.id || ':undone'
    WHERE a.key = 'pay:upi' AND e."businessDate" BETWEEN ${r.from} AND ${r.to} AND p.kind IS DISTINCT FROM 'settlement'`
  const days = await db.$queryRaw<{ day: string; sales: number; costs: number }[]>`
    SELECT e."businessDate" AS day, COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.kind = 'income'), 0)::float8 AS sales, COALESCE(sum(l.debit - l.credit) FILTER (WHERE a.kind = 'expense'), 0)::float8 AS costs
    FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" JOIN "JournalEntry" e ON e.id = l."entryId" WHERE e."businessDate" BETWEEN ${r.from} AND ${r.to} GROUP BY 1`
  const chart = []
  for (let d = r.from; d <= r.to && chart.length < 62; d = addDays(d, 1)) chart.push(days.find((x) => x.day === d) ?? { day: d, sales: 0, costs: 0 })
  return {
    ...pnl, chart, upi, gst, net: -of(period, 'sales', 'returns', 'discounts'), balanced: sheet.assets === sheet.claims,
    /** With GST, before anything came back. */
    sales: (await db.order.aggregate({ where: { status: 'confirmed', invoiceDate: { gte: r.from, lte: r.to } }, _sum: { total: true } }))._sum.total ?? 0,
    cash: of(now, 'cash'), bank: of(now, 'bank'), stock: of(now, 'stock'), receivable: of(now, 'receivable'), payable: -of(now, 'payable'), salariesDue: -of(now, 'salaries_due'), gstDue: -of(now, 'cgst', 'sgst', 'gst_in'),
    clearing: now.filter((b) => b.key?.startsWith('pay:') && b.balance).map((b) => ({ method: b.key!.slice(4), name: b.name, balance: b.balance })), suspense: of(now, 'suspense'),
  }
}

export const books = {
  'accounts.overview': query('accounts', range, async ({ db, input }) => overview(db, input)),
  'accounts.list': query('accounts', z.object({}), async ({ db, now }) => balances(db, await todayOf(db, now))),
  'accounts.save': command('accounts', z.object({ id: id.nullable(), code: text(8).regex(/^\d{3,8}$/, 'The code is 3 to 8 digits'), name: text(60).min(2, 'Enter a name'), kind: z.enum(['asset', 'liability', 'equity', 'income', 'expense']), active: z.boolean() }), async ({ db, input: { id: aid, ...x }, user }) => {
    try {
      if (aid) {
        const old = await db.account.findUniqueOrThrow({ where: { id: aid }, include: { _count: { select: { lines: true } } } })
        if (old.kind !== x.kind && (old.key || old._count.lines)) throw new AppError(409, 'USED', 'The type cannot change once the account is used.')
        if (old.key && !x.active) throw new AppError(409, 'USED', 'The program posts to this account, so it stays.')
        if (!x.active && (await balances(db, '9999-12-31')).find((b) => b.id === aid)?.balance) throw new AppError(409, 'USED', 'Move the balance to another account first.')
        await db.account.update({ where: { id: aid }, data: x })
      } else await db.account.create({ data: x })
    } catch (e) {
      if (isUniqueError(e)) throw new AppError(409, 'TAKEN', `The code ${x.code} is already used.`)
      throw e
    }
    await audit(db, user, 'books.account', `Account ${x.code} ${x.name} ${aid ? 'changed' : 'added'}`)
  }),
  'accounts.journal': query('accounts', range.extend({ before: id.optional(), q: text(60).optional() }), async ({ db, input }) => journal(db, input)),
  'accounts.ledger': query('accounts', range.extend({ accountId: id, customerId: id.nullish(), supplierId: id.nullish(), employeeId: id.nullish() }), async ({ db, input }) => ledger(db, input)),
  'accounts.entry': command(
    'accounts',
    z.object({ date, memo: text(200).min(3, 'Say what this is for'), opening: z.boolean(), lines: z.array(z.object({ accountId: id, debit: money, credit: money, customerId: id.nullable(), supplierId: id.nullable() })).min(1, 'Add a line').max(100) }),
    async ({ db, input, user, now }) => ({ id: await manualEntry(db, input, user, now) }),
  ),
  'accounts.undo': command('accounts', z.object({ id, reason: text(140).min(3, 'Give a reason') }), async ({ db, input, user, now }) => undoEntry(db, input.id, input.reason, user, now)),
  'accounts.open': query('accounts', z.object({}), async ({ db }) => ({ people: await openBalances(db), unpaid: await unpaidBills(db) })),
  'accounts.names': query('accounts', z.object({}), async ({ db }) => ({
    customers: await db.customer.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }), suppliers: await db.supplier.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  })),
  'accounts.settlements': query('accounts', z.object({}), async ({ db, now }) => ({
    waiting: (await balances(db, await todayOf(db, now))).filter((b) => b.key?.startsWith('pay:')).map((b) => ({ id: b.id, method: b.key!.slice(4), name: b.name, balance: b.balance })),
    past: await paymentsList(db, { kind: 'settlement' }),
  })),

  'payments.list': query('any', z.object({ kind: z.enum(KINDS), customerId: id.optional(), supplierId: id.optional(), employeeId: id.optional() }), async ({ db, input, user }) => (mayPay(user, input.kind), paymentsList(db, input))),
  'payments.add': command(
    'any',
    z.object({
      clientRef: z.string().regex(/^[0-9a-f]{32}$/), kind: z.enum(KINDS), date: date.nullable(), amount: money.min(1, 'Enter an amount'), charges: money.default(0), method: z.string().regex(/^[a-z0-9_]{1,20}$/), fromDrawer: z.boolean().default(false),
      customerId: id.nullish(), supplierId: id.nullish(), employeeId: id.nullish(), payslipId: id.nullish(), note: text(140).default(''),
    }),
    async ({ db, input, user, now }) => (mayPay(user, input.kind), void (await addPayment(db, input, user, now))),
  ),
  'payments.void': command('any', z.object({ id }), async ({ db, input, user, now }) => {
    const p = await db.partyPayment.findUnique({ where: { id: input.id } })
    if (!p) throw new AppError(404, 'NOT_FOUND', 'Payment not found.')
    // Taking money for a debt is the cashier's work; making it disappear again is not.
    if (!can(user, p.kind === 'customer' ? 'expenses.void' : PAY_PERM[p.kind as PartyKind])) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to do this.')
    await voidPayment(db, input.id, user, now)
  }),
}

/** Bills that were left to be paid later, newest first, for the people who still owe. */
const unpaidBills = async (db: Tx) =>
  (await db.order.findMany({ where: { status: 'confirmed', payments: { some: { method: 'credit' } } }, include: { payments: { where: { method: 'credit' } } }, orderBy: { id: 'desc' }, take: 200 })).map((o) => ({ id: o.id, invoiceNo: o.invoiceNo!, date: o.invoiceDate!, customerId: o.customerId, amount: o.payments.reduce((a, p) => a + p.amount, 0) }))
