'use client'
import { Plus, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { call } from '@/lib/client'
import type { CategoryDTO, GroupDTO, Menu, SizeDTO } from '@/lib/types'
import type { OutputOf } from '@/lib/server/actions'
import { useSubmit } from '../hooks'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select } from '../ui/form'

type Props<T> = { row: T | null; menu: Menu; onClose: () => void; onDone: () => void }
const digits = (v: string) => Number(v.replace(/\D/g, '')) || 0

function Sheet({ title, name, wide, removable, onClose, onSave, onDone, children }: { title: string; name?: string; wide?: boolean; removable: boolean; onClose: () => void; onSave: (active: boolean) => Promise<unknown>; onDone: () => void; children: ReactNode }) {
  const { busy, submit } = useSubmit()
  const save = async (active: boolean) => (await submit(() => onSave(active), active ? 'Saved' : 'Removed')) && onDone()
  return (
    <Dialog open onClose={onClose} title={title} className={wide ? 'sm:max-w-3xl' : undefined}>
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={(e) => (e.preventDefault(), void save(true))}>
        <div className="space-y-4 overflow-y-auto p-6">{children}</div>
        <div className="flex gap-2 border-t p-4">
          {removable && <Button variant="danger-outline" disabled={busy} onClick={() => window.confirm(`Remove ${name}? Old bills are not affected.`) && void save(false)}><Trash2 /> Remove</Button>}
          <Button type="submit" className="flex-1" disabled={busy}>Save</Button>
        </div>
      </form>
    </Dialog>
  )
}

export function CategoryForm({ row, menu, printers, ...p }: Props<CategoryDTO> & { printers: { id: number; name: string }[] }) {
  const [x, setX] = useState({ name: row?.name ?? '', parentId: row?.parentId ?? null, printerId: row?.printerId ?? null, sort: row?.sort ?? menu.categories.length, available: row?.available ?? true })
  return (
    <Sheet {...p} title={row ? `Edit ${row.name}` : 'Add category'} name={row?.name} removable={!!row} onSave={(active) => call('menu.saveCategory', { id: row?.id ?? null, ...x, active })}>
      <Field label="Name"><Input required autoFocus maxLength={40} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
      <Field label="Inside" hint="Choose one to make this a subcategory"><Select value={x.parentId ?? ''} onChange={(e) => setX({ ...x, parentId: Number(e.target.value) || null })}><option value="">Top level</option>{menu.categories.filter((c) => !c.parentId && c.id !== row?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      <Field label="Kitchen printer" hint="Where KOTs for this category print"><Select value={x.printerId ?? ''} onChange={(e) => setX({ ...x, printerId: Number(e.target.value) || null })}><option value="">{x.parentId ? 'Same as the main category' : 'Default kitchen printer'}</option>{printers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
      <Field label="Position"><Input inputMode="numeric" value={x.sort} onChange={(e) => setX({ ...x, sort: digits(e.target.value) })} /></Field>
    </Sheet>
  )
}

export function SizeForm({ row, menu, ...p }: Props<SizeDTO>) {
  const [x, setX] = useState({ name: row?.name ?? '', short: row?.short ?? '', sort: row?.sort ?? menu.sizes.length })
  return (
    <Sheet {...p} title={row ? `Edit ${row.name}` : 'Add variant'} name={row?.name} removable={!!row} onSave={(active) => call('menu.saveSize', { id: row?.id ?? null, ...x, active })}>
      <Field label="Name" hint='For example: Large, or 500 ml'><Input required autoFocus maxLength={30} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
      <Field label="Short name" hint="For example: M"><Input required maxLength={4} value={x.short} onChange={(e) => setX({ ...x, short: e.target.value })} /></Field>
      <Field label="Position"><Input inputMode="numeric" value={x.sort} onChange={(e) => setX({ ...x, sort: digits(e.target.value) })} /></Field>
    </Sheet>
  )
}

type ModRow = { id: number | null; name: string; isVeg: boolean; price: number | null; prices: Record<string, number | null>; available: boolean }
export function GroupForm({ row, menu, ...p }: Props<GroupDTO>) {
  const [x, setX] = useState({ name: row?.name ?? '', min: row?.min ?? 0, max: row?.max ?? 10, sort: row?.sort ?? menu.groups.length })
  const [mods, setMods] = useState<ModRow[]>(row?.modifiers.map(({ id, name, isVeg, price, prices, available }) => ({ id, name, isVeg, price, prices, available })) ?? [{ id: null, name: '', isVeg: true, price: 0, prices: {}, available: true }])
  const change = (i: number, c: Partial<ModRow>) => setMods(mods.map((m, n) => (n === i ? { ...m, ...c } : m)))
  return (
    <Sheet {...p} wide title={row ? `Edit ${row.name}` : 'Add add-on group'} name={row?.name} removable={!!row} onSave={(active) => call('menu.saveGroup', {
      id: row?.id ?? null, ...x, active,
      modifiers: mods.filter((m) => m.name.trim()).map((m) => ({ ...m, price: m.price ?? 0, prices: Object.fromEntries(Object.entries(m.prices).filter((e): e is [string, number] => e[1] !== null)) })),
    })}>
      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Group name" hint="For example: Toppings, Sides" className="sm:col-span-2"><Input required autoFocus maxLength={30} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
        <Field label="At least" hint="0 if optional"><Input inputMode="numeric" value={x.min} onChange={(e) => setX({ ...x, min: digits(e.target.value) })} /></Field>
        <Field label="At most"><Input inputMode="numeric" value={x.max} onChange={(e) => setX({ ...x, max: digits(e.target.value) })} /></Field>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-2">Add-on</th><th className="pb-2">Type</th><th className="pb-2">Price</th>{menu.sizes.map((z) => <th key={z.id} className="pb-2">{z.name}</th>)}<th /></tr></thead>
        <tbody>{mods.map((m, i) => (
          <tr key={i} className="[&>td]:pr-2 [&>td]:pb-2">
            <td><Input aria-label="Name" className="min-w-36" maxLength={40} value={m.name} onChange={(e) => change(i, { name: e.target.value })} /></td>
            <td><Select aria-label="Type" className="w-28" value={m.isVeg ? 'v' : 'n'} onChange={(e) => change(i, { isVeg: e.target.value === 'v' })}><option value="v">Veg</option><option value="n">Non-veg</option></Select></td>
            <td><MoneyInput aria-label="Price" className="w-24" value={m.price} onChange={(price) => change(i, { price })} /></td>
            {menu.sizes.map((z) => <td key={z.id}><MoneyInput aria-label={`Price for ${z.name}`} className="w-24" placeholder="Same" value={m.prices[z.id] ?? null} onChange={(v) => change(i, { prices: { ...m.prices, [z.id]: v } })} /></td>)}
            <td><Button variant="ghost" size="icon" aria-label={`Remove ${m.name || 'row'}`} onClick={() => setMods(mods.filter((_, n) => n !== i))}><Trash2 /></Button></td>
          </tr>
        ))}</tbody>
      </table></div>
      <Button size="sm" variant="outline" onClick={() => setMods([...mods, { id: null, name: '', isVeg: true, price: 0, prices: {}, available: true }])}><Plus /> Add row</Button>
    </Sheet>
  )
}

export type Offer = OutputOf<'menu.offers'>[number]
const count = (v: string) => Number(v.replace(/\D/g, '')) || null
export function OfferForm({ row, menu, ...p }: Props<Offer>) {
  const [x, setX] = useState({ name: row?.name ?? '', isPercent: row?.isPercent ?? true, minBill: row?.minBill ?? 0, maxDiscount: row?.maxDiscount ?? null, startsOn: row?.startsOn ?? '', endsOn: row?.endsOn ?? '', days: row?.days ?? [], maxUses: row?.maxUses ?? null, maxPerCustomer: row?.maxPerCustomer ?? null })
  const [kind, setKind] = useState<'offer' | 'coupon' | 'birthday'>(row?.code ? 'coupon' : row && row.birthdayDays !== null ? 'birthday' : 'offer')
  const [code, setCode] = useState(row?.code ?? '')
  const [near, setNear] = useState(row?.birthdayDays ?? 3)
  const [percent, setPercent] = useState(row?.isPercent ? String(row.value / 100) : '')
  const [flat, setFlat] = useState<number | null>(row && !row.isPercent ? row.value : null)
  return (
    <Sheet {...p} title={row ? `Edit ${row.name}` : 'Add offer or coupon'} name={row?.name} removable={!!row} onSave={(active) => call('menu.saveOffer', {
      id: row?.id ?? null, ...x, value: x.isPercent ? Math.round(Number(percent) * 100) || 0 : (flat ?? 0), startsOn: x.startsOn || null, endsOn: x.endsOn || null, sort: row?.sort ?? menu.offers.length, active,
      code: kind === 'coupon' ? code : null, birthdayDays: kind === 'birthday' ? near : null,
    })}>
      <Field label="How it is given"><Segmented label="How it is given" value={kind} onChange={setKind} options={[{ value: 'offer', label: 'Offer' }, { value: 'coupon', label: 'Coupon code' }, { value: 'birthday', label: 'Birthday' }]} /></Field>
      <p className="text-sm text-muted-foreground">{{ offer: 'The cashier can choose it on any bill that fits the rules.', coupon: 'Works only when the customer gives the code.', birthday: 'Only for saved customers with a birthday close by.' }[kind]}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" hint="Printed on the bill"><Input required autoFocus maxLength={40} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
        {kind === 'coupon' && <Field label="Code" hint="3 to 20 letters and numbers"><Input required minLength={3} maxLength={20} pattern="[A-Za-z0-9]+" className="uppercase" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></Field>}
        {kind === 'birthday' && <Field label="Days before and after the birthday"><Input inputMode="numeric" value={near} onChange={(e) => setNear(Math.min(31, digits(e.target.value)))} /></Field>}
      </div>
      <Segmented label="Kind" value={x.isPercent ? 'p' : 'f'} onChange={(v) => setX({ ...x, isPercent: v === 'p' })} options={[{ value: 'p', label: 'Percent off' }, { value: 'f', label: 'Amount off' }]} />
      <div className="grid gap-4 sm:grid-cols-3">
        {x.isPercent ? <Field label="Percent"><Input required inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} /></Field> : <Field label="Amount"><MoneyInput required value={flat} onChange={setFlat} /></Field>}
        <Field label="Smallest bill"><MoneyInput value={x.minBill} onChange={(v) => setX({ ...x, minBill: v ?? 0 })} /></Field>
        {x.isPercent && <Field label="At most"><MoneyInput value={x.maxDiscount} placeholder="No limit" onChange={(v) => setX({ ...x, maxDiscount: v })} /></Field>}
        <Field label="From"><Input type="date" value={x.startsOn} onChange={(e) => setX({ ...x, startsOn: e.target.value })} /></Field>
        <Field label="Until"><Input type="date" value={x.endsOn} onChange={(e) => setX({ ...x, endsOn: e.target.value })} /></Field>
        <Field label="Bills in total"><Input inputMode="numeric" placeholder="No limit" value={x.maxUses ?? ''} onChange={(e) => setX({ ...x, maxUses: count(e.target.value) })} /></Field>
        <Field label="Bills per customer" hint="Then a saved customer is needed"><Input inputMode="numeric" placeholder="No limit" value={x.maxPerCustomer ?? ''} onChange={(e) => setX({ ...x, maxPerCustomer: count(e.target.value) })} /></Field>
      </div>
      <fieldset><legend className="mb-2 text-sm font-semibold">Days <span className="font-medium text-muted-foreground">(none chosen: every day)</span></legend><div className="flex flex-wrap gap-2">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => <button type="button" key={d} aria-pressed={x.days.includes(i)} onClick={() => setX({ ...x, days: x.days.includes(i) ? x.days.filter((y) => y !== i) : [...x.days, i].sort() })} className="h-10 rounded-full border px-4 text-sm font-semibold aria-pressed:bg-primary aria-pressed:text-white">{d}</button>)}</div></fieldset>
    </Sheet>
  )
}
