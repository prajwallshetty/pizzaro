import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import { seedMenu } from './seed'

export type DB = Database.Database

export const dataDir = () => path.resolve(/*turbopackIgnore: true*/ process.env.POS_DATA_DIR || 'data')

const MIGRATIONS: string[] = [
  `
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE counters (scope TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT;
  CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT;

  CREATE TABLE sizes (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, short TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1) STRICT;
  CREATE TABLE categories (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL,
    sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1) STRICT;
  CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    category_id INTEGER NOT NULL REFERENCES categories(id),
    name TEXT NOT NULL, image TEXT, is_veg INTEGER NOT NULL DEFAULT 1,
    price INTEGER, prices TEXT NOT NULL DEFAULT '{}', gst_bps INTEGER,
    customizable INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1) STRICT;
  CREATE TABLE addons (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('crust','topping')),
    name TEXT NOT NULL, is_veg INTEGER NOT NULL DEFAULT 1,
    price INTEGER NOT NULL, prices TEXT NOT NULL DEFAULT '{}',
    sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1) STRICT;

  CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    client_ref TEXT NOT NULL UNIQUE,
    payload_hash TEXT NOT NULL,
    order_no TEXT NOT NULL,
    order_seq INTEGER NOT NULL,
    invoice_no TEXT NOT NULL UNIQUE,
    business_date TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
    subtotal INTEGER NOT NULL, discount_type TEXT NOT NULL, discount_value INTEGER NOT NULL,
    discount INTEGER NOT NULL, taxable INTEGER NOT NULL, cgst INTEGER NOT NULL, sgst INTEGER NOT NULL,
    round_off INTEGER NOT NULL, total INTEGER NOT NULL,
    gst_inclusive INTEGER NOT NULL, tax_groups TEXT NOT NULL,
    payment_method TEXT NOT NULL, payment_note TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '', shop TEXT NOT NULL,
    cancelled_at INTEGER, cancel_reason TEXT,
    UNIQUE (business_date, order_seq)) STRICT;
  CREATE TABLE order_items (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id),
    product_id INTEGER NOT NULL, name TEXT NOT NULL, size TEXT, crust TEXT,
    toppings TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
    qty INTEGER NOT NULL CHECK (qty > 0), base_price INTEGER NOT NULL,
    unit_price INTEGER NOT NULL, line_total INTEGER NOT NULL, gst_bps INTEGER NOT NULL) STRICT;
  CREATE INDEX order_items_order ON order_items(order_id);

  -- A confirmed bill can be cancelled, but never deleted or re-priced.
  CREATE TRIGGER orders_no_delete BEFORE DELETE ON orders
    BEGIN SELECT RAISE(ABORT, 'bills cannot be deleted'); END;
  CREATE TRIGGER orders_no_rewrite BEFORE UPDATE OF
    invoice_no, order_no, order_seq, business_date, created_at, subtotal, discount, taxable,
    cgst, sgst, round_off, total, tax_groups, payment_method, shop ON orders
    BEGIN SELECT RAISE(ABORT, 'confirmed bills cannot be changed'); END;
  CREATE TRIGGER items_no_delete BEFORE DELETE ON order_items
    BEGIN SELECT RAISE(ABORT, 'bills cannot be deleted'); END;
  CREATE TRIGGER items_no_update BEFORE UPDATE ON order_items
    BEGIN SELECT RAISE(ABORT, 'confirmed bills cannot be changed'); END;

  CREATE TABLE print_jobs (
    id INTEGER PRIMARY KEY,
    order_id INTEGER REFERENCES orders(id),
    kind TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('kitchen','customer')),
    status TEXT NOT NULL DEFAULT 'queued'
      CHECK (status IN ('queued','printing','printed','failed','uncertain','cancelled')),
    is_reprint INTEGER NOT NULL DEFAULT 0,
    dedupe_key TEXT UNIQUE,
    payload TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    created_at INTEGER NOT NULL,
    next_attempt_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    claimed_at INTEGER, printed_at INTEGER,
    acknowledged INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE INDEX print_jobs_due ON print_jobs(role, status, next_attempt_at);
  CREATE INDEX print_jobs_order ON print_jobs(order_id);

  CREATE TABLE day_closings (
    id INTEGER PRIMARY KEY, business_date TEXT NOT NULL, closed_at INTEGER NOT NULL,
    counted_cash INTEGER, note TEXT NOT NULL DEFAULT '', report TEXT NOT NULL) STRICT;
  CREATE INDEX day_closings_date ON day_closings(business_date);
  `,
]

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new Database(file, { timeout: 5000 })
  db.pragma('journal_mode = WAL')
  // FULL: a bill is on the disk before the cashier is told it is saved, even
  // if the power fails in the next instant.
  db.pragma('synchronous = FULL')
  db.pragma('foreign_keys = ON')
  // IMMEDIATE so the web app and the print service cannot both migrate.
  db.transaction(() => {
    const at = db.pragma('user_version', { simple: true }) as number
    for (let v = at; v < MIGRATIONS.length; v++) {
      db.exec(MIGRATIONS[v])
      if (v === 0) seedMenu(db)
    }
    if (at < MIGRATIONS.length) db.pragma(`user_version = ${MIGRATIONS.length}`)
  }).immediate()
  return db
}

const g = globalThis as { __posDb?: DB }

export function getDb(): DB {
  return (g.__posDb ??= openDb(path.join(dataDir(), 'pos.db')))
}

export function kvGet(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}
export function kvSet(db: DB, key: string, value: string) {
  db.prepare('INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value)
}
