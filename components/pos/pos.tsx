'use client'
import { byCategory, onSale } from '@/lib/cart'
import { BadgePercent, Check, CalendarClock, ChefHat, Combine, Gift, ChevronUp, Clock, NotebookPen, Pause, Plus, Printer, RotateCcw, Search, SplitSquareHorizontal, Trash2, User, X } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, call } from '@/lib/client'
import { money, pct, rupees } from '@/lib/pricing'
import type { Settings } from '@/lib/settings'
import { ORDER_TYPES, PRINT_LABEL, TYPE_LABEL, type CartLine, type Menu, type OrderDTO, type ProductDTO } from '@/lib/types'
import { cn } from '@/lib/utils'
import { errorCode, useAction, useSubmit } from '../hooks'
import { JobBadge, usePrintStatus } from '../print-status'
import { StatusBadge } from '../orders'
import { PrinterPill } from '../shell'
import { BillCustomer, ShareBill } from '../share'
import { Button, buttonVariants } from '../ui/button'
import { Badge, Empty, Veg } from '../ui/card'
import { Dialog } from '../ui/dialog'
import { Field, Input, MoneyInput, Segmented } from '../ui/form'
import { ChangeDialog } from './change-dialog'
import { CustomerDialog } from './customer-dialog'
import { Customizer, Stepper } from './customizer'
import { DiscountDialog } from './discount-dialog'
import type { Comp } from './comp-form'
import { PayDialog } from './pay-dialog'
import { ReceiptFeed } from './receipt-feed'
import { SplitDialog } from './split-dialog'
import { useMethods } from '../user'
import { useTill, type Till } from './use-till'

type Open = null | 'pay' | 'later' | 'free' | 'customer' | 'discount' | 'orders' | 'note' | 'register' | 'clear'
/** The three ways to confirm an order. */
type How = 'pay' | 'later' | 'free'

export function Pos({ menu: first, settings: s, today }: { menu: Menu; settings: Settings; today: string }) {
  const live = useAction('menu.get', { all: false }, 60_000)
  const menu = live.data ?? first
  const till = useTill(menu, s, today)
  const { draft } = till
  const router = useRouter()
  const params = useSearchParams()
  const held = useAction('orders.list', { status: 'draft' }, 10_000)
  const register = useAction('register.state', {}, 30_000)
  const { reload: reloadPrint } = usePrintStatus()
  const { busy, submit } = useSubmit()

  const [cat, setCat] = useState<number | null>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Open>(null)
  const [editing, setEditing] = useState<{ product: ProductDTO; line: CartLine | null; at: number } | null>(null)
  const [splitting, setSplitting] = useState<OrderDTO | null>(null)
  const [last, setLast] = useState<OrderDTO | null>(null)
  const [sheet, setSheet] = useState(false)
  /** Set when the server wants a manager's PIN: what to do once it is typed. */
  const [ask, setAsk] = useState<((pin: string) => Promise<unknown>) | null>(null)
  /** Asked first when a sent order would lose food, or is left with unsent changes. */
  const [changing, setChanging] = useState<null | 'kitchen' | How | 'leave'>(null)
  const search = useRef<HTMLInputElement>(null)
  /** Where to go on once the register is open. */
  const next = useRef<How>('pay')

  // Links such as /pos?order=12 open an order on hold; /pos?new=1 starts a new one.
  useEffect(() => {
    const id = Number(params.get('order'))
    if (!till.ready || (!id && !params.get('new'))) return
    router.replace('/pos')
    if (id) void openOrder(id)
    else if (draft.saved) void park().then((ok) => ok && till.reset())
  }, [params, till.ready])

  const shown = useMemo(() => {
    const text = q.trim().toLowerCase()
    if (text) return menu.products.filter((p) => p.name.toLowerCase().includes(text) || p.description.toLowerCase().includes(text) || p.code?.toLowerCase().startsWith(text))
    const inside = cat === null ? null : new Set([cat, ...menu.categories.filter((c) => c.parentId === cat).map((c) => c.id)])
    return byCategory(menu).filter((p) => !inside || inside.has(p.categoryId))
  }, [menu, q, cat])
  const tops = menu.categories.filter((c) => c.parentId === null)
  const top = menu.categories.find((c) => c.id === cat)?.parentId ?? cat
  const subs = top === null ? [] : menu.categories.filter((c) => c.parentId === top)

  function choose(p: ProductDTO) {
    if (!onSale(menu, p)) return void toast.error(`${p.name} is sold out`)
    setQ('')
    if (p.price !== null && !p.isCombo && !menu.groups.some((g) => p.groupIds.includes(g.id))) till.add({ productId: p.id, sizeId: null, modIds: [], choices: [], note: '', free: false, qty: 1 })
    else setEditing({ product: p, line: null, at: -1 })
  }

  /** Save, and deal with the answers that change what the cashier has to do next. */
  async function save(mode: 'hold' | 'kitchen' | 'bill', payments: { method: string; amount: number; ref: string }[] = [], pin?: string, quoteId?: number, comp?: Comp) {
    return submit(async () => {
      try {
        const { order } = await call('orders.save', till.payload(mode, payments, pin, quoteId, comp))
        void held.reload()
        reloadPrint()
        return order
      } catch (e) {
        const code = errorCode(e)
        if (code === 'MENU_CHANGED' || code === 'SOLD_OUT') void live.reload()
        if (code === 'APPROVAL_NEEDED' && !pin) setAsk(() => (typed: string) => save(mode, payments, typed, quoteId, comp).then((o) => o && (setAsk(null), mode === 'bill' ? finish(o) : (mode === 'kitchen' ? finish : till.load)(o))))
        if (code === 'NO_SHIFT') (setOpen('register'), void register.reload())
        const id = e instanceof ApiError ? (e.data as { id?: number } | undefined)?.id : undefined
        if (code === 'CHANGED_ELSEWHERE' && id) {
          // Holding on to the old version would refuse every further save.
          const o = await call('orders.get', { id })
          till.load(o)
          throw new Error(`Order ${o.orderNo} was already saved or changed. This is how it is now: check it, and add what is missing.`)
        }
        if (code === 'ALREADY_BILLED') (till.reset(), setOpen(null), void held.reload())
        throw e
      }
    })
  }
  const canSave = draft.lines.length > 0 && !till.problem
  const needsAddress = draft.type === 'delivery' && (!draft.mobile || !draft.address)
  const finish = (o: OrderDTO) => (setLast(o), setOpen(null), setSheet(o.status === 'confirmed' && matchMedia('(max-width: 1023px)').matches), till.reset())

  const sentAlready = draft.saved?.status === 'open'
  /** Confirm the order: the invoice and the KOT print and it is closed, whether it is paid now or later. */
  const pay = (how: How = 'pay', sure = false) => {
    if (!canSave) return void (till.problem && toast.error(till.problem))
    if (needsAddress) return setOpen('customer')
    if (!sure && sentAlready && till.changes.removed.length) return setChanging(how)
    next.current = how
    if (register.data && !register.data.open) return setOpen('register')
    setOpen(how)
  }
  /** Only for an order that went to the kitchen without a bill, before orders closed with their KOT. */
  const kitchen = async (sure = false) => {
    if (!canSave) return void (till.problem && toast.error(till.problem))
    if (needsAddress) return setOpen('customer')
    if (!sure && sentAlready && till.changes.removed.length) return setChanging('kitchen')
    const o = await save('kitchen')
    if (o) finish(o)
  }
  /** Keep the current order for later. Sent orders are already kept, apart from unsent changes. */
  async function park(): Promise<boolean> {
    if (!draft.lines.length) return true
    if (draft.saved?.status === 'open') {
      if (dirty(till)) return setChanging('leave'), false
      return !till.changes.details || !!(await save('kitchen'))
    }
    const o = await save('hold')
    return !!o
  }
  const hold = async () => (await park()) && (till.reset(), setSheet(false))
  async function openOrder(id: number) {
    if (id === draft.saved?.id) return setOpen(null)
    if (draft.lines.length && !(await park())) return
    const o = await submit(() => call('orders.get', { id }))
    if (!o) return
    if (o.status !== 'held' && o.status !== 'open') return void toast.error(`Order ${o.orderNo} is already ${o.status}`)
    till.load(o)
    setOpen(null)
  }
  /** Put another order on hold into this one, so both are paid together. */
  async function join(otherId: number) {
    if (!draft.saved || dirty(till)) {
      const o = await save(draft.saved?.status === 'open' ? 'kitchen' : 'hold')
      if (!o) return
      till.load(o)
      return joinInto(o, otherId)
    }
    return joinInto({ id: draft.saved.id, version: draft.version }, otherId)
  }
  async function joinInto(o: { id: number; version: number }, otherId: number) {
    const all = await submit(() => call('orders.merge', { orderId: o.id, version: o.version, otherId }), 'Orders joined into one bill')
    if (all) (till.load(all), setOpen(null), void held.reload(), reloadPrint())
  }
  async function split() {
    if (!canSave) return
    const o = await save(draft.saved?.status === 'open' ? 'kitchen' : 'hold')
    if (o) (till.load(o), setSplitting(o))
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (open || editing || splitting || ask || changing) return
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
      const run = { F2: () => void hold(), F4: () => void hold(), F6: () => setOpen('orders'), F7: () => pay('free'), F8: () => pay('later'), F9: () => pay() }[e.key]
      if (run) (e.preventDefault(), run())
      else if (e.key === '/' && !typing) (e.preventDefault(), search.current?.focus())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  /** Back to how the kitchen has it. */
  async function undo() {
    const o = await submit(() => call('orders.get', { id: draft.saved!.id }))
    if (!o) return
    setChanging(null)
    if (o.status === 'held' || o.status === 'open') till.load(o)
    else (till.reset(), toast.error(`Order ${o.orderNo} is already ${o.status}`))
  }
  const cart = (
    <Cart
      till={till} s={s} menu={menu} busy={busy} last={last} onLast={setLast} onDone={() => (setLast(null), setSheet(false))} onOpen={setOpen} onPay={() => pay()} onLater={() => pay('later')} onFree={() => pay('free')} onHold={hold} onKitchen={() => void kitchen()} onUndo={undo} onSplit={split}
      onEdit={(at) => {
        const line = draft.lines[at]
        const product = menu.products.find((p) => p.id === line.productId)
        if (product) setEditing({ product, line, at })
      }}
    />
  )
  return (
    <div className="flex min-h-0 flex-1 gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1">
            <Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" />
            <Input
              ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or code" aria-label="Search the menu" className="rounded-full border-transparent pr-12 pl-11"
              onKeyDown={(e) => (e.key === 'Enter' && shown[0] && q ? choose(shown[0]) : e.key === 'Escape' && (setQ(''), e.currentTarget.blur()))}
            />
            <kbd className="absolute top-2.5 right-3 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground max-sm:hidden">/</kbd>
          </div>
          <Button variant="outline" onClick={() => setOpen('orders')}><Clock /> On hold <Badge tone={held.data?.orders.length ? 'lavender' : 'neutral'}>{held.data?.orders.length ?? 0}</Badge></Button>
          <span className="hidden xl:block"><PrinterPill /></span>
        </div>
        <div className="space-y-2">
          <div className="no-bar flex gap-2 overflow-x-auto" role="tablist" aria-label="Categories">
            {[{ id: null, name: 'All' }, ...tops].map((c) => (
              <button key={c.id ?? 0} role="tab" aria-selected={top === c.id} onClick={() => (setCat(c.id), setQ(''))} className="h-12 shrink-0 rounded-full bg-background px-5 font-bold hover:bg-border/50 aria-selected:bg-primary aria-selected:text-white">{c.name}</button>
            ))}
          </div>
          {subs.length > 0 && (
            <div className="no-bar flex gap-2 overflow-x-auto" role="tablist" aria-label="Subcategories">
              {[{ id: top, name: 'Everything' }, ...subs].map((c) => <button key={c.id} role="tab" aria-selected={cat === c.id} onClick={() => setCat(c.id)} className="h-10 shrink-0 rounded-full border border-transparent px-4 text-sm font-bold text-muted-foreground aria-selected:border-primary/20 aria-selected:bg-lavender-soft aria-selected:text-foreground">{c.name}</button>)}
            </div>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto rounded-card pb-24 lg:pb-0">
          {!menu.products.length ? (
            <div className="rounded-card bg-background"><Empty title="The menu is empty">Add products on the Menu page, or import them from Excel.</Empty></div>
          ) : !shown.length ? <div className="rounded-card bg-background"><Empty title="Nothing found">Try a shorter word or another category.</Empty></div> : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))]">
              {shown.map((p) => <Tile key={p.id} p={p} menu={menu} inCart={draft.lines.filter((l) => l.productId === p.id).reduce((a, l) => a + l.qty, 0)} onClick={() => choose(p)} />)}
            </div>
          )}
        </div>
      </div>
      <aside className="hidden w-[23rem] shrink-0 flex-col overflow-hidden rounded-card bg-background lg:flex xl:w-[25rem]">{cart}</aside>
      <button onClick={() => setSheet(true)} className="fixed inset-x-3 bottom-3 z-20 flex h-16 items-center justify-between rounded-full bg-primary px-6 font-bold text-white shadow-lg lg:hidden">
        <span>{till.count} {till.count === 1 ? 'item' : 'items'}</span><span className="num flex items-center gap-2 text-lg">{rupees(till.totals.total)} <ChevronUp className="size-5" /></span>
      </button>
      {sheet && (
        <div className="fixed inset-0 z-30 flex flex-col bg-background lg:hidden">
          <button className="flex h-14 shrink-0 items-center gap-2 border-b px-5 font-bold" onClick={() => setSheet(false)}><X className="size-5" /> Back to menu</button>
          <div className="flex min-h-0 flex-1 flex-col">{cart}</div>
        </div>
      )}

      {editing && <Customizer {...editing} menu={menu} s={s} onClose={() => setEditing(null)} onDone={(l) => (editing.at < 0 ? till.add(l) : till.replace(editing.at, l), setEditing(null))} />}
      {open === 'customer' && <CustomerDialog till={till} onClose={() => setOpen(null)} />}
      {open === 'discount' && <DiscountDialog till={till} menu={menu} s={s} today={today} onClose={() => setOpen(null)} />}
      {(open === 'pay' || open === 'later' || open === 'free') && <PayDialog till={till} s={s} first={open === 'pay' ? 'now' : open} busy={busy} onClose={() => setOpen(null)} onConfirm={async (p, pin, quoteId, comp) => {
        const o = await save('bill', p, pin, quoteId, comp)
        if (o) finish(o)
      }} />}
      {splitting && <SplitDialog order={splitting} onClose={() => setSplitting(null)} onDone={(a, b) => {
        setSplitting(null)
        till.load(a)
        void held.reload()
        toast.success(`Bill ${a.orderNo} now, then ${b.orderNo} from On hold`, { id: 'done' })
      }} />}
      {open === 'note' && (
        <Dialog open onClose={() => setOpen(null)} title="Note for the whole order">
          <form className="space-y-4 p-6" onSubmit={(e) => (e.preventDefault(), till.set({ note: String(new FormData(e.currentTarget).get('note')).trim() }), setOpen(null))}>
            <Input name="note" autoFocus defaultValue={draft.note} maxLength={200} aria-label="Order note" placeholder="Printed at the bottom of the KOT" />
            <Button type="submit" className="w-full">Save note</Button>
          </form>
        </Dialog>
      )}
      {changing && draft.saved && (
        <ChangeDialog
          till={till} busy={busy} leaving={changing === 'leave'} onClose={() => setChanging(null)}
          onSend={() => (setChanging(null), changing === 'pay' || changing === 'later' || changing === 'free' ? pay(changing, true) : void kitchen(true))}
          onNew={() => (setChanging(null), till.fork())}
          onUndo={() => (changing === 'leave' ? (setChanging(null), till.reset(), setSheet(false)) : void undo())}
        />
      )}
      {open === 'clear' && (
        <Dialog open onClose={() => setOpen(null)} title="Empty the cart?" className="sm:max-w-sm">
          <div className="flex gap-2 p-6">
            <Button variant="outline" className="flex-1" onClick={() => setOpen(null)}>Keep it</Button>
            <Button variant="danger" className="flex-1" onClick={() => (till.reset(), setOpen(null))}>Empty cart</Button>
          </div>
        </Dialog>
      )}
      {ask && (
        <Dialog open onClose={() => setAsk(null)} title="A manager's PIN is needed" className="sm:max-w-sm">
          <form className="space-y-4 p-6" onSubmit={(e) => (e.preventDefault(), void ask(String(new FormData(e.currentTarget).get('pin'))))}>
            <Input name="pin" autoFocus required type="password" inputMode="numeric" autoComplete="one-time-code" pattern="\d{4,8}" aria-label="Manager PIN" />
            <Button type="submit" className="w-full" disabled={busy}>Allow</Button>
          </form>
        </Dialog>
      )}
      {open === 'register' && <OpenRegister suggest={register.data?.lastCounted ?? null} onClose={() => setOpen(null)} onDone={() => (register.setData({ open: true, lastCounted: null }), setOpen(next.current))} />}
      {open === 'orders' && (
        <Dialog open onClose={() => setOpen(null)} title="Orders on hold" className="sm:max-w-3xl">
          <div className="grid gap-3 overflow-y-auto p-6 sm:grid-cols-2">
            {held.data?.orders.some((o) => o.status === 'open') && <p className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning sm:col-span-2">Orders marked <b>Not billed</b> went to the kitchen before, without a bill. Open each one and confirm it with Pay now, Pay later or Complimentary, or cancel it under Orders.</p>}
            {held.data?.orders.map((o) => (
              <div key={o.id} className="flex flex-col rounded-2xl border">
                <button disabled={busy} onClick={() => openOrder(o.id)} className="flex-1 rounded-2xl p-4 text-left hover:bg-muted">
                  <span className="mb-1 flex items-center justify-between"><b className="text-lg">{o.orderNo}{o.tableName && `, table ${o.tableName}`}</b><StatusBadge o={o} /></span>
                  <span className="line-clamp-2 text-sm text-muted-foreground">{o.summary}</span>
                  <span className="mt-2 flex justify-between text-sm"><span>{TYPE_LABEL[o.type]}{o.customerName && `, ${o.customerName}`}, {o.minutes} min</span><b className="num">{rupees(o.total)}</b></span>
                </button>
                {draft.lines.length > 0 && o.id !== draft.saved?.id && <button disabled={busy || !canSave} onClick={() => join(o.id)} className="flex h-11 items-center justify-center gap-2 border-t text-sm font-bold hover:bg-muted disabled:opacity-40"><Combine className="size-4" /> Join with {draft.saved ? `order ${draft.saved.orderNo}` : 'the current cart'}</button>}
              </div>
            ))}
            {!held.data?.orders.length && <div className="sm:col-span-2"><Empty title="Nothing on hold">Hold keeps a cart for later. Nothing prints until you confirm it.</Empty></div>}
          </div>
        </Dialog>
      )}
    </div>
  )
}

const dirty = (t: Till) => t.lines.some(({ line }) => !line.itemId || t.draft.saved?.sent[line.itemId] !== line.qty) || Object.keys(t.draft.saved?.sent ?? {}).some((id) => !t.draft.lines.some((l) => l.itemId === Number(id)))

function Tile({ p, menu, inCart, onClick }: { p: ProductDTO; menu: Menu; inCart: number; onClick: () => void }) {
  const from = p.price ?? Math.min(...Object.values(p.prices))
  const sold = !onSale(menu, p)
  const sizes = p.price === null ? menu.sizes.filter((z) => p.prices[z.id] !== undefined).length : 0
  return (
    <button onClick={onClick} title={p.description || undefined} className={cn('relative flex min-h-32 flex-col rounded-3xl bg-background p-3 text-left active:scale-[.98] motion-reduce:active:scale-100', sold && 'opacity-55')}>
      {p.image ? <img src={p.image} alt="" loading="lazy" className="mx-auto mb-2 h-20 w-full object-contain" /> : <span className="mb-2 grid h-20 place-items-center rounded-2xl bg-muted text-2xl font-extrabold text-muted-foreground/60" aria-hidden>{p.name.slice(0, 2)}</span>}
      <span className="flex flex-1 items-start gap-1.5 leading-tight font-bold"><Veg veg={p.isVeg} className="mt-0.5" /> <span className="line-clamp-2">{p.name}</span></span>
      <span className="num mt-1.5 text-sm font-semibold text-muted-foreground">{sold ? 'Sold out' : `${sizes > 1 ? 'from ' : ''}${rupees(from)}`}</span>
      {inCart > 0 && <span className="num absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-full bg-orange text-sm font-bold text-white">{inCart}</span>}
    </button>
  )
}

function OpenRegister({ suggest, onClose, onDone }: { suggest: number | null; onClose: () => void; onDone: () => void }) {
  const [cash, setCash] = useState<number | null>(suggest)
  const { busy, submit } = useSubmit()
  return (
    <Dialog open onClose={onClose} title="Open the cash register first" className="sm:max-w-sm">
      <form className="space-y-4 p-6" onSubmit={async (e) => {
        e.preventDefault()
        if (await submit(() => call('register.open', { openingCash: cash ?? 0 }), 'Register opened')) onDone()
      }}>
        <Field label="Cash in the drawer now" hint="Count it. This is the opening balance of the shift."><MoneyInput autoFocus value={cash} onChange={setCash} placeholder="0" /></Field>
        <Button type="submit" className="w-full" disabled={busy}>Open register</Button>
      </form>
    </Dialog>
  )
}

type CartProps = { till: Till; s: Settings; menu: Menu; busy: boolean; last: OrderDTO | null; onLast: (o: OrderDTO) => void; onDone: () => void; onOpen: (o: Open) => void; onPay: () => void; onLater: () => void; onFree: () => void; onHold: () => void; onKitchen: () => void; onUndo: () => void; onSplit: () => void; onEdit: (at: number) => void }
function Cart({ till, s, menu, busy, last, onLast, onDone, onOpen, onPay, onLater, onFree, onHold, onKitchen, onUndo, onSplit, onEdit }: CartProps) {
  const { draft, totals: t, off } = till
  // After a bill this side shows what can still be done with it. Tapping any product starts the next order.
  if (!draft.lines.length && !draft.saved && last?.status === 'confirmed') return <div className="min-h-0 flex-1 overflow-y-auto px-4"><LastBill key={last.id} order={last} onChange={onLast} onDone={onDone} /></div>
  const sentCount = draft.saved?.status === 'open'
  const label = (id: number | null) => menu.sizes.find((z) => z.id === id)?.name
  return (
    <>
      <div className="space-y-3 border-b p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{draft.saved ? `Order ${draft.saved.orderNo}` : 'New order'}</h2>
          <span className="flex items-center gap-1.5">
            {draft.saved && <Badge tone={sentCount ? 'warn' : 'neutral'}>{sentCount ? 'Not billed' : 'On hold'}</Badge>}
            {draft.lines.length > 0 && !draft.saved && <button aria-label="Empty the cart" title="Empty the cart" onClick={() => onOpen('clear')} className="grid size-9 place-items-center rounded-full hover:bg-muted"><Trash2 className="size-4" /></button>}
            {draft.saved && <Button size="sm" variant="outline" onClick={onHold}><Plus /> New order</Button>}
          </span>
        </div>
        <Segmented label="Order type" value={draft.type} onChange={(type) => till.set({ type })} options={ORDER_TYPES.map((value) => ({ value, label: TYPE_LABEL[value] }))} />
        <div className="flex gap-2">
          {draft.type === 'dine_in' && <><Input list="tables" value={draft.tableName} maxLength={12} onChange={(e) => till.set({ tableName: e.target.value })} placeholder="Table" aria-label="Table" className="w-24" /><datalist id="tables">{s.pos.tables.map((x) => <option key={x} value={x} />)}</datalist></>}
          <button onClick={() => onOpen('customer')} className={cn('flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border px-3.5 text-left text-sm font-semibold hover:bg-muted', draft.type === 'delivery' && (!draft.mobile || !draft.address) && 'border-orange')}>
            <User className="size-4 shrink-0" /> <span className="truncate">{draft.customerName || draft.mobile || (draft.type === 'delivery' ? 'Add delivery details' : 'Add customer')}</span>
          </button>
          <button onClick={() => onOpen('note')} aria-label="Order note" title={draft.note || 'Order note'} className={cn('grid size-11 shrink-0 place-items-center rounded-xl border hover:bg-muted', draft.note && 'border-primary bg-lavender-soft')}><NotebookPen className="size-4" /></button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4">
        {sentCount && draft.lines.length > 0 && <p className="mt-3 rounded-xl bg-blue-soft px-3 py-2 text-sm font-semibold text-blue">You are adding to order {draft.saved!.orderNo}{draft.saved!.items && draft.tableName && `, table ${draft.tableName}`}. For another customer, press New order.</p>}
        {!draft.lines.length && draft.saved ? (
          <div className="space-y-3 py-8 text-center">
            <p className="font-bold">All items were taken off order {draft.saved.orderNo}</p>
            <p className="text-sm text-muted-foreground">Nothing is changed yet. To cancel the whole order, open it under Orders.</p>
            <Button className="w-full" disabled={busy} onClick={onUndo}><RotateCcw /> Put the items back</Button>
            <Button variant="outline" className="w-full" disabled={busy} onClick={onHold}><Plus /> Start a new order</Button>
          </div>
        ) : !draft.lines.length ? (last ? <LastBill key={last.id} order={last} onChange={onLast} onDone={onDone} /> : <Empty title="No items yet">Tap a product to add it.</Empty>) : (
          <ul className="divide-y">
            {till.lines.map(({ line, r }, at) => {
              const sent = line.itemId ? (draft.saved?.sent[line.itemId] ?? 0) : 0
              if (typeof r === 'string') return <li key={at} className="flex items-center justify-between gap-2 py-3 text-sm text-danger"><span>{r}</span><Button size="sm" variant="danger-outline" onClick={() => till.setQty(at, 0)}>Remove</Button></li>
              return (
                <li key={at} className="flex gap-3 py-3">
                  <button className="min-w-0 flex-1 text-left" onClick={() => onEdit(at)} title="Change this item">
                    <span className="block leading-tight font-bold">{r.name}</span>
                    <span className="block text-sm text-muted-foreground">
                      {[label(line.sizeId), ...(line.choices.length ? r.parts.map((p) => p.name) : []), ...r.mods.map((m) => `+ ${m.name}`)].filter(Boolean).join(', ')}
                    </span>
                    {line.free && <span className="flex items-center gap-1 text-sm font-semibold text-green-ink"><Gift className="size-3.5" /> Complimentary, worth {rupees(r.freeValue)}</span>}
                    {line.note && <span className="block text-sm font-semibold text-orange">{line.note}</span>}
                    {sentCount && sent !== line.qty && <span className="text-xs font-bold text-blue">{sent ? `${sent} already sent` : 'Not sent yet'}</span>}
                  </button>
                  <span className="flex flex-col items-end gap-1.5"><span className="num font-bold">{rupees(r.unit * line.qty)}</span><Stepper qty={line.qty} onChange={(n) => till.setQty(at, n)} /></span>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <div className="space-y-3 border-t p-4">
        {draft.lines.length > 0 && (
          <>
            <dl className="num space-y-1 text-sm">
              <Row label="Subtotal" value={money(t.subtotal)} />
              {off.bill > 0 && <Row label={off.label} value={`-${money(off.bill)}`} />}
              {off.pointsDiscount > 0 && <Row label={`${off.points} points`} value={`-${money(off.pointsDiscount)}`} />}
              {t.groups.length > 0 && <Row label={`GST ${t.groups.map((g) => pct(g.bps)).join(', ')}${s.tax.inclusive ? ' (included)' : ''}`} value={money(t.cgst + t.sgst)} />}
              {t.roundOff !== 0 && <Row label="Round off" value={money(t.roundOff)} />}
            </dl>
            {till.problem && <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger">{till.problem}</p>}
          </>
        )}
        <div className="grid grid-cols-[1fr_1fr_1.55fr_1fr_1fr] gap-1.5 [&_button]:tracking-tight">
          <Tool icon={<Pause />} label="Hold" hint="F4" disabled={busy || !draft.lines.length || sentCount} onClick={onHold} />
{sentCount && (dirty(till) || till.changes.details)
            ? <Tool icon={<ChefHat />} label="Save changes" disabled={busy || !draft.lines.length} onClick={onKitchen} />
            : <Tool icon={<CalendarClock />} label="Pay later" hint="F8" disabled={busy || !draft.lines.length || !!till.problem} onClick={onLater} />}
          <Tool icon={<Gift />} label="Complimentary" hint="F7" disabled={busy || !draft.lines.length || !!till.problem} onClick={onFree} />
          <Tool icon={<BadgePercent />} label="Discount" disabled={!draft.lines.length} onClick={() => onOpen('discount')} />
          <Tool icon={<SplitSquareHorizontal />} label="Split" disabled={busy || till.count < 2} onClick={onSplit} />
        </div>
        <Button size="lg" variant="accent" className="w-full justify-between" disabled={busy || !draft.lines.length || !!till.problem} onClick={onPay}>
          <span>Pay <kbd className="text-sm font-medium opacity-75 max-lg:hidden">F9</kbd></span><span className="num text-2xl font-extrabold">{rupees(t.total)}</span>
        </Button>
      </div>
    </>
  )
}
const Row = ({ label, value }: { label: string; value: string }) => <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold">{value}</dd></div>
const Tool = ({ icon, label, hint, ...p }: { icon: React.ReactNode; label: string; hint?: string } & React.ComponentProps<'button'>) => (
  <button type="button" title={hint ? `${label} (${hint})` : label} className="flex h-16 flex-col items-center justify-center gap-1 rounded-2xl bg-muted text-xs font-bold hover:bg-border disabled:opacity-40 [&_svg]:size-5" {...p}>{icon}{label}</button>
)

/** What just happened, with live print status, until the next order starts. */
function LastBill({ order, onChange, onDone }: { order: OrderDTO; onChange: (o: OrderDTO) => void; onDone: () => void }) {
  const { data, reload } = useAction('print.status', { orderId: order.id }, 1500)
  const { label } = useMethods()
  const { busy, submit } = useSubmit()
  const jobs = <ul className="space-y-2 text-sm">{data?.jobs.map((j) => <li key={j.id} className="flex items-center justify-between"><span>{PRINT_LABEL[j.kind]}{j.printer && `, ${j.printer}`}</span><JobBadge job={j} /></li>)}</ul>
  if (order.status !== 'confirmed')
    return (
      <div className="space-y-4 py-5">
        <div className="rounded-3xl bg-blue-soft p-5 text-center">
          <p className="font-semibold">Changes saved, not billed yet</p>
          <p className="num text-4xl font-extrabold">{order.orderNo}</p>
          <p className="text-sm">{TYPE_LABEL[order.type]}{order.tableName && `, table ${order.tableName}`}</p>
        </div>
        {jobs}
        <a href={`/print/${order.id}?kind=kot`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline', className: 'w-full' })}><Printer /> Print KOT in browser</a>
      </div>
    )
  // How it goes shows right below, so nothing has to pop up.
  const print = (kind: 'receipt' | 'kot') => submit(() => call('orders.print', { kind, orderId: order.id })).then(reload)
  return (
    <div className="space-y-4 py-4">
      <div className="rounded-3xl bg-green-soft p-5">
        <div className="mb-3 flex items-center gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-green text-white"><Check className="size-6" strokeWidth={3} /></span>
          <p><b className="block text-xl leading-tight">Order closed</b><span className="num text-sm">Order {order.orderNo}{order.tableName && `, table ${order.tableName}`}</span></p>
        </div>
        {order.compReason && <p className="num mb-3 rounded-2xl bg-lavender-soft px-4 py-2.5 font-bold"><span className="flex items-center gap-2"><Gift className="size-4" /> Complimentary, not for payment</span><span className="block text-sm font-medium">{order.compReason}, menu value {rupees(order.worth)}</span></p>}
        {order.due > 0 && <p className="num mb-3 flex items-center justify-between rounded-2xl bg-warning-soft px-4 py-2.5 font-bold text-warning"><span>{order.due < order.total ? 'Partially paid, still due' : 'Unpaid'}</span><span>{rupees(order.due)}</span></p>}
        {data && <ReceiptFeed order={order} job={data.jobs.filter((j) => j.kind === 'receipt').sort((a, b) => b.id - a.id)[0]} method={label} />}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" disabled={busy} onClick={() => print('receipt')}><Printer /> Customer bill</Button>
        <Button variant="outline" disabled={busy} onClick={() => print('kot')}><RotateCcw /> KOT again</Button>
        <a href={`/print/${order.id}`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}><Printer /> Print bill (browser)</a>
        <a href={`/print/${order.id}?kind=kot`} target="_blank" rel="noreferrer" className={buttonVariants({ variant: 'outline' })}><Printer /> Print KOT (browser)</a>
      </div>
      {jobs}
      {!order.compReason && <BillCustomer order={order} onChange={onChange} />}
      <ShareBill key={order.customer?.id ?? 0} order={order} />
      <Button size="lg" variant="accent" className="w-full" onClick={onDone}><Plus /> New order</Button>
    </div>
  )
}
