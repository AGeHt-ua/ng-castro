// Дуелі кабінету на D1: виклики в du_duels, гроші — рядки ct_ledger з kind 'duel'
// (ставка: ref duel:<id>, мінус — у кожного свій рядок; виграш: ref duel-win:<id>; повернення: ref duel-refund:<id>). Таблиця створюється сама.
// Правила й перевірки — у спільному ядрі cabinet/duel-core.js (той самий код, що й у демо кабінету).
import { createDuelApi } from "../../../cabinet/duel-core.js";
import { d1ContractsStore, familyMembers } from "./contracts.js";   // взаємний імпорт із contracts.js — безпечно: викликається лише під час запиту

const parse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS du_duels (id TEXT PRIMARY KEY, challenger_id TEXT NOT NULL, challenger_name TEXT NOT NULL DEFAULT '', opponent_id TEXT NOT NULL,
     opponent_name TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, bullets INTEGER NOT NULL, status TEXT NOT NULL, winner_id TEXT NOT NULL DEFAULT '',
     data TEXT NOT NULL DEFAULT '{}', ts INTEGER NOT NULL, resolved_at INTEGER, ver INTEGER NOT NULL DEFAULT 0)`,
  "CREATE INDEX IF NOT EXISTS du_duels_challenger ON du_duels (challenger_id, ts DESC)",
  "CREATE INDEX IF NOT EXISTS du_duels_opponent ON du_duels (opponent_id, ts DESC)",
];
const ready = new WeakSet();
const rowDuel = (r) => ({ id: r.id, challengerId: r.challenger_id, challengerName: r.challenger_name, opponentId: r.opponent_id, opponentName: r.opponent_name,
  amount: Number(r.amount), bullets: Number(r.bullets), status: r.status, ts: Number(r.ts), ver: Number(r.ver), ...(r.status === "live" || r.status === "done" ? parse(r.data, {}) : {}), ...(r.status === "done" ? { winnerId: r.winner_id } : {}), resolvedAt: r.resolved_at });   // data: наживо — { live, secret }, після — підсумок

export function d1DuelStore(db) {
  const ledger = d1ContractsStore(db);
  const ensure = async () => { if (!ready.has(db)) { await ledger.wallet("-"); await db.batch(SCHEMA.map((q) => db.prepare(q))); ready.add(db); } };
  const p = (sql, ...a) => db.prepare(sql).bind(...a);
  const all = async (sql, ...a) => { await ensure(); return (await p(sql, ...a).all()).results || []; };
  const LEDGER = "INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts)";
  const ENOUGH = "(SELECT COALESCE(SUM(amount), 0) FROM ct_ledger WHERE user_id = ?) >= ?";

  return {
    async balance(userId) { return (await ledger.wallet(userId)).balance; },
    async get(id) { const r = (await all("SELECT * FROM du_duels WHERE id = ?", id))[0]; return r ? rowDuel(r) : null; },
    async list(userId) {
      return (await all(`SELECT * FROM (SELECT * FROM du_duels WHERE (challenger_id = ?1 OR opponent_id = ?1 OR opponent_id = '') AND status IN ('pending', 'live') ORDER BY ts DESC LIMIT 30)
        UNION ALL SELECT * FROM (SELECT * FROM du_duels WHERE (challenger_id = ?1 OR opponent_id = ?1) AND status = 'done' ORDER BY resolved_at DESC LIMIT 15)`, userId)).map(rowDuel);
    },
    async pendingCount(userId) { return Number((await all("SELECT COUNT(*) AS n FROM du_duels WHERE challenger_id = ? AND status = 'pending'", userId))[0]?.n) || 0; },

    // Одна транзакція (batch): ставка списується лише якщо вистачає грошей; виклик зʼявляється лише якщо ставку списано.
    async create(d) {
      await ensure();
      const res = await db.batch([
        p(`${LEDGER} SELECT ?, ?, ?, 'duel', ?, ?, ? WHERE ${ENOUGH}`, d.challengerId, d.challengerName, -d.amount, `duel:${d.id}`, `Дуель: ставка проти ${d.opponentName || "будь-кого"}`, d.ts, d.challengerId, d.amount),
        p(`INSERT INTO du_duels (id, challenger_id, challenger_name, opponent_id, opponent_name, amount, bullets, status, ts)
           SELECT ?, ?, ?, ?, ?, ?, ?, 'pending', ? WHERE EXISTS (SELECT 1 FROM ct_ledger WHERE ref = ? AND user_id = ?)`,
          d.id, d.challengerId, d.challengerName, d.opponentId, d.opponentName, d.amount, d.bullets, d.ts, `duel:${d.id}`, d.challengerId),
      ]);
      return !!res[0]?.meta?.changes;
    },

    // Одна транзакція: ставка суперника — лише поки виклик pending і грошей вистачає; за стіл (live) — лише якщо ставку списано.
    async accept(d, ts) {
      await ensure();
      const res = await db.batch([
        p(`${LEDGER} SELECT ?, ?, ?, 'duel', ?, ?, ? WHERE ${ENOUGH} AND EXISTS (SELECT 1 FROM du_duels WHERE id = ? AND status = 'pending' AND opponent_id IN ('', ?))`,
          d.opponentId, d.opponentName, -d.amount, `duel:${d.id}`, `Дуель: ставка проти ${d.challengerName}`, ts, d.opponentId, d.amount, d.id, d.opponentId),
        p(`UPDATE du_duels SET status = 'live', opponent_id = ?, opponent_name = ?, data = ?, ver = ver + 1 WHERE id = ? AND status = 'pending' AND opponent_id IN ('', ?)
           AND EXISTS (SELECT 1 FROM ct_ledger WHERE ref = ? AND user_id = ?)`,
          d.opponentId, d.opponentName, JSON.stringify({ live: d.live }), d.id, d.opponentId, `duel:${d.id}`, d.opponentId),
      ]);
      return !!res[1]?.meta?.changes;
    },

    // Крок живої дуелі: записується лише якщо ніхто не встиг раніше (та сама версія).
    async save(d) {
      await ensure();
      return !!(await p("UPDATE du_duels SET data = ?, ver = ver + 1 WHERE id = ? AND status = 'live' AND ver = ?", JSON.stringify({ live: d.live, secret: d.secret }), d.id, d.ver).run()).meta?.changes;
    },

    // Одна транзакція: підсумок — лише з live тієї самої версії; виграш — лише записаному переможцю й один раз (ref duel-win:<id>).
    async finish(d, x) {
      await ensure();
      const { winnerId, resolvedAt, ...data } = x;
      const res = await db.batch([
        p("UPDATE du_duels SET status = 'done', winner_id = ?, data = ?, resolved_at = ?, ver = ver + 1 WHERE id = ? AND status = 'live' AND ver = ?", winnerId, JSON.stringify(data), resolvedAt, d.id, d.ver),
        p(`${LEDGER} SELECT ?, ?, ?, 'duel', ?, ?, ? WHERE EXISTS (SELECT 1 FROM du_duels WHERE id = ? AND status = 'done' AND winner_id = ?)`,
          winnerId, x.winnerName, x.prize, `duel-win:${d.id}`, `Дуель: перемога над ${winnerId === d.challengerId ? d.opponentName : d.challengerName} (комісія $${x.fee})`, resolvedAt, d.id, winnerId),
      ]);
      return !!res[0]?.meta?.changes;
    },

    // Закрити без гри (з pending або live тієї самої версії); ставку повертаємо кожному, хто її вніс, один раз (ref duel-refund:<id>).
    async close(d, status, ts) {
      await ensure();
      const CLOSED = "EXISTS (SELECT 1 FROM du_duels WHERE id = ? AND status IN ('declined', 'cancelled', 'expired'))";
      const refund = (id, name, rival) => p(`${LEDGER} SELECT ?, ?, ?, 'duel', ?, ?, ? WHERE ${CLOSED} AND EXISTS (SELECT 1 FROM ct_ledger WHERE ref = ? AND user_id = ?)`,
        id, name, d.amount, `duel-refund:${d.id}`, `Дуель: повернення ставки (${rival})`, ts, d.id, `duel:${d.id}`, id);
      const res = await db.batch([
        p("UPDATE du_duels SET status = ?, resolved_at = ?, ver = ver + 1 WHERE id = ? AND status IN ('pending', 'live') AND ver = ?", status, ts, d.id, d.ver),
        refund(d.challengerId, d.challengerName, d.opponentName), refund(d.opponentId, d.opponentName, d.challengerName),
      ]);
      return !!res[0]?.meta?.changes;
    },
  };
}

let cached = null;
/** duelApi(env, callCabinet) → handle(method, path, body, user) */
export function duelApi(env, callCabinet) {
  if (!cached || cached.db !== env.GAME_DB) cached = { db: env.GAME_DB, handle: createDuelApi(d1DuelStore(env.GAME_DB), {
    listMembers: () => familyMembers(env, callCabinet),
    // бот пише в особисті Discord: тому, кого викликали, і тому, чий виклик прийняли; відкритий виклик (без суперника) — у канал сімʼї
    notify: (kind, d) => callCabinet(env, "duel_notify", { kind, user_id: kind === "accepted" ? d.challengerId : d.opponentId, by: kind === "accepted" ? d.opponentName : d.challengerName, amount: d.amount, bullets: d.bullets }),
  }) };
  return cached.handle;
}
