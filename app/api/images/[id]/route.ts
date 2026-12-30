import { AppError } from '@/lib/errors'
import { readImage } from '@/lib/server/images'
import { route } from '@/lib/server/route'

export const GET = route(async ({ db, params }) => {
  const file = await readImage(db, params.id)
  if (!file) throw new AppError(404, 'NOT_FOUND', 'Not found.')
  return new Response(new Uint8Array(file), {
    headers: { 'Content-Type': file[0] === 0xff ? 'image/jpeg' : file[0] === 0x89 ? 'image/png' : 'image/webp', 'Cache-Control': 'private, max-age=31536000, immutable' },
  })
})
