# Pizzaro billing

A billing till for one pizza shop. The cashier picks items, confirms that payment was received, and the kitchen ticket (KOT) prints by itself. Nothing else: no online ordering, kitchen screens, stock or payment gateway.

## Install on the shop computer

Needs [Node.js 22 or newer](https://nodejs.org) on Windows, Linux or macOS.

```
npm install
npm run build
npm start
```

Open <http://localhost:3000>. `npm start` runs the billing app and the print service together, and restarts either one if it stops.

First-time setup, all under **Settings**:

1. **Printers**: choose the kitchen printer and press *Print a test*. Then do the same for the customer printer.
2. **Shop**: name, address, GSTIN, FSSAI number.
3. **GST and numbering**: rate, whether prices include GST, prefixes. Ask your accountant which rate applies.
4. **Menu items**: replace the sample menu, prices and pictures.
5. **Admin PIN**: protects settings, the day report and cancelling bills. Until it is set, anyone at the till can use them.

### Start with the computer

- **Windows**: Task Scheduler, *Create Task*, trigger *At log on*, action `npm.cmd` with argument `start`, "Start in" set to this folder. Untick "Stop the task if it runs longer than 3 days".
- **Linux**: a systemd service with `WorkingDirectory=` this folder, `ExecStart=/usr/bin/npm start`, `Restart=always`. For direct USB printing the user must be in the `lp` group.

### Options (environment variables)

| Name | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Port of the billing page |
| `HOST` | `127.0.0.1` | `0.0.0.0` lets tablets on the shop network open it. Set a PIN first, and only do this on a private network: billing itself has no login and the connection is not encrypted. |
| `POS_DATA_DIR` | `./data` | Where bills, pictures and backups are kept |
| `POS_TIMEZONE` | `Asia/Kolkata` | Shop time zone |

## Printers

| Connection | Use for |
| --- | --- |
| LAN or Wi-Fi | Printers with a network port (raw port 9100). Checks paper and cover first when the printer supports it. The most reliable choice. |
| Installed on this computer | USB printers on Windows (through the Windows spooler) and macOS/Linux (CUPS). Data is sent raw, so any driver works, including *Generic / Text Only*. |
| USB, direct | Linux only, `/dev/usb/lp0` |
| Save as files | Trying the program without a printer. Tickets go to `data/print-output`. |

Any ESC/POS printer should work, on 80 mm (48 or 42 characters) or 58 mm (32 characters) paper. Tickets use the printer's built-in Latin letters: names in Kannada, Hindi and other scripts print as `?`.

To try network printing without hardware, run `npm run fake-printer` and use address `127.0.0.1`.

### When a ticket does not print

The bill is always safe: it is saved before printing starts. What the till shows:

| Message | What happened | What to do |
| --- | --- | --- |
| *is delayed, trying again* | The printer could not be reached or has no paper. Nothing was printed. | Fix the printer. It retries for about a minute. |
| *did not print* | Retries ran out | Fix the printer, press *Print again* |
| *may not have printed* | The connection broke during the ticket | **Look in the kitchen first**, then *It printed* or *Print again* (marked REPRINT) |

The program never repeats a ticket by itself when the kitchen might already have it. KOTs older than 15 minutes are not printed automatically after an outage.

## Data and backups

Everything is in the `data` folder. `data/pos.db` is the database. A copy goes to `data/backups` at start and every hour, with one file per day for 30 days. **These copies are on the same disk**, so also sync `data/backups` to a USB stick or cloud folder. To restore, stop the program, delete `pos.db-wal` and `pos.db-shm`, and put a backup in place of `pos.db`.

Forgotten PIN: `npm run reset-pin` on the shop computer.

## For developers

`npm run dev`, `npm test`, `npm run typecheck`. How it works and why it was built this way: [docs/architecture.md](docs/architecture.md).
