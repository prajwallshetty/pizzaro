<img src="public/brand/logo.png" alt="Pizzaro" width="260">

# PizzaPOS

A complete point of sale for a pizza shop: billing, kitchen tickets (KOT), menu, stock, customers, cash register, staff and reports. It runs on a computer in the shop and keeps working without internet.

Payments happen outside the program, on the shop's own QR stand or card machine. The cashier confirms how much was paid and how. There is no payment gateway.

## Install on the shop computer

Needs [Node.js 22 or newer](https://nodejs.org) on Windows, Linux or macOS. The database (PostgreSQL) comes with it; nothing else to install.

```
npm install
npm run build
npm start
```

Open <http://localhost:3000>. The first visit asks for the shop details and creates the admin. No sample sales or customers exist; an example menu is loaded only if you ask for it.

Then, in this order:

1. **Settings, Printers**: add the kitchen printer and the counter printer. Saving prints a test.
2. **Settings, Tax and numbers**: GST rate, prices with or without GST, invoice prefix, financial year. Ask your accountant which rate applies to you.
3. **Menu**: add products, or *Export Excel*, fill the sheet and import it again.
4. **Staff and log**: one person per name, each with their own PIN.
5. **Inventory** (optional): ingredients, then recipes. From then on every bill lowers the stock.

### Start with the computer

- **Windows**: Task Scheduler, *Create Task*, trigger *At log on*, action `npm.cmd` with argument `start`, "Start in" set to this folder. Untick "Stop the task if it runs longer than 3 days". Run it as a normal user: PostgreSQL refuses to start with administrator rights.
- **Linux**: a systemd service with `WorkingDirectory=` this folder, `ExecStart=/usr/bin/npm start`, `Restart=always`, as a normal user. For direct USB printing that user must be in the `lp` group.

### Options

Environment variables, or lines in a `.env` file in this folder.

| Name | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port of the program |
| `HOST` | `127.0.0.1` | `0.0.0.0` lets tablets and other tills on the shop network open it at `http://<shop computer>:3000`. Only on a private network: the connection is not encrypted. |
| `POS_DATA_DIR` | `./data` | Where the database and backups are kept |
| `POS_DB_PORT` | `5433` | Port of the built-in database, reachable from this computer only |
| `DATABASE_URL` | | Use your own PostgreSQL instead of the built-in one |
| `CLOUD_DATABASE_URL` | | Turns on the cloud copy, see below |
| `POS_TIMEZONE` | `Asia/Kolkata` | Shop time zone |

## At the till

| Key | Does |
| --- | --- |
| `/` | Search the menu |
| `F2` / `F4` | Hold this order and start a new one |
| `F6` | Unpaid orders |
| `F8` | Send to the kitchen before payment (dine-in) |
| `F9` | Pay; then `1` cash, `2` UPI, `3` card, `4` other, `Enter` to confirm |

- **Takeaway**: add items, pay, done. The KOT prints when the bill is confirmed.
- **Dine-in**: send to the kitchen, add or change items later, pay at the end. Only the changes print, as a CHANGE ticket.
- **Split**: by items into two bills (*Split*), or by amount, people or method while paying.
- **After a bill is confirmed it cannot be edited.** A manager can cancel it while the shift is open, or refund all or part of it at any time.
- **Discounts** above the cashier limit, cancellations and refunds ask for a manager's PIN. Everything lands in the activity log.

| Role | Can use |
| --- | --- |
| Admin | Everything |
| Manager | Everything except settings and staff accounts |
| Cashier | Billing, orders, kitchen screen, customers, register, expenses, sold-out marks |
| Kitchen staff | Kitchen screen, sold-out marks |
| Inventory manager | Inventory |

## Printers

| Connection | Use for |
| --- | --- |
| Network | Printers with a LAN port (raw port 9100). Checks paper and cover first when the printer supports it. The most reliable choice. |
| Installed | USB printers on Windows (through the spooler) and macOS/Linux (CUPS). Data is sent raw, so any driver works, including *Generic / Text Only*. |
| USB, direct | Linux only, `/dev/usb/lp0` |
| File | Trying it out. Tickets go to `data/print-output`. |

Any ESC/POS printer should work, on 80 mm or 58 mm paper. Several kitchen printers are possible: give a category or product its own printer and each one gets only its part of the order. A printer can also cut one ticket per item. Tickets use the printer's built-in Latin letters: names in Kannada, Hindi and other scripts print as `?`.

To try it without hardware, run `npm run fake-printer` and use address `127.0.0.1`.

### When a ticket does not print

The bill is safe: it is saved before printing starts.

| Message | What happened | What to do |
| --- | --- | --- |
| *is waiting for the printer* | The printer could not be reached or has no paper. Nothing was printed. | Fix the printer. It retries for about a minute. |
| *did not print* | Retries ran out | Fix the printer, then print again |
| *may not have printed* | The connection broke during the ticket | **Look in the kitchen first**, then say that it printed, or print again (marked REPRINT) |

The program never repeats a ticket by itself when the kitchen might already have it. Tickets older than 15 minutes are not printed on their own after an outage.

## Backups

Every hour a full copy is written to `data/backups`, one file per day, for 30 days. **These are on the same disk**: also copy that folder to a USB stick or cloud folder.

To restore, stop the program, move the folder `data/pg` away and run `npm run restore -- data/backups/pizzapos-2026-12-30.json.gz`.

Forgotten PIN: `npm run reset-pin -- "Name" 1234` on the shop computer.

## Seeing the shop from home (cloud copy)

The shop computer can send every change to a PostgreSQL database in the cloud. Billing never waits for it: without internet, changes queue up and go out later. The cloud copy only shows data; nothing can be changed there.

1. Create a PostgreSQL 15+ database with any provider and set `CLOUD_DATABASE_URL` on the shop computer. Include `?sslmode=require` so the connection is encrypted.
2. Run this same program on a server with `DATABASE_URL` set to that database, `POS_CLOUD_VIEW=1`, and `POS_CLOUD_KEY` set to a long random text. Put it behind HTTPS; the sign-in does not work without it, except on localhost.
3. Sign in with the access key, your name and your PIN.

The copy includes customers' names and mobile numbers, so choose the provider with that in mind.

## For developers

`npm run dev`, `npm test`, `npm run typecheck`. Design: [docs/architecture.md](docs/architecture.md). Research, comparison with other projects and the module plan: [docs/plan.md](docs/plan.md).

The first version kept its data in SQLite (`data/pos.db`). That file is left alone, but its bills are not imported.
