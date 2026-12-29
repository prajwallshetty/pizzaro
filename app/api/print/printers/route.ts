import { route } from '@/lib/api'
import { requireAdmin } from '@/lib/auth'
import { listPrinters } from '@/lib/print/transport'

export const dynamic = 'force-dynamic'
export const GET = route(async ({ db }) => {
  await requireAdmin(db)
  return listPrinters()
})
