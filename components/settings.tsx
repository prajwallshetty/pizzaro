'use client'
import { Pencil, Plus, Printer as PrinterIcon, RefreshCw, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '@/lib/client'
import { docText, kotDoc, receiptDoc } from '@/lib/print/layout'
import { sampleKot, sampleOrder } from '@/lib/print/sample'
import type { Settings } from '@/lib/settings'
import type { PrinterInput } from '@/lib/settings'
import { ORDER_TYPES, TYPE_LABEL, type OrderType } from '@/lib/types'
import { useAction, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select, Textarea, Toggle } from './ui/form'

const TABS = { business: 'Business', printers: 'Printers', receipt: 'Bills and KOT', tax: 'Tax and numbers', billing: 'Billing rules', loyalty: 'Loyalty', system: 'System' }
type Tab = keyof typeof TABS
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function SettingsScreen({ first, version }: { first: Settings; version: string }) {
  const [saved, setSaved] = useState(first)
  const [s, setS] = useState(first)
  const [tab, setTab] = useState<Tab>('business')
  const { busy, submit } = useSubmit()
  const dirty = JSON.stringify(s) !== JSON.stringify(saved)
  useEffect(() => {
    const t = location.hash.slice(1)
    if (t in TABS) setTab(t as Tab)
  }, [])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const set = <K extends keyof Settings>(k: K, v: Partial<Settings[K]>) => setS({ ...s, [k]: { ...s[k], ...v } })
  const save = async () => (await submit(() => call('settings.save', s), 'Settings saved')) && setSaved(s)
  const list = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean)

  return (
    <>
      <PageHead title="Settings">{tab !== 'printers' && tab !== 'system' && <Button disabled={!dirty || busy} onClick={save}><Save /> {dirty ? 'Save changes' : 'Saved'}</Button>}</PageHead>
      <Segmented label="Settings section" className="mb-3 w-fit max-w-full bg-background" value={tab} onChange={(t) => (setTab(t), history.replaceState(null, '', `#${t}`))} options={(Object.keys(TABS) as Tab[]).map((value) => ({ value, label: TABS[value] }))} />
      {tab === 'business' && (
        <Card className="grid max-w-3xl gap-4 sm:grid-cols-2">
          <Field label="Business name" hint="Printed on every bill"><Input maxLength={60} value={s.shop.name} onChange={(e) => set('shop', { name: e.target.value })} /></Field>
          <Field label="Phone"><Input maxLength={40} value={s.shop.phone} onChange={(e) => set('shop', { phone: e.target.value })} /></Field>
          <Field label="Address" className="sm:col-span-2"><Textarea maxLength={200} value={s.shop.address} onChange={(e) => set('shop', { address: e.target.value })} /></Field>
          <Field label="GSTIN"><Input maxLength={15} value={s.shop.gstin} onChange={(e) => set('shop', { gstin: e.target.value.toUpperCase() })} /></Field>
          <Field label="FSSAI licence number" hint="14 digits, required on food bills"><Input maxLength={14} value={s.shop.fssai} onChange={(e) => set('shop', { fssai: e.target.value })} /></Field>
        </Card>
      )}
      {tab === 'printers' && <Printers />}
      {tab === 'receipt' && (
        <div className="grid items-start gap-3 lg:grid-cols-2">
          <Card className="space-y-5">
            <Field label="Bill template"><Segmented label="Bill template" value={s.receipt.template} onChange={(template) => set('receipt', { template })} options={[{ value: 'standard', label: 'Standard' }, { value: 'compact', label: 'Compact' }, { value: 'detailed', label: 'Detailed' }]} /></Field>
            <Toggle label="Print the logo" hint="Not on the compact bill" checked={s.receipt.showLogo} onChange={(showLogo) => set('receipt', { showLogo })} />
            <Toggle label="Print the customer bill by itself" hint="Off: print it with a button when the customer asks" checked={s.receipt.autoPrint} onChange={(autoPrint) => set('receipt', { autoPrint })} />
            <Field label="Line under the name"><Input maxLength={120} value={s.receipt.header} onChange={(e) => set('receipt', { header: e.target.value })} /></Field>
            <Field label="Message at the bottom"><Input maxLength={200} value={s.receipt.footer} onChange={(e) => set('receipt', { footer: e.target.value })} /></Field>
            <Toggle label="Show prices on the KOT" hint="Usually off" checked={s.kot.showPrices} onChange={(showPrices) => set('kot', { showPrices })} />
          </Card>
          <Card>
            <CardTitle title="Preview" hint="80 mm paper, with a made-up order" />
            <div className="flex flex-wrap gap-4 overflow-x-auto">
              <div className="paper rounded-xl border bg-white p-4">{s.receipt.showLogo && s.receipt.template !== 'compact' && <img src="/brand/logo.png" alt="" className="mx-auto mb-2 w-44 grayscale contrast-200" />}{docText(receiptDoc(sampleOrder(s), s, 42), 42)}</div>
              <div className="paper rounded-xl border bg-white p-4">{docText(kotDoc(sampleKot(s), 42), 42)}</div>
            </div>
          </Card>
        </div>
      )}
      {tab === 'tax' && (
        <Card className="max-w-3xl space-y-5">
          <Toggle label="Charge GST" hint="CGST and SGST in equal halves" checked={s.tax.enabled} onChange={(enabled) => set('tax', { enabled })} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Usual GST rate, %" hint="Products can have their own rate. Ask your accountant which applies."><Pct value={s.tax.defaultBps} onChange={(defaultBps) => set('tax', { defaultBps })} /></Field>
            <Field label="Menu prices"><Select value={s.tax.inclusive ? 'in' : 'ex'} onChange={(e) => set('tax', { inclusive: e.target.value === 'in' })}><option value="ex">GST is added on top</option><option value="in">GST is already included</option></Select></Field>
          </div>
          <Toggle label="Round the total to a whole rupee" checked={s.tax.roundOff} onChange={(roundOff) => set('tax', { roundOff })} />
          <div className="grid gap-4 border-t pt-5 sm:grid-cols-3">
            <Field label="Invoice prefix" hint={`Next look: ${s.numbering.invoicePrefix}/26-27/000001`}><Input maxLength={3} value={s.numbering.invoicePrefix} onChange={(e) => set('numbering', { invoicePrefix: e.target.value.toUpperCase() })} /></Field>
            <Field label="Refund prefix" hint="For credit notes"><Input maxLength={3} value={s.numbering.refundPrefix} onChange={(e) => set('numbering', { refundPrefix: e.target.value.toUpperCase() })} /></Field>
            <Field label="Order prefix" hint="Order numbers start again every day"><Input maxLength={6} value={s.numbering.orderPrefix} onChange={(e) => set('numbering', { orderPrefix: e.target.value })} /></Field>
            <Field label="Financial year starts in" hint="Invoice numbers start again then"><Select value={s.numbering.yearStartMonth} onChange={(e) => set('numbering', { yearStartMonth: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Select></Field>
            <Field label="A new day starts at" hint="Bills after midnight count for the day before"><Select value={s.numbering.dayStartHour} onChange={(e) => set('numbering', { dayStartHour: Number(e.target.value) })}>{Array.from({ length: 9 }, (_, i) => <option key={i} value={i}>{i === 0 ? 'Midnight' : `${i} am`}</option>)}</Select></Field>
          </div>
        </Card>
      )}
      {tab === 'billing' && (
        <Card className="grid max-w-3xl gap-5 sm:grid-cols-2">
          <Field label="New orders start as"><Select value={s.pos.defaultType} onChange={(e) => set('pos', { defaultType: e.target.value as OrderType })}>{ORDER_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</Select></Field>
          <Field label="Half-and-half price"><Select value={s.pos.halfRule} onChange={(e) => set('pos', { halfRule: e.target.value as 'higher' })}><option value="higher">The dearer half</option><option value="average">The average of both</option></Select></Field>
          <Field label="Cashier discount limit, %" hint="More than this needs a manager's PIN"><Pct value={s.pos.cashierMaxDiscountBps} onChange={(cashierMaxDiscountBps) => set('pos', { cashierMaxDiscountBps })} /></Field>
          <span />
          <Lines label="Tables" hint="One per line. Leave empty to type any table." value={s.pos.tables} onChange={(v) => set('pos', { tables: list(v) })} />
          <Lines label="Reasons for cancelling" hint="One per line" value={s.pos.cancelReasons} onChange={(v) => set('pos', { cancelReasons: list(v) })} />
          <Lines label="Expense categories" hint="One per line" value={s.pos.expenseCategories} onChange={(v) => set('pos', { expenseCategories: list(v) })} />
        </Card>
      )}
      {tab === 'loyalty' && (
        <Card className="max-w-3xl space-y-5">
          <Toggle label="Loyalty points" hint="Saved customers collect points on every bill" checked={s.loyalty.enabled} onChange={(enabled) => set('loyalty', { enabled })} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Points for every ₹100"><Whole value={s.loyalty.earnPer100} onChange={(earnPer100) => set('loyalty', { earnPer100 })} /></Field>
            <Field label="One point is worth"><MoneyInput value={s.loyalty.pointValue} onChange={(v) => set('loyalty', { pointValue: v ?? 0 })} /></Field>
            <Field label="Fewest points to use"><Whole value={s.loyalty.minRedeem} onChange={(minRedeem) => set('loyalty', { minRedeem })} /></Field>
          </div>
          <p className="num text-sm text-muted-foreground">Customers get back about {((s.loyalty.earnPer100 * s.loyalty.pointValue) / 100).toFixed(2)}% of what they spend.</p>
        </Card>
      )}
      {tab === 'system' && <System version={version} />}
    </>
  )
}

function Pct({ value, onChange }: { value: number; onChange: (bps: number) => void }) {
  const [text, setText] = useState(String(value / 100))
  return <Input inputMode="decimal" value={text} onChange={(e) => (setText(e.target.value), Number.isFinite(Number(e.target.value)) && onChange(Math.round(Number(e.target.value) * 100)))} />
}
const Whole = ({ value, onChange }: { value: number; onChange: (n: number) => void }) => <Input inputMode="numeric" value={value || ''} onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, '')))} />
function Lines({ label, hint, value, onChange }: { label: string; hint: string; value: string[]; onChange: (v: string) => void }) {
  const [text, setText] = useState(value.join('\n'))
  return <Field label={label} hint={hint}><Textarea rows={6} value={text} onChange={(e) => (setText(e.target.value), onChange(e.target.value))} /></Field>
}

function System({ version }: { version: string }) {
  const { data } = useAction('system.status', {}, 10_000)
  return (
    <Card className="max-w-3xl space-y-4">
      <p><b>PizzaPOS {version}</b></p>
      <div><p className="font-bold">Backups</p><p className="text-sm text-muted-foreground">A full copy is written every hour to data/backups on the shop computer, one file per day, for 30 days. Copy that folder to a USB drive or cloud folder now and then.</p></div>
      <div><p className="font-bold">Cloud copy</p>
        {!data ? null : !data.cloud ? <p className="text-sm text-muted-foreground">Not set up. The README explains how to see the dashboard and reports from home.</p> : <p className="text-sm">Last sent: {data.lastSync ?? 'never'}. {data.waiting ? `${data.waiting} changes waiting for the internet.` : 'Everything is up to date.'}</p>}
      </div>
    </Card>
  )
}

const NEW: PrinterInput = { id: null, name: '', use: 'kitchen', type: 'network', host: '', port: 9100, device: '', systemName: '', columns: 48, checkStatus: true, itemWise: false, isDefault: false, active: true }

function Printers() {
  const { data, reload } = useAction('printers.list', {})
  const [edit, setEdit] = useState<PrinterInput | null>(null)
  const { busy, submit } = useSubmit()
  if (!data) return <Loading />
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      {(['kitchen', 'receipt'] as const).map((use) => {
        const rows = data.filter((p) => p.use === use)
        return (
          <Card key={use}>
            <CardTitle title={use === 'kitchen' ? 'Kitchen printers' : 'Customer bill printer'} hint={use === 'kitchen' ? 'KOTs go to the default one, unless a category or product has its own' : 'Bills, refund slips and shift reports'}>
              <Button size="sm" variant="outline" onClick={() => setEdit({ ...NEW, use, isDefault: !rows.length, name: rows.length ? '' : use === 'kitchen' ? 'Kitchen' : 'Counter' })}><Plus /> Add</Button>
            </CardTitle>
            {!rows.length ? <Empty title={use === 'kitchen' ? 'No kitchen printer yet' : 'No bill printer yet'}>{use === 'kitchen' ? 'Until you add one, KOTs cannot print.' : 'Bills are saved without it. Add one to print them.'}</Empty> : (
              <ul className="divide-y">{rows.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2 py-3">
                  <span className="min-w-0 flex-1"><b className="block">{p.name}</b><span className="text-sm text-muted-foreground">{{ network: `${p.host}:${p.port}`, usb: p.device, system: p.systemName, file: 'Saves to a file' }[p.type]}, {p.columns === 32 ? '58' : '80'} mm{p.itemWise && ', one ticket per item'}</span></span>
                  {!p.active ? <Badge>Off</Badge> : p.isDefault && <Badge tone="blue">Default</Badge>}
                  <Button size="sm" variant="outline" disabled={busy || !p.active} onClick={() => submit(() => call('printers.test', { id: p.id }), 'Test sent. Check the printer.')}><PrinterIcon /> Test</Button>
                  <Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEdit(p as PrinterInput)}><Pencil /></Button>
                </li>
              ))}</ul>
            )}
          </Card>
        )
      })}
      {edit && <PrinterForm first={edit} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void reload())} />}
    </div>
  )
}

function PrinterForm({ first, onClose, onDone }: { first: PrinterInput; onClose: () => void; onDone: () => void }) {
  const [p, setP] = useState(first)
  const set = (x: Partial<PrinterInput>) => setP({ ...p, ...x })
  const found = useAction('printers.detect', {})
  const { busy, submit } = useSubmit()
  const windows = found.data?.platform === 'win32'
  return (
    <Dialog open onClose={onClose} title={p.id ? `Edit ${first.name}` : 'Add printer'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(async () => {
        const saved = await call('printers.save', p)
        if (p.active) await call('printers.test', { id: saved.id })
        return saved
      }, p.active ? 'Printer saved. A test ticket is on its way.' : 'Printer saved')) && onDone())}>
        <Field label="Name" hint="For example: Pizza oven, Bar, Counter"><Input required maxLength={40} value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Connection"><Segmented label="Connection" value={p.type} onChange={(type) => set({ type })} options={[{ value: 'network', label: 'Network (LAN)' }, { value: 'system', label: windows ? 'USB or installed' : 'Installed' }, ...(windows ? [] : [{ value: 'usb' as const, label: 'USB' }]), { value: 'file', label: 'File' }]} /></Field>
        {p.type === 'network' && <div className="grid grid-cols-[1fr_7rem] gap-3"><Field label="IP address" hint="Print the printer's self-test page to find it, and keep it fixed in the router"><Input required placeholder="192.168.1.50" value={p.host} onChange={(e) => set({ host: e.target.value.trim() })} /></Field><Field label="Port"><Input inputMode="numeric" value={p.port} onChange={(e) => set({ port: Number(e.target.value.replace(/\D/g, '')) })} /></Field></div>}
        {(p.type === 'system' || p.type === 'usb') && (
          <div className="flex items-end gap-2">
            {p.type === 'system'
              ? <Field label="Printer" className="flex-1"><Select required value={p.systemName} onChange={(e) => set({ systemName: e.target.value })}><option value="" disabled>{found.data ? (found.data.system.length ? 'Choose' : 'None found on this computer') : 'Looking…'}</option>{[...new Set([...(found.data?.system ?? []), p.systemName])].filter(Boolean).map((n) => <option key={n}>{n}</option>)}</Select></Field>
              : <Field label="USB device" className="flex-1"><Select required value={p.device} onChange={(e) => set({ device: e.target.value })}><option value="" disabled>{found.data ? (found.data.usb.length ? 'Choose' : 'None plugged in') : 'Looking…'}</option>{[...new Set([...(found.data?.usb ?? []), p.device])].filter(Boolean).map((n) => <option key={n}>{n}</option>)}</Select></Field>}
            <Button size="icon" variant="outline" aria-label="Look again" onClick={() => void found.reload()}><RefreshCw /></Button>
          </div>
        )}
        {p.type === 'file' && <p className="rounded-2xl bg-muted px-4 py-3 text-sm">For trying things out: tickets are saved in data/print-output and nothing prints.</p>}
        <Field label="Paper"><Select value={p.columns} onChange={(e) => set({ columns: Number(e.target.value) as 48 })}><option value={48}>80 mm, 48 characters</option><option value={42}>80 mm, 42 characters</option><option value={32}>58 mm, 32 characters</option></Select></Field>
        {p.type === 'network' && <Toggle label="Check paper and cover before printing" hint="Turn off if the printer reports errors although it is fine" checked={p.checkStatus} onChange={(checkStatus) => set({ checkStatus })} />}
        {p.use === 'kitchen' && <Toggle label="One ticket per item" hint="Instead of one ticket for the whole order" checked={p.itemWise} onChange={(itemWise) => set({ itemWise })} />}
        <Toggle label="Default printer" checked={p.isDefault} onChange={(isDefault) => set({ isDefault })} />
        <Toggle label="In use" checked={p.active} onChange={(active) => set({ active })} />
        <Button type="submit" className="w-full" disabled={busy}>Save and test</Button>
      </form>
    </Dialog>
  )
}
