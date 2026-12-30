import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { permsOf } from '@/lib/perms'
import { confirmOwnPin, hashPin, type SessionUser } from '@/lib/server/auth'
import { deleteOrder, getOrder, listOrders, refundOrder } from '@/lib/server/orders'
import { closeShift, openShift } from '@/lib/server/register'
import { runReport } from '@/lib/server/reports'
import { newShop, NOON, ref, sell, type Shop } from './helpers'

let shop: Shop
beforeAll(async () => void (shop = await newShop()))
afterAll(() => shop.close())
const del = (orderId: number) => deleteOrder(shop.db, { orderId, reason: 'Entered twice', restock: true }, shop.who, NOON)
const all = async (status?: string) => (await listOrders(shop.db, { status })).orders.map((o) => o.id)

describe('deleting bills', () => {
  it('takes the bill out of lists and sales, and keeps its number explained', async () => {
    const keep = await sell(shop, [shop.line('Cola')])
    const gone = await sell(shop, [shop.line('Cola')])
    await del(gone.id)
    expect(await all()).toEqual([keep.id])
    expect(await all('cancelled')).toEqual([])
    expect(await all('deleted')).toEqual([gone.id])
    expect(await getOrder(shop.db, gone.id)).toMatchObject({ status: 'cancelled', deletedBy: 'Asha', cancelReason: 'Entered twice', invoiceNo: gone.invoiceNo })
    const next = await sell(shop, [shop.line('Cola')])
    expect(next.invoiceNo).not.toBe(gone.invoiceNo)
    expect(await shop.db.auditLog.count({ where: { orderId: gone.id, action: 'bill.delete' } })).toBe(1)
    expect((await runReport(shop.db, 'cancelled', { from: '2026-12-30', to: '2026-12-30' }, permsOf('super_admin', {}))).rows).toMatchObject([{ invoice: gone.invoiceNo, stage: 'After billing, deleted' }])
    // The accounts agree: what the sale put in is taken out again.
    const lines = await shop.db.journalLine.findMany({ where: { entry: { OR: [{ source: `sale:${gone.id}` }, { reverses: { source: `sale:${gone.id}` } }] } } })
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.reduce((a, l) => a + l.debit - l.credit, 0)).toBe(0)
    await expect(del(gone.id)).rejects.toThrow('already deleted')
  })
  it('a bill from a closed register must be refunded first', async () => {
    const o = await sell(shop, [shop.line('Cola')])
    await closeShift(shop.db, 0, '', shop.who)
    await expect(del(o.id)).rejects.toThrow('Refund all of it first')
    expect(await all('confirmed')).toContain(o.id)
    await openShift(shop.db, 0, shop.who, NOON)
    await refundOrder(shop.db, { clientRef: ref(), orderId: o.id, items: [{ itemId: o.items[0].id, qty: 1 }], method: 'cash', reason: 'Wrong bill', restock: true }, shop.who, 'Asha', NOON)
    await del(o.id)
    expect(await all()).not.toContain(o.id)
    expect((await getOrder(shop.db, o.id)).status).toBe('confirmed')
  })
  it('needs the PIN of the person who is signed in, not someone else\'s', async () => {
    await shop.db.user.update({ where: { id: shop.who.id }, data: { pinHash: await hashPin('4321') } })
    await shop.db.user.create({ data: { name: 'Boss', role: 'owner', pinHash: await hashPin('9999') } })
    const me: SessionUser = { ...shop.who, role: 'manager', perms: permsOf('manager', {}) }
    await expect(confirmOwnPin(shop.db, me, '9999')).rejects.toThrow('Wrong PIN')
    await confirmOwnPin(shop.db, me, '4321')
    for (let i = 0; i < 5; i++) await expect(confirmOwnPin(shop.db, me, '1111')).rejects.toThrow('Wrong PIN')
    await expect(confirmOwnPin(shop.db, me, '4321')).rejects.toThrow('Too many')
  })
  it('cashiers may not', () => {
    expect(permsOf('cashier', {})).not.toContain('bill.delete')
    expect(permsOf('owner', {})).toContain('bill.delete')
  })
})
