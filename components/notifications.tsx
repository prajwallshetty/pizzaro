'use client'
import { Archive, ArchiveRestore, Banknote, Bell, CalendarCheck, CheckCheck, MailOpen, Package, Printer, ReceiptIndianRupee, Settings2, Star, TriangleAlert, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { call } from '@/lib/client'
import type { Category } from '@/lib/notifications'
import { can } from '@/lib/perms'
import type { NotificationRow, View } from '@/lib/server/notifications'
import { cn } from '@/lib/utils'
import { useAction, useSubmit } from './hooks'
import { usePrintStatus } from './print-status'
import { useQz } from './qz'
import { Button } from './ui/button'
import { Empty, Loading } from './ui/card'
import { Dialog } from './ui/dialog'
import { Segmented, Toggle } from './ui/form'
import { useUser } from './user'

const ICON: Record<Category, LucideIcon> = { printer: Printer, print_failed: Printer, payment: ReceiptIndianRupee, stock: Package, feedback: Star, staff: CalendarCheck, cash: Banknote, business: TriangleAlert }
const Ctx = createContext<{ unread: number; urgent: number; open: () => void }>({ unread: 0, urgent: 0, open: () => {} })

/** Everything that needs attention is behind the one bell. Nothing pops up by itself. */
export function Notifications({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { data, reload } = useAction('notifications.list', { view: 'unread' }, 20_000)
  return (
    <Ctx value={{ unread: data?.unread ?? 0, urgent: data?.urgent ?? 0, open: () => setOpen(true) }}>
      {children}
      {open && <Panel onClose={() => (setOpen(false), void reload())} onChange={() => void reload()} />}
    </Ctx>
  )
}

export function NotificationBell({ className }: { className?: string }) {
  const { unread, urgent, open } = useContext(Ctx)
  return (
    <button onClick={open} title="Notifications" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className={cn('flex shrink-0 items-center font-semibold hover:bg-muted', className)}>
      <span className="relative">
        <Bell className="size-5" />
        {unread > 0 && <span className={cn('num absolute -top-2 -right-2.5 grid h-4.5 min-w-4.5 place-items-center rounded-full px-1 text-[11px] leading-none font-bold text-white', urgent ? 'bg-danger' : 'bg-blue')}>{unread > 99 ? '99+' : unread}</span>}
      </span>
    </button>
  )
}

function Panel({ onClose, onChange }: { onClose: () => void; onChange: () => void }) {
  const [view, setView] = useState<View>('all')
  const [prefs, setPrefs] = useState(false)
  const { data, error, reload, setData } = useAction('notifications.list', { view }, 15_000)
  const { busy, submit } = useSubmit()
  const act = (work: () => Promise<unknown>) => submit(work).then(() => (void reload(), onChange()))
  const mark = (what: 'read' | 'unread' | 'archive' | 'restore', ids: number[] | 'all') => act(() => call('notifications.mark', { what, ids }))
  return (
    <Dialog open onClose={onClose} title={prefs ? 'What to notify me about' : 'Notifications'} className="sm:h-[42rem] sm:max-h-[90dvh] sm:max-w-xl">
      {prefs ? <Prefs onBack={() => (setPrefs(false), void reload(), onChange())} /> : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <Segmented label="Show" value={view} onChange={setView} options={[{ value: 'all', label: 'All' }, { value: 'unread', label: `Unread${data?.unread ? ` ${data.unread}` : ''}` }, { value: 'important', label: 'Important' }, { value: 'history', label: 'History' }]} />
            <span className="ml-auto flex">
              <Button size="icon" variant="ghost" title="Mark all as read" aria-label="Mark all as read" disabled={busy || !data?.unread} onClick={() => mark('read', 'all')}><CheckCheck /></Button>
              <Button size="icon" variant="ghost" title="Choose what to be told about" aria-label="Choose what to be told about" onClick={() => setPrefs(true)}><Settings2 /></Button>
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <PrinterState />
            {error ? <Empty title="Could not load notifications">{error}</Empty> : !data ? <Loading /> : !data.rows.length ? (
              <Empty title={{ all: 'Nothing needs attention', unread: 'All read', important: 'Nothing important', history: 'Nothing yet' }[view]}>{view === 'all' && 'Printing problems, open payments, low stock and new feedback show up here.'}</Empty>
            ) : <ul className="divide-y">{data.rows.map((n) => <Row key={n.id} n={n} busy={busy} act={act} mark={mark} onClose={onClose} />)}</ul>}
            {data?.more && <div className="p-3 text-center"><Button size="sm" variant="outline" disabled={busy} onClick={() => submit(async () => {
              const next = await call('notifications.list', { view, before: data.rows.at(-1)!.id })
              setData({ ...next, rows: [...data.rows, ...next.rows] })
            })}>Older</Button></div>}
          </div>
        </>
      )}
    </Dialog>
  )
}

function Row({ n, busy, act, mark, onClose }: { n: NotificationRow; busy: boolean; act: (work: () => Promise<unknown>) => void; mark: (what: 'read' | 'unread' | 'archive' | 'restore', ids: number[]) => void; onClose: () => void }) {
  const user = useUser()
  const Icon = ICON[n.category]
  const fresh = !n.read && !n.solved
  const stuck = n.job && (n.job.status === 'failed' || n.job.status === 'uncertain') && can(user, 'kitchen') ? n.job : null
  const text = (
    <>
      <span className={cn('block', fresh ? 'font-bold' : 'font-semibold')}>{n.title}</span>
      {n.body && <span className="block text-sm break-words text-muted-foreground">{n.body}</span>}
      <span className="num block text-xs text-muted-foreground">{n.when}{n.solved && ', settled'}{n.archived && ', archived'}</span>
    </>
  )
  return (
    <li className={cn('flex gap-3 px-4 py-3', fresh && 'bg-blue-soft/40', n.solved && 'opacity-65')}>
      <span className={cn('mt-0.5 grid size-9 shrink-0 place-items-center rounded-full', n.important && !n.solved ? 'bg-danger-soft text-danger' : 'bg-muted')}><Icon className="size-4.5" aria-label={n.important ? 'Important' : undefined} /></span>
      <div className="min-w-0 flex-1">
        {n.href ? <Link href={n.href} className="block hover:underline" onClick={() => (!n.read && mark('read', [n.id]), onClose())}>{text}</Link> : text}
        {stuck && (
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => act(() => call('print.retry', { id: stuck.id }))}><Printer /> Print again</Button>
            {stuck.status === 'uncertain' && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('print.ack', { id: stuck.id, didPrint: true }))}>It printed</Button>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => call('print.ack', { id: stuck.id, didPrint: false }))}>Not needed</Button>
          </div>
        )}
      </div>
      <span className="flex shrink-0 flex-col sm:flex-row">
        {!n.solved && !n.archived && <Button size="icon" variant="ghost" disabled={busy} title={n.read ? 'Mark as unread' : 'Mark as read'} aria-label={n.read ? 'Mark as unread' : 'Mark as read'} onClick={() => mark(n.read ? 'unread' : 'read', [n.id])}>{n.read ? <MailOpen className="opacity-50" /> : <span className="size-2.5 rounded-full bg-blue" />}</Button>}
        <Button size="icon" variant="ghost" disabled={busy} title={n.archived ? 'Put back' : 'Archive'} aria-label={n.archived ? 'Put back' : 'Archive'} onClick={() => mark(n.archived ? 'restore' : 'archive', [n.id])}>{n.archived ? <ArchiveRestore /> : <Archive />}</Button>
      </span>
    </li>
  )
}

/** How printing is doing right now, with the way out when it is not. */
function PrinterState() {
  const user = useUser()
  const { report } = usePrintStatus()
  const qz = useQz()
  if (!report || !can(user, 'pos')) return null
  const own = qz.station && qz.state !== 'connected' && !report.serviceUp
  const text = own
    ? { connecting: 'Connecting to QZ Tray…', asking: 'QZ Tray is asking for permission. Press Allow in its window on this computer.', off: `QZ Tray is not connected. ${qz.error} Start it from the Windows Start menu.`, connected: '' }[qz.state]
    : !report.serviceUp ? 'No computer is connected to print. Bills are saved, and you can print them from the browser.' : !report.kitchenReady ? 'No kitchen printer yet, so KOTs cannot print.' : ''
  return (
    <div className={cn('flex items-center gap-3 border-b px-4 py-2.5 text-sm', text ? 'bg-warning-soft text-warning' : 'text-muted-foreground')}>
      <span className={cn('size-2 shrink-0 rounded-full', text ? 'bg-orange' : 'bg-green')} />
      <p className="min-w-0 flex-1">{text || 'Printers are ready'}</p>
      {own && qz.state === 'off' ? <Button size="sm" onClick={qz.reconnect}>Try again</Button> : text && can(user, 'settings') && <Link href="/printers" className="font-bold underline">Printers</Link>}
    </div>
  )
}

function Prefs({ onBack }: { onBack: () => void }) {
  const { data, setData } = useAction('notifications.prefs', {})
  const { busy, submit } = useSubmit()
  if (!data) return <Loading />
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={async (e) => (e.preventDefault(), await submit(async () => (await call('notifications.savePrefs', { muted: data.filter((c) => !c.on).map((c) => c.id) }), true)) && onBack())}>
      <div className="flex-1 space-y-3 overflow-y-auto p-6">
        <p className="text-sm text-muted-foreground">Only for you. Others choose for themselves.</p>
        {data.map((c) => <Toggle key={c.id} label={c.label} hint={c.hint} checked={c.on} onChange={(on) => setData(data.map((y) => (y.id === c.id ? { ...y, on } : y)))} />)}
      </div>
      <div className="flex gap-2 border-t p-4"><Button variant="outline" onClick={onBack}>Back</Button><Button type="submit" className="flex-1" disabled={busy}>Save</Button></div>
    </form>
  )
}
