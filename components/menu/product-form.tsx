'use client'
import { ImagePlus, Plus, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { call, send } from '@/lib/client'
import type { Menu, ProductDTO } from '@/lib/types'
import { useSubmit } from '../hooks'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select, Toggle } from '../ui/form'

type Slot = { name: string; options: { productId: number; sizeId: number | null; extra: number }[] }

export function ProductForm({ row, combo, menu, printers, onClose, onDone }: { row: ProductDTO | null; combo: boolean; menu: Menu; printers: { id: number; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [x, setX] = useState(() => ({
    id: row?.id ?? null, categoryId: row?.categoryId ?? 0, name: row?.name ?? '', code: row?.code ?? '', image: row?.image ?? null, isVeg: row?.isVeg ?? true, allowHalf: row?.allowHalf ?? false,
    hsn: row?.hsn ?? '', printerId: row?.printerId ?? null, available: row?.available ?? true, sort: row?.sort ?? menu.products.length, groupIds: row?.groupIds ?? [],
  }))
  const [bySize, setBySize] = useState(row ? row.price === null : false)
  const [price, setPrice] = useState<number | null>(row?.price ?? null)
  const [prices, setPrices] = useState<Record<string, number | null>>(row?.prices ?? {})
  const [gst, setGst] = useState(row?.gstBps === null || !row ? '' : String(row.gstBps / 100))
  const [slots, setSlots] = useState<Slot[]>(row?.slots.map((s) => ({ name: s.name, options: s.options.map(({ productId, sizeId, extra }) => ({ productId, sizeId, extra })) })) ?? [{ name: 'Pizza', options: [] }, { name: 'Drink', options: [] }])
  const file = useRef<HTMLInputElement>(null)
  const { busy, submit } = useSubmit()
  const sized = bySize && !combo
  const set = (c: Partial<typeof x>) => setX({ ...x, ...c })

  const save = (active: boolean) =>
    submit(async () => {
      if (!x.categoryId) throw new Error('Choose a category')
      await call('menu.saveProduct', {
        ...x, active, isCombo: combo, price: sized ? null : price, gstBps: gst.trim() ? Math.round(Number(gst) * 100) : null,
        prices: Object.fromEntries(sized ? Object.entries(prices).filter((e): e is [string, number] => e[1] !== null && menu.sizes.some((z) => z.id === Number(e[0]))) : []), slots: combo ? slots : [],
      })
      onDone()
    }, active ? 'Saved' : `${x.name} removed from the menu`)

  return (
    <Dialog open onClose={onClose} title={row ? `Edit ${row.name}` : combo ? 'Add combo' : 'Add product'} className="sm:max-w-2xl">
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => (e.preventDefault(), void save(true))}>
        <div className="space-y-5 overflow-y-auto p-6">
          <div className="flex gap-4">
            <button type="button" onClick={() => file.current?.click()} className="grid size-24 shrink-0 place-items-center overflow-hidden rounded-2xl border border-dashed text-xs text-muted-foreground hover:bg-muted" aria-label="Choose a photo">
              {x.image ? <img src={x.image} alt="" className="size-full object-contain" /> : <span className="grid justify-items-center gap-1"><ImagePlus className="size-5" /> Photo</span>}
            </button>
            <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void submit(async () => set({ image: (await send<{ url: string }>('/api/images', await shrink(f))).url }))
            }} />
            <div className="grid flex-1 gap-4 sm:grid-cols-2">
              <Field label="Name"><Input required autoFocus maxLength={60} value={x.name} onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label="Category"><Select required value={x.categoryId || ''} onChange={(e) => set({ categoryId: Number(e.target.value) })}><option value="" disabled>Choose</option>{menu.categories.map((c) => <option key={c.id} value={c.id}>{c.parentId ? `${menu.categories.find((p) => p.id === c.parentId)?.name}: ${c.name}` : c.name}</option>)}</Select></Field>
              <Segmented label="Veg or non-veg" className="sm:col-span-2" value={x.isVeg ? 'veg' : 'non'} onChange={(v) => set({ isVeg: v === 'veg' })} options={[{ value: 'veg', label: 'Veg' }, { value: 'non', label: 'Non-veg' }]} />
            </div>
          </div>
          {!combo && menu.sizes.length > 0 && <Toggle label="Sold in sizes" checked={bySize} onChange={setBySize} />}
          {sized ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{menu.sizes.map((z) => <Field key={z.id} label={z.name}><MoneyInput value={prices[z.id] ?? null} onChange={(v) => setPrices({ ...prices, [z.id]: v })} placeholder="Not sold" /></Field>)}</div>
          ) : <Field label={combo ? 'Combo price' : 'Price'} className="max-w-xs"><MoneyInput required value={price} onChange={setPrice} /></Field>}
          {sized && <Toggle label="Can be half of a half-and-half" checked={x.allowHalf} onChange={(allowHalf) => set({ allowHalf })} />}

          {combo && slots.map((s, i) => (
            <fieldset key={i} className="space-y-2 rounded-2xl bg-muted p-4">
              <div className="flex items-end gap-2"><Field label={`Choice ${i + 1}`} className="flex-1"><Input required value={s.name} onChange={(e) => setSlots(slots.map((y, n) => (n === i ? { ...y, name: e.target.value } : y)))} /></Field><Button variant="ghost" size="icon" aria-label="Remove this choice" onClick={() => setSlots(slots.filter((_, n) => n !== i))}><Trash2 /></Button></div>
              {s.options.map((o, k) => {
                const p = menu.products.find((y) => y.id === o.productId)
                const change = (c: Partial<typeof o> | null) => setSlots(slots.map((y, n) => (n === i ? { ...y, options: c ? y.options.map((z, m) => (m === k ? { ...z, ...c } : z)) : y.options.filter((_, m) => m !== k) } : y)))
                return (
                  <div key={k} className="flex flex-wrap items-center gap-2">
                    <span className="min-w-32 flex-1 font-semibold">{p?.name ?? 'Removed product'}</span>
                    {p && p.price === null && <Select aria-label="Size" className="w-36" value={o.sizeId ?? ''} onChange={(e) => change({ sizeId: Number(e.target.value) })}>{menu.sizes.filter((z) => p.prices[z.id] !== undefined).map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</Select>}
                    <MoneyInput aria-label="Extra charge" title="Extra charge" className="w-28" value={o.extra} onChange={(v) => change({ extra: v ?? 0 })} />
                    <Button variant="ghost" size="icon" aria-label={`Remove ${p?.name}`} onClick={() => change(null)}><Trash2 /></Button>
                  </div>
                )
              })}
              <Select aria-label="Add an option" value="" onChange={(e) => {
                const p = menu.products.find((y) => y.id === Number(e.target.value))!
                const sizeId = p.price === null ? (menu.sizes.find((z) => p.prices[z.id] !== undefined)?.id ?? null) : null
                setSlots(slots.map((y, n) => (n === i ? { ...y, options: [...y.options, { productId: p.id, sizeId, extra: 0 }] } : y)))
              }}><option value="" disabled>Add an option…</option>{menu.products.filter((p) => !p.isCombo).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
            </fieldset>
          ))}
          {combo && <Button variant="outline" size="sm" onClick={() => setSlots([...slots, { name: '', options: [] }])}><Plus /> Add a choice</Button>}

          {menu.groups.length > 0 && (
            <fieldset><legend className="mb-2 text-sm font-semibold">Extras offered with it</legend><div className="flex flex-wrap gap-2">{menu.groups.map((g) => {
              const on = x.groupIds.includes(g.id)
              return <button key={g.id} type="button" aria-pressed={on} onClick={() => set({ groupIds: on ? x.groupIds.filter((i) => i !== g.id) : [...x.groupIds, g.id] })} className="h-10 rounded-full border px-4 text-sm font-semibold aria-pressed:bg-primary aria-pressed:text-white">{g.name}</button>
            })}</div></fieldset>
          )}
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="GST %" hint="Empty: shop default"><Input inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value)} /></Field>
            <Field label="HSN / SAC"><Input maxLength={8} value={x.hsn} onChange={(e) => set({ hsn: e.target.value })} /></Field>
            <Field label="Code" hint="For quick search"><Input maxLength={12} value={x.code} onChange={(e) => set({ code: e.target.value })} /></Field>
            <Field label="Position"><Input inputMode="numeric" value={x.sort} onChange={(e) => set({ sort: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></Field>
          </div>
          {printers.length > 1 && <Field label="Kitchen printer" className="max-w-xs"><Select value={x.printerId ?? ''} onChange={(e) => set({ printerId: Number(e.target.value) || null })}><option value="">Same as its category</option>{printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>}
        </div>
        <div className="flex gap-2 border-t p-4">
          {row && <Button variant="danger-outline" disabled={busy} onClick={() => window.confirm(`Remove ${row.name} from the menu? Old bills keep it.`) && save(false)}><Trash2 /> Remove</Button>}
          <Button type="submit" className="flex-1" disabled={busy}>Save</Button>
        </div>
      </form>
    </Dialog>
  )
}

/** Make a phone photo small enough for the till. */
async function shrink(file: File): Promise<Blob> {
  const img = await createImageBitmap(file).catch(() => {
    throw new Error('This file is not a photo the browser can open.')
  })
  const scale = Math.min(1, 600 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * scale)
  c.height = Math.round(img.height * scale)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  const blob = (type: string) => new Promise<Blob | null>((r) => c.toBlob(r, type, 0.85))
  const webp = await blob('image/webp')
  return webp?.type === 'image/webp' ? webp : (await blob('image/jpeg'))!
}
