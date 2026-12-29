'use client'
import { Download, Pencil, Plus, Search, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, call, send } from '@/lib/client'
import { can } from '@/lib/perms'
import { pct, rupees } from '@/lib/pricing'
import type { ImportResult } from '@/lib/server/excel'
import type { CategoryDTO, GroupDTO, Menu, ProductDTO, SizeDTO } from '@/lib/types'
import { cn } from '@/lib/utils'
import { byCategory } from '@/lib/cart'
import { useAction, useSubmit } from '../hooks'
import { Button, buttonVariants } from '../ui/button'
import { Badge, Card, Empty, Loading, PageHead, Veg, td, th } from '../ui/card'
import { Dialog } from '../ui/dialog'
import { Input, Segmented, Select, Toggle } from '../ui/form'
import { useUser } from '../user'
import { CategoryForm, GroupForm, OfferForm, SizeForm, type Offer } from './forms'
import { ProductForm } from './product-form'

type Tab = 'products' | 'categories' | 'extras' | 'sizes' | 'offers'
type Edit = { tab: 'products'; row: ProductDTO | null; combo?: boolean } | { tab: 'categories'; row: CategoryDTO | null } | { tab: 'extras'; row: GroupDTO | null } | { tab: 'sizes'; row: SizeDTO | null } | { tab: 'offers'; row: Offer | null }

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function MenuScreen({ printers, cloud }: { printers: { id: number; name: string }[]; cloud: boolean }) {
  const mayEdit = can(useUser(), 'menu.edit') && !cloud
  const { data: menu, error, reload } = useAction('menu.get', { all: false })
  const [tab, setTab] = useState<Tab>('products')
  const [edit, setEdit] = useState<Edit | null>(null)
  const [importing, setImporting] = useState(false)
  const offers = useAction('menu.offers', {}, 0, mayEdit)
  const { busy, submit } = useSubmit()
  if (!menu) return error ? <Empty title="Could not load the menu">{error}</Empty> : <Loading />
  const done = () => (setEdit(null), void reload(), void offers.reload())
  const add = { products: 'Add product', categories: 'Add category', extras: 'Add add-on group', sizes: 'Add variant', offers: 'Add offer' }[tab]
  return (
    <>
      <PageHead title="Menu" hint={cloud ? undefined : mayEdit ? 'Changes show on the billing screens right away. Old bills never change.' : 'Mark what is sold out.'}>
        {mayEdit && (
          <>
            <a href="/api/menu-excel" className={buttonVariants({ variant: 'outline' })}><Download /> Export Excel</a>
            <Button variant="outline" onClick={() => setImporting(true)}><Upload /> Import Excel</Button>
            {tab === 'products' && <Button variant="outline" onClick={() => setEdit({ tab: 'products', row: null, combo: true })}><Plus /> Add combo</Button>}
            <Button onClick={() => setEdit({ tab, row: null })}><Plus /> {add}</Button>
          </>
        )}
      </PageHead>
      {mayEdit && <Segmented label="Menu section" className="mb-3 w-fit max-w-full bg-background" value={tab} onChange={setTab} options={[{ value: 'products', label: 'Products' }, { value: 'categories', label: 'Categories' }, { value: 'extras', label: 'Add-ons' }, { value: 'sizes', label: 'Variants' }, { value: 'offers', label: 'Offers and coupons' }]} />}
      {tab === 'products' && <Products menu={menu} mayEdit={mayEdit} readOnly={cloud} onEdit={(row) => setEdit({ tab: 'products', row })} onReload={reload} onAdd={() => setEdit({ tab: 'products', row: null })} />}
      {tab === 'categories' && (
        <List rows={menu.categories.filter((c) => !c.parentId).flatMap((c) => [c, ...menu.categories.filter((s) => s.parentId === c.id)])} empty="No categories yet" onEdit={(row) => setEdit({ tab: 'categories', row })} render={(c) => (
          <><span className={cn('flex-1 font-bold', c.parentId && 'pl-6 font-semibold', !c.available && 'text-muted-foreground line-through')}>{c.name}</span>{!c.available && <Badge tone="warn">Switched off</Badge>}<span className="text-sm text-muted-foreground">{menu.products.filter((p) => p.categoryId === c.id).length} products{c.printerId && `, prints on ${printers.find((p) => p.id === c.printerId)?.name ?? 'the default printer'}`}</span></>
        )} side={(c) => <Toggle label="On sale" checked={c.available} onChange={(available) => void submit(() => call('menu.available', { kind: 'category', id: c.id, available }), available ? `${c.name} is on sale` : `Everything in ${c.name} is switched off`).then(reload)} />} />
      )}
      {tab === 'extras' && <List rows={menu.groups} empty="No add-ons yet" onEdit={(row) => setEdit({ tab: 'extras', row })} render={(g) => <><span className="flex-1"><b className="block">{g.name}</b><span className="text-sm text-muted-foreground">{g.modifiers.map((m) => m.name).join(', ')}</span></span><span className="text-sm whitespace-nowrap text-muted-foreground">{g.min ? `at least ${g.min}, ` : ''}up to {g.max}</span></>} />}
      {tab === 'sizes' && <List rows={menu.sizes} empty="No variants yet" onEdit={(row) => setEdit({ tab: 'sizes', row })} render={(z) => <><b className="flex-1">{z.name}</b><Badge>{z.short}</Badge></>} />}
      {tab === 'offers' && (!offers.data ? <Loading /> : (
        <List rows={offers.data} empty="No offers or coupons yet" onEdit={(row) => setEdit({ tab: 'offers', row })} render={(o) => (
          <><span className="min-w-0 flex-1"><b className="flex items-center gap-2">{o.name}{o.code && <Badge tone="lavender">{o.code}</Badge>}{o.birthdayDays !== null && <Badge tone="warn">Birthday</Badge>}</b><span className="text-sm text-muted-foreground">{[o.isPercent ? `${o.value / 100}% off` : `${rupees(o.value)} off`, o.maxDiscount && `up to ${rupees(o.maxDiscount)}`, o.minBill > 0 && `bills from ${rupees(o.minBill)}`, o.days.length > 0 && o.days.map((d) => DAYS[d]).join(', '), (o.startsOn || o.endsOn) && `${o.startsOn ?? ''} to ${o.endsOn ?? ''}`, o.maxPerCustomer && `${o.maxPerCustomer} per customer`].filter(Boolean).join(', ')}</span></span><span className="num text-right text-sm"><b className="block">Used {o.used}{o.maxUses ? ` of ${o.maxUses}` : ''}</b><span className="text-muted-foreground">{rupees(o.given)} given</span></span></>
        )} />
      ))}
      {edit?.tab === 'products' && <ProductForm row={edit.row} combo={edit.combo ?? edit.row?.isCombo ?? false} menu={menu} printers={printers} onClose={() => setEdit(null)} onDone={done} />}
      {edit?.tab === 'categories' && <CategoryForm row={edit.row} menu={menu} printers={printers} onClose={() => setEdit(null)} onDone={done} />}
      {edit?.tab === 'extras' && <GroupForm row={edit.row} menu={menu} onClose={() => setEdit(null)} onDone={done} />}
      {edit?.tab === 'sizes' && <SizeForm row={edit.row} menu={menu} onClose={() => setEdit(null)} onDone={done} />}
      {edit?.tab === 'offers' && <OfferForm row={edit.row} menu={menu} onClose={() => setEdit(null)} onDone={done} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={() => (setImporting(false), void reload())} />}
    </>
  )
}

function List<T extends { id: number }>({ rows, empty, render, side, onEdit }: { rows: T[]; empty: string; render: (r: T) => React.ReactNode; side?: (r: T) => React.ReactNode; onEdit: (r: T) => void }) {
  return (
    <Card className="p-2">
      {!rows.length ? <Empty title={empty} /> : <ul className="divide-y">{rows.map((r) => <li key={r.id} className="flex items-center gap-3"><button className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-muted" onClick={() => onEdit(r)}>{render(r)} <Pencil className="size-4 shrink-0 text-muted-foreground" /></button>{side && <span className="pr-3">{side(r)}</span>}</li>)}</ul>}
    </Card>
  )
}

function Products({ menu, mayEdit, readOnly, onEdit, onReload, onAdd }: { menu: Menu; mayEdit: boolean; readOnly: boolean; onEdit: (p: ProductDTO) => void; onReload: () => void; onAdd: () => void }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState(0)
  const { busy: saving, submit } = useSubmit()
  if (!menu.products.length)
    return (
      <Card><Empty title="Your menu is empty">
        {mayEdit ? <><p>Add products one by one, or fill in an Excel sheet: Export gives you an empty one with the right columns.</p><div className="mt-4 flex justify-center gap-2"><Button onClick={onAdd}>Add product</Button><a href="/api/menu-excel" className={buttonVariants({ variant: 'outline' })}><Download /> Get the Excel sheet</a></div></> : 'A manager needs to add products.'}
      </Empty></Card>
    )
  const rows = byCategory(menu).filter((p) => (!cat || p.categoryId === cat || menu.categories.find((c) => c.id === p.categoryId)?.parentId === cat) && (p.name.toLowerCase().includes(q.trim().toLowerCase()) || p.code?.toLowerCase() === q.trim().toLowerCase()))
  const sold = (kind: 'product' | 'modifier', id: number, name: string, available: boolean) => submit(() => call('menu.available', { kind, id, available }), available ? `${name} is available` : `${name} marked sold out`).then(onReload)
  return (
    <div className="space-y-3">
      <Card className="p-0">
        <div className="flex flex-wrap gap-2 p-4">
          <div className="relative min-w-52 flex-1"><Search className="absolute top-3.5 left-4 size-4 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a product" aria-label="Find a product" className="rounded-full pl-11" /></div>
          <Select aria-label="Category" value={cat} onChange={(e) => setCat(Number(e.target.value))} className="w-52"><option value={0}>All categories</option>{menu.categories.map((c) => <option key={c.id} value={c.id}>{c.parentId ? `   ${c.name}` : c.name}</option>)}</Select>
        </div>
        <div className="overflow-x-auto px-2 pb-2"><table className="w-full min-w-[44rem] text-sm">
          <thead><tr className="border-b">{['Product', 'Category', 'Price', 'GST', 'Available', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.id} className="border-b last:border-0">
              <td className={td}><span className="flex items-center gap-3">{p.image ? <img src={p.image} alt="" className="size-12 rounded-xl object-cover" /> : <span className="size-12 rounded-xl bg-muted" />}<Veg veg={p.isVeg} /><span className="max-w-64 font-bold">{p.name}{p.code && <span className="ml-1.5 font-medium text-muted-foreground">{p.code}</span>}{p.description && <span className="block truncate text-xs font-medium text-muted-foreground">{p.description}</span>}</span>{p.isCombo && <Badge tone="lavender">Combo</Badge>}</span></td>
              <td className={td}>{menu.categories.find((c) => c.id === p.categoryId)?.name}</td>
              <td className={`${td} num`}>{p.price !== null ? rupees(p.price) : menu.sizes.filter((z) => p.prices[z.id] !== undefined).map((z) => `${z.short} ${rupees(p.prices[z.id])}`).join('  ')}</td>
              <td className={`${td} num`}>{p.gstBps === null ? 'Default' : pct(p.gstBps)}</td>
              <td className={`${td} w-28`}>{readOnly ? (p.available ? 'Yes' : 'Sold out') : <span className={saving ? 'pointer-events-none' : ''}><Toggle label={p.available ? 'Yes' : 'Sold out'} checked={p.available} onChange={(v) => sold('product', p.id, p.name, v)} /></span>}</td>
              <td className="w-12">{mayEdit && <button aria-label={`Edit ${p.name}`} className="grid size-10 place-items-center rounded-full hover:bg-muted" onClick={() => onEdit(p)}><Pencil className="size-4" /></button>}</td>
            </tr>
          ))}</tbody>
        </table>{!rows.length && <Empty title="Nothing found" />}</div>
      </Card>
      {!readOnly && menu.groups.map((g) => (
        <Card key={g.id}><h2 className="mb-3 font-bold">{g.name}: tap what is sold out</h2><div className="flex flex-wrap gap-2">{g.modifiers.map((m) => <button key={m.id} disabled={saving} aria-pressed={!m.available} onClick={() => sold('modifier', m.id, m.name, !m.available)} className="h-10 rounded-full border px-4 text-sm font-semibold aria-pressed:border-danger/30 aria-pressed:bg-danger-soft aria-pressed:text-danger aria-pressed:line-through">{m.name}</button>)}</div></Card>
      ))}
    </div>
  )
}

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [found, setFound] = useState<ImportResult | null>(null)
  const [problems, setProblems] = useState<string[]>([])
  const input = useRef<HTMLInputElement>(null)
  const { busy, submit } = useSubmit()
  const check = (f: File) =>
    submit(async () => {
      setFile(f), setFound(null), setProblems([])
      try {
        setFound(await send<ImportResult>('/api/menu-excel?check=1', f, 60_000))
      } catch (e) {
        if (e instanceof ApiError && Array.isArray(e.data)) setProblems(e.data as string[])
        throw e
      }
    })
  return (
    <Dialog open onClose={onClose} title="Import the menu from Excel">
      <div className="space-y-4 overflow-y-auto p-6">
        <p>Export the menu first to get a sheet with the right columns. Change it or add rows, then choose the file here. Products that are not in the file stay as they are.</p>
        <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => (e.target.files?.[0] && void check(e.target.files[0]), (e.target.value = ''))} />
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()}><Upload /> {file ? file.name : 'Choose an .xlsx file'}</Button>
        {problems.length > 0 && <ul className="max-h-64 list-disc space-y-1 overflow-y-auto rounded-2xl bg-danger-soft p-4 pl-8 text-sm text-danger">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        {found && (
          <div className="rounded-2xl bg-muted p-4 text-sm">
            <p className="font-bold">{found.added} new, {found.changed} updated</p>
            {found.newCategories.length > 0 && <p>New categories: {found.newCategories.join(', ')}</p>}
            {found.newSizes.length > 0 && <p>New variants: {found.newSizes.join(', ')}. Check that these column names are not a typing mistake.</p>}
          </div>
        )}
        <Button className="w-full" disabled={busy || !found} onClick={async () => {
          if (await submit(() => send('/api/menu-excel', file!, 60_000))) (toast.success('Menu imported'), onDone())
        }}>Import</Button>
      </div>
    </Dialog>
  )
}
