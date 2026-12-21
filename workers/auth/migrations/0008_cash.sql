-- Каса кабінету: заявки на поповнення / вивід рахунку; гроші (ct_ledger, kind 'cash') — лише після підтвердження.
-- Worker створює таблицю й сам (cash.js → SCHEMA); файл — для wrangler d1 migrations.
CREATE TABLE IF NOT EXISTS cash_requests (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  user_name   TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL,                    -- deposit | withdraw
  amount      INTEGER NOT NULL,
  shot        TEXT NOT NULL DEFAULT '',         -- id скріншота (ct-shot:<id> у KV) — для поповнення
  status      TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | rejected
  ts          INTEGER NOT NULL,
  reviewed_by TEXT NOT NULL DEFAULT '',
  reviewed_at INTEGER NOT NULL DEFAULT 0,
  msg         TEXT NOT NULL DEFAULT ''          -- "<канал>:<повідомлення>" заявки в Discord
);
CREATE INDEX IF NOT EXISTS cash_requests_status ON cash_requests (status, ts);
CREATE INDEX IF NOT EXISTS cash_requests_user ON cash_requests (user_id, ts DESC);
