'use client'
import { Minus, Plus } from 'lucide-react'
import { useState } from 'react'
import { modPrice, resolveLine } from '@/lib/cart'
import { rupees } from '@/lib/pricing'
import type { Settings } from '@/lib/settings'
import type { CartLine, Menu, ProductDTO } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { Veg } from '../ui/card'
import { Dialog } from '../ui/dialog'
import { Input, Select } from '../ui/form'

const NOTES = ['Less spicy', 'Extra spicy', 'No onion', 'No garlic', 'Well done', 'Cut in 4']

export function Customizer({ product, line, menu, s, onClose, onDone }: { product: ProductDTO; line: CartLine | null; menu: Menu; s: Settings; onClose: () => void; onDone: (l: CartLine) => void }) {
  const sizes = menu.sizes.filter((z) => product.prices[z.id] !== undefined)
  const [x, setX] = useState<CartLine>(
    line ?? {
      productId: product.id, sizeId: product.price === null ? (sizes[Math.min(1, sizes.length - 1)]?.id ?? null) : null, halfId: null, modIds: [], note: '', qty: 1,
      // Start a combo with the first thing that is not sold out.
      choices: product.slots.map((slot) => (slot.options.find((o) => menu.products.find((p) => p.id === o.productId)?.available) ?? slot.options[0]).id),
    },
  )
  const set = (c: Partial<CartLine>) => setX({ ...x, ...c })
  const groups = menu.groups.filter((g) => product.groupIds.includes(g.id))
  const halves = product.allowHalf && x.sizeId !== null ? menu.products.filter((p) => p.allowHalf && p.id !== product.id && p.prices[x.sizeId!] !== undefined) : []
  const r = resolveLine(menu, x, { halfRule: s.pos.halfRule, defaultBps: s.tax.defaultBps })
  const bad = typeof r === 'string' ? r : null

  return (
    <Dialog
      open onClose={onClose} title={product.name} className="sm:max-w-2xl"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !bad && !(e.target instanceof HTMLButtonElement)) (e.preventDefault(), onDone(x))
      }}
    >
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
        {sizes.length > 0 && product.price === null && (
          <Group title="Size">
            {sizes.map((z) => <Choice key={z.id} on={x.sizeId === z.id} onClick={() => set({ sizeId: z.id })} label={z.name} price={rupees(product.prices[z.id])} />)}
          </Group>
        )}
        {halves.length > 0 && (
          <Group title="Half and half" hint={s.pos.halfRule === 'higher' ? 'Charged at the dearer half' : 'Charged at the average'}>
            <Select aria-label="Other half" value={x.halfId ?? ''} onChange={(e) => set({ halfId: e.target.value ? Number(e.target.value) : null })} className="max-w-sm">
              <option value="">Whole {product.name}</option>
              {halves.map((p) => <option key={p.id} value={p.id} disabled={!p.available}>Half {product.name} / Half {p.name}{p.available ? '' : ' (sold out)'}</option>)}
            </Select>
          </Group>
        )}
        {product.slots.map((slot, i) => (
          <Group key={slot.id} title={slot.name}>
            {slot.options.map((o) => {
              const p = menu.products.find((y) => y.id === o.productId)
              if (!p) return null
              const size = menu.sizes.find((z) => z.id === o.sizeId)?.short
              return <Choice key={o.id} on={x.choices[i] === o.id} off={!p.available} onClick={() => set({ choices: x.choices.map((c, n) => (n === i ? o.id : c)) })} label={p.name + (size ? ` (${size})` : '')} price={o.extra ? `+${rupees(o.extra)}` : ''} veg={p.isVeg} />
            })}
          </Group>
        ))}
        {groups.map((g) => (
          <Group key={g.id} title={g.name} hint={g.min ? `Choose ${g.min === g.max ? g.min : `at least ${g.min}`}` : g.max === 1 ? 'Choose one' : undefined}>
            {g.modifiers.map((m) => {
              const on = x.modIds.includes(m.id)
              const mine = g.modifiers.map((y) => y.id)
              const full = x.modIds.filter((y) => mine.includes(y)).length >= g.max
              const price = modPrice(m, x.sizeId)
              return (
                <Choice
                  key={m.id} on={on} off={!m.available || (!on && full && g.max > 1)} veg={m.isVeg} label={m.name} price={price ? `+${rupees(price)}` : ''} multi={g.max > 1}
                  onClick={() => set({ modIds: on ? x.modIds.filter((y) => y !== m.id) : [...(g.max === 1 ? x.modIds.filter((y) => !mine.includes(y)) : x.modIds), m.id] })}
                />
              )
            })}
          </Group>
        ))}
        <Group title="Instructions for the kitchen">
          <Input value={x.note} maxLength={140} placeholder="For example: no onion" onChange={(e) => set({ note: e.target.value })} aria-label="Instructions for the kitchen" />
          <div className="flex flex-wrap gap-2">
            {NOTES.filter((n) => !x.note.includes(n)).map((n) => <button key={n} type="button" onClick={() => set({ note: x.note ? `${x.note}, ${n}` : n })} className="h-9 rounded-full bg-muted px-3.5 text-sm font-semibold active:bg-border">{n}</button>)}
          </div>
        </Group>
      </div>
      <div className="flex items-center gap-3 border-t p-4">
        <Stepper qty={x.qty} onChange={(qty) => set({ qty: Math.max(1, Math.min(99, qty)) })} big />
        <Button size="lg" variant="accent" className="min-w-0 flex-1" disabled={!!bad} onClick={() => onDone(x)}>
          <span className="truncate">{bad ?? `${line ? 'Update' : 'Add'}  ${rupees((r as Exclude<typeof r, string>).unit * x.qty)}`}</span>
        </Button>
      </div>
    </Dialog>
  )
}

const Group = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <fieldset>
    <legend className="mb-2 font-bold">{title} {hint && <span className="text-sm font-medium text-muted-foreground">{hint}</span>}</legend>
    <div className="flex flex-wrap gap-2">{children}</div>
  </fieldset>
)

function Choice({ on, off, label, price, veg, multi, onClick }: { on: boolean; off?: boolean; label: string; price: string; veg?: boolean; multi?: boolean; onClick: () => void }) {
  return (
    <button
      type="button" role={multi ? 'checkbox' : 'radio'} aria-checked={on} disabled={off} onClick={onClick}
      className="flex min-h-12 items-center gap-2 rounded-2xl border px-4 text-left text-sm font-semibold hover:bg-muted disabled:text-muted-foreground disabled:line-through disabled:opacity-60 aria-checked:border-primary aria-checked:bg-primary aria-checked:text-white"
    >
      {veg !== undefined && <Veg veg={veg} />} {label} {price && <span className={cn('num font-medium', on ? 'opacity-80' : 'text-muted-foreground')}>{price}</span>}
    </button>
  )
}

export function Stepper({ qty, onChange, big }: { qty: number; onChange: (q: number) => void; big?: boolean }) {
  const b = cn('grid place-items-center rounded-full bg-background active:bg-border', big ? 'size-12' : 'size-9')
  return (
    <span className="flex shrink-0 items-center rounded-full bg-muted p-1">
      <button type="button" className={b} aria-label="One less" onClick={() => onChange(qty - 1)}><Minus className="size-4" /></button>
      <span className={cn('num text-center font-bold', big ? 'w-11 text-lg' : 'w-8')} aria-label={`Quantity ${qty}`}>{qty}</span>
      <button type="button" className={b} aria-label="One more" onClick={() => onChange(qty + 1)}><Plus className="size-4" /></button>
    </span>
  )
}
