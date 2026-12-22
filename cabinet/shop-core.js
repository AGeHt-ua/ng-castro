// Магазин сімʼї в кабінеті: учасники витрачають долари з рахунку (той самий рахунок, що поповнюють контракти й запрошення).
// Покупка → гроші одразу списуються, замовлення чекає на керівництво → «Видано» (віддали в грі) або «Скасовано» (гроші повертаються).
// Учасник може сам скасувати замовлення, поки його не видали. Керівництво веде каталог: ціна, залишок, ліміт на людину.
// Той самий код працює у Worker-і (D1) і в демо кабінету на localhost (localStorage).

class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (s, c) => { throw new ApiError(s, c); };
const str = (v, max = 120) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const int = (v, lo, hi, def = 0) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const idOk = (v) => typeof v === "string" && /^[a-z0-9_-]{1,40}$/i.test(v);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const SHOP_CATEGORIES = {
  weapons: { name: "Зброя", emoji: "🔫" },
  cars: { name: "Транспорт", emoji: "🚗" },
  clothes: { name: "Одяг", emoji: "👕" },
  items: { name: "Предмети", emoji: "🎒" },
  services: { name: "Послуги", emoji: "🛠️" },
  other: { name: "Інше", emoji: "✨" },
};
export const SHOP_MAX_PRICE = 100_000_000;
export const SHOP_MAX_QTY = 100;

function cleanItem(x) {
  const image = str(x.image, 400);
  const stock = x.stock === "" || x.stock == null ? null : int(x.stock, 0, 1_000_000, 0);
  return {
    title: str(x.title, 60) || fail(400, "title_required"),
    desc: str(x.desc, 300),
    emoji: str(x.emoji, 8),
    image: /^https:\/\/[^\s"'<>]+$/i.test(image) ? image : "",
    category: SHOP_CATEGORIES[x.category] ? x.category : "other",
    price: int(x.price, 0, SHOP_MAX_PRICE, 0) || fail(400, "bad_price"),
    stock,                                   // null — без обмежень
    limit: int(x.limit, 0, 1000, 0),         // скільки штук одна людина може мати (0 — без ліміту)
    active: x.active !== false,
    sort: int(x.sort, 0, 9999, 100),
  };
}

/**
 * store (async):
 *   listItems() → [item]; getItem(id); putItem(item); delItem(id)
 *   balance(userId) → число
 *   bought(userId, itemId) → скільки штук уже куплено (не рахуючи скасованих)
 *   buy(order, limit) → "ok" | "insufficient" | "out_of_stock" | "changed" | "limit_reached"   — атомарно (limit — штук на людину, 0 — без ліміту): списати гроші, зменшити залишок, створити замовлення
 *   getOrder(id); listOrders({ userId?, status?, limit }) — status "handled" = видані й скасовані
 *   deliver(id, patch) → bool (лише з pending)
 *   cancel(order, patch) → bool (лише з pending; повертає гроші й залишок)
 * opts.onLog(user, action, target, details) — журнал керівництва
 * opts.onOrder(order) — нове замовлення (напр. повідомлення в Discord); помилка не зупиняє покупку
 */
export function createShopApi(store, opts = {}) {
  const now = () => (opts.now ? opts.now() : Date.now());
  const needLead = (u) => { if (!u.lead) fail(403, "forbidden"); };
  const log = async (...a) => { try { await opts.onLog?.(...a); } catch (e) { console.warn("shop log", e); } };
  const sortItems = (list) => list.sort((a, b) => a.sort - b.sort || a.price - b.price || a.title.localeCompare(b.title));

  const routes = {
    "GET /contracts/shop/state": async (u) => {
      const [items, mine, queue, recent, balance] = await Promise.all([
        store.listItems(),
        store.listOrders({ userId: u.id, limit: 50 }),
        u.lead ? store.listOrders({ status: "pending", limit: 200 }) : [],
        u.lead ? store.listOrders({ status: "handled", limit: 40 }) : [],
        store.balance(u.id),
      ]);
      const owned = {};
      for (const o of mine) if (o.status !== "cancelled") owned[o.itemId] = (owned[o.itemId] || 0) + o.qty;
      return {
        me: { id: u.id, name: u.name, lead: !!u.lead }, balance, categories: SHOP_CATEGORIES,
        items: sortItems(items.filter((i) => u.lead || i.active)), owned, mine, queue, recent, serverTime: now(),
      };
    },

    "POST /contracts/shop/buy": async (u, b) => {
      if (!idOk(b?.itemId)) fail(400, "bad_request");
      const item = await store.getItem(b.itemId);
      if (!item || !item.active) fail(404, "item_gone");
      const qty = int(b.qty, 1, SHOP_MAX_QTY, 1);
      if (Number(b.price) !== item.price) fail(409, "price_changed");
      if (item.stock != null && item.stock < qty) fail(409, "out_of_stock");
      if (item.limit && (await store.bought(u.id, item.id)) + qty > item.limit) fail(409, "limit_reached");
      const total = item.price * qty;
      if (total > SHOP_MAX_PRICE * 10) fail(400, "bad_request");
      const order = {
        id: newId(), userId: u.id, userName: str(u.name, 60), itemId: item.id, title: item.title, emoji: item.emoji || SHOP_CATEGORIES[item.category]?.emoji || "",
        qty, price: item.price, total, comment: str(b.comment, 200), status: "pending", ts: now(),
      };
      const res = await store.buy(order, item.limit);
      if (res === "limit_reached") fail(409, "limit_reached");
      if (res === "insufficient") fail(409, "insufficient");
      if (res === "out_of_stock") fail(409, "out_of_stock");
      if (res !== "ok") fail(409, "price_changed");
      if (opts.onOrder) { try { await opts.onOrder(order); } catch (e) { console.warn("onOrder", e); } }
      return { order, balance: await store.balance(u.id) };
    },

    // Скасувати: власне замовлення, поки його не видали, — або будь-яке очікуюче (керівництво, з причиною). Гроші повертаються.
    "POST /contracts/shop/cancel": async (u, b) => {
      if (!idOk(b?.id)) fail(400, "bad_request");
      const o = (await store.getOrder(b.id)) || fail(404, "not_found");
      if (o.userId !== u.id) needLead(u);
      if (o.status !== "pending") fail(409, "already_handled");
      const reason = str(b.reason, 200);
      const ok = await store.cancel(o, { status: "cancelled", reason, handledBy: str(u.name, 60), handledAt: now() });
      if (!ok) fail(409, "already_handled");
      if (o.userId !== u.id) await log(u, "shop_cancel", { id: o.userId, name: o.userName }, { title: o.title, qty: o.qty, total: o.total, reason });
      return { balance: await store.balance(u.id) };
    },

    "POST /contracts/shop/deliver": async (u, b) => {
      needLead(u);
      if (!idOk(b?.id)) fail(400, "bad_request");
      const o = (await store.getOrder(b.id)) || fail(404, "not_found");
      if (o.userId === u.id && !u.owner) fail(403, "own_request");   // своє замовлення видає інший керівник (виняток — голова сімʼї)
      if (o.status !== "pending") fail(409, "already_handled");
      const note = str(b.note, 200);
      if (!(await store.deliver(o.id, { status: "done", reason: note, handledBy: str(u.name, 60), handledAt: now() }))) fail(409, "already_handled");
      await log(u, "shop_deliver", { id: o.userId, name: o.userName }, { title: o.title, qty: o.qty, total: o.total, note });
      return {};
    },

    // ---- Керівництво: каталог ----
    "POST /contracts/shop/item": async (u, b) => {
      needLead(u);
      const prev = idOk(b?.item?.id) ? await store.getItem(b.item.id) : null;
      const item = { id: prev?.id || newId(), ...cleanItem(b?.item || {}) };
      await store.putItem(item);
      const diff = prev ? Object.fromEntries(["title", "price", "stock", "limit", "active"].filter((k) => prev[k] !== item[k]).map((k) => [k, [prev[k], item[k]]])) : null;
      await log(u, "shop_item", null, { title: item.title, created: !prev, price: item.price, diff });
      return { item };
    },
    "POST /contracts/shop/item/delete": async (u, b) => {
      needLead(u);
      if (!idOk(b?.id)) fail(400, "bad_request");
      const prev = await store.getItem(b.id);
      if (!prev) return {};
      await store.delItem(b.id);
      await log(u, "shop_item", null, { title: prev.title, deleted: true });
      return {};
    },
  };

  return async function handle(method, path, body, user) {
    const fn = routes[`${method} ${path}`];
    if (!fn) return { status: 404, data: { ok: false, error: "not_found" } };
    if (!user?.id) return { status: 401, data: { ok: false, error: "unauthorized" } };
    try { return { status: 200, data: { ok: true, ...(await fn(user, body)) } }; }
    catch (e) {
      if (e instanceof ApiError) return { status: e.status, data: { ok: false, error: e.message } };
      console.error("shop api", e);
      return { status: 500, data: { ok: false, error: "server_error" } };
    }
  };
}
