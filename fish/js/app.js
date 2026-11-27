import { initAuth, user, role, can, login, logout, ROLE_NAMES, IS_LOCAL } from "./auth.js";
import { getDb, onChange, initTransport, loadState, errorText } from "./store.js";
import { esc, avatar, $, $$, modal, icon, timeLeft, toast } from "./ui.js";
import { activeTour, tourStatus } from "./calc.js";

// Розділи. need — мінімальна роль; group — випадаюче меню.
const ROUTES = [
  { id: "now", title: "Де клює", icon: "🎯", load: () => import("./views/now.js") },
  { id: "map", title: "Карта", icon: "🗺️", load: () => import("./views/map.js") },
  { id: "builder", title: "Конструктор", icon: "🎣", group: "Інструменти", load: () => import("./views/builder.js") },
  { id: "trainer", title: "Тренажер", icon: "⏱️", group: "Інструменти", load: () => import("./views/trainer.js") },
  { id: "log", title: "Мій улов", icon: "🧾", group: "Облік", load: () => import("./views/log.js") },
  { id: "family", title: "Рейтинг сім'ї", icon: "🏆", group: "Облік", load: () => import("./views/family.js") },
  { id: "fish", title: "Риба", icon: "🐟", group: "Каталог", load: () => import("./views/catalog.js") },
  { id: "gear", title: "Снасті та наживка", icon: "🪝", group: "Каталог", load: () => import("./views/gear.js") },
  { id: "spots", title: "Місця лову", icon: "📍", group: "Каталог", load: () => import("./views/spots.js") },
  { id: "tour", title: "Турніри", icon: "🏁", group: "Каталог", load: () => import("./views/tour.js") },
  { id: "admin", title: "Адмінка", icon: "⚙️", need: "leader", load: () => import("./views/admin.js") },
  { id: "spot", title: "Водойма", icon: "📍", hidden: true, load: () => import("./views/spot.js") },
  { id: "profile", title: "Мій профіль", icon: "👤", hidden: true, load: () => import("./views/profile.js") },
];

const view = $("#view");
let cleanup = null;

function renderNav() {
  const nav = $("#nav");
  const cur = location.hash.slice(1).split("?")[0] || "now";
  const groups = new Map();
  let html = "";
  for (const r of ROUTES) {
    if (r.hidden || (r.need && !can(r.need))) continue;
    if (!r.group) { html += `<a href="#${r.id}" class="${cur === r.id ? "on" : ""}">${r.icon} ${esc(r.title)}</a>`; continue; }
    if (!groups.has(r.group)) { groups.set(r.group, []); html += `{{${r.group}}}`; }
    groups.get(r.group).push(r);
  }
  for (const [g, items] of groups) {
    const on = items.some((r) => r.id === cur);
    html = html.replace(`{{${g}}}`, `<div class="dd ${on ? "on" : ""}"><button type="button">${esc(g)} ▾</button><div class="dd__menu">${items.map((r) => `<a href="#${r.id}" class="${cur === r.id ? "on" : ""}">${r.icon} ${esc(r.title)}</a>`).join("")}</div></div>`);
  }
  nav.innerHTML = html;
  $$(".dd>button", nav).forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();
    const dd = b.parentElement; const open = dd.classList.contains("open");
    $$(".dd.open").forEach((x) => x.classList.remove("open"));
    if (!open) dd.classList.add("open");
  }));
}

function renderUser() {
  const box = $("#userBox"); const u = user();
  if (!u) { box.innerHTML = `<button class="btn btn--red btn--sm" id="loginBtn">Увійти через Discord</button>`; $("#loginBtn").onclick = login; return; }
  const r = role();
  box.innerHTML = `<button class="user__btn" id="userBtn">${avatar(u)}<span class="user__name">${esc(u.name)}</span><span class="role role--${r}">${ROLE_NAMES[r]}</span></button>
    <div class="dd__menu" id="userMenu" style="right:0;left:auto">
      <a href="#profile">👤 Мій профіль</a><a href="#log">🧾 Мій улов</a>
      ${IS_LOCAL ? "" : `<a href="#" id="logoutBtn">↩ Вийти</a>`}
    </div>`;
  const menu = $("#userMenu");
  $("#userBtn").onclick = (e) => { e.stopPropagation(); menu.style.display = menu.style.display === "block" ? "" : "block"; };
  $("#logoutBtn")?.addEventListener("click", (e) => { e.preventDefault(); logout(); });
}

function renderTourPill() {
  const pill = $("#tourPill"); const t = activeTour();
  if (!t) { pill.classList.add("hidden"); return; }
  const st = tourStatus(t);
  pill.classList.remove("hidden");
  pill.innerHTML = `<b>${esc(t.title)}</b><small>${st === "live" ? "ще " + timeLeft(t.end - Date.now()) : "старт через " + timeLeft(t.start - Date.now())}</small>`;
  pill.onclick = () => (location.hash = "#tour");
}

async function route() {
  const [id, query] = location.hash.slice(1).split("?");
  const r = ROUTES.find((x) => x.id === (id || "now")) || ROUTES[0];
  renderNav();
  $("#nav").classList.remove("open");
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  document.title = `${r.title} · CASTRO Fishing`;
  if (!user()) { view.innerHTML = gate(); $("#gateLogin")?.addEventListener("click", login); return; }
  if (!getDb()) { view.innerHTML = loadError(); $("#retry")?.addEventListener("click", () => location.reload()); return; }
  if (r.need && !can(r.need)) { view.innerHTML = `<div class="wrap lock"><div class="huge">🔒</div><h1 class="h1">Немає доступу</h1><p class="muted">Розділ «${esc(r.title)}» доступний тільки ролі «${ROLE_NAMES[r.need]}».</p></div>`; return; }
  try {
    const mod = await r.load();
    view.innerHTML = "";
    const params = Object.fromEntries(new URLSearchParams(query || ""));
    cleanup = mod.render(view, params) || null;
    window.scrollTo(0, 0);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="wrap empty">Помилка завантаження розділу: ${esc(e.message)}</div>`;
  }
}

function gate() {
  return `<div class="wrap lock"><img src="/assets/logo.png" alt="" style="width:90px;opacity:.9"><h1 class="h1">CASTRO Fishing</h1>
    <p class="muted">Помічник рибалки для членів сім'ї CASTRO. Увійдіть через Discord — доступ мають лише учасники сім'ї.</p>
    <button class="btn btn--red" id="gateLogin">Увійти через Discord</button></div>`;
}

let bootError = null;
function loadError() {
  const code = bootError?.code || "network";
  const noAccess = code === "no_access";
  return `<div class="wrap lock"><div class="huge">${noAccess ? "🔒" : "⚠️"}</div>
    <h1 class="h1">${noAccess ? "Тільки для членів сім'ї" : "Не вдалося завантажити дані"}</h1>
    <p class="muted">${noAccess ? "Ваш Discord-акаунт не має ролі сім'ї CASTRO на сервері. Якщо це помилка — напишіть лідеру." : esc(code === "network" ? "Немає зв'язку з сервером." : errorText(code))}</p>
    ${noAccess ? "" : `<button class="btn btn--red" id="retry">Спробувати ще</button>`}</div>`;
}

// ---------- Ctrl+K пошук ----------
function openPalette() {
  const db = getDb();
  const items = [
    ...ROUTES.filter((r) => !r.need || can(r.need)).map((r) => ({ t: r.title, i: r.icon, s: "Розділ", go: "#" + r.id })),
    ...db.fish.map((f) => ({ t: f.name, i: icon(f), html: true, s: "Риба · " + f.level + " рів.", go: "#fish?q=" + encodeURIComponent(f.name) })),
    ...db.spots.map((s) => ({ t: s.name, i: "📍", s: "Місце · " + s.level + " рів.", go: "#map?spot=" + s.id })),
    ...db.gear.map((g) => ({ t: g.name, i: "🪝", s: "Снасть · " + g.level + " рів.", go: "#gear" })),
  ];
  const m = modal({ title: "", body: `<input class="input" placeholder="Риба, місце, снасть, розділ…" id="palQ"><div class="palette__list" id="palList"></div>` });
  m.el.classList.add("palette"); m.el.querySelector("h3").remove(); m.el.querySelector(".modal__foot").remove();
  const q = m.el.querySelector("#palQ"), list = m.el.querySelector("#palList");
  let sel = 0, shown = [];
  const draw = () => {
    const s = q.value.trim().toLowerCase();
    shown = items.filter((x) => !s || x.t.toLowerCase().includes(s)).slice(0, 30);
    sel = Math.min(sel, Math.max(shown.length - 1, 0));
    list.innerHTML = shown.map((x, k) => `<div class="palette__item ${k === sel ? "on" : ""}" data-k="${k}">${x.html ? x.i : `<span class="ico">${x.i}</span>`}<span>${esc(x.t)}</span><small>${esc(x.s)}</small></div>`).join("") || `<div class="empty">Нічого не знайдено</div>`;
  };
  const go = (k) => { const x = shown[k]; if (!x) return; m.close(); location.hash = x.go; };
  q.addEventListener("input", () => { sel = 0; draw(); });
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { sel = Math.min(sel + 1, shown.length - 1); draw(); e.preventDefault(); }
    if (e.key === "ArrowUp") { sel = Math.max(sel - 1, 0); draw(); e.preventDefault(); }
    if (e.key === "Enter") { go(sel); e.preventDefault(); }
  });
  list.addEventListener("click", (e) => { const it = e.target.closest("[data-k]"); if (it) go(+it.dataset.k); });
  draw(); q.focus();
}

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" || (e.ctrlKey && e.code === "KeyK")) { e.preventDefault(); if (getDb()) openPalette(); }
});
document.addEventListener("click", () => { $$(".dd.open").forEach((x) => x.classList.remove("open")); const m = $("#userMenu"); if (m) m.style.display = ""; });

(async function boot() {
  view.innerHTML = `<div class="wrap lock dim">Завантаження…</div>`;
  await initAuth();
  if (user()) {
    initTransport({ local: IS_LOCAL, user: user() });
    try { await loadState(); } catch (e) { bootError = e; console.warn("fish state", e); }
  }
  renderUser();
  if (getDb()) { renderTourPill(); setInterval(renderTourPill, 30000); }
  onChange(() => { renderTourPill(); renderNav(); renderUser(); });
  window.addEventListener("fish-error", (e) => toast(e.detail, false));
  window.addEventListener("fish-reloaded", () => route());
  $("#paletteBtn").onclick = () => getDb() && openPalette();
  $("#burger").onclick = (e) => { e.stopPropagation(); $("#nav").classList.toggle("open"); };
  window.addEventListener("hashchange", route);
  route();
})();
