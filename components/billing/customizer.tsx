'use client'
import { Check, Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { addonPrice, resolveLine } from '@/lib/cart'
import { rupees } from '@/lib/pricing'
import type { CartLine, Menu, Product } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Input } from '../ui/form'
import { VegMark } from './billing'

const QUICK_NOTES = ['Less spicy', 'Extra spicy', 'Well done', 'No onion', 'No garlic', 'Cut in squares']

type Props = {
  menu: Menu
  product: Product
  line?: CartLine
  defaultBps: number
  onClose: () => void
  onSave: (l: CartLine) => void
}

export function Customizer({ menu, product, line, defaultBps, onClose, onSave }: Props) {
  const sizes = menu.sizes.filter((s) => product.prices[s.id] !== undefined)
  const [l, setL] = useState<CartLine>(
    line ?? {
      productId: product.id,
      // The middle size is the usual choice.
      sizeId: product.price === null ? (sizes[Math.floor(sizes.length / 2)]?.id ?? null) : null,
      crustId: null, toppingIds: [], note: '', qty: 1,
    },
  )
  const set = (p: Partial<CartLine>) => setL((c) => ({ ...c, ...p }))
  const item = resolveLine(menu, l, defaultBps)
  const crusts = menu.addons.filter((a) => a.kind === 'crust')
  const toppings = menu.addons.filter((a) => a.kind === 'topping')
  const save = () => item && onSave({ ...l, note: l.note.trim() })
  const choice = (active: boolean) =>
    cn('min-h-14 rounded-lg border px-3 py-2 text-left', active ? 'border-primary bg-primary-soft ring-1 ring-primary' : 'hover:bg-muted')

  return (
    <Dialog
      open
      onClose={onClose}
      title={product.name}
      className="sm:max-w-2xl"
      onOpenAutoFocus={(e) => {
        // Focus the dialog itself so number keys and Enter work at once.
        e.preventDefault()
        ;(e.currentTarget as HTMLElement).focus()
      }}
      onKeyDown={(e) => {
        const el = e.target as HTMLElement
        const size = el.tagName !== 'INPUT' && /^[1-9]$/.test(e.key) && sizes[Number(e.key) - 1]
        if (size) set({ sizeId: size.id })
        if (e.key === 'Enter' && el.tagName !== 'BUTTON') (e.preventDefault(), save())
      }}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
        {sizes.length > 0 && (
          <Group label="Size">
            <div className="grid auto-cols-fr grid-flow-col gap-2">
              {sizes.map((s) => (
                <button key={s.id} aria-pressed={l.sizeId === s.id} onClick={() => set({ sizeId: s.id })} className={choice(l.sizeId === s.id)}>
                  <span className="block text-sm font-semibold">{s.name}</span>
                  <span className="num text-sm text-muted-foreground">{rupees(product.prices[s.id])}</span>
                </button>
              ))}
            </div>
          </Group>
        )}
        {product.customizable && crusts.length > 0 && (
          <Group label="Crust">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button aria-pressed={l.crustId === null} onClick={() => set({ crustId: null })} className={choice(l.crustId === null)}>
                <span className="block text-sm font-semibold">Regular</span>
                <span className="text-sm text-muted-foreground">Included</span>
              </button>
              {crusts.map((a) => (
                <button key={a.id} aria-pressed={l.crustId === a.id} onClick={() => set({ crustId: a.id })} className={choice(l.crustId === a.id)}>
                  <span className="block text-sm font-semibold">{a.name}</span>
                  <span className="num text-sm text-muted-foreground">{addonPrice(a, l.sizeId) ? `+${rupees(addonPrice(a, l.sizeId))}` : 'Included'}</span>
                </button>
              ))}
            </div>
          </Group>
        )}
        {product.customizable && toppings.length > 0 && (
          <Group label="Extra cheese and toppings">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {toppings.map((a) => {
                const on = l.toppingIds.includes(a.id)
                return (
                  <button
                    key={a.id} aria-pressed={on} className={cn(choice(on), 'flex items-center gap-2')}
                    onClick={() => set({ toppingIds: on ? l.toppingIds.filter((x) => x !== a.id) : [...l.toppingIds, a.id] })}
                  >
                    <VegMark isVeg={a.isVeg} />
                    <span className="flex-1 text-sm leading-tight font-semibold">{a.name}</span>
                    {on ? <Check className="size-4 text-primary" /> : <span className="num text-sm text-muted-foreground">+{rupees(addonPrice(a, l.sizeId))}</span>}
                  </button>
                )
              })}
            </div>
          </Group>
        )}
        <Group label="Instructions for the kitchen">
          <Input value={l.note} maxLength={140} aria-label="Instructions" placeholder="For example: half without olives" onChange={(e) => set({ note: e.target.value })} />
          <div className="mt-2 flex flex-wrap gap-2">
            {QUICK_NOTES.map((n) => {
              const parts = l.note.split(',').map((x) => x.trim()).filter(Boolean)
              const on = parts.includes(n)
              return (
                <button
                  key={n} aria-pressed={on}
                  onClick={() => set({ note: (on ? parts.filter((x) => x !== n) : [...parts, n]).join(', ').slice(0, 140) })}
                  className={cn('h-9 rounded-full border px-3.5 text-sm', on ? 'border-primary bg-primary-soft font-medium text-primary' : 'hover:bg-muted')}
                >
                  {n}
                </button>
              )
            })}
          </div>
        </Group>
      </div>
      <div className="flex gap-3 border-t p-4">
        <div className="flex items-center rounded-lg border">
          <button aria-label="One less" disabled={l.qty <= 1} onClick={() => set({ qty: l.qty - 1 })} className="grid h-full w-12 place-items-center disabled:opacity-30"><Minus className="size-5" /></button>
          <span className="num w-8 text-center text-lg font-semibold">{l.qty}</span>
          <button aria-label="One more" disabled={l.qty >= 99} onClick={() => set({ qty: l.qty + 1 })} className="grid h-full w-12 place-items-center"><Plus className="size-5" /></button>
        </div>
        <Button size="lg" className="num flex-1 justify-between" disabled={!item} onClick={save}>
          <span>{line ? 'Update item' : 'Add to bill'}</span>
          <span>{item && rupees(item.unit * l.qty)}</span>
        </Button>
      </div>
    </Dialog>
  )
}

const Group = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <section>
    <h3 className="mb-2 text-sm font-medium text-muted-foreground">{label}</h3>
    {children}
  </section>
)
