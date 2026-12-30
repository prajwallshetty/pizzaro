'use client'
import { DatabaseBackup, ImagePlus, Pencil, Plus, Printer as PrinterIcon, RefreshCw, Save } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { call } from '@/lib/client'
import { EDITABLE_ROLES, PERMS, PERM_IDS, permsOf } from '@/lib/perms'
import { cancelDoc, docText, kotDoc, receiptDoc, refundDoc, type Doc } from '@/lib/print/layout'
import { qrPath } from '@/lib/print/qr'
import { sampleCancelled, sampleKot, sampleOrder, sampleRefund } from '@/lib/print/sample'
import type { Settings } from '@/lib/settings'
import type { PrinterInput } from '@/lib/settings'
import { fillMessage, MESSAGE_FIELDS, plainAmount } from '@/lib/whatsapp'
import { ORDER_TYPES, ROLE_LABEL, TYPE_LABEL, type OrderType, type Role } from '@/lib/types'
import { logoDots, uploadPhoto } from './file-input'
import { useAction, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, MoneyInput, Segmented, Select, Textarea, Toggle } from './ui/form'

const TABS = { business: 'Business', printers: 'Printers', receipt: 'Tickets', tax: 'Tax and numbers', billing: 'Billing rules', payments: 'Payments', whatsapp: 'WhatsApp', feedback: 'Feedback', loyalty: 'Loyalty', permissions: 'Permissions', system: 'System and backup' }
type Tab = keyof typeof TABS
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export function SettingsScreen({ first, version, role }: { first: Settings; version: string; role: Role }) {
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
      <PageHead title="Settings">{tab !== 'printers' && <Button disabled={!dirty || busy} onClick={save}><Save /> {dirty ? 'Save changes' : 'Saved'}</Button>}</PageHead>
      <Segmented label="Settings section" className="mb-3 w-fit max-w-full bg-background" value={tab} onChange={(t) => (setTab(t), history.replaceState(null, '', `#${t}`))} options={(Object.keys(TABS) as Tab[]).map((value) => ({ value, label: TABS[value] }))} />
      {tab === 'business' && (
        <Card className="grid max-w-3xl gap-4 sm:grid-cols-2">
          <Logo value={s.shop.logo} onChange={(logo) => (setS({ ...s, shop: { ...s.shop, logo } }), setSaved({ ...saved, shop: { ...saved.shop, logo } }))} base={saved} />
          <Field label="Business name" hint="Printed on every bill"><Input maxLength={60} value={s.shop.name} onChange={(e) => set('shop', { name: e.target.value })} /></Field>
          <Field label="Phone"><Input maxLength={40} value={s.shop.phone} onChange={(e) => set('shop', { phone: e.target.value })} /></Field>
          <Field label="Address" className="sm:col-span-2"><Textarea maxLength={200} value={s.shop.address} onChange={(e) => set('shop', { address: e.target.value })} /></Field>
          <Field label="GSTIN"><Input maxLength={15} value={s.shop.gstin} onChange={(e) => set('shop', { gstin: e.target.value.toUpperCase() })} /></Field>
          <Field label="FSSAI licence number" hint="14 digits, required on food bills"><Input maxLength={14} value={s.shop.fssai} onChange={(e) => set('shop', { fssai: e.target.value })} /></Field>
        </Card>
      )}
      {tab === 'printers' && <Printers />}
      {tab === 'receipt' && <Tickets s={s} set={set} list={list} />}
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
          <div className="border-t pt-5"><Field label="Accounts closed up to" className="max-w-xs" hint="After your accountant has filed a month: nothing can be booked on that day or before. Empty: open."><Input type="date" value={s.accounts.lockedUntil} onChange={(e) => set('accounts', { lockedUntil: e.target.value })} /></Field></div>
        </Card>
      )}
      {tab === 'billing' && (
        <Card className="grid max-w-3xl gap-5 sm:grid-cols-2">
          <Field label="New orders start as"><Select value={s.pos.defaultType} onChange={(e) => set('pos', { defaultType: e.target.value as OrderType })}>{ORDER_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</Select></Field>
          <Field label="Ingredients leave the stock"><Select value={s.pos.stockWhen} onChange={(e) => set('pos', { stockWhen: e.target.value as 'bill' })}><option value="bill">When the bill is paid</option><option value="kitchen">When the kitchen gets the order</option></Select></Field>
          <Field label="Cashier discount limit, %" hint="More than this needs a manager's PIN"><Pct value={s.pos.cashierMaxDiscountBps} onChange={(cashierMaxDiscountBps) => set('pos', { cashierMaxDiscountBps })} /></Field>
          <Toggle label="Print the day report by itself" hint="After the day has ended, on the bill printer" checked={s.pos.printDayReport} onChange={(printDayReport) => set('pos', { printDayReport })} />
          <Lines label="Tables" hint="One per line. Leave empty to type any table." value={s.pos.tables} onChange={(v) => set('pos', { tables: list(v) })} />
          <Lines label="Reasons for cancelling" hint="One per line" value={s.pos.cancelReasons} onChange={(v) => set('pos', { cancelReasons: list(v) })} />
          <Lines label="Expense categories" hint="One per line" value={s.pos.expenseCategories} onChange={(v) => set('pos', { expenseCategories: list(v) })} />
        </Card>
      )}
      {tab === 'payments' && <Payments s={s} onChange={(payments) => setS({ ...s, payments })} />}
      {tab === 'permissions' && <Permissions s={s} mayEdit={role === 'super_admin'} onChange={(permissions) => setS({ ...s, permissions })} />}
      {tab === 'whatsapp' && <WhatsApp s={s} set={set} />}
      {tab === 'feedback' && <FeedbackTab s={s} set={set} />}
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
      {tab === 'system' && <System version={version} s={s} set={set} />}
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

type Set = <K extends keyof Settings>(k: K, v: Partial<Settings[K]>) => void

/** Saved right away, with a black and white copy for the bill printer. */
function Logo({ value, base, onChange }: { value: string; base: Settings; onChange: (logo: string) => void }) {
  const file = useRef<HTMLInputElement>(null)
  const { busy, submit } = useSubmit()
  const store = async (logo: string, dots: Awaited<ReturnType<typeof logoDots>> | null) => {
    await call('settings.save', { ...base, shop: { ...base.shop, logo } })
    await call('settings.logo', dots)
    onChange(logo)
  }
  return (
    <div className="flex items-center gap-4 sm:col-span-2">
      <span className="h-24 w-40 shrink-0 rounded-2xl border bg-white p-2"><img src={value || '/brand/logo.png'} alt="Logo" className="size-full object-contain" /></span>
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">On bills, invoices and the sign-in screen. Dark artwork on white prints best.</p>
        <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void submit(async () => store(await uploadPhoto(f, 600, 'image/png'), await logoDots(f)), 'Logo saved')
        }} />
        <Button size="sm" variant="outline" disabled={busy} onClick={() => file.current?.click()}><ImagePlus /> Choose a logo</Button>
        {value && <Button size="sm" variant="ghost" disabled={busy} onClick={() => submit(() => store('', null), 'Back to the original logo')}>Use the original</Button>}
      </div>
    </div>
  )
}

const PREVIEW = { receipt: 'Customer bill', kot: 'Kitchen KOT', cancel: 'Cancellation slip', refund: 'Refund receipt' }
function Tickets({ s, set, list }: { s: Settings; set: Set; list: (v: string) => string[] }) {
  const [show, setShow] = useState<keyof typeof PREVIEW>('receipt')
  const [columns, setColumns] = useState<'42' | '32'>('42')
  const width = Number(columns)
  const doc = { receipt: () => receiptDoc(sampleOrder(s), s, width, { feedback: s.feedback.enabled && s.whatsapp.publicUrl ? sampleCode(s) : '' }), kot: () => kotDoc(sampleKot(s), width), cancel: () => cancelDoc(sampleCancelled(s), s, width), refund: () => refundDoc(sampleOrder(s), sampleRefund(s), s, width) }[show]()
  return (
    <>
      <Segmented label="Ticket" className="mb-3 w-fit max-w-full" value={show} onChange={setShow} options={(Object.keys(PREVIEW) as (typeof show)[]).map((value) => ({ value, label: PREVIEW[value] }))} />
      <div className="grid items-start gap-3 lg:grid-cols-2">
        <Card className="space-y-5">
          {show === 'receipt' && (
            <>
              <Field label="Layout"><Segmented label="Layout" value={s.receipt.template} onChange={(template) => set('receipt', { template })} options={[{ value: 'standard', label: 'Standard' }, { value: 'compact', label: 'Compact' }, { value: 'detailed', label: 'Detailed' }]} /></Field>
              <Toggle label="Print the logo" hint="Choose yours under Business." checked={s.receipt.showLogo} onChange={(showLogo) => set('receipt', { showLogo })} />
              <Toggle label="Print the customer bill by itself" hint="Off: print it with a button when the customer asks" checked={s.receipt.autoPrint} onChange={(autoPrint) => set('receipt', { autoPrint })} />
              <Field label="Line under the name"><Input maxLength={120} value={s.receipt.header} onChange={(e) => set('receipt', { header: e.target.value })} /></Field>
              <Field label="Message at the bottom"><Textarea maxLength={200} value={s.receipt.footer} onChange={(e) => set('receipt', { footer: e.target.value })} /></Field>
            </>
          )}
          {show === 'kot' && (
            <>
              <Field label="Title" hint="Empty: KITCHEN ORDER"><Input maxLength={30} value={s.kot.title} onChange={(e) => set('kot', { title: e.target.value })} /></Field>
              <Toggle label="Show prices" hint="Usually off" checked={s.kot.showPrices} onChange={(showPrices) => set('kot', { showPrices })} />
              <Toggle label="Show the customer's name" checked={s.kot.showCustomer} onChange={(showCustomer) => set('kot', { showCustomer })} />
              <Lines label="Quick notes" hint="One per line. Buttons under the instructions field while billing." value={s.kot.quickNotes} onChange={(v) => set('kot', { quickNotes: list(v) })} />
            </>
          )}
          {show === 'cancel' && (
            <>
              <Toggle label="Print by itself" hint="On the bill printer, when a paid bill is cancelled" checked={s.cancelSlip.autoPrint} onChange={(autoPrint) => set('cancelSlip', { autoPrint })} />
              <Field label="Title"><Input maxLength={30} value={s.cancelSlip.title} onChange={(e) => set('cancelSlip', { title: e.target.value })} /></Field>
              <Field label="Message at the bottom"><Input maxLength={200} value={s.cancelSlip.footer} onChange={(e) => set('cancelSlip', { footer: e.target.value })} /></Field>
              <p className="text-sm text-muted-foreground">The kitchen gets its own cancellation ticket for anything it was already making.</p>
            </>
          )}
          {show === 'refund' && (
            <>
              <Toggle label="Print by itself" checked={s.refundSlip.autoPrint} onChange={(autoPrint) => set('refundSlip', { autoPrint })} />
              <Toggle label="Line for the customer's signature" checked={s.refundSlip.signature} onChange={(signature) => set('refundSlip', { signature })} />
              <Field label="Title"><Input maxLength={30} value={s.refundSlip.title} onChange={(e) => set('refundSlip', { title: e.target.value })} /></Field>
              <Field label="Message at the bottom"><Input maxLength={200} value={s.refundSlip.footer} onChange={(e) => set('refundSlip', { footer: e.target.value })} /></Field>
            </>
          )}
        </Card>
        <Card>
          <CardTitle title="Preview" hint="With a made-up order"><Segmented label="Paper" value={columns} onChange={setColumns} options={[{ value: '42', label: '80 mm' }, { value: '32', label: '58 mm' }]} /></CardTitle>
          <div className="overflow-x-auto"><div className="paper mx-auto w-fit rounded-xl border bg-white p-4">{show !== 'kot' && s.receipt.showLogo && <img src={s.shop.logo || '/brand/logo.png'} alt="" className="mx-auto mb-2 max-h-24 w-44 object-contain grayscale contrast-200" />}<Printed doc={doc} columns={width} /></div></div>
        </Card>
      </div>
    </>
  )
}

function Payments({ s, onChange }: { s: Settings; onChange: (p: Settings['payments']) => void }) {
  const [name, setName] = useState('')
  const change = (id: string, c: Partial<Settings['payments'][number]>) => onChange(s.payments.map((m) => (m.id === id ? { ...m, ...c } : m)))
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20)
  return (
    <Card className="max-w-3xl space-y-4">
      <p className="text-sm text-muted-foreground">Payments happen outside this program: at the QR stand, the card machine or in cash. The cashier records which one was used. Old bills keep the method they had.</p>
      <ul className="divide-y">{s.payments.map((m) => (
        <li key={m.id} className="flex items-center gap-4 py-3">
          <Input aria-label="Name" maxLength={20} value={m.label} onChange={(e) => change(m.id, { label: e.target.value })} className="max-w-xs" />
          <span className="flex-1" />
          {m.id === 'cash' ? <Badge>Always on: goes through the drawer</Badge> : <Toggle label={m.active ? 'In use' : 'Off'} checked={m.active} onChange={(active) => change(m.id, { active })} />}
        </li>
      ))}</ul>
      <form className="flex items-end gap-2" onSubmit={(e) => (e.preventDefault(), onChange([...s.payments, { id, label: name.trim(), active: true }]), setName(''))}>
        <Field label="Add a method" hint="For example: Meal card, Bank transfer" className="flex-1"><Input maxLength={20} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Button type="submit" variant="outline" className="mb-5" disabled={!id || s.payments.length >= 12 || s.payments.some((m) => m.id === id)}><Plus /> Add</Button>
      </form>
    </Card>
  )
}

function Permissions({ s, mayEdit, onChange }: { s: Settings; mayEdit: boolean; onChange: (p: Settings['permissions']) => void }) {
  return (
    <Card>
      <CardTitle title="What each role may do" hint={mayEdit ? 'The super admin may always do everything. Changes work from the next tap, without signing in again.' : 'Only a super admin can change this.'}>
        {mayEdit && Object.keys(s.permissions).length > 0 && <Button size="sm" variant="outline" onClick={() => onChange({})}>Back to the usual</Button>}
      </CardTitle>
      <div className="overflow-x-auto"><table className="w-full min-w-[46rem] text-sm">
        <thead><tr className="border-b text-left"><th className="py-2 pr-4">Allowed to</th>{EDITABLE_ROLES.map((r) => <th key={r} className="px-2 py-2 text-center">{ROLE_LABEL[r]}</th>)}</tr></thead>
        <tbody>{PERM_IDS.map((p) => (
          <tr key={p} className="border-b last:border-0 hover:bg-muted">
            <td className="py-1 pr-4 font-semibold">{PERMS[p][0]}</td>
            {EDITABLE_ROLES.map((r) => {
              const has = permsOf(r, s.permissions)
              const on = has.includes(p)
              return (
                <td key={r} className="text-center"><label className="inline-grid size-11 cursor-pointer place-items-center"><input
                  type="checkbox" className="size-5 accent-[#0a1a38]" disabled={!mayEdit} checked={on} aria-label={`${ROLE_LABEL[r]}: ${PERMS[p][0]}`}
                  onChange={() => onChange({ ...s.permissions, [r]: PERM_IDS.filter((x) => (x === p ? !on : has.includes(x))) })}
                /></label></td>
              )
            })}
          </tr>
        ))}</tbody>
      </table></div>
    </Card>
  )
}

function System({ version, s, set }: { version: string; s: Settings; set: Set }) {
  const { data, reload } = useAction('system.status', {}, 10_000)
  const { busy, submit } = useSubmit()
  const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`)
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Card className="space-y-4">
        <CardTitle title="Backups" hint="A full copy every hour, one file per day"><Button size="sm" variant="outline" disabled={busy} onClick={() => submit(() => call('backup.now', {}), 'Backup made').then(reload)}><DatabaseBackup /> Back up now</Button></CardTitle>
        {data && <p className="text-sm">{data.backups.last ? <>Last one: <b>{data.backups.last.when}</b>, {size(data.backups.last.size)}. {data.backups.count} {data.backups.count === 1 ? 'day' : 'days'} kept.</> : 'None yet. The first is made within an hour of starting.'}<span className="block break-all text-muted-foreground">{data.backups.folder}</span></p>}
        <Field label="Keep for how many days" className="max-w-40"><Whole value={s.backup.keepDays} onChange={(keepDays) => set('backup', { keepDays })} /></Field>
        <Field label="Second place for every backup" hint="A folder on a USB drive or one that a cloud drive copies. If this computer breaks, only copies elsewhere help."><Input placeholder={'For example E:\\backup or /media/usb'} maxLength={200} value={s.backup.folder} onChange={(e) => set('backup', { folder: e.target.value })} /></Field>
        {data?.backups.second && <p className={data.backups.second.ready ? 'text-sm' : 'rounded-xl bg-warning-soft px-3 py-2 text-sm font-semibold text-warning'}>{data.backups.second.ready ? `Last copy there: ${data.backups.second.last?.when ?? 'none yet'}` : 'That folder is not there right now. Is the drive plugged in?'}</p>}
      </Card>
      <Card className="space-y-4">
        <CardTitle title="Cloud copy" hint="To see the dashboard and reports from home" />
        {!data ? null : !data.cloud ? <p className="text-sm text-muted-foreground">Not set up. The README explains how.</p> : <p className="text-sm">Last sent: {data.lastSync ?? 'never'}. {data.waiting ? `${data.waiting} changes waiting for the internet.` : 'Everything is up to date.'}</p>}
        <p className="border-t pt-4 text-sm text-muted-foreground">PIZZARO POS {version}</p>
      </Card>
      <Card className="lg:col-span-2">
        <CardTitle title="Errors" hint="Problems the program ran into, newest first. Also in data/logs." />
        {!data?.errors.length ? <p className="text-sm text-muted-foreground">None.</p> : <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">{data.errors.map((e, i) => <li key={i} className="border-b pb-2 last:border-0"><span className="num text-muted-foreground">{e.when}, {e.where}</span><span className="block break-words">{e.error.split('\n')[0]}</span></li>)}</ul>}
      </Card>
    </div>
  )
}

const NEW: PrinterInput = { id: null, name: '', use: 'kitchen', type: 'network', host: '', port: 9100, device: '', systemName: '', columns: 48, checkStatus: true, itemWise: false, isDefault: false, active: true, deviceId: null }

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
  const agents = found.data?.agents ?? []
  // Online, the lists come from the print computers; otherwise from this one.
  const seen = found.data && (found.data.online ? agents.filter((a) => !p.deviceId || a.id === p.deviceId).map((a) => a.found) : [{ system: found.data.system, usb: found.data.usb, network: [] as string[] }])
  const list = (k: 'system' | 'usb' | 'network') => [...new Set(seen?.flatMap((f) => f[k]) ?? [])]
  return (
    <Dialog open onClose={onClose} title={p.id ? `Edit ${first.name}` : 'Add printer'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(async () => {
        const saved = await call('printers.save', p)
        if (p.active) await call('printers.test', { id: saved.id })
        return saved
      }, p.active ? 'Printer saved. A test ticket is on its way.' : 'Printer saved')) && onDone())}>
        <Field label="Name" hint="For example: Tandoor, Bar, Counter"><Input required maxLength={40} value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Connection"><Segmented label="Connection" value={p.type} onChange={(type) => set({ type })} options={[{ value: 'network', label: 'Network (LAN)' }, { value: 'system', label: windows ? 'USB or installed' : 'Installed' }, ...(windows ? [] : [{ value: 'usb' as const, label: 'USB' }]), { value: 'file', label: 'File' }]} /></Field>
        {found.data?.online && p.type !== 'file' && <Field label="Computer that prints it" hint={agents.length ? 'A USB printer only works on the computer it is plugged into' : 'Add the computer on the Printers screen first'}><Select value={p.deviceId ?? ''} onChange={(e) => set({ deviceId: Number(e.target.value) || null })}><option value="">Any print computer</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>}
        {p.type === 'network' && <datalist id="found-printers">{list('network').map((h) => <option key={h} value={h} />)}</datalist>}
        {p.type === 'network' && <div className="grid grid-cols-[1fr_7rem] gap-3"><Field label="IP address" hint="Print the printer's self-test page to find it, and keep it fixed in the router"><Input required list="found-printers" placeholder="192.168.1.50" value={p.host} onChange={(e) => set({ host: e.target.value.trim() })} /></Field><Field label="Port"><Input inputMode="numeric" value={p.port} onChange={(e) => set({ port: Number(e.target.value.replace(/\D/g, '')) })} /></Field></div>}
        {(p.type === 'system' || p.type === 'usb') && (
          <div className="flex items-end gap-2">
            {p.type === 'system'
              ? <Field label="Printer" className="flex-1"><Select required value={p.systemName} onChange={(e) => set({ systemName: e.target.value })}><option value="" disabled>{found.data ? (list('system').length ? 'Choose' : 'None found') : 'Looking…'}</option>{[...new Set([...list('system'), p.systemName])].filter(Boolean).map((n) => <option key={n}>{n}</option>)}</Select></Field>
              : <Field label="USB device" className="flex-1"><Select required value={p.device} onChange={(e) => set({ device: e.target.value })}><option value="" disabled>{found.data ? (list('usb').length ? 'Choose' : 'None plugged in') : 'Looking…'}</option>{[...new Set([...list('usb'), p.device])].filter(Boolean).map((n) => <option key={n}>{n}</option>)}</Select></Field>}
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

function WhatsApp({ s, set }: { s: Settings; set: Set }) {
  const w = s.whatsapp
  const box = useRef<HTMLTextAreaElement>(null)
  const o = sampleOrder(s)
  const insert = (field: string) => {
    const at = box.current?.selectionStart ?? w.template.length
    set('whatsapp', { template: w.template.slice(0, at) + `{${field}}` + w.template.slice(box.current?.selectionEnd ?? at) })
  }
  const preview = fillMessage(w.template, {
    customer_name: 'Asha', shop_name: s.shop.name, invoice_number: o.invoiceNo ?? '', total_amount: plainAmount(o.total), payment_method: 'UPI',
    invoice_link: w.publicUrl ? `${w.publicUrl}/i/...` : '', quote: s.quotes.enabled ? 'Your taste is as rare as your playlist.' : '',
  })
  return (
    <div className="grid items-start gap-3 xl:grid-cols-[1.4fr_1fr]">
      <Card className="space-y-5">
        <p className="text-sm text-muted-foreground">After a bill, one tap opens WhatsApp with the customer and the message filled in. The cashier presses send. No paid service is needed, and this program never sends anything by itself.</p>
        <Toggle label="Offer WhatsApp after a bill" checked={w.enabled} onChange={(enabled) => set('whatsapp', { enabled })} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Country code" hint="Put before 10-digit numbers"><Input inputMode="numeric" maxLength={4} value={w.countryCode} onChange={(e) => set('whatsapp', { countryCode: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Bill links work for, days" hint="0: they never expire"><Whole value={w.linkDays} onChange={(linkDays) => set('whatsapp', { linkDays })} /></Field>
        </div>
        <PublicAddress s={s} set={set} hint="The message then has a private link to the PDF bill. Empty: no link, and the cashier can attach the PDF by hand." />
        <div>
          <Field label="Message"><Textarea ref={box} rows={14} maxLength={1500} value={w.template} onChange={(e) => set('whatsapp', { template: e.target.value })} /></Field>
          <div className="mt-2 flex flex-wrap gap-1.5">{Object.entries(MESSAGE_FIELDS).map(([k, l]) => <button key={k} type="button" onClick={() => insert(k)} className="h-9 rounded-full border px-3 text-sm font-semibold hover:bg-muted"><Plus className="mr-1 inline size-3.5" />{l}</button>)}</div>
        </div>
      </Card>
      <Card><CardTitle title="Preview" hint="Lines whose field is empty are left out" /><p className="rounded-2xl rounded-tl-sm bg-green-soft p-4 text-sm break-words whitespace-pre-wrap">{preview}</p></Card>
    </div>
  )
}

const PublicAddress = ({ s, set, hint }: { s: Settings; set: Set; hint: string }) => (
  <Field label="Address customers can reach" hint={`A web address with https that leads to this program or its cloud copy. ${hint}`}><Input type="url" placeholder="https://bills.example.com" value={s.whatsapp.publicUrl} onChange={(e) => set('whatsapp', { publicUrl: e.target.value.trim().replace(/\/+$/, '') })} /></Field>
)

const sampleCode = (s: Settings) => `${s.whatsapp.publicUrl || 'https://bills.example.com'}/f/only-an-example1`

/** A ticket as it prints, with its QR code. The logo stands above it already. */
function Printed({ doc, columns }: { doc: Doc; columns: number }) {
  const at = doc.findIndex((r) => r.qr)
  if (at < 0) return docText(doc, columns)
  const q = qrPath(doc[at].qr!)
  return <>{docText(doc.slice(0, at), columns)}<svg viewBox={`0 0 ${q.size} ${q.size}`} className="mx-auto my-2 size-28" shapeRendering="crispEdges" role="img" aria-label="QR code"><path d={q.d} /></svg>{docText(doc.slice(at + 1), columns)}</>
}

function FeedbackTab({ s, set }: { s: Settings; set: Set }) {
  const on = s.feedback.enabled && !!s.whatsapp.publicUrl
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <Card className="space-y-5">
        <p className="text-sm text-muted-foreground">Customers scan the code on their bill and give stars for the visit, the food and the service. Nothing to install and no sign-in. Each bill can be rated once, within 30 days. Ratings show on the dashboard, and all of them are under Reports, Customer ratings.</p>
        <Toggle label="Print a feedback QR code on bills" hint="Also on PDF bills" checked={s.feedback.enabled} onChange={(enabled) => set('feedback', { enabled })} />
        <PublicAddress s={s} set={set} hint="The code opens a page there. Also used for WhatsApp bill links." />
        {s.feedback.enabled && !s.whatsapp.publicUrl && <p role="alert" className="rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning"><b>Bills print without the code for now.</b> A customer&apos;s phone cannot open a program that only runs inside your restaurant, so enter an address first.</p>}
        <Field label="Text above the code"><Textarea maxLength={80} value={s.feedback.caption} onChange={(e) => set('feedback', { caption: e.target.value })} /></Field>
      </Card>
      <Card><CardTitle title="Preview" hint={on ? 'The end of a bill' : 'How it will look'} />
        <div className="overflow-x-auto"><div className="paper mx-auto w-fit rounded-xl border bg-white p-4"><Printed doc={((d) => d.slice(d.findIndex((r) => r.text.startsWith('TOTAL')) - 1))(receiptDoc(sampleOrder(s), s, 42, { feedback: s.feedback.enabled ? sampleCode(s) : '' }))} columns={42} /></div></div>
      </Card>
    </div>
  )
}
