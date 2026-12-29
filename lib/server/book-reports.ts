import { hours, STATUS_LABEL } from '../attendance'
import { dayLabel } from '../time'
import { balances, type Balance } from './books'
import { Prisma, type Tx } from './db'
import type { Column, Report, ReportDef, Row } from './reports'

// Financial statements, all read from the journal. Income and liabilities are credits, so they turn sign here.

const m = (key: string, label: string): Column => ({ key, label, type: 'money' })
const t = (key: string, label: string): Column => ({ key, label })
const n = (key: string, label: string): Column => ({ key, label, type: 'number' })
type Range = { from: string; to: string }
const total = (rows: Row[], columns: Column[], first = 'Total'): Row => ({ ...Object.fromEntries(columns.filter((c) => c.type).map((c) => [c.key, rows.reduce((a, r) => a + Number(r[c.key] ?? 0), 0)])), [columns[0].key]: first })
const table = (columns: Column[], rows: Row[], note?: string): Report => ({ columns, rows, totals: rows.length ? total(rows, columns) : undefined, note })

/** The lines of a profit and loss statement for one or more periods. */
function profitRows(periods: Balance[][]): { rows: Row[]; profit: number[] } {
  const value = (b: Balance | undefined) => (b ? -b.balance || 0 : 0)
  const names = new Map(periods.flat().filter((b) => (b.kind === 'income' || b.kind === 'expense') && b.balance).map((b) => [b.id, b]))
  const line = (b: Balance): Row => ({ line: b.name, ...Object.fromEntries(periods.map((p, i) => [`p${i}`, value(p.find((x) => x.id === b.id))])) })
  const sum = (label: string, of: (b: Balance) => boolean): Row => ({ line: label, strong: 1, ...Object.fromEntries(periods.map((p, i) => [`p${i}`, p.filter(of).reduce((a, b) => a + value(b), 0)])) })
  const direct = (b: Balance) => b.key === 'cogs' || b.key === 'waste' || b.key === 'stock_fix'
  const pick = (of: (b: Balance) => boolean) => [...names.values()].filter(of).sort((a, b) => a.code.localeCompare(b.code)).map(line)
  const inPnl = (b: Balance) => b.kind === 'income' || b.kind === 'expense'
  const rows = [
    ...pick((b) => b.kind === 'income'), sum('Income', (b) => b.kind === 'income'),
    ...pick(direct), sum('Gross profit', (b) => b.kind === 'income' || direct(b)),
    ...pick((b) => b.kind === 'expense' && !direct(b)), sum('Expenses', (b) => b.kind === 'expense' && !direct(b)),
  ]
  return { rows, profit: periods.map((p) => p.filter(inPnl).reduce((a, b) => a + value(b), 0)) }
}
export async function profitAndLoss(db: Tx, r: Range) {
  const { rows, profit } = profitRows([await balances(db, r.to, r.from)])
  return { rows, profit: profit[0], gross: Number(rows.find((x) => x.line === 'Gross profit')!.p0), income: Number(rows.find((x) => x.line === 'Income')!.p0), expenses: -Number(rows.find((x) => x.line === 'Expenses')!.p0) }
}
const months = (r: Range) => {
  const out: string[] = []
  for (let x = r.from.slice(0, 7); x <= r.to.slice(0, 7) && out.length < 12; ) {
    out.push(x)
    const [y, mo] = x.split('-').map(Number)
    x = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`
  }
  return out
}

export async function balanceSheet(db: Tx, to: string): Promise<{ rows: Row[]; assets: number; claims: number }> {
  const all = await balances(db, to, '', true)
  const rows: Row[] = []
  const part = (title: string, kind: string, sign: number, extra: Row[] = []) => {
    const lines = [...all.filter((b) => b.kind === kind).map((b) => ({ line: b.name, amount: sign * b.balance || 0 })), ...extra]
    const sum = lines.reduce((a, l) => a + Number(l.amount), 0)
    rows.push(...lines, { line: title, amount: sum, strong: 1 })
    return sum
  }
  const kept = -all.filter((b) => b.kind === 'income' || b.kind === 'expense').reduce((a, b) => a + b.balance, 0)
  const assets = part('What the restaurant has (assets)', 'asset', 1)
  const owed = part('What it owes (liabilities)', 'liability', -1)
  const equity = part("The owner's part (equity)", 'equity', -1, kept ? [{ line: 'Profit so far', amount: kept }] : [])
  rows.push({ line: 'Liabilities and equity', amount: owed + equity, strong: 1 })
  return { rows, assets, claims: owed + equity }
}

const MONEY = Prisma.sql`(a.key IN ('cash', 'bank') OR a.key LIKE 'pay:%')`

/** Where money came from and went. Each line is the other side of entries that touched cash, bank or money on its way there. */
export async function cashFlow(db: Tx, r: Range) {
  const [{ opening }] = await db.$queryRaw<{ opening: number }[]>`
    SELECT COALESCE(sum(l.debit - l.credit), 0)::float8 AS opening FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" JOIN "JournalEntry" e ON e.id = l."entryId" WHERE ${MONEY} AND e."businessDate" < ${r.from}`
  const lines = await db.$queryRaw<{ name: string; kind: string; key: string | null; amount: number }[]>`
    SELECT a.name, a.kind, a.key, sum(l.credit - l.debit)::float8 AS amount
    FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" JOIN "JournalEntry" e ON e.id = l."entryId"
    WHERE NOT ${MONEY} AND e."businessDate" BETWEEN ${r.from} AND ${r.to}
      AND EXISTS (SELECT 1 FROM "JournalLine" x JOIN "Account" a ON a.id = x."accountId" WHERE x."entryId" = e.id AND ${MONEY})
    GROUP BY a.id HAVING sum(l.credit - l.debit) <> 0 ORDER BY a.code`
  const change = lines.reduce((a, l) => a + l.amount, 0)
  const financing = (l: (typeof lines)[number]) => l.kind === 'equity'
  const investing = (l: (typeof lines)[number]) => l.kind === 'asset' && !l.key
  const part = (title: string, of: typeof lines) => (of.length ? [...of.map((l) => ({ line: l.name, amount: l.amount })), { line: title, amount: of.reduce((a, l) => a + l.amount, 0), strong: 1 }] : [])
  const rows: Row[] = [
    { line: 'Money at the start', amount: opening, strong: 1 },
    ...part('From running the restaurant', lines.filter((l) => !financing(l) && !investing(l))),
    ...part('Equipment and other assets', lines.filter(investing)),
    ...part('From and to the owner', lines.filter(financing)),
  ]
  return { rows, opening, change, closing: opening + change }
}

/** Who owed what at the end of a day. */
const outstanding = async (db: Tx, key: 'receivable' | 'payable', to: string): Promise<Report> => {
  const rows = await db.$queryRaw<Row[]>`
    SELECT COALESCE(c.name, s.name) AS name, COALESCE(c.mobile, s.mobile) AS mobile, (CASE WHEN ${key} = 'receivable' THEN sum(l.debit) ELSE sum(l.credit) END)::float8 AS billed,
      (CASE WHEN ${key} = 'receivable' THEN sum(l.credit) ELSE sum(l.debit) END)::float8 AS paid, (CASE WHEN ${key} = 'receivable' THEN 1 ELSE -1 END * sum(l.debit - l.credit))::float8 AS due, max(e."businessDate") AS last
    FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" JOIN "JournalEntry" e ON e.id = l."entryId" LEFT JOIN "Customer" c ON c.id = l."customerId" LEFT JOIN "Supplier" s ON s.id = l."supplierId"
    WHERE a.key = ${key} AND e."businessDate" <= ${to} AND COALESCE(c.id, s.id) IS NOT NULL GROUP BY c.id, s.id HAVING sum(l.debit - l.credit) <> 0 ORDER BY due DESC`
  return table([t('name', key === 'payable' ? 'Supplier' : 'Customer'), t('mobile', 'Mobile'), m('billed', 'Bills'), m('paid', 'Paid and returned'), m('due', 'Still owed'), t('last', 'Last entry')], rows, 'As it stood at the end of the last day chosen.')
}

const LINE = [t('line', ''), m('amount', 'Amount')]
export const BOOK_REPORTS: ReportDef[] = [
  {
    id: 'fin-daily', group: 'Accounts', perm: 'accounts', title: 'Daily financial summary', about: 'Sales, costs and profit per day, from the books',
    run: async (db, r) => {
      const rows = await db.$queryRaw<Row[]>`
        SELECT e."businessDate" AS day, sum(l.credit - l.debit) FILTER (WHERE a.kind = 'income')::float8 AS sales, sum(l.credit - l.debit) FILTER (WHERE a.key IN ('cgst', 'sgst'))::float8 AS gst,
          -COALESCE(sum(l.debit - l.credit) FILTER (WHERE a.key IN ('cogs', 'waste', 'stock_fix')), 0)::float8 AS food, -COALESCE(sum(l.debit - l.credit) FILTER (WHERE a.kind = 'expense' AND a.key IS DISTINCT FROM 'cogs' AND a.key IS DISTINCT FROM 'waste' AND a.key IS DISTINCT FROM 'stock_fix'), 0)::float8 AS expenses,
          COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.kind IN ('income', 'expense')), 0)::float8 AS profit, COALESCE(sum(l.debit - l.credit) FILTER (WHERE ${MONEY}), 0)::float8 AS money
        FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" JOIN "JournalEntry" e ON e.id = l."entryId" WHERE e."businessDate" BETWEEN ${r.from} AND ${r.to} GROUP BY 1 ORDER BY 1`
      for (const x of rows) (x.day = `${dayLabel(x.day as string)} ${(x.day as string).slice(0, 4)}`), (x.sales ??= 0), (x.gst ??= 0)
      return table([t('day', 'Day'), m('sales', 'Net sales, without GST'), m('gst', 'GST'), m('food', 'Ingredients and waste'), m('expenses', 'Expenses'), m('profit', 'Profit'), m('money', 'Change in cash and bank')], rows)
    },
  },
  {
    id: 'pnl', group: 'Accounts', perm: 'accounts', title: 'Profit and loss', about: 'Income less costs for the dates chosen',
    run: async (db, r) => {
      const p = await profitAndLoss(db, r)
      return { columns: [t('line', ''), m('p0', 'Amount')], rows: p.rows, totals: { line: p.profit < 0 ? 'Net loss' : 'Net profit', p0: p.profit } }
    },
  },
  {
    id: 'pnl-monthly', group: 'Accounts', perm: 'accounts', title: 'Profit and loss by month', about: 'One column per month, up to twelve',
    run: async (db, r) => {
      const ms = months(r)
      const { rows, profit } = profitRows(await Promise.all(ms.map((x) => balances(db, `${x}-31`, `${x}-01`))))
      return { columns: [t('line', ''), ...ms.map((x, i) => m(`p${i}`, x))], rows, totals: { line: 'Net profit', ...Object.fromEntries(profit.map((p, i) => [`p${i}`, p])) }, note: 'Whole months, also when only part of one is chosen.' }
    },
  },
  {
    id: 'balance-sheet', group: 'Accounts', perm: 'accounts', title: 'Balance sheet', about: 'What the restaurant has and owes at the end of the last day',
    run: async (db, r) => {
      const b = await balanceSheet(db, r.to)
      return { columns: LINE, rows: b.rows, note: `At the end of ${r.to}. ${b.assets === b.claims ? 'Both sides are equal, as they must be.' : 'The two sides differ. Please report this.'} Loans, equipment and money from before the accounts started show only after they are entered as opening balances.` }
    },
  },
  {
    id: 'cash-flow', group: 'Accounts', perm: 'accounts', title: 'Cash flow', about: 'Where money came from and where it went',
    run: async (db, r) => {
      const c = await cashFlow(db, r)
      return { columns: LINE, rows: c.rows, totals: { line: 'Money at the end', amount: c.closing }, note: 'Cash, bank, and UPI or card money on its way to the bank.' }
    },
  },
  {
    id: 'trial', group: 'Accounts', perm: 'accounts', title: 'Trial balance', about: 'Every account at the end of the last day; both columns add up to the same',
    run: async (db, r) => table([t('code', 'Code'), t('name', 'Account'), m('debit', 'Debit'), m('credit', 'Credit')], (await balances(db, r.to, '', true)).map((b) => ({ code: b.code, name: b.name, debit: Math.max(0, b.balance), credit: Math.max(0, -b.balance) }))),
  },
  {
    id: 'journal', group: 'Accounts', perm: 'accounts', title: 'Journal', about: 'Every entry with its debits and credits',
    run: async (db, r) => table([t('entry', 'Entry'), t('date', 'Date'), t('memo', 'What'), t('account', 'Account'), t('party', 'Name'), m('debit', 'Debit'), m('credit', 'Credit')], await db.$queryRaw<Row[]>`
        SELECT e.id::text AS entry, e."businessDate" AS date, e.memo, a.code || ' ' || a.name AS account, COALESCE(c.name, s.name, p.name, '') AS party, l.debit, l.credit
        FROM "JournalEntry" e JOIN "JournalLine" l ON l."entryId" = e.id JOIN "Account" a ON a.id = l."accountId" LEFT JOIN "Customer" c ON c.id = l."customerId" LEFT JOIN "Supplier" s ON s.id = l."supplierId" LEFT JOIN "Employee" p ON p.id = l."employeeId"
        WHERE e."businessDate" BETWEEN ${r.from} AND ${r.to} ORDER BY e.id, l.id`),
  },
  {
    id: 'gst-ledger', group: 'Accounts', perm: 'accounts', title: 'GST ledger', about: 'Collected on sales, paid on purchases, and what is left to pay',
    run: async (db, r) => {
      const rows = await db.$queryRaw<Row[]>`
        SELECT left(e."businessDate", 7) AS month, COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.key = 'cgst'), 0)::float8 AS cgst, COALESCE(sum(l.credit - l.debit) FILTER (WHERE a.key = 'sgst'), 0)::float8 AS sgst,
          COALESCE(sum(l.debit - l.credit) FILTER (WHERE a.key = 'gst_in'), 0)::float8 AS input, sum(l.credit - l.debit)::float8 AS due
        FROM "JournalLine" l JOIN "Account" a ON a.id = l."accountId" JOIN "JournalEntry" e ON e.id = l."entryId" WHERE a.key IN ('cgst', 'sgst', 'gst_in') AND e."businessDate" BETWEEN ${r.from} AND ${r.to} GROUP BY 1 ORDER BY 1`
      return table([t('month', 'Month'), m('cgst', 'CGST collected'), m('sgst', 'SGST collected'), m('input', 'GST paid on purchases'), m('due', 'Balance')], rows, 'Tax already paid to the government lowers the balance once it is entered in the journal. Ask your accountant whether GST on purchases may be claimed: under the 5% restaurant rate it usually may not.')
    },
  },
  { id: 'suppliers-due', group: 'Accounts', perm: 'accounts', title: 'Owed to suppliers', about: 'Supplier bills that are not fully paid', run: (db, r) => outstanding(db, 'payable', r.to) },
  { id: 'customers-due', group: 'Accounts', perm: 'accounts', title: 'Owed by customers', about: 'Bills to be paid later', run: (db, r) => outstanding(db, 'receivable', r.to) },
  {
    id: 'attendance', group: 'Staff', perm: 'attendance', title: 'Attendance', about: 'Days and hours per person',
    run: async (db, r) => {
      const rows = await db.$queryRaw<(Row & { worked: number; overtime: number })[]>`
        SELECT p.name, p.code, ${Prisma.join(['present', 'half', 'absent', 'leave_paid', 'leave_unpaid'].map((s) => Prisma.sql`count(*) FILTER (WHERE a.status = ${s})::int AS ${Prisma.raw(s)}`))},
          count(*) FILTER (WHERE a.late > 0)::int AS late, sum(a.worked)::int AS worked, sum(a.overtime)::int AS overtime
        FROM "Attendance" a JOIN "Employee" p ON p.id = a."employeeId" WHERE a.date BETWEEN ${r.from} AND ${r.to} GROUP BY p.id ORDER BY p.name`
      return { columns: [t('name', 'Name'), t('code', 'ID'), n('present', STATUS_LABEL.present), n('half', STATUS_LABEL.half), n('absent', STATUS_LABEL.absent), n('leave_paid', STATUS_LABEL.leave_paid), n('leave_unpaid', STATUS_LABEL.leave_unpaid), n('late', 'Late'), t('hours', 'Hours worked'), t('extra', 'Overtime')], rows: rows.map((x) => ({ ...x, hours: hours(x.worked), extra: hours(x.overtime) })), note: 'Days that were marked. Weekly offs and holidays are not counted.' }
    },
  },
  {
    id: 'salaries', group: 'Staff', perm: 'payroll', title: 'Salaries', about: 'Approved payslips by the date they were booked',
    run: async (db, r) => {
      const slips = await db.payslip.findMany({ where: { cancelledAt: null, businessDate: { gte: r.from, lte: r.to } }, include: { employee: true, payments: { where: { voidedAt: null } } }, orderBy: { id: 'asc' } })
      return table([t('number', 'Payslip'), t('month', 'Month'), t('name', 'Name'), m('gross', 'Earned'), m('advance', 'Advance taken off'), m('net', 'To be paid'), m('paid', 'Paid')], slips.map((p) => ({ number: p.number, month: p.month, name: p.employee.name, gross: p.gross, advance: p.advance, net: p.net, paid: p.payments.reduce((a, x) => a + x.amount, 0) })))
    },
  },
]
