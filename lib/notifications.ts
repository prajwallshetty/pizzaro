import type { Perm } from './perms'

/** What the notification centre can report, and who may see it. Everyone can switch off what they do not want. */
export const CATEGORIES = {
  printer: { label: 'Printer problems', hint: 'No computer connected, out of paper, no kitchen printer', perm: 'pos' },
  print_failed: { label: 'Failed print jobs', hint: 'A bill or KOT that did not come out', perm: 'pos' },
  payment: { label: 'Pending collections', hint: 'Bills from earlier days that are still open', perm: 'customers.due' },
  stock: { label: 'Low inventory', hint: 'Ingredients at or below their low level', perm: 'inventory' },
  feedback: { label: 'Customer feedback', hint: 'New ratings. Low ones are marked important', perm: 'reports' },
  staff: { label: 'Staff attendance', hint: 'Late, not here yet, or forgot to check out', perm: 'attendance' },
  cash: { label: 'Cash differences', hint: 'Counted cash does not match', perm: 'reports' },
  business: { label: 'Business alerts', hint: 'Regular expenses due, products sold below cost, deleted bills', perm: 'reports' },
} satisfies Record<string, { label: string; hint: string; perm: Perm }>
export type Category = keyof typeof CATEGORIES
export const CATEGORY_IDS = Object.keys(CATEGORIES) as Category[]
/** This many stars or fewer is a low rating. */
export const LOW_RATING = 2
