import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { backupTo, restoreFrom } from '@/lib/server/backup'
import type { DB } from '@/lib/server/db'
import { cancelOrder, saveOrder } from '@/lib/server/orders'
import { isEmptyCloud, pushChanges, setSync } from '@/lib/server/sync'
import { draft, newDb, newShop, NOON, sell, type Shop } from './helpers'

let shop: Shop
beforeAll(async () => {
  shop = await newShop()
  for (let i = 0; i < 8; i++) await sell(shop, [shop.line('Farmhouse', { s: 'M', qty: i + 1 }), shop.line('Cola')])
})
afterAll(() => shop.close())

const picture = async (db: DB) => {
  const orderBy = { id: 'asc' as const }
  return JSON.stringify([
    await db.order.findMany({ orderBy, include: { items: { orderBy }, payments: { orderBy }, kots: { orderBy } } }),
    await db.product.findMany({ orderBy }), await db.modifierPrice.findMany({ orderBy }), await db.shift.findMany(), await db.auditLog.findMany({ orderBy }), await db.counter.findMany({ orderBy }),
  ])
}

it('restores a backup into an empty database, ready to carry on', async () => {
  const file = path.join(os.tmpdir(), `pos-backup-${process.pid}.json.gz`)
  await backupTo(shop.url, file)
  const { db, url } = await newDb()
  await restoreFrom(url, file)
  expect(await picture(db)).toBe(await picture(shop.db))
  await expect(restoreFrom(url, file)).rejects.toThrow('already has data')
  const o = (await saveOrder(db, await draft({ db, menu: shop.menu }, [shop.line('Cola')]), shop.who, undefined, NOON)).order
  expect(o.orderNo).toBe('009') // numbering continues
  fs.rmSync(file)
  await db.$disconnect()
})

it('copies everything to the cloud, then only what changed', async () => {
  const cloud = await newDb()
  await setSync(shop.url, true)
  expect(await pushChanges(shop.url, cloud.url, 20)).toBeGreaterThan(100) // tiny batches, so parents and children get separated
  expect(await picture(cloud.db)).toBe(await picture(shop.db))
  expect(await pushChanges(shop.url, cloud.url)).toBe(0)

  // An order that changes, is billed and cancelled between two copies.
  const a = await draft(shop, [shop.line('Farmhouse', { s: 'S' }), shop.line('Cola')], { mode: 'kitchen' })
  const o = (await saveOrder(shop.db, a, shop.who, undefined, NOON)).order
  await pushChanges(shop.url, cloud.url)
  const b = await draft(shop, [shop.line('Brownie')], { clientRef: o.clientRef, version: o.version })
  await saveOrder(shop.db, b, shop.who, undefined, NOON)
  await cancelOrder(shop.db, { orderId: o.id, reason: 'test', restock: true }, shop.who, 'Boss', true, NOON)
  // Two products trade codes.
  const [x, y] = [shop.id('Cola'), shop.id('Brownie')]
  const code = (id: number, c: string | null) => shop.db.product.update({ where: { id }, data: { code: c } })
  await code(x, 'C1')
  await code(y, 'C2')
  await pushChanges(shop.url, cloud.url)
  await code(x, null)
  await code(y, 'C1')
  await code(x, 'C2')
  await pushChanges(shop.url, cloud.url)
  expect(await picture(cloud.db)).toBe(await picture(shop.db))
  await cloud.db.$disconnect()
})

it('sends everything again when the cloud database was replaced', async () => {
  const other = await newDb()
  await setSync(shop.url, true)
  await pushChanges(shop.url, other.url)
  expect(await isEmptyCloud(other.url)).toBe(true)
  await setSync(shop.url, true, await isEmptyCloud(other.url))
  await pushChanges(shop.url, other.url)
  expect(await isEmptyCloud(other.url)).toBe(false)
  expect(await picture(other.db)).toBe(await picture(shop.db))
})
