import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sendToPrinter } from '@/lib/print/transport'
import { printerSchema } from '@/lib/settings'

const base = {
  id: null, name: 'Oven', use: 'kitchen', type: 'network', host: '', port: 9100, device: '', systemName: '', columns: 48,
  checkStatus: true, itemWise: false, isDefault: true, active: true,
} as const
const data = Buffer.from([0x1b, 0x40, 0, 255, 10])
let dir: string
const PATH = process.env.PATH
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-'))))
afterEach(() => {
  process.env.PATH = PATH
  fs.rmSync(dir, { recursive: true, force: true })
})

// Stand-ins for the CUPS commands, to check how their answers are understood.
describe.skipIf(process.platform === 'win32')('system printer (CUPS)', () => {
  const stub = (name: string, body: string) => fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  const send = () => sendToPrinter({ ...base, type: 'system', systemName: 'Kitchen' }, data, { name: 'kot', text: '' })
  beforeEach(() => void (process.env.PATH = `${dir}:${PATH}`))

  it('prints raw and waits for the job to finish', async () => {
    stub('lpstat', `[ "$1" = -p ] && echo "printer Kitchen is idle. enabled"; exit 0`)
    stub('lp', `echo "$@" > ${dir}/args; cat > ${dir}/out; echo "request id is Kitchen-7 (0 file(s))"`)
    await send()
    expect(fs.readFileSync(path.join(dir, 'out'))).toEqual(data)
    expect(fs.readFileSync(path.join(dir, 'args'), 'utf8')).toContain('-d Kitchen -t kot -o raw')
  })
  it('sends nothing to a paused printer', async () => {
    stub('lpstat', `echo "printer Kitchen disabled since today"`)
    stub('lp', `touch ${dir}/out`)
    await expect(send()).rejects.toMatchObject({ uncertain: false, message: expect.stringContaining('paused') })
    expect(fs.existsSync(path.join(dir, 'out'))).toBe(false)
  })
  it('takes back a job that never finishes', async () => {
    stub('lpstat', `[ "$1" = -p ] && echo "printer Kitchen is idle" || echo "Kitchen-7 pos 1024 today"; exit 0`)
    stub('lp', `cat > /dev/null; echo "request id is Kitchen-7 (0 file(s))"`)
    stub('cancel', `echo "$1" > ${dir}/cancelled`)
    await expect(send()).rejects.toMatchObject({ uncertain: true })
    expect(fs.readFileSync(path.join(dir, 'cancelled'), 'utf8').trim()).toBe('Kitchen-7')
  })
})

it('accepts only printer devices and plain printer names', () => {
  const ok = (p: object) => printerSchema.safeParse({ ...base, ...p }).success
  expect(ok({ type: 'usb', device: '/dev/usb/lp0' })).toBe(true)
  expect(ok({ type: 'usb', device: '/etc/passwd' })).toBe(false)
  expect(ok({ type: 'system', systemName: 'EPSON TM-T82 (Copy 1)' })).toBe(true)
  expect(ok({ type: 'system', systemName: '-o x' })).toBe(false)
  expect(ok({ type: 'network', host: '' })).toBe(false)
})
