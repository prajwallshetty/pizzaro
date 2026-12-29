import type { OrderType, PayMethod, PrintKind, PrintStatus, Role } from './generated/prisma/enums'
import type { TaxGroup } from './pricing'

export type { KitchenStatus, OrderStatus, OrderType, PayMethod, PrintKind, PrintStatus, Role, StockKind } from './generated/prisma/enums'

export const ORDER_TYPES: OrderType[] = ['dine_in', 'takeaway', 'pickup', 'delivery']
export const TYPE_LABEL: Record<OrderType, string> = {
  dine_in: 'Dine-in',
  takeaway: 'Takeaway',
  pickup: 'Pickup',
  delivery: 'Delivery',
}
export const PAY_METHODS: PayMethod[] = ['cash', 'upi', 'card', 'other']
export const PAY_LABEL: Record<PayMethod, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', other: 'Other' }
export const ROLES: Role[] = ['admin', 'manager', 'cashier', 'kitchen', 'inventory']
export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Admin',
  manager: 'Manager',
  cashier: 'Cashier',
  kitchen: 'Kitchen staff',
  inventory: 'Inventory manager',
}
export const PRINT_LABEL: Record<PrintKind, string> = {
  kot: 'KOT',
  receipt: 'Customer bill',
  refund: 'Refund slip',
  shift: 'Shift report',
  test: 'Test print',
}

export type SizeDTO = { id: number; name: string; short: string; sort: number; active: boolean }
export type CategoryDTO = { id: number; name: string; parentId: number | null; printerId: number | null; sort: number; active: boolean }
export type SlotDTO = { id: number; name: string; options: { id: number; productId: number; sizeId: number | null; extra: number }[] }
export type ProductDTO = {
  id: number
  categoryId: number
  name: string
  code: string | null
  image: string | null
  isVeg: boolean
  isCombo: boolean
  allowHalf: boolean
  /** Sold at one price, or null when sold in sizes (see prices, keyed by size id). */
  price: number | null
  prices: Record<string, number>
  gstBps: number | null
  hsn: string | null
  printerId: number | null
  available: boolean
  active: boolean
  sort: number
  groupIds: number[]
  slots: SlotDTO[]
}
export type ModifierDTO = {
  id: number
  groupId: number
  name: string
  isVeg: boolean
  price: number
  prices: Record<string, number>
  available: boolean
  active: boolean
  sort: number
}
export type GroupDTO = { id: number; name: string; min: number; max: number; sort: number; active: boolean; modifiers: ModifierDTO[] }
export type OfferDTO = {
  id: number
  name: string
  isPercent: boolean
  value: number
  minBill: number
  maxDiscount: number | null
  startsOn: string | null
  endsOn: string | null
  days: number[]
  active: boolean
  sort: number
}
export type Menu = { sizes: SizeDTO[]; categories: CategoryDTO[]; products: ProductDTO[]; groups: GroupDTO[]; offers: OfferDTO[] }

/** One row of the cart: only choices, never prices. */
export type CartLine = {
  itemId?: number
  productId: number
  sizeId: number | null
  /** Second half of a half-and-half pizza. */
  halfId: number | null
  modIds: number[]
  /** Combo: the chosen option id for each slot, in slot order. */
  choices: number[]
  note: string
  qty: number
}
/** What a line is made of, for the kitchen and for stock. share is 0.5 for a half. */
export type Part = { productId: number; sizeId: number | null; name: string; share: number }
export type Mod = { id: number; name: string; price: number }

export type DiscountChoice = { kind: 'none' | 'percent' | 'flat' | 'offer' | 'customer'; value: number; offerId: number | null }

export type KotLine = { qty: number; name: string; size: string; mods: string[]; parts: string[]; note: string; printerId: number | null; amount: number }

export type ShopInfo = { name: string; address: string; phone: string; gstin: string; fssai: string }

export type OrderItemDTO = {
  id: number
  productId: number
  name: string
  config: CartLine
  size: string | null
  mods: Mod[]
  parts: Part[]
  note: string
  qty: number
  sentQty: number
  unitPrice: number
  lineTotal: number
  gstBps: number
  hsn: string | null
  netTotal: number
  refundedQty: number
}
export type RefundDTO = {
  id: number
  number: string
  amount: number
  taxable: number
  cgst: number
  sgst: number
  method: PayMethod
  reason: string
  items: { itemId: number; name: string; qty: number; amount: number }[]
  userName: string
  when: string
}
export type OrderDTO = {
  id: number
  clientRef: string
  version: number
  orderNo: string
  businessDate: string
  type: OrderType
  status: 'held' | 'open' | 'confirmed' | 'cancelled'
  kitchenStatus: 'none' | 'queued' | 'preparing' | 'ready' | 'completed'
  tableName: string
  customer: { id: number; name: string; mobile: string; points: number; discountBps: number; gstin: string } | null
  customerName: string
  mobile: string
  address: string
  note: string
  subtotal: number
  discountChoice: DiscountChoice
  discountLabel: string
  billDiscount: number
  points: number
  pointsDiscount: number
  discount: number
  taxable: number
  cgst: number
  sgst: number
  roundOff: number
  total: number
  gstInclusive: boolean
  taxGroups: TaxGroup[]
  invoiceNo: string | null
  shop: ShopInfo | null
  pointsEarned: number
  refunded: number
  userName: string
  createdAt: string
  createdWhen: string
  confirmedWhen: string | null
  shiftOpen: boolean
  cancelledWhen: string | null
  cancelReason: string | null
  cancelledBy: string | null
  items: OrderItemDTO[]
  payments: { method: PayMethod; amount: number; ref: string }[]
  refunds: RefundDTO[]
}

export type JobDTO = {
  id: number
  orderId: number | null
  orderNo: string | null
  printer: string | null
  kind: PrintKind
  status: PrintStatus
  isReprint: boolean
  attempts: number
  error: string | null
  when: string
}
