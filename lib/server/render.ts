import { encodeDoc } from '../print/encode'
import { cancelDoc, dayDoc, docText, kotDoc, paymentDoc, receiptDoc, refundDoc, shiftDoc, testDoc, type Doc, type ShiftReport } from '../print/layout'
import { dayLabel, formatWhen } from '../time'
import type { KotLine, PrintKind } from '../types'
import { getLogo, getSettings, type Prisma, type Tx } from './db'
import { dayReport } from './day'
import { feedbackUrl } from './feedback'
import { getOrder } from './orders'
import { shiftSummary, type ShiftSummary } from './register'

type Job = { kind: PrintKind; orderId: number | null; kotId: number | null; isReprint: boolean; payload: Prisma.JsonValue; createdAt: Date }

export async function shiftReport(db: Tx, id: number): Promise<ShiftReport> {
  const s = await db.shift.findUniqueOrThrow({ where: { id } })
  return {
    openedBy: s.openedBy, openedWhen: formatWhen(s.openedAt), closedBy: s.closedBy, closedWhen: s.closedAt && formatWhen(s.closedAt),
    openingCash: s.openingCash, countedCash: s.countedCash, note: s.note,
    summary: (s.summary as ShiftSummary | null) ?? (await shiftSummary(db, s)),
  }
}

/** Build the ticket for a job from the stored records and the current layout settings. */
export async function renderJob(db: Tx, job: Job, printer: { name: string; columns: number }): Promise<Doc> {
  const s = await getSettings(db)
  const logo = s.shop.logo ? await getLogo(db) : null
  const reprint = job.isReprint
  switch (job.kind) {
    case 'kot': {
      const kot = await db.kot.findUniqueOrThrow({ where: { id: job.kotId! }, include: { order: true } })
      const o = kot.order
      return kotDoc(
        {
          shop: s.shop.name, title: s.kot.title, orderNo: o.orderNo, number: kot.number, kind: kot.kind, type: o.type, tableName: o.tableName, customer: s.kot.showCustomer ? o.customerName : '',
          when: formatWhen(kot.at), note: kot.note, lines: (job.payload as { lines: KotLine[] }).lines, reprint, quote: s.quotes.onKot ? o.quote : '',
        },
        printer.columns,
      )
    }
    case 'receipt':
      return receiptDoc(await getOrder(db, job.orderId!), s, printer.columns, { reprint, logo, feedback: await feedbackUrl(db, job.orderId!, s) })
    case 'cancel':
      return cancelDoc(await getOrder(db, job.orderId!), s, printer.columns, { reprint, logo })
    case 'refund': {
      const o = await getOrder(db, job.orderId!)
      const r = o.refunds.find((x) => x.id === (job.payload as { refundId: number }).refundId)!
      return refundDoc(o, r, s, printer.columns, { reprint, logo })
    }
    case 'payment':
      return paymentDoc(await getOrder(db, job.orderId!), (job.payload as { ref: string }).ref, s, printer.columns, { reprint, logo })
    case 'shift':
      return shiftDoc(await shiftReport(db, (job.payload as { shiftId: number }).shiftId), s, printer.columns)
    case 'day': {
      const { date } = job.payload as { date: string }
      return dayDoc(await dayReport(db, date), `${dayLabel(date)} ${date.slice(0, 4)}`, s, printer.columns)
    }
    case 'test':
      return testDoc(printer.name, printer.columns, formatWhen(job.createdAt), logo)
  }
}

export const toBytes = (doc: Doc, columns: number) => encodeDoc(doc, columns)
export { docText }
