import { createHash, randomBytes } from 'node:crypto'
import { AppError } from '../errors'
import type { Settings } from '../settings'
import { formatWhen } from '../time'
import { payLabel, received } from '../types'
import { publicAddress } from './address'
import { fillMessage, plainAmount, waLink, waNumber } from '../whatsapp'
import { audit, getSettings, inTx, type Actor, type DB, type Tx } from './db'
import { getOrder } from './orders'

const sha = (t: string) => createHash('sha256').update(t).digest('hex')

/** A new secret address for one bill: 32 random bytes, and nothing about the customer or the bill in it. */
export async function makeLink(tx: Tx, orderId: number, s: Settings, now: number): Promise<string> {
  if (!publicAddress(s)) return ''
  const token = randomBytes(32).toString('base64url')
  await tx.invoiceLink.create({ data: { tokenHash: sha(token), orderId, createdAt: new Date(now), expiresAt: s.whatsapp.linkDays ? new Date(now + s.whatsapp.linkDays * 86_400_000) : null } })
  return `${publicAddress(s)}/i/${token}`
}

/** The bill behind an address, or null when it is wrong, too old or withdrawn. All three look the same to the visitor. */
export async function openLink(db: Tx, token: string, now = Date.now()): Promise<number | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  const l = await db.invoiceLink.findUnique({ where: { tokenHash: sha(token) } })
  return l && !l.revokedAt && (!l.expiresAt || l.expiresAt.getTime() > now) ? l.orderId : null
}

/**
 * Get a WhatsApp message ready and note that it was opened. The cashier still has to
 * press send in WhatsApp, and nothing tells this program whether they did.
 */
export const prepareShare = (db: DB, x: { orderId: number; mobile: string; name: string }, who: Actor, now = Date.now()) =>
  inTx(db, async (tx) => {
    const s = await getSettings(tx)
    if (!s.whatsapp.enabled) throw new AppError(409, 'OFF', 'Sharing on WhatsApp is switched off in Settings.')
    const o = await getOrder(tx, x.orderId)
    if (!o.invoiceNo) throw new AppError(409, 'NOT_BILLED', 'Only paid bills can be shared.')
    if (o.status === 'cancelled') throw new AppError(409, 'CANCELLED', 'This bill is cancelled, so it is not shared.')
    const number = waNumber(x.mobile, s.whatsapp.countryCode)
    if (!number) throw new AppError(400, 'PHONE', 'Enter a valid mobile number.')
    const link = s.whatsapp.template.includes('{invoice_link}') ? await makeLink(tx, o.id, s, now) : ''
    const message = fillMessage(s.whatsapp.template, {
      customer_name: (x.name || o.customerName).split(' ')[0], invoice_number: o.invoiceNo, total_amount: plainAmount(o.total), shop_name: (o.shop ?? s.shop).name, quote: o.quote, invoice_link: link,
      payment_method: [...new Set([...received(o).map((p) => payLabel(s.payments, p.method)), ...(o.due ? ['Payment pending'] : [])])].join(' and ') || (o.compReason ? 'Complimentary' : 'Free'),
    })
    // The link is a key to the bill, so the record keeps the message without it.
    await tx.share.create({ data: { orderId: o.id, customerId: o.customer?.id, mobile: number, withLink: !!link, message: link ? message.replaceAll(link, '[link to the bill]') : message, userName: who.name, at: new Date(now) } })
    await audit(tx, who, 'bill.share', `Order ${o.orderNo}: WhatsApp opened for ${number}`, { orderId: o.id })
    return { url: waLink(number, message), withLink: !!link }
  })

export const revokeLinks = (db: DB, orderId: number, who: Actor) =>
  inTx(db, async (tx) => {
    const { count } = await tx.invoiceLink.updateMany({ where: { orderId, revokedAt: null }, data: { revokedAt: new Date() } })
    if (count) await audit(tx, who, 'bill.unshare', `${count} links to the bill withdrawn`, { orderId })
    return count
  })

export const sharesOf = async (db: Tx, where: { orderId?: number; customerId?: number }) =>
  (await db.share.findMany({ where, include: { order: { select: { invoiceNo: true } } }, orderBy: { id: 'desc' }, take: 30 })).map((x) => ({ id: x.id, orderId: x.orderId, invoiceNo: x.order.invoiceNo, when: formatWhen(x.at), mobile: x.mobile, withLink: x.withLink, user: x.userName }))
