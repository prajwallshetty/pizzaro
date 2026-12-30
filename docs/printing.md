# Printing

## How it works

```
till (browser) -> confirm bill -> one transaction: invoice, KOT job, receipt job
                                          |
                                  print queue (PostgreSQL)
                                          |  HTTPS, every 2 s
                        print agent on the shop computer -> ESC/POS -> printer
```

Billing only adds rows to the queue. It does not know who prints, so the agent can be replaced without changing it. In a shop-computer installation the built-in print service reads the same queue directly.

## Why not QZ Tray

QZ Tray can send raw ESC/POS to USB and LAN printers, but the page in the browser drives it. That rules it out here: tickets must print with the browser closed. It also shows a warning on each print unless requests are signed with a certificate it trusts, which means [buying one or setting up your own](https://qz.io/docs/signing). If it is ever wanted, it would be one more reader of the queue.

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

**Proof** says how much is known: `sent` (the printer or its Windows queue took the data), `checked` (a LAN printer also answered that it had printed), `seen` (a person confirmed it). No printer can prove the paper reached anyone.

## No ticket twice, none lost

- A job is created once per bill (unique key) and taken by one agent only (`FOR UPDATE SKIP LOCKED`).
- The agent writes each job to disk before printing and marks it "sending" before the first byte. After a crash a "sending" job is reported as uncertain, not printed again.
- A repeated delivery is recognised and ignored. An answer lost on the way is given out again after 10 seconds.
- Results are kept on the agent's disk until the server has them, so a broken line loses nothing.
- Kitchen tickets older than 15 minutes (bills: 10) are not printed by surprise; they show as failed.

## Security

- Pairing: a one-use code, valid 10 minutes, made by a signed-in admin.
- The agent keeps its own secret and swaps it for a token that lasts an hour. Removing the computer stops it at once.
- HTTPS only. The agent opens the connection; nothing in the shop is reachable from the internet.
- The server builds the printer bytes. A browser cannot send commands to a printer.
- A token only reaches jobs of its own restaurant, and results only for jobs that agent took.
