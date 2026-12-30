import fs from 'node:fs'
import pg from 'pg'
import { expect, inject, it } from 'vitest'
import { getSettings, connect } from '@/lib/server/db'
import { getMenu } from '@/lib/server/menu'
import { getOrder } from '@/lib/server/orders'
import { ref } from './helpers'

it('keeps bills, settings and people from the first version', async () => {
  const url = inject('pg').replace(/\/[^/]*$/, `/old_${ref().slice(0, 10)}`)
  const admin = new pg.Client({ connectionString: url.replace(/\/[^/]*$/, '/postgres') })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${url.split('/').at(-1)}`)
  await admin.end()
  const c = new pg.Client({ connectionString: url })
  await c.connect()
  const steps = fs.readdirSync('prisma/migrations').filter((d) => /^\d/.test(d)).sort()
  const run = (d: string) => c.query(fs.readFileSync(`prisma/migrations/${d}/migration.sql`, 'utf8'))
  await run(steps[0])
  await c.query(`
    INSERT INTO "User" (id, name, role, "pinHash") VALUES (1, 'Asha', 'admin', 'x');
    INSERT INTO "Setting" VALUES ('settings', '{"shop":{"name":"Old Shop"},"numbering":{"invoicePrefix":"PZ"},"pos":{"halfRule":"average"}}');
    INSERT INTO "Category" (id, name) VALUES (1, 'Food');
    INSERT INTO "Product" (id, "categoryId", name, price, "isVeg", image) VALUES (1, 1, 'Dal', 10000, true, '/menu/dal.svg');
    INSERT INTO "Shift" (id, "openedBy", "openingCash", "businessDate") VALUES (1, 'Asha', 0, '2026-12-29');
    INSERT INTO "Order" (id, "clientRef", "payloadHash", "discountKind", "orderNo", "orderSeq", "businessDate", type, status, subtotal, discount, taxable, cgst, sgst, "roundOff", total, "gstInclusive", "taxGroups", "userId", "userName")
      VALUES (1, 'r1', 'h', 'none', '001', 1, '2026-12-29', 'takeaway', 'held', 10000, 0, 10000, 0, 0, 0, 10000, false, '[]', 1, 'Asha');
    INSERT INTO "OrderItem" (id, "orderId", "productId", "categoryId", "categoryName", name, config, mods, parts, note, qty, "sentQty", "basePrice", "unitPrice", "lineTotal", "gstBps", "netTotal")
      VALUES (1, 1, 1, 1, 'Food', 'Dal', '{"productId":1,"sizeId":null,"halfId":null,"modIds":[],"choices":[],"note":"","qty":1}', '[]', '[]', '', 1, 1, 10000, 10000, 10000, 0, 10000);
    INSERT INTO "Payment" ("orderId", "shiftId", method, amount, ref) VALUES (1, 1, 'cash', 10000, '');
    UPDATE "Order" SET status = 'confirmed', "invoiceNo" = 'PZ/26-27/000001', "invoiceDate" = '2026-12-29', "confirmedAt" = now(), "shiftId" = 1 WHERE id = 1;
  `)
  const latest = steps.findIndex((d) => d.endsWith('_operations'))
  for (const d of steps.slice(1, latest)) await run(d)
  // Two bills on account from before bills knew what is open on them, and one payment towards the first and a bit of the second.
  await c.query(`
    INSERT INTO "Customer" (id, name, mobile) VALUES (1, 'Ravi', '9000000001');
    INSERT INTO "Order" (id, "clientRef", "payloadHash", "discountKind", "orderNo", "orderSeq", "businessDate", type, status, subtotal, discount, taxable, cgst, sgst, "roundOff", total, "gstInclusive", "taxGroups", "userId", "userName", "customerId")
      SELECT n, 'c' || n, 'h', 'none', '00' || n, n, '2026-12-30', 'takeaway', 'held', 10000, 0, 10000, 0, 0, 0, 10000, false, '[]', 1, 'Asha', 1 FROM generate_series(2, 3) n;
    INSERT INTO "Payment" ("orderId", "shiftId", method, amount, ref) VALUES (2, 1, 'cash', 4000, ''), (2, 1, 'credit', 6000, ''), (3, 1, 'credit', 10000, '');
    UPDATE "Order" SET status = 'confirmed', "invoiceNo" = 'PZ/26-27/00000' || id, "invoiceDate" = '2026-12-30', "confirmedAt" = now(), "shiftId" = 1 WHERE id IN (2, 3);
    INSERT INTO "PartyPayment" ("clientRef", kind, "businessDate", amount, method, "customerId", "shiftId", "userName") VALUES ('p1', 'customer', '2026-12-30', 7500, 'cash', 1, 1, 'Asha');
  `)
  for (const d of steps.slice(latest)) await run(d)
  await c.end()
  const db = connect(url)
  expect(await db.user.findFirst()).toMatchObject({ role: 'super_admin' })
  const s = await getSettings(db)
  expect([s.shop.name, s.numbering.invoicePrefix, s.payments.length]).toEqual(['Old Shop', 'PZ', 5])
  expect((await getMenu(db)).products[0]).toMatchObject({ name: 'Dal', image: null, description: '' })
  expect(await getOrder(db, 1)).toMatchObject({ status: 'confirmed', invoiceNo: 'PZ/26-27/000001', payments: [{ method: 'cash', amount: 10000 }] })
  // Its ingredients were already taken in the old version, so a refund may put them back.
  expect(await db.orderItem.findFirst()).toMatchObject({ stockQty: 1, freeValue: 0 })
  expect((await db.order.findMany({ orderBy: { id: 'asc' }, select: { due: true } })).map((o) => o.due)).toEqual([0, 0, 8500])
  expect((await db.duePaid.findMany({ orderBy: { orderId: 'asc' } })).map((d) => [d.orderId, d.amount])).toEqual([[2, 6000], [3, 1500]])
  await db.$disconnect()
})
