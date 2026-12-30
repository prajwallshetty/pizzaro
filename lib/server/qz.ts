import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'
import forge from 'node-forge'
import { cookies } from 'next/headers'
import qz from 'qz-tray'
import type { AgentJob, QzRequest } from '../agent-protocol'
import { AppError } from '../errors'
import { outlet, secret, sha } from './agents'
import type { DB } from './db'
import { isOnline } from './device'

/*
 * QZ Tray only obeys silently when a request is signed by a certificate it trusts.
 * The key never leaves the server, and the server decides what it signs: tickets it
 * built itself, and a few harmless questions. It does not sign anything else a browser
 * asks for.
 */

const YEARS = 10
type Key = { privateKey: string; certificate: string }

/** The shop's own certificate, or one bought from QZ and given in the environment. */
export async function signingKey(db: DB): Promise<Key> {
  const pem = (v: string) => v.replaceAll('\\n', '\n').trim()
  if (process.env.QZ_PRIVATE_KEY && process.env.QZ_CERTIFICATE) return { privateKey: pem(process.env.QZ_PRIVATE_KEY), certificate: pem(process.env.QZ_CERTIFICATE) }
  const have = await db.signingKey.findUnique({ where: { id: 1 } })
  if (have) return have
  // Whoever is first wins; everyone uses the one that was saved.
  await db.signingKey.createMany({ data: { id: 1, ...newKey() }, skipDuplicates: true })
  return db.signingKey.findUniqueOrThrow({ where: { id: 1 } })
}

function newKey(): Key {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  const cert = forge.pki.createCertificate()
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey)
  cert.serialNumber = `01${randomBytes(15).toString('hex')}`
  cert.validity.notBefore = new Date(Date.now() - 86_400_000)
  cert.validity.notAfter = new Date(Date.now() + YEARS * 365 * 86_400_000)
  const name = [{ name: 'commonName', value: 'PIZZARO POS' }, { name: 'organizationName', value: 'PIZZARO POS' }]
  cert.setSubject(name)
  cert.setIssuer(name)
  cert.setExtensions([{ name: 'basicConstraints', cA: true, critical: true }, { name: 'subjectKeyIdentifier' }])
  cert.sign(forge.pki.privateKeyFromPem(privateKey), forge.md.sha256.create())
  return { privateKey, certificate: forge.pki.certificateToPem(cert).replaceAll('\r', '') }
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
  const own = secret()
  const d = await db.printDevice.create({ data: { name, kind: 'qz', ready: false, restaurantId: await outlet(db), secretHash: sha(own) } })
  await signingKey(db)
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
