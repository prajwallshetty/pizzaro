import { z } from 'zod'
import { EDITABLE_ROLES, hasPage, PERM_IDS } from './perms'
import { QUOTE_CATEGORIES } from './quotes'

const text = (max: number) => z.string().trim().max(max)
const prefix = (max: number) => text(max).regex(/^[A-Za-z0-9]+$/, `Prefixes use 1 to ${max} letters or numbers`)

export const GSTIN = /^(\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z])?$/

export const settingsSchema = z.object({
  shop: z.object({
    logo: z.string().regex(/^(\/api\/images\/[0-9a-f]{32})?$/),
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
  kot: z.object({ title: text(30), showCustomer: z.boolean(), quickNotes: z.array(text(40).min(1)).max(20) }),
  cancelSlip: z.object({ title: text(30).min(1, 'The cancellation slip needs a title'), footer: text(200), autoPrint: z.boolean() }),
  refundSlip: z.object({ title: text(30).min(1, 'The refund receipt needs a title'), footer: text(200), signature: z.boolean(), autoPrint: z.boolean() }),
  payments: z
    .array(z.object({ id: z.string().regex(/^[a-z0-9_]{1,20}$/), label: text(20).min(1, 'Every payment method needs a name'), active: z.boolean() }))
    .max(12)
    .refine((m) => m.some((x) => x.id === 'cash' && x.active), 'Cash cannot be switched off')
    .refine((m) => new Set(m.map((x) => x.id)).size === m.length, 'Two payment methods are the same'),
  pos: z.object({
    /** When ingredients leave the stock. */
    stockWhen: z.enum(['bill', 'kitchen']),
    printDayReport: z.boolean(),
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
  whatsapp: z.object({
    enabled: z.boolean(),
    countryCode: text(4).regex(/^[1-9]\d{0,3}$/, 'The country code is 1 to 4 digits, like 91'),
    template: text(1500).min(1, 'The WhatsApp message is empty'),
    /** Where customers can reach this program or its cloud copy. Empty: messages carry no link. */
    publicUrl: text(200).regex(/^(https:\/\/[^\s/?#]+)?$/, 'The public address looks like https://bills.example.com'),
    /** 0: links do not expire. */
    linkDays: z.number().int().min(0).max(3650),
  }),
  /** A QR code at the end of the bill. It uses the public address above. */
  feedback: z.object({ enabled: z.boolean(), caption: text(80) }),
  quotes: z.object({
    enabled: z.boolean(),
    categories: z.array(z.enum(QUOTE_CATEGORIES)),
    /** Print this one on every bill instead of a random one. */
    defaultId: z.number().int().positive().nullable(),
    onKot: z.boolean(),
  }),
  comp: z.object({
    reasons: z.array(text(40).min(1)).min(1, 'Keep at least one reason for complimentary bills').max(30).refine((r) => new Set(r.map((x) => x.toLowerCase())).size === r.length, 'Two complimentary reasons are the same'),
    /** Where the cost goes in the accounts: an expense of its own, or left with the ingredients used. */
    ledger: z.enum(['expense', 'cogs']),
  }),
  accounts: z.object({ lockedUntil: z.string().regex(/^(\d{4}-\d\d-\d\d)?$/) }),
  backup: z.object({
    keepDays: z.number().int().min(7).max(365),
    /** A second place for every backup, such as a USB drive. */
    folder: text(200),
  }),
  permissions: z
    .partialRecord(z.enum(EDITABLE_ROLES), z.array(z.enum(PERM_IDS as [string, ...string[]])))
    .refine((r) => Object.values(r).every((p) => hasPage(p)), 'Every role needs at least one screen'),
})
export type Settings = z.infer<typeof settingsSchema>

export const DEFAULT_SETTINGS: Settings = {
  shop: { logo: '', name: 'My restaurant', address: '', phone: '', gstin: '', fssai: '' },
  tax: { enabled: true, defaultBps: 500, inclusive: false, roundOff: true },
  numbering: { orderPrefix: '', invoicePrefix: 'INV', refundPrefix: 'CN', dayStartHour: 4, yearStartMonth: 4 },
  receipt: { template: 'standard', showLogo: true, header: '', footer: 'Thank you for choosing us!\nCome hungry. Leave happy.', autoPrint: true },
  kot: { title: '', showCustomer: true, quickNotes: ['Less spicy', 'Extra spicy', 'No onion', 'No garlic', 'Pack separately'] },
  cancelSlip: { title: 'BILL CANCELLED', footer: '', autoPrint: true },
  refundSlip: { title: 'CREDIT NOTE (REFUND)', footer: '', signature: true, autoPrint: true },
  payments: [{ id: 'cash', label: 'Cash', active: true }, { id: 'upi', label: 'UPI', active: true }, { id: 'card', label: 'Card', active: true }, { id: 'other', label: 'Other', active: true }, { id: 'credit', label: 'Pay later', active: false }],
  pos: {
    stockWhen: 'bill',
    printDayReport: true,
    defaultType: 'takeaway',
    tables: [],
    cashierMaxDiscountBps: 1000,
    cancelReasons: ['Customer changed their mind', 'Wrong item entered', 'Item not available', 'Too long to wait'],
    expenseCategories: ['Ingredients', 'Gas', 'Electricity', 'Rent', 'Salaries', 'Repairs', 'Packaging', 'Transport', 'Other'],
  },
  loyalty: { enabled: false, earnPer100: 5, pointValue: 25, minRedeem: 50 },
  whatsapp: {
    enabled: true, countryCode: '91', publicUrl: '', linkDays: 30,
    template: `Hello {customer_name}! 👋

Thank you for visiting {shop_name}! Your order is complete.

Invoice No: {invoice_number}
Order Total: ₹{total_amount}
Payment: {payment_method}

Your bill: {invoice_link}

Today's vibe: "{quote}"

Hope to see you again soon!
Thank you for choosing {shop_name}.`,
  },
  feedback: { enabled: true, caption: 'How was your food and service?\nScan to rate your visit' },
  quotes: { enabled: true, categories: [...QUOTE_CATEGORIES], defaultId: null, onKot: false },
  comp: { reasons: ['Family', 'Friends', 'Owner', 'Management', 'Staff meal', 'Guest / VIP', 'Promotional', 'Marketing', 'Customer goodwill', 'Other'], ledger: 'expense' },
  accounts: { lockedUntil: '' },
  backup: { keepDays: 30, folder: '' },
  permissions: {},
}

/** Fill in anything a saved copy does not have yet, e.g. after an update. */
export function withDefaults(saved: unknown): Settings {
  const s = (saved ?? {}) as Record<string, object>
  const all = Object.fromEntries(
    Object.entries(DEFAULT_SETTINGS).map(([k, d]) => [k, Array.isArray(d) ? (s[k] ?? d) : { ...d, ...s[k] }]),
  ) as unknown as Settings
  if (!all.payments.some((m) => m.id === 'credit')) all.payments = [...all.payments, DEFAULT_SETTINGS.payments.at(-1)!]
  return all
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
    /** The print computer it is attached to. */
    deviceId: z.number().int().positive().nullable().default(null),
  })
  .superRefine((p, ctx) => {
    const need = { network: p.host, usb: p.device, system: p.systemName, file: 'ok' }[p.type]
    if (!need) ctx.addIssue({ code: 'custom', message: 'Fill in how the printer is connected' })
  })
export type PrinterInput = z.infer<typeof printerSchema>
