import { z } from 'zod'
import type { DB } from './db'
import { AppError } from './errors'
import type { Addon, Category, Menu, Product, Size } from './types'

type Row = Record<string, unknown>

export function getMenu(db: DB, includeInactive = false): Menu {
  const rows = (table: string) =>
    db
      .prepare(`SELECT * FROM ${table} ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort, id`)
      .all() as Row[]
  return {
    sizes: rows('sizes').map((r) => ({ ...r, active: !!r.active }) as Size),
    categories: rows('categories').map((r) => ({ ...r, active: !!r.active }) as Category),
    products: rows('products').map(
      (r) =>
        ({
          id: r.id,
          categoryId: r.category_id,
          name: r.name,
          image: r.image,
          isVeg: !!r.is_veg,
          price: r.price,
          prices: JSON.parse(r.prices as string),
          gstBps: r.gst_bps,
          customizable: !!r.customizable,
          sort: r.sort,
          active: !!r.active,
        }) as Product,
    ),
    addons: rows('addons').map(
      (r) =>
        ({
          id: r.id,
          kind: r.kind,
          name: r.name,
          isVeg: !!r.is_veg,
          price: r.price,
          prices: JSON.parse(r.prices as string),
          sort: r.sort,
          active: !!r.active,
        }) as Addon,
    ),
  }
}

const name = z.string().trim().min(1, 'Name is required').max(60)
const paise = z.number().int().min(0).max(100_000_00)
const id = z.number().int().positive().nullable()
const base = { id, name, sort: z.number().int().min(0).max(9999), active: z.boolean() }
const prices = z.record(z.string().regex(/^\d+$/), paise)

export const menuSchemas = {
  sizes: z.object({ ...base, short: z.string().trim().min(1, 'Short label is required').max(4) }),
  categories: z.object(base),
  products: z
    .object({
      ...base,
      categoryId: z.number().int().positive(),
      image: z
        .string()
        .regex(/^\/(menu|api\/images)\/[a-z0-9-]+\.(svg|webp|png|jpg)$/)
        .nullable(),
      isVeg: z.boolean(),
      price: paise.nullable(),
      prices,
      gstBps: z.number().int().min(0).max(4000).nullable(),
      customizable: z.boolean(),
    })
    .refine((p) => (p.price === null) !== (Object.keys(p.prices).length === 0), 'Enter a price'),
  addons: z.object({ ...base, kind: z.enum(['crust', 'topping']), isVeg: z.boolean(), price: paise, prices }),
}
export type MenuTable = keyof typeof menuSchemas

/** Insert (id null) or update one menu row. Rows are deactivated, never deleted. */
export function saveMenuRow(db: DB, table: MenuTable, input: unknown): number {
  const v = menuSchemas[table].parse(input) as Row & { id: number | null }
  const cols: Row = {}
  for (const [k, val] of Object.entries(v)) {
    if (k === 'id') continue
    const col = k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
    cols[col] = typeof val === 'boolean' ? +val : k === 'prices' ? JSON.stringify(val) : val
  }
  const names = Object.keys(cols)
  if (v.id === null) {
    const sql = `INSERT INTO ${table} (${names}) VALUES (${names.map((n) => `@${n}`)})`
    return Number(db.prepare(sql).run(cols).lastInsertRowid)
  }
  const sql = `UPDATE ${table} SET ${names.map((n) => `${n} = @${n}`)} WHERE id = @id`
  if (db.prepare(sql).run({ ...cols, id: v.id }).changes === 0)
    throw new AppError(404, 'NOT_FOUND', 'That menu entry no longer exists.')
  return v.id
}
