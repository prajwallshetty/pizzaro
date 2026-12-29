# Architecture

```
tills, tablets --HTTP--> Next.js app ---transaction---> PostgreSQL: orders, stock, print jobs, outbox
                                                          ^                  |
ESC/POS printers <--TCP / USB / spooler-- local service --'                  '--> cloud PostgreSQL <-- read-only viewer
```

`npm start` (`scripts/run.mjs`) starts the built-in database, applies migrations, then runs and restarts two programs:

- **Web app** (`app/`, `components/`): pages and one API route.
- **Local service** (`service/`): print queue, hourly backup, cloud copy. Printing needs no open browser, and a stuck printer cannot slow billing.

## Code map

| Place | Holds |
| --- | --- |
| `prisma/` | Schema and migrations. The first migration ends with hand-written checks and triggers. |
| `lib/pricing.ts`, `lib/cart.ts` | All bill arithmetic. The till and the server run the same code. |
| `lib/server/orders.ts` | Save, bill, split, cancel, refund |
| `lib/server/stock.ts`, `register.ts`, `reports.ts` | Stock, shifts and cash, reports |
| `lib/server/actions/` | Everything the screens can ask for |
| `lib/print/` | Ticket layouts, ESC/POS encoding, connections |
| `lib/server/jobs.ts` | Print queue states |
| `lib/server/copy.ts`, `backup.ts`, `sync.ts` | Backup, restore, cloud copy |

### Adding a feature

Every operation is an action: a permission, a Zod schema and a function, in `lib/server/actions/`. `POST /api/do/<name>` finds it, checks the session, the permission and the input, and runs it. Screens call it as `call('orders.cancel', {...})` with types inferred. A new module is a new action file, a page under `app/(app)/`, and a line in the menu of `components/shell.tsx`. A new report is one entry in `REPORTS`: the screen and the Excel export pick it up.

## Life of an order

```
held --> open (KOT sent) --> confirmed (invoice number) --> refunds
   \________\____________________\--> cancelled
```

Each line remembers how many were sent to the kitchen (`sentQty`). Saving prints only the difference: a new, change or cancel ticket.

## Guarantees and where they live

| Rule | How |
| --- | --- |
| A confirmed bill cannot be altered | Database triggers refuse changes to money fields, lines and payments, whatever the code does |
| No duplicate bills | Each cart has a unique `clientRef`. Resending the same request returns the first bill; a changed cart with a used ref is refused. |
| Two tills on one order | `version` on the order; the second save is refused with a message |
| Consecutive invoice numbers | A counter per financial year, raised in the same transaction. A failed bill uses no number. Refunds have their own series. |
| Correct totals | Integer paise. The server recalculates and refuses if the cashier saw another total. |
| Payments match the bill | Checked in code and by the database |
| Every bill has its KOT | Print jobs are written in the same transaction |
| No duplicate KOTs | Unique job key, atomic claim, and the `uncertain` state |
| Stock history adds up | Stock changes only through append-only `StockMove` rows, with the average cost at that moment |
| Actions are traceable | Append-only audit log, with who asked and who approved |

### Why "uncertain" exists

A failure before any byte is sent is safe to retry. After that, nobody can know whether paper came out, so the job stops and a person decides. Printers that answer status requests are asked again after the ticket, so running out of paper mid-ticket is noticed. Printers that stay silent can only confirm that they accepted the data.

## Decisions

- **PostgreSQL in the box** (`embedded-postgres`): the shop installs one thing, and the same schema works in the cloud.
- **Cancel or refund**: cancelling is possible while the bill's shift is open, because the drawer has not been counted yet. Later corrections are refunds, dated on the day they happen, so closed days never change.
- **Food already made**: cancelling or refunding asks. If it was made, its ingredients stay used.
- **Discounts** are spread over the lines before GST, so tax is right with mixed rates.
- **Stock may go below zero.** A wrong count must not stop a sale; the screen shows it instead.
- **Profit** is an estimate: sales without GST, less recipe cost, waste and expenses.
- **Business day** starts at 4 am by default, so late bills count for the evening before.
- **Cloud copy is one-way.** Two places that can both change bills would need conflict rules for invoice numbers and stock. One-way has no conflicts and never blocks the till.
- **PINs**: hashed with scrypt, limited attempts, server-side sessions. The browser's origin is checked on every change.

## Known limits

- One shop per installation.
- GST as CGST + SGST only, no IGST and no e-invoice (IRN).
- Tickets print in Latin letters only.
