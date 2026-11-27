-- Контракти сімʼї (family-castro.com/cabinet/#roadmap)
CREATE TABLE IF NOT EXISTS ct_contracts (
  id   TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 100
);

-- Стан контракту: коли знову доступний і поточний запуск
CREATE TABLE IF NOT EXISTS ct_state (
  contract_id TEXT PRIMARY KEY,
  data        TEXT NOT NULL
);

-- Запуски контрактів (активні й завершені)
CREATE TABLE IF NOT EXISTS ct_runs (
  id          TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL,
  status      TEXT NOT NULL,
  started_at  INTEGER NOT NULL,
  data        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ct_runs_status ON ct_runs (status, started_at DESC);

-- Внески учасників у запуск
CREATE TABLE IF NOT EXISTS ct_contribs (
  id        TEXT PRIMARY KEY,
  run_id    TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  user_name TEXT NOT NULL DEFAULT '',
  goal      INTEGER NOT NULL,
  amount    REAL NOT NULL,
  ts        INTEGER NOT NULL,
  data      TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS ct_contribs_run ON ct_contribs (run_id, ts);

-- Гроші/репутація сімʼї, прапорці
CREATE TABLE IF NOT EXISTS ct_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Кеш перевірки доступу й керівництва через бота
CREATE TABLE IF NOT EXISTS ct_access (
  user_id    TEXT PRIMARY KEY,
  ok         INTEGER NOT NULL,
  lead       INTEGER NOT NULL,
  checked_at INTEGER NOT NULL
);
