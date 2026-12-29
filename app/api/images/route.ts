import { randomBytes } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { route } from '@/lib/api'
import { requireAdmin } from '@/lib/auth'
import { dataDir } from '@/lib/db'
import { AppError } from '@/lib/errors'

/** Trust the bytes, not the declared type. SVG is refused because it can carry scripts. */
function imageType(b: Buffer): string | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg'
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  return null
}

export const POST = route(async ({ req, db }) => {
  await requireAdmin(db)
  const max = 2 * 1024 * 1024
  if (Number(req.headers.get('content-length')) > max) throw new AppError(413, 'TOO_BIG', 'Image is too large.')
  const bytes = Buffer.from(await req.arrayBuffer())
  const type = imageType(bytes)
  if (!type || bytes.length > max) throw new AppError(400, 'BAD_IMAGE', 'Use a JPG, PNG or WebP image.')
  const dir = path.join(dataDir(), 'uploads')
  await fs.mkdir(dir, { recursive: true })
  const name = `${randomBytes(12).toString('hex')}.${type}`
  await fs.writeFile(path.join(dir, name), bytes)
  return { url: `/api/images/${name}` }
})
