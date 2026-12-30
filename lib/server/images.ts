import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { dataDir, type Tx } from './db'

/** Where pictures were kept before they moved into the database. */
const folder = () => path.join(/*turbopackIgnore: true*/ dataDir(), 'images')

export async function saveImage(db: Tx, data: Buffer): Promise<string> {
  const id = randomBytes(16).toString('hex')
  await db.image.create({ data: { id, data: new Uint8Array(data) } })
  return id
}

export async function readImage(db: Tx, id: string): Promise<Buffer | null> {
  if (!/^[0-9a-f]{32}$/.test(id)) return null
  const row = await db.image.findUnique({ where: { id } })
  return row ? Buffer.from(row.data) : fs.readFile(path.join(/*turbopackIgnore: true*/ folder(), id)).catch(() => null)
}

/** Bring older pictures into the database, so backups and a move to the cloud include them. Safe to repeat. */
export async function importImages(db: Tx): Promise<number> {
  const files = (await fs.readdir(/*turbopackIgnore: true*/ folder()).catch(() => [])).filter((f) => /^[0-9a-f]{32}$/.test(f))
  const have = new Set((await db.image.findMany({ select: { id: true } })).map((i) => i.id))
  const fresh = files.filter((f) => !have.has(f))
  for (const id of fresh) await db.image.create({ data: { id, data: new Uint8Array(await fs.readFile(path.join(/*turbopackIgnore: true*/ folder(), id))) } })
  return fresh.length
}
