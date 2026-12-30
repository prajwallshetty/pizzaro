import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { restoreFrom, backupTo } from '@/lib/server/backup'
import { rightKey } from '@/lib/server/device'
import { importImages, readImage, saveImage } from '@/lib/server/images'
import { newDb } from './helpers'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-online-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
const picture = Buffer.from([0xff, 0xd8, 0, 1, 2, 255, 128, 92, 34])

describe('online mode', () => {
  it('keeps pictures in the database, and they survive backup and restore', async () => {
    const [a, b] = [await newDb(), await newDb()]
    const id = await saveImage(a.db, picture)
    expect(await readImage(a.db, id)).toEqual(picture)
    const file = path.join(dir, 'x.json.gz')
    await backupTo(a.url, file)
    await restoreFrom(b.url, file)
    expect(await readImage(b.db, id)).toEqual(picture)
    await a.db.$disconnect()
    await b.db.$disconnect()
  })
  it('brings pictures from the old folder into the database once', async () => {
    const { db } = await newDb()
    const id = 'ab'.repeat(16)
    process.env.POS_DATA_DIR = dir
    fs.mkdirSync(path.join(dir, 'images'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'images', id), picture)
    expect([await importImages(db), await importImages(db)]).toEqual([1, 0])
    fs.rmSync(path.join(dir, 'images'), { recursive: true })
    expect(await readImage(db, id)).toEqual(picture)
    expect(await readImage(db, '../../etc/passwd')).toBeNull()
    delete process.env.POS_DATA_DIR
    await db.$disconnect()
  })
  it('lets a device in only with the access key', () => {
    expect(rightKey('anything')).toBe(false) // none set
    process.env.POS_ACCESS_KEY = 'a-long-random-access-key'
    expect([rightKey('a-long-random-access-key'), rightKey('wrong'), rightKey('')]).toEqual([true, false, false])
    delete process.env.POS_ACCESS_KEY
  })
})
