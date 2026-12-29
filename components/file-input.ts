import { send } from '@/lib/client'

/** Open a photo from the device, make it at most `max` pixels wide and high, and draw it. */
export async function drawPhoto(file: Blob, max: number, width?: number): Promise<HTMLCanvasElement> {
  const img = await createImageBitmap(file).catch(() => {
    throw new Error('This file is not a photo the browser can open.')
  })
  const scale = width ? width / img.width : Math.min(1, max / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * scale)
  c.height = Math.round(img.height * scale)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  return c
}

/** Save a photo at the shop and get its address. */
export async function uploadPhoto(file: Blob, max = 600, type?: 'image/png'): Promise<string> {
  const c = await drawPhoto(file, max)
  const blob = (type: string) => new Promise<Blob | null>((r) => c.toBlob(r, type, 0.85))
  // The logo goes on PDF bills too, and those take no WebP.
  if (type) return (await send<{ url: string }>('/api/images', (await blob(type))!)).url
  const webp = await blob('image/webp')
  return (await send<{ url: string }>('/api/images', webp?.type === 'image/webp' ? webp : (await blob('image/jpeg'))!)).url
}

/** Black and white dots, 384 wide, for the bill printer. */
export async function logoDots(file: Blob): Promise<{ width: 384; height: number; bits: string }> {
  const art = await drawPhoto(file, 0, 384)
  const height = Math.max(8, Math.min(400, art.height))
  const c = document.createElement('canvas')
  c.width = 384
  c.height = height
  const g = c.getContext('2d')!
  g.fillStyle = '#fff'
  g.fillRect(0, 0, 384, height)
  const w = Math.round((art.width * height) / art.height)
  g.drawImage(art, Math.round((384 - w) / 2), 0, w, height)
  const { data } = g.getImageData(0, 0, 384, height)
  const bytes = new Uint8Array(48 * height)
  for (let i = 0; i < 384 * height; i++) {
    if (data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11 < 150) bytes[i >> 3] |= 128 >> (i & 7)
  }
  return { width: 384, height, bits: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')) }
}
