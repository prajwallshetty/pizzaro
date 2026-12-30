# Research and plan

## How Petpooja works

From its public pages; no access to the product itself, so details may differ.

| Topic | What it does | Here |
| --- | --- | --- |
| [KOT changes](https://blog.petpooja.com/glossary/kot-modification/) | A change prints a new ticket and the order goes on | CHANGE ticket with only the difference |
| [KOT cancellation](https://blog.petpooja.com/glossary/kot-cancellation/) | An item or order is stopped, with a reason; a bill that exists already is not changed by it | CANCELLED ticket, reason required, bills corrected separately |
| [Leakage control](https://blog.petpooja.com/operations-workflows/read-your-pos-leakage-panel-cancels-waivers-reprints/) | Watches cancels, waivers and reprints per person | Manager PIN, activity log, reports per cashier |
| [Billing](https://www.petpooja.com/billing) | Order types, splits, discounts | Same, without the payment link |
| [Inventory](https://www.petpooja.com/inventory) ([features](https://blog.petpooja.com/poss/features-for-inventory-management-system)) | Recipes lower stock on every bill, low-stock alerts, purchases | Same, plus transfers between places |

Nothing public was found on how it closes the day's cash, so the register follows common practice: opening cash, movements, count, difference.

## Open-source projects compared

Reviewed in December 2026 from their public pages.

| Project | Stack, licence | Finding |
| --- | --- | --- |
| [TastyIgniter](https://github.com/tastyigniter) | Laravel, MIT | Built for online ordering and reservations |
| [Floreant POS](https://sourceforge.net/projects/floreantpos/) | Java desktop, licence stated inconsistently | Good table and kitchen flow, old stack |
| Odoo POS | Python, LGPL-3.0 | Strong register and stock ideas, needs all of Odoo |
| SambaPOS 3 | .NET, GPL-3.0 | Flexible ticket and printer routing, Windows only |
| [gacoan-pos](https://github.com/hoyirul/gacoan-pos) | Next.js, Prisma, MIT | Same stack, very small, no printing |
| [opensourcepos](https://github.com/opensourcepos/opensourcepos) | PHP, MIT with a footer clause | Mature retail system, no KOT |
| [NexoPOS](https://github.com/Blair2004/NexoPOS) | Laravel, GPL-3.0 | Restaurant and printing are separate marketplace modules |
| [URY](https://github.com/ury-erp/ury) | ERPNext, AGPL-3.0 | Has KOT, needs an ERP |
| [satisfecho/pos](https://github.com/satisfecho/pos) | FastAPI, Angular, AGPL-3.0 | Prints through the browser |
| [wisepythagoras/pos-system](https://github.com/wisepythagoras/pos-system) | Go, GPL-3.0 with extra terms | PDF receipts, no KOT |
| [xpos](https://github.com/kodlyft/xpos) | ERPNext, Vue, MIT | Needs an ERP, no KOT |

**Reused**: ideas only, such as routing by category and counting cash per shift. No code was copied. The GPL and AGPL projects would put their licence on this one, and the MIT projects lack what matters most here, reliable kitchen printing. Building blocks are libraries: Next.js, Prisma, Radix with shadcn-style components, and [ReceiptPrinterEncoder](https://github.com/NielsLeenheer/ReceiptPrinterEncoder) (MIT) for ESC/POS.

## Database

53 tables, see [`prisma/schema.prisma`](../prisma/schema.prisma).

- **People**: User, Session, AuditLog
- **Setup**: Setting, Counter, Printer
- **Menu**: Category (with parent), Size, Product, ProductPrice, ModifierGroup, Modifier, ModifierPrice, ProductModifierGroup, ComboSlot, ComboOption, Offer
- **Sales**: Order, OrderItem, Payment, Refund, Kot, PrintJob, Customer, PointEntry
- **Cash**: Shift, CashMove, Expense, DayReport
- **Stock**: Ingredient, Location, Stock, RecipeLine, Supplier, Purchase, PurchaseLine, StockMove
- **Books**: Account, JournalEntry, JournalLine, PartyPayment, PurchaseReturn, RecurringExpense
- **People at work**: Employee, WorkShift, RosterDay, Attendance, Holiday, Payslip
- **Sharing**: Share, InvoiceLink, Quote
- **Cloud**: SyncOutbox

Order lines store names, prices and tax as they were, so changing the menu never changes an old bill.

## Modules

| # | Module | State |
| --- | --- | --- |
| 1 | Billing: sizes, extras, half-and-half, combos, offers, hold, split, several payments | Done |
| 2 | Orders: dine-in, takeaway, pickup, delivery details, cancel, refund | Done |
| 3 | KOT and receipts: several printers, routing, item-wise, retry, reprint | Done; not yet tried on a physical printer |
| 4 | Menu with Excel import and export | Done |
| 5 | Inventory | Done |
| 6 | Customers and loyalty | Done |
| 7 | Reports with Excel export | Done |
| 8 | Cash register and expenses | Done |
| 9 | Staff, permissions, log | Done |
| 10 | Dashboard | Done |
| 11 | Settings, invoice templates | Done |
| 12 | Backup and cloud copy | Done |
| 13 | WhatsApp bills through [click to chat](https://faq.whatsapp.com/5913398998672934), PDF invoices, quotes | Done; opening WhatsApp itself not tried on a real phone |
| 14 | Accounts: double entry, dues, statements | Done; not reviewed by an accountant |
| 15 | Attendance, shifts, payroll | Done, without statutory deductions |
| 16 | Feedback QR code on bills, ratings on the dashboard | Done; not yet scanned from a real printed bill |
| 17 | Online on Vercel, print agent for Windows, Printers screen | Done; not yet run on Vercel, Windows or a real printer |
| 18 | QZ Tray in the open POS, signed tickets, Printer settings page | Done; tried with QZ Tray 2.2.6 on Linux, not yet on Windows or a real printer |
| 19 | Notification bell, Pay later and pending payments, recipe costing and contribution, feedback page | Done; printing of the new tickets not yet tried on the shop's own printer |

Not included, and possible later without changing the core: payment gateway (left out on purpose), online ordering, Zomato and Swiggy, table map, delivery riders, several branches.
