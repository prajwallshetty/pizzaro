import { rupees } from '../../pricing'
import { z } from 'zod'
import { AppError } from '../../errors'
import { listPrinters } from '../../print/transport'
import { can } from '../../perms'
import { DEFAULT_SETTINGS, printerSchema, settingsSchema } from '../../settings'
import { formatWhen } from '../../time'
import { ROLES, type Role } from '../../types'
import { hashPin, login, logout, pinMatches, startSession } from '../auth'
import { audit, getSettings, inTx, isUniqueError, type Tx } from '../db'
import { enqueue } from '../jobs'
import { getMenu } from '../menu'
import { addStarterMenu } from '../starter'
import { command, query } from './define'

const id = z.number().int().positive()
const text = (n: number) => z.string().trim().max(n)
const money = z.number().int().min(0).max(1_00_000_00)
const none = z.object({})
const pin = z.string().regex(/^\d{4,8}$/, 'The PIN must be 4 to 8 digits')
const sort = z.number().int().min(0).max(9999)
const prices = z.record(z.string().regex(/^\d+$/), money)
const priceRows = (p: Record<string, number>) => Object.entries(p).map(([sizeId, price]) => ({ sizeId: Number(sizeId), price }))
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/).nullable()

/** Approvals are by PIN alone, so two people who can approve must not share one. */
async function checkPinFree(tx: Tx, role: Role, value: string, except: number | null) {
  if (!can(role, 'bill.cancel')) return
  for (const u of await tx.user.findMany({ where: { active: true } }))
    if (u.id !== except && can(u.role, 'bill.cancel') && (await pinMatches(u.pinHash, value))) throw new AppError(409, 'PIN_USED', 'Choose a different PIN.')
}

export const admin = {
  'auth.login': query('public', z.object({ userId: id, pin: z.string().max(12), key: z.string().max(200) }), async ({ db, input }) => {
    const u = await login(db, input.userId, input.pin, input.key)
    return { role: u.role }
  }),
  'auth.cloudLogin': query('public', z.object({ name: z.string().max(40), pin: z.string().max(12), key: z.string().max(200) }), async ({ db, input }) => {
    const u = await db.user.findFirst({ where: { name: { equals: input.name.trim(), mode: 'insensitive' }, active: true } })
    return { role: (await login(db, u?.id ?? 0, input.pin, input.key)).role }
  }),
  'auth.logout': query('public', none, async ({ db }) => logout(db)),
  'setup.run': command('public', z.object({ shopName: text(60).min(1, 'Enter the shop name'), address: text(200), phone: text(40), gstin: settingsSchema.shape.shop.shape.gstin, name: text(40).min(1, 'Enter your name'), pin, starterMenu: z.boolean() }), async ({ db, input: x }) =>
    inTx(db, async (tx) => {
      // Only ever works on an empty system, even if two people press the button at once.
      await tx.$executeRaw`LOCK TABLE "User" IN EXCLUSIVE MODE`
      if (await tx.user.count()) throw new AppError(409, 'DONE', 'This shop is already set up. Sign in instead.')
      const user = await tx.user.create({ data: { name: x.name, role: 'admin', pinHash: await hashPin(x.pin) } })
      const s = structuredClone(DEFAULT_SETTINGS)
      Object.assign(s.shop, { name: x.shopName, address: x.address, phone: x.phone, gstin: x.gstin })
      s.tax.enabled = !!x.gstin
      await tx.setting.upsert({ where: { id: 'settings' }, create: { id: 'settings', value: s }, update: { value: s } })
      await tx.location.create({ data: { name: 'Kitchen', isDefault: true } })
      if (x.starterMenu) await addStarterMenu(tx)
      await audit(tx, user, 'setup', `Shop set up by ${user.name}`)
      await startSession(tx, user.id)
    }),
  ),
  'auth.changePin': command('any', z.object({ old: z.string().max(12), pin }), async ({ db, input, user }) => {
    const me = await db.user.findUniqueOrThrow({ where: { id: user.id } })
    if (!(await pinMatches(me.pinHash, input.old))) throw new AppError(401, 'WRONG_PIN', 'The current PIN is wrong.')
    await checkPinFree(db, user.role, input.pin, user.id)
    await db.user.update({ where: { id: user.id }, data: { pinHash: await hashPin(input.pin) } })
    await audit(db, user, 'staff.pin', `${user.name} changed their PIN`)
  }),

  'staff.list': query('staff', none, async ({ db }) => db.user.findMany({ select: { id: true, name: true, role: true, active: true }, orderBy: { id: 'asc' } })),
  'staff.save': command('staff', z.object({ id: id.nullable(), name: text(40).min(1, 'Enter a name'), role: z.enum(ROLES as [Role, ...Role[]]), active: z.boolean(), pin: pin.nullable() }), async ({ db, input: x, user }) => {
    if (!x.id && !x.pin) throw new AppError(400, 'PIN', 'Choose a PIN.')
    if (x.id === user.id && (x.role !== 'admin' || !x.active)) throw new AppError(409, 'SELF', 'You cannot remove your own admin access.')
    try {
      await inTx(db, async (tx) => {
        if (x.pin) await checkPinFree(tx, x.role, x.pin, x.id)
        const data = { name: x.name, role: x.role, active: x.active, ...(x.pin && { pinHash: await hashPin(x.pin) }) }
        const old = x.id ? await tx.user.findUniqueOrThrow({ where: { id: x.id } }) : null
        if (old) await tx.user.update({ where: { id: old.id }, data })
        else await tx.user.create({ data: { ...data, pinHash: data.pinHash! } })
        if (old && (x.pin || !x.active) && old.id !== user.id) await tx.session.deleteMany({ where: { userId: old.id } })
        await audit(tx, user, 'staff.save', `${x.name}: ${old ? 'changed' : 'added'} (${x.role}${x.active ? '' : ', switched off'}${old && x.pin ? ', new PIN' : ''})`)
      })
    } catch (e) {
      if (isUniqueError(e)) throw new AppError(409, 'TAKEN', 'Someone already has this name.')
      throw e
    }
  }),
  'audit.list': query('audit', z.object({ q: text(40), before: id.nullable() }), async ({ db, input }) => {
    const like = { contains: input.q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const }
    const rows = await db.auditLog.findMany({ where: { id: input.before ? { lt: input.before } : undefined, ...(input.q && { OR: [{ summary: like }, { userName: like }, { action: like }] }) }, orderBy: { id: 'desc' }, take: 100 })
    return rows.map((r) => ({ id: r.id, when: formatWhen(r.at), user: r.userName, action: r.action, summary: r.summary, orderId: r.orderId, approvedBy: (r.detail as { approvedBy?: string } | null)?.approvedBy ?? null }))
  }),

  'settings.get': query('any', none, async ({ db }) => getSettings(db)),
  'settings.save': command('settings', settingsSchema, async ({ db, input, user }) =>
    inTx(db, async (tx) => {
      const old = await getSettings(tx)
      await tx.setting.upsert({ where: { id: 'settings' }, create: { id: 'settings', value: input }, update: { value: input } })
      const parts = (Object.keys(input) as (keyof typeof input)[]).filter((k) => JSON.stringify(old[k]) !== JSON.stringify(input[k]))
      if (parts.length) await audit(tx, user, 'settings.save', `Settings changed: ${parts.join(', ')}`, { detail: { before: Object.fromEntries(parts.map((k) => [k, old[k]])) } })
    }),
  ),
  'system.status': query('settings', none, async ({ db }) => {
    const last = await db.setting.findUnique({ where: { id: 'cloud_last_sync' } })
    return { cloud: !!process.env.CLOUD_DATABASE_URL, lastSync: last ? formatWhen(Number(last.value)) : null, waiting: await db.syncOutbox.count() }
  }),

  'printers.list': query('settings', none, async ({ db }) => db.printer.findMany({ orderBy: { id: 'asc' } })),
  'printers.detect': query('settings', none, async () => listPrinters()),
  'printers.save': command('settings', printerSchema, async ({ db, input: { id: pid, ...data }, user }) =>
    inTx(db, async (tx) => {
      if (data.isDefault) await tx.printer.updateMany({ where: { use: data.use }, data: { isDefault: false } })
      const p = pid ? await tx.printer.update({ where: { id: pid }, data }) : await tx.printer.create({ data })
      await audit(tx, user, 'printer.save', `Printer ${p.name} ${pid ? 'changed' : 'added'}`)
      return p
    }),
  ),
  'printers.test': command('settings', z.object({ id }), async ({ db, input }) => enqueue(db, { kind: 'test', printerId: input.id })),

  'menu.get': query('any', z.object({ all: z.boolean() }), async ({ db, input }) => getMenu(db, input.all)),
  'menu.starter': command('menu.edit', none, async ({ db, user }) =>
    inTx(db, async (tx) => {
      if (await tx.product.count()) throw new AppError(409, 'NOT_EMPTY', 'The menu already has items.')
      await addStarterMenu(tx)
      await audit(tx, user, 'menu.starter', 'Example menu added')
    }),
  ),
  'menu.available': command('menu.sellout', z.object({ kind: z.enum(['product', 'modifier']), id, available: z.boolean() }), async ({ db, input: x, user }) => {
    const { name } = x.kind === 'product' ? await db.product.update({ where: { id: x.id }, data: { available: x.available } }) : await db.modifier.update({ where: { id: x.id }, data: { available: x.available } })
    await audit(db, user, 'menu.available', `${name} ${x.available ? 'is available again' : 'sold out'}`)
  }),
  'menu.saveSize': command('menu.edit', z.object({ id: id.nullable(), name: text(30).min(1, 'Enter a name'), short: text(4).min(1, 'Enter a short name'), sort, active: z.boolean() }), async ({ db, input: { id: sid, ...data } }) => {
    if (sid) await db.size.update({ where: { id: sid }, data })
    else await db.size.create({ data })
  }),
  'menu.saveCategory': command('menu.edit', z.object({ id: id.nullable(), name: text(40).min(1, 'Enter a name'), parentId: id.nullable(), printerId: id.nullable(), sort, active: z.boolean() }), async ({ db, input: { id: cid, ...data } }) => {
    if (data.parentId) {
      const parent = await db.category.findUniqueOrThrow({ where: { id: data.parentId } })
      if (parent.parentId || parent.id === cid || (cid && (await db.category.count({ where: { parentId: cid, active: true } })))) throw new AppError(409, 'DEPTH', 'Subcategories can only be one level deep.')
    }
    if (cid && !data.active && ((await db.product.count({ where: { categoryId: cid, active: true } })) || (await db.category.count({ where: { parentId: cid, active: true } }))))
      throw new AppError(409, 'IN_USE', 'Move or remove the products in this category first.')
    if (cid) await db.category.update({ where: { id: cid }, data })
    else await db.category.create({ data })
  }),
  'menu.saveProduct': command(
    'menu.edit',
    z.object({
      id: id.nullable(), categoryId: id, name: text(60).min(1, 'Enter a name'), code: text(12).nullable().transform((v) => v || null),
      image: z.string().regex(/^\/(menu\/[\w-]+\.svg|api\/images\/[0-9a-f]{32})$/).nullable(),
      isVeg: z.boolean(), isCombo: z.boolean(), allowHalf: z.boolean(), price: money.nullable(), prices, gstBps: z.number().int().min(0).max(4000).nullable(), hsn: text(8).nullable().transform((v) => v || null),
      printerId: id.nullable(), available: z.boolean(), active: z.boolean(), sort, groupIds: z.array(id).max(20),
      slots: z.array(z.object({ name: text(30).min(1, 'Name each choice in the combo'), options: z.array(z.object({ productId: id, sizeId: id.nullable(), extra: money })).min(1, 'Each choice needs at least one item').max(60) })).max(10),
    }),
    async ({ db, input: { id: pid, prices: bySize, groupIds, slots, ...data }, user }) => {
      if (data.price === null && !Object.keys(bySize).length) throw new AppError(400, 'PRICE', 'Enter a price.')
      if (data.isCombo && (!slots.length || data.price === null)) throw new AppError(400, 'COMBO', 'A combo needs a price and at least one choice.')
      const plain = { ...data, allowHalf: data.allowHalf && data.price === null && !data.isCombo }
      try {
        await inTx(db, async (tx) => {
          const old = pid ? await tx.product.findUniqueOrThrow({ where: { id: pid }, include: { prices: true } }) : null
          if (pid) {
            await tx.productPrice.deleteMany({ where: { productId: pid } })
            await tx.productModifierGroup.deleteMany({ where: { productId: pid } })
            await tx.comboOption.deleteMany({ where: { slot: { productId: pid } } })
            await tx.comboSlot.deleteMany({ where: { productId: pid } })
          }
          const links = {
            prices: { create: data.price === null ? priceRows(bySize) : [] },
            groups: { create: groupIds.map((groupId) => ({ groupId })) },
            slots: { create: data.isCombo ? slots.map((s, i) => ({ name: s.name, sort: i, options: { create: s.options } })) : [] },
          }
          if (pid) await tx.product.update({ where: { id: pid }, data: { ...plain, ...links } })
          else await tx.product.create({ data: { ...plain, ...links } })
          const money = (p: number | null, r: { price: number }[]) => (p !== null ? `${rupees(p)}` : r.map((x) => `${rupees(x.price)}`).join('/'))
          const [was, is] = [old && money(old.price, old.prices), money(data.price, priceRows(bySize))]
          await audit(tx, user, 'menu.product', `${data.name} ${!old ? `added at ${is}` : !data.active ? 'removed' : was !== is ? `price changed from ${was} to ${is}` : 'changed'}`)
        })
      } catch (e) {
        if (isUniqueError(e)) throw new AppError(409, 'TAKEN', 'Another product already uses this code.')
        throw e
      }
    },
  ),
  'menu.saveGroup': command(
    'menu.edit',
    z.object({
      id: id.nullable(), name: text(30).min(1, 'Enter a name'), min: z.number().int().min(0).max(20), max: z.number().int().min(1).max(40), sort, active: z.boolean(),
      modifiers: z.array(z.object({ id: id.nullable(), name: text(40).min(1, 'Every extra needs a name'), isVeg: z.boolean(), price: money, prices, available: z.boolean() })).max(100),
    }).refine((g) => g.min <= g.max, 'The minimum is more than the maximum'),
    async ({ db, input: { id: gid, modifiers, ...data }, user }) =>
      inTx(db, async (tx) => {
        const group = gid ? await tx.modifierGroup.update({ where: { id: gid }, data }) : await tx.modifierGroup.create({ data })
        const keep = modifiers.flatMap((m) => m.id ?? [])
        await tx.modifier.updateMany({ where: { groupId: group.id, id: { notIn: keep } }, data: { active: false } })
        for (const [i, { id: mid, prices: bySize, ...m }] of modifiers.entries()) {
          const row = { ...m, sort: i, prices: { create: priceRows(bySize) } }
          if (mid) {
            await tx.modifierPrice.deleteMany({ where: { modifierId: mid, modifier: { groupId: group.id } } })
            await tx.modifier.update({ where: { id: mid, groupId: group.id }, data: row })
          } else await tx.modifier.create({ data: { ...row, groupId: group.id } })
        }
        await audit(tx, user, 'menu.group', `Extras "${data.name}" ${gid ? 'changed' : 'added'}`)
      }),
  ),
  'menu.saveOffer': command(
    'menu.edit',
    z.object({
      id: id.nullable(), name: text(40).min(1, 'Enter a name'), isPercent: z.boolean(), value: money.min(1, 'Enter the discount'), minBill: money, maxDiscount: money.nullable(),
      startsOn: day, endsOn: day, days: z.array(z.number().int().min(0).max(6)).max(7), active: z.boolean(), sort,
    }).refine((o) => !o.isPercent || o.value <= 10000, 'More than 100% is not possible'),
    async ({ db, input: { id: oid, ...data }, user }) => {
      if (oid) await db.offer.update({ where: { id: oid }, data })
      else await db.offer.create({ data })
      await audit(db, user, 'menu.offer', `Offer "${data.name}" ${oid ? 'changed' : 'added'}`)
    },
  ),
}
