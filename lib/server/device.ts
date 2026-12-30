import { createHmac, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'

/*
 * Online, anyone can reach the sign-in page, and a PIN is short. So a phone or computer
 * first has to be let in once with the access key; only then does it show who works here,
 * set up the shop or take a PIN. Changing the key lets every device out again.
 */

/** The whole program runs on a server on the internet, with the database in the cloud. */
// On Vercel it is always online, so a forgotten setting cannot leave the door open.
export const isOnline = () => process.env.POS_ONLINE === '1' || !!process.env.VERCEL

const COOKIE = 'pos_device'
const stamp = (key: string) => createHmac('sha256', key).update('device').digest('hex')
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export const rightKey = (key: string) => !!process.env.POS_ACCESS_KEY && same(stamp(key), stamp(process.env.POS_ACCESS_KEY))

export async function trusted(): Promise<boolean> {
  if (!isOnline()) return true
  const key = process.env.POS_ACCESS_KEY
  return !!key && same((await cookies()).get(COOKIE)?.value ?? '', stamp(key))
}

export async function trustDevice() {
  ;(await cookies()).set(COOKIE, stamp(process.env.POS_ACCESS_KEY!), { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 365 * 86_400, secure: true })
}
