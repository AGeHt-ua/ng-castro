// Рулетка кабінету на D1: кожен спін — один рядок ct_ledger з kind 'roulette' (ref roulette:<id>), сума = виграш − ставка.
// Правила й перевірки — у спільному ядрі cabinet/roulette-core.js (той самий код, що й у демо кабінету).
import { createRouletteApi } from "../../../cabinet/roulette-core.js";
import { d1ContractsStore } from "./contracts.js";   // взаємний імпорт із contracts.js — безпечно: викликається лише під час запиту

export function d1RouletteStore(db) {
  const ledger = d1ContractsStore(db);
  const balance = async (userId) => (await ledger.wallet(userId)).balance;   // той самий рахунок; заодно створює ct_ledger, якщо його ще немає
  return {
    balance,
    // Один запит: рядок зʼявиться лише якщо на рахунку є вся ставка — паралельні спіни не заведуть у мінус.
    async settle(x) {
      await balance(x.userId);
      const res = await db.prepare(`INSERT INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts)
        SELECT ?, ?, ?, 'roulette', ?, ?, ? WHERE (SELECT COALESCE(SUM(amount), 0) FROM ct_ledger WHERE user_id = ?) >= ?`)
        .bind(x.userId, x.userName, x.delta, `roulette:${x.id}`, x.note, x.ts, x.userId, x.bet).run();
      return !!res?.meta?.changes;
    },
  };
}

let cached = null;
/** rouletteApi(env) → handle(method, path, body, user) */
export function rouletteApi(env) {
  if (!cached || cached.db !== env.GAME_DB) cached = { db: env.GAME_DB, handle: createRouletteApi(d1RouletteStore(env.GAME_DB)) };
  return cached.handle;
}
