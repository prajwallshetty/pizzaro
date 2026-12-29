import type { Menu } from '../types'
import type { Tx } from './db'

const priceMap = (rows: { sizeId: number; price: number }[]) => Object.fromEntries(rows.map((r) => [r.sizeId, r.price]))

/** The menu. By default only what can be sold; sold-out items are included and marked. */
export async function getMenu(db: Tx, all = false): Promise<Menu> {
  const where = all ? {} : { active: true }
  const orderBy = [{ sort: 'asc' as const }, { id: 'asc' as const }]
  // One after another: this also runs inside transactions, which have a single connection.
  const sizes = await db.size.findMany({ where, orderBy })
  const categories = await db.category.findMany({ where, orderBy })
  const products = await db.product.findMany({
    where,
    orderBy,
    include: { prices: true, groups: true, slots: { orderBy, include: { options: { orderBy: { id: 'asc' } } } } },
  })
  const groups = await db.modifierGroup.findMany({ where, orderBy, include: { modifiers: { where, orderBy, include: { prices: true } } } })
  const offers = await db.offer.findMany({ where, orderBy })
  return {
    sizes,
    categories,
    // The till only learns that a code is needed; the server checks it.
    offers: offers.map(({ code, maxUses: _, maxPerCustomer: __, ...o }) => ({ ...o, hasCode: !!code })),
    products: products.map(({ prices, groups: g, slots, ...p }) => ({
      ...p,
      prices: priceMap(prices),
      groupIds: g.map((x) => x.groupId),
      slots: slots.map((s) => ({
        id: s.id,
        name: s.name,
        options: s.options.map(({ id, productId, sizeId, extra }) => ({ id, productId, sizeId, extra })),
      })),
    })),
    groups: groups.map((x) => ({ ...x, modifiers: x.modifiers.map(({ prices, ...m }) => ({ ...m, prices: priceMap(prices) })) })),
  }
}
