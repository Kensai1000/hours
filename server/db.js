import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Schema migrations. Append new entries; never edit an existing one.
 * `PRAGMA user_version` tracks how many have been applied.
 */
const MIGRATIONS = [
  `
  CREATE TABLE businesses (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    invoice_prefix TEXT NOT NULL DEFAULT 'INV-',
    next_invoice_no INTEGER NOT NULL DEFAULT 1,
    default_message TEXT NOT NULL DEFAULT '',
    terms_days INTEGER NOT NULL DEFAULT 0,
    language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','de')),
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE clients (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    rate_cents INTEGER NOT NULL DEFAULT 0 CHECK (rate_cents >= 0),
    color TEXT NOT NULL DEFAULT '#0f766e',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  -- Optional per-client override of a task's hourly rate.
  CREATE TABLE client_rates (
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    rate_cents INTEGER NOT NULL CHECK (rate_cents >= 0),
    PRIMARY KEY (client_id, task_id)
  );

  CREATE TABLE invoices (
    id INTEGER PRIMARY KEY,
    number TEXT NOT NULL UNIQUE,
    business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    issue_date TEXT NOT NULL,
    due_date TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','sent','paid','void')),
    language TEXT NOT NULL DEFAULT 'en',
    message TEXT NOT NULL DEFAULT '',
    subtotal_cents INTEGER NOT NULL DEFAULT 0,
    discount_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    minutes INTEGER NOT NULL DEFAULT 0,
    business_snapshot TEXT NOT NULL DEFAULT '{}',
    client_snapshot TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    sent_at TEXT,
    paid_at TEXT,
    voided_at TEXT
  );

  CREATE TABLE invoice_items (
    id INTEGER PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'time' CHECK (kind IN ('time','custom')),
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    quantity REAL NOT NULL,
    unit_cents INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL
  );
  CREATE INDEX invoice_items_invoice ON invoice_items(invoice_id, position);

  -- A time entry belongs to at most ONE invoice (invoice_id). That single
  -- column is what makes double billing impossible.
  CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    minutes INTEGER NOT NULL CHECK (minutes > 0),
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE RESTRICT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
    description TEXT NOT NULL DEFAULT '',
    -- open: billable, not yet billed · nonbillable: never billed
    -- external: billed outside of this app (e.g. imported history)
    state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','nonbillable','external')),
    invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX entries_date ON entries(date);
  CREATE INDEX entries_client ON entries(client_id, invoice_id);
  CREATE INDEX entries_invoice ON entries(invoice_id);

  -- The single running timer (row exists only while it runs).
  CREATE TABLE timer (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    started_at TEXT NOT NULL,
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
    business_id INTEGER REFERENCES businesses(id) ON DELETE SET NULL,
    description TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // The invoice language belongs to the client: English unless the client is
  // set to German. businesses.language is no longer used.
  `
  ALTER TABLE clients ADD COLUMN language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','de'));
  `,
];

export function openDatabase(dataDir) {
  let file = ':memory:';
  if (dataDir && dataDir !== ':memory:') {
    mkdirSync(dataDir, { recursive: true });
    file = join(dataDir, 'stundenwerk.db');
  }
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

  const { user_version: version } = db.prepare('PRAGMA user_version').get();
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[i]);
      db.exec(`PRAGMA user_version = ${i + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return { db, file };
}

/** Run fn inside a write transaction; rolls back if it throws. */
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
