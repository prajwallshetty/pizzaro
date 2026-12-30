'use client'
import { ArrowRightLeft, ClipboardCheck, Pencil, Plus, Trash2, Truck, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { call, newRef } from '@/lib/client'
import { can } from '@/lib/perms'
import { money, rupees } from '@/lib/pricing'
import type { OutputOf } from '@/lib/server/actions'
import type { StockKind } from '@/lib/types'
import { COMMON_UNITS, inStockUnits, unitsFor } from '@/lib/units'
import { useAction, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select, Toggle } from './ui/form'
import { useMethods, useUser } from './user'

type Data = OutputOf<'inventory.get'>
type Item = Data['items'][number]
type Tab = 'stock' | 'recipes' | 'purchases' | 'suppliers' | 'moves'
const KIND: Record<StockKind, string> = { opening: 'Opening stock', purchase: 'Bought', sale: 'Sold', sale_return: 'Returned', wastage: 'Wasted', adjustment: 'Count corrected', transfer_out: 'Moved out', purchase_return: 'Returned to supplier', transfer_in: 'Moved in' }
const q3 = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 })

export function Inventory({ today, cloud }: { today: string; cloud: boolean }) {
  const { data, error, reload } = useAction('inventory.get', {}, 30_000)
  const [tab, setTab] = useState<Tab>('stock')
  const [open, setOpen] = useState<null | 'purchase' | 'change' | 'place' | { item: Item | null } | { supplier: Data['suppliers'][number] | null }>(null)
  const [version, setVersion] = useState(0)
  const done = () => (setOpen(null), setVersion((v) => v + 1), void reload())
  if (!data) return error ? <Empty title="Could not load the inventory">{error}</Empty> : <Loading />
  const items = data.items.filter((i) => i.active)
  const low = items.filter((i) => i.low)
  return (
    <>
      <PageHead title="Inventory" hint={`${items.length} stock ${items.length === 1 ? "item" : "items"} worth ${rupees(items.reduce((a, i) => a + i.value, 0))}`}>
        {!cloud && (
          <>
            <Button variant="outline" onClick={() => setOpen({ item: null })}><Plus /> Stock item</Button>
            <Button variant="outline" disabled={!items.length} onClick={() => setOpen('change')}><ClipboardCheck /> Count, waste or move</Button>
            <Button disabled={!items.length} onClick={() => setOpen('purchase')}><Truck /> Add purchase</Button>
          </>
        )}
      </PageHead>
      <Segmented label="Inventory section" className="mb-3 w-fit max-w-full bg-background" value={tab} onChange={setTab} options={[{ value: 'stock', label: 'Stock' }, { value: 'recipes', label: 'Recipes' }, { value: 'purchases', label: 'Purchases' }, { value: 'suppliers', label: 'Suppliers and places' }, { value: 'moves', label: 'History' }]} />
      {tab === 'stock' && (
        <div className="space-y-3">
          {low.length > 0 && <p role="status" className="rounded-2xl bg-warning-soft px-4 py-3 font-semibold text-warning">Running low: {low.map((i) => `${i.name} (${q3(i.total)} ${i.unit})`).join(', ')}</p>}
          <Card className="p-2">{!items.length ? <Empty title="No stock yet">Add what you buy, such as flour in grams or bottled water in pieces. Then set recipes, and stock goes down with every bill.</Empty> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[42rem] text-sm">
              <thead><tr className="border-b"><th className={th}>Ingredient</th>{data.locations.map((l) => <th key={l.id} className={`${th} text-right`}>{l.name}</th>)}<th className={`${th} text-right`}>Total</th><th className={`${th} text-right`}>Average cost</th><th className={`${th} text-right`}>Value</th><th className={th}>Status</th><th /></tr></thead>
              <tbody>{items.map((i) => (
                <tr key={i.id} className="border-b last:border-0">
                  <td className={`${td} font-bold`}>{i.name}</td>{data.locations.map((l) => <td key={l.id} className={`${td} num text-right`}>{q3(i.byLocation[l.id] ?? 0)}</td>)}
                  <td className={`${td} num text-right font-bold`}>{q3(i.total)} {i.unit}</td><td className={`${td} num text-right`}>₹{(i.avgCost / 100).toFixed(i.avgCost < 1000 ? 3 : 2)} / {i.unit}</td><td className={`${td} num text-right`}>{money(i.value)}</td>
                  <td className={td}>{i.total <= 0 ? <Badge tone="bad">Out of stock</Badge> : i.low ? <Badge tone="warn">Low</Badge> : <Badge tone="good">Fine</Badge>}</td>
                  <td className="w-12">{!cloud && <button aria-label={`Edit ${i.name}`} className="grid size-10 place-items-center rounded-full hover:bg-muted" onClick={() => setOpen({ item: i })}><Pencil className="size-4" /></button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          )}</Card>
        </div>
      )}
      {tab === 'recipes' && <Recipes items={items} cloud={cloud} onStock={() => void reload()} />}
      {tab === 'purchases' && <Purchases key={version} cloud={cloud} onDone={done} />}
      {tab === 'moves' && <Moves key={version} items={items} />}
      {tab === 'suppliers' && (
        <div className="grid gap-3 lg:grid-cols-2">
          <Card><CardTitle title="Suppliers">{!cloud && <Button size="sm" variant="outline" onClick={() => setOpen({ supplier: null })}><Plus /> Add</Button>}</CardTitle>
            {!data.suppliers.length ? <p className="text-sm text-muted-foreground">None yet.</p> : <ul className="divide-y">{data.suppliers.map((s) => <li key={s.id}><button disabled={cloud} className="flex w-full justify-between py-3 text-left hover:underline" onClick={() => setOpen({ supplier: s })}><b>{s.name}</b><span className="num text-sm text-muted-foreground">{s.mobile}</span></button></li>)}</ul>}
          </Card>
          <Card><CardTitle title="Places" hint="Where stock is kept">{!cloud && <Button size="sm" variant="outline" onClick={() => setOpen('place')}><Plus /> Add</Button>}</CardTitle>
            <ul className="divide-y">{data.locations.map((l) => <li key={l.id} className="flex justify-between py-3"><b>{l.name}</b>{l.isDefault && <Badge tone="blue">Sales use this</Badge>}</li>)}</ul>
          </Card>
        </div>
      )}
      {open === 'purchase' && <PurchaseForm data={data} today={today} onClose={() => setOpen(null)} onDone={done} />}
      {open === 'change' && <ChangeForm data={data} onClose={() => setOpen(null)} onDone={done} />}
      {open === 'place' && <PlaceForm onClose={() => setOpen(null)} onDone={done} />}
      {open && typeof open === 'object' && 'item' in open && <ItemForm item={open.item} onClose={() => setOpen(null)} onDone={done} />}
      {open && typeof open === 'object' && 'supplier' in open && <SupplierForm row={open.supplier} onClose={() => setOpen(null)} onDone={done} />}
    </>
  )
}

type FormProps = { onClose: () => void; onDone: () => void }
const num = (s: string) => (s.trim() === '' || !Number.isFinite(Number(s)) ? NaN : Number(s))

function ItemForm({ item, onClose, onDone }: FormProps & { item: Item | null }) {
  const [x, setX] = useState({ name: item?.name ?? '', unit: item?.unit ?? 'g', low: item ? String(item.lowLevel) : '', buyUnit: item?.buyUnit ?? '', buySize: item ? String(item.buySize) : '1' })
  const size = num(x.buySize) > 0 ? num(x.buySize) : 1
  const was = item?.avgCost ? Math.round(item.avgCost * item.buySize) : null
  const [price, setPrice] = useState<number | null>(was)
  const known = COMMON_UNITS.includes(x.unit)
  const [own, setOwn] = useState(!known)
  const { busy, submit } = useSubmit()
  const save = async (active: boolean) => (await submit(() => call('inventory.saveItem', { id: item?.id ?? null, name: x.name, unit: x.unit, lowLevel: num(x.low) || 0, active, buyUnit: x.buyUnit.trim(), buySize: size, buyPrice: price === was ? null : price }), active ? 'Saved' : 'Removed')) && onDone()
  return (
    <Dialog open onClose={onClose} title={item ? `Edit ${item.name}` : 'Add ingredient'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={(e) => (e.preventDefault(), void save(true))}>
        <Field label="Name"><Input required autoFocus maxLength={60} value={x.name} onChange={(e) => setX({ ...x, name: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Counted in" hint="Grams and ml give the most exact costs"><Select value={own ? '' : x.unit} onChange={(e) => (setOwn(!e.target.value), setX({ ...x, unit: e.target.value }))}>{COMMON_UNITS.map((u) => <option key={u}>{u}</option>)}<option value="">Own unit</option></Select>{own && <Input required aria-label="Own unit" className="mt-2" maxLength={10} placeholder="For example: tray" value={x.unit} onChange={(e) => setX({ ...x, unit: e.target.value })} />}</Field>
          <Field label={`Warn me at (${x.unit})`} hint="Empty: no warning"><Input inputMode="decimal" value={x.low} onChange={(e) => setX({ ...x, low: e.target.value })} /></Field>
        </div>
        <fieldset className="space-y-3 rounded-2xl bg-muted p-4">
          <legend className="sr-only">How you buy it</legend>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Bought as" hint="For example: block, sack, crate"><Input maxLength={20} value={x.buyUnit} placeholder={x.unit} onChange={(e) => setX({ ...x, buyUnit: e.target.value })} /></Field>
            <Field label={x.buyUnit ? `${x.unit || 'Units'} in one ${x.buyUnit}` : `How many ${x.unit || 'units'}`}><Input inputMode="decimal" className="num" value={x.buySize} onChange={(e) => setX({ ...x, buySize: e.target.value })} /></Field>
          </div>
          <Field label={x.buyUnit ? `Price of one ${x.buyUnit}` : `Price of ${x.buySize || 1} ${x.unit}`} hint={price ? `₹${(price / size / 100).toFixed(price / size < 1000 ? 3 : 2)} for one ${x.unit}. Purchases keep it up to date by themselves.` : 'Purchases fill this in by themselves.'}><MoneyInput value={price} onChange={setPrice} /></Field>
          {item && price !== null && price !== was && <p className="text-xs text-warning">For bills from now on. Old bills keep the cost they had, and the stock you have is valued again.</p>}
        </fieldset>
        <div className="flex gap-2">{item && <Button variant="danger-outline" disabled={busy} onClick={() => window.confirm(`Remove ${item.name}? Its history stays.`) && void save(false)}>Remove</Button>}<Button type="submit" className="flex-1" disabled={busy}>Save</Button></div>
      </form>
    </Dialog>
  )
}

function SupplierForm({ row, onClose, onDone }: FormProps & { row: Data['suppliers'][number] | null }) {
  const [x, setX] = useState({ name: row?.name ?? '', mobile: row?.mobile ?? '', gstin: row?.gstin ?? '', address: row?.address ?? '' })
  const { busy, submit } = useSubmit()
  const input = (k: keyof typeof x) => ({ value: x[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setX({ ...x, [k]: e.target.value }) })
  const save = async (active: boolean) => (await submit(() => call('inventory.saveSupplier', { id: row?.id ?? null, ...x, active }), active ? 'Saved' : 'Removed')) && onDone()
  return (
    <Dialog open onClose={onClose} title={row ? `Edit ${row.name}` : 'Add supplier'}>
      <form className="grid gap-4 p-6 sm:grid-cols-2" onSubmit={(e) => (e.preventDefault(), void save(true))}>
        <Field label="Name"><Input required autoFocus maxLength={60} {...input('name')} /></Field><Field label="Mobile"><Input maxLength={15} {...input('mobile')} /></Field>
        <Field label="GSTIN"><Input maxLength={15} {...input('gstin')} /></Field><Field label="Address"><Input maxLength={200} {...input('address')} /></Field>
        <div className="flex gap-2 sm:col-span-2">{row && <Button variant="danger-outline" disabled={busy} onClick={() => void save(false)}>Remove</Button>}<Button type="submit" className="flex-1" disabled={busy}>Save</Button></div>
      </form>
    </Dialog>
  )
}

function PlaceForm({ onClose, onDone }: FormProps) {
  const [name, setName] = useState('')
  const { busy, submit } = useSubmit()
  return (
    <Dialog open onClose={onClose} title="Add a place" className="sm:max-w-sm">
      <form className="space-y-4 p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('inventory.saveLocation', { id: null, name, isDefault: false }), 'Saved')) && onDone())}>
        <Field label="Name" hint="For example: Store room, Cold storage"><Input required autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Button type="submit" className="w-full" disabled={busy}>Save</Button>
      </form>
    </Dialog>
  )
}

function PurchaseForm({ data, today, onClose, onDone }: FormProps & { data: Data; today: string }) {
  const items = data.items.filter((i) => i.active)
  const [x, setX] = useState({ supplierId: 0, billNo: '', date: today, locationId: data.locations.find((l) => l.isDefault)?.id ?? data.locations[0]?.id ?? 0, note: '' })
  const [lines, setLines] = useState<{ ingredientId: number; qty: string; amount: number | null }[]>([{ ingredientId: 0, qty: '', amount: null }])
  const [clientRef] = useState(newRef)
  const user = useUser()
  const { methods } = useMethods()
  const register = useAction('register.state', {}, 0, can(user, 'register'))
  const [gst, setGst] = useState<number | null>(null)
  const [paidNow, setPaidNow] = useState<number | null>(null)
  const [method, setMethod] = useState(methods[0]?.id ?? 'cash')
  const [drawer, setDrawer] = useState(false)
  const { busy, submit } = useSubmit()
  const change = (i: number, c: Partial<(typeof lines)[number]>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...c } : l)))
  const good = lines.filter((l) => l.ingredientId && num(l.qty) > 0 && l.amount !== null)
  const untouched = (l: (typeof lines)[number]) => !l.ingredientId && !l.qty && l.amount === null
  const total = good.reduce((a, l) => a + l.amount!, 0) + (gst ?? 0)
  // Without a supplier nobody could be owed anything, so it is all paid.
  const paid = x.supplierId ? (paidNow ?? 0) : total
  const fromDrawer = method === 'cash' && drawer && !!register.data?.open
  return (
    <Dialog open onClose={onClose} title="Add purchase" className="sm:max-w-2xl">
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={async (e) => {
        e.preventDefault()
        if (await submit(() => call('inventory.purchase', { ...x, clientRef, supplierId: x.supplierId || null, gst: gst ?? 0, paid, method, fromDrawer, lines: good.map((l) => ({ ingredientId: l.ingredientId, qty: num(l.qty), amount: l.amount! })) }), 'Purchase saved, stock updated')) onDone()
      }}>
        <div className="space-y-4 overflow-y-auto p-6">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Field label="Supplier"><Select value={x.supplierId} onChange={(e) => setX({ ...x, supplierId: Number(e.target.value) })}><option value={0}>Not listed</option>{data.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
            <Field label="Bill number"><Input maxLength={40} value={x.billNo} onChange={(e) => setX({ ...x, billNo: e.target.value })} /></Field>
            <Field label="Date"><Input type="date" required max={today} value={x.date} onChange={(e) => setX({ ...x, date: e.target.value })} /></Field>
            <Field label="Goes to"><Select value={x.locationId} onChange={(e) => setX({ ...x, locationId: Number(e.target.value) })}>{data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
          </div>
          {lines.map((l, i) => {
            const unit = items.find((y) => y.id === l.ingredientId)?.unit
            return (
              <div key={i} className="flex items-end gap-2">
                <Field label={i ? '' : 'Ingredient'} className="flex-1"><Select aria-label="Ingredient" value={l.ingredientId} onChange={(e) => change(i, { ingredientId: Number(e.target.value) })}><option value={0} disabled>Choose</option>{items.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</Select></Field>
                <Field label={i ? '' : 'Quantity'} className="w-28"><span className="relative block"><Input aria-label="Quantity" inputMode="decimal" className="num pr-10" value={l.qty} onChange={(e) => change(i, { qty: e.target.value })} /><span className="absolute top-3 right-3 text-sm text-muted-foreground">{unit}</span></span></Field>
                <Field label={i ? '' : 'Price'} className="w-32"><MoneyInput aria-label="Price" value={l.amount} onChange={(amount) => change(i, { amount })} /></Field>
                <Button size="icon" variant="ghost" aria-label="Remove row" disabled={lines.length < 2} onClick={() => setLines(lines.filter((_, n) => n !== i))}><Trash2 /></Button>
              </div>
            )
          })}
          <Button size="sm" variant="outline" onClick={() => setLines([...lines, { ingredientId: 0, qty: '', amount: null }])}><Plus /> Add row</Button>
          <div className="space-y-4 border-t pt-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="GST you can claim back" hint="Only if your accountant claims it. Otherwise leave it empty and enter prices with GST."><MoneyInput value={gst} onChange={setGst} placeholder="0" /></Field>
              {x.supplierId > 0 && <Field label="Paid now" hint={paid < total ? `${rupees(total - paid)} stays owed to the supplier` : paid > total ? 'More than the total' : 'Paid in full'}><MoneyInput value={paidNow} onChange={setPaidNow} placeholder="0" /></Field>}
            </div>
            {x.supplierId > 0 && total > 0 && paid !== total && <Button size="sm" variant="outline" onClick={() => setPaidNow(total)}>All of it is paid</Button>}
            {paid > 0 && <Segmented label="Paid by" value={method} onChange={setMethod} options={methods.map((m) => ({ value: m.id, label: m.label }))} />}
            {paid > 0 && method === 'cash' && register.data?.open && <Toggle label="Taken from the cash drawer" hint="Lowers the cash expected at closing" checked={drawer} onChange={setDrawer} />}
          </div>
        </div>
        <div className="flex items-center gap-4 border-t p-4"><p className="num flex-1 text-lg font-extrabold">{rupees(total)}</p><Button type="submit" disabled={busy || !good.length || paid > total || lines.some((l) => !untouched(l) && !good.includes(l))}>Save purchase</Button></div>
      </form>
    </Dialog>
  )
}

function ChangeForm({ data, onClose, onDone }: FormProps & { data: Data }) {
  const items = data.items.filter((i) => i.active)
  const [kind, setKind] = useState<'count' | 'wastage' | 'transfer'>('count')
  const [x, setX] = useState({ ingredientId: items[0].id, locationId: data.locations.find((l) => l.isDefault)?.id ?? data.locations[0].id, toId: 0, qty: '', note: '' })
  const { busy, submit } = useSubmit()
  const item = items.find((i) => i.id === x.ingredientId)!
  const have = item.byLocation[x.locationId] ?? 0
  const others = data.locations.filter((l) => l.id !== x.locationId)
  const n = num(x.qty)
  const base = { ingredientId: x.ingredientId, locationId: x.locationId, qty: n, note: x.note }
  return (
    <Dialog open onClose={onClose} title="Change stock">
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => {
        e.preventDefault()
        if (await submit(() => call('inventory.change', kind === 'transfer' ? { kind, ...base, toId: x.toId || others[0].id } : { kind, ...base }), 'Stock updated')) onDone()
      }}>
        <Segmented label="What happened" value={kind} onChange={setKind} options={[{ value: 'count', label: 'Counted' }, { value: 'wastage', label: 'Wasted' }, { value: 'transfer', label: 'Moved' }]} />
        <Field label="Ingredient"><Select value={x.ingredientId} onChange={(e) => setX({ ...x, ingredientId: Number(e.target.value) })}>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={kind === 'transfer' ? 'From' : 'Place'} hint={`${q3(have)} ${item.unit} on record`}><Select value={x.locationId} onChange={(e) => setX({ ...x, locationId: Number(e.target.value), toId: 0 })}>{data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
          {kind === 'transfer' && <Field label="To"><Select value={x.toId || others[0]?.id} onChange={(e) => setX({ ...x, toId: Number(e.target.value) })}>{others.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>}
          <Field label={`${{ count: 'Really there', wastage: 'Wasted', transfer: 'Moved' }[kind]} (${item.unit})`}><Input required inputMode="decimal" value={x.qty} onChange={(e) => setX({ ...x, qty: e.target.value })} /></Field>
        </div>
        {kind === 'count' && n >= 0 && n !== have && <p className="num rounded-2xl bg-muted px-4 py-3 text-sm">Corrects the record by <b>{n > have ? '+' : ''}{q3(n - have)} {item.unit}</b></p>}
        <Field label={kind === 'wastage' ? 'Reason' : 'Note'}><Input required={kind === 'wastage'} minLength={kind === 'wastage' ? 3 : 0} maxLength={140} value={x.note} onChange={(e) => setX({ ...x, note: e.target.value })} /></Field>
        {kind === 'transfer' && !others.length ? <p className="text-sm text-muted-foreground">Add a second place first, under Suppliers and places.</p> : <Button type="submit" className="w-full" disabled={busy || !(kind === 'count' ? n >= 0 : n > 0)}>{kind === 'transfer' ? <ArrowRightLeft /> : null} Save</Button>}
      </form>
    </Dialog>
  )
}

type Purchase = OutputOf<'inventory.purchases'>[number]
function Purchases({ cloud, onDone }: { cloud: boolean; onDone: () => void }) {
  const { data } = useAction('inventory.purchases', {})
  const [back, setBack] = useState<Purchase | null>(null)
  if (!data) return <Loading />
  return (
    <Card className="p-2">{!data.length ? <Empty title="No purchases yet" /> : (
      <div className="overflow-x-auto"><table className="w-full min-w-[48rem] text-sm">
        <thead><tr className="border-b">{['Date', 'Supplier', 'Bill', 'Items', 'Goes to'].map((h) => <th key={h} className={th}>{h}</th>)}{['Total', 'Paid at once', 'Returned'].map((h) => <th key={h} className={`${th} text-right`}>{h}</th>)}<th /></tr></thead>
        <tbody>{data.map((p) => <tr key={p.id} className="border-b last:border-0"><td className={`${td} num whitespace-nowrap`}>{p.date}</td><td className={`${td} font-bold`}>{p.supplier || 'Not listed'}</td><td className={td}>{p.billNo}</td><td className={td}>{p.lines.map((l) => `${q3(l.qty)} ${l.unit} ${l.name}`).join(', ')}</td><td className={td}>{p.location}</td><td className={`${td} num text-right font-bold`}>{money(p.total)}{p.gst > 0 && <span className="block text-xs font-medium text-muted-foreground">GST {money(p.gst)}</span>}</td><td className={`${td} num text-right`}>{p.paid ? money(p.paid) : ''}</td><td className={`${td} num text-right`}>{p.returned ? money(p.returned) : ''}</td><td>{!cloud && p.lines.some((l) => l.returned < l.qty) && <Button size="sm" variant="ghost" onClick={() => setBack(p)}><Undo2 /> Return</Button>}</td></tr>)}</tbody>
      </table></div>
    )}
      {back && <ReturnForm p={back} onClose={() => setBack(null)} onDone={onDone} />}
    </Card>
  )
}

function ReturnForm({ p, onClose, onDone }: FormProps & { p: Purchase }) {
  const { methods } = useMethods()
  const [qty, setQty] = useState<Record<number, string>>({})
  const [how, setHow] = useState(p.supplierId ? '' : (methods[0]?.id ?? 'cash'))
  const [note, setNote] = useState('')
  const [clientRef] = useState(newRef)
  const { busy, submit } = useSubmit()
  const lines = p.lines.map((l) => ({ lineId: l.id, qty: num(qty[l.id] ?? '') })).filter((l) => l.qty > 0)
  const bad = p.lines.some((l) => qty[l.id] && !(num(qty[l.id]) >= 0 && num(qty[l.id]) <= l.qty - l.returned + 1e-9))
  return (
    <Dialog open onClose={onClose} title={`Return goods${p.supplier && ` to ${p.supplier}`}`}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('inventory.return', { clientRef, purchaseId: p.id, lines, method: how || null, note }), 'Return saved, stock updated')) && onDone())}>
        {p.lines.map((l) => <Field key={l.id} label={l.name} hint={`${q3(l.qty - l.returned)} ${l.unit} can go back`}><span className="relative block"><Input inputMode="decimal" className="num pr-12" placeholder="0" disabled={l.returned >= l.qty} value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} /><span className="absolute top-3 right-4 text-sm text-muted-foreground">{l.unit}</span></span></Field>)}
        <Segmented label="How it is settled" value={how} onChange={setHow} options={[...(p.supplierId ? [{ value: '', label: 'Less to pay' }] : []), ...methods.map((m) => ({ value: m.id, label: `Back by ${m.label}` }))]} />
        <Field label="Reason"><Input maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <Button type="submit" className="w-full" disabled={busy || bad || !lines.length}>Save return</Button>
      </form>
    </Dialog>
  )
}

function Moves({ items }: { items: Item[] }) {
  const [id, setId] = useState(0)
  const { data } = useAction('inventory.moves', { ingredientId: id || null })
  return (
    <Card className="p-0">
      <div className="p-4"><Select aria-label="Ingredient" className="max-w-xs" value={id} onChange={(e) => setId(Number(e.target.value))}><option value={0}>All ingredients</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></div>
      {!data ? <Loading /> : !data.length ? <Empty title="Nothing has moved yet" /> : (
        <div className="overflow-x-auto px-2 pb-2"><table className="w-full min-w-[42rem] text-sm">
          <thead><tr className="border-b">{['Time', 'Ingredient', 'What', 'Place', 'Quantity', 'Value', 'Note', 'By'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{data.map((m) => <tr key={m.id} className="border-b last:border-0"><td className={`${td} num whitespace-nowrap`}>{m.when}</td><td className={`${td} font-bold`}>{m.name}</td><td className={td}>{KIND[m.kind]}</td><td className={td}>{m.location}</td><td className={`${td} num font-bold ${m.qty < 0 ? '' : 'text-green-ink'}`}>{m.qty > 0 ? '+' : ''}{q3(m.qty)} {m.unit}</td><td className={`${td} num`}>{money(m.value)}</td><td className={td}>{m.note}</td><td className={td}>{m.user}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  )
}

function Recipes({ items, cloud, onStock }: { items: Item[]; cloud: boolean; onStock: () => void }) {
  const menu = useAction('menu.get', { all: false }).data
  const covered = useAction('recipes.covered', {})
  const [pick, setPick] = useState<{ productId: number | null; modifierId: number | null; name: string; sizes: { id: number; name: string }[] } | null>(null)
  if (!menu || !covered.data) return <Loading />
  const sizesOf = (ids: string[]) => menu.sizes.filter((z) => ids.includes(String(z.id)))
  const RecipeButton = ({ on, name, onClick }: { on: boolean; name: string; onClick: () => void }) => <button onClick={onClick} className="flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold hover:bg-muted">{name} {on ? <Badge tone="good">Set</Badge> : <Badge>No recipe</Badge>}</button>
  return (
    <div className="space-y-3">
      <Card><CardTitle title="Products" hint="What one piece uses. A combo uses the recipes of its parts." />
        <div className="flex flex-wrap gap-2">{menu.products.filter((p) => !p.isCombo).map((p) => <RecipeButton key={p.id} name={p.name} on={covered.data!.products.includes(p.id)} onClick={() => setPick({ productId: p.id, modifierId: null, name: p.name, sizes: p.price === null ? sizesOf(Object.keys(p.prices)) : [] })} />)}</div>
        {!menu.products.length && <p className="text-sm text-muted-foreground">Add products on the Menu page first.</p>}
      </Card>
      {menu.groups.map((g) => <Card key={g.id}><CardTitle title={g.name} /><div className="flex flex-wrap gap-2">{g.modifiers.map((m) => <RecipeButton key={m.id} name={m.name} on={covered.data!.modifiers.includes(m.id)} onClick={() => setPick({ productId: null, modifierId: m.id, name: m.name, sizes: menu.sizes })} />)}</div></Card>)}
      {pick && <RecipeForm key={pick.name} pick={pick} items={items} cloud={cloud} onClose={() => setPick(null)} onDone={() => (setPick(null), void covered.reload(), onStock())} />}
    </div>
  )
}

const EMPTY_ROW = { ingredientId: 0, unit: '', waste: '', qty: {} }
/** One row per ingredient, with an amount for every variant or one per variant. */
function RecipeForm({ pick, items, cloud, onClose, onDone }: FormProps & { pick: { productId: number | null; modifierId: number | null; name: string; sizes: { id: number; name: string }[] }; items: Item[]; cloud: boolean }) {
  const saved = useAction('recipes.get', { productId: pick.productId, modifierId: pick.modifierId }).data
  const [rows, setRows] = useState<{ ingredientId: number; unit: string; waste: string; qty: Record<string, string> }[] | null>(null)
  const { busy, submit } = useSubmit()
  if (saved && !rows) {
    const key = (l: (typeof saved)[number]) => `${l.ingredientId} ${l.wasteBps} ${l.unit}`
    const groups = [...new Set(saved.map(key))].map((k) => saved.filter((l) => key(l) === k))
    setRows([...groups.map((ls) => ({ ingredientId: ls[0].ingredientId, unit: ls[0].unit, waste: ls[0].wasteBps ? String(ls[0].wasteBps / 100) : '', qty: Object.fromEntries(ls.map((l) => [l.sizeId ?? 'all', String(l.qty)])) })), ...(groups.length ? [] : [EMPTY_ROW])])
  }
  const cols = [{ key: 'all', name: pick.sizes.length ? 'Every variant' : 'Amount' }, ...pick.sizes.map((z) => ({ key: String(z.id), name: z.name }))]
  const lines = (rows ?? []).filter((r) => r.ingredientId).flatMap((r) => Object.entries(r.qty).filter(([, v]) => num(v) > 0).map(([k, v]) => ({ ingredientId: r.ingredientId, sizeId: k === 'all' ? null : Number(k), qty: num(v), unit: r.unit, wasteBps: Math.min(10000, Math.max(0, Math.round((num(r.waste) || 0) * 100))) })))
  const cost = (key: string) => lines.filter((l) => l.sizeId === null || String(l.sizeId) === key).reduce((a, l) => {
    const i = items.find((y) => y.id === l.ingredientId)
    return a + (i ? l.qty * (inStockUnits(l.unit, i) ?? 0) * (1 + l.wasteBps / 10000) * i.avgCost : 0)
  }, 0)
  return (
    <Dialog open onClose={onClose} title={`Recipe: ${pick.name}`} className="sm:max-w-4xl">
      <form className="flex min-h-0 flex-1 flex-col" onSubmit={async (e) => (e.preventDefault(), (await submit(() => call('recipes.save', { productId: pick.productId, modifierId: pick.modifierId, lines }), 'Recipe saved')) && onDone())}>
        <div className="space-y-3 overflow-y-auto p-6">
          {pick.sizes.length > 0 && <p className="text-sm text-muted-foreground">Fill in either one amount for every size, or an amount per size. If you fill in both, they are added together.</p>}
          {!rows ? <Loading /> : !items.length ? <Empty title="Add ingredients first" /> : (
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead><tr><th className={th}>Ingredient</th><th className={th}>Unit</th>{cols.map((c) => <th key={c.key} className={th}>{c.name}</th>)}<th className={th}>Wastage</th><th /></tr></thead>
              <tbody>{rows.map((r, i) => {
                const item = items.find((y) => y.id === r.ingredientId)
                return (
                  <tr key={i} className="[&>td]:p-1">
                    <td><Select aria-label="Ingredient" className="min-w-40" value={r.ingredientId} onChange={(e) => setRows(rows.map((y, n) => (n === i ? { ...y, ingredientId: Number(e.target.value), unit: items.find((z) => z.id === Number(e.target.value))!.unit } : y)))}><option value={0} disabled>Choose</option>{items.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</Select></td>
                    <td><Select aria-label="Unit" className="w-24" disabled={!item} value={r.unit} onChange={(e) => setRows(rows.map((y, n) => (n === i ? { ...y, unit: e.target.value } : y)))}>{(item ? unitsFor(item) : ['']).map((u) => <option key={u}>{u}</option>)}</Select></td>
                    {cols.map((c) => <td key={c.key}><Input aria-label={c.name} inputMode="decimal" className="num w-24" value={r.qty[c.key] ?? ''} onChange={(e) => setRows(rows.map((y, n) => (n === i ? { ...y, qty: { ...y.qty, [c.key]: e.target.value } } : y)))} /></td>)}
                    <td><span className="relative block w-20"><Input aria-label="Wastage, percent" inputMode="decimal" className="num pr-7" placeholder="0" value={r.waste} onChange={(e) => setRows(rows.map((y, n) => (n === i ? { ...y, waste: e.target.value } : y)))} /><span className="absolute top-3 right-3 text-muted-foreground">%</span></span></td>
                    <td><Button size="icon" variant="ghost" aria-label="Remove row" onClick={() => setRows(rows.filter((_, n) => n !== i))}><Trash2 /></Button></td>
                  </tr>
                )
              })}</tbody>
              <tfoot><tr className="num text-sm font-bold"><td className="p-2" colSpan={2}>Cost now</td>{cols.map((c) => <td key={c.key} className="p-2">{pick.sizes.length && c.key === 'all' ? '' : rupees(Math.round(cost(c.key)))}</td>)}<td colSpan={2} /></tr></tfoot>
            </table></div>
          )}
          {rows && items.length > 0 && <Button size="sm" variant="outline" onClick={() => setRows([...rows, EMPTY_ROW])}><Plus /> Add ingredient</Button>}
        </div>
        {!cloud && pick.productId && saved && !saved.length && (
          <div className="flex items-center justify-between gap-3 border-t bg-muted px-6 py-3 text-sm">
            <span>Sold as you buy it, like a bottled drink? Then no recipe is needed.</span>
            <Button size="sm" variant="outline" disabled={busy} onClick={async () => (await submit(() => call('recipes.direct', { productId: pick.productId! }), `${pick.name} is now counted as stock, in pieces`)) && onDone()}>Count it as stock</Button>
          </div>
        )}
        {!cloud && <div className="border-t p-4"><Button type="submit" className="w-full" disabled={busy || !rows}>Save recipe</Button></div>}
      </form>
    </Dialog>
  )
}
