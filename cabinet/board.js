// Дошка сімʼї на головній кабінету («Огляд»): оголошення й новини від керівництва + дні народження.
// API auth.family-castro.com/board/*; у демо на localhost (?demo=1) — те саме ядро (board-core.js) з localStorage.
import { createBoardApi, BOARD_TAGS, POINT_ICONS } from "./board-core.js?v=20261222e";

const API = "https://auth.family-castro.com";
const root = document.getElementById("cbBoard");
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
const safeUrl = (u) => (/^https:\/\/(cdn|media)\.discordapp\.(com|net)\//.test(String(u || "")) ? String(u) : "");
const avatar = (p) => {
  const url = safeUrl(p?.avatar);
  return url ? `<img class="bd-ava" src="${esc(url)}" alt="" loading="lazy">` : `<span class="bd-ava cb-ava">${esc((p?.name || "?").trim().charAt(0).toUpperCase() || "?")}</span>`;
};
const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
const dayMonth = (ddmm) => { const [d, m] = String(ddmm).split(".").map(Number); return `${d} ${MONTHS[m - 1] || ""}`; };
const plural = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many; };
const inDays = (n) => (n === 1 ? "завтра" : `через ${n} ${plural(n, "день", "дні", "днів")}`);
const when = (ms) => {
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 2) return "щойно";
  if (mins < 60) return `${mins} хв тому`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)} год тому`;
  return new Date(ms).toLocaleDateString("uk-UA", { day: "numeric", month: "long" });
};
const ERR = {
  forbidden: "Це може тільки керівництво", name_required: "Вкажи назву точки", bad_coords: "Постав точку на карті або впиши X і Y", points_limit: "Забагато точок — видали зайві", bad_shape: "Обведи зону на карті", title_required: "Вкажи заголовок", no_access: "Доступ лише для членів сімʼї",
  unauthorized: "Сесія закінчилась — увійди знову", bot_unreachable: "Бот сімʼї не відповідає — спробуй ще раз", network: "Немає звʼязку з сервером",
};
const errText = (c) => ERR[c] || "Помилка: " + c;

// ---------- транспорт ----------
let call;
if (isDemo) {
  const KEY = "castro.board.demo.v1";
  const ME = "916397417421738034";
  let s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!s?.posts) {
    const t = Date.now();
    s = { posts: {
      p1: { id: "p1", title: "Збір на війну сімей у суботу", text: "Субота, 20:00 — захищаємо квадрат #14.\nУсім бійцям бути в Discord за 15 хвилин до початку. Броня й аптечки — зі складу сімʼї.", tag: "important", pinned: true, byId: ME, byName: "Dominic Castro", ts: t - 3 * 3600e3 },
      p2: { id: "p2", title: "Новий товар у магазині", text: "У магазині кабінету зʼявилась форма CASTRO. Купуй за долари з рахунку — видамо в грі.", tag: "news", pinned: false, byId: "10", byName: "Don Castro", ts: t - 26 * 3600e3 },
      p3: { id: "p3", title: "Відділ «Фарм» шукає людей на контракти", text: "Хто хоче заробити на рибалці цього тижня — пишіть начальнику відділу.", tag: "announce", pinned: false, byId: "13", byName: "Sem Castro", ts: t - 4 * 86400e3 },
    } };
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  const cl = (v) => JSON.parse(JSON.stringify(v));
  const store = {
    async listPosts(limit) { return cl(Object.values(s.posts)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.ts - a.ts).slice(0, limit); },
    async getPost(id) { return s.posts[id] ? cl(s.posts[id]) : null; },
    async putPost(p) { s.posts[p.id] = cl(p); save(); },
    async delPost(id) { delete s.posts[id]; save(); },
    async getPoints() { return cl(s.points || []); },
    async setPoints(list) { s.points = cl(list); save(); },
    async getMap() { return cl(s.map || { minRank: 0, items: [] }); },
    async setMap(m) { s.map = cl(m); save(); },
  };
  const now = new Date();
  const ddmm = (plus) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + plus); return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`; };
  const members = [["12", "Kevin Castro | 9499", 0], ["13", "Sem Castro | 4410", 3], [ME, "Dominic Castro | 256", 9], ["11", "Aileen Castro | 77", 21], ["14", "Kaluvan Castro | 318", 40], ["15", "Oleh Castro | 52", 95], ["10", "Don Castro | 1", 200]]
    .map(([id, name, plus]) => ({ id, name, avatar: null, birth_date: ddmm(plus) }));
  const handle = createBoardApi(store, { listMembers: async () => members, today: () => ({ y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }) });
  const user = { id: ME, name: "Dominic Castro", lead: !/nolead/.test(location.search), rank: 13 };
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

// ---------- стан і рендер ----------
let S = null, busy = false, loading = false;
const open = new Set();                       // розгорнуті довгі оголошення
const tagOf = (k) => (S?.tags || BOARD_TAGS)[k] || BOARD_TAGS.announce;

async function load() {
  if (loading) return; loading = true;
  try { S = await call("GET", "/board/state"); if (!document.querySelector(".ct-modal")) draw(); }
  catch (e) { if (!S) root.innerHTML = `<article class="cb-card bd-posts"><div class="ct-empty">${esc(errText(e.message))} <button class="ct-btn ct-btn--ghost" data-bd="reload">Спробувати ще</button></div></article>`; }
  loading = false;
}

const postCard = (p) => {
  const t = tagOf(p.tag);
  const long = p.text.length > 260 || p.text.split("\n").length > 4;
  return `<li class="bd-post bd-post--${esc(p.tag)}${p.pinned ? " is-pinned" : ""}">
    <div class="bd-post__top"><span class="bd-tag bd-tag--${esc(p.tag)}">${t.emoji} ${esc(t.name)}</span>${p.pinned ? `<span class="bd-pin" title="Закріплено">📌 Закріплено</span>` : ""}
      ${S.me.lead ? `<span class="bd-post__tools"><button data-bd="edit" data-id="${esc(p.id)}" title="Редагувати" aria-label="Редагувати">✎</button><button data-bd="del" data-id="${esc(p.id)}" title="Видалити" aria-label="Видалити">✕</button></span>` : ""}</div>
    <h3>${esc(p.title)}</h3>
    ${p.text ? `<p class="bd-post__text${long && !open.has(p.id) ? " is-clamped" : ""}">${esc(p.text)}</p>${long ? `<button class="bd-more" data-bd="more" data-id="${esc(p.id)}">${open.has(p.id) ? "Згорнути" : "Читати повністю"}</button>` : ""}` : ""}
    <div class="bd-post__meta"><b>${esc(p.byName || "Керівництво")}</b> · ${esc(when(p.ts))}${p.editedAt ? " · змінено" : ""}</div>
  </li>`;
};

function draw() {
  if (!S) return;
  const posts = S.posts || [];
  const today = (S.birthdays || []).filter((b) => b.inDays === 0);
  const later = (S.birthdays || []).filter((b) => b.inDays > 0);
  const next = later[0], rest = later.slice(1);
  const mine = (b) => (String(b.id) === String(S.me.id) ? " is-me" : "");
  root.innerHTML = `
    <article class="cb-card bd-posts">
      <header class="cb-card__head"><span class="cb-card__icon">📌</span><h2>Дошка сімʼї</h2>
        ${S.me.lead ? `<button class="ct-btn bd-add" data-bd="new">＋ Оголошення</button>` : `<span class="cb-card__tag">${posts.length ? `${posts.length} ${plural(posts.length, "запис", "записи", "записів")}` : ""}</span>`}</header>
      ${posts.length ? `<ul class="bd-list">${posts.map(postCard).join("")}</ul>`
        : `<div class="bd-none"><b>Тут поки тихо</b><span>${S.me.lead ? "Напиши перше оголошення — його побачить уся сімʼя." : "Оголошення й новини від керівництва зʼявляться тут."}</span></div>`}
    </article>
    <article class="cb-card bd-bdays">
      <header class="cb-card__head"><span class="cb-card__icon">🎂</span><h2>Дні народження</h2></header>
      ${today.map((b) => `<div class="bd-today${mine(b)}">${avatar(b)}<span><small>Сьогодні святкує</small><b>${esc(b.name)}</b><em>🎁 +${money(S.gift)} від сімʼї</em></span><i aria-hidden="true">🎉</i></div>`).join("")}
      ${next ? `<div class="bd-next${mine(next)}"><div class="bd-next__head"><span class="ov-label">Наступний</span><em>${esc(inDays(next.inDays))}</em></div><div class="bd-next__row">${avatar(next)}<span><b>${esc(next.name)}</b><small>${esc(dayMonth(next.date))}</small></span></div></div>` : ""}
      ${rest.length ? `<ul class="bd-soon">${rest.map((b) => `<li class="${mine(b).trim()}">${avatar(b)}<span><b>${esc(b.name)}</b><small>${esc(dayMonth(b.date))} · ${esc(inDays(b.inDays))}</small></span></li>`).join("")}</ul>` : ""}
      ${today.length || next ? `<p class="cb-note">У день народження сімʼя дарує ${money(S.gift)} на рахунок.</p>` : `<div class="bd-none"><b>Дат ще немає</b><span>Дні народження беруться з анкет у боті.</span></div>`}
    </article>`;
}

// ---------- редактор (керівництво) ----------
function editor(p) {
  const m = document.createElement("div");
  m.className = "ct-modal";
  m.innerHTML = `<form class="ct-modal__box bd-modal">
    <h3>${p ? "Редагування" : "Нове оголошення"}</h3>
    <div class="bd-tags" role="radiogroup" aria-label="Тип">${Object.entries(S.tags || BOARD_TAGS).map(([k, t]) =>
      `<label class="bd-tagpick"><input type="radio" name="tag" value="${esc(k)}"${(p?.tag || "announce") === k ? " checked" : ""}><span class="bd-tag bd-tag--${esc(k)}">${t.emoji} ${esc(t.name)}</span></label>`).join("")}</div>
    <label>Заголовок<input name="title" required maxlength="80" value="${esc(p?.title || "")}" placeholder="Коротко: про що це"></label>
    <label>Текст <small>(необовʼязково, до 1500 символів)</small><textarea name="text" rows="6" maxlength="1500" placeholder="Деталі: коли, де, що потрібно">${esc(p?.text || "")}</textarea></label>
    <label class="ct-check"><input type="checkbox" name="pinned"${p?.pinned ? " checked" : ""}> Закріпити вгорі дошки</label>
    <div class="ct-actions ct-actions--end"><button type="button" class="ct-btn ct-btn--ghost" data-close>Скасувати</button><button class="ct-btn">${p ? "Зберегти" : "Опублікувати"}</button></div>
  </form>`;
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) m.remove(); });
  const f = m.querySelector("form");
  f.onsubmit = (e) => {
    e.preventDefault();
    const post = { id: p?.id, title: f.title.value, text: f.text.value, tag: f.tag.value, pinned: f.pinned.checked };
    act(async () => {
      const r = await call("POST", "/board/post", { post }); m.remove();
      if (r.discord === false) toast("На дошці є, але в Discord не надіслано — бот не відповів", false);
    }, p ? "Збережено" : "Опубліковано");
  };
  document.body.appendChild(m);
  f.title.focus();
}

async function act(fn, okText) {
  if (busy) return; busy = true;
  try { await fn(); toast(okText); await load(); }
  catch (e) { toast(errText(e.message), false); }
  busy = false;
}

root.addEventListener("click", (e) => {
  const b = e.target.closest("[data-bd]");
  if (!b) return;
  const p = (S?.posts || []).find((x) => x.id === b.dataset.id);
  if (b.dataset.bd === "reload") load();
  else if (b.dataset.bd === "new") editor(null);
  else if (b.dataset.bd === "edit" && p) editor(p);
  else if (b.dataset.bd === "more" && p) { open.has(p.id) ? open.delete(p.id) : open.add(p.id); draw(); }
  else if (b.dataset.bd === "del" && p && confirm(`Видалити «${p.title}» з дошки?`)) act(() => call("POST", "/board/delete", { id: p.id }), "Видалено");
});

// ---------- редактор карти: точки (і зони) на карті GTA ----------
// Один редактор на дві карти: публічні точки сторінки «Сімʼя» (Керівництво → Керування) і закрита карта сімʼї (розділ «Карта»).
const CALIB = { ax: 13.45, ay: 3.44, aX: -4000, aY: 8000, bx: 78.2, by: 99.53, bX: 4000, bY: -4000 };   // як у info/family.js
// свої перерахунки, а не toWorld/fromWorld рушія: ті читають getDb(), а наш getDb сам будує точки
const lin = (v, a0, a1, b0, b1) => b0 + ((v - a0) * (b1 - b0)) / (a1 - a0);
const toPct = (p) => ({ x: lin(p.X, CALIB.aX, CALIB.bX, CALIB.ax, CALIB.bx), y: lin(p.Y, CALIB.aY, CALIB.bY, CALIB.ay, CALIB.by) });
const toXY = (p) => ({ X: Math.round(lin(p.x, CALIB.ax, CALIB.bx, CALIB.aX, CALIB.bX)), Y: Math.round(lin(p.y, CALIB.ay, CALIB.by, CALIB.aY, CALIB.bY)) });
const ZONE_MAX = 120;      // як ZONE_POINTS_LIMIT у ядрі: довгий штрих олівця проріджуємо
const thin = (sh) => (sh.length <= ZONE_MAX ? sh : Array.from({ length: ZONE_MAX }, (_, i) => sh[Math.floor((i * sh.length) / ZONE_MAX)]));

// cfg: { title, icon, hint, modUrl, zones, limit, load() → { items, canEdit, icons, colors }, save(item) → { item, items }, del(id) → { items } }
function mapEditor(node, cfg) {
  node.innerHTML = `<header class="cb-card__head"><span class="cb-card__icon">${cfg.icon}</span><h2>${cfg.title}</h2><span class="cb-card__tag" data-pt="count"></span></header>
    <p class="sf-note sf-note--top" data-pt="hint"></p>
    <div class="pt-grid"><div class="pt-map"></div>
      <div class="pt-side">
        <div class="pt-form" hidden>
          ${cfg.zones ? `<div class="cb-kinds pt-kind"><button type="button" data-pt="kind" data-kind="point">📍 Точка</button><button type="button" data-pt="kind" data-kind="zone">⬡ Зона</button></div>` : ""}
          <label>Назва<input class="sf-in" name="name" maxlength="40" placeholder="Напр.: Склад сімʼї"></label>
          <label>Опис <small>(необовʼязково)</small><input class="sf-in" name="note" maxlength="120" placeholder="Напр.: район, що тут є"></label>
          <div data-pt="point-only">
            <div class="pt-icons" role="radiogroup" aria-label="Значок"></div>
            <div class="pt-xy"><label>X<input class="sf-in" name="X" type="number" min="-4000" max="4000" step="1"></label><label>Y<input class="sf-in" name="Y" type="number" min="-4000" max="8000" step="1"></label></div>
          </div>
          <div data-pt="zone-only">
            <div class="pt-colors" role="radiogroup" aria-label="Колір зони"></div>
            <p class="sf-note">Обведи зону на карті мишкою («Олівець»), далі підправ вершини («Точки»). Рухати карту — «Рух».</p>
            <button type="button" class="ct-btn ct-btn--ghost" data-pt="redraw">Намалювати заново</button>
          </div>
          <div class="ct-actions"><button type="button" class="ct-btn" data-pt="save">Зберегти</button><button type="button" class="ct-btn ct-btn--ghost" data-pt="new">＋ Нова</button><button type="button" class="ct-btn ct-btn--ghost" data-pt="del">Видалити</button></div>
        </div>
        <ul class="pt-list"></ul>
      </div></div>`;
  let items = [], cur = { kind: "point" }, map = null, draw = null, drawKey = null, canEdit = false, colors = [], startDrawing = null;
  const $ = (sel) => node.querySelector(sel);
  const inp = (n) => $(`[name="${n}"]`);
  const mapEl = $(".pt-map");
  const kindOf = (p) => (p.kind === "zone" ? "zone" : "point");
  const hasXY = (p) => Number.isFinite(p.X) && Number.isFinite(p.Y);
  const spots = () => {
    const list = items.map((p) => (p.id === cur.id ? { ...p, ...cur } : p));
    if (!cur.id && kindOf(cur) === "point" && hasXY(cur)) list.push({ ...cur, id: "new", name: cur.name || "Нова точка" });
    return list.filter((p) => (kindOf(p) === "zone" ? p.shape?.length >= 3 : hasXY(p))).map((p) => kindOf(p) === "zone"
      ? { id: p.id, name: p.name, water: "zn", fill: p.color, shape: p.shape.map(([X, Y]) => { const q = toPct({ X, Y }); return [q.x, q.y]; }) }
      : { id: p.id, name: p.name, icon: p.icon, water: "pt", r: p.icon ? 7 : 4, ...toPct(p) });
  };
  const redraw = () => map?.redraw({ selected: cur.id || "new" });
  // зона в роботі — панель малювання рушія (draw.js); для точки її прибираємо
  const syncDraw = () => {
    const key = canEdit && kindOf(cur) === "zone" ? cur.id || "new" : null;
    if (key === drawKey || !map) return;
    draw?.stop(); draw = null; drawKey = key;
    if (!key) return;
    draw = startDrawing(map, mapEl, { id: key, shape: (cur.shape || []).map(([X, Y]) => { const q = toPct({ X, Y }); return [q.x, q.y]; }),
      onChange: (sh) => { cur.shape = thin(sh).map(([x, y]) => { const w = toXY({ x, y }); return [w.X, w.Y]; }); } });
  };
  const sync = () => {
    const zone = kindOf(cur) === "zone";
    for (const k of ["name", "note", "X", "Y"]) inp(k).value = cur[k] ?? "";
    $(".pt-form").hidden = !canEdit;
    $('[data-pt="point-only"]').hidden = zone;
    $('[data-pt="zone-only"]').hidden = !zone;
    $('[data-pt="del"]').hidden = !cur.id;
    node.querySelectorAll('[data-pt="kind"]').forEach((b) => { b.classList.toggle("is-on", b.dataset.kind === kindOf(cur)); b.disabled = !!cur.id; });
    node.querySelectorAll('[data-pt="icon"]').forEach((b) => b.classList.toggle("is-on", b.dataset.icon === (cur.icon || "")));
    node.querySelectorAll('[data-pt="color"]').forEach((b) => b.classList.toggle("is-on", b.dataset.color === (cur.color || colors[0])));
    $('[data-pt="count"]').textContent = `${items.length} з ${cfg.limit}`;
    $('[data-pt="hint"]').textContent = canEdit ? cfg.hint : cfg.hintView || cfg.hint;
    $(".pt-list").innerHTML = items.map((p) => `<li><button type="button" data-pt="pick" data-id="${esc(p.id)}" class="${p.id === cur.id ? "is-on" : ""}">
        <span><b>${kindOf(p) === "zone" ? `<i class="pt-dot" style="background:${esc(p.color)}"></i>` : p.icon ? esc(p.icon) + " " : ""}${esc(p.name)}</b>${p.note ? `<em>${esc(p.note)}</em>` : ""}</span>
        <small>${kindOf(p) === "zone" ? "зона" : `X ${p.X} • Y ${p.Y}`}</small></button></li>`).join("")
      || `<li class="sf-none">Тут поки порожньо.</li>`;
    syncDraw(); redraw();
  };
  const pick = (id) => { const p = items.find((x) => x.id === id); if (p) { cur = { ...p, kind: kindOf(p) }; sync(); } };
  // Віконце опису: при наведенні на точку чи зону; після кліку лишається, доки не клацнеш деінде.
  const pop = document.createElement("div"); pop.className = "pt-pop"; pop.hidden = true;
  let pinned = null, lastEv = null;
  const showPop = (id, e) => {
    const p = items.find((x) => x.id === id);
    if (!p || !e) { pop.hidden = true; return; }
    pop.innerHTML = `<b>${kindOf(p) === "zone" ? `<i class="pt-dot" style="background:${esc(p.color)}"></i>` : p.icon ? esc(p.icon) + " " : ""}${esc(p.name)}</b>
      ${p.note ? `<p>${esc(p.note)}</p>` : ""}<small>${kindOf(p) === "zone" ? "Зона" : `X ${p.X} • Y ${p.Y}`}${p.byName ? ` · додав ${esc(p.byName)}` : ""}</small>`;
    pop.hidden = false;
    const r = mapEl.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(e.clientX - r.left + 14, r.width - pop.offsetWidth - 8)) + "px";
    pop.style.top = Math.max(8, Math.min(e.clientY - r.top + 14, r.height - pop.offsetHeight - 8)) + "px";
  };
  const hit = (e) => { const t = e.target.closest?.(".map__spot[data-id], .map__shape[data-id]"); return t && mapEl.contains(t) ? t.dataset.id : null; };
  mapEl.addEventListener("pointermove", (e) => { if (!pinned && e.buttons === 0) showPop(hit(e), e); });
  mapEl.addEventListener("pointerleave", () => { if (!pinned) pop.hidden = true; });
  mapEl.addEventListener("pointerdown", (e) => { lastEv = e; pinned = null; pop.hidden = true; }, true);
  mapEl.addEventListener("wheel", () => { pinned = null; pop.hidden = true; }, { passive: true });
  const place = (id, pct) => {
    if (!canEdit) return;
    if (id && id !== "new" && id !== cur.id) { pick(id); if (kindOf(cur) === "zone") return; }
    if (kindOf(cur) === "zone") return;
    Object.assign(cur, toXY(pct)); sync();
  };
  const run = async (fn, okText) => {
    if (busy) return; busy = true;
    try { await fn(); toast(okText); } catch (e) { toast(errText(e.message), false); }
    busy = false; sync();
  };
  node.addEventListener("input", (e) => {
    const k = e.target.name; if (!k) return;
    cur[k] = k === "X" || k === "Y" ? (e.target.value === "" ? undefined : Number(e.target.value)) : e.target.value;
    redraw();
  });
  node.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pt]"); if (!b) return;
    const a = b.dataset.pt;
    if (a === "icon") { cur.icon = b.dataset.icon; sync(); }
    else if (a === "color") { cur.color = b.dataset.color; sync(); }
    else if (a === "kind" && !cur.id) { cur = { kind: b.dataset.kind, name: cur.name, note: cur.note }; sync(); }
    else if (a === "redraw") draw?.clear();
    else if (a === "pick") { pick(b.dataset.id); map?.focus(b.dataset.id, 6, true); }
    else if (a === "new") { cur = { kind: kindOf(cur) }; sync(); inp("name").focus(); }
    else if (a === "save") run(async () => { const r = await cfg.save({ ...cur, color: cur.color || colors[0] }); items = r.items; cur = { ...r.item, kind: kindOf(r.item) }; }, "Збережено");
    else if (a === "del" && cur.id && confirm(`Видалити «${cur.name}» з карти?`)) run(async () => { items = (await cfg.del(cur.id)).items; cur = { kind: "point" }; }, "Видалено");
  });
  (async () => {
    try {
      // окремий екземпляр рушія (свій ?v): на сторінці кілька карт, і кожна налаштовує map.js на свої дані
      const [mod, drawMod, st] = await Promise.all([import(cfg.modUrl), cfg.zones ? import("/map/draw.js?v=1") : null, cfg.load()]);
      items = st.items || []; canEdit = !!st.canEdit; colors = st.colors || []; startDrawing = drawMod?.startDrawing;
      $(".pt-icons").innerHTML = `<button type="button" data-pt="icon" data-icon="" title="Без значка">●</button>` + (st.icons || POINT_ICONS).map((i) => `<button type="button" data-pt="icon" data-icon="${i}">${i}</button>`).join("");
      $(".pt-colors").innerHTML = colors.map((c) => `<button type="button" data-pt="color" data-color="${esc(c)}" style="--c:${esc(c)}" aria-label="Колір"></button>`).join("");
      mod.configureMap({ getDb: () => ({ settings: { mapStyle: "dark", mapCalib: CALIB }, spots: spots() }), pref: (k, d) => d });
      map = mod.mountMap(mapEl, { labels: false, editable: canEdit, onPlace: (pct) => place(null, pct), onMove: place, onSelect: (id) => { if (id === "new") return; pick(id); pinned = id; showPop(id, lastEv); } });
      mapEl.appendChild(pop);
      sync();
    } catch (e) { mapEl.innerHTML = `<div class="ct-empty">${esc(errText(e.message))}</div>`; }
  })();
}

// Картки живуть довше за рендер staff.js: той перемальовує вкладку, а ми повертаємо ту саму картку з картою (зум і чернетка не губляться).
const kept = {};
const keep = (key, slot, build) => {
  if (!slot) return;
  if (!kept[key]) { kept[key] = document.createElement("article"); kept[key].className = "cb-card pt-card"; build(kept[key]); }
  slot.replaceWith(kept[key]);
};
/** Керівництво → Керування: точки на публічній карті сторінки «Сімʼя». */
export const mountPoints = (slot) => keep("points", slot, (node) => mapEditor(node, {
  title: "Точки на карті сайту", icon: "📍", modUrl: "/map/map.js?v=pt3", zones: false, limit: 40,
  hint: "Ці точки бачать усі на карті сторінки «Сімʼя». Клацни по карті, щоб поставити точку, або перетягни наявну — і натисни «Зберегти».",
  load: async () => ({ items: (await call("GET", "/board/points")).points || [], canEdit: true }),
  save: async (item) => { const r = await call("POST", "/board/point", { point: item }); return { item: r.point, items: r.points }; },
  del: async (id) => ({ items: (await call("POST", "/board/point/delete", { id })).points }),
}));
/** Керівництво → Керування: з якого звання можна редагувати закриту карту сімʼї. ranks: [{ level, name }] */
export const mountMapAccess = (slot, ranks) => keep("access", slot, async (node) => {
  node.innerHTML = `<header class="cb-card__head"><span class="cb-card__icon">🗺️</span><h2>Карта сімʼї: хто редагує</h2></header>
    <p class="sf-note sf-note--top">Карту в розділі «Карта» бачать усі члени сімʼї. Ставити й правити точки та зони можуть керівництво і всі, хто має вибране звання або вище.</p>
    <label class="pt-access">Редагувати можуть<select class="sf-in" disabled><option value="0">Тільки керівництво</option>${(ranks || []).map((r) => `<option value="${r.level}">Від звання ${r.level}. ${esc(r.name)}</option>`).join("")}</select></label>`;
  const sel = node.querySelector("select");
  try { sel.value = String((await call("GET", "/board/map")).minRank || 0); sel.disabled = false; } catch (e) { toast(errText(e.message), false); }
  sel.onchange = async () => {
    try { await call("POST", "/board/map/access", { minRank: Number(sel.value) }); toast("Дозвіл збережено"); } catch (e) { toast(errText(e.message), false); }
  };
});
/** Розділ «Карта»: закрита карта сімʼї. Монтуємо, коли розділ уперше відкрили. */
const fmap = document.getElementById("cbFmap");
if (fmap) {
  const open = () => {
    if (fmap.closest(".cb-panel").hidden || document.getElementById("cbApp")?.hidden) return;
    io.disconnect();
    keep("fmap", fmap, (node) => mapEditor(node, {
      title: "Карта сімʼї", icon: "🗺️", modUrl: "/map/map.js?v=fm1", zones: true, limit: 100,
      hint: "Клацни по карті, щоб поставити точку, або вибери «Зона» й обведи територію. Не забудь «Зберегти».",
      hintView: "Точки й зони сімʼї. Натисни на назву в списку — карта підлетить до неї.",
      load: () => call("GET", "/board/map"),
      save: (item) => call("POST", "/board/map/item", { item }),
      del: (id) => call("POST", "/board/map/delete", { id }),
    }));
  };
  const io = new MutationObserver(open);
  io.observe(document.getElementById("cabinet"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
  open();
}

// Стан тягнемо, щойно кабінет відкрив доступ; далі — раз на 5 хв, поки відкрито «Огляд».
let started = false;
const tryStart = () => {
  if (started || document.getElementById("cbApp")?.hidden) return;
  started = true; load();
  setInterval(() => { if (!busy && !document.hidden && !document.querySelector(".ct-modal") && !root.closest(".cb-panel")?.hidden) load(); }, 5 * 60000);
};
new MutationObserver(tryStart).observe(document.getElementById("cabinet"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
tryStart();
