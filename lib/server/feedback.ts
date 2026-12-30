import { randomBytes } from 'node:crypto'
import { AppError } from '../errors'
import { feedbackSchema, type FeedbackInput } from '../feedback'
import { LOW_RATING } from '../notifications'
import type { Settings } from '../settings'
import { addDays, dayLabel, formatWhen, TZ } from '../time'
import { publicAddress } from './address'
import { isCloudView } from './auth'
import { audit, getSettings, inTx, Prisma, type Actor, type DB, type Tx } from './db'
import { notify, settle } from './notify'

/*
 * The QR code on a bill holds an address with a random code. Whoever has the paper can
 * rate that visit once; the page shows nothing about the bill. The rating has the number
 * of its bill, so there can only be one, wherever it comes in.
 */

/** 96 random bits: too many to guess, and short enough for a small QR code. */
export const newFeedbackToken = () => randomBytes(12).toString('base64url')
const DAYS = 30

/** What the QR code on a bill says. Empty when customers could not open it, so no code is printed that leads nowhere. */
export async function feedbackUrl(db: Tx, orderId: number, s: Settings): Promise<string> {
  if (!s.feedback.enabled || !publicAddress(s)) return ''
  const o = await db.order.findUnique({ where: { id: orderId }, select: { feedbackToken: true, status: true } })
  return o?.feedbackToken && o.status === 'confirmed' ? `${publicAddress(s)}/feedback/${o.feedbackToken}` : ''
}

export type Visit = { state: 'open' | 'done' | 'closed' | 'unknown'; id: number | null }
export async function findVisit(db: Tx, token: string, now = Date.now()): Promise<Visit> {
  if (!/^[A-Za-z0-9_-]{16}$/.test(token)) return { state: 'unknown', id: null }
  const o = await db.order.findUnique({ where: { feedbackToken: token }, select: { id: true, status: true, confirmedAt: true, feedback: { select: { id: true } } } })
  if (!o) return { state: 'unknown', id: null }
  if (o.feedback) return { state: 'done', id: o.id }
  const old = !o.confirmedAt || now - o.confirmedAt.getTime() > DAYS * 86_400_000
  return { state: old || o.status !== 'confirmed' ? 'closed' : 'open', id: o.id }
}

/** The one thing the cloud copy may write. The shop collects it from there; see pullFeedback. */
export async function giveFeedback(db: DB, token: string, input: FeedbackInput, now = Date.now()) {
  const x = feedbackSchema.parse(input)
  const v = await findVisit(db, token, now)
  if (v.state === 'done') throw new AppError(409, 'DONE', 'This visit has been rated already. Thank you!')
  if (v.state !== 'open') throw new AppError(404, 'CLOSED', 'This code cannot be used any more.')
  await inTx(db, async (tx) => {
    const { count } = await tx.feedback.createMany({ data: { ...x, id: v.id!, at: new Date(now), atShop: !isCloudView() }, skipDuplicates: true })
    if (!count) throw new AppError(409, 'DONE', 'This visit has been rated already. Thank you!')
    if (!isCloudView()) await reportFeedback(tx, v.id!)
  })
}

const isLow = (f: { overall: number; food: number | null; service: number | null }) => [f.overall, f.food, f.service].some((n) => n !== null && n <= LOW_RATING)
export async function reportFeedback(tx: Tx, id: number) {
  const f = await tx.feedback.findUniqueOrThrow({ where: { id }, include: { order: { select: { orderNo: true } } } })
  const low = isLow(f)
  const more = [f.food && `Food ${f.food}`, f.service && `Service ${f.service}`].filter(Boolean).join(', ')
  await notify(tx, {
    category: 'feedback', important: low, key: `feedback:${id}`, href: `/feedback?open=${id}`,
    title: `${low ? 'Low rating' : 'New feedback'}: ${f.overall} of 5 for order ${f.order.orderNo}`, body: [more, f.comment && `"${f.comment.slice(0, 120)}"`].filter(Boolean).join('. '),
  })
}

export type FeedbackFilter = { from: string; to: string; rating: 'all' | 'low' | '1' | '2' | '3' | '4' | '5'; state: 'all' | 'open' | 'resolved'; q: string; open?: number }
const mean = (v: (number | null)[]) => {
  const x = v.filter((n) => n !== null)
  return x.length ? Math.round((x.reduce((a, b) => a + b, 0) / x.length) * 10) / 10 : null
}
/** The Feedback page: how the days went, and every rating with what was done about it. */
export async function feedbackList(db: Tx, f: FeedbackFilter) {
  const { dayStartHour } = (await getSettings(db)).numbering
  const day = Prisma.sql`to_char(f.at AT TIME ZONE ${TZ} - make_interval(hours => ${dayStartHour}::int), 'YYYY-MM-DD')`
  const all = await db.$queryRaw<{ id: number; day: string; overall: number; food: number | null; service: number | null }[]>`SELECT f.id, ${day} AS day, f.overall, f.food, f.service FROM "Feedback" f WHERE ${day} BETWEEN ${f.from} AND ${f.to} ORDER BY f.id`
  const pick = all.filter((x) => (f.rating === 'all' ? true : f.rating === 'low' ? isLow(x) : x.overall === Number(f.rating))).map((x) => x.id)
  const like = { contains: f.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
  const rows = await db.feedback.findMany({
    where: f.open ? { id: f.open } : { id: { in: pick }, ...(f.q && { order: { OR: [{ invoiceNo: like }, { orderNo: like }] } }), ...(f.state === 'resolved' ? { followUp: { resolvedAt: { not: null } } } : f.state === 'open' && { OR: [{ followUp: null }, { followUp: { resolvedAt: null } }] }) },
    include: { order: { select: { orderNo: true, invoiceNo: true, total: true } }, followUp: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 200,
  })
  const span = Math.round((Date.parse(f.to) - Date.parse(f.from)) / 86_400_000) + 1
  const step = Math.max(1, Math.ceil(span / 31))
  return {
    stats: {
      count: all.length, average: mean(all.flatMap((x) => [x.overall, x.food, x.service])), overall: mean(all.map((x) => x.overall)), food: mean(all.map((x) => x.food)), service: mean(all.map((x) => x.service)),
      satisfied: all.length ? Math.round((all.filter((x) => x.overall >= 4).length / all.length) * 100) : null, low: all.filter(isLow).length,
      spread: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: all.filter((x) => x.overall === stars).length })),
      trend: Array.from({ length: Math.ceil(span / step) }, (_, i) => {
        const from = addDays(f.from, i * step)
        const to = addDays(from, step - 1)
        const some = all.filter((x) => x.day >= from && x.day <= to)
        return { day: from, label: dayLabel(from), count: some.length, average: mean(some.map((x) => x.overall)) }
      }),
    },
    rows: rows.map((x) => ({
      id: x.id, orderNo: x.order.orderNo, invoiceNo: x.order.invoiceNo ?? '', total: x.order.total, overall: x.overall, food: x.food, service: x.service, low: isLow(x), comment: x.comment, name: x.name, mobile: x.mobile, when: formatWhen(x.at),
      note: x.followUp?.note ?? '', assignedTo: x.followUp?.assignedTo ?? '', resolved: x.followUp?.resolvedAt ? { when: formatWhen(x.followUp.resolvedAt), by: x.followUp.resolvedBy ?? '' } : null,
    })),
    staff: (await db.user.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: 'asc' } })).map((u) => u.name),
  }
}
export type FeedbackRow = Awaited<ReturnType<typeof feedbackList>>['rows'][number]

/** What the team notes about a rating. The rating itself is never changed. */
export const followUp = (db: DB, x: { id: number; note: string; assignedTo: string; resolved: boolean }, who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    const f = await tx.feedback.findUnique({ where: { id: x.id }, include: { followUp: true, order: { select: { orderNo: true } } } })
    if (!f) throw new AppError(404, 'NOT_FOUND', 'Feedback not found.')
    const was = f.followUp?.resolvedAt ?? null
    const data = { note: x.note, assignedTo: x.assignedTo, resolvedAt: x.resolved ? (was ?? new Date(now)) : null, resolvedBy: x.resolved ? (was ? f.followUp!.resolvedBy : who.name) : null, userName: who.name }
    await tx.feedbackFollowUp.upsert({ where: { id: x.id }, create: { id: x.id, ...data }, update: data })
    if (x.resolved && !was) await settle(tx, [`feedback:${x.id}`])
    await audit(tx, who, 'feedback.follow', `Order ${f.order.orderNo}: feedback ${x.resolved && !was ? 'marked as resolved' : 'follow-up saved'}${x.assignedTo && `, ${x.assignedTo}`}`, { orderId: x.id })
  })
