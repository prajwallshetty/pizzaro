import { randomInt } from 'node:crypto'
import { pickQuote } from '../quotes'
import type { Settings } from '../settings'
import type { Tx } from './db'

/** The quote for a new bill. Called after the invoice number is taken, so two tills choose one after the other. */
export async function chooseQuote(tx: Tx, s: Settings['quotes'], chosenId?: number): Promise<string> {
  if (!s.enabled) return ''
  const fixed = chosenId ?? s.defaultId
  if (fixed) {
    const q = await tx.quote.findFirst({ where: { id: fixed, active: true } })
    if (q) return q.text
  }
  const quotes = await tx.quote.findMany({ where: { active: true, category: { in: s.categories } }, orderBy: { id: 'asc' } })
  const recent = await tx.order.findMany({ where: { invoiceNo: { not: null } }, orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }], take: 12, select: { quote: true } })
  return pickQuote(quotes, recent.map((o) => o.quote), randomInt(1_000_000) / 1_000_000)?.text ?? ''
}
