# Printing

## How it works

```
till (browser) -> confirm bill -> one transaction: invoice, KOT job, receipt job
                                          |
                                  print queue (PostgreSQL)
                                          |  HTTPS, every 2 s
      POS page with QZ Tray, or the print agent -> ESC/POS -> printer
```

Billing only adds rows to the queue. It does not know who prints, so a bill is saved whether or not a printer works. Vercel never contacts a printer.

| | QZ Tray | Print agent |
| --- | --- | --- |
| Needs | [QZ Tray](https://qz.io/download), and the POS open and signed in on that computer | Its own small program, no browser |
| Set up under | Printer settings, *Use QZ Tray here* | Printer settings, *Add a print agent* |

Each printer belongs to one computer, so both can be used in one shop without printing twice. In a shop-computer installation the built-in print service reads the queue for printers without such a computer.

## QZ Tray

Set up, on the Windows computer with the printer (for example an Xprinter XP-V320M, 80 mm):

1. Connect the printer by USB and install its driver. Windows may list it under another name, such as *XP-80C*. Bluetooth works if Windows shows it as an installed printer; USB is more reliable.
2. Install and start QZ Tray 2.2 or newer.
3. In the POS open **Printer settings**, press **Use QZ Tray here**, then choose the printer for KOTs and for bills. If the browser asks whether the site may reach apps on this device, allow it.
4. If QZ Tray asks for permission, run the command under *Stop QZ Tray asking*. It needs administrator rights once and restarts QZ Tray.
5. Press **Test print**: logo, alignment, bold, QR code and cut.

### Signing

QZ Tray stops asking only when both are true: the request has a valid signature, and **that computer trusts the certificate**. Without the second, it cannot remember the answer: ticking *Remember this decision* greys out *Allow*.

1. **Once per shop**, on a developer's computer: `npm run qz:certificate`. It makes `qz-signing/`, which Git ignores. Keep a safe copy.
2. Import `qz-signing/vercel.env` in Vercel under Settings, Environment Variables, for Production, as *Sensitive*. This sets `QZ_PRIVATE_KEY` and `QZ_CERTIFICATE`. Redeploy.
3. **Once per printing computer**: run the command under *Stop QZ Tray asking* in Printer settings. It saves the public certificate as `C:\Program Files\QZ Tray\override.crt`, QZ Tray's [own way](https://github.com/qzind/tray/wiki/Signing) to trust another certificate, and records the permission. It stays after restarts.

A certificate bought from QZ is trusted everywhere, so step 3 is then one *Allow* with *Remember this decision*.

The private key exists only in the server's environment. The server signs each finished ticket (SHA-512), and the browser can only pass it on: a changed ticket no longer fits its signature. A shop set up earlier has a key in the database. It keeps working until step 2, and is then deleted; step 3 is needed again after that.

**Keep the same certificate.** With a new one, repeat step 3 on every computer. Printer settings warns 60 days before it expires (10 years). After that QZ Tray asks again until steps 1 to 3 are repeated. Missing, unreadable or mismatched keys are named there too.

**What the states mean.** Printing starts only after QZ Tray answered a signed request. When QZ Tray accepts a ticket, that only means Windows queued it. The POS then waits for Windows to report that the ticket left for the printer. If Windows says nothing, the state is *In the Windows queue, result unknown*. If the printer does not finish in 12 seconds, the POS takes the ticket back out of the Windows queue and asks a person to look.

**More tabs.** One tab prints, and another takes over when it is closed.

**Limits.** Nothing prints while the POS is closed or signed out on that computer. Many USB receipt printers do not tell Windows about missing paper.

## Job states

| Asked for | Here |
| --- | --- |
| pending | waiting, not tried yet |
| processing | taken by one agent |
| completed | sent to the printer; see *proof* |
| failed | gave up; a person can press *Print again* |
| retrying | waiting for the next try (after 2, 4, 8, 15, 25 seconds) |
| (also) uncertain | data was sent but the result is unknown; never retried by itself |

The SQL view `print_jobs` shows the queue under these names.

**Proof** says how much is known: `submitted` (Windows took it, nothing more is known), `sent` (the printer or its Windows queue took the data), `checked` (a LAN printer also answered that it had printed), `seen` (a person confirmed it). No printer can prove the paper reached anyone.

## No ticket twice, none lost

- A job is created once per bill (unique key) and taken by one agent only (`FOR UPDATE SKIP LOCKED`).
- The agent writes each job to disk before printing and marks it "sending" before the first byte. After a crash a "sending" job is reported as uncertain, not printed again.
- A repeated delivery is recognised and ignored. An answer lost on the way is given out again after 10 seconds.
- Results are kept on the agent's disk until the server has them, so a broken line loses nothing.
- Kitchen tickets older than 15 minutes (bills: 10) are not printed by surprise; they show as failed.

## Security

- QZ Tray: the computer is known by a cookie scripts cannot read, and works only while someone is signed in. The server signs nothing the browser makes up, apart from listing printers, listening for their state and removing one ticket from its own printer.
- Pairing an agent: a one-use code, valid 10 minutes, made by a signed-in admin.
- The agent keeps its own secret and swaps it for a token that lasts an hour. Removing the computer stops it at once.
- HTTPS only. The agent opens the connection; nothing in the shop is reachable from the internet.
- The server builds the printer bytes. A browser cannot send commands to a printer.
- A token only reaches jobs of its own restaurant, and results only for jobs that agent took.
