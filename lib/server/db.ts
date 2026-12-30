import { PrismaPg } from '@prisma/adapter-pg'
import { dataDir } from '../data-dir'
import { Prisma, PrismaClient } from '../generated/prisma/client'
import { withDefaults, type Settings } from '../settings'

export type DB = PrismaClient
export type Tx = Prisma.TransactionClient
export { Prisma }

export { dataDir }

export const connect = (url: string): DB => new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max: process.env.VERCEL ? 8 : 10, idleTimeoutMillis: 60_000 }) }) // opening a new connection to a cloud database is slow

const g = globalThis as { __posDb?: DB }
export function getDb(): DB {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set. Start the program with "npm start".')
  return (g.__posDb ??= connect(process.env.DATABASE_URL))
}

export const inTx = <T>(db: DB, fn: (tx: Tx) => Promise<T>): Promise<T> =>
  db.$transaction(fn, { maxWait: 5000, timeout: 15000 })

export const isUniqueError = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002'

/** Independent reads at the same time. Inside a transaction there is one connection, so there they take turns. */
export async function together<T extends unknown[]>(db: Tx, ...reads: { [K in keyof T]: () => PromiseLike<T[K]> }): Promise<T> {
  if ('$connect' in db) return Promise.all(reads.map((r) => r())) as Promise<T>
  const out: unknown[] = []
  for (const r of reads) out.push(await r())
  return out as T
}

export async function getSettings(db: Tx): Promise<Settings> {
  return withDefaults((await db.setting.findUnique({ where: { id: 'settings' } }))?.value)
}

/** The shop's own logo as black and white dots for the bill printer, made by the browser when it is uploaded. */
export type LogoDots = { width: number; height: number; bits: string }
/** Change some sections of the settings and leave the rest as they are. */
export async function saveSettings(tx: Tx, part: Partial<Settings>) {
  await tx.$queryRaw`SELECT id FROM "Setting" WHERE id = 'settings' FOR UPDATE`
  const value = { ...(await getSettings(tx)), ...part }
  await tx.setting.upsert({ where: { id: 'settings' }, create: { id: 'settings', value }, update: { value } })
}
export const getLogo = async (db: Tx) => ((await db.setting.findUnique({ where: { id: 'logo' } }))?.value ?? null) as LogoDots | null

/** Next number in a sequence. The row stays locked until the transaction ends, so there are no gaps or repeats. */
export async function nextNumber(tx: Tx, id: string): Promise<number> {
  const [row] = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" VALUES (${id}, 1)
    ON CONFLICT (id) DO UPDATE SET value = "Counter".value + 1 RETURNING value`
  return row.value
}

/** Who is acting. approvedBy is set when a manager's PIN allowed something the user may not do alone. */
export type Actor = { id: number | null; name: string }

export async function audit(tx: Tx, who: Actor, action: string, summary: string, extra: { orderId?: number; detail?: unknown } = {}) {
  await tx.auditLog.create({
    data: { userId: who.id, userName: who.name, action, summary, orderId: extra.orderId, detail: extra.detail as Prisma.InputJsonValue },
  })
}
