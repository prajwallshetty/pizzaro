import { createHash, createSign } from 'node:crypto'
import { cookies } from 'next/headers'
import qz from 'qz-tray'
import type { AgentJob, QzRequest } from '../agent-protocol'
import { AppError } from '../errors'
import { outlet, secret, sha } from './agents'
import type { DB } from './db'
import { isOnline } from './device'
import { envKey, expiry, type Key } from './qz-key'

/*
 * QZ Tray only obeys silently when a request is signed by a certificate it trusts.
 * The key never leaves the server, and the server decides what it signs: tickets it
 * built itself, and a few harmless questions. It does not sign anything else a browser
 * asks for.
 */

/**
 * The key is in the server's environment and nowhere else. Shops set up before that have
 * one in the database: it works until there is one in the environment, and is then removed.
 */
export async function signingKey(db: DB): Promise<Key> {
  const key = envKey()
  const old = await db.signingKey.findUnique({ where: { id: 1 } })
  if (key) {
    if (old) await db.signingKey.deleteMany()
    return key
  }
  if (old) return old
  throw new AppError(503, 'QZ_KEY', 'Print signing is not set up: QZ_PRIVATE_KEY and QZ_CERTIFICATE are missing on the server.')
}

/** What a browser may know. Never the private key. */
export async function certificateInfo(db: DB) {
  const { certificate } = await signingKey(db)
  const until = expiry(certificate)
  return { certificate, until: until.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }), daysLeft: Math.floor((until.getTime() - Date.now()) / 86_400_000), inDatabase: !envKey() }
}

const sign = (key: Key, request: string) => createSign('RSA-SHA512').update(createHash('sha256').update(request).digest('hex')).sign(key.privateKey, 'base64')

/** The same request the browser's library makes, so that the signature fits exactly this ticket on this printer. */
export async function signJob(db: DB, job: AgentJob, clock: number): Promise<QzRequest> {
  // Signatures last 15 minutes by the shop computer's clock, which may be a little wrong, but not by days.
  if (Math.abs(clock - Date.now()) > 86_400_000) throw new Error('The date on the computer with the printer is wrong. Correct it in Windows.')
  const printer = job.printer.type === 'network' ? { host: job.printer.host, port: job.printer.port } : job.printer.systemName
  const jobName = `pizzaro-${job.id}-${Date.parse(job.claim).toString(36)}`
  const config = qz.configs.create(printer, { jobName })
  // getOptions() is the same from QZ Tray 2.2 on, but only works in a browser that is connected.
  const params = { printer: config.getPrinter(), options: config.config, data: ticketData(job.data) }
  return { printer, jobName, timestamp: clock, signature: sign(await signingKey(db), JSON.stringify({ call: 'print', params, timestamp: clock })) }
}
const ticketData = (data: string) => [{ type: 'raw', format: 'command', flavor: 'base64', data }]

const QUESTIONS = ['printers.find', 'printers.startListening']
/** Signs a question to QZ Tray, or taking one of our own tickets back out of the Windows queue. Never a print request. */
export async function signRequest(db: DB, deviceId: number, request: string): Promise<string> {
  let x: { call?: unknown; params?: { printerName?: unknown; jobId?: unknown } }
  try {
    x = JSON.parse(request)
  } catch {
    throw new AppError(400, 'INVALID', 'Invalid request')
  }
  const own = async () => typeof x.params?.jobId === 'number' && !!(await db.printer.count({ where: { deviceId, systemName: String(x.params.printerName) } }))
  if (!QUESTIONS.includes(String(x.call)) && !(x.call === 'printers.clearQueue' && (await own()))) throw new AppError(403, 'NOT_SIGNED', 'This is not something the browser may ask the printer.')
  return sign(await signingKey(db), request)
}

// --- Which browser is a print station -------------------------------------
// It keeps a secret in a cookie that page scripts cannot read. Someone must be signed in as well.

const COOKIE = 'pos_printer'
export async function enableStation(db: DB, name: string) {
  await signingKey(db) // says what is missing before anything is set up
  const own = secret()
  const d = await db.printDevice.create({ data: { name, kind: 'qz', ready: false, restaurantId: await outlet(db), secretHash: sha(own) } })
  ;(await cookies()).set(COOKIE, own, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 400 * 86_400, secure: isOnline() })
  return { id: d.id }
}
export async function station(db: DB) {
  const own = (await cookies()).get(COOKIE)?.value
  const d = own && (await db.printDevice.findFirst({ where: { secretHash: sha(own), kind: 'qz', revokedAt: null } }))
  return d && d.restaurantId === (await outlet(db)) ? d : null
}
export async function needStation(db: DB) {
  const d = await station(db)
  if (!d) throw new AppError(403, 'NO_STATION', 'This browser is no longer set up to print. Set it up again under Printers.')
  return d
}
