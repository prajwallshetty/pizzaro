# Architecture

## Why not an existing POS

Open-source projects reviewed in December 2026, from their READMEs:

| Project | Stack, licence | Why not |
| --- | --- | --- |
| [hoyirul/gacoan-pos](https://github.com/hoyirul/gacoan-pos) | Next.js, Prisma, SQLite, MIT | Closest stack, but 4 commits, no mention of printing, built around ingredient stock |
| [opensourcepos](https://github.com/opensourcepos/opensourcepos) | PHP, MySQL, MIT with a footer clause | Mature, but a retail and inventory system with no KOT |
| [NexoPOS](https://github.com/Blair2004/NexoPOS) | Laravel, Vue, GPL-3.0 | Restaurant and ESC/POS printing live in separate marketplace modules |
| [URY](https://github.com/ury-erp/ury) | Frappe/ERPNext, AGPL-3.0 | Has KOT, but is a full restaurant ERP |
| [satisfecho/pos](https://github.com/satisfecho/pos) | FastAPI, Angular, PostgreSQL, AGPL-3.0 | Prints through the browser dialog; full restaurant scope |
| [wisepythagoras/pos-system](https://github.com/wisepythagoras/pos-system) | Go, TypeScript, GPL-3.0 with an extra clause | Receipts as PDFs through CUPS, no KOT |
| [kodlyft/xpos](https://github.com/kodlyft/xpos) | ERPNext, Vue, MIT | ERP dependency, no KOT |

None offered a reliable, browser-independent KOT in a small code base, and stripping an ERP down is more work than this program. So it is built on libraries instead: Next.js, better-sqlite3, shadcn-style components on Radix, and [ReceiptPrinterEncoder](https://github.com/NielsLeenheer/ReceiptPrinterEncoder) (MIT, maintained) for ESC/POS. No code was copied from the projects above.

**SQLite, not PostgreSQL**: one shop, one computer. There is no database server to install, start or fail, and billing works with the internet down.

## Parts

```
browser  --HTTP-->  Next.js app  --one transaction-->  SQLite: bill + print jobs
                                                          ^
ESC/POS printer  <--TCP / USB / spooler--  print service -'
```

The print service (`print-service/`) is its own process. A stuck printer cannot slow billing, and printing needs no browser. Each printer role has its own lane, and two roles on one physical printer take turns.

## Guarantees and where they live

| Rule | How |
| --- | --- |
| A confirmed bill is never lost | `synchronous = FULL`: on disk before the cashier sees "saved". Triggers refuse deleting or re-pricing bills. (`lib/db.ts`) |
| No duplicate bills | Each cart has a `clientRef`, unique in the database. Resending returns the first bill. A changed cart with a used ref is refused. (`lib/orders.ts`) |
| Unique invoice numbers | Counter per financial year, incremented in the same transaction, plus a unique index. A failed bill uses no number. |
| Correct totals | Integer paise only. The server recalculates everything and refuses if the cashier saw a different total. (`lib/pricing.ts`) |
| Every bill has a KOT job | Written in the same transaction as the bill |
| No duplicate KOTs | Unique `dedupe_key` per bill, atomic claim, and the `uncertain` state (`lib/print/jobs.ts`) |

### Why "uncertain" exists

A failure before any byte is sent is safe to retry. After that, nobody can know whether paper came out, so the job stops and a person decides. Printers that answer status requests are asked again after the ticket (`GS r`, `DLE EOT`), so running out of paper mid-ticket is noticed. Printers that stay silent can only confirm that they accepted the data.

## Numbers

- **Order number**: short, for calling out. Restarts every business day.
- **Invoice number**: `PZ/26-27/000123`. Consecutive per April to March year, at most 16 characters. Cancelled bills keep theirs.
