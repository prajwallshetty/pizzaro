import fs from 'node:fs/promises'
import path from 'node:path'
import { route } from '@/lib/api'
import { dataDir } from '@/lib/db'

const TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }

export const GET = route(async ({ params }) => {
  const m = /^[0-9a-f]{24}\.(png|jpg|webp)$/.exec(params.name)
  const bytes = m && (await fs.readFile(path.join(dataDir(), 'uploads', params.name)).catch(() => null))
  if (!bytes) return new Response('Not found', { status: 404 })
  return new Response(new Uint8Array(bytes), {
    headers: { 'Content-Type': TYPES[m[1]], 'Cache-Control': 'public, max-age=31536000, immutable' },
  })
})
