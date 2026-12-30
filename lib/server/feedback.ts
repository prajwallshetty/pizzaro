import { randomBytes } from 'node:crypto'
import { AppError } from '../errors'
import { feedbackSchema, type FeedbackInput } from '../feedback'
import type { Settings } from '../settings'
import { isCloudView } from './auth'
import type { DB, Tx } from './db'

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
  if (!s.feedback.enabled || !s.whatsapp.publicUrl) return ''
  const o = await db.order.findUnique({ where: { id: orderId }, select: { feedbackToken: true, status: true } })
  return o?.feedbackToken && o.status === 'confirmed' ? `${s.whatsapp.publicUrl}/f/${o.feedbackToken}` : ''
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
  const { count } = await db.feedback.createMany({ data: { ...x, id: v.id!, at: new Date(now), atShop: !isCloudView() }, skipDuplicates: true })
  if (!count) throw new AppError(409, 'DONE', 'This visit has been rated already. Thank you!')
}
