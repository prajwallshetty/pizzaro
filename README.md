<img src="public/brand/logo.png" alt="PIZZARO" width="260">

# PIZZARO POS

A point of sale for any restaurant, café or food shop: billing, kitchen tickets (KOT), menu, stock, customers, WhatsApp bills, cash register, expenses, accounts, attendance, payroll and reports. The menu starts empty and is entirely yours. It runs on a computer in the shop and keeps working without internet.

Payments happen outside the program, on the shop's own QR stand or card machine. The cashier confirms how much was paid and how. There is no payment gateway.

## Install on the shop computer

Needs [Node.js 22 or newer](https://nodejs.org) on Windows, Linux or macOS. The database (PostgreSQL) comes with it; nothing else to install.

```
npm install
npm run build
npm start
```

Open <http://localhost:3000>. The first visit asks for the restaurant's details and creates the super admin. There is no sample data.

Then, in this order:

1. **Printer settings**: add the kitchen printer and the counter printer. Saving prints a test.
2. **Settings, Tax and numbers**: GST rate, prices with or without GST, invoice prefix, financial year. Ask your accountant which rate applies to you.
3. **Menu**: add products, or *Export Excel*, fill the sheet and import it again.
4. **Staff and log**: one person per name, each with their own PIN.
5. **Inventory** (optional): ingredients, then recipes. From then on every bill lowers the stock.
6. **Accounts** (optional): enter what was there on day one with *Journal entry, Opening balance*: cash, bank, stock, debts. The books start on the day the program is installed or updated.
7. **Attendance and pay** (optional): add the employees and their shifts.

### Start with the computer

- **Windows**: Task Scheduler, *Create Task*, trigger *At log on*, action `npm.cmd` with argument `start`, "Start in" set to this folder. Untick "Stop the task if it runs longer than 3 days". Run it as a normal user: PostgreSQL refuses to start with administrator rights.
- **Linux**: a systemd service with `WorkingDirectory=` this folder, `ExecStart=/usr/bin/npm start`, `Restart=always`, as a normal user. For direct USB printing that user must be in the `lp` group.

### Options

Environment variables, or lines in a `.env` file in this folder. [.env.example](.env.example) lists them all; copy it to `.env`.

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
| `F6` | Orders on hold |
| `F7` | Complimentary: give the whole bill away |
| `F8` | Confirm with Pay later |
| `F9` | Pay; then `1` cash, `2` UPI, `3` card and so on, `Enter` to confirm |

- **Takeaway**: add items, pay, done. Confirming the bill prints the customer's invoice and the KOT, each on its own printer. The KOT shows no prices and nothing about the customer's payment.
- **Pay now or Pay later**: with *Pay later* the bill is made and both tickets print just the same, and the invoice says PAYMENT PENDING. A part can be paid at once. No customer is needed.
- **An order is closed as soon as it is confirmed**, paid or not. Order status (closed, cancelled) and payment status (paid, partially paid, unpaid, refunded) are separate. Unpaid bills are under *Pending collections*, and collecting never opens the order again. There is no kitchen queue: the KOT goes out with the bill.
- **Dine-in**: confirm with *Pay later* when the order is placed; the KOT prints and the bill waits under *Pending collections*. What the table orders afterwards is a new order with its own bill.
- **Hold** keeps a cart for later; nothing prints. **Join**: open one order, then *On hold*, *Join*, to put two into one bill before confirming.
- **Coupons** are typed in under *Discount*. Single items can be made **Complimentary** in the item's own screen; for a whole bill see *Giving food away* below.
- **Split**: by items into two bills (*Split*), or by amount, people or method while paying.
- **After a bill is confirmed it cannot be edited.** A manager can cancel it while the shift is open, or refund all or part of it at any time.
- **Deleting a bill** asks for the PIN of the person who is signed in (owner and manager, unless Settings says otherwise). It is cancelled first, then hidden from the lists. Its number is not used again, and it stays under *Orders, Deleted*, in the cancelled orders report and in the activity log. After the register is closed, refund the bill first.
- **Discounts** above the cashier limit, cancellations and refunds ask for a manager's PIN. Everything lands in the activity log.

These are the usual permissions; a super admin can change them.

| Role | Can use |
| --- | --- |
| Super admin | Everything, and decides what the other roles may do (Settings, *Permissions*) |
| Owner | Everything else |
| Manager | Everything except settings and staff accounts |
| Cashier | Billing, orders, customers, register, expenses, sold-out marks |
| Kitchen staff | Sold-out marks |
| Inventory manager | Inventory |

## Giving food away

*Complimentary* on the billing screen (`F7`), or next to *Pay now* and *Pay later*, gives the whole bill away. Choose why it is free; name, mobile and a note are optional. The KOT and a bill marked COMPLIMENTARY, NOT FOR PAYMENT print, the ingredients leave the stock and the order is closed.

- **It is neither a sale nor a debt.** No payment is recorded, nothing waits under *Pending collections*, and it is left out of sales, bill counts, averages, GST amounts and the cash register. These bills have numbers of their own (`COMP/26-27/000001`), so the tax invoices stay without gaps. The GST register lists them with zero amounts; ask your accountant how free food is treated in your returns.
- **Who may do it**: owner and manager. Everyone else needs the PIN of someone who may. A super admin can change this under Settings, *Permissions*. Who made the bill, who approved it and when is kept on the bill and in the activity log. Afterwards it can only be cancelled while the register is open, or deleted by someone who may delete bills.
- **Reasons** are under Settings, *Billing rules*.
- **Accounts**: the cost goes to *Complimentary and promotional food* instead of *Ingredients used*. Packaging is not kept in stock: it became an expense when it was bought, so its part is moved from there with *Packaging moved to complimentary*. Settings, *Billing rules* can leave the cost with the ingredients instead.
- **The Complimentary page** shows how many orders were given away, their menu value (before GST is added) and what they cost in ingredients and packaging: by reason, product and person, per day, week and month. Single free items on paid bills are included as a reason of their own. The same figures are on the dashboard and, with Excel export, under *Reports*. Products without a recipe count as having no ingredient cost; the page says how many there were.

## Install it as an app

**Install** (on the sign-in screen and at the top of the menu) puts PIZZARO POS on the desktop or home screen with its own window. The program still has to be running on the shop computer. Browsers install only from `localhost` or an https address; a tablet on the shop's plain `http://192.168...` address can only make a shortcut.

## After a bill

The screen shows the invoice, the total and the payment. Everything below it is optional; *New order*, or tapping the next product, skips it.

- **Customer**: search by name or mobile, or add a new one. The bill goes into their history. The amount and the payment do not change.
- **Share bill on WhatsApp**: opens `wa.me` with the number and the message filled in. **The cashier presses send.** No WhatsApp Business account or paid service is involved, so the program cannot know whether the message was sent. It records only that WhatsApp was opened, when and by whom.
- **PDF**: WhatsApp links cannot carry a file. Either attach the downloaded PDF by hand, or let the message carry a link to it.

For the link, set *Address customers can reach* under Settings, *WhatsApp*. It must be an https address that leads to this program or to its cloud copy; `localhost` does not work on a customer's phone. The link is a long random code with no personal details in it, shows only that one bill, leaves out the customer's name and number, and expires after 30 days unless you change it. It can be withdrawn on the order.

The message, the country code and the expiry are set in the same place.

**Feedback QR code**: every bill ends with a code. The customer scans it, gives stars for the visit, the food and the service, and may add a comment. No app and no sign-in. A bill can be rated once, within 30 days, and nobody can change or delete a rating. The dashboard shows the averages and the latest comments; all of them are on the *Feedback* page, where someone can be given the follow-up and a complaint marked as resolved. A low rating shows up under the bell as important. The code uses the same *Address customers can reach*. On Vercel the address of your deployment is used when you set none. **Without any address, bills print without the code**, because a phone could not open it. Settings, *Feedback* has the switch and the text.

**Logo**: bills carry the PIZZARO logo. Upload another under Settings, *Business*, or switch it off under *Tickets*.

**Quotes**: each bill gets a random line from the *Quotes* page at the bottom, never the same twice in a row. The cashier can choose one while taking payment. A bill keeps its quote forever.

**Pending collections** lists every closed order that is not paid in full: what was paid, what is left, for whom, and the history of its payments. *Collect* takes all or part of it, in one or several methods, records who took it, and can print a payment receipt. A payment entered by mistake can be removed by someone who may remove expenses. The day report shows what is still to be paid.

## Notifications

The bell in the menu is the only place for things that need attention: printers, tickets that did not print, old open bills, low stock, feedback, attendance, cash differences. Each problem is listed once and settles by itself when it is gone. Everyone can choose what they are told about, and archive what they have seen.

## What products earn

1. Under *Inventory*, give each ingredient the way you buy it and its price. Purchases keep the price up to date afterwards.
2. Under *Recipes*, say how much goes into each product, in any fitting unit, with a wastage percentage.
3. Under *Profitability*, *Product costs*, add packaging and other costs per piece.

**Contribution** is the price without GST minus these costs. It is not profit: rent, salaries and other running costs come off it, and are shown apart. Every bill keeps the costs of its day, so later price changes never alter old figures. Sales from before a recipe existed are listed apart, because their cost is not known.

## Accounts

Bills, refunds, purchases, expenses, cash movements and salaries make their own double entries. An entry must balance or the database refuses it, and each document can be booked only once. Entries are never changed: a correction is an opposite entry. Close a finished month under Settings, *Tax and numbers*.

- UPI and card money waits in its own account until you find it on the bank statement: *Accounts, Match with bank*, which also books the bank's charges.
- Cash put in the drawer at opening is not income and is not booked. Enter the cash you had as an opening balance.
- Profit is an estimate, because ingredients count by recipe and average cost.
- Profit and loss, balance sheet, cash flow, trial balance, GST and the rest are under *Reports*, with Excel and PDF.

These books help you run the shop. Your accountant should still check them before you file taxes.

## Attendance and pay

Someone with permission checks people in and out, or employees with a login do it themselves by tapping their name at the bottom of the menu. *Month* shows every day and lets you correct it. Days nobody marked are not paid, and payroll warns about them.

Payroll works out salary by month, day or hour, with overtime, days missed, advances and bonuses. Approving a payslip books the salary as owed; paying it is a second step. No provident fund, ESI, professional tax or TDS is calculated: enter them as a deduction.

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

Every hour a full copy is written to `data/backups`, one file per day, for 30 days (Settings, *System and backup*). **These are on the same disk**: set a second folder there, on a USB drive or one that a cloud drive copies.

To restore, stop the program, move the folder `data/pg` away and run `npm run restore -- data/backups/pizzaro-2026-12-30.json.gz`.

Forgotten PIN: `npm run reset-pin -- "Name" 1234` on the shop computer.

## Seeing the shop from home (cloud copy)

The shop computer can send every change to a PostgreSQL database in the cloud. Billing never waits for it: without internet, changes queue up and go out later. The cloud copy only shows data; nothing can be changed there. The one exception is ratings: customers may give them there, and the shop computer collects them within seconds when it is online.

1. Create a PostgreSQL 15+ database with any provider and set `CLOUD_DATABASE_URL` on the shop computer. Every outlet needs its own database: the program refuses one that belongs to another. Include `?sslmode=require` so the connection is encrypted.
2. Run this same program on a server with `DATABASE_URL` set to that database, `POS_CLOUD_VIEW=1`, and `POS_CLOUD_KEY` set to a long random text. Put it behind HTTPS; the sign-in does not work without it, except on localhost.
3. Sign in with the access key, your name and your PIN.

The copy includes customers' names and mobile numbers, and salaries, so choose the provider with that in mind.

## Run it online (Vercel and a print computer)

The app runs on Vercel, the data is in a cloud PostgreSQL, and a Windows computer in the shop prints, with **QZ Tray** or a small **print agent**. **It needs internet: without it there is no billing.**

### 1. Database and Vercel

Create a PostgreSQL 15+ database with any provider and turn on its backups. Import this repository in Vercel and set:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | The database address (`?sslmode=require`). A pooled address is best here. |
| `DIRECT_DATABASE_URL` | Only if `DATABASE_URL` is a pooler: the direct address, used to update the database |
| `POS_TIMEZONE` | For example `Asia/Kolkata` |

Put the app and the database in the same region (Vercel: Settings, Functions). This matters more for speed than anything else, because one screen asks the database many times.

Production builds update the database by themselves; preview builds never touch it.

> **A new, empty database has no account to sign in with**: the first-run setup screen has been removed. Use a database that already has your staff (see *Moving an existing shop online*). The sign-in page is public and lists staff names, so give everyone a long PIN.

On Vercel, screens refresh every few seconds instead of instantly, and backups are your database provider's. Any host that runs the `Dockerfile` works too: set `POS_ONLINE=1`, run one copy, and live updates work. There the server also runs the built-in print service, which takes jobs as well and cannot reach your shop's printers; use Vercel with the print agent, or run that server inside the shop.

### 2. The print computer

1. Install the printers in Windows (USB), or give LAN printers a fixed IP address.
2. In the POS open **Printer settings** on that computer. Install QZ Tray and press **Use QZ Tray here** ([steps](docs/printing.md#qz-tray)). It prints while the POS is open there. To print without a browser, install [Node.js](https://nodejs.org) 22 or newer, press **Add a print agent** instead and run the two PowerShell lines it shows.
3. Choose the printer for KOTs and bills, then press **Test print**.

The agent needs no browser, starts when that Windows user signs in (switch on automatic sign-in if it should print after a restart with nobody there), and starts again within a minute if it stops. Its log is in `%LOCALAPPDATA%\PizzaroAgent`. To update it, run the install lines again; the Printers screen says when. Each restaurant has its own deployment and database.

**Moving an existing shop online**: start it once after updating (this brings old pictures into the database), then restore its latest backup into the empty cloud database: `DATABASE_URL=... npm run restore -- data/backups/<file>`. Do this before opening the online address.

## Docker

For a shop server, or for the cloud viewer. `compose.yaml` starts PostgreSQL and the program: set `POS_DB_PASSWORD`, then `docker compose up -d`. Printers must be network printers, since a container cannot see USB ones. Behind a proxy, let WebSockets through on `/live`; without them screens still refresh every few seconds.

## For developers

`npm run dev`, `npm test`, `npm run typecheck`. Design: [docs/architecture.md](docs/architecture.md). Research, comparison with other projects and the module plan: [docs/plan.md](docs/plan.md).

The first version kept its data in SQLite (`data/pos.db`). That file is left alone, but its bills are not imported.
