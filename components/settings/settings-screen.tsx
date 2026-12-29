'use client'
import { useRouter } from 'next/navigation'
import { useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/client'
import type { Settings } from '@/lib/settings'
import type { Menu } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button } from '../ui/button'
import { Field, Input, Select, Toggle } from '../ui/form'
import { MenuEditor } from './menu-editor'
import { PrinterSettings } from './printer-settings'

const TABS = [
  ['shop', 'Shop'],
  ['products', 'Menu items'],
  ['addons', 'Toppings and crusts'],
  ['sizes', 'Sizes and categories'],
  ['tax', 'GST and numbering'],
  ['receipt', 'Receipt and KOT'],
  ['printers', 'Printers'],
  ['pin', 'Admin PIN'],
] as const
type Tab = (typeof TABS)[number][0]

export type Edit = <K extends keyof Settings>(section: K, patch: Partial<Settings[K]>) => void

export function SettingsScreen({ initial, menu, hasPin, tab: first }: { initial: Settings; menu: Menu; hasPin: boolean; tab: string }) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>(TABS.some(([t]) => t === first) ? (first as Tab) : 'shop')
  const [saved, setSaved] = useState(initial)
  const [s, setS] = useState(initial)
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(s) !== JSON.stringify(saved)
  const edit: Edit = (section, patch) => setS((c) => ({ ...c, [section]: { ...c[section], ...patch } }))

  async function save(): Promise<boolean> {
    setBusy(true)
    try {
      const next = await api<Settings>('PUT', '/api/settings', s)
      setSaved(next)
      setS(next)
      router.refresh()
      toast.success('Settings saved')
      return true
    } catch (e) {
      toast.error((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col lg:grid lg:grid-cols-[220px_minmax(0,1fr)]">
      <nav className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 lg:flex-col lg:border-r lg:border-b-0 lg:p-3">
        {TABS.map(([id, label]) => (
          <button
            key={id} aria-pressed={tab === id} onClick={() => setTab(id)}
            className={cn('h-10 shrink-0 rounded-lg px-3 text-left text-sm font-medium whitespace-nowrap', tab === id ? 'bg-primary text-white' : 'hover:bg-muted')}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-8">
          {!hasPin && tab !== 'pin' && (
            <p className="mb-6 max-w-3xl rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning">
              Anyone at the till can change these settings.{' '}
              <button className="font-semibold underline" onClick={() => setTab('pin')}>Set an admin PIN</button>
            </p>
          )}
          {tab === 'shop' && (
            <Section title="Shop details" about="Printed at the top of every customer bill.">
              <Field label="Shop name"><Input value={s.shop.name} maxLength={60} onChange={(e) => edit('shop', { name: e.target.value })} /></Field>
              <Field label="Address"><Input value={s.shop.address} maxLength={200} onChange={(e) => edit('shop', { address: e.target.value })} /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Phone"><Input value={s.shop.phone} maxLength={40} onChange={(e) => edit('shop', { phone: e.target.value })} /></Field>
                <Field label="GSTIN"><Input value={s.shop.gstin} maxLength={15} onChange={(e) => edit('shop', { gstin: e.target.value.toUpperCase() })} /></Field>
                <Field label="FSSAI licence number"><Input value={s.shop.fssai} inputMode="numeric" maxLength={14} onChange={(e) => edit('shop', { fssai: e.target.value })} /></Field>
              </div>
            </Section>
          )}
          {tab === 'products' && <MenuEditor table="products" menu={menu} />}
          {tab === 'addons' && <MenuEditor table="addons" menu={menu} />}
          {tab === 'sizes' && (
            <div className="space-y-10">
              <MenuEditor table="sizes" menu={menu} />
              <MenuEditor table="categories" menu={menu} />
            </div>
          )}
          {tab === 'tax' && (
            <Section title="GST and numbering" about="Changes apply to new bills. Saved bills never change.">
              <Toggle label="Charge GST" checked={s.tax.enabled} onChange={(v) => edit('tax', { enabled: v })} />
              {s.tax.enabled && (
                <>
                  <Field label="GST rate" hint="Split equally into CGST and SGST. A menu item can have its own rate.">
                    <Rate value={s.tax.defaultBps} onChange={(v) => edit('tax', { defaultBps: v ?? 0 })} />
                  </Field>
                  <Toggle label="Menu prices already include GST" hint="On: GST is worked out from the price. Off: GST is added on top." checked={s.tax.inclusive} onChange={(v) => edit('tax', { inclusive: v })} />
                </>
              )}
              <Toggle label="Round the total to the nearest rupee" checked={s.tax.roundOff} onChange={(v) => edit('tax', { roundOff: v })} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Order number prefix" hint={`Orders look like ${s.numbering.orderPrefix}001 and restart each day.`}>
                  <Input value={s.numbering.orderPrefix} maxLength={6} onChange={(e) => edit('numbering', { orderPrefix: e.target.value })} />
                </Field>
                <Field label="Invoice prefix" hint={`Invoices look like ${s.numbering.invoicePrefix}/26-27/000001 and never repeat in a financial year.`}>
                  <Input value={s.numbering.invoicePrefix} maxLength={3} onChange={(e) => edit('numbering', { invoicePrefix: e.target.value })} />
                </Field>
                <Field label="Business day starts at" hint="Sales after midnight, before this time, count for the day before.">
                  <Select value={s.numbering.dayStartHour} onChange={(e) => edit('numbering', { dayStartHour: Number(e.target.value) })}>
                    {Array.from({ length: 9 }, (_, h) => <option key={h} value={h}>{h === 0 ? 'Midnight' : `${h}:00 AM`}</option>)}
                  </Select>
                </Field>
              </div>
            </Section>
          )}
          {tab === 'receipt' && (
            <Section title="Receipt and KOT" about="Paper width is set with each printer.">
              <Toggle label="Print the customer bill automatically" hint="Off: print it from the billing screen when asked for." checked={s.receipt.autoPrint} onChange={(v) => edit('receipt', { autoPrint: v })} />
              <Field label="Line under the shop name"><Input value={s.receipt.header} maxLength={120} onChange={(e) => edit('receipt', { header: e.target.value })} /></Field>
              <Field label="Message at the bottom"><Input value={s.receipt.footer} maxLength={200} onChange={(e) => edit('receipt', { footer: e.target.value })} /></Field>
              <Toggle label="Show prices on the KOT" checked={s.kot.showPrices} onChange={(v) => edit('kot', { showPrices: v })} />
            </Section>
          )}
          {tab === 'printers' && <PrinterSettings settings={s} edit={edit} dirty={dirty} save={save} />}
          {tab === 'pin' && <PinSettings hasPin={hasPin} />}
        </div>
        {dirty && (
          <div className="flex items-center justify-end gap-3 border-t p-3 lg:px-8">
            <span className="text-sm text-muted-foreground">Changes not saved</span>
            <Button variant="outline" onClick={() => setS(saved)}>Undo</Button>
            <Button disabled={busy} onClick={save}>Save settings</Button>
          </div>
        )}
      </div>
    </div>
  )
}

export const Section = ({ title, about, children }: { title: string; about?: string; children: ReactNode }) => (
  <section className="max-w-2xl space-y-5">
    <div>
      <h1 className="text-xl font-semibold">{title}</h1>
      {about && <p className="mt-1 text-sm text-muted-foreground">{about}</p>}
    </div>
    {children}
  </section>
)

export function Rate({ value, onChange, inherit }: { value: number | null; onChange: (v: number | null) => void; inherit?: boolean }) {
  const common = [0, 500, 1200, 1800, 2800, 4000]
  const all = value !== null && !common.includes(value) ? [...common, value] : common
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
      {inherit && <option value="">Shop rate</option>}
      {all.map((b) => <option key={b} value={b}>{b / 100}%</option>)}
    </Select>
  )
}

function PinSettings({ hasPin }: { hasPin: boolean }) {
  const router = useRouter()
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const ok = /^\d{4,8}$/.test(pin)
  const run = async (task: () => Promise<unknown>, done: string) => {
    try {
      await task()
      toast.success(done)
      setPin('')
      setAgain('')
      router.refresh()
    } catch (e) {
      toast.error((e as Error).message)
    }
  }
  return (
    <Section title="Admin PIN" about="Needed for settings, the day report and cancelling bills. Billing never asks for it.">
      <form
        className="max-w-xs space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          run(() => api('PUT', '/api/auth', { pin }), 'PIN saved')
        }}
      >
        <Field label={hasPin ? 'New PIN' : 'PIN'} hint="4 to 8 digits"><Input type="password" inputMode="numeric" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value)} /></Field>
        <Field label="Same PIN again" hint={again && again !== pin ? 'The two PINs are different' : undefined}><Input type="password" inputMode="numeric" maxLength={8} value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        <div className="flex gap-2">
          <Button type="submit" disabled={!ok || pin !== again}>{hasPin ? 'Change PIN' : 'Set PIN'}</Button>
          {hasPin && <Button variant="outline" onClick={() => run(() => api('DELETE', '/api/auth'), 'Locked')}>Lock now</Button>}
        </div>
      </form>
    </Section>
  )
}
