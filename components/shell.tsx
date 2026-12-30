'use client'
import {
  Banknote, BookOpenText, CalendarCheck, CalendarClock, ChartColumn, ChefHat, ClipboardList, LayoutGrid, LogOut, Menu as MenuIcon, Package, Plus, Printer, Quote, Percent, ReceiptIndianRupee, ScanLine, Settings, Star, UserCog, Users, UtensilsCrossed, KeyRound, CloudOff,
} from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { call } from '@/lib/client'
import { can, type Perm } from '@/lib/perms'
import { ROLE_LABEL, type Role } from '@/lib/types'
import { cn } from '@/lib/utils'
import { useAction, useSubmit } from './hooks'
import { InstallButton } from './install'
import { QzStation } from './qz'
import { NotificationBell, Notifications } from './notifications'
import { PrintStatusProvider, usePrintStatus } from './print-status'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Field, Input } from './ui/form'

type User = { name: string; role: Role; perms: Perm[] }
const NAV: { href: string; label: string; icon: typeof Plus; perm: Perm }[] = [
  { href: '/', label: 'Dashboard', icon: LayoutGrid, perm: 'dashboard' },
  { href: '/pos', label: 'Billing', icon: ScanLine, perm: 'pos' },
  { href: '/orders', label: 'Orders', icon: ClipboardList, perm: 'pos' },
  { href: '/payments', label: 'Pending payments', icon: CalendarClock, perm: 'customers.due' },
  { href: '/kitchen', label: 'Kitchen', icon: ChefHat, perm: 'kitchen' },
  { href: '/register', label: 'Cash register', icon: Banknote, perm: 'register' },
  { href: '/expenses', label: 'Expenses', icon: ReceiptIndianRupee, perm: 'expenses' },
  { href: '/customers', label: 'Customers', icon: Users, perm: 'customers' },
  { href: '/menu', label: 'Menu', icon: UtensilsCrossed, perm: 'menu.sellout' },
  { href: '/quotes', label: 'Quotes', icon: Quote, perm: 'quotes' },
  { href: '/inventory', label: 'Inventory', icon: Package, perm: 'inventory' },
  { href: '/accounts', label: 'Accounts', icon: BookOpenText, perm: 'accounts' },
  { href: '/attendance', label: 'Attendance and pay', icon: CalendarCheck, perm: 'attendance' },
  { href: '/feedback', label: 'Feedback', icon: Star, perm: 'reports' },
  { href: '/profit', label: 'Profitability', icon: Percent, perm: 'reports' },
  { href: '/reports', label: 'Reports', icon: ChartColumn, perm: 'reports' },
  { href: '/staff', label: 'Staff and log', icon: UserCog, perm: 'audit' },
  { href: '/printers', label: 'Printer settings', icon: Printer, perm: 'settings' },
  { href: '/settings', label: 'Settings', icon: Settings, perm: 'settings' },
]

export function Shell({ user, shop, logo, cloud, kitchen, station, children }: { user: User; shop: string; logo: string; cloud: boolean; /** Show the kitchen screen in the menu. */ kitchen: boolean; station: { id: number; name: string } | null; children: ReactNode }) {
  const path = usePathname()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [path])
  // Billing needs the room: the sidebar shrinks to icons there.
  const slim = path === '/pos'
  const body = (
    <div className="flex h-dvh">
      {open && <button aria-label="Close menu" className="fixed inset-0 z-30 bg-[#0a1a38]/40 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={cn('no-print fixed inset-y-0 left-0 z-40 flex w-64 flex-col gap-3 overflow-y-auto bg-background p-4 transition-transform max-lg:rounded-r-3xl lg:relative lg:m-3 lg:mr-0 lg:rounded-card', open ? 'max-lg:translate-x-0' : 'max-lg:-translate-x-full max-lg:invisible', slim && 'lg:w-[4.75rem] lg:p-3')}>
        <Link href="/" className={cn('block shrink-0', slim && '[@media(max-height:800px)]:lg:hidden')} aria-label={`${shop}, home`}>
          <img src={logo || '/brand/logo.png'} alt={logo ? shop : 'PIZZARO POS'} className={cn('mx-auto max-h-24 w-40 object-contain', slim && 'lg:hidden')} />
          {slim && <img src={logo || '/brand/mark.png'} alt="" className="mx-auto hidden size-12 object-contain lg:block" />}
        </Link>
        {/* Side by side, so both stay on screen on a short display. */}
        <div className={cn('flex shrink-0 gap-2 empty:hidden', slim && 'lg:flex-col')}>
          {can(user, 'pos') && !cloud && (
            <Link href="/pos?new=1" title="New order" className={cn('flex h-11 flex-auto shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border text-sm font-bold hover:bg-muted', slim && 'lg:flex-none')}>
              <Plus className="size-4" /> <span className={cn(slim && 'lg:sr-only')}>New order</span>
            </Link>
          )}
          <InstallButton slim={slim} className={cn('flex-auto text-sm', slim && 'lg:flex-none')} />
        </div>
        {!cloud && <NotificationBell className={cn('hidden size-10 justify-center rounded-full lg:flex', !slim && 'absolute top-3 right-3 bg-background')} />}
        {/* Only the links scroll, so the account and Sign out under them stay on screen. */}
        <nav className="flex min-h-32 flex-1 flex-col gap-0.5 overflow-y-auto pb-4 [mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)] [@media(max-height:800px)]:lg:gap-0" aria-label="Main">
          {NAV.filter((n) => can(user, n.perm) && (n.href !== '/kitchen' || kitchen) && !(cloud && ['/pos', '/kitchen', '/settings', '/printers'].includes(n.href))).map((n) => (
            <Link
              key={n.href}
              href={n.href}
              title={n.label}
              aria-current={path === n.href ? 'page' : undefined}
              className={cn('flex h-11 shrink-0 items-center gap-3 rounded-full px-4 [@media(min-height:801px)_and_(max-height:880px)]:lg:h-9.5 [@media(max-height:800px)]:lg:h-8 font-semibold text-muted-foreground hover:bg-muted hover:text-foreground aria-[current]:bg-primary aria-[current]:text-white', slim && 'lg:justify-center lg:px-0')}
            >
              <n.icon className="size-5 shrink-0" /> <span className={cn(slim && 'lg:sr-only')}>{n.label}</span>
            </Link>
          ))}
        </nav>
        <Account user={user} slim={slim} cloud={cloud} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="no-print flex items-center gap-3 px-3 pt-3 lg:hidden">
          <Button variant="outline" size="icon" aria-label="Open menu" onClick={() => setOpen(true)}><MenuIcon /></Button>
          <img src={logo || '/brand/logo.png'} alt={logo ? shop : 'PIZZARO POS'} className="h-11 max-w-36 object-contain" />
          <span className="flex-1" />
          {!cloud && <NotificationBell className="size-11 justify-center rounded-full border bg-background" />}
        </div>
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3 lg:p-4">
          {cloud && <p className="no-print mb-3 flex items-center gap-2 rounded-2xl bg-blue-soft px-4 py-2.5 text-sm text-blue"><CloudOff className="size-4" /> Cloud copy, for viewing only. Changes are made at the shop.</p>}
          {children}
        </main>
      </div>
    </div>
  )
  return cloud ? body : <QzStation station={station}><PrintStatusProvider><Notifications>{body}</Notifications></PrintStatusProvider></QzStation>
}

export function PrinterPill() {
  const { report } = usePrintStatus()
  if (!report) return null
  const ok = report.serviceUp && report.kitchenReady && !report.attention.length
  return (
    <span className="flex h-9 items-center gap-2 rounded-full bg-background px-3.5 text-sm font-semibold">
      <Printer className="size-4" /> {ok ? 'Printers ready' : 'Check printers'} <span className={cn('size-2 rounded-full', ok ? 'bg-green' : 'bg-danger')} />
    </span>
  )
}

function Account({ user, slim, cloud }: { user: User; slim: boolean; cloud: boolean }) {
  const [open, setOpen] = useState(false)
  const [old, setOld] = useState('')
  const [pin, setPin] = useState('')
  const { busy, submit } = useSubmit()
  const clock = useAction('attendance.mine', {}, 120_000, !cloud)
  const me = clock.data?.me
  const punch = (what: 'in' | 'out' | 'break' | 'resume') => submit(() => call('attendance.clock', { employeeId: me!.id, what }), { in: 'Checked in', out: 'Checked out', break: 'Enjoy your break', resume: 'Welcome back' }[what]).then(clock.reload)
  const out = async () => {
    await call('auth.logout', {}).catch((e) => toast.error(e.message))
    location.assign('/login')
  }
  return (
    <div className={cn('flex shrink-0 items-center gap-3 rounded-2xl bg-muted p-2.5', slim && 'lg:flex-col lg:p-1.5')}>
      <button onClick={() => !cloud && setOpen(true)} title={cloud ? user.name : 'My account'} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-lavender-soft font-bold text-[#4c3ab8]">{user.name.slice(0, 1).toUpperCase()}</span>
        <span className={cn('min-w-0', slim && 'lg:sr-only')}>
          <span className="block truncate font-bold">{user.name}</span>
          <span className="block text-xs text-muted-foreground">{me ? (me.since ? `Here since ${me.since}` : me.done ? 'Finished today' : 'Not checked in') : ROLE_LABEL[user.role]}</span>
        </span>
      </button>
      <button onClick={out} aria-label="Sign out" title="Sign out" className="grid size-10 place-items-center rounded-full hover:bg-border"><LogOut className="size-4" /></button>
      <Dialog open={open} onClose={() => setOpen(false)} title="My account" className="sm:max-w-sm">
        {me && (
          <div className="space-y-3 border-b p-6">
            <p className="text-sm">{me.since ? <>Checked in at <b className="num">{me.since}</b>{me.resting && ', on a break'}</> : me.done ? 'You have checked out for today.' : 'You have not checked in yet.'}</p>
            {me.since ? <div className="flex gap-2"><Button variant="outline" className="flex-1" disabled={busy} onClick={() => punch(me.resting ? 'resume' : 'break')}>{me.resting ? 'End break' : 'Start break'}</Button><Button className="flex-1" disabled={busy} onClick={() => punch('out')}>Check out</Button></div> : !me.done && <Button className="w-full" disabled={busy} onClick={() => punch('in')}>Check in</Button>}
          </div>
        )}
        <form
          className="space-y-4 p-6"
          onSubmit={async (e) => {
            e.preventDefault()
            if (await submit(() => call('auth.changePin', { old, pin }), 'PIN changed')) (setOpen(false), setOld(''), setPin(''))
          }}
        >
          <h3 className="font-bold">Change my PIN</h3>
          <Field label="Current PIN"><Input type="password" inputMode="numeric" value={old} onChange={(e) => setOld(e.target.value)} /></Field>
          <Field label="New PIN" hint="4 to 8 digits"><Input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} /></Field>
          <Button type="submit" className="w-full" disabled={busy || !old || !pin}><KeyRound /> Change PIN</Button>
        </form>
      </Dialog>
    </div>
  )
}
