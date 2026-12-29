import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sendDevice } from '@/lib/print/transport'

const data = Buffer.from([0x1b, 0x40, 0, 255, 10])
let dir: string
beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-'))))
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

describe.skipIf(process.platform === 'win32')('USB device', () => {
  it('writes the exact bytes', async () => {
    const f = path.join(dir, 'lp0')
    fs.writeFileSync(f, '')
    await sendDevice(f, data)
    expect(fs.readFileSync(f)).toEqual(data)
  })
  it('is safe to retry when unplugged', async () => {
    await expect(sendDevice(path.join(dir, 'lp9'), data)).rejects.toMatchObject({ uncertain: false })
  })
  it('gives up on a printer that blocks, as an unknown outcome', async () => {
    const f = path.join(dir, 'lp0')
    execFileSync('mkfifo', [f])
    await expect(sendDevice(f, data)).rejects.toMatchObject({ uncertain: true })
  })
})
