// Магазин сімʼї (кабінет → вкладка «Магазин»): учасники купують за долари з рахунку, керівництво видає в грі.
// API auth.family-castro.com/contracts/shop/*; у демо на localhost (?demo=1) — те саме ядро (shop-core.js) з localStorage.
import { createShopApi, SHOP_CATEGORIES, SHOP_MAX_QTY } from "./shop-core.js?v=20261222a";

const API = "https://auth.family-castro.com";
const root = document.getElementById("cbShop");
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
const dt = (ms) => new Date(ms).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const ERR = {
  insufficient: "Не вистачає грошей на рахунку", out_of_stock: "Цього товару вже немає в наявності", limit_reached: "Ти вже купив максимум цього товару",
  price_changed: "Ціна чи товар щойно змінились — глянь ще раз", item_gone: "Цей товар уже прибрали з магазину", own_request: "Своє замовлення має видати інший керівник", already_handled: "Замовлення вже оброблене",
  forbidden: "Це може тільки керівництво", title_required: "Вкажи назву", bad_price: "Вкажи ціну більше 0", no_access: "Доступ лише для членів сімʼї",
  unauthorized: "Сесія закінчилась — увійди знову", bot_unreachable: "Бот сімʼї не відповідає — спробуй ще раз", network: "Немає звʼязку з сервером",
};
const errText = (c) => ERR[c] || "Помилка: " + c;
const OSTATUS = { pending: ["Очікує видачі", "wait"], done: ["Видано", "done"], cancelled: ["Скасовано", "off"] };

// ---------- транспорт ----------
let call;
if (isDemo) {
  const KEY = "castro.shop.demo.v1";
  const ME = "916397417421738034";
  let s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!s) {
    const it = (id, category, emoji, title, price, desc, x = {}) => ({ id, category, emoji, title, price, desc, image: "", stock: null, limit: 0, active: true, sort: 100, ...x });
    s = {
      items: Object.fromEntries([
        it("pistol", "weapons", "🔫", "Pistol MK2", 25000, "Пістолет з патронами. Видає склад сімʼї."),
        it("vest", "items", "🦺", "Бронежилет", 8000, "Важкий бронежилет, 1 шт."),
        it("medkit", "items", "💊", "Аптечки × 10", 5000, "Набір аптечок для виїздів."),
        it("car", "cars", "🚗", "Авто сімʼї на тиждень", 60000, "Оренда сімейного авто на 7 днів.", { stock: 3 }),
        it("suit", "clothes", "👕", "Форма CASTRO", 15000, "Сімейний комплект одягу.", { limit: 1 }),
        it("tune", "services", "🛠️", "Тюнінг авто", 20000, "Повний тюнінг твого авто в майстерні сімʼї."),
        it("vip", "other", "⭐", "VIP-роль у Discord на 30 днів", 100000, "Окремий колір ніку й доступ до VIP-каналу.", { stock: 5, limit: 1 }),
      ].map((x) => [x.id, x])),
      orders: {},
      ledger: [{ userId: ME, userName: "Dominic Castro", amount: 250000, kind: "manual", ref: "demo-start", note: "Демо: стартовий баланс", ts: Date.now() }],
    };
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  const cl = (v) => JSON.parse(JSON.stringify(v));
  // баланс у демо = рахунок демо-контрактів + рух у магазині
  const otherLedger = () => ["castro.contracts.demo.v3", "castro.roulette.demo.v1", "castro.duel.demo.v1", "castro.blackjack.demo.v1"].flatMap((k) => { try { return JSON.parse(localStorage.getItem(k))?.ledger || []; } catch { return []; } });
  const balance = async (uid) => [...otherLedger(), ...s.ledger].filter((l) => l.userId === uid).reduce((a, l) => a + l.amount, 0);
  const store = {
    balance,
    async listItems() { return cl(Object.values(s.items)); }, async getItem(id) { return s.items[id] ? cl(s.items[id]) : null; },
    async putItem(x) { s.items[x.id] = cl(x); save(); }, async delItem(id) { delete s.items[id]; save(); },
    async bought(uid, iid) { return Object.values(s.orders).filter((o) => o.userId === uid && o.itemId === iid && o.status !== "cancelled").reduce((a, o) => a + o.qty, 0); },
    async buy(o) {
      const it = s.items[o.itemId];
      if (!it || !it.active || it.price !== o.price) return "changed";
      if (it.stock != null && it.stock < o.qty) return "out_of_stock";
      if ((await balance(o.userId)) < o.total) return "insufficient";
      s.ledger.push({ userId: o.userId, userName: o.userName, amount: -o.total, kind: "shop", ref: "shop:" + o.id, note: `Магазин: ${o.title}`, ts: o.ts });
      if (it.stock != null) it.stock -= o.qty;
      s.orders[o.id] = cl(o); save(); return "ok";
    },
    async getOrder(id) { return s.orders[id] ? cl(s.orders[id]) : null; },
    async listOrders({ userId, status, limit }) {
      const l = Object.values(s.orders).filter((o) => userId ? o.userId === userId : status === "handled" ? o.status !== "pending" : o.status === (status || "pending"));
      l.sort((a, b) => status === "pending" ? a.ts - b.ts : status === "handled" ? b.handledAt - a.handledAt : b.ts - a.ts);
      return cl(l.slice(0, limit || 50));
    },
    async deliver(id, x) { const o = s.orders[id]; if (!o || o.status !== "pending") return false; Object.assign(o, x); save(); return true; },
    async cancel(o0, x) {
      const o = s.orders[o0.id]; if (!o || o.status !== "pending") return false;
      Object.assign(o, x);
      s.ledger.push({ userId: o.userId, userName: o.userName, amount: o.total, kind: "shop", ref: "shop-refund:" + o.id, note: `Повернення: ${o.title}`, ts: Date.now() });
      if (s.items[o.itemId]?.stock != null) s.items[o.itemId].stock += o.qty;
      save(); return true;
    },
  };
  // демо-замовлення від інших, щоб керівництво бачило чергу
  if (!Object.keys(s.orders).length) {
    const t = Date.now();
    [["100002", "Kevin Castro", "vest", 2, "Нік Kevin_Castro, після 20:00"], ["100003", "Sem Castro", "medkit", 1, ""]].forEach(([uid, name, iid, qty, comment], i) => {
      const it = s.items[iid]; const id = "demo" + i;
      s.orders[id] = { id, userId: uid, userName: name, itemId: iid, title: it.title, emoji: it.emoji, qty, price: it.price, total: it.price * qty, comment, status: "pending", ts: t - (i + 1) * 3600e3 };
    });
    save();
  }
  const handle = createShopApi(store, {});
  const user = { id: ME, name: "Dominic Castro", lead: true, owner: true };
  call = async (m, p, b) => { const { data } = await handle(m, p, b ? cl(b) : null, user); if (!data.ok) throw new Error(data.error); return data; };
} else {
  call = async (method, path, body) => {
    let r;
    try { r = await fetch(API + path, { method, credentials: "include", cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }); }
    catch { throw new Error("network"); }
    const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
    if (!d.ok) throw new Error(d.error || "server_error");
    return d;
  };
}
function toast(text, ok = true) {
  const t = document.createElement("div");
  t.className = "ct-toast" + (ok ? "" : " is-err"); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3600);
}

// ---------- стан ----------
let S = null, view = "catalog", cat = "", busy = false, loading = false;
const cats = () => S?.categories || SHOP_CATEGORIES;
const catOf = (k) => cats()[k] || cats().other;
const pending = () => (S?.mine || []).filter((o) => o.status === "pending").length;

async function load() {
  if (loading) return; loading = true;
  if (!S) root.innerHTML = `<div class="ct-empty">Завантаження магазину…</div>`;
  try { S = await call("GET", "/contracts/shop/state"); notify(); if (!document.querySelector(".ct-modal")) draw(); }
  catch (e) { if (!S) root.innerHTML = `<div class="ct-empty">${esc(errText(e.message))} <button class="ct-btn ct-btn--ghost" data-shact="reload">Спробувати ще</button></div>`; }
  loading = false;
}
function notify() {
  const n = S?.me?.lead ? S.queue.length : 0;
  const b = document.getElementById("cbShopBadge");
  if (b) { b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n); }
}

// ---------- рендер ----------
function draw() {
  if (!S) return;
  const lead = S.me.lead;
  const tabs = [["catalog", "🛍️", "Каталог", 0], ["orders", "📦", "Мої замовлення", pending()]];
  if (lead) tabs.push(["queue", "👑", "Видача", S.queue.length], ["items", "⚙️", "Товари", 0]);
  if (!tabs.some((t) => t[0] === view)) view = "catalog";
  root.innerHTML = `
    <div class="sh-top">
      <div class="sh-wallet"><span>На рахунку</span><b>${money(S.balance)}</b><small>Заробляй на контрактах і запрошеннях — витрачай тут.</small></div>
      <div class="cb-kinds sh-tabs" role="tablist">${tabs.map(([k, i, n, c]) => `<button class="${view === k ? "is-on" : ""}" data-shview="${k}" role="tab" aria-selected="${view === k}"><span aria-hidden="true">${i}</span>${n}${c ? `<b class="cb-kinds__badge">${c}</b>` : ""}</button>`).join("")}</div>
    </div>
    ${view === "catalog" ? catalog() : view === "orders" ? orders(S.mine) : view === "queue" ? queue() : itemsAdmin()}`;
}

const media = (it, cls = "") => it.image
  ? `<span class="sh-media ${cls}"><img src="${esc(it.image)}" alt="" loading="lazy"></span>`
  : `<span class="sh-media sh-media--${esc(it.category || "other")} ${cls}"><i>${esc(it.emoji || catOf(it.category).emoji)}</i></span>`;

// скільки ще можна купити: залишок, ліміт на людину, гроші
function canBuy(it) {
  const own = S.owned[it.id] || 0;
  const byLimit = it.limit ? Math.max(0, it.limit - own) : SHOP_MAX_QTY;
  const byStock = it.stock == null ? SHOP_MAX_QTY : it.stock;
  const byMoney = it.price ? Math.floor(Math.max(0, S.balance) / it.price) : SHOP_MAX_QTY;
  return { own, max: Math.min(byLimit, byStock, byMoney, SHOP_MAX_QTY), byLimit, byStock, byMoney };
}

function catalog() {
  const items = S.items.filter((i) => i.active);
  if (!items.length) return `<div class="ct-empty">Магазин поки порожній — керівництво ще не додало товарів.${S.me.lead ? ` <button class="ct-btn" data-shact="new">Додати товар</button>` : ""}</div>`;
  const used = [...new Set(items.map((i) => i.category))].filter((k) => cats()[k]);
  if (cat && !used.includes(cat)) cat = "";
  const list = items.filter((i) => !cat || i.category === cat);
  return `
    <div class="sh-cats">${[["", "Усе", "🏷️", items.length], ...Object.entries(cats()).filter(([k]) => used.includes(k)).map(([k, c]) => [k, c.name, c.emoji, items.filter((i) => i.category === k).length])]
      .map(([k, n, e, c]) => `<button class="${cat === k ? "is-on" : ""}" data-shcat="${k}">${e} ${esc(n)} <small>${c}</small></button>`).join("")}</div>
    <div class="sh-grid">${list.map(card).join("")}</div>`;
}
function card(it) {
  const c = canBuy(it);
  const out = it.stock === 0, limit = it.limit && c.byLimit === 0;
  const short = !out && !limit && c.byMoney === 0;
  const btn = out ? `<button class="ct-btn sh-buy" disabled>Немає в наявності</button>`
    : limit ? `<button class="ct-btn sh-buy" disabled>Вже куплено</button>`
    : short ? `<button class="ct-btn sh-buy" disabled>Бракує ${money(it.price - Math.max(0, S.balance))}</button>`
    : `<button class="ct-btn sh-buy" data-shbuy="${esc(it.id)}">Купити</button>`;
  const tags = [
    it.stock != null ? `<span class="sh-tag ${it.stock <= 3 ? "is-hot" : ""}">${it.stock ? `Залишилось: ${it.stock}` : "Розпродано"}</span>` : "",
    it.limit ? `<span class="sh-tag">Ліміт: ${it.limit} на людину${c.own ? ` · у тебе ${c.own}` : ""}</span>` : c.own ? `<span class="sh-tag">У тебе: ${c.own}</span>` : "",
  ].join("");
  return `<article class="sh-card${out || limit ? " is-off" : ""}">
    ${media(it)}
    <div class="sh-card__body">
      <span class="sh-cat">${catOf(it.category).emoji} ${esc(catOf(it.category).name)}</span>
      <h3>${esc(it.title)}</h3>
      ${it.desc ? `<p>${esc(it.desc)}</p>` : ""}
      ${tags ? `<div class="sh-tags">${tags}</div>` : ""}
    </div>
    <div class="sh-card__foot"><b class="sh-price">${money(it.price)}</b>${btn}</div>
  </article>`;
}

function orderRow(o, admin) {
  const [label, key] = OSTATUS[o.status] || [o.status, "wait"];
  return `<li class="sh-order sh-order--${key}">
    <span class="sh-order__i" aria-hidden="true">${esc(o.emoji || "🛍️")}</span>
    <span class="sh-order__b">
      <b>${esc(o.title)}${o.qty > 1 ? ` × ${o.qty}` : ""}</b>
      <small>${admin ? `<em>${esc(o.userName)}</em> · ` : ""}${esc(dt(o.ts))}${o.comment ? ` · «${esc(o.comment)}»` : ""}</small>
      ${o.status !== "pending" && (o.handledBy || o.reason) ? `<small class="sh-order__r">${o.status === "done" ? "Видав" : "Скасував"}: ${esc(o.handledBy || "—")}${o.reason ? ` — ${esc(o.reason)}` : ""}</small>` : ""}
    </span>
    <span class="sh-order__m"><b>${money(o.total)}</b><span class="sh-st sh-st--${key}">${label}</span></span>
    ${o.status === "pending" ? `<span class="sh-order__a">${admin
      ? `<button class="ct-btn" data-shdone="${esc(o.id)}">✓ Видано</button><button class="ct-btn ct-btn--ghost" data-shcancel="${esc(o.id)}" data-admin="1">Скасувати</button>`
      : `<button class="ct-btn ct-btn--ghost" data-shcancel="${esc(o.id)}">Скасувати</button>`}</span>` : ""}
  </li>`;
}
function orders(list) {
  if (!list.length) return `<div class="ct-empty">Ти ще нічого не купував. Загляни в <button class="sf-link2" data-shview="catalog">каталог</button>.</div>`;
  return `<p class="sh-hint">Після покупки гроші одразу списуються, а керівництво видає товар у грі. Поки замовлення не видали — його можна скасувати, гроші повернуться.</p>
    <ul class="sh-orders">${list.map((o) => orderRow(o, false)).join("")}</ul>`;
}
function queue() {
  const sum = S.queue.reduce((a, o) => a + o.total, 0);
  return `<div class="sh-qhead"><b>${S.queue.length}</b><span>${S.queue.length ? `замовлень чекають на видачу · на ${money(sum)}` : "Черга порожня — усе видано 👌"}</span></div>
    ${S.queue.length ? `<ul class="sh-orders">${S.queue.map((o) => orderRow(o, true)).join("")}</ul>` : ""}
    ${S.recent.length ? `<h4 class="sf-h4">Нещодавно оброблені</h4><ul class="sh-orders sh-orders--dim">${S.recent.map((o) => orderRow(o, true)).join("")}</ul>` : ""}`;
}
function itemsAdmin() {
  return `<div class="sh-adm-head"><p class="sh-hint">Товари бачать усі члени сімʼї. Приховані — лише керівництво. Залишок порожній — без обмежень.</p>
      <button class="ct-btn" data-shact="new">+ Новий товар</button></div>
    ${S.items.length ? `<div class="sh-adm">${S.items.map((it) => `<div class="sh-adm__row${it.active ? "" : " is-off"}">
      ${media(it, "sh-media--sm")}
      <span class="sh-adm__t"><b>${esc(it.title)}</b><small>${catOf(it.category).emoji} ${esc(catOf(it.category).name)}${it.active ? "" : " · приховано"}</small></span>
      <span class="sh-adm__n"><b>${money(it.price)}</b><small>ціна</small></span>
      <span class="sh-adm__n"><b>${it.stock == null ? "∞" : it.stock}</b><small>залишок</small></span>
      <span class="sh-adm__n"><b>${it.limit || "—"}</b><small>ліміт</small></span>
      <span class="sh-adm__a"><button class="ct-btn ct-btn--ghost" data-shedit="${esc(it.id)}">Змінити</button><button class="ct-btn ct-btn--ghost" data-shtoggle="${esc(it.id)}">${it.active ? "Сховати" : "Показати"}</button><button class="ct-btn ct-btn--ghost" data-shdel="${esc(it.id)}" title="Видалити">✕</button></span>
    </div>`).join("")}</div>` : `<div class="ct-empty">Товарів ще немає.</div>`}`;
}

// ---------- модальні вікна ----------
function modal(html, onSubmit, onInput) {
  const m = document.createElement("div");
  m.className = "ct-modal";
  m.innerHTML = `<form class="ct-modal__box sh-modal">${html}</form>`;
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) m.remove(); });
  const f = m.querySelector("form");
  f.onsubmit = (e) => { e.preventDefault(); onSubmit(f, m); };
  if (onInput) { f.addEventListener("input", () => onInput(f)); onInput(f); }
  document.body.appendChild(m);
  return m;
}

function buyDialog(it) {
  const c = canBuy(it);
  if (c.max < 1) return toast(errText(c.byMoney === 0 ? "insufficient" : c.byStock === 0 ? "out_of_stock" : "limit_reached"), false);
  const m = modal(`
    <h3>Покупка</h3>
    <div class="sh-buyhead">${media(it)}<div><span class="sh-cat">${catOf(it.category).emoji} ${esc(catOf(it.category).name)}</span><b>${esc(it.title)}</b>${it.desc ? `<p>${esc(it.desc)}</p>` : ""}</div></div>
    ${c.max > 1 ? `<label>Кількість <small>(до ${c.max})</small><span class="sh-qty"><button type="button" data-q="-1">−</button><input name="qty" type="number" min="1" max="${c.max}" value="1"><button type="button" data-q="1">+</button></span></label>` : `<input name="qty" type="hidden" value="1">`}
    <label>Коментар для керівництва <small>(необовʼязково)</small><input name="comment" maxlength="200" placeholder="Нік у грі, коли зручно забрати…"></label>
    <div class="sh-sum">
      <span>Ціна<b>${money(it.price)}</b></span><span>Разом<b data-total></b></span><span>Залишиться на рахунку<b data-after></b></span>
    </div>
    <p class="sh-hint">Гроші спишуться одразу. Товар видасть керівництво в грі — статус видно в «Моїх замовленнях».</p>
    <div class="ct-actions ct-actions--end"><button type="button" class="ct-btn ct-btn--ghost" data-close>Скасувати</button><button class="ct-btn" data-ok>Купити</button></div>`,
  (f, m) => {
    const qty = Math.max(1, Math.min(c.max, Math.trunc(+f.qty.value) || 1));
    act(async () => {
      await call("POST", "/contracts/shop/buy", { itemId: it.id, qty, price: it.price, comment: f.comment.value });
      m.remove(); view = "orders";
      window.dispatchEvent(new Event("castro:wallet"));
    }, `Куплено: ${it.title}${qty > 1 ? ` × ${qty}` : ""}`);
  },
  (f) => {
    const qty = Math.max(1, Math.min(c.max, Math.trunc(+f.qty.value) || 1));
    f.querySelector("[data-total]").textContent = money(it.price * qty);
    f.querySelector("[data-after]").textContent = money(S.balance - it.price * qty);
    f.querySelector("[data-ok]").textContent = `Купити за ${money(it.price * qty)}`;
  });
  m.querySelectorAll("[data-q]").forEach((b) => b.addEventListener("click", () => {
    const i = m.querySelector('input[name="qty"]'); i.value = Math.max(1, Math.min(c.max, (+i.value || 1) + +b.dataset.q)); i.dispatchEvent(new Event("input", { bubbles: true }));
  }));
  m.querySelector('input[name="comment"]').focus();
}

function itemEditor(it) {
  const opts = Object.entries(cats()).map(([k, c]) => `<option value="${k}"${(it?.category || "other") === k ? " selected" : ""}>${c.emoji} ${esc(c.name)}</option>`).join("");
  modal(`
    <h3>${it ? "Редагування товару" : "Новий товар"}</h3>
    <div class="ct-grid2">
      <label>Назва<input name="title" required maxlength="60" value="${esc(it?.title || "")}"></label>
      <label>Категорія<select name="category">${opts}</select></label>
    </div>
    <label>Опис<textarea name="desc" rows="2" maxlength="300">${esc(it?.desc || "")}</textarea></label>
    <div class="ct-grid2">
      <label>Ціна, $<input name="price" type="number" min="1" required value="${it?.price ?? ""}"></label>
      <label>Залишок <small>(порожньо — без обмежень)</small><input name="stock" type="number" min="0" value="${it?.stock ?? ""}"></label>
      <label>Ліміт на людину <small>(0 — без ліміту)</small><input name="limit" type="number" min="0" value="${it?.limit ?? 0}"></label>
      <label>Порядок у списку<input name="sort" type="number" min="0" value="${it?.sort ?? 100}"></label>
      <label>Емодзі<input name="emoji" maxlength="8" value="${esc(it?.emoji || "")}" placeholder="🔫"></label>
      <label>Картинка <small>(посилання https, необовʼязково)</small><input name="image" type="url" value="${esc(it?.image || "")}" placeholder="https://…"></label>
    </div>
    <label class="ct-check"><input type="checkbox" name="active"${it?.active === false ? "" : " checked"}> Показувати в магазині</label>
    <div class="ct-actions ct-actions--end"><button type="button" class="ct-btn ct-btn--ghost" data-close>Скасувати</button><button class="ct-btn">Зберегти</button></div>`,
  (f, m) => {
    const item = { id: it?.id, title: f.title.value, category: f.category.value, desc: f.desc.value, price: +f.price.value, stock: f.stock.value === "" ? null : +f.stock.value,
      limit: +f.limit.value || 0, sort: +f.sort.value || 100, emoji: f.emoji.value, image: f.image.value.trim(), active: f.active.checked };
    act(async () => { await call("POST", "/contracts/shop/item", { item }); m.remove(); }, it ? "Товар збережено" : "Товар додано");
  });
}

// ---------- дії ----------
async function act(fn, okText) {
  if (busy) return; busy = true;
  try { await fn(); if (okText) toast(okText); }
  catch (e) { toast(errText(e.message), false); }
  busy = false;
  await load();
}

root.addEventListener("click", (e) => {
  const t = e.target.closest("[data-shview],[data-shcat],[data-shbuy],[data-shcancel],[data-shdone],[data-shedit],[data-shtoggle],[data-shdel],[data-shact]");
  if (!t || !S && !t.dataset.shact) return;
  const d = t.dataset;
  const item = (id) => S.items.find((x) => x.id === id);
  if (d.shview) { view = d.shview; draw(); return; }
  if (d.shcat != null) { cat = d.shcat; draw(); return; }
  if (d.shbuy) { const it = item(d.shbuy); if (it) buyDialog(it); return; }
  if (d.shcancel) {
    const o = [...S.mine, ...S.queue].find((x) => x.id === d.shcancel); if (!o) return;
    if (d.admin) {
      const reason = prompt(`Скасувати замовлення ${o.userName}: «${o.title}» на ${money(o.total)}?\nГроші повернуться на рахунок. Причина (необовʼязково):`, "");
      if (reason === null) return;
      act(() => call("POST", "/contracts/shop/cancel", { id: o.id, reason }), "Замовлення скасовано, гроші повернуто");
    } else if (confirm(`Скасувати замовлення «${o.title}»? ${money(o.total)} повернеться на рахунок.`)) {
      act(async () => { await call("POST", "/contracts/shop/cancel", { id: o.id }); window.dispatchEvent(new Event("castro:wallet")); }, "Замовлення скасовано, гроші повернуто");
    }
    return;
  }
  if (d.shdone) {
    const o = S.queue.find((x) => x.id === d.shdone); if (!o) return;
    if (confirm(`Позначити «${o.title}${o.qty > 1 ? ` × ${o.qty}` : ""}» для ${o.userName} як видане?\nПознач ДО передачі товару в грі: після цього покупець уже не скасує замовлення й не поверне гроші.`)) act(() => call("POST", "/contracts/shop/deliver", { id: o.id }), "Позначено як видане");
    return;
  }
  if (d.shedit) { itemEditor(item(d.shedit)); return; }
  if (d.shtoggle) { const it = item(d.shtoggle); if (it) act(() => call("POST", "/contracts/shop/item", { item: { ...it, active: !it.active } }), it.active ? "Товар приховано" : "Товар знову в магазині"); return; }
  if (d.shdel) { const it = item(d.shdel); if (it && confirm(`Видалити «${it.title}» з магазину?\nВже зроблені замовлення залишаться.`)) act(() => call("POST", "/contracts/shop/item/delete", { id: it.id }), "Товар видалено"); return; }
  if (d.shact === "new") { itemEditor(null); return; }
  if (d.shact === "reload") { S = null; load(); }
});

// Стан тягнемо, щойно кабінет відкрив доступ: керівництво бачить число замовлень на видачу на будь-якій вкладці.
// Поки відкрите вікно покупки чи редактор — не перемальовуємо.
let started = false;
const panel = () => document.querySelector('[data-panel="shop"]');
const tryStart = () => {
  if (started || document.getElementById("cbApp")?.hidden) return;
  started = true; load();
  setInterval(() => { if (!busy && !document.hidden && !document.querySelector(".ct-modal") && (!panel()?.hidden || S?.me?.lead)) load(); }, 60000);
};
new MutationObserver(tryStart).observe(document.getElementById("cabinet"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
// рахунок змінився (прийняли звіт тощо) — оновлюємо баланс у магазині
window.addEventListener("castro:wallet", () => { if (started && !busy) load(); });
tryStart();
