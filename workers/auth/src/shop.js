// Магазин кабінету на D1: товари sh_items, замовлення sh_orders, гроші — рядки ct_ledger з kind 'shop'
// (покупка: ref shop:<id замовлення>, мінус; повернення: ref shop-refund:<id>, плюс). Таблиці створюються самі.
// Правила й перевірки — у спільному ядрі cabinet/shop-core.js (той самий код, що й у демо кабінету).
import { createShopApi } from "../../../cabinet/shop-core.js";

const parse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ct_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '',
     amount INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS ct_ledger_ref ON ct_ledger (ref, user_id) WHERE ref <> ''",
  `CREATE TABLE IF NOT EXISTS sh_items (id TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '{}', price INTEGER NOT NULL, stock INTEGER,
     active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 100, ts INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sh_orders (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '', item_id TEXT NOT NULL,
     title TEXT NOT NULL DEFAULT '', qty INTEGER NOT NULL, price INTEGER NOT NULL, total INTEGER NOT NULL, status TEXT NOT NULL,
     data TEXT NOT NULL DEFAULT '{}', handled_by TEXT NOT NULL DEFAULT '', handled_at INTEGER, ts INTEGER NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS sh_orders_user ON sh_orders (user_id, ts DESC)",
  "CREATE INDEX IF NOT EXISTS sh_orders_status ON sh_orders (status, ts DESC)",
];
const ready = new WeakSet();

const rowItem = (r) => ({ ...parse(r.data, {}), id: r.id, price: Number(r.price), stock: r.stock == null ? null : Number(r.stock), active: !!r.active, sort: Number(r.sort) });
const rowOrder = (r) => {
  const d = parse(r.data, {});
  return { id: r.id, userId: r.user_id, userName: r.user_name, itemId: r.item_id, title: r.title, emoji: d.emoji || "", qty: Number(r.qty), price: Number(r.price),
    total: Number(r.total), comment: d.comment || "", reason: d.reason || "", status: r.status, handledBy: r.handled_by || "", handledAt: r.handled_at, ts: Number(r.ts) };
};

export function d1ShopStore(db) {
  const ensure = async () => { if (!ready.has(db)) { await db.batch(SCHEMA.map((q) => db.prepare(q))); ready.add(db); } };
  const all = async (sql, ...a) => { await ensure(); return (await db.prepare(sql).bind(...a).all()).results || []; };
  const first = async (sql, ...a) => { await ensure(); return db.prepare(sql).bind(...a).first(); };
  const p = (sql, ...a) => db.prepare(sql).bind(...a);
  const balance = async (userId) => Number((await first("SELECT COALESCE(SUM(amount), 0) AS b FROM ct_ledger WHERE user_id = ?", userId))?.b) || 0;

  return {
    balance,
    async listItems() { return (await all("SELECT * FROM sh_items")).map(rowItem); },
    async getItem(id) { const r = await first("SELECT * FROM sh_items WHERE id = ?", id); return r ? rowItem(r) : null; },
    async putItem(it) {
      await ensure();
      const { id, price, stock, active, sort, ...d } = it;
      await p(`INSERT INTO sh_items (id, data, price, stock, active, sort, ts) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET data = excluded.data, price = excluded.price, stock = excluded.stock, active = excluded.active, sort = excluded.sort`,
        id, JSON.stringify(d), price, stock, active ? 1 : 0, sort, Date.now()).run();
    },
    async delItem(id) { await ensure(); await p("DELETE FROM sh_items WHERE id = ?", id).run(); },
    async bought(userId, itemId) {
      return Number((await first("SELECT COALESCE(SUM(qty), 0) AS n FROM sh_orders WHERE user_id = ? AND item_id = ? AND status <> 'cancelled'", userId, itemId))?.n) || 0;
    },

    // Одна транзакція (batch): списання лише якщо вистачає грошей і товар ще є за цією ціною;
    // залишок і замовлення — лише якщо списання відбулося.
    async buy(o, limit = 0) {
      await ensure();
      const ref = `shop:${o.id}`;
      const paid = "EXISTS (SELECT 1 FROM ct_ledger WHERE ref = ? AND user_id = ?)";
      const res = await db.batch([
        p(`INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts)
           SELECT ?, ?, ?, 'shop', ?, ?, ?
           WHERE (SELECT COALESCE(SUM(amount), 0) FROM ct_ledger WHERE user_id = ?) >= ?
             AND EXISTS (SELECT 1 FROM sh_items WHERE id = ? AND active = 1 AND price = ? AND (stock IS NULL OR stock >= ?))
             AND (? = 0 OR (SELECT COALESCE(SUM(qty), 0) FROM sh_orders WHERE user_id = ? AND item_id = ? AND status <> 'cancelled') + ? <= ?)`,
          o.userId, o.userName, -o.total, ref, `Магазин: ${o.title}${o.qty > 1 ? ` × ${o.qty}` : ""}`, o.ts, o.userId, o.total, o.itemId, o.price, o.qty,
          limit, o.userId, o.itemId, o.qty, limit),
        p(`UPDATE sh_items SET stock = stock - ? WHERE id = ? AND stock IS NOT NULL AND ${paid}`, o.qty, o.itemId, ref, o.userId),
        p(`INSERT INTO sh_orders (id, user_id, user_name, item_id, title, qty, price, total, status, data, ts)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ? WHERE ${paid}`,
          o.id, o.userId, o.userName, o.itemId, o.title, o.qty, o.price, o.total, JSON.stringify({ emoji: o.emoji, comment: o.comment }), o.ts, ref, o.userId),
      ]);
      if (res[0]?.meta?.changes) return "ok";
      const item = await this.getItem(o.itemId);
      if (!item || !item.active || item.price !== o.price) return "changed";
      if (item.stock != null && item.stock < o.qty) return "out_of_stock";
      if (limit && (await this.bought(o.userId, o.itemId)) + o.qty > limit) return "limit_reached";
      return "insufficient";
    },

    async getOrder(id) { const r = await first("SELECT * FROM sh_orders WHERE id = ?", id); return r ? rowOrder(r) : null; },
    async listOrders({ userId, status, limit }) {
      const n = limit || 50;
      if (userId) return (await all("SELECT * FROM sh_orders WHERE user_id = ? ORDER BY ts DESC LIMIT ?", userId, n)).map(rowOrder);
      if (status === "handled") return (await all("SELECT * FROM sh_orders WHERE status <> 'pending' ORDER BY handled_at DESC LIMIT ?", n)).map(rowOrder);
      return (await all("SELECT * FROM sh_orders WHERE status = ? ORDER BY ts ASC LIMIT ?", status || "pending", n)).map(rowOrder);
    },
    async deliver(id, x) {
      await ensure();
      const r = await p(`UPDATE sh_orders SET status = 'done', handled_by = ?, handled_at = ?, data = json_set(data, '$.reason', ?) WHERE id = ? AND status = 'pending'`,
        x.handledBy, x.handledAt, x.reason || "", id).run();
      return !!r?.meta?.changes;
    },
    // Скасування: статус лише з pending; повернення грошей (ref shop-refund:<id> — не двічі) і залишку — лише якщо статус змінили саме зараз.
    async cancel(o, x) {
      await ensure();
      const mine = "EXISTS (SELECT 1 FROM sh_orders WHERE id = ? AND status = 'cancelled' AND handled_at = ? AND handled_by = ?)";
      const res = await db.batch([
        p(`UPDATE sh_orders SET status = 'cancelled', handled_by = ?, handled_at = ?, data = json_set(data, '$.reason', ?) WHERE id = ? AND status = 'pending'`,
          x.handledBy, x.handledAt, x.reason || "", o.id),
        p(`INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts) SELECT ?, ?, ?, 'shop', ?, ?, ? WHERE ${mine}`,
          o.userId, o.userName, o.total, `shop-refund:${o.id}`, `Повернення: ${o.title}${o.qty > 1 ? ` × ${o.qty}` : ""}`, x.handledAt, o.id, x.handledAt, x.handledBy),
        p(`UPDATE sh_items SET stock = stock + ? WHERE id = ? AND stock IS NOT NULL AND ${mine}`, o.qty, o.itemId, o.id, x.handledAt, x.handledBy),
      ]);
      return !!res[0]?.meta?.changes;
    },
  };
}

let cached = null;
/** shopApi(env, { onLog, onOrder }) → handle(method, path, body, user) */
export function shopApi(env, opts) {
  if (!cached || cached.db !== env.GAME_DB) cached = { db: env.GAME_DB, handle: createShopApi(d1ShopStore(env.GAME_DB), opts) };
  return cached.handle;
}
