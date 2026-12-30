import { AppError } from '@/lib/errors'
import { can } from '@/lib/perms'
import { saveImage } from '@/lib/server/images'
import { allow, noWrites, route } from '@/lib/server/route'

/** The browser shrinks the picture and sends WebP or JPEG. */
export const POST = route(async ({ req, db }) => {
  noWrites()
  const user = await allow(db, 'any')
  if (!(['menu.edit', 'settings', 'expenses'] as const).some((p) => can(user, p))) throw new AppError(403, 'FORBIDDEN', 'You are not allowed to add photos.')
  const file = Buffer.from(await req.arrayBuffer())
  const webp = file.subarray(0, 4).toString() === 'RIFF' && file.subarray(8, 12).toString() === 'WEBP'
  const jpeg = file[0] === 0xff && file[1] === 0xd8
  const png = file.length > 8 && file.readUInt32BE(0) === 0x89504e47
  if (!webp && !jpeg && !png) throw new AppError(400, 'BAD_FILE', 'Choose a photo.')
  if (file.length > 1_500_000) throw new AppError(413, 'TOO_BIG', 'The photo is too large.')
  return { url: `/api/images/${await saveImage(db, file)}` }
})
