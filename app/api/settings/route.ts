import { route } from '@/lib/api'
import { requireAdmin } from '@/lib/auth'
import { saveSettings, settingsSchema } from '@/lib/settings'

export const PUT = route(async ({ req, db }) => {
  await requireAdmin(db)
  const s = settingsSchema.parse(await req.json())
  saveSettings(db, s)
  return s
})
