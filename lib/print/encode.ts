import ReceiptPrinterEncoder from '@point-of-sale/receipt-printer-encoder'
import type { Doc, Dots } from './layout'
import { LOGO } from './logo'
import { qrDots } from './qr'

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
    if (r.logo) continue
    if (r.qr) {
      e.align('left').raw([...picture(qrDots(r.qr))])
      continue
    }
    e.align(r.center ? 'center' : 'left').bold(!!r.bold).size(r.wide ? 2 : 1, r.big ? 2 : 1)
    e.line(printable(r.text) || ' ')
  }
  e.size(1, 1).bold(false).align('left').cut('partial')
  const body = Buffer.from(e.encode())
  const top = doc.find((r) => r.logo)?.logo
  return top ? Buffer.concat([Buffer.from([0x1b, 0x40]), picture(top === true ? LOGO : top), body]) : body
}

/** The logo or a QR code, centred, as a raster image (GS v 0). */
function picture(dots: Dots): Buffer {
  const bytesPerRow = dots.width / 8
  const raster = [0x1d, 0x76, 0x30, 0, bytesPerRow & 255, bytesPerRow >> 8, dots.height & 255, dots.height >> 8]
  return Buffer.concat([
    Buffer.from([0x1b, 0x61, 1, ...raster]), Buffer.from(dots.bits, 'base64'), Buffer.from([0x0a, 0x1b, 0x61, 0]),
  ])
}
