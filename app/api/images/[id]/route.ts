import fs from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '@/lib/errors'
import { dataDir } from '@/lib/server/db'
import { route } from '@/lib/server/route'

export const GET = route(async ({ params }) => {
  if (!/^[0-9a-f]{32}$/.test(params.id)) throw new AppError(404, 'NOT_FOUND', 'Not found.')
  const file = await fs.readFile(path.join(/*turbopackIgnore: true*/ dataDir(), 'images', params.id)).catch(() => null)
  if (!file) throw new AppError(404, 'NOT_FOUND', 'Not found.')
  return new Response(new Uint8Array(file), {
    headers: { 'Content-Type': file[0] === 0xff ? 'image/jpeg' : file[0] === 0x89 ? 'image/png' : 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' },
  })
})
