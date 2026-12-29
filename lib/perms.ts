import type { Role } from './types'

/** Who may do what. The server checks this on every action; the screens only hide buttons. */
export const PERMS = {
  dashboard: ['admin', 'manager'],
  pos: ['admin', 'manager', 'cashier'],
  kitchen: ['admin', 'manager', 'cashier', 'kitchen'],
  'bill.cancel': ['admin', 'manager'],
  'bill.refund': ['admin', 'manager'],
  'discount.any': ['admin', 'manager'],
  customers: ['admin', 'manager', 'cashier'],
  'customers.edit': ['admin', 'manager'],
  register: ['admin', 'manager', 'cashier'],
  expenses: ['admin', 'manager', 'cashier'],
  'expenses.void': ['admin', 'manager'],
  'menu.sellout': ['admin', 'manager', 'cashier', 'kitchen'],
  'menu.edit': ['admin', 'manager'],
  inventory: ['admin', 'manager', 'inventory'],
  reports: ['admin', 'manager'],
  audit: ['admin', 'manager'],
  staff: ['admin'],
  settings: ['admin'],
  any: ['admin', 'manager', 'cashier', 'kitchen', 'inventory'],
} satisfies Record<string, Role[]>

export type Perm = keyof typeof PERMS
export const can = (role: Role, perm: Perm) => (PERMS[perm] as Role[]).includes(role)

/** First page each role sees after signing in. */
export const HOME: Record<Role, string> = {
  admin: '/',
  manager: '/',
  cashier: '/pos',
  kitchen: '/kitchen',
  inventory: '/inventory',
}
