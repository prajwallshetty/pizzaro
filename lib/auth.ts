import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { cookies } from 'next/headers'
import { getDb, kvGet, kvSet, type DB } from './db'
import { AppError } from './errors'

// One admin PIN protects settings, cancellations and day closing. Billing
// needs no login. Until a PIN is set everything is open (first-run setup).

const COOKIE = 'pos_admin'
const HOURS = 12
const sha = (t: string) => createHash('sha256').update(t).digest('hex')

export function setPin(db: DB, pin: string) {
  const salt = randomBytes(16)
  kvSet(db, 'admin_pin', `${salt.toString('hex')}:${scryptSync(pin, salt, 32).toString('hex')}`)
  db.prepare('DELETE FROM sessions').run()
}
export const hasPin = (db: DB) => kvGet(db, 'admin_pin') !== null

function checkPin(db: DB, pin: string): boolean {
  const [salt, hash] = (kvGet(db, 'admin_pin') ?? ':').split(':')
  if (!hash) return false
  return timingSafeEqual(scryptSync(pin, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'))
}

export async function startSession(db: DB) {
  const token = randomBytes(32).toString('hex')
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now())
  db.prepare('INSERT INTO sessions VALUES (?, ?)').run(sha(token), Date.now() + HOURS * 3_600_000)
  ;(await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: HOURS * 3600 })
}

const attempts = { count: 0, lockedUntil: 0 }

export async function login(db: DB, pin: string) {
  if (Date.now() < attempts.lockedUntil)
    throw new AppError(429, 'LOCKED', 'Too many wrong PINs. Wait a minute and try again.')
  if (!checkPin(db, pin)) {
    if (++attempts.count >= 5) {
      attempts.count = 0
      attempts.lockedUntil = Date.now() + 60_000
    }
    throw new AppError(401, 'WRONG_PIN', 'Wrong PIN.')
  }
  attempts.count = 0
  await startSession(db)
}

export async function logout(db: DB) {
  const jar = await cookies()
  const token = jar.get(COOKIE)?.value
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token))
  jar.delete(COOKIE)
}

export async function isAdmin(db: DB = getDb()): Promise<boolean> {
  if (!hasPin(db)) return true
  const token = (await cookies()).get(COOKIE)?.value
  return !!token && !!db.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?').get(sha(token), Date.now())
}

export async function requireAdmin(db: DB) {
  if (!(await isAdmin(db))) throw new AppError(401, 'ADMIN_REQUIRED', 'Enter the admin PIN to do this.')
}
