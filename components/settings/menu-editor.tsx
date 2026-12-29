'use client'
import { ImagePlus, Plus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/client'
import type { MenuTable } from '@/lib/menu'
import { rupees, toPaise } from '@/lib/pricing'
import type { Addon, Category, Menu, Product, Size } from '@/lib/types'
import { cn } from '@/lib/utils'
import { VegMark } from '../billing/billing'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input, Select, Toggle } from '../ui/form'
import { Rate } from './settings-screen'

type AnyRow = Size | Category | Product | Addon
type Draft = Partial<Omit<Product, 'id'>> & Partial<Pick<Addon, 'kind'>> & Partial<Pick<Size, 'short'>> & { id: number | null; name: string; sort: number; active: boolean }

const TEXT: Record<MenuTable, { title: string; about: string; add: string }> = {
  products: { title: 'Menu items', about: 'Everything on the billing screen.', add: 'Add item' },
  addons: { title: 'Toppings and crusts', about: 'Extras that can be added to a pizza, with their charge for each size.', add: 'Add extra' },
  sizes: { title: 'Pizza sizes', about: 'Prices for each size are set on the item.', add: 'Add size' },
  categories: { title: 'Categories', about: 'The list on the left of the billing screen.', add: 'Add category' },
}

export function MenuEditor({ table, menu }: { table: MenuTable; menu: Menu }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const place = (r: AnyRow) =>
    'categoryId' in r ? menu.categories.findIndex((c) => c.id === r.categoryId) : 'kind' in r ? +(r.kind === 'topping') : 0
  const rows = [...(menu[table] as AnyRow[])].sort((a, b) => place(a) - place(b))
  const sizes = menu.sizes.filter((s) => s.active)
  const priceText = (r: AnyRow) => {
    if (table === 'products') {
      const p = r as Product
      return p.price !== null ? rupees(p.price) : sizes.filter((s) => p.prices[s.id] !== undefined).map((s) => `${s.short} ${rupees(p.prices[s.id])}`).join('   ')
    }
    if (table === 'addons') return sizes.map((s) => `${s.short} ${rupees((r as Addon).prices[s.id] ?? (r as Addon).price)}`).join('   ')
    return table === 'sizes' ? (r as Size).short : ''
  }
  const groupOf = (r: AnyRow) =>
    table === 'products' ? (menu.categories.find((c) => c.id === (r as Product).categoryId)?.name ?? '')
    : table === 'addons' ? ((r as Addon).kind === 'crust' ? 'Crust' : 'Topping') : ''
  const blank = (): Draft => ({
    id: null, name: '', active: true, sort: Math.min(9999, Math.max(-1, ...rows.map((r) => r.sort)) + 1),
    ...(table === 'products' && { categoryId: menu.categories[0]?.id, image: null, isVeg: true, price: null, prices: {}, gstBps: null, customizable: true }),
    ...(table === 'addons' && { kind: 'topping' as const, isVeg: true, price: 0, prices: {} }),
    ...(table === 'sizes' && { short: '' }),
  })
  return (
    <section className="max-w-4xl">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{TEXT[table].title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{TEXT[table].about}</p>
        </div>
        <Button onClick={() => setDraft(blank())}><Plus />{TEXT[table].add}</Button>
      </div>
      <ul className="divide-y rounded-xl border">
        {rows.map((r) => (
          <li key={r.id}>
            <button onClick={() => setDraft({ ...r })} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted">
              {table === 'products' && (
                (r as Product).image
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={(r as Product).image!} alt="" loading="lazy" className="h-9 w-18 rounded-md bg-muted object-cover" />
                  : <span className="h-9 w-18 rounded-md bg-muted" />
              )}
              {'isVeg' in r && <VegMark isVeg={r.isVeg} />}
              <span className={cn('min-w-0 flex-1', !r.active && 'text-muted-foreground')}>
                <span className="font-medium">{r.name}</span>
                <span className="ml-2 text-sm text-muted-foreground">{groupOf(r)}</span>
                {!r.active && <span className="ml-2 rounded bg-border px-1.5 py-0.5 text-xs">Hidden</span>}
              </span>
              <span className="num text-sm whitespace-pre text-muted-foreground max-sm:hidden">{priceText(r)}</span>
            </button>
          </li>
        ))}
        {!rows.length && <li className="p-6 text-center text-muted-foreground">Nothing here yet.</li>}
      </ul>
      {draft && <EditDialog key={draft.id ?? 'new'} table={table} menu={menu} start={draft} onClose={() => setDraft(null)} />}
    </section>
  )
}

const asText = (p: number | null | undefined) => (p === null || p === undefined ? '' : String(p / 100))

function EditDialog({ table, menu, start, onClose }: { table: MenuTable; menu: Menu; start: Draft; onClose: () => void }) {
  const router = useRouter()
  const [d, setD] = useState(start)
  const [sized, setSized] = useState(table === 'addons' || start.price === null)
  const [single, setSingle] = useState(asText(start.price))
  const [bySize, setBySize] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      menu.sizes.map((s) => [s.id, asText(start.prices?.[s.id] ?? (table === 'addons' && start.id !== null ? start.price : null))]),
    ),
  )
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<Draft>) => setD((c) => ({ ...c, ...p }))
  const sizes = menu.sizes.filter((s) => s.active)

  async function save() {
    const row: Record<string, unknown> = { ...d }
    if (table === 'products' || table === 'addons') {
      const prices: Record<string, number> = {}
      if (sized)
        for (const [id, text] of Object.entries(bySize)) {
          if (!text.trim()) continue
          const v = toPaise(text)
          if (v === null) return void toast.error(`"${text}" is not a price`)
          prices[id] = v
        }
      const one = sized ? null : toPaise(single)
      if (!sized && one === null) return void toast.error('Enter a price like 99 or 49.50')
      if (sized && !Object.keys(prices).length) return void toast.error('Enter a price for at least one size')
      row.prices = prices
      // An extra on an item without sizes uses its lowest charge.
      row.price = table === 'addons' ? Math.min(...Object.values(prices)) : one
    }
    setBusy(true)
    try {
      await api('PUT', `/api/menu/${table}`, row)
      toast.success(`${d.name} saved`)
      router.refresh()
      onClose()
    } catch (e) {
      toast.error((e as Error).message)
    }
    setBusy(false)
  }

  return (
    <Dialog open onClose={onClose} title={d.id === null ? TEXT[table].add : `Edit ${start.name}`}>
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => (e.preventDefault(), save())}>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <Field label="Name"><Input value={d.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} /></Field>
          {table === 'sizes' && <Field label="Short label" hint="Shown on the price button, for example M"><Input value={d.short} maxLength={4} onChange={(e) => set({ short: e.target.value })} /></Field>}
          {table === 'products' && (
            <>
              <Field label="Category">
                <Select value={d.categoryId} onChange={(e) => set({ categoryId: Number(e.target.value) })}>
                  {menu.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </Select>
              </Field>
              <ImagePicker value={d.image ?? null} onChange={(image) => set({ image })} />
              <Toggle label="Sold in sizes" checked={sized} onChange={setSized} />
            </>
          )}
          {table === 'addons' && (
            <Field label="Type">
              <Select value={d.kind} onChange={(e) => set({ kind: e.target.value as Addon['kind'] })}>
                <option value="topping">Topping (choose any number)</option>
                <option value="crust">Crust (choose one)</option>
              </Select>
            </Field>
          )}
          {(table === 'products' || table === 'addons') &&
            (sized ? (
              <div className="grid grid-cols-3 gap-3">
                {sizes.map((s) => (
                  <Field key={s.id} label={`${s.name} (₹)`}>
                    <Input className="num" inputMode="decimal" value={bySize[s.id] ?? ''} placeholder={table === 'products' ? 'Not sold' : '0'} onChange={(e) => setBySize({ ...bySize, [s.id]: e.target.value })} />
                  </Field>
                ))}
              </div>
            ) : (
              <Field label="Price (₹)"><Input className="num" inputMode="decimal" value={single} onChange={(e) => setSingle(e.target.value)} /></Field>
            ))}
          {table === 'products' && <Field label="GST rate"><Rate inherit value={d.gstBps ?? null} onChange={(gstBps) => set({ gstBps })} /></Field>}
          {table === 'products' && <Toggle label="Allow crust and toppings" checked={!!d.customizable} onChange={(v) => set({ customizable: v })} />}
          {(table === 'products' || table === 'addons') && <Toggle label="Vegetarian" checked={!!d.isVeg} onChange={(v) => set({ isVeg: v })} />}
          <Toggle label="Show on the billing screen" hint="Turn off when it is not available." checked={d.active} onChange={(v) => set({ active: v })} />
          <Field label="Position" hint="Lower numbers come first."><Input className="num w-28" inputMode="numeric" value={d.sort} onChange={(e) => set({ sort: Math.min(9999, Number(e.target.value.replace(/\D/g, ''))) })} /></Field>
        </div>
        <div className="flex justify-end gap-2 border-t p-4">
          <Button variant="outline" onClick={onClose}>Close</Button>
          <Button type="submit" disabled={busy || !d.name.trim()}>Save</Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Shrink photos in the browser first, so the billing screen stays fast. */
async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const w = 480
  const h = 240
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const k = Math.max(w / bmp.width, h / bmp.height)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bmp, (w - bmp.width * k) / 2, (h - bmp.height * k) / 2, bmp.width * k, bmp.height * k)
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Cannot read that image'))), 'image/webp', 0.82))
}

function ImagePicker({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const pick = async (file: File | undefined) => {
    if (!file) return
    try {
      onChange((await api<{ url: string }>('POST', '/api/images', await shrink(file))).url)
    } catch {
      toast.error('That picture could not be used. Try a JPG or PNG photo.')
    }
  }
  return (
    <div className="flex items-center gap-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {value ? <img src={value} alt="" className="h-20 w-40 rounded-lg border bg-muted object-cover" /> : <span className="h-20 w-40 rounded-lg border bg-muted" />}
      <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border px-4 text-sm font-medium focus-within:outline-2 focus-within:outline-primary hover:bg-muted">
        <ImagePlus className="size-4" />{value ? 'Change picture' : 'Add picture'}
        <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {value && <Button variant="ghost" onClick={() => onChange(null)}>Remove</Button>}
    </div>
  )
}
