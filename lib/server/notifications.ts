import { CATEGORIES, CATEGORY_IDS, type Category } from '../notifications'
import { can, type Perm } from '../perms'
import { rupees } from '../pricing'
import { addDays, businessDate, clock, dayLabel, formatWhen, shopTime } from '../time'
import { costSheet } from './costing'
import { reportFeedback } from './feedback'
import { getSettings, type DB, type Prisma } from './db'
import { reportJobs, sweep as sweepJobs } from './jobs'
import { notify, settle, type NewNotification } from './notify'
import { planFor } from './staffing'

/*
 * One place for everything that needs attention. Things that happen are reported where
 * they happen (a failed ticket, a rating, a cash difference). Things that merely are so
 * (stock is low, a bill is still open) are looked up here now and then: new ones are
 * added, and those that are over are settled. Keys keep each of them to one notification.
 */

/** Make the open notifications that start with this prefix match what is true now. */
async function match(db: DB, prefix: string, now: NewNotification[]) {
  const open = (await db.notification.findMany({ where: { key: { startsWith: prefix } }, select: { key: true, title: true, body: true } })) as { key: string; title: string; body: string }[]
  for (const n of now) {
    const old = open.find((o) => o.key === n.key)
    if (!old || old.title !== n.title || old.body !== (n.body ?? '')) await notify(db, n)
  }
  await settle(db, open.filter((o) => !now.some((n) => n.key === o.key)).map((o) => o.key))
}

const PRINTER_WAIT = 30_000
/** What print computers say about a printer that is no reason to worry. Without QZ Tray nothing prints at all, which has its own message. */
const FINE = ['Reachable', 'Connected', 'Installed', 'Saves to a file', 'Not checked', 'Unknown', 'QZ Tray not running']
async function printerProblems(db: DB, now: number): Promise<NewNotification[]> {
  const [printers, devices, waiting, beat] = [
    await db.printer.findMany({ where: { active: true } }),
    await db.printDevice.findMany({ where: { revokedAt: null, secretHash: { not: null } } }),
    await db.printJob.count({ where: { status: 'queued', createdAt: { lt: new Date(now - PRINTER_WAIT) } } }),
    await db.setting.findUnique({ where: { id: 'print_heartbeat' } }),
  ]
  const out: NewNotification[] = []
  const base = { category: 'printer', important: true, href: '/printers' } as const
  const up = !!beat && now - Number(beat.value) < 60_000
  if (!up && printers.length && waiting) out.push({ ...base, key: 'printer:offline', title: 'Nothing is printing', body: 'No computer with a printer is connected. Bills are saved, and can be printed from the browser until it is back.' })
  if (!printers.some((p) => p.use === 'kitchen') && (await db.kot.count({ where: { at: { gt: new Date(now - 86_400_000) } }, take: 1 }))) out.push({ ...base, key: 'printer:kitchen', title: 'No kitchen printer yet', body: 'KOTs cannot print until one is chosen under Printer settings.' })
  for (const p of printers) {
    const said = devices.filter((d) => (!p.deviceId || d.id === p.deviceId) && d.lastSeenAt && now - d.lastSeenAt.getTime() < 60_000).map((d) => (d.status as Record<string, string> | null)?.[p.id]).find(Boolean)
    if (said && !FINE.includes(said)) out.push({ ...base, key: `printer:${p.id}`, title: `${p.name} needs attention`, body: said })
  }
  return out
}

async function lowStock(db: DB): Promise<NewNotification[]> {
  const rows = await db.$queryRaw<{ id: number; name: string; unit: string; total: number; low: number }[]>`
    SELECT i.id, i.name, i.unit, COALESCE(sum(s.qty), 0)::float8 AS total, i."lowLevel"::float8 AS low FROM "Ingredient" i LEFT JOIN "Stock" s ON s."ingredientId" = i.id
    WHERE i.active AND i."lowLevel" > 0 GROUP BY i.id HAVING COALESCE(sum(s.qty), 0) <= i."lowLevel" ORDER BY i.name`
  // The amount is not in the text: it changes with every sale and would be out of date at once.
  return rows.map((r) => ({ category: 'stock', important: r.total <= 0, key: `stock:${r.id}`, href: '/inventory', title: r.total <= 0 ? `${r.name} is used up` : `${r.name} is running low`, body: `The low level is ${r.low} ${r.unit}.` }))
}

async function openBills(db: DB, today: string): Promise<NewNotification[]> {
  const a = await db.order.aggregate({ where: { status: 'confirmed', due: { gt: 0 }, invoiceDate: { lt: today } }, _count: true, _sum: { due: true } })
  return a._count ? [{ category: 'payment', key: `due:${today}`, href: '/payments', title: `${a._count} ${a._count === 1 ? 'bill' : 'bills'} from earlier days still to be paid`, body: `${rupees(a._sum.due ?? 0)} is open.` }] : []
}

async function staff(db: DB, today: string, now: number): Promise<NewNotification[]> {
  const people = await db.employee.findMany({ where: { active: true, joinedOn: { lte: today } }, include: { workShift: true, roster: { include: { workShift: true } }, attendance: { where: { date: { gte: addDays(today, -7), lte: today } } } } })
  if (!people.length) return []
  const holiday = await db.holiday.findUnique({ where: { date: today } })
  return people.flatMap((e): NewNotification[] => {
    const base = { category: 'staff', href: '/attendance' } as const
    const day = e.attendance.find((a) => a.date === today)
    const out: NewNotification[] = e.attendance.filter((a) => a.checkIn && !a.checkOut && a.checkIn.getTime() < now - 20 * 3_600_000)
      .map((a) => ({ ...base, important: true, key: `staff:out:${a.id}`, title: `${e.name} did not check out`, body: `On ${dayLabel(a.date)}, checked in at ${clock(a.checkIn!)}. Correct the day so the hours are right.` }))
    const { off, shift } = planFor(e, today)
    if (day?.late) out.push({ ...base, key: `staff:late:${today}:${e.id}`, title: `${e.name} came ${day.late} minutes late`, body: `Checked in at ${clock(day.checkIn!)}.` })
    else if (!day && !off && !holiday && shift && now > shopTime(today, shift.start) + (shift.graceMinutes + 15) * 60_000) out.push({ ...base, key: `staff:missing:${today}:${e.id}`, title: `${e.name} is not here yet`, body: `Expected at ${shift.start}.` })
    return out
  })
}

async function business(db: DB, today: string): Promise<NewNotification[]> {
  const due = await db.recurringExpense.findMany({ where: { active: true, nextDate: { lte: today } } })
  const losing = (await costSheet(db)).filter((c) => c.costed && c.contribution < 0)
  return [
    ...due.map((r): NewNotification => ({ category: 'business', key: `biz:exp:${r.id}:${r.nextDate}`, href: '/expenses', title: `${r.category} is due`, body: `${rupees(r.amount)}${r.vendor && ` to ${r.vendor}`}, since ${dayLabel(r.nextDate)}.` })),
    ...losing.map((c): NewNotification => ({ category: 'business', important: true, key: `biz:loss:${c.productId}:${c.sizeId ?? 0}`, href: '/profit', title: `${[c.name, c.size].filter(Boolean).join(', ')} is sold below cost`, body: `Each one costs ${rupees(-c.contribution)} more than it brings in, before rent and salaries.` })),
  ]
}

/** Ratings that came in through the cloud copy, which cannot report them itself. */
async function newFeedback(db: DB, now: number) {
  const rows = await db.$queryRaw<{ id: number }[]>`SELECT f.id FROM "Feedback" f WHERE f.at > ${new Date(now - 2 * 86_400_000)} AND NOT EXISTS (SELECT 1 FROM "Notification" n WHERE n.href = '/feedback?open=' || f.id)`
  for (const f of rows) await reportFeedback(db, f.id)
}

const KEEP_DAYS = 180
export async function sweepNotifications(db: DB, now = Date.now()) {
  const today = businessDate(now, (await getSettings(db)).numbering.dayStartHour)
  await sweepJobs(db)
  await reportJobs(db)
  await match(db, 'printer:', await printerProblems(db, now))
  await match(db, 'stock:', await lowStock(db))
  await match(db, 'due:', await openBills(db, today))
  await match(db, 'staff:', await staff(db, today, now))
  await match(db, 'biz:', await business(db, today))
  await newFeedback(db, now)
  await db.notification.deleteMany({ where: { createdAt: { lt: new Date(now - KEEP_DAYS * 86_400_000) }, key: null } })
}

/** Every screen asks often; looking everything up once a while is enough. */
const EVERY = 20_000
const swept = new WeakMap<DB, number>()
export async function sweepNow(db: DB) {
  if (Date.now() - (swept.get(db) ?? 0) < EVERY) return
  swept.set(db, Date.now())
  await sweepNotifications(db)
}

export type View = 'all' | 'unread' | 'important' | 'history'
type Reader = { id: number; perms: Perm[] }
const allowed = (u: Reader) => CATEGORY_IDS.filter((c) => can(u, CATEGORIES[c].perm))
const mutedBy = async (db: DB, u: Reader) => ((await db.notificationPref.findUnique({ where: { id: u.id } }))?.muted ?? []) as Category[]

/** What this person may see and wants to see. */
async function visible(db: DB, u: Reader): Promise<Prisma.NotificationWhereInput> {
  const muted = await mutedBy(db, u)
  const { createdAt } = await db.user.findUniqueOrThrow({ where: { id: u.id }, select: { createdAt: true } })
  return { category: { in: allowed(u).filter((c) => !muted.includes(c)) }, createdAt: { gte: createdAt } }
}
const mine = (u: Reader) => ({ userId: u.id })
/** Settled ones do not count: there is nothing left to do. */
const unread = (u: Reader): Prisma.NotificationWhereInput => ({ resolvedAt: null, states: { none: { ...mine(u), OR: [{ readAt: { not: null } }, { archivedAt: { not: null } }] } } })

export async function listNotifications(db: DB, u: Reader, view: View, before?: number) {
  const see = await visible(db, u)
  const here: Prisma.NotificationWhereInput = { states: { none: { ...mine(u), archivedAt: { not: null } } } }
  const where = { all: { ...here, OR: [{ resolvedAt: null }, { resolvedAt: { gt: new Date(Date.now() - 86_400_000) } }] }, unread: unread(u), important: { ...here, important: true, resolvedAt: null }, history: {} }[view]
  const [rows, count, urgent] = [
    await db.notification.findMany({ where: { ...see, ...where, id: before ? { lt: before } : undefined }, include: { states: { where: mine(u) } }, orderBy: { id: 'desc' }, take: 51 }),
    await db.notification.count({ where: { ...see, ...unread(u) } }),
    await db.notification.count({ where: { ...see, ...unread(u), important: true } }),
  ]
  const jobs = new Map((await db.printJob.findMany({ where: { id: { in: rows.flatMap((r) => (r.resolvedAt ? [] : (r.jobId ?? []))) } }, select: { id: true, status: true } })).map((j) => [j.id, j.status]))
  return {
    unread: count, urgent, more: rows.length > 50,
    rows: rows.slice(0, 50).map((n) => ({
      id: n.id, category: n.category as Category, important: n.important, title: n.title, body: n.body, href: n.href, when: formatWhen(n.createdAt), solved: !!n.resolvedAt,
      read: !!n.states[0]?.readAt, archived: !!n.states[0]?.archivedAt, job: n.jobId && jobs.has(n.jobId) ? { id: n.jobId, status: jobs.get(n.jobId)! } : null,
    })),
  }
}
export type NotificationRow = Awaited<ReturnType<typeof listNotifications>>['rows'][number]

export async function markNotifications(db: DB, u: Reader, what: 'read' | 'unread' | 'archive' | 'restore', ids: number[] | 'all', now = Date.now()) {
  const see = await visible(db, u)
  // Only what this person can see, whatever numbers are sent.
  const found = await db.notification.findMany({ where: { ...see, ...(ids === 'all' ? unread(u) : { id: { in: ids } }) }, select: { id: true } })
  const at = new Date(now)
  const data = { read: { readAt: at }, unread: { readAt: null }, archive: { readAt: at, archivedAt: at }, restore: { archivedAt: null } }[what]
  await db.notificationState.createMany({ data: found.map((n) => ({ notificationId: n.id, userId: u.id })), skipDuplicates: true })
  await db.notificationState.updateMany({ where: { userId: u.id, notificationId: { in: found.map((n) => n.id) } }, data })
}

export async function notificationPrefs(db: DB, u: Reader) {
  const muted = await mutedBy(db, u)
  return allowed(u).map((id) => ({ id, label: CATEGORIES[id].label, hint: CATEGORIES[id].hint, on: !muted.includes(id) }))
}
export const savePrefs = (db: DB, u: Reader, muted: Category[]) => db.notificationPref.upsert({ where: { id: u.id }, create: { id: u.id, muted }, update: { muted } })
