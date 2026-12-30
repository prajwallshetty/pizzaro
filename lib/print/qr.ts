import { create } from 'qrcode'
import type { Dots } from './layout'

/** A QR code as rows of dark and light squares. Level M still reads with 15% of it damaged. */
export function qrSquares(text: string): { size: number; dark: (x: number, y: number) => boolean } {
  const { modules } = create(text, { errorCorrectionLevel: 'M' })
  return { size: modules.size, dark: (x, y) => !!modules.get(y, x) }
}
/** The same for the printer. Sent as a picture, because not every cheap printer can draw QR codes itself. */
export function qrDots(text: string, scale = 6): Dots {
  const q = qrSquares(text)
  const side = q.size * scale
  const bytes = Math.ceil(side / 8)
  const out = Buffer.alloc(bytes * side)
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) if (q.dark(Math.floor(x / scale), Math.floor(y / scale))) out[y * bytes + (x >> 3)] |= 0x80 >> (x & 7)
  return { width: bytes * 8, height: side, bits: out.toString('base64') }
}
/** For PDFs and the screen: one path with a unit square per dark field. */
export function qrPath(text: string): { size: number; d: string } {
  const q = qrSquares(text)
  let d = ''
  for (let y = 0; y < q.size; y++) for (let x = 0; x < q.size; x++) if (q.dark(x, y)) d += `M${x} ${y}h1v1h-1z`
  return { size: q.size, d }
}
