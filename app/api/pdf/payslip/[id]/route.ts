import { AppError } from '@/lib/errors'
import { getSettings } from '@/lib/server/db'
import { payslipPdf } from '@/lib/server/pdf'
import { allow, download, route } from '@/lib/server/route'
import type { SlipDetail } from '@/lib/server/staffing'

export const GET = route(async ({ db, params }) => {
  await allow(db, 'payroll')
  const p = /^\d{1,9}$/.test(params.id) ? await db.payslip.findUnique({ where: { id: Number(params.id) }, include: { payments: { where: { voidedAt: null } } } }) : null
  if (!p) throw new AppError(404, 'NOT_FOUND', 'Payslip not found.')
  const pdf = await payslipPdf({ ...p, cancelled: !!p.cancelledAt, paid: p.payments.reduce((a, x) => a + x.amount, 0), detail: p.detail as unknown as SlipDetail }, (await getSettings(db)).shop.logo)
  return download(pdf, `${p.number.replaceAll('/', '-')}.pdf`, true)
})
