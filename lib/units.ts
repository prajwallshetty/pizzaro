/** Units that can be turned into each other. Anything else (box, tray, bunch) is a unit of its own. */
const SAME: Record<string, string> = { gm: 'g', gms: 'g', gram: 'g', grams: 'g', kgs: 'kg', kilogram: 'kg', kilograms: 'kg', ltr: 'l', litre: 'l', litres: 'l', liter: 'l', mls: 'ml', millilitre: 'ml', millilitres: 'ml', pc: 'pcs', piece: 'pcs', pieces: 'pcs', nos: 'pcs' }
const BASE: Record<string, [string, number]> = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000], pcs: ['pcs', 1], dozen: ['pcs', 12] }
const clean = (u: string) => SAME[u.trim().toLowerCase()] ?? u.trim().toLowerCase()
export const COMMON_UNITS = ['g', 'kg', 'ml', 'l', 'pcs', 'dozen']

type Item = { unit: string; buyUnit?: string; buySize?: number }
/** How many stock units one `unit` is, or null when that cannot be said. */
export function inStockUnits(unit: string, item: Item): number | null {
  const [a, b] = [clean(unit), clean(item.unit)]
  if (!a || a === b) return 1
  if (item.buyUnit && a === clean(item.buyUnit)) return item.buySize || null
  return BASE[a] && BASE[b] && BASE[a][0] === BASE[b][0] ? BASE[a][1] / BASE[b][1] : null
}
/** Units a recipe can be written in for this item. */
export const unitsFor = (item: Item) => [...new Set([item.unit, ...COMMON_UNITS.filter((u) => inStockUnits(u, { unit: item.unit }) !== null), ...(item.buyUnit ? [item.buyUnit] : [])])]
