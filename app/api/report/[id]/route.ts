import { AppError } from '@/lib/errors'
import { date } from '@/lib/server/actions/office'
import { reportToExcel } from '@/lib/server/excel'
import { runReport } from '@/lib/server/reports'
import { allow, download, route } from '@/lib/server/route'

export const GET = route(async ({ req, db, params }) => {
  await allow(db, 'reports')
  const q = new URL(req.url).searchParams
  const [from, to] = [date.parse(q.get('from')), date.parse(q.get('to'))]
  if (from > to) throw new AppError(400, 'INVALID', 'The start date is after the end date.')
  return download(await reportToExcel(await runReport(db, params.id, { from, to })), `${params.id}-${from}-${to}.xlsx`)
})
