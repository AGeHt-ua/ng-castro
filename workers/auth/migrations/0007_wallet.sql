-- Рахунок учасника в доларах (замість Е-балів): зарахування за контракти, пізніше — списання в магазині кабінету.
-- Worker створює таблицю й сам (contracts.js → LEDGER_SCHEMA); файл — для wrangler d1 migrations.
CREATE TABLE IF NOT EXISTS ct_ledger (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   TEXT NOT NULL,
  user_name TEXT NOT NULL DEFAULT '',
  amount    INTEGER NOT NULL,
  kind      TEXT NOT NULL,              -- contract | shop | adjust
  ref       TEXT NOT NULL DEFAULT '',   -- id звіту / замовлення; (ref, user_id) не повторюється
  note      TEXT NOT NULL DEFAULT '',
  ts        INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ct_ledger_ref ON ct_ledger (ref, user_id) WHERE ref <> '';
CREATE INDEX IF NOT EXISTS ct_ledger_user ON ct_ledger (user_id, ts DESC);
