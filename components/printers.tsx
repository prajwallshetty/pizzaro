'use client'
import { Monitor, Pencil, Plug, Plus, Printer as PrinterIcon, Radar, RefreshCw, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { call } from '@/lib/client'
import type { PrinterInput, Settings } from '@/lib/settings'
import { PRINT_LABEL } from '@/lib/types'
import type { OutputOf } from '@/lib/server/actions'
import { useAction, useSubmit } from './hooks'
import { useQz } from './qz'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th, type Tone } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input, Segmented, Select, Toggle } from './ui/form'

const CONNECTION: Record<string, string> = { network: 'LAN', system: 'USB or installed', usb: 'USB', file: 'File' }
const good = ['Reachable', 'Connected', 'Installed']
const NEW: PrinterInput = { id: null, name: '', use: 'kitchen', type: 'network', host: '', port: 9100, device: '', systemName: '', columns: 48, checkStatus: true, itemWise: false, isDefault: false, active: true, deviceId: null }
type Overview = OutputOf<'devices.overview'>
type Act = (work: () => Promise<unknown>, done: string) => Promise<void>
type Tickets = { kot: Pick<Settings['kot'], 'showPrices' | 'showCustomer'>; receipt: Pick<Settings['receipt'], 'autoPrint' | 'showLogo'> }

/** Everything about printing: the connection, which printer prints what, and what became of each ticket. */
export function Printers({ tickets }: { tickets: Tickets }) {
  const { data, reload } = useAction('devices.overview', {}, 4000)
  const list = useAction('printers.list', {})
  const [add, setAdd] = useState(false)
  const [edit, setEdit] = useState<PrinterInput | null>(null)
  const { busy, submit } = useSubmit()
  const qz = useQz()
  if (!data) return <Loading />
  const act: Act = (work, done) => submit(work, done).then(() => (void list.reload(), reload()))
  return (
    <>
      <PageHead title="Printer settings" />
      <div className="mb-3 grid items-start gap-3 xl:grid-cols-2">
        <QzCard busy={busy} act={act} />
        <Choose data={data} printers={(list.data ?? []) as PrinterInput[]} busy={busy} act={act} />
      </div>
      <TicketCards first={tickets} />

      <Card className="mb-3">
        <CardTitle title="Printers" hint="Several are possible. KOTs go to the default kitchen printer, unless a category or product has its own."><Button size="sm" variant="outline" onClick={() => setEdit({ ...NEW, type: qz.station ? 'system' : 'network', deviceId: qz.station?.id ?? null, isDefault: !data.printers.some((p) => p.use === 'kitchen') })}><Plus /> Add</Button></CardTitle>
        {!data.printers.length ? <Empty title="No printer yet">Choose one above, or press Add.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[52rem] text-sm">
            <thead><tr>{['Printer', 'Prints', 'Connection', 'Computer', 'Status', 'Pending', 'Failed', 'Last sent to printer', '', ''].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.printers.map((p) => (
              <tr key={p.id} className="border-t">
                <td className={td}><b className="block">{p.name}</b><span className="text-muted-foreground">{p.columns === 32 ? '58' : '80'} mm</span></td>
                <td className={td}>{p.use === 'kitchen' ? 'Kitchen (KOT)' : 'Bills'}</td>
                <td className={td}>{CONNECTION[p.type]}<span className="block break-all text-muted-foreground">{p.address}</span></td>
                <td className={td}>{p.device ?? (data.online ? 'Any print agent' : 'This program')}</td>
                <td className={td}>{!p.active ? <Badge>Off</Badge> : p.status ? <Badge tone={good.includes(p.status) ? 'good' : p.status.startsWith('Not ') || p.status.startsWith('Offline') || p.status.startsWith('QZ') ? 'bad' : 'neutral'}>{p.status}</Badge> : <span className="text-muted-foreground">{p.device || data.online ? 'No report' : '-'}</span>}</td>
                <td className={`${td} num`}>{p.waiting}</td>
                <td className={`${td} num`}>{p.failed > 0 ? <Badge tone="bad">{p.failed}</Badge> : 0}</td>
                <td className={`${td} num`}>{p.lastPrint ?? 'Never'}</td>
                <td className={td}><Button size="sm" variant="outline" disabled={busy || !p.active} onClick={() => act(() => call('printers.test', { id: p.id }), 'Test sent. Check the printer.')}><PrinterIcon /> Test print</Button></td>
                <td className={td}><Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEdit(list.data?.find((x) => x.id === p.id) as PrinterInput)}><Pencil /></Button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>


      <Jobs data={data} busy={busy} act={act} />

      {(data.online || data.devices.length > 0) && (
        <Card className="mt-3">
          <CardTitle title="Computers that print" hint="With QZ Tray in the browser, or with the print agent, which needs no open browser">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('printers.scan', {}), 'Looking for printers on the shop network')}><Radar /> Find printers</Button>
            <Button size="sm" onClick={() => setAdd(true)}><Plus /> Add a print agent</Button>
          </CardTitle>
          {!data.devices.length ? <Empty title="No computer yet">Set up QZ Tray above, or a print agent.</Empty> : (
            <ul className="divide-y">{data.devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                <Monitor className="size-5 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <b className="block">{d.name}</b>
                  <span className="num text-sm text-muted-foreground">{d.kind === 'qz' ? 'QZ Tray, ' : d.paired ? 'Print agent, ' : ''}{d.paired ? `last heartbeat: ${d.lastSeen ?? 'never'}${d.version && d.kind !== 'qz' ? `, version ${d.version}` : ''}` : 'Waiting to be paired'}</span>
                  {d.errors.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Recent problems ({d.errors.length})</summary><ul className="mt-1 space-y-1 break-words">{d.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></details>}
                </span>
                {d.kind !== 'qz' && d.paired && d.version && d.version !== data.latest && <Badge tone="warn">Update to {data.latest}</Badge>}
                <Badge tone={d.online ? 'good' : d.paired ? 'bad' : 'neutral'}>{d.online ? 'Online' : !d.ready ? 'QZ Tray not connected' : d.paired ? 'Offline' : 'Not paired'}</Badge>
                <Button size="icon" variant="ghost" aria-label={`Remove ${d.name}`} disabled={busy} onClick={() => confirm(`Remove ${d.name}? It can no longer print until it is paired again.`) && act(() => call('devices.revoke', { id: d.id }), 'Computer removed')}><Trash2 /></Button>
              </li>
            ))}</ul>
          )}
        </Card>
      )}

      {add && <AddComputer onClose={() => (setAdd(false), void reload())} />}
      {edit && <PrinterForm first={edit} onClose={() => setEdit(null)} onDone={() => (setEdit(null), void list.reload(), void reload())} />}
    </>
  )
}

function QzCard({ busy, act }: { busy: boolean; act: Act }) {
  const qz = useQz()
  const [name, setName] = useState('Counter computer')
  const cert = useAction('qz.certificate', {}, 60_000)
  const origin = typeof location === 'undefined' ? '' : location.origin
  if (!qz.station)
    return (
      <Card>
        <CardTitle title="Print from this computer" hint="With QZ Tray, a free program that connects this browser to your printer" />
        <Signing cert={cert} />
        <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-sm">
          <li>Connect the printer by USB and install its Windows driver. For the Xprinter XP-V320M this is Xprinter&apos;s 80 mm driver.</li>
          <li>Install QZ Tray from <a className="font-semibold underline" href="https://qz.io/download" target="_blank" rel="noreferrer">qz.io/download</a> and start it.</li>
          <li>Give this computer a name and press the button.</li>
        </ol>
        <form className="flex items-end gap-2" onSubmit={(e) => (e.preventDefault(), void act(() => call('qz.enable', { name }), 'This computer prints from now on'))}>
          <Field label="Name of this computer" className="flex-1"><Input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button type="submit" disabled={busy}><Plug /> Use QZ Tray here</Button>
        </form>
      </Card>
    )
  const [label, tone]: [string, Tone] = { connected: ['Connected', 'good'], connecting: ['Connecting…', 'blue'], asking: ['Waiting for permission', 'warn'], off: ['Not connected', 'bad'] }[qz.state] as [string, Tone]
  return (
    <Card>
      <CardTitle title="QZ Tray on this computer" hint={qz.station.name}><span role="status"><Badge tone={tone}>{label}</Badge></span></CardTitle>
      <div className="space-y-3 text-sm">
        {qz.state === 'connected' && <p>QZ Tray {qz.version} answers. Tickets print while the POS is open and someone is signed in on this computer.{!qz.here && ' Another open tab does the printing.'}</p>}
        <Signing cert={cert} />
        {qz.state === 'asking' && !qz.untrusted && <p>QZ Tray shows a question on this computer. Tick <b>Remember this decision</b> and press <b>Allow</b>. If ticking it greys out Allow, press Allow without it and run the command below.</p>}
        {qz.untrusted && <p><b>QZ Tray does not trust this POS on this computer yet</b>, so it asks each time and cannot remember the answer. Run the command below once to stop the questions.</p>}
        {qz.state === 'off' && <p>{qz.error} Check that its icon is near the Windows clock. If the browser asks whether this site may reach apps on this device, press Allow.</p>}
        <div className="flex flex-wrap gap-2">
          {qz.state !== 'connected' && <Button size="sm" onClick={qz.reconnect}><RefreshCw /> Try again</Button>}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm('Stop printing from this computer? Its printers have to be chosen again later.') && act(() => call('devices.revoke', { id: qz.station!.id }), 'This computer no longer prints')}>Stop using this computer</Button>
        </div>
        <details open={qz.untrusted || qz.state === 'asking' || undefined}>
          <summary className="cursor-pointer font-semibold">Stop QZ Tray asking (do this once)</summary>
          <p className="mt-2">This makes QZ Tray on this computer trust the certificate this POS signs with. Open PowerShell from the Start menu, paste this and press Enter. Windows then asks for permission: press Yes.</p>
          <pre className="mt-1 rounded-xl bg-muted p-3 text-xs break-all whitespace-pre-wrap select-all">{`iwr -UseBasicParsing ${origin}/agent/qz-trust.ps1 -OutFile $env:TEMP\\qz-trust.ps1\npowershell -ExecutionPolicy Bypass -File $env:TEMP\\qz-trust.ps1 -Server ${origin}`}</pre>
          <p className="mt-1">It restarts QZ Tray by itself. Then press Try again, or reload this page.</p>
        </details>
      </div>
    </Card>
  )
}

/** Whether the server can sign at all, and for how long. */
function Signing({ cert }: { cert: { data: OutputOf<'qz.certificate'> | null; error: string | null } }) {
  const d = cert.data
  const problem = !d
    ? cert.error && `${cert.error} QZ Tray cannot be used until this is fixed.`
    : d.daysLeft < 0 ? `The signing certificate expired on ${d.until}, so QZ Tray asks about every ticket. Make a new one.`
    : d.daysLeft < 60 ? `The signing certificate expires on ${d.until}. Make a new one before then.`
    : d.inDatabase ? 'The signing key is still in the database. Move to one in the server settings (QZ_PRIVATE_KEY and QZ_CERTIFICATE).' : ''
  return problem ? <p role="alert" className="mb-3 rounded-xl bg-warning-soft p-3 text-sm">{problem} The steps are in docs/printing.md, under Signing.</p> : null
}

const LIKELY = /xp-?v?320|xp-?80|xprinter|pos-?80|80mm|thermal|receipt/i

/** The printers of this computer, with one tap to use each for KOTs or bills. */
function Choose({ data, printers, busy, act }: { data: Overview; printers: PrinterInput[]; busy: boolean; act: Act }) {
  const qz = useQz()
  const found = useAction('printers.detect', {}, 4000, !!qz.station)
  const names = found.data?.agents.find((a) => a.id === qz.station?.id)?.found.system ?? []
  const main = (use: 'kitchen' | 'receipt') => printers.find((p) => p.use === use && p.isDefault) ?? printers.find((p) => p.use === use)
  const uses = (p: PrinterInput | undefined, name: string) => !!p?.active && p.type === 'system' && p.systemName === name && p.deviceId === qz.station?.id
  const choose = (use: 'kitchen' | 'receipt', systemName: string) => {
    const old = main(use)
    const label = use === 'kitchen' ? 'KOTs' : 'customer bills'
    return act(
      () => call('printers.save', { ...(old ?? { ...NEW, name: use === 'kitchen' ? 'Kitchen' : 'Counter', use }), type: 'system', systemName, deviceId: qz.station!.id, isDefault: true, active: true }),
      `${systemName} prints the ${label}`,
    )
  }
  return (
    <Card>
      <CardTitle title="Choose the printer" hint="One printer can do both">{qz.station && <Button size="sm" variant="outline" disabled={busy || qz.state !== 'connected'} onClick={() => act(() => call('printers.scan', {}), 'Looking for printers')}><Radar /> Find printers</Button>}</CardTitle>
      {!names.length ? <Empty title={qz.station ? 'No printer found yet' : 'Set up this computer first'}>{qz.station ? (qz.state === 'connected' ? 'Install the printer in Windows, then press Find printers.' : 'The list appears when QZ Tray is connected.') : 'Then its printers are listed here.'}</Empty> : (
        <ul className="divide-y">{[...names].sort((a, b) => Number(LIKELY.test(b)) - Number(LIKELY.test(a))).map((n) => (
          <li key={n} className="flex flex-wrap items-center gap-2 py-3">
            <span className="min-w-0 flex-1"><b className="block break-words">{n}</b>{LIKELY.test(n) && <span className="text-sm text-muted-foreground">Looks like a receipt printer</span>}</span>
            {(['kitchen', 'receipt'] as const).map((use) => {
              const on = uses(main(use), n)
              return <Button key={use} size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on} disabled={busy} onClick={() => !on && choose(use, n)}>{use === 'kitchen' ? (on ? 'Prints KOTs' : 'Use for KOTs') : on ? 'Prints bills' : 'Use for bills'}</Button>
            })}
          </li>
        ))}</ul>
      )}
      {data.printers.length > 0 && <p className="mt-2 text-sm text-muted-foreground">Press Test print below to check it.</p>}
    </Card>
  )
}

function TicketCards({ first }: { first: Tickets }) {
  const [t, setT] = useState(first)
  const { busy, submit } = useSubmit()
  const save = async <K extends keyof Tickets>(k: K, v: Partial<Tickets[K]>) => {
    if (busy) return
    const before = t
    setT({ ...t, [k]: { ...t[k], ...v } })
    if (!(await submit(async () => (await call('printing.save', { [k]: v }), true), 'Saved'))) setT(before)
  }
  const more = <Link href="/settings#receipt" className="shrink-0 text-sm font-semibold whitespace-nowrap underline">Texts and preview</Link>
  return (
    <div className="mb-3 grid items-start gap-3 lg:grid-cols-2">
      <Card className="space-y-4">
        <CardTitle title="KOT" hint="Prints by itself when a bill is confirmed or an order goes to the kitchen">{more}</CardTitle>
        <Toggle label="Show prices" hint="Usually off" checked={t.kot.showPrices} onChange={(showPrices) => save('kot', { showPrices })} />
        <Toggle label="Show the customer's name" checked={t.kot.showCustomer} onChange={(showCustomer) => save('kot', { showCustomer })} />
      </Card>
      <Card className="space-y-4">
        <CardTitle title="Customer receipt" hint="A separate ticket from the KOT">{more}</CardTitle>
        <Toggle label="Print it by itself" hint="Off: print it with a button when the customer asks" checked={t.receipt.autoPrint} onChange={(autoPrint) => save('receipt', { autoPrint })} />
        <Toggle label="Print the logo" checked={t.receipt.showLogo} onChange={(showLogo) => save('receipt', { showLogo })} />
      </Card>
    </div>
  )
}

const state = (j: Overview['jobs'][number]): [string, Tone] =>
  j.status === 'printed' ? (({ submitted: ['In the Windows queue, result unknown', 'neutral'], sent: ['Sent to printer', 'good'], checked: ['Printer confirmed', 'good'], seen: ['Seen by staff', 'good'] } as Record<string, [string, Tone]>)[j.proof] ?? ['Sent to printer', 'good'])
  : j.status === 'queued' ? (j.attempts ? ['Retrying', 'warn'] : ['Pending', 'neutral'])
  : (({ printing: ['Processing', 'blue'], failed: ['Failed', 'bad'], uncertain: ['Check printer', 'warn'] } as Record<string, [string, Tone]>)[j.status] ?? [j.status, 'neutral'])

function Jobs({ data, busy, act }: { data: Overview; busy: boolean; act: Act }) {
  const [show, setShow] = useState<'open' | 'all'>('all')
  const rows = show === 'open' ? data.jobs : data.history
  return (
    <Card>
      <CardTitle title="Print job history" hint="Orders and payments are saved whatever happens here. A printer cannot prove that the paper came out."><Segmented label="Which jobs" value={show} onChange={setShow} options={[{ value: 'all', label: 'Last 50' }, { value: 'open', label: `Pending and failed (${data.jobs.length})` }]} /></CardTitle>
      {!rows.length ? <p className="text-sm text-muted-foreground">{show === 'open' ? 'Nothing waiting and nothing failed.' : 'Nothing printed yet.'}</p> : (
        <ul className="max-h-[32rem] divide-y overflow-y-auto text-sm">{rows.map((j) => {
          const [label, tone] = state(j)
          return (
            <li key={j.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <span className="min-w-0 flex-1"><b>{PRINT_LABEL[j.kind]}{j.orderNo && `, order ${j.orderNo}`}</b>{j.printer && `, ${j.printer}`}{j.isReprint && ' (reprint)'}<span className="num block text-muted-foreground">{j.when}{j.attempts > 1 && `, ${j.attempts} tries`}{j.error && `. ${j.error}`}</span></span>
              <Badge tone={tone}>{label}</Badge>
              {j.status === 'uncertain' && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('print.ack', { id: j.id, didPrint: true }), 'Marked as printed')}>It printed</Button>}
              {(j.status === 'failed' || j.status === 'uncertain') && <Button size="sm" disabled={busy} onClick={() => act(() => call('print.retry', { id: j.id }), 'Queued again')}>Print again</Button>}
              {j.status === 'printed' && j.orderId && (j.kind === 'kot' || j.kind === 'receipt') && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('orders.print', { kind: j.kind as 'kot', orderId: j.orderId! }), 'A reprint is on its way')}>Reprint</Button>}
              {j.status === 'failed' && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('print.ack', { id: j.id, didPrint: false }), 'Dismissed')}>Dismiss</Button>}
            </li>
          )
        })}</ul>
      )}
    </Card>
  )
}

function PrinterForm({ first, onClose, onDone }: { first: PrinterInput; onClose: () => void; onDone: () => void }) {
  const [p, setP] = useState(first)
  const set = (x: Partial<PrinterInput>) => setP({ ...p, ...x })
  const found = useAction('printers.detect', {})
  const { busy, submit } = useSubmit()
  const windows = found.data?.platform === 'win32' || !!p.deviceId
  const agents = found.data?.agents ?? []
  const qz = agents.find((a) => a.id === p.deviceId)?.kind === 'qz'
  // The lists come from the computer that prints; without one, from the computer this program runs on.
  const seen = found.data && (found.data.online || p.deviceId ? agents.filter((a) => !p.deviceId || a.id === p.deviceId).map((a) => a.found) : [{ system: found.data.system, usb: found.data.usb, network: [] as string[] }])
  const list = (k: 'system' | 'usb' | 'network') => [...new Set(seen?.flatMap((f) => f[k]) ?? [])]
  return (
    <Dialog open onClose={onClose} title={p.id ? `Edit ${first.name}` : 'Add printer'}>
      <form className="space-y-4 overflow-y-auto p-6" onSubmit={async (e) => (e.preventDefault(), (await submit(async () => {
        const saved = await call('printers.save', p)
        if (p.active) await call('printers.test', { id: saved.id })
        return saved
      }, p.active ? 'Printer saved. A test ticket is on its way.' : 'Printer saved')) && onDone())}>
        <Field label="Name" hint="For example: Tandoor, Bar, Counter"><Input required maxLength={40} value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Connection"><Segmented label="Connection" value={p.type} onChange={(type) => set({ type })} options={[{ value: 'network', label: 'Network (LAN)' }, { value: 'system', label: windows ? 'USB or installed' : 'Installed' }, ...(windows ? [] : [{ value: 'usb' as const, label: 'USB' }]), ...(p.deviceId || found.data?.online ? [] : [{ value: 'file' as const, label: 'File' }])]} /></Field>
        {(found.data?.online || !!agents.length) && p.type !== 'file' && <Field label="Computer that prints it" hint={agents.length ? 'A USB printer only works on the computer it is plugged into' : 'Set up a computer first'}><Select value={p.deviceId ?? ''} onChange={(e) => set({ deviceId: Number(e.target.value) || null })}><option value="">{found.data?.online ? 'Any computer with the print agent' : 'The computer this program runs on'}</option>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}{a.kind === 'qz' && ' (QZ Tray)'}</option>)}</Select></Field>}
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
        {p.type === 'network' && !qz && <Toggle label="Check paper and cover before printing" hint="Turn off if the printer reports errors although it is fine" checked={p.checkStatus} onChange={(checkStatus) => set({ checkStatus })} />}
        {p.use === 'kitchen' && <Toggle label="One ticket per item" hint="Instead of one ticket for the whole order" checked={p.itemWise} onChange={(itemWise) => set({ itemWise })} />}
        <Toggle label="Default printer" checked={p.isDefault} onChange={(isDefault) => set({ isDefault })} />
        <Toggle label="In use" checked={p.active} onChange={(active) => set({ active })} />
        <Button type="submit" className="w-full" disabled={busy}>Save and test</Button>
      </form>
    </Dialog>
  )
}

function AddComputer({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('Counter computer')
  const [code, setCode] = useState<{ code: string; minutes: number } | null>(null)
  const { busy, submit } = useSubmit()
  const origin = typeof location === 'undefined' ? '' : location.origin
  return (
    <Dialog open onClose={onClose} title="Add a print computer">
      <div className="space-y-4 overflow-y-auto p-6 text-sm">
        {!code ? (
          <form className="space-y-4" onSubmit={async (e) => (e.preventDefault(), await submit(async () => setCode(await call('devices.add', { name }))))}>
            <Field label="Name" hint="So you know which one it is"><Input required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Button type="submit" className="w-full" disabled={busy}>Get a pairing code</Button>
          </form>
        ) : (
          <>
            <p className="text-center">Pairing code, for {code.minutes} minutes, one use<b className="num mt-1 block text-3xl tracking-widest">{code.code}</b></p>
            <ol className="list-decimal space-y-2 pl-5">
              <li>On the Windows computer next to the printers, install Node.js 22 or newer from nodejs.org.</li>
              <li>Open PowerShell and run these two lines:
                <pre className="mt-1 rounded-xl bg-muted p-3 text-xs break-all whitespace-pre-wrap select-all">{`iwr -UseBasicParsing ${origin}/agent/install.ps1 -OutFile $env:TEMP\\pizzaro.ps1\npowershell -ExecutionPolicy Bypass -File $env:TEMP\\pizzaro.ps1 -Server ${origin} -Code ${code.code}`}</pre>
              </li>
              <li>This computer then shows as <b>Online</b> here. Add your printers next.</li>
            </ol>
            <Button className="w-full" onClick={onClose}>Done</Button>
          </>
        )}
      </div>
    </Dialog>
  )
}
