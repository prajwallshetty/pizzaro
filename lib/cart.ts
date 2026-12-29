import { rupees } from './pricing'
import type { CartLine, DiscountChoice, Menu, Mod, ModifierDTO, OfferDTO, Part } from './types'

// Shared by the till (live prices) and the server (the prices that are stored).

export type LineRules = { defaultBps: number }
export type Resolved = {
  line: CartLine
  name: string
  size: string | null
  mods: Mod[]
  parts: Part[]
  base: number
  unit: number
  /** Complimentary: the normal price of one. */
  freeValue: number
  gstBps: number
  hsn: string | null
  categoryId: number
  categoryName: string
  /** Names of anything in this line marked as sold out. */
  soldOut: string[]
}

export const modPrice = (m: ModifierDTO, sizeId: number | null) =>
  (sizeId !== null ? m.prices[sizeId] : undefined) ?? m.price

/** Can be sold now: not marked as sold out, and its part of the menu is switched on. */
export function onSale(menu: Pick<Menu, 'categories'>, p: { available: boolean; categoryId: number }): boolean {
  const c = menu.categories.find((x) => x.id === p.categoryId)
  const parent = menu.categories.find((x) => x.id === c?.parentId)
  return p.available && (c?.available ?? true) && (parent?.available ?? true)
}

/** Price a cart line against the menu. Returns a message when it cannot be sold as it is. */
export function resolveLine(menu: Menu, line: CartLine, rules: LineRules): Resolved | string {
  const product = menu.products.find((p) => p.id === line.productId && p.active)
  if (!product) return 'No longer on the menu'
  const sizeOf = (id: number | null) => (id === null ? null : menu.sizes.find((s) => s.id === id && s.active))
  const priceOf = (p: typeof product, sizeId: number | null) => (sizeId === null ? p.price : p.prices[sizeId])
  const size = sizeOf(line.sizeId)
  let base = priceOf(product, line.sizeId)
  if (size === undefined || base === null || base === undefined) return `${product.name}: this variant is not sold any more`

  let parts: Part[] = [{ productId: product.id, sizeId: line.sizeId, name: product.name }]
  const soldOut = onSale(menu, product) ? [] : [product.name]

  if (product.isCombo) {
    if (line.choices.length !== product.slots.length) return `${product.name}: choose every part of the combo`
    parts = []
    for (const [i, slot] of product.slots.entries()) {
      const o = slot.options.find((x) => x.id === line.choices[i])
      const p = o && menu.products.find((x) => x.id === o.productId && x.active)
      const s = o && sizeOf(o.sizeId)
      if (!o || !p || s === undefined) return `${product.name}: choose ${slot.name.toLowerCase()} again`
      base += o.extra
      parts.push({ productId: p.id, sizeId: o.sizeId, name: s ? `${p.name} (${s.name})` : p.name })
      if (!onSale(menu, p)) soldOut.push(p.name)
    }
  } else if (line.choices.length) return 'Invalid combo'

  const groups = menu.groups.filter((g) => g.active && product.groupIds.includes(g.id))
  const mods: Mod[] = []
  for (const g of groups) {
    const picked = g.modifiers.filter((m) => m.active && line.modIds.includes(m.id))
    if (picked.length < g.min) return `${product.name}: choose ${g.name.toLowerCase()}`
    if (picked.length > g.max) return `${product.name}: at most ${g.max} for ${g.name.toLowerCase()}`
    for (const m of picked) {
      mods.push({ id: m.id, name: m.name, price: modPrice(m, line.sizeId) })
      if (!m.available) soldOut.push(m.name)
    }
  }
  if (mods.length !== new Set(line.modIds).size) return `${product.name}: an extra is no longer available`

  const unit = base + mods.reduce((a, m) => a + m.price, 0)
  const category = menu.categories.find((c) => c.id === product.categoryId)
  return {
    line,
    name: product.name,
    size: size?.name ?? null,
    mods: line.free ? mods.map((m) => ({ ...m, price: 0 })) : mods,
    parts,
    base: line.free ? 0 : base,
    unit: line.free ? 0 : unit,
    freeValue: line.free ? unit : 0,
    gstBps: product.gstBps ?? rules.defaultBps,
    hsn: product.hsn,
    categoryId: product.categoryId,
    categoryName: category?.name ?? '',
    soldOut,
  }
}

/** Same product with the same choices, as the kitchen sees it. Quantity, itemId and who pays do not count. */
export function configKey(l: CartLine): string {
  return JSON.stringify([l.productId, l.sizeId, [...l.modIds].sort((a, b) => a - b), l.choices, l.note.trim()])
}

/** Why an offer does not apply right now, or null when it does. */
export function offerProblem(o: OfferDTO, subtotal: number, date: string, customer: { birthday: string | null } | null): string | null {
  if (!o.active) return 'Offer is switched off'
  if (o.birthdayDays !== null && !birthdayWithin(customer?.birthday, date, o.birthdayDays)) return customer ? `Only within ${o.birthdayDays} days of the customer's birthday` : 'Add the customer first: this is a birthday offer'
  if ((o.startsOn && date < o.startsOn) || (o.endsOn && date > o.endsOn)) return 'Not valid today'
  if (o.days.length && !o.days.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) return 'Not valid today'
  if (subtotal < o.minBill) return `Needs a bill of ${rupees(o.minBill)}`
  return null
}

/** Is the birthday (MM-DD) at most this many days before or after the date? */
export function birthdayWithin(birthday: string | null | undefined, date: string, days: number): boolean {
  if (!birthday) return false
  const day = Date.parse(date)
  const year = Number(date.slice(0, 4))
  // 29 February counts as 1 March in other years.
  return [year - 1, year, year + 1].some((y) => Math.abs(Date.UTC(y, Number(birthday.slice(0, 2)) - 1, Number(birthday.slice(3))) - day) <= days * 86_400_000)
}

export type DiscountContext = {
  subtotal: number
  date: string
  offers: OfferDTO[]
  customer: { discountBps: number; points: number; birthday: string | null } | null
  loyalty: { enabled: boolean; pointValue: number; minRedeem: number }
}
export type DiscountResult = { label: string; bill: number; points: number; pointsDiscount: number; problem: string | null }

/** One bill discount (manual, offer or customer) plus loyalty points on what is left. */
export function calcDiscount(choice: DiscountChoice, points: number, c: DiscountContext): DiscountResult {
  let bill = 0
  let label = ''
  let problem: string | null = null
  const percent = (bps: number) => Math.round((c.subtotal * bps) / 10000)
  if (choice.kind === 'percent') (bill = percent(choice.value)), (label = `Discount ${choice.value / 100}%`)
  else if (choice.kind === 'flat') (bill = choice.value), (label = 'Discount')
  else if (choice.kind === 'customer') {
    if (!c.customer?.discountBps) problem = 'This customer has no standing discount'
    else (bill = percent(c.customer.discountBps)), (label = `Customer discount ${c.customer.discountBps / 100}%`)
  } else if (choice.kind === 'offer') {
    const o = c.offers.find((x) => x.id === choice.offerId)
    problem = o ? offerProblem(o, c.subtotal, c.date, c.customer) : 'Offer no longer exists'
    if (o && !problem) {
      bill = Math.min(o.isPercent ? percent(o.value) : o.value, o.maxDiscount ?? Infinity)
      label = o.name
    }
  }
  bill = Math.min(bill, c.subtotal)

  let used = 0
  let pointsDiscount = 0
  if (points > 0) {
    if (!c.loyalty.enabled || !c.customer) problem ??= 'Points need a customer'
    else if (points > c.customer.points) problem ??= `This customer has only ${c.customer.points} points`
    else if (points < c.loyalty.minRedeem) problem ??= `At least ${c.loyalty.minRedeem} points are needed`
    else {
      used = Math.min(points, Math.ceil((c.subtotal - bill) / c.loyalty.pointValue))
      pointsDiscount = Math.min(used * c.loyalty.pointValue, c.subtotal - bill)
    }
  }
  return { label, bill, points: used, pointsDiscount, problem }
}

/** Manual discounts above the limit need a manager. Offers and customer discounts were set by one already. */
export const needsDiscountApproval = (kind: DiscountChoice['kind'], amount: number, subtotal: number, limitBps: number) =>
  (kind === 'percent' || kind === 'flat') && amount * 10000 > subtotal * limitBps

/** Products in the order of the category bar: main category, then subcategory. */
export function byCategory(menu: Menu): Menu['products'] {
  const place = new Map(menu.categories.map((c) => [c.id, (menu.categories.find((x) => x.id === c.parentId) ?? c).sort * 1000 + (c.parentId ? c.sort + 1 : 0)]))
  return [...menu.products].sort((a, b) => place.get(a.categoryId)! - place.get(b.categoryId)!)
}
