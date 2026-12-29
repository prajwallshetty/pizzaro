import { intParam, route } from '@/lib/api'
import { getOrder } from '@/lib/orders'
import { jobsForOrder } from '@/lib/print/jobs'
import { docText, kotDoc, receiptDoc } from '@/lib/print/layout'
import { getSettings } from '@/lib/settings'

export const GET = route(({ db, params }) => {
  const order = getOrder(db, intParam(params.id))
  const s = getSettings(db)
  const cancelled = order.status === 'cancelled'
  return {
    order,
    jobs: jobsForOrder(db, order.id),
    receiptText: docText(receiptDoc(order, s), s.printers.customer.columns),
    kotText: docText(kotDoc(order, s, { cancelled }), s.printers.kitchen.columns),
  }
})
