import ReceiptPrinterEncoder from '@point-of-sale/receipt-printer-encoder'
import type { Doc } from './layout'

/** ESC/POS code pages only hold Latin text, so swap common symbols for ones that print. */
const printable = (t: string) =>
  t
    .replace(/₹\s?/g, 'Rs.')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    // Control characters could otherwise reach the printer as commands.
    .replace(/[\x00-\x1f\x7f]/g, ' ')

export function encodeDoc(doc: Doc, columns: number): Buffer {
  const e = new ReceiptPrinterEncoder({ language: 'esc-pos', columns, feedBeforeCut: 4, newline: '\n' })
  e.initialize().codepage('cp437')
  for (const r of doc) {
    e.align(r.center ? 'center' : 'left').bold(!!r.bold).size(r.wide ? 2 : 1, r.big ? 2 : 1)
    e.line(printable(r.text) || ' ')
  }
  e.size(1, 1).bold(false).align('left').cut('partial')
  return Buffer.from(e.encode())
}
