import { z } from 'zod'
import { route } from '@/lib/api'
import { hasPin, login, logout, requireAdmin, setPin, startSession } from '@/lib/auth'

const pin = z.string().regex(/^\d{4,8}$/, 'PIN must be 4 to 8 digits')

export const POST = route(async ({ req, db }) => login(db, pin.parse((await req.json()).pin)))

/** Set or change the PIN. The first PIN can be set by anyone at the till. */
export const PUT = route(async ({ req, db }) => {
  if (hasPin(db)) await requireAdmin(db)
  setPin(db, pin.parse((await req.json()).pin))
  await startSession(db)
})

export const DELETE = route(({ db }) => logout(db))
