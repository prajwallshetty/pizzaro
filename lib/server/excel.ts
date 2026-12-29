import readExcel from 'read-excel-file/node'
import writeExcel, { type Row as XRow } from 'write-excel-file/node'
import { AppError } from '../errors'
import { QUOTE_CATEGORIES, quoteText } from '../quotes'
import type { Tx } from './db'
import { getMenu } from './menu'
import type { Report } from './reports'

const head = (names: string[]): XRow => names.map((value) => ({ value, fontWeight: 'bold' as const, backgroundColor: '#EEF0F6' }))
const cell = (v: string | number | null | undefined, format?: string) =>
  v === null || v === undefined || v === '' ? null : typeof v === 'number' ? { value: v, type: Number, format } : { value: v, type: String }

export async function reportToExcel(r: Report & { title: string }): Promise<Buffer> {
  const row = (x: Record<string, string | number | null>) =>
    r.columns.map((c) => {
      const v = x[c.key]
      if (typeof v !== 'number') return cell(v)
      if (c.type === 'money') return cell(v / 100, '#,##0.00')
      return cell(v, c.type === 'percent' ? '0.0' : c.type === 'qty' ? '0.###' : '0')
    })
  const rows = [head(r.columns.map((c) => c.label)), ...r.rows.map(row), ...(r.totals ? [row(r.totals)] : [])]
  return writeExcel([{ data: rows, sheet: r.title.slice(0, 31), columns: r.columns.map((c) => ({ width: c.type ? 14 : 24 })), stickyRowsCount: 1 }]).toBuffer()
}

const PRODUCT = ['ID', 'Category', 'Subcategory', 'Product', 'Description', 'Code', 'Veg', 'GST %', 'HSN', 'Available', 'Price']
const EXTRA = ['ID', 'Group', 'Extra', 'Veg', 'Available', 'Price']
const yes = (b: boolean) => (b ? 'Yes' : 'No')

export async function menuToExcel(db: Tx): Promise<Buffer> {
  const menu = await getMenu(db)
  const sizes = menu.sizes
  const bySize = (prices: Record<string, number>) => sizes.map((s) => cell(prices[s.id] === undefined ? null : prices[s.id] / 100, '0.00'))
  const products: XRow[] = menu.products.filter((p) => !p.isCombo).map((p) => {
    const c = menu.categories.find((x) => x.id === p.categoryId)
    const parent = menu.categories.find((x) => x.id === c?.parentId)
    return [
      cell(p.id), cell(parent?.name ?? c?.name), cell(parent ? c?.name : ''), cell(p.name), cell(p.description), cell(p.code), cell(yes(p.isVeg)), cell(p.gstBps === null ? null : p.gstBps / 100),
      cell(p.hsn), cell(yes(p.available)), cell(p.price === null ? null : p.price / 100, '0.00'), ...bySize(p.prices),
    ]
  })
  const extras: XRow[] = menu.groups.flatMap((g) => g.modifiers.map((m) => [cell(m.id), cell(g.name), cell(m.name), cell(yes(m.isVeg)), cell(yes(m.available)), cell(m.price / 100, '0.00'), ...bySize(m.prices)]))
  const width = (names: string[]) => names.map((x) => ({ width: ['Product', 'Description', 'Extra', 'Category', 'Subcategory', 'Group'].includes(x) ? 26 : 12 }))
  const names = sizes.map((s) => s.name)
  return writeExcel([
    { sheet: 'Products', data: [head([...PRODUCT, ...names]), ...products], columns: width([...PRODUCT, ...names]), stickyRowsCount: 1 },
    { sheet: 'Extras', data: [head([...EXTRA, ...names]), ...extras], columns: width([...EXTRA, ...names]), stickyRowsCount: 1 },
  ]).toBuffer()
}

export type ImportResult = { added: number; changed: number; newCategories: string[]; newSizes: string[] }

/**
 * Add or update menu items from a sheet in the same layout as the export. Rows
 * with an ID update that item; rows without one are matched by name. Items that
 * are missing from the sheet are left alone. Every problem is listed at once.
 */
export async function importMenu(tx: Tx, file: Buffer): Promise<ImportResult> {
  let sheets: { sheet: string; data: unknown[][] }[]
  try {
    sheets = (await readExcel(file)) as unknown as typeof sheets
  } catch {
    throw new AppError(400, 'BAD_FILE', 'This is not an Excel (.xlsx) file.')
  }
  const problems: string[] = []
  const result: ImportResult = { added: 0, changed: 0, newCategories: [], newSizes: [] }
  const menu = await getMenu(tx, true)

  const parse = (name: string, known: string[], required: string[]) => {
    const rows = sheets.find((s) => s.sheet.trim().toLowerCase() === name.toLowerCase())?.data ?? []
    const header = (rows[0] ?? []).map((h) => String(h ?? '').trim())
    if (!rows.length) return { rows: [], sizeNames: [] as string[] }
    for (const r of required) if (!header.includes(r)) throw new AppError(400, 'BAD_FILE', `The ${name} sheet has no "${r}" column.`)
    const at = (row: unknown[], col: string) => {
      const v = row[header.indexOf(col)]
      return v === null || v === undefined ? '' : String(v).trim()
    }
    return {
      sizeNames: header.filter((h) => h && !known.includes(h)),
      rows: rows.slice(1).map((row, i) => ({ where: `${name} row ${i + 2}`, get: (c: string) => at(row, c) })).filter((r) => known.some((c) => r.get(c))),
    }
  }
  const money = (v: string, where: string): number | null => {
    if (!v) return null
    const x = Number(v.replace(/[₹,\s]/g, ''))
    if (Number.isFinite(x) && x >= 0 && x <= 100000) return Math.round(x * 100)
    problems.push(`${where}: "${v}" is not a price`)
    return null
  }
  const bool = (v: string, where: string, fallback: boolean) => {
    if (!v) return fallback
    if (/^(yes|y|true|1|veg)$/i.test(v)) return true
    if (/^(no|n|false|0|non-veg)$/i.test(v)) return false
    problems.push(`${where}: write Yes or No, not "${v}"`)
    return fallback
  }
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

  const p = parse('Products', PRODUCT, ['Category', 'Product'])
  const x = parse('Extras', EXTRA, ['Group', 'Extra'])
  if (!p.rows.length && !x.rows.length) throw new AppError(400, 'BAD_FILE', 'No rows found. Use a sheet called "Products". Export the menu once to see the layout.')

  const sizeIds = new Map<string, number>()
  for (const name of new Set([...p.sizeNames, ...x.sizeNames])) {
    let size = menu.sizes.find((s) => same(s.name, name))
    if (!size) {
      size = await tx.size.create({ data: { name, short: name.slice(0, 2).toUpperCase(), sort: menu.sizes.length } })
      menu.sizes.push(size)
      result.newSizes.push(name)
    } else if (!size.active) await tx.size.update({ where: { id: size.id }, data: { active: true } })
    sizeIds.set(name, size.id)
  }
  const category = async (name: string, parentId: number | null): Promise<number> => {
    let c = menu.categories.find((y) => same(y.name, name) && y.parentId === parentId)
    if (!c) {
      c = await tx.category.create({ data: { name, parentId, sort: menu.categories.length } })
      menu.categories.push(c)
      result.newCategories.push(name)
    } else if (!c.active) await tx.category.update({ where: { id: c.id }, data: { active: true } })
    return c.id
  }
  type Prices = { sizeId: number; price: number }[]
  const sizePrices = (r: (typeof p.rows)[number], names: string[]): Prices =>
    names.flatMap((s) => {
      const price = money(r.get(s), r.where)
      return price === null ? [] : [{ sizeId: sizeIds.get(s)!, price }]
    })

  for (const r of p.rows) {
    const name = r.get('Product')
    if (!name || !r.get('Category')) {
      problems.push(`${r.where}: needs a product and a category`)
      continue
    }
    const sub = r.get('Subcategory')
    const top = await category(r.get('Category'), null)
    const categoryId = sub ? await category(sub, top) : top
    const idText = r.get('ID')
    const old = idText ? menu.products.find((y) => y.id === Number(idText)) : menu.products.find((y) => same(y.name, name) && y.active && !y.isCombo)
    if (idText && !old) problems.push(`${r.where}: there is no product with ID ${idText}. Clear the ID to add a new one`)
    if (old?.isCombo) problems.push(`${r.where}: ${old.name} is a combo. Change combos on the menu screen`)
    const single = money(r.get('Price'), r.where)
    const prices = sizePrices(r, p.sizeNames)
    if (single === null && !prices.length) problems.push(`${r.where}: ${name} has no price`)
    if (single !== null && prices.length) problems.push(`${r.where}: ${name} has both a single price and prices per variant`)
    const gst = r.get('GST %')
    if (gst && !(Number(gst) >= 0 && Number(gst) <= 40)) problems.push(`${r.where}: "${gst}" is not a GST rate`)
    const code = r.get('Code') || null
    if (code && menu.products.some((y) => y.code && same(y.code, code) && y.id !== old?.id)) problems.push(`${r.where}: code ${code} is already used`)
    if (problems.length) continue
    const data = {
      categoryId, name: name.slice(0, 60), description: r.get('Description').slice(0, 200) || (old?.description ?? ''), code, hsn: r.get('HSN') || null, price: prices.length ? null : single, gstBps: gst ? Math.round(Number(gst) * 100) : null,
      isVeg: bool(r.get('Veg'), r.where, old?.isVeg ?? true), available: bool(r.get('Available'), r.where, old?.available ?? true), active: true,
    }
    if (old) await tx.productPrice.deleteMany({ where: { productId: old.id } })
    const saved = old
      ? await tx.product.update({ where: { id: old.id }, data: { ...data, prices: { create: prices } } })
      : await tx.product.create({ data: { ...data, sort: menu.products.length, prices: { create: prices } } })
    if (!old) menu.products.push({ ...saved, prices: {}, groupIds: [], slots: [] })
    result[old ? 'changed' : 'added']++
  }

  for (const r of x.rows) {
    const [groupName, name] = [r.get('Group'), r.get('Extra')]
    if (!groupName || !name) {
      problems.push(`${r.where}: needs a group and an extra`)
      continue
    }
    const idText = r.get('ID')
    const all = menu.groups.flatMap((g) => g.modifiers)
    let group = menu.groups.find((g) => same(g.name, groupName) && g.active)
    const old = idText ? all.find((m) => m.id === Number(idText)) : group?.modifiers.find((m) => same(m.name, name) && m.active)
    if (idText && !old) problems.push(`${r.where}: there is no extra with ID ${idText}. Clear the ID to add a new one`)
    const prices = sizePrices(r, x.sizeNames)
    const price = money(r.get('Price'), r.where) ?? prices[0]?.price ?? 0
    if (problems.length) continue
    if (!group) {
      const g = await tx.modifierGroup.create({ data: { name: groupName, sort: menu.groups.length } })
      group = { ...g, modifiers: [] }
      menu.groups.push(group)
    }
    const data = { groupId: group.id, name, price, isVeg: bool(r.get('Veg'), r.where, old?.isVeg ?? true), available: bool(r.get('Available'), r.where, old?.available ?? true), active: true }
    if (old) await tx.modifierPrice.deleteMany({ where: { modifierId: old.id } })
    if (old) await tx.modifier.update({ where: { id: old.id }, data: { ...data, prices: { create: prices } } })
    else {
      const m = await tx.modifier.create({ data: { ...data, sort: group.modifiers.length, prices: { create: prices } } })
      group.modifiers.push({ ...m, prices: {} })
    }
    result[old ? 'changed' : 'added']++
  }
  if (problems.length) throw new AppError(400, 'BAD_ROWS', `Nothing was imported. ${problems.length} problem${problems.length > 1 ? 's' : ''} in the file.`, problems.slice(0, 50))
  return result
}

const QUOTE = ['ID', 'Quote', 'Category', 'Active']
export async function quotesToExcel(db: Tx): Promise<Buffer> {
  const rows = (await db.quote.findMany({ orderBy: [{ category: 'asc' }, { id: 'asc' }] })).map((q): XRow => [cell(q.id), cell(q.text), cell(q.category), cell(yes(q.active))])
  return writeExcel([{ sheet: 'Quotes', data: [head(QUOTE), ...rows], columns: [{ width: 8 }, { width: 70 }, { width: 26 }, { width: 10 }], stickyRowsCount: 1 }]).toBuffer()
}

/** Add or update quotes. Rows with an ID change that quote, others are added unless the same words are there already. */
export async function importQuotes(tx: Tx, file: Buffer): Promise<{ added: number; changed: number; same: number }> {
  let rows: unknown[][]
  try {
    rows = ((await readExcel(file)) as unknown as { data: unknown[][] }[])[0]?.data ?? []
  } catch {
    throw new AppError(400, 'BAD_FILE', 'This is not an Excel (.xlsx) file.')
  }
  const header = (rows[0] ?? []).map((h) => String(h ?? '').trim().toLowerCase())
  if (!header.includes('quote') || !header.includes('category')) throw new AppError(400, 'BAD_FILE', 'The first row needs the columns "Quote" and "Category". Export the list once to see the layout.')
  const old = await tx.quote.findMany()
  const seen = new Set<string>()
  const result = { added: 0, changed: 0, same: 0 }
  const problems: string[] = []
  for (const [i, r] of rows.slice(1).entries()) {
    const at = (c: string) => String(r[header.indexOf(c)] ?? '').trim()
    if (!at('quote')) continue
    const t = quoteText.safeParse(at('quote'))
    const category = QUOTE_CATEGORIES.find((c) => c.toLowerCase() === at('category').toLowerCase())
    if (!t.success) problems.push(`Row ${i + 2}: ${t.error.issues[0].message}`)
    if (!category) problems.push(`Row ${i + 2}: "${at('category')}" is not one of the categories`)
    if (!t.success || !category || seen.has(t.data.toLowerCase())) continue
    seen.add(t.data.toLowerCase())
    const data = { text: t.data, category, active: !/^(no|n|false|0)$/i.test(at('active')) }
    const same = old.find((q) => q.text.toLowerCase() === t.data.toLowerCase())
    const target = old.find((q) => String(q.id) === at('id')) ?? same
    if (same && target && same.id !== target.id) problems.push(`Row ${i + 2}: this quote is already in the list as number ${same.id}`)
    else if (!target) (await tx.quote.create({ data }), result.added++)
    else if (target.text === data.text && target.category === data.category && target.active === data.active) result.same++
    else (await tx.quote.update({ where: { id: target.id }, data }), result.changed++)
  }
  if (problems.length) throw new AppError(400, 'BAD_ROWS', `Nothing was imported. ${problems.slice(0, 8).join('. ')}${problems.length > 8 ? `. And ${problems.length - 8} more` : ''}.`)
  return result
}
