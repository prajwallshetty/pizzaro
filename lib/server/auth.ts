import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { cookies, headers } from 'next/headers'
import { AppError } from '../errors'
import { can, permsOf, type Perm } from '../perms'
import type { Role } from '../types'
import { isOnline, rightKey, trustDevice, trusted } from './device'
import { audit, getDb, getSettings, type Actor, type DB, type Tx } from './db'

// Everyone signs in with their name and a PIN. A manager's PIN can also approve
// a single action on a cashier's screen without signing the cashier out.

const COOKIE = 'pos_session'
const HOURS = 16
const sha = (t: string) => createHash('sha256').update(t).digest('hex')
const kdf = promisify(scrypt) as (pin: string, salt: Buffer, len: number) => Promise<Buffer>

/** This copy of the program runs in the cloud and only shows data. */
export const isCloudView = () => process.env.POS_CLOUD_VIEW === '1'

export async function hashPin(pin: string) {
  const salt = randomBytes(16)
  return `${salt.toString('hex')}:${(await kdf(pin, salt, 32)).toString('hex')}`
}
export async function pinMatches(stored: string, pin: string) {
  const [salt, hash] = stored.split(':')
  return !!hash && timingSafeEqual(await kdf(pin, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'))
}

/** Slows down guessing: five wrong PINs lock that name (or approvals) for a minute, then longer. */
async function guarded<T>(db: DB, key: string, check: () => Promise<T | null>): Promise<T> {
  // Counted before the check, in one statement, so many tries at once do not slip through,
  // whichever copy of the server they reach.
  await db.loginAttempt.createMany({ data: { key }, skipDuplicates: true })
  const counted = await db.$executeRaw`
    UPDATE "LoginAttempt" SET wrong = wrong + 1, "lockedUntil" = CASE WHEN (wrong + 1) % 5 = 0
      THEN now() + LEAST(60, power(2, (wrong + 1) / 5 - 1)) * interval '1 minute' ELSE "lockedUntil" END
    WHERE key = ${key} AND "lockedUntil" <= now()`
  if (!counted) throw new AppError(429, 'LOCKED', 'Too many wrong PINs. Wait a minute and try again.')
  const ok = await check()
  if (ok === null) throw new AppError(401, 'WRONG_PIN', 'Wrong PIN.')
  await db.loginAttempt.deleteMany({ where: { key } })
  return ok
}

export type SessionUser = { id: number; name: string; role: Role; perms: Perm[] }

export async function login(db: DB, userId: number, pin: string, key: string) {
  if (!(await trusted())) throw new AppError(403, 'NEW_DEVICE', 'Add this device with the access key first.')
  const wanted = process.env.POS_CLOUD_KEY
  if (isCloudView()) {
    if (!wanted) throw new AppError(403, 'NO_KEY', 'POS_CLOUD_KEY is not set on the cloud server.')
    await guarded(db, 'cloud', async () => (sha(key) === sha(wanted) ? true : null))
  }
  const user = await db.user.findFirst({ where: { id: userId, active: true } })
  if (!user) throw new AppError(404, 'NOT_FOUND', 'This account is not active.')
  try {
    await guarded(db, `user:${user.id}`, async () => ((await pinMatches(user.pinHash, pin)) ? true : null))
  } catch (e) {
    if (!isCloudView()) await audit(db, user, 'login.failed', `Wrong PIN for ${user.name}`, { detail: await device() })
    throw e
  }
  await startSession(db, user.id)
  if (!isCloudView()) await audit(db, user, 'login.ok', `${user.name} signed in`, { detail: await device() })
  return { role: user.role, perms: permsOf(user.role, (await getSettings(db)).permissions) }
}

/** Which screen it was, for the login history. */
async function device() {
  const h = await headers()
  const agent = h.get('user-agent') ?? ''
  const [, os] = /(Android|iPhone|iPad|Windows|Mac OS|Linux)/.exec(agent) ?? []
  const [, browser] = /(Edg|Firefox|Chrome|Safari)/.exec(agent) ?? []
  return { device: [browser === 'Edg' ? 'Edge' : browser, os].filter(Boolean).join(' on ') || 'Unknown', address: h.get('x-pos-address') ?? (isOnline() ? h.get('x-forwarded-for')?.split(',')[0] : '') ?? '' }
}

export async function startSession(db: Tx, userId: number) {
  const token = randomBytes(32).toString('hex')
  await db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } })
  await db.session.create({ data: { id: sha(token), userId, expiresAt: new Date(Date.now() + HOURS * 3_600_000) } })
  ;(await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: HOURS * 3600, secure: isCloudView() || isOnline() })
}

export async function logout(db: DB) {
  const jar = await cookies()
  const token = jar.get(COOKIE)?.value
  if (token) {
    const user = await sessionUser(db)
    if (user && !isCloudView()) await audit(db, user, 'login.out', `${user.name} signed out`)
    await db.session.deleteMany({ where: { id: sha(token) } })
  }
  jar.delete(COOKIE)
}

export async function sessionUser(db: DB = getDb()): Promise<SessionUser | null> {
  const token = (await cookies()).get(COOKIE)?.value
  if (!token) return null
  const s = await db.session.findUnique({ where: { id: sha(token) }, include: { user: true } })
  if (!s || s.expiresAt < new Date() || !s.user.active) return null
  return { id: s.user.id, name: s.user.name, role: s.user.role, perms: permsOf(s.user.role, (await getSettings(db)).permissions) }
}

/** Lets a new phone or computer in. Wrong keys are slowed down like wrong PINs. */
export async function addDevice(db: DB, key: string) {
  if (!isOnline()) return
  await guarded(db, 'device', async () => (rightKey(key) ? true : null)).catch((e) => {
    throw e.code === 'WRONG_PIN' ? new AppError(401, 'WRONG_KEY', 'Wrong access key.') : e
  })
  await trustDevice()
}

/** Who allows this: the user, or the manager whose PIN was typed. */
export async function approver(db: DB, user: SessionUser, perm: Perm, pin: string | undefined): Promise<Actor | null> {
  if (can(user, perm)) return user
  if (!pin) return null
  const { permissions } = await getSettings(db)
  return guarded(db, `approve:${user.id}`, async () => {
    const people = (await db.user.findMany({ where: { active: true } })).filter((u) => can({ perms: permsOf(u.role, permissions) }, perm))
    for (const p of people) if (await pinMatches(p.pinHash, pin)) return { id: p.id, name: p.name }
    return null
  })
}
