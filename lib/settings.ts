import { z } from 'zod'
import { kvGet, kvSet, type DB } from './db'

const text = (max: number) => z.string().trim().max(max)

export const printerSchema = z
  .object({
    type: z.enum(['none', 'network', 'usb', 'system', 'file']),
    host: text(253).regex(/^[A-Za-z0-9.:-]*$/, 'Enter the printer IP address, for example 192.168.1.50'),
    port: z.number().int().min(1).max(65535),
    // Only real printer devices: this path is written to.
    device: text(40).regex(/^(\/dev\/(usb\/)?lp\d{1,2})?$/, 'Device must look like /dev/usb/lp0'),
    systemName: text(120).regex(/^([^-\s"'`$\x00-\x1f][^"`$\x00-\x1f]*)?$/, 'Choose a printer from the list'),
    columns: z.union([z.literal(32), z.literal(42), z.literal(48)]),
    checkStatus: z.boolean(),
  })
  .superRefine((p, ctx) => {
    const need = { network: p.host, usb: p.device, system: p.systemName }[p.type as string]
    if (need === '') ctx.addIssue({ code: 'custom', message: `Fill in the ${p.type} printer details` })
  })
export type PrinterConfig = z.infer<typeof printerSchema>

export const settingsSchema = z.object({
  shop: z.object({
    name: text(60).min(1, 'Shop name is required'),
    address: text(200),
    phone: text(40),
    gstin: text(15)
      .toUpperCase()
      .regex(/^(\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z])?$/, 'GSTIN must be 15 characters, like 29ABCDE1234F1Z5'),
    fssai: text(14).regex(/^(\d{14})?$/, 'FSSAI licence number must be 14 digits'),
  }),
  tax: z.object({
    enabled: z.boolean(),
    defaultBps: z.number().int().min(0).max(4000),
    inclusive: z.boolean(),
    roundOff: z.boolean(),
  }),
  numbering: z.object({
    orderPrefix: text(6).regex(/^[A-Za-z0-9/-]*$/, 'Prefix can use letters, numbers, - and /'),
    // GST allows at most 16 characters: 3 + "26-27" + 6 digits + 2 slashes.
    invoicePrefix: text(3).regex(/^[A-Za-z0-9]+$/, 'Invoice prefix must be 1 to 3 letters or numbers'),
    dayStartHour: z.number().int().min(0).max(8),
  }),
  receipt: z.object({ header: text(120), footer: text(200), autoPrint: z.boolean() }),
  kot: z.object({ showPrices: z.boolean() }),
  printers: z.object({ kitchen: printerSchema, customer: printerSchema }),
})
export type Settings = z.infer<typeof settingsSchema>

const printer: PrinterConfig = {
  type: 'none',
  host: '',
  port: 9100,
  device: '',
  systemName: '',
  columns: 48,
  checkStatus: true,
}
export const DEFAULT_SETTINGS: Settings = {
  shop: { name: 'Pizzaro', address: '', phone: '', gstin: '', fssai: '' },
  tax: { enabled: true, defaultBps: 500, inclusive: false, roundOff: true },
  numbering: { orderPrefix: '', invoicePrefix: 'PZ', dayStartHour: 4 },
  receipt: { header: '', footer: 'Thank you! Visit again.', autoPrint: true },
  kot: { showPrices: false },
  printers: { kitchen: printer, customer: printer },
}

export function getSettings(db: DB): Settings {
  const raw = kvGet(db, 'settings')
  if (!raw) return DEFAULT_SETTINGS
  const s = JSON.parse(raw) as Partial<Settings>
  const d = DEFAULT_SETTINGS
  // Merge so settings added in a later version get their defaults.
  return {
    shop: { ...d.shop, ...s.shop },
    tax: { ...d.tax, ...s.tax },
    numbering: { ...d.numbering, ...s.numbering },
    receipt: { ...d.receipt, ...s.receipt },
    kot: { ...d.kot, ...s.kot },
    printers: {
      kitchen: { ...printer, ...s.printers?.kitchen },
      customer: { ...printer, ...s.printers?.customer },
    },
  }
}
export const saveSettings = (db: DB, s: Settings) => kvSet(db, 'settings', JSON.stringify(s))
