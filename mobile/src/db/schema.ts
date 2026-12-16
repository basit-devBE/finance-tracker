/**
 * Database schema. Generated from the SQL in docs/data-model.md §4; a test checks that the
 * two stay identical, so change the spec first, then this file.
 */

/** Run on every connection open, outside any transaction (spec §1). */
export const CONNECTION_PRAGMAS = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
`;

/**
 * Migrations in order. Migration N brings the database from user_version N−1 to N.
 * Each runs inside one transaction; the runner sets user_version.
 */
export const MIGRATIONS: readonly string[] = [
  `
CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('momo','bank','cash','other')),
  provider TEXT CHECK (provider IN ('mtn','telecel','at','gcb')),
  phone_number TEXT,
  holder_name TEXT,
  initial TEXT NOT NULL,
  color TEXT NOT NULL,
  opening_balance INTEGER NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  opening_at INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX accounts_active_provider ON accounts(provider)
  WHERE provider IS NOT NULL AND archived_at IS NULL;

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL,
  color TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income')),
  description TEXT,
  system_key TEXT UNIQUE,
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (id, kind)
);
CREATE TRIGGER category_system_no_delete BEFORE DELETE ON categories
WHEN OLD.system_key IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'system categories cannot be deleted');
END;

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income','transfer')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  to_account_id INTEGER REFERENCES accounts(id),
  category_id INTEGER,
  occurred_at INTEGER NOT NULL,
  payee TEXT,
  note TEXT,
  parent_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','sms')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (category_id, kind) REFERENCES categories(id, kind),
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (
    (kind = 'transfer' AND to_account_id IS NOT NULL AND to_account_id <> account_id
       AND category_id IS NULL AND parent_id IS NULL)
    OR
    (kind <> 'transfer' AND to_account_id IS NULL AND category_id IS NOT NULL)
  )
);
CREATE INDEX tx_occurred      ON transactions(occurred_at);
CREATE INDEX tx_kind_occurred ON transactions(kind, occurred_at);
CREATE INDEX tx_cat_occurred  ON transactions(category_id, occurred_at);
CREATE INDEX tx_account       ON transactions(account_id);
CREATE INDEX tx_to_account    ON transactions(to_account_id);
CREATE INDEX tx_parent        ON transactions(parent_id);

-- Fee rows: expense, in the 'fees' category, on the parent's (source) account.
CREATE TRIGGER tx_fee_row_check_ins BEFORE INSERT ON transactions
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'fee row must be an expense in fees on the parent account')
  WHERE NEW.kind <> 'expense'
     OR NEW.category_id IS NOT (SELECT id FROM categories WHERE system_key = 'fees')
     OR NEW.account_id IS NOT (SELECT account_id FROM transactions WHERE id = NEW.parent_id)
     OR (SELECT parent_id FROM transactions WHERE id = NEW.parent_id) IS NOT NULL;
END;
CREATE TRIGGER tx_fee_row_check_upd BEFORE UPDATE ON transactions
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'fee row must be an expense in fees on the parent account')
  WHERE NEW.kind <> 'expense'
     OR NEW.category_id IS NOT (SELECT id FROM categories WHERE system_key = 'fees')
     OR NEW.account_id IS NOT (SELECT account_id FROM transactions WHERE id = NEW.parent_id)
     OR (SELECT parent_id FROM transactions WHERE id = NEW.parent_id) IS NOT NULL;
END;
-- A row that has fee rows can't itself become a fee row.
CREATE TRIGGER tx_parent_not_nested BEFORE UPDATE OF parent_id ON transactions
WHEN NEW.parent_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'a parent cannot become a fee row')
  WHERE EXISTS (SELECT 1 FROM transactions WHERE parent_id = NEW.id);
END;
-- Fee rows follow their parent when its (source) account changes.
CREATE TRIGGER tx_fee_rows_follow_parent AFTER UPDATE OF account_id ON transactions
WHEN NEW.parent_id IS NULL AND NEW.account_id IS NOT OLD.account_id
BEGIN
  UPDATE transactions SET account_id = NEW.account_id, updated_at = NEW.updated_at
  WHERE parent_id = NEW.id;
END;

CREATE TABLE sms_messages (
  id INTEGER PRIMARY KEY,
  sender TEXT NOT NULL,
  body TEXT,
  received_at INTEGER NOT NULL,
  sim_slot INTEGER,
  fingerprint TEXT NOT NULL UNIQUE,
  provider TEXT CHECK (provider IN ('mtn','telecel')),
  parser_version INTEGER NOT NULL,
  parse_status TEXT NOT NULL CHECK (parse_status IN ('parsed','unrecognised','not_money')),
  direction TEXT CHECK (direction IN ('in','out')),
  amount INTEGER, fee INTEGER, elevy INTEGER, balance_after INTEGER,
  counterparty TEXT,
  counterparty_number TEXT,
  counterparty_network TEXT,
  reference TEXT,
  provider_txn_id TEXT,
  occurred_at INTEGER,
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','added','matched','ignored','deleted','no_account','duplicate')),
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  CHECK (review_status NOT IN ('added','matched') OR transaction_id IS NOT NULL)
);
CREATE UNIQUE INDEX sms_provider_txn ON sms_messages(provider, provider_txn_id)
  WHERE provider_txn_id IS NOT NULL;
CREATE INDEX sms_review ON sms_messages(review_status);
CREATE INDEX sms_transaction ON sms_messages(transaction_id);

CREATE TABLE budgets (
  id INTEGER PRIMARY KEY,
  category_id INTEGER NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind = 'expense'),
  amount INTEGER NOT NULL CHECK (amount > 0),
  warn_pct INTEGER CHECK (warn_pct BETWEEN 50 AND 100),
  rollover INTEGER NOT NULL DEFAULT 0 CHECK (rollover IN (0,1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (category_id, kind) REFERENCES categories(id, kind) ON DELETE CASCADE
);
CREATE TRIGGER budget_not_hidden BEFORE INSERT ON budgets
BEGIN
  SELECT RAISE(ABORT, 'no budgets on hidden categories')
  WHERE (SELECT hidden FROM categories WHERE id = NEW.category_id) = 1;
END;
CREATE TRIGGER budget_not_hidden_upd BEFORE UPDATE OF category_id ON budgets
BEGIN
  SELECT RAISE(ABORT, 'no budgets on hidden categories')
  WHERE (SELECT hidden FROM categories WHERE id = NEW.category_id) = 1;
END;

CREATE TABLE budget_periods (
  budget_id INTEGER NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  period_start INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  carry INTEGER NOT NULL DEFAULT 0 CHECK (carry >= 0),
  PRIMARY KEY (budget_id, period_start)
);

CREATE TABLE counterparty_accounts (
  counterparty_key TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE TABLE payee_rules (
  id INTEGER PRIMARY KEY,
  payee_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income')),
  category_id INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (payee_key, kind),
  FOREIGN KEY (category_id, kind) REFERENCES categories(id, kind) ON DELETE CASCADE
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  // v2: several wallets per provider (e.g. two MTN numbers), told apart by SIM (spec §2.1, §3.9).
  `
DROP INDEX IF EXISTS accounts_active_provider;
ALTER TABLE accounts ADD COLUMN sim_slot INTEGER CHECK (sim_slot IN (0, 1));
CREATE UNIQUE INDEX accounts_active_sim ON accounts(sim_slot)
  WHERE sim_slot IS NOT NULL AND archived_at IS NULL;
`,
  // v3: GCB app notifications live with the SMS: provider 'gcb' and a channel column
  // (docs/plans/gcb-notifications.md §5). SQLite can't change a CHECK, so the table is rebuilt.
  `
DROP INDEX IF EXISTS sms_provider_txn;
DROP INDEX IF EXISTS sms_review;
DROP INDEX IF EXISTS sms_transaction;
CREATE TABLE sms_messages_v3 (
  id INTEGER PRIMARY KEY,
  sender TEXT NOT NULL,
  body TEXT,
  received_at INTEGER NOT NULL,
  sim_slot INTEGER,
  fingerprint TEXT NOT NULL UNIQUE,
  provider TEXT CHECK (provider IN ('mtn','telecel','gcb')),
  channel TEXT NOT NULL DEFAULT 'sms' CHECK (channel IN ('sms','notification')),
  parser_version INTEGER NOT NULL,
  parse_status TEXT NOT NULL CHECK (parse_status IN ('parsed','unrecognised','not_money')),
  direction TEXT CHECK (direction IN ('in','out')),
  amount INTEGER, fee INTEGER, elevy INTEGER, balance_after INTEGER,
  counterparty TEXT,
  counterparty_number TEXT,
  counterparty_network TEXT,
  reference TEXT,
  provider_txn_id TEXT,
  occurred_at INTEGER,
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','added','matched','ignored','deleted','no_account','duplicate')),
  transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  CHECK (review_status NOT IN ('added','matched') OR transaction_id IS NOT NULL)
);
INSERT INTO sms_messages_v3
  (id, sender, body, received_at, sim_slot, fingerprint, provider, channel, parser_version, parse_status,
   direction, amount, fee, elevy, balance_after, counterparty, counterparty_number, counterparty_network,
   reference, provider_txn_id, occurred_at, review_status, transaction_id, created_at)
SELECT id, sender, body, received_at, sim_slot, fingerprint, provider, 'sms', parser_version, parse_status,
   direction, amount, fee, elevy, balance_after, counterparty, counterparty_number, counterparty_network,
   reference, provider_txn_id, occurred_at, review_status, transaction_id, created_at
FROM sms_messages;
DROP TABLE sms_messages;
ALTER TABLE sms_messages_v3 RENAME TO sms_messages;
CREATE UNIQUE INDEX sms_provider_txn ON sms_messages(provider, provider_txn_id)
  WHERE provider_txn_id IS NOT NULL;
CREATE INDEX sms_review ON sms_messages(review_status);
CREATE INDEX sms_transaction ON sms_messages(transaction_id);
`,
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS.length;
