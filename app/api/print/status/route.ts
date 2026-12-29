import { route } from '@/lib/api'
import { printStatus } from '@/lib/print/jobs'

export const dynamic = 'force-dynamic'
export const GET = route(({ req, db }) =>
  printStatus(db, Number(new URL(req.url).searchParams.get('order')) || null),
)
