import type { Discount, TaxGroup } from './pricing'

export const PAYMENT_METHODS = ['cash', 'upi', 'card', 'other'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]
export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  other: 'Other',
}

export type Size = { id: number; name: string; short: string; sort: number; active: boolean }
export type Category = { id: number; name: string; sort: number; active: boolean }
/** Either sold in sizes (`prices`, keyed by size id) or at one `price`. */
export type Product = {
  id: number
  categoryId: number
  name: string
  image: string | null
  isVeg: boolean
  price: number | null
  prices: Record<string, number>
  gstBps: number | null
  customizable: boolean
  sort: number
  active: boolean
}
/** A crust (choose one) or a topping (choose many). `prices` overrides `price` for a size. */
export type Addon = {
  id: number
  kind: 'crust' | 'topping'
  name: string
  isVeg: boolean
  price: number
  prices: Record<string, number>
  sort: number
  active: boolean
}
export type Menu = { sizes: Size[]; categories: Category[]; products: Product[]; addons: Addon[] }

export type CartLine = {
  productId: number
  sizeId: number | null
  crustId: number | null
  toppingIds: number[]
  note: string
  qty: number
}

export type OrderItem = {
  id: number
  productId: number
  name: string
  size: string | null
  crust: { name: string; price: number } | null
  toppings: { name: string; price: number }[]
  note: string
  qty: number
  basePrice: number
  unitPrice: number
  lineTotal: number
  gstBps: number
}

export type ShopInfo = { name: string; address: string; phone: string; gstin: string; fssai: string }

export type Order = {
  id: number
  orderNo: string
  invoiceNo: string
  businessDate: string
  createdAt: number
  when: string
  status: 'confirmed' | 'cancelled'
  subtotal: number
  discountRule: Discount
  discount: number
  taxable: number
  cgst: number
  sgst: number
  roundOff: number
  total: number
  gstInclusive: boolean
  taxGroups: TaxGroup[]
  paymentMethod: PaymentMethod
  paymentNote: string
  note: string
  shop: ShopInfo
  cancelledAt: string | null
  cancelReason: string | null
  items: OrderItem[]
}

export type PrintKind = 'kot' | 'receipt' | 'cancel_kot' | 'closing' | 'test'
export type PrinterRole = 'kitchen' | 'customer'
export type PrintStatus = 'queued' | 'printing' | 'printed' | 'failed' | 'uncertain' | 'cancelled'
export type PrintJob = {
  id: number
  orderId: number | null
  orderNo: string | null
  kind: PrintKind
  role: PrinterRole
  status: PrintStatus
  isReprint: boolean
  attempts: number
  error: string | null
  createdAt: number
  when: string
  printedAt: number | null
  acknowledged: boolean
}
export type PrintStatusReport = {
  serviceUp: boolean
  kitchenConfigured: boolean
  attention: PrintJob[]
  jobs: PrintJob[]
}

export const PRINT_KIND_LABEL: Record<PrintKind, string> = {
  kot: 'KOT',
  receipt: 'Customer bill',
  cancel_kot: 'Cancel KOT',
  closing: 'Closing report',
  test: 'Test print',
}
