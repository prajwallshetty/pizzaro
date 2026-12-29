'use client'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/client'
import type { PrinterConfig, Settings } from '@/lib/settings'
import type { PrinterRole } from '@/lib/types'
import { Button } from '../ui/button'
import { Field, Input, Select, Toggle } from '../ui/form'
import { Section, type Edit } from './settings-screen'

type Found = { system: string[]; usb: string[]; platform: string }
type Props = { settings: Settings; edit: Edit; dirty: boolean; save: () => Promise<boolean> }

export function PrinterSettings({ settings, edit, dirty, save }: Props) {
  const [found, setFound] = useState<Found | null>(null)
  useEffect(() => {
    api<Found>('GET', '/api/print/printers').then(setFound, () => setFound({ system: [], usb: [], platform: '' }))
  }, [])
  return (
    <div className="space-y-12">
      {(['kitchen', 'customer'] as const).map((role) => (
        <Printer
          key={role} role={role} p={settings.printers[role]} found={found} dirty={dirty} save={save}
          set={(patch) => edit('printers', { [role]: { ...settings.printers[role], ...patch } })}
        />
      ))}
    </div>
  )
}

function Printer({ role, p, found, set, dirty, save }: { role: PrinterRole; p: PrinterConfig; found: Found | null; set: (x: Partial<PrinterConfig>) => void; dirty: boolean; save: () => Promise<boolean> }) {
  const [testing, setTesting] = useState(false)
  const kitchen = role === 'kitchen'
  const linux = found?.platform === 'linux'

  async function test() {
    setTesting(true)
    try {
      if (dirty && !(await save())) return
      const { jobId } = await api<{ jobId: number }>('POST', '/api/print/test', { role })
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 500))
        const s = await api<{ status: string; error: string | null }>('GET', `/api/print/test?job=${jobId}`)
        if (s.status === 'printed') return void toast.success(p.type === 'file' ? 'Test ticket saved to data/print-output' : 'Test ticket sent to the printer')
        if (s.error) return void toast.error(s.error, { duration: 10000 })
      }
      toast.error('No result. Is the print service running?')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setTesting(false)
    }
  }

  return (
    <Section
      title={kitchen ? 'Kitchen printer' : 'Customer printer'}
      about={kitchen ? 'Prints the KOT by itself as soon as payment is confirmed.' : 'Prints customer bills and the closing report. It can be the same printer as the kitchen.'}
    >
      <Field label="Connection">
        <Select value={p.type} onChange={(e) => set({ type: e.target.value as PrinterConfig['type'] })}>
          <option value="none">Not set up</option>
          <option value="network">LAN or Wi-Fi printer</option>
          <option value="system">USB or other printer installed on this computer</option>
          {(linux || p.type === 'usb') && <option value="usb">USB printer, direct (Linux)</option>}
          <option value="file">No printer, save tickets as files (for trying out)</option>
        </Select>
      </Field>
      {p.type === 'network' && (
        <>
          <div className="grid grid-cols-[1fr_120px] gap-4">
            <Field label="IP address" hint="Print the printer's self-test page to find it. Give the printer a fixed address in the router."><Input value={p.host} placeholder="192.168.1.50" onChange={(e) => set({ host: e.target.value.trim() })} /></Field>
            <Field label="Port"><Input inputMode="numeric" value={p.port || ''} onChange={(e) => set({ port: Number(e.target.value.replace(/\D/g, '')) })} /></Field>
          </div>
          <Toggle label="Check paper and cover before printing" hint="Turn off only if the printer prints odd characters at the top of tickets." checked={p.checkStatus} onChange={(v) => set({ checkStatus: v })} />
        </>
      )}
      {p.type === 'system' && (
        <Field label="Printer" hint={found && !found.system.length ? 'No installed printers found. Install the printer in the system settings first, then reload this page.' : undefined}>
          <Select value={p.systemName} onChange={(e) => set({ systemName: e.target.value })}>
            <option value="">{found ? 'Choose a printer' : 'Looking for printers'}</option>
            {[...new Set([...(found?.system ?? []), p.systemName])].filter(Boolean).map((n) => <option key={n}>{n}</option>)}
          </Select>
        </Field>
      )}
      {p.type === 'usb' && (
        <Field label="Device" hint={found?.usb.length ? `Found: ${found.usb.join(', ')}` : 'No USB printer found. It is usually /dev/usb/lp0.'}>
          <Input value={p.device} placeholder="/dev/usb/lp0" onChange={(e) => set({ device: e.target.value.trim() })} />
        </Field>
      )}
      {p.type !== 'none' && (
        <>
          <Field label="Paper">
            <Select value={p.columns} onChange={(e) => set({ columns: Number(e.target.value) as PrinterConfig['columns'] })}>
              <option value={48}>80 mm (48 characters)</option>
              <option value={42}>80 mm (42 characters, some older printers)</option>
              <option value={32}>58 mm (32 characters)</option>
            </Select>
          </Field>
          <Button variant="outline" disabled={testing} onClick={test}>{testing ? 'Printing test' : dirty ? 'Save and print a test' : 'Print a test'}</Button>
        </>
      )}
    </Section>
  )
}
