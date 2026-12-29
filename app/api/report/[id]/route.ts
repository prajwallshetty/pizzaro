import { AppError } from '@/lib/errors'
import { date } from '@/lib/server/actions/office'
import { getSettings } from '@/lib/server/db'
import { reportToExcel } from '@/lib/server/excel'
import { reportPdf } from '@/lib/server/pdf'
import { runReport } from '@/lib/server/reports'
import { allow, download, route } from '@/lib/server/route'

export const GET = route(async ({ req, db, params }) => {
  const user = await allow(db, 'any')
  const q = new URL(req.url).searchParams
  const [from, to] = [date.parse(q.get('from')), date.parse(q.get('to'))]
  if (from > to) throw new AppError(400, 'INVALID', 'The start date is after the end date.')
  const r = await runReport(db, params.id, { from, to }, user.perms)
  const name = `${params.id}-${from}-${to}`
  if (q.get('format') === 'pdf') return download(await reportPdf(r, (await getSettings(db)).shop), `${name}.pdf`)
  return download(await reportToExcel(r), `${name}.xlsx`)
})
