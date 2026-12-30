import { rupees } from '../../pricing'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { AppError } from '../../errors'
import { listPrinters } from '../../print/transport'
import { can, home, permsOf } from '../../perms'
import { DEFAULT_SETTINGS, printerSchema, settingsSchema } from '../../settings'
import { formatWhen } from '../../time'
import { ROLES, type Role } from '../../types'
import { addDevice, hashPin, login, logout, pinMatches, startSession } from '../auth'
import { addDevice as addAgent, askScan, foundByAgents, overview, revokeDevice } from '../agents'
import { isOnline, trusted } from '../device'
import { backupNow, listBackups } from '../backup'
import { audit, getSettings, inTx, isUniqueError, type Tx } from '../db'
import { enqueue } from '../jobs'
import { getMenu } from '../menu'
import { logError, recentErrors } from '../log'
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

const APPROVALS = ['bill.cancel', 'bill.refund', 'bill.free', 'discount.any'] as const
/** Approvals are by PIN alone, so two people who can approve must not share one. */
async function checkPinFree(tx: Tx, role: Role, value: string, except: number | null) {
  const { permissions } = await getSettings(tx)
  const approves = (r: Role) => APPROVALS.some((p) => can({ perms: permsOf(r, permissions) }, p))
  if (!approves(role)) return
  for (const u of await tx.user.findMany({ where: { active: true } }))
    if (u.id !== except && approves(u.role) && (await pinMatches(u.pinHash, value))) throw new AppError(409, 'PIN_USED', 'Choose a different PIN.')
}

export const admin = {
  'auth.login': query('public', z.object({ userId: id, pin: z.string().max(12), key: z.string().max(200) }), async ({ db, input }) => {
    const u = await login(db, input.userId, input.pin, input.key)
    return { home: home(u) }
  }),
  'auth.cloudLogin': query('public', z.object({ name: z.string().max(40), pin: z.string().max(12), key: z.string().max(200) }), async ({ db, input }) => {
    const u = await db.user.findFirst({ where: { name: { equals: input.name.trim(), mode: 'insensitive' }, active: true } })
    return { home: home(await login(db, u?.id ?? 0, input.pin, input.key)) }
  }),
  'auth.device': query('public', z.object({ key: z.string().max(200) }), async ({ db, input }) => addDevice(db, input.key)),
  'auth.logout': query('public', none, async ({ db }) => logout(db)),
  'setup.run': command('public', z.object({ shopName: text(60).min(1, 'Enter the shop name'), address: text(200), phone: text(40), gstin: settingsSchema.shape.shop.shape.gstin, name: text(40).min(1, 'Enter your name'), pin }), async ({ db, input: x }) =>
    inTx(db, async (tx) => {
      if (!(await trusted())) throw new AppError(403, 'NEW_DEVICE', 'Add this device with the access key first.')
      // Only ever works on an empty system, even if two people press the button at once.
      await tx.$executeRaw`LOCK TABLE "User" IN EXCLUSIVE MODE`
      if (await tx.user.count()) throw new AppError(409, 'DONE', 'This shop is already set up. Sign in instead.')
      const user = await tx.user.create({ data: { name: x.name, role: 'super_admin', pinHash: await hashPin(x.pin) } })
      const s = structuredClone(DEFAULT_SETTINGS)
      Object.assign(s.shop, { name: x.shopName, address: x.address, phone: x.phone, gstin: x.gstin })
      s.tax.enabled = !!x.gstin
      await tx.setting.upsert({ where: { id: 'settings' }, create: { id: 'settings', value: s }, update: { value: s } })
      await tx.location.create({ data: { name: 'Kitchen', isDefault: true } })
      await tx.setting.create({ data: { id: 'outlet', value: randomUUID() } })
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
    if (x.id === user.id && (x.role !== user.role || !x.active)) throw new AppError(409, 'SELF', 'You cannot change your own role or switch yourself off.')
    const top = (r: Role | undefined) => r === 'super_admin' || r === 'owner'
    const before = x.id ? await db.user.findUniqueOrThrow({ where: { id: x.id } }) : null
    if (user.role !== 'super_admin' && x.id !== user.id && (top(x.role) || top(before?.role))) throw new AppError(403, 'FORBIDDEN', 'Only a super admin can add or change owners and super admins.')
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
      if (user.role !== 'super_admin' && JSON.stringify(old.permissions) !== JSON.stringify(input.permissions)) throw new AppError(403, 'FORBIDDEN', 'Only a super admin can change what the roles may do.')
      // A method that was used stays known, so old bills keep their label.
      input.payments.push(...old.payments.filter((m) => !input.payments.some((x) => x.id === m.id)).map((m) => ({ ...m, active: false })))
      await tx.setting.upsert({ where: { id: 'settings' }, create: { id: 'settings', value: input }, update: { value: input } })
      const parts = (Object.keys(input) as (keyof typeof input)[]).filter((k) => JSON.stringify(old[k]) !== JSON.stringify(input[k]))
      if (parts.length) await audit(tx, user, 'settings.save', `Settings changed: ${parts.join(', ')}`, { detail: { before: Object.fromEntries(parts.map((k) => [k, old[k]])) } })
    }),
  ),
  /** The shop's logo for the bill printer: already black and white, made by the browser from the uploaded picture. */
  'settings.logo': command('settings', z.object({ width: z.literal(384), height: z.number().int().min(8).max(400), bits: z.string().max(30_000).regex(/^[A-Za-z0-9+/]+=*$/) }).nullable(), async ({ db, input }) => {
    if (!input) return void (await db.setting.deleteMany({ where: { id: 'logo' } }))
    if (Buffer.from(input.bits, 'base64').length !== (input.width / 8) * input.height) throw new AppError(400, 'BAD_FILE', 'The logo could not be read.')
    await db.setting.upsert({ where: { id: 'logo' }, create: { id: 'logo', value: input }, update: { value: input } })
  }),
  'logins.list': query('audit', none, async ({ db }) =>
    (await db.auditLog.findMany({ where: { action: { in: ['login.ok', 'login.failed', 'login.out'] } }, orderBy: { id: 'desc' }, take: 30 })).map((l) => {
      const d = l.detail as { device?: string; address?: string } | null
      return { id: l.id, when: formatWhen(l.at), name: l.userName, action: l.action as 'login.ok' | 'login.failed' | 'login.out', device: d?.device ?? '', address: d?.address ?? '' }
    }),
  ),
  'backup.now': command('settings', none, async ({ db, user }) => {
    if (process.env.VERCEL) throw new AppError(409, 'NO_DISK', 'On Vercel, backups are made by your database provider. Switch them on there.')
    await backupNow(process.env.DATABASE_URL!, (await getSettings(db)).backup)
    await audit(db, user, 'backup', 'Backup made by hand')
  }),
  /** Something broke in a browser: keep it with the server's own errors. */
  'system.report': query('any', z.object({ where: z.string().max(200), error: z.string().max(2000) }), async ({ input, user }) => logError(`screen ${input.where} (${user.name})`, input.error)),
  'system.status': query('settings', none, async ({ db }) => {
    const last = await db.setting.findUnique({ where: { id: 'cloud_last_sync' } })
    const { backup } = await getSettings(db)
    return { errors: recentErrors(), backups: listBackups(backup), cloud: !!process.env.CLOUD_DATABASE_URL, lastSync: last ? formatWhen(Number(last.value)) : null, waiting: await db.syncOutbox.count() }
  }),

  'printers.list': query('settings', none, async ({ db }) => db.printer.findMany({ orderBy: { id: 'asc' } })),
  // Online, the server cannot see any printer: the agents say what they can see.
  'printers.detect': query('settings', none, async ({ db }) => ({ ...(isOnline() ? { system: [], usb: [], platform: 'win32' } : await listPrinters()), online: isOnline(), agents: await foundByAgents(db) })),
  'printers.scan': command('settings', none, async ({ db }) => askScan(db)),
  'devices.overview': query('settings', none, async ({ db }) => ({ ...(await overview(db)), online: isOnline() })),
  'devices.add': command('settings', z.object({ name: text(40).min(1, 'Enter a name') }), async ({ db, input, user }) => {
    const d = await addAgent(db, input.name)
    await audit(db, user, 'device.add', `Print computer ${input.name} added`)
    return d
  }),
  'devices.revoke': command('settings', z.object({ id }), async ({ db, input, user }) => {
    await revokeDevice(db, input.id)
    await audit(db, user, 'device.revoke', `Print computer ${input.id} removed`)
  }),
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
  'menu.available': command('menu.sellout', z.object({ kind: z.enum(['product', 'modifier', 'category']), id, available: z.boolean() }), async ({ db, input: x, user }) => {
    const change = { where: { id: x.id }, data: { available: x.available } }
    const { name } = x.kind === 'product' ? await db.product.update(change) : x.kind === 'modifier' ? await db.modifier.update(change) : await db.category.update(change)
    await audit(db, user, 'menu.available', x.kind === 'category' ? `Everything in ${name} switched ${x.available ? 'on' : 'off'}` : `${name} ${x.available ? 'is available again' : 'sold out'}`)
  }),
  'menu.saveSize': command('menu.edit', z.object({ id: id.nullable(), name: text(30).min(1, 'Enter a name'), short: text(4).min(1, 'Enter a short name'), sort, active: z.boolean() }), async ({ db, input: { id: sid, ...data } }) => {
    return { id: (sid ? await db.size.update({ where: { id: sid }, data }) : await db.size.create({ data })).id }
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
      id: id.nullable(), categoryId: id, name: text(60).min(1, 'Enter a name'), description: text(200).default(''), code: text(12).nullable().transform((v) => v || null),
      image: z.string().regex(/^\/api\/images\/[0-9a-f]{32}$/).nullable(),
      isVeg: z.boolean(), isCombo: z.boolean(), price: money.nullable(), prices, gstBps: z.number().int().min(0).max(4000).nullable(), hsn: text(8).nullable().transform((v) => v || null),
      printerId: id.nullable(), available: z.boolean(), active: z.boolean(), sort, groupIds: z.array(id).max(20),
      slots: z.array(z.object({ name: text(30).min(1, 'Name each choice in the combo'), options: z.array(z.object({ productId: id, sizeId: id.nullable(), extra: money })).min(1, 'Each choice needs at least one item').max(60) })).max(10),
    }),
    async ({ db, input: { id: pid, prices: bySize, groupIds, slots, ...data }, user }) => {
      if (data.price === null && !Object.keys(bySize).length) throw new AppError(400, 'PRICE', 'Enter a price.')
      if (data.isCombo && (!slots.length || data.price === null)) throw new AppError(400, 'COMBO', 'A combo needs a price and at least one choice.')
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
          if (pid) await tx.product.update({ where: { id: pid }, data: { ...data, ...links } })
          else await tx.product.create({ data: { ...data, ...links } })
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
  /** With codes and use so far, for the people who manage them. */
  'menu.offers': query('menu.edit', none, async ({ db }) => {
    const used = await db.order.groupBy({ by: ['offerId'], where: { status: 'confirmed', offerId: { not: null } }, _count: true, _sum: { billDiscount: true } })
    return (await db.offer.findMany({ where: { active: true }, orderBy: [{ sort: 'asc' }, { id: 'asc' }] })).map((o) => {
      const u = used.find((x) => x.offerId === o.id)
      return { ...o, used: u?._count ?? 0, given: u?._sum.billDiscount ?? 0 }
    })
  }),
  'menu.saveOffer': command(
    'menu.edit',
    z.object({
      id: id.nullable(), name: text(40).min(1, 'Enter a name'), isPercent: z.boolean(), value: money.min(1, 'Enter the discount'), minBill: money, maxDiscount: money.nullable(),
      startsOn: day, endsOn: day, days: z.array(z.number().int().min(0).max(6)).max(7), active: z.boolean(), sort,
      code: z.string().trim().toUpperCase().regex(/^([A-Z0-9]{3,20})?$/, 'A coupon code has 3 to 20 letters and numbers').nullable().default(null).transform((v) => v || null),
      maxUses: z.number().int().min(1).max(1_000_000).nullable().default(null), maxPerCustomer: z.number().int().min(1).max(1000).nullable().default(null),
      birthdayDays: z.number().int().min(0).max(31).nullable().default(null),
    }).refine((o) => !o.isPercent || o.value <= 10000, 'More than 100% is not possible'),
    async ({ db, input: { id: oid, ...data }, user }) => {
      try {
        if (oid) await db.offer.update({ where: { id: oid }, data })
        else await db.offer.create({ data })
      } catch (e) {
        if (isUniqueError(e)) throw new AppError(409, 'TAKEN', 'Another offer already uses this code.')
        throw e
      }
      await audit(db, user, 'menu.offer', `Offer "${data.name}" ${oid ? 'changed' : 'added'}`)
    },
  ),
}
