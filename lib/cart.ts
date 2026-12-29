import type { Addon, CartLine, Menu } from './types'

export const addonPrice = (a: Addon, sizeId: number | null) =>
  (sizeId !== null ? a.prices[sizeId] : undefined) ?? a.price

export type ResolvedLine = {
  line: CartLine
  name: string
  size: string | null
  crust: { name: string; price: number } | null
  toppings: { name: string; price: number }[]
  base: number
  unit: number
  gstBps: number
}

/**
 * Look a cart line up in the menu and price it. Returns null when something in
 * it is no longer sold. The browser and the server share this function, but only
 * the server's result is ever stored.
 */
export function resolveLine(menu: Menu, line: CartLine, defaultGstBps: number): ResolvedLine | null {
  const product = menu.products.find((p) => p.id === line.productId)
  if (!product) return null
  const size = line.sizeId === null ? null : menu.sizes.find((s) => s.id === line.sizeId)
  if (size === undefined) return null
  const base = size ? product.prices[size.id] : product.price
  if (base === undefined || base === null) return null
  if (!product.customizable && (line.crustId !== null || line.toppingIds.length)) return null

  const find = (id: number, kind: Addon['kind']) => {
    const a = menu.addons.find((x) => x.id === id && x.kind === kind)
    return a && { name: a.name, price: addonPrice(a, line.sizeId) }
  }
  const crust = line.crustId === null ? null : find(line.crustId, 'crust')
  if (crust === undefined) return null
  const toppings = [...new Set(line.toppingIds)].map((id) => find(id, 'topping'))
  if (toppings.some((t) => !t)) return null
  const tops = toppings as { name: string; price: number }[]
  return {
    line,
    name: product.name,
    size: size?.name ?? null,
    crust,
    toppings: tops,
    base,
    unit: base + (crust?.price ?? 0) + tops.reduce((a, t) => a + t.price, 0),
    gstBps: product.gstBps ?? defaultGstBps,
  }
}

export const sameItem = (a: CartLine, b: CartLine) =>
  a.productId === b.productId &&
  a.sizeId === b.sizeId &&
  a.crustId === b.crustId &&
  a.note === b.note &&
  a.toppingIds.length === b.toppingIds.length &&
  a.toppingIds.every((t) => b.toppingIds.includes(t))
