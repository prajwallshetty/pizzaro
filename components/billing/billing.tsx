'use client'
import { Keyboard, Search, SlidersHorizontal, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { resolveLine } from '@/lib/cart'
import { api, ApiError } from '@/lib/client'
import { calcBill, rupees, toPaise, type Discount, type TaxRules } from '@/lib/pricing'
import type { CartLine, Menu, Order, PaymentMethod, Product } from '@/lib/types'
import { cn } from '@/lib/utils'
import { usePrintStatus } from '../print-status'
import { Dialog } from '../ui/dialog'
import { Input } from '../ui/form'
import { CartPanel } from './cart-panel'
import { Customizer } from './customizer'
import { PaymentDialog } from './payment-dialog'
import { useCart } from './use-cart'

const SHORTCUTS = [
  ['F2 or /', 'Search the menu'],
  ['Enter', 'In search: pick the first result'],
  ['Alt + 1 to 9', 'Switch category'],
  ['+ and -', 'Change quantity of the last item'],
  ['F4', 'Discount'],
  ['F9', 'Take payment'],
  ['1 to 4, then Enter', 'In payment: choose method, confirm'],
  ['Esc', 'Close or clear search'],
]

export type VegFlag = { isVeg: boolean }
export const VegMark = ({ isVeg }: VegFlag) => (
  <span
    role="img"
    aria-label={isVeg ? 'Veg' : 'Non-veg'}
    className={cn('grid size-3.5 shrink-0 place-items-center rounded-[3px] border-[1.5px]', isVeg ? 'border-[#1a8a3f]' : 'border-[#a8321f]')}
  >
    <span className={cn('size-1.5 rounded-full', isVeg ? 'bg-[#1a8a3f]' : 'bg-[#a8321f]')} />
  </span>
)

export function Billing({ menu, tax, receiptOn }: { menu: Menu; tax: TaxRules & { defaultBps: number }; receiptOn: boolean }) {
  const router = useRouter()
  const { follow } = usePrintStatus()
  const { cart, patch, add, replace, step, remove, reset } = useCart()
  const [category, setCategory] = useState<number | null>(menu.categories[0]?.id ?? null)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ product: Product; line?: CartLine; index?: number } | null>(null)
  const [paying, setPaying] = useState(false)
  const [saving, setSaving] = useState(false)
  const [help, setHelp] = useState(false)
  const [cartOpen, setCartOpen] = useState(false)
  const [lastOrder, setLastOrder] = useState<Order | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const discountBox = useRef<HTMLInputElement>(null)
  const sending = useRef(false)

  const lines = useMemo(
    () => cart.lines.map((l) => ({ line: l, item: resolveLine(menu, l, tax.defaultBps) })),
    [cart.lines, menu, tax.defaultBps],
  )
  const parsed = cart.discountText.trim() ? toPaise(cart.discountText) : 0
  const discountBad = parsed === null || (cart.discountType === 'percent' && parsed > 10000)
  // "10" percent is 1000 basis points, the same x100 scale as rupees to paise.
  const discount: Discount = { type: cart.discountType, value: discountBad ? 0 : parsed! }
  const totals = calcBill(
    lines.flatMap(({ line, item }) => (item ? [{ unit: item.unit, qty: line.qty, gstBps: item.gstBps }] : [])),
    discount,
    tax,
  )
  const count = cart.lines.reduce((a, l) => a + l.qty, 0)
  const ready = count > 0 && !discountBad && lines.every((l) => l.item)

  const activeCategories = useMemo(() => new Set(menu.categories.map((c) => c.id)), [menu])
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return menu.products.filter((p) =>
      !activeCategories.has(p.categoryId)
        ? false
        : words.length
          ? words.every((w) => p.name.toLowerCase().includes(w))
          : category === null || p.categoryId === category,
    )
  }, [menu, query, category, activeCategories])

  const plain = (p: Product, sizeId: number | null): CartLine => ({
    productId: p.id, sizeId, crustId: null, toppingIds: [], note: '', qty: 1,
  })
  const pick = (p: Product) => (p.price === null ? setEditing({ product: p }) : add(plain(p, null)))

  const openPayment = useCallback(() => {
    if (ready) setPaying(true)
  }, [ready])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paying || editing || help) return
      const typing = e.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)
      const last = cart.lines.length - 1
      if (e.key === 'F9') openPayment()
      else if (e.key === 'F2' || (e.key === '/' && !typing)) search.current?.focus()
      else if (e.key === 'F4' && !e.altKey) discountBox.current?.focus()
      else if (e.altKey && /^Digit[1-9]$/.test(e.code)) {
        const c = menu.categories[Number(e.code.slice(5)) - 1]
        if (!c) return
        setQuery('')
        setCategory(c.id)
      } else if (!typing && (e.key === '+' || e.key === '=') && last >= 0) step(last, 1)
      else if (!typing && e.key === '-' && last >= 0) step(last, -1)
      else if (!typing && e.key === '?') setHelp(true)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const finish = (order: Order) => {
    setLastOrder(order)
    follow(order.id)
    reset()
    setPaying(false)
    setCartOpen(false)
    setQuery('')
  }

  async function confirm(method: PaymentMethod, note: string) {
    if (sending.current) return
    sending.current = true
    setSaving(true)
    try {
      const { order } = await api<{ order: Order }>('POST', '/api/orders', {
        clientRef: cart.ref,
        lines: cart.lines,
        discount,
        note: cart.note,
        payment: { method, note },
        expectedTotal: totals.total,
      })
      finish(order)
    } catch (e) {
      const err = e as ApiError
      if (err.code === 'ALREADY_BILLED') {
        // An earlier attempt did get through, although its answer was lost.
        finish(err.data as Order)
        toast.warning(err.message, { duration: 20000 })
      } else if (err.code === 'MENU_CHANGED') {
        setPaying(false)
        router.refresh()
        toast.error(err.message, { duration: 10000 })
      } else if (err.code === 'OFFLINE') {
        toast.error('No answer from the billing server. Press confirm again; the bill will not be made twice.', { duration: 10000 })
      } else toast.error(err.message)
    } finally {
      sending.current = false
      setSaving(false)
    }
  }

  return (
    <div className="flex h-full flex-col md:grid md:grid-cols-[128px_minmax(0,1fr)_300px] lg:grid-cols-[168px_minmax(0,1fr)_380px]">
      <aside className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 md:flex-col md:overflow-y-auto md:border-r md:border-b-0 md:p-2 lg:p-3">
        {[...menu.categories.map((c) => ({ id: c.id as number | null, name: c.name })), { id: null, name: 'All items' }].map((c) => {
          const active = !query && category === c.id
          return (
            <button
              key={c.id ?? 'all'}
              aria-pressed={active}
              onClick={() => (setCategory(c.id), setQuery(''))}
              className={cn(
                'h-11 shrink-0 rounded-lg px-4 text-left md:px-3 lg:px-4 font-medium whitespace-nowrap md:h-14 md:whitespace-normal',
                active ? 'bg-primary text-white' : 'hover:bg-muted',
              )}
            >
              {c.name}
            </button>
          )
        })}
      </aside>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex gap-2 p-3 pb-0 lg:p-4 lg:pb-0">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-3 left-3 size-5 text-muted-foreground" />
            <Input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && query.trim() && shown[0]) {
                  pick(shown[0])
                  setQuery('')
                }
                if (e.key === 'Escape') (setQuery(''), e.currentTarget.blur())
              }}
              placeholder="Search menu (F2)"
              aria-label="Search menu"
              className="h-11 pl-10 text-base sm:text-base"
            />
            {query && (
              <button aria-label="Clear search" onClick={() => setQuery('')} className="absolute top-0.5 right-0.5 grid size-10 place-items-center">
                <X className="size-4" />
              </button>
            )}
          </div>
          <button
            aria-label="Keyboard shortcuts"
            onClick={() => setHelp(true)}
            className="hidden size-11 place-items-center rounded-lg border hover:bg-muted lg:grid"
          >
            <Keyboard className="size-5" />
          </button>
        </div>
        <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3 overflow-y-auto p-3 lg:grid-cols-[repeat(auto-fill,minmax(204px,1fr))] lg:p-4">
          {shown.map((p) => (
            <ProductCard key={p.id} product={p} menu={menu} onPick={() => pick(p)} onAdd={(sizeId) => add(plain(p, sizeId))} />
          ))}
          {!shown.length && (
            <p className="col-span-full py-16 text-center text-muted-foreground">
              {query ? `Nothing on the menu matches "${query}".` : 'No items here yet. Add them in Settings.'}
            </p>
          )}
        </div>
      </section>

      <CartPanel
        {...{ cart, lines, totals, tax, count, ready, discountBad, lastOrder, receiptOn }}
        open={cartOpen}
        setOpen={setCartOpen}
        discountRef={discountBox}
        onPatch={patch}
        onStep={step}
        onRemove={remove}
        onClear={reset}
        onEdit={(index) => {
          const line = cart.lines[index]
          const product = menu.products.find((p) => p.id === line.productId)
          if (product) setEditing({ product, line, index })
        }}
        onCharge={openPayment}
      />

      {editing && (
        <Customizer
          key={`${editing.product.id}-${editing.index}`}
          menu={menu}
          product={editing.product}
          line={editing.line}
          defaultBps={tax.defaultBps}
          onClose={() => setEditing(null)}
          onSave={(line) => {
            if (editing.index === undefined) add(line)
            else replace(editing.index, line)
            setEditing(null)
          }}
        />
      )}
      {paying && <PaymentDialog total={totals.total} count={count} saving={saving} onClose={() => !saving && setPaying(false)} onConfirm={confirm} />}
      <Dialog open={help} onClose={() => setHelp(false)} title="Keyboard shortcuts" className="sm:max-w-md">
        <dl className="divide-y px-5 pb-4">
          {SHORTCUTS.map(([k, what]) => (
            <div key={k} className="flex justify-between gap-4 py-2.5 text-sm">
              <dt className="font-semibold">{k}</dt>
              <dd className="text-right text-muted-foreground">{what}</dd>
            </div>
          ))}
        </dl>
      </Dialog>
    </div>
  )
}

function ProductCard({ product: p, menu, onPick, onAdd }: { product: Product; menu: Menu; onPick: () => void; onAdd: (sizeId: number) => void }) {
  const sizes = menu.sizes.filter((s) => p.prices[s.id] !== undefined)
  const sized = p.price === null
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border">
      <button onClick={onPick} aria-label={sized ? `Customise ${p.name}` : `Add ${p.name}`} className="group flex flex-1 flex-col text-left hover:bg-muted active:bg-border">
        <span className="relative block w-full bg-muted">
          {p.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.image} alt="" loading="lazy" decoding="async" className="aspect-[2/1] w-full object-cover" />
          ) : (
            <span className="grid aspect-[2/1] place-items-center text-3xl font-semibold text-muted-foreground/40">{p.name.slice(0, 1)}</span>
          )}
          {sized && p.customizable && (
            <span className="absolute top-2 right-2 grid size-8 place-items-center rounded-lg border bg-background text-muted-foreground group-hover:text-foreground">
              <SlidersHorizontal className="size-4" />
            </span>
          )}
        </span>
        <span className="flex w-full items-start gap-2 px-3 py-2.5">
          <span className="mt-1"><VegMark isVeg={p.isVeg} /></span>
          <span className="flex-1 leading-snug font-semibold">{p.name}</span>
          {!sized && <span className="num font-semibold">{rupees(p.price!)}</span>}
        </span>
      </button>
      {sized && (
        <div className="grid auto-cols-fr grid-flow-col divide-x border-t">
          {sizes.map((s) => (
            <button
              key={s.id}
              onClick={() => onAdd(s.id)}
              aria-label={`Add ${p.name}, ${s.name}, ${rupees(p.prices[s.id])}`}
              className="h-14 hover:bg-primary-soft active:bg-primary active:text-white"
            >
              <span className="block text-xs font-medium opacity-70">{s.short}</span>
              <span className="num block font-semibold">{rupees(p.prices[s.id])}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
