-- CASTRO Fishing (family-castro.com/fish/) — спільна база сім'ї
-- Каталог: риба, наживка, снасті, місця, турніри. data — JSON запису (без id).
CREATE TABLE IF NOT EXISTS fish_catalog (
  kind       TEXT NOT NULL,
  id         TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (kind, id)
);

CREATE TABLE IF NOT EXISTS fish_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fish_roles (
  user_id    TEXT PRIMARY KEY,
  role       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fish_members (
  user_id   TEXT PRIMARY KEY,
  name      TEXT NOT NULL DEFAULT '',
  avatar    TEXT NOT NULL DEFAULT '',
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fish_catches (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL,
  user_name TEXT NOT NULL DEFAULT '',
  fish_id   TEXT NOT NULL,
  spot_id   TEXT,
  qty       INTEGER NOT NULL,
  total     INTEGER NOT NULL,
  weight    REAL NOT NULL DEFAULT 0,
  note      TEXT NOT NULL DEFAULT '',
  ts        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fish_catches_ts ON fish_catches (ts DESC);
CREATE INDEX IF NOT EXISTS fish_catches_user ON fish_catches (user_id, ts DESC);
