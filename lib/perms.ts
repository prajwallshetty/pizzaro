import type { Role } from './types'

/** What can be allowed, in the words shown in Settings, and which roles may do it unless Settings says otherwise. */
export const PERMS = {
  dashboard: ['See the dashboard', ['manager']],
  pos: ['Take orders and bill', ['manager', 'cashier']],
  kitchen: ['Retry tickets that did not print', ['manager', 'cashier', 'kitchen']],
  'bill.cancel': ['Cancel bills', ['manager']],
  'bill.delete': ['Delete bills, with their own PIN', ['manager']],
  'bill.refund': ['Refund bills', ['manager']],
  'bill.free': ['Give items and whole bills away (complimentary)', ['manager']],
  'discount.any': ['Discounts above the cashier limit', ['manager']],
  customers: ['See and add customers', ['manager', 'cashier']],
  'customers.edit': ['Give customers a standing discount', ['manager']],
  register: ['Open, count and close the cash register', ['manager', 'cashier']],
  expenses: ['Record expenses', ['manager', 'cashier']],
  'expenses.void': ['Remove an expense', ['manager']],
  'customers.due': ['Take money customers owe', ['manager', 'cashier']],
  'menu.sellout': ['Mark items as sold out', ['manager', 'cashier', 'kitchen']],
  'menu.edit': ['Change the menu, prices, offers and coupons', ['manager']],
  inventory: ['Stock, purchases and recipes', ['manager', 'inventory']],
  quotes: ['Quotes on bills', ['manager']],
  attendance: ['Mark attendance, shifts and schedules', ['manager']],
  payroll: ['Salaries, advances and payslips', []],
  accounts: ['Accounts, ledgers and supplier payments', []],
  reports: ['Reports and day reports', ['manager']],
  audit: ['Activity and login history', ['manager']],
  staff: ['Staff accounts', []],
  settings: ['Settings, printers and backups', []],
} satisfies Record<string, [string, Role[]]>

export type Perm = keyof typeof PERMS | 'any'
export const PERM_IDS = Object.keys(PERMS) as (keyof typeof PERMS)[]
/** Roles whose permissions can be changed. The super admin always has all of them. */
export const EDITABLE_ROLES = ['owner', 'manager', 'cashier', 'kitchen', 'inventory'] as const
export type RolePerms = Partial<Record<(typeof EDITABLE_ROLES)[number], string[]>>

export function permsOf(role: Role, saved: RolePerms): Perm[] {
  if (role === 'super_admin') return ['any', ...PERM_IDS]
  const own = saved[role] ?? PERM_IDS.filter((p) => role === 'owner' || (PERMS[p][1] as Role[]).includes(role))
  const mine = PERM_IDS.filter((p) => own.includes(p))
  // The Kitchen screen is gone; someone who had only that one still needs a page to land on.
  return ['any', ...(mine.includes('kitchen') && !hasPage(mine) ? [...mine, 'menu.sellout' as const] : mine)]
}

/** The server checks this on every action; the screens only hide buttons. */
export const can = (who: { perms: Perm[] }, perm: Perm) => who.perms.includes(perm)

/** Screens and what each needs, in the order used to pick someone's first page. */
const PAGES: [string, Perm][] = [
  ['/', 'dashboard'], ['/pos', 'pos'], ['/inventory', 'inventory'], ['/register', 'register'], ['/expenses', 'expenses'],
  ['/payments', 'customers.due'], ['/customers', 'customers'], ['/menu', 'menu.sellout'], ['/quotes', 'quotes'], ['/accounts', 'accounts'], ['/attendance', 'attendance'], ['/reports', 'reports'], ['/feedback', 'reports'], ['/profit', 'reports'], ['/complimentary', 'reports'], ['/staff', 'audit'], ['/settings', 'settings'],
]
const FIRST: Partial<Record<Role, string>> = { cashier: '/pos', kitchen: '/menu', inventory: '/inventory' }
export const hasPage = (perms: string[]) => PAGES.some(([, p]) => perms.includes(p))
export function home(who: { role: Role; perms: Perm[] }): string {
  const mine = PAGES.filter(([, p]) => can(who, p)).map(([path]) => path)
  return mine.find((p) => p === FIRST[who.role]) ?? mine[0] ?? '/login'
}
