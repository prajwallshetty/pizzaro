import { z } from 'zod'

const text = (max: number) => z.string().trim().max(max)
const prefix = (max: number) => text(max).regex(/^[A-Za-z0-9]+$/, `Prefixes use 1 to ${max} letters or numbers`)

export const GSTIN = /^(\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z])?$/

export const settingsSchema = z.object({
  shop: z.object({
    name: text(60).min(1, 'Business name is required'),
    address: text(200),
    phone: text(40),
    gstin: text(15).toUpperCase().regex(GSTIN, 'GSTIN must be 15 characters, like 29ABCDE1234F1Z5'),
    fssai: text(14).regex(/^(\d{14})?$/, 'FSSAI licence number must be 14 digits'),
  }),
  tax: z.object({
    enabled: z.boolean(),
    defaultBps: z.number().int().min(0).max(4000),
    inclusive: z.boolean(),
    roundOff: z.boolean(),
  }),
  numbering: z.object({
    orderPrefix: text(6).regex(/^[A-Za-z0-9/-]*$/, 'Order prefix can use letters, numbers, - and /'),
    // GST allows 16 characters at most: 3 + "26-27" + 6 digits + 2 slashes.
    invoicePrefix: prefix(3),
    refundPrefix: prefix(3),
    dayStartHour: z.number().int().min(0).max(8),
    yearStartMonth: z.number().int().min(1).max(12),
  }),
  receipt: z.object({
    template: z.enum(['standard', 'compact', 'detailed']),
    showLogo: z.boolean(),
    header: text(120),
    footer: text(200),
    autoPrint: z.boolean(),
  }),
  kot: z.object({ showPrices: z.boolean() }),
  pos: z.object({
    halfRule: z.enum(['higher', 'average']),
    defaultType: z.enum(['dine_in', 'takeaway', 'pickup', 'delivery']),
    tables: z.array(text(12).min(1)).max(100),
    cashierMaxDiscountBps: z.number().int().min(0).max(10000),
    cancelReasons: z.array(text(60).min(1)).max(12),
    expenseCategories: z.array(text(40).min(1)).min(1).max(30),
  }),
  loyalty: z.object({
    enabled: z.boolean(),
    earnPer100: z.number().int().min(0).max(100),
    pointValue: z.number().int().min(1).max(10000),
    minRedeem: z.number().int().min(1).max(100000),
  }),
})
export type Settings = z.infer<typeof settingsSchema>

export const DEFAULT_SETTINGS: Settings = {
  shop: { name: 'Pizzaro', address: '', phone: '', gstin: '', fssai: '' },
  tax: { enabled: true, defaultBps: 500, inclusive: false, roundOff: true },
  numbering: { orderPrefix: '', invoicePrefix: 'PZ', refundPrefix: 'CN', dayStartHour: 4, yearStartMonth: 4 },
  receipt: { template: 'standard', showLogo: true, header: '', footer: 'Thank you! Visit again.', autoPrint: true },
  kot: { showPrices: false },
  pos: {
    halfRule: 'higher',
    defaultType: 'takeaway',
    tables: [],
    cashierMaxDiscountBps: 1000,
    cancelReasons: ['Customer changed their mind', 'Wrong item entered', 'Item not available', 'Too long to wait'],
    expenseCategories: ['Ingredients', 'Gas', 'Electricity', 'Rent', 'Salaries', 'Repairs', 'Packaging', 'Transport', 'Other'],
  },
  loyalty: { enabled: false, earnPer100: 5, pointValue: 25, minRedeem: 50 },
}

/** Fill in anything a saved copy does not have yet, e.g. after an update. */
export function withDefaults(saved: unknown): Settings {
  const s = (saved ?? {}) as Record<string, object>
  return Object.fromEntries(
    Object.entries(DEFAULT_SETTINGS).map(([k, d]) => [k, { ...d, ...s[k] }]),
  ) as unknown as Settings
}

export const printerSchema = z
  .object({
    id: z.number().int().positive().nullable(),
    name: text(40).min(1, 'Give the printer a name'),
    use: z.enum(['kitchen', 'receipt']),
    type: z.enum(['network', 'system', 'usb', 'file']),
    host: text(253).regex(/^[A-Za-z0-9.:-]*$/, 'Enter the printer IP address, for example 192.168.1.50'),
    port: z.number().int().min(1).max(65535),
    // Only real printer devices: this path is written to.
    device: text(40).regex(/^(\/dev\/(usb\/)?lp\d{1,2})?$/, 'Device must look like /dev/usb/lp0'),
    systemName: text(120).regex(/^([^-\s"'`$\x00-\x1f][^"`$\x00-\x1f]*)?$/, 'Choose a printer from the list'),
    columns: z.union([z.literal(32), z.literal(42), z.literal(48)]),
    checkStatus: z.boolean(),
    itemWise: z.boolean(),
    isDefault: z.boolean(),
    active: z.boolean(),
  })
  .superRefine((p, ctx) => {
    const need = { network: p.host, usb: p.device, system: p.systemName, file: 'ok' }[p.type]
    if (!need) ctx.addIssue({ code: 'custom', message: 'Fill in how the printer is connected' })
  })
export type PrinterInput = z.infer<typeof printerSchema>
