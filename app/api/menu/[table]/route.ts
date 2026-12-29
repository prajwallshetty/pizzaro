import { route } from '@/lib/api'
import { requireAdmin } from '@/lib/auth'
import { AppError } from '@/lib/errors'
import { getMenu, menuSchemas, saveMenuRow, type MenuTable } from '@/lib/menu'

export const PUT = route(async ({ req, db, params }) => {
  await requireAdmin(db)
  if (!Object.hasOwn(menuSchemas, params.table)) throw new AppError(404, 'NOT_FOUND', 'Not found.')
  saveMenuRow(db, params.table as MenuTable, await req.json())
  return getMenu(db, true)
})
