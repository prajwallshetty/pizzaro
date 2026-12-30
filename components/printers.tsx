'use client'
import { Monitor, Plus, Printer as PrinterIcon, Radar, Trash2 } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'
import { call } from '@/lib/client'
import { PRINT_LABEL } from '@/lib/types'
import { useAction, useSubmit } from './hooks'
import { Button } from './ui/button'
import { Badge, Card, CardTitle, Empty, Loading, PageHead, td, th, type Tone } from './ui/card'
import { Dialog } from './ui/dialog'
import { Field, Input } from './ui/form'

const CONNECTION: Record<string, string> = { network: 'LAN', system: 'USB or installed', usb: 'USB', file: 'File' }
const STATE: Record<string, [string, Tone]> = { queued: ['Pending', 'neutral'], printing: ['Processing', 'blue'], failed: ['Failed', 'bad'], uncertain: ['Check printer', 'warn'] }
const good = ['Reachable', 'Connected', 'Installed']

/** Which computers and printers are there, and what is stuck. */
export function Printers() {
  const { data, reload } = useAction('devices.overview', {}, 5000)
  const [add, setAdd] = useState(false)
  const { busy, submit } = useSubmit()
  if (!data) return <Loading />
  const act = (work: () => Promise<unknown>, done: string) => submit(work, done).then(reload)
  return (
    <>
      <PageHead title="Printers">
        <Link href="/settings#printers" className="inline-flex h-11 items-center gap-2 rounded-full border bg-background px-4 font-bold hover:bg-muted"><Plus className="size-4" /> Add or change a printer</Link>
      </PageHead>

      {data.online && (
        <Card className="mb-3">
          <CardTitle title="Print computers" hint="A computer in the shop, next to the printers, running the PIZZARO print agent">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('printers.scan', {}), 'Looking for printers on the shop network')}><Radar /> Find printers</Button>
            <Button size="sm" onClick={() => setAdd(true)}><Plus /> Add a computer</Button>
          </CardTitle>
          {!data.devices.length ? <Empty title="No computer yet">Nothing prints until a computer in the shop runs the print agent.</Empty> : (
            <ul className="divide-y">{data.devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 py-3">
                <Monitor className="size-5 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <b className="block">{d.name}</b>
                  <span className="num text-sm text-muted-foreground">{d.paired ? `Last heartbeat: ${d.lastSeen ?? 'never'}${d.version && `, agent ${d.version}`}` : 'Waiting to be paired'}</span>
                  {d.errors.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Agent errors ({d.errors.length})</summary><ul className="mt-1 space-y-1 break-words">{d.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></details>}
                </span>
                {d.paired && d.version && d.version !== data.latest && <Badge tone="warn">Update to {data.latest}</Badge>}
                <Badge tone={d.online ? 'good' : d.paired ? 'bad' : 'neutral'}>{d.online ? 'Online' : d.paired ? 'Offline' : 'Not paired'}</Badge>
                <Button size="icon" variant="ghost" aria-label={`Remove ${d.name}`} disabled={busy} onClick={() => confirm(`Remove ${d.name}? It can no longer print until it is paired again.`) && act(() => call('devices.revoke', { id: d.id }), 'Computer removed')}><Trash2 /></Button>
              </li>
            ))}</ul>
          )}
        </Card>
      )}

      <Card className="mb-3">
        <CardTitle title="Printers" />
        {!data.printers.length ? <Empty title="No printer yet">Add the kitchen and bill printers under Settings, Printers.</Empty> : (
          <div className="overflow-x-auto"><table className="w-full min-w-[52rem] text-sm">
            <thead><tr>{['Printer', 'Prints', 'Connection', 'Computer', 'Status', 'Pending', 'Failed', 'Last successful print', ''].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.printers.map((p) => (
              <tr key={p.id} className="border-t">
                <td className={td}><b className="block">{p.name}</b><span className="text-muted-foreground">{p.columns === 32 ? '58' : '80'} mm</span></td>
                <td className={td}>{p.use === 'kitchen' ? 'Kitchen (KOT)' : 'Bills'}</td>
                <td className={td}>{CONNECTION[p.type]}<span className="block break-all text-muted-foreground">{p.address}</span></td>
                <td className={td}>{data.online ? (p.device ?? 'Any') : 'This one'}</td>
                <td className={td}>{!p.active ? <Badge>Off</Badge> : p.status ? <Badge tone={good.includes(p.status) ? 'good' : p.status.startsWith('Not') ? 'bad' : 'neutral'}>{p.status}</Badge> : <span className="text-muted-foreground">{data.online ? 'No report' : '-'}</span>}</td>
                <td className={`${td} num`}>{p.waiting}</td>
                <td className={`${td} num`}>{p.failed > 0 ? <Badge tone="bad">{p.failed}</Badge> : 0}</td>
                <td className={`${td} num`}>{p.lastPrint ?? 'Never'}</td>
                <td className={td}><Button size="sm" variant="outline" disabled={busy || !p.active} onClick={() => act(() => call('printers.test', { id: p.id }), 'Test sent. Check the printer.')}><PrinterIcon /> Test print</Button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>

      <Card>
        <CardTitle title="Pending and failed print jobs" hint="Orders and payments are saved whatever happens here. Reprint a bill from Orders." />
        {!data.jobs.length ? <p className="text-sm text-muted-foreground">Nothing waiting and nothing failed.</p> : (
          <ul className="divide-y text-sm">{data.jobs.map((j) => {
            const [label, tone] = STATE[j.status] ?? [j.status, 'neutral' as Tone]
            return (
              <li key={j.id} className="flex flex-wrap items-center gap-2 py-2.5">
                <span className="min-w-0 flex-1"><b>{PRINT_LABEL[j.kind]}{j.orderNo && `, order ${j.orderNo}`}</b>{j.printer && `, ${j.printer}`}<span className="num block text-muted-foreground">{j.when}{j.attempts > 0 && `, ${j.attempts} ${j.attempts === 1 ? 'try' : 'tries'}`}{j.error && `. ${j.error}`}</span></span>
                <Badge tone={tone}>{j.status === 'queued' && j.attempts > 0 ? 'Retrying' : label}</Badge>
                {j.status === 'uncertain' && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('print.ack', { id: j.id, didPrint: true }), 'Marked as printed')}>It printed</Button>}
                {(j.status === 'failed' || j.status === 'uncertain') && <Button size="sm" disabled={busy} onClick={() => act(() => call('print.retry', { id: j.id }), 'Queued again')}>Print again</Button>}
                {j.status === 'failed' && <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => call('print.ack', { id: j.id, didPrint: false }), 'Dismissed')}>Dismiss</Button>}
              </li>
            )
          })}</ul>
        )}
      </Card>
      {add && <AddComputer onClose={() => (setAdd(false), void reload())} />}
    </>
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
