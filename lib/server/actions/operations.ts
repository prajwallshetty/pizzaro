import { z } from 'zod'
import { CATEGORY_IDS } from '../../notifications'
import { ORDER_STEPS } from '../../types'
import { isCloudView } from '../auth'
import { costSheet, profitability, saveProductCosts } from '../costing'
import { getSettings, inTx } from '../db'
import { collect, collectSchema, pending, pendingSchema } from '../dues'
import { feedbackList, followUp } from '../feedback'
import { listNotifications, markNotifications, notificationPrefs, savePrefs, sweepNow } from '../notifications'
import { setStage } from '../orders'
import { command, query } from './define'
import { date } from './office'

const id = z.number().int().positive()
const text = (n: number) => z.string().trim().max(n)
const cost = z.number().int().min(0).max(1_00_000_00)
const range = z.object({ from: date, to: date }).refine((r) => r.from <= r.to, 'The start date is after the end date')

/** Notifications, bills paid later, what products leave over, and what customers say. */
export const operations = {
  'notifications.list': query('any', z.object({ view: z.enum(['all', 'unread', 'important', 'history']), before: id.optional() }), async ({ db, input, user }) => {
    if (!isCloudView()) await sweepNow(db)
    return listNotifications(db, user, input.view, input.before)
  }),
  'notifications.mark': command('any', z.object({ what: z.enum(['read', 'unread', 'archive', 'restore']), ids: z.union([z.array(id).min(1).max(200), z.literal('all')]) }), async ({ db, input, user, now }) => markNotifications(db, user, input.what, input.ids, now)),
  'notifications.prefs': query('any', z.object({}), async ({ db, user }) => notificationPrefs(db, user)),
  'notifications.savePrefs': command('any', z.object({ muted: z.array(z.enum(CATEGORY_IDS)) }), async ({ db, input, user }) => void (await savePrefs(db, user, input.muted))),

  'pending.list': query('customers.due', pendingSchema, async ({ db, input, now }) => pending(db, input, now)),
  'pending.collect': command('customers.due', collectSchema, async ({ db, input, user, now }) => collect(db, input, user, now)),
  'orders.stage': command('pos', z.object({ id, stage: z.enum(ORDER_STEPS) }), async ({ db, input }) => setStage(db, input.id, input.stage)),

  'profit.get': query('reports', range, async ({ db, input }) => profitability(db, input)),
  'costs.sheet': query('reports', z.object({}), async ({ db }) => ({ rows: await costSheet(db), inclusive: (await getSettings(db)).tax.inclusive })),
  'costs.save': command('inventory', z.object({ productId: id, rows: z.array(z.object({ sizeId: id.nullable(), originalPrice: cost.nullable(), packaging: cost, other: cost })).max(20) }), async ({ db, input, user }) => inTx(db, (tx) => saveProductCosts(tx, input, user))),

  'feedback.list': query('reports', z.object({ from: date, to: date, rating: z.enum(['all', 'low', '1', '2', '3', '4', '5']), state: z.enum(['all', 'open', 'resolved']), q: text(40).default(''), open: id.optional() }).refine((r) => r.from <= r.to, 'The start date is after the end date'), async ({ db, input }) => feedbackList(db, input)),
  'feedback.follow': command('reports', z.object({ id, note: text(500), assignedTo: text(60), resolved: z.boolean() }), async ({ db, input, user, now }) => followUp(db, input, user, now)),
}
