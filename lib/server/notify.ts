import type { Category } from '../notifications'
import type { Tx } from './db'

export type NewNotification = {
  category: Category
  title: string
  body?: string
  /** Where to go to deal with it. */
  href?: string
  important?: boolean
  /** What it is about. The same key is not reported again until it is settled. */
  key: string
  jobId?: number
}

export async function notify(tx: Tx, n: NewNotification): Promise<void> {
  const { count } = await tx.notification.createMany({ data: [n], skipDuplicates: true })
  // Already open: only the wording follows, for example a new amount. Nobody is told twice.
  if (!count) await tx.notification.updateMany({ where: { key: n.key, NOT: { title: n.title, body: n.body ?? '' } }, data: { title: n.title, body: n.body ?? '', important: n.important ?? false } })
}

/** It is dealt with. It stays in the history, and if it happens again there is a new one. */
export async function settle(tx: Tx, keys: string[]): Promise<void> {
  if (keys.length) await tx.notification.updateMany({ where: { key: { in: keys } }, data: { resolvedAt: new Date(), key: null } })
}
