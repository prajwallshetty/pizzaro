import { encodeDoc } from '../print/encode'
import { docText, kotDoc, receiptDoc, refundDoc, shiftDoc, testDoc, type Doc, type ShiftReport } from '../print/layout'
import { formatWhen } from '../time'
import type { KotLine, PrintKind } from '../types'
import { getSettings, type Prisma, type Tx } from './db'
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
  const reprint = job.isReprint
  switch (job.kind) {
    case 'kot': {
      const kot = await db.kot.findUniqueOrThrow({ where: { id: job.kotId! }, include: { order: true } })
      const o = kot.order
      return kotDoc(
        {
          shop: s.shop.name, orderNo: o.orderNo, number: kot.number, kind: kot.kind, type: o.type, tableName: o.tableName, customer: o.customerName,
          when: formatWhen(kot.at), note: kot.note, lines: (job.payload as { lines: KotLine[] }).lines, reprint, showPrices: s.kot.showPrices,
        },
        printer.columns,
      )
    }
    case 'receipt':
      return receiptDoc(await getOrder(db, job.orderId!), s, printer.columns, { reprint })
    case 'refund': {
      const o = await getOrder(db, job.orderId!)
      const r = o.refunds.find((x) => x.id === (job.payload as { refundId: number }).refundId)!
      return refundDoc(o, r, s, printer.columns, { reprint })
    }
    case 'shift':
      return shiftDoc(await shiftReport(db, (job.payload as { shiftId: number }).shiftId), s, printer.columns)
    case 'test':
      return testDoc(printer.name, printer.columns, formatWhen(job.createdAt))
  }
}

export const toBytes = (doc: Doc, columns: number) => encodeDoc(doc, columns)
export { docText }
