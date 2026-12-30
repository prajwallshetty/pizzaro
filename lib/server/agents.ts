import { createHash, randomBytes, randomInt } from 'node:crypto'
import { AGENT_VERSION, syncSchema, type AgentJob, type PrinterTarget, type SyncResponse } from '../agent-protocol'
import { AppError } from '../errors'
import { formatWhen } from '../time'
import { closeDays } from './day'
import type { DB } from './db'
import { claimNext, heartbeat, markFailed, markPrinted, sweep, type ClaimedJob } from './jobs'
import { logError } from './log'
import type { PrintDeviceModel } from '../generated/prisma/models'
import { signJob } from './qz'
import { docText, renderJob, toBytes } from './render'

export const sha = (t: string) => createHash('sha256').update(t).digest('hex')
export const secret = () => randomBytes(32).toString('base64url')
const PAIR_MINUTES = 10
export const TOKEN_MS = 3_600_000
/** Silent for longer than this: shown as offline. */
export const ONLINE_MS = 15_000
// No letters and digits that look alike: the code is typed by hand.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const tidy = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '')

export const outlet = async (db: DB) => String((await db.setting.findUnique({ where: { id: 'outlet' } }))?.value ?? '')

/** A new computer in the list, with a code that lets one agent take that place. */
export async function addDevice(db: DB, name: string): Promise<{ id: number; code: string; minutes: number }> {
  const code = Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
  const d = await db.printDevice.create({ data: { name, restaurantId: await outlet(db), pairHash: sha(code), pairExpiresAt: new Date(Date.now() + PAIR_MINUTES * 60_000) } })
  return { id: d.id, code: `${code.slice(0, 5)}-${code.slice(5)}`, minutes: PAIR_MINUTES }
}

export async function revokeDevice(db: DB, id: number) {
  await db.printDevice.update({ where: { id }, data: { revokedAt: new Date(), pairHash: null, secretHash: null, tokenHash: null } })
  await db.printer.updateMany({ where: { deviceId: id }, data: { deviceId: null } })
}

/** Swap a pairing code for the device's own long secret. The code works once. */
export async function pair(db: DB, code: string): Promise<{ secret: string; name: string }> {
  const own = secret()
  const where = { pairHash: sha(tidy(code)), pairExpiresAt: { gt: new Date() }, revokedAt: null }
  const d = await db.printDevice.findFirst({ where })
  // Claimed in one step, so two agents cannot both use the code.
  if (!d || !(await db.printDevice.updateMany({ where: { ...where, id: d.id }, data: { pairHash: null, secretHash: sha(own) } })).count)
    throw new AppError(401, 'BAD_CODE', 'This pairing code is wrong or has expired. Make a new one.')
  return { secret: own, name: d.name }
}

/** The long secret is only ever used to get a token that lasts an hour. */
export async function openSession(db: DB, deviceSecret: string): Promise<{ token: string; expiresIn: number }> {
  const token = secret()
  const { count } = await db.printDevice.updateMany({
    where: { secretHash: sha(deviceSecret), revokedAt: null },
    data: { tokenHash: sha(token), tokenExpiresAt: new Date(Date.now() + TOKEN_MS) },
  })
  if (!count) throw new AppError(401, 'REVOKED', 'This computer is no longer allowed to print.')
  return { token, expiresIn: TOKEN_MS }
}

export async function deviceFor(db: DB, token: string) {
  const d = token && (await db.printDevice.findFirst({ where: { tokenHash: sha(token), tokenExpiresAt: { gt: new Date() }, revokedAt: null } }))
  if (!d || d.restaurantId !== (await outlet(db))) throw new AppError(401, 'SIGN_IN_AGAIN', 'The agent has to sign in again.')
  return d
}

/** A claim the agent never received is given out again after this long. */
const LOST_MS = 10_000
let closedAt = 0

/**
 * One round: the agent reports what happened, says what it still holds, and takes
 * what is due. Everything is checked against the database; the agent can only
 * touch jobs that were given to it.
 */
export async function sync(db: DB, token: string, body: unknown): Promise<SyncResponse> {
  return exchange(db, await deviceFor(db, token), body)
}

export async function exchange(db: DB, device: PrintDeviceModel, body: unknown): Promise<SyncResponse> {
  const x = syncSchema.parse(body)
  const qz = device.kind === 'qz'
  const scan = device.scanWanted && !x.found
  await db.printDevice.update({
    where: { id: device.id },
    data: {
      lastSeenAt: new Date(), version: x.version, platform: x.platform, errors: x.errors, ready: x.ready,
      ...(x.found && { found: x.found, scanWanted: false }),
      ...(x.status && { status: x.status }),
    },
  })

  for (const r of x.results) {
    // "uncertain" too: a result that arrives late still settles it.
    const job = await db.printJob.findFirst({ where: { id: r.id, deviceId: device.id, claimedAt: new Date(r.claim), status: { in: ['printing', 'uncertain'] } } })
    if (!job) continue
    if (r.ok) await markPrinted(db, job.id, r.proof ?? 'sent')
    else await markFailed(db, job, r.error ?? 'Printing failed', r.uncertain)
  }
  // Given to this agent, but it has no record of it: the answer was lost on the way. It never started.
  await db.$executeRaw`
    UPDATE "PrintJob" SET status = 'queued', attempts = GREATEST(attempts - 1, 0)
    WHERE status = 'printing' AND "deviceId" = ${device.id} AND "claimedAt" < now() - ${LOST_MS} * interval '1 millisecond'
      AND NOT (id = ANY(${x.holding}::int[]))`

  // Only something that can print counts as a working print service.
  if (x.ready) await heartbeat(db)
  await sweep(db)
  // A browser with QZ Tray prints only on printers that were given to it.
  const printers = await db.printer.findMany({ where: qz ? { deviceId: device.id } : { OR: [{ deviceId: device.id }, { deviceId: null }] }, orderBy: { id: 'asc' } })
  const jobs: AgentJob[] = []
  for (const printer of x.ready ? [null, ...printers] : []) {
    const job = await claimNext(db, printer?.id ?? null, undefined, device.id)
    if (!job) continue
    try {
      if (!printer?.active) throw new Error(printer ? `${printer.name} is switched off in Settings` : 'No printer is set up for this. Add one in Settings.')
      if (qz && printer.type !== 'system' && printer.type !== 'network') throw new Error(`${printer.name} cannot be used with QZ Tray. Choose it from the list again.`)
      const ready = await prepare(db, job, printer)
      jobs.push(qz ? { ...ready, qz: await signJob(db, ready, x.clock ?? Date.now()) } : ready)
    } catch (e) {
      await markFailed(db, job, e instanceof Error ? e.message : String(e), false)
    }
  }

  // A server without a background process closes finished days while agents call in.
  if (Date.now() - closedAt > 5 * 60_000) {
    closedAt = Date.now()
    await closeDays(db).catch((e) => logError('day report', e))
  }
  return { jobs, printers: printers.filter((p) => p.active).map(target), scan }
}

const target = (p: PrinterTarget): PrinterTarget => ({ id: p.id, type: p.type, host: p.host, port: p.port, device: p.device, systemName: p.systemName, checkStatus: p.checkStatus })

async function prepare(db: DB, job: ClaimedJob, printer: PrinterTarget & { columns: number; name: string }): Promise<AgentJob> {
  const doc = await renderJob(db, job, printer)
  return {
    id: job.id, claim: job.claimedAt!.toISOString(), kind: job.kind, expiresAt: job.expiresAt.toISOString(), printer: target(printer),
    data: toBytes(doc, printer.columns).toString('base64'), text: docText(doc, printer.columns),
  }
}

/** Everything the Printers screen shows. */
export async function overview(db: DB, now = Date.now()) {
  await sweep(db)
  const [devices, printers, counts, last, jobs, history] = await Promise.all([
    db.printDevice.findMany({ where: { revokedAt: null }, orderBy: { id: 'asc' } }),
    db.printer.findMany({ orderBy: { id: 'asc' } }),
    db.printJob.groupBy({ by: ['printerId', 'status'], _count: true, where: { OR: [{ status: { in: ['queued', 'printing'] } }, { status: { in: ['failed', 'uncertain'] }, acknowledged: false }] } }),
    db.printJob.groupBy({ by: ['printerId'], _max: { printedAt: true }, where: { status: 'printed' } }),
    db.printJob.findMany({
      where: { OR: [{ status: { in: ['queued', 'printing'] } }, { status: { in: ['failed', 'uncertain'] }, acknowledged: false }] },
      include: { order: { select: { orderNo: true } }, printer: { select: { name: true } } }, orderBy: { id: 'desc' }, take: 50,
    }),
    db.printJob.findMany({ include: { order: { select: { orderNo: true } }, printer: { select: { name: true } } }, orderBy: { id: 'desc' }, take: 50 }),
  ])
  const row = (j: (typeof jobs)[number]) => ({
    id: j.id, kind: j.kind, status: j.status, proof: j.proof, orderId: j.orderId, orderNo: j.order?.orderNo ?? null, printer: j.printer?.name ?? null,
    isReprint: j.isReprint, attempts: j.attempts, error: j.error, when: formatWhen(j.createdAt), printed: j.printedAt ? formatWhen(j.printedAt) : null,
  })
  const count = (printerId: number, ...of: string[]) => counts.filter((c) => c.printerId === printerId && of.includes(c.status)).reduce((a, c) => a + c._count, 0)
  const online = new Map(devices.map((d) => [d.id, d.ready && !!d.lastSeenAt && now - d.lastSeenAt.getTime() < ONLINE_MS]))
  return {
    latest: AGENT_VERSION,
    devices: devices.filter((d) => d.secretHash || (d.pairExpiresAt && d.pairExpiresAt.getTime() > now)).map((d) => ({
      id: d.id, name: d.name, kind: d.kind, ready: d.ready, paired: !!d.secretHash, online: online.get(d.id)!, version: d.version, platform: d.platform,
      lastSeen: d.lastSeenAt ? formatWhen(d.lastSeenAt) : null, errors: (d.errors ?? []) as string[],
    })),
    printers: printers.map((p) => {
      const seen = p.deviceId ? devices.filter((d) => d.id === p.deviceId) : devices.filter((d) => online.get(d.id))
      const status = seen.map((d) => (online.get(d.id) ? (d.status as Record<string, string> | null)?.[p.id] : undefined)).find(Boolean)
      const at = last.find((l) => l.printerId === p.id)?._max.printedAt
      return {
        id: p.id, name: p.name, use: p.use, type: p.type, columns: p.columns, active: p.active,
        address: p.type === 'network' ? `${p.host}:${p.port}` : p.type === 'usb' ? p.device : p.type === 'system' ? p.systemName : '',
        device: devices.find((d) => d.id === p.deviceId)?.name ?? null, status: status ?? null,
        waiting: count(p.id, 'queued', 'printing'), failed: count(p.id, 'failed', 'uncertain'), lastPrint: at ? formatWhen(at) : null,
      }
    }),
jobs: jobs.map(row), history: history.map(row),
  }
}

/** Printers the agents can see, for the Add printer form. */
export async function foundByAgents(db: DB) {
  const devices = await db.printDevice.findMany({ where: { revokedAt: null, secretHash: { not: null } }, orderBy: { id: 'asc' } })
  return devices.map((d) => ({ id: d.id, name: d.name, kind: d.kind, platform: d.platform, found: (d.found ?? { system: [], usb: [], network: [] }) as { system: string[]; usb: string[]; network: string[] } }))
}
export const askScan = async (db: DB) => void (await db.printDevice.updateMany({ where: { revokedAt: null }, data: { scanWanted: true } }))
