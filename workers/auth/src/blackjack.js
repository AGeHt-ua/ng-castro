// Блекджек кабінету на D1: роздачі в bj_hands, гроші — рядки ct_ledger з kind 'blackjack'
// (ставка: ref blackjack:<id>, подвоєння: ref blackjack-double:<id>, спліт: ref blackjack-split:<id>, виплата чи повернення: ref blackjack-win:<id>). Таблиця створюється сама.
// Правила й перевірки — у спільному ядрі cabinet/blackjack-core.js (той самий код, що й у демо кабінету).
import { createBlackjackApi } from "../../../cabinet/blackjack-core.js";
import { d1ContractsStore } from "./contracts.js";   // взаємний імпорт із contracts.js — безпечно: викликається лише під час запиту

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bj_hands (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '', bet INTEGER NOT NULL, stake INTEGER NOT NULL,
     status TEXT NOT NULL, payout INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, ts INTEGER NOT NULL, resolved_at INTEGER, ver INTEGER NOT NULL DEFAULT 0)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS bj_hands_live ON bj_hands (user_id) WHERE status = 'live'",   // одна незавершена роздача на людину
];
const ready = new WeakSet();
const NOTE = { blackjack: "блекджек 3:2", win: "виграш", push: "нічия, ставка повернулась" };
const rowHand = (r) => r && ({ id: r.id, userId: r.user_id, userName: r.user_name, bet: Number(r.bet), stake: Number(r.stake), status: r.status, payout: Number(r.payout),
  ...JSON.parse(r.data), ts: Number(r.ts), resolvedAt: r.resolved_at, ver: Number(r.ver) });
const dataOf = ({ player, second, turn, dealer, deck, result, result2 }) => JSON.stringify({ player, second, turn, dealer, deck, result, result2 });

export function d1BlackjackStore(db) {
  const ledger = d1ContractsStore(db);
  const ensure = async () => { if (!ready.has(db)) { await ledger.wallet("-"); await db.batch(SCHEMA.map((q) => db.prepare(q))); ready.add(db); } };
  const p = (sql, ...a) => db.prepare(sql).bind(...a);
  const LEDGER = "INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts)";
  const ENOUGH = "(SELECT COALESCE(SUM(amount), 0) FROM ct_ledger WHERE user_id = ?) >= ?";
  // Сума — з записаної роздачі, а не з запиту: хто програв перегони за хід, чужу виплату не підмінить.
  const pay = (h) => p(`${LEDGER} SELECT user_id, user_name, payout, 'blackjack', 'blackjack-win:' || id, ?, resolved_at FROM bj_hands WHERE id = ? AND status = 'done' AND payout > 0`,
    `Блекджек: ${h.second ? "виплата за дві руки" : NOTE[h.result] || ""}`, h.id);

  return {
    async balance(userId) { return (await ledger.wallet(userId)).balance; },
    async get(id) { await ensure(); return rowHand(await p("SELECT * FROM bj_hands WHERE id = ?", id).first()); },
    async live(userId) { await ensure(); return rowHand(await p("SELECT * FROM bj_hands WHERE user_id = ? AND status = 'live'", userId).first()); },

    // Одна транзакція (batch): ставка — лише якщо вистачає грошей і немає незавершеної роздачі; роздача — лише якщо ставку списано.
    async create(h) {
      await ensure();
      const res = await db.batch([
        p(`${LEDGER} SELECT ?, ?, ?, 'blackjack', ?, 'Блекджек: ставка', ? WHERE ${ENOUGH} AND NOT EXISTS (SELECT 1 FROM bj_hands WHERE id = ? OR (user_id = ? AND status = 'live'))`,
          h.userId, h.userName, -h.bet, `blackjack:${h.id}`, h.ts, h.userId, h.bet, h.id, h.userId),
        p(`INSERT OR IGNORE INTO bj_hands (id, user_id, user_name, bet, stake, status, payout, data, ts, resolved_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM ct_ledger WHERE ref = ? AND user_id = ?)`,
          h.id, h.userId, h.userName, h.bet, h.stake, h.status, h.payout, dataOf(h), h.ts, h.resolvedAt, `blackjack:${h.id}`, h.userId),
        pay(h),
      ]);
      return !!res[1]?.meta?.changes;
    },

    // Одна транзакція: хід записується лише якщо ніхто не встиг раніше (та сама версія); подвоєння чи спліт — лише якщо другу ставку списано.
    async save(h, extra) {
      await ensure();
      const ref = `blackjack-${h.second ? "split" : "double"}:${h.id}`;
      const res = await db.batch([
        ...(extra ? [p(`${LEDGER} SELECT ?, ?, ?, 'blackjack', ?, ?, ? WHERE ${ENOUGH} AND EXISTS (SELECT 1 FROM bj_hands WHERE id = ? AND status = 'live' AND ver = ?)`,
          h.userId, h.userName, -extra, ref, `Блекджек: ${h.second ? "спліт" : "подвоєння"}`, h.resolvedAt ?? Date.now(), h.userId, extra, h.id, h.ver)] : []),
        p(`UPDATE bj_hands SET stake = ?, status = ?, payout = ?, data = ?, resolved_at = ?, ver = ver + 1 WHERE id = ? AND status = 'live' AND ver = ?
           ${extra ? "AND EXISTS (SELECT 1 FROM ct_ledger WHERE ref = ? AND user_id = ?)" : ""}`,
          h.stake, h.status, h.payout, dataOf(h), h.resolvedAt, h.id, h.ver, ...(extra ? [ref, h.userId] : [])),
        pay(h),
      ]);
      return !!res[extra ? 1 : 0]?.meta?.changes;
    },
  };
}

let cached = null;
/** blackjackApi(env) → handle(method, path, body, user) */
export function blackjackApi(env) {
  if (!cached || cached.db !== env.GAME_DB) cached = { db: env.GAME_DB, handle: createBlackjackApi(d1BlackjackStore(env.GAME_DB)) };
  return cached.handle;
}
