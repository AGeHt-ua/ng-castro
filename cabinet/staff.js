// Панель керівництва (кабінет → вкладка «Керівництво»): штатна структура, ранги, відділи, активність,
// керування (звання, відділ, ставки відділів за запрошення) і журнал дій.
// API auth.family-castro.com: GET /contracts/staff, GET /contracts/staff/member?id=, GET /contracts/manage/log, GET /contracts/manage/casino, POST /contracts/manage.
// У демо на localhost (?demo=1) — згенеровані учасники, рахунки й журнал у localStorage.

const API = "https://auth.family-castro.com";
const root = document.getElementById("cbStaff");
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ").replace(/ /g, " ");
const num = (n) => (Number(n) || 0).toLocaleString("uk-UA").replace(/ /g, " ");
const hours = (min) => { const m = Number(min) || 0; return m < 60 ? `${m} хв` : `${(m / 60).toLocaleString("uk-UA", { maximumFractionDigits: 1 })} год`; };
const plural = (n, one, few, many) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; };
const days = (n) => `${n} ${plural(n, "день", "дні", "днів")}`;
const dateUA = (iso) => { const d = new Date(iso); return isNaN(d) ? "—" : d.toLocaleDateString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric" }); };
const dayShort = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("uk-UA", { day: "numeric", month: "short" });
const dtUA = (ms) => new Date(ms).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
const signed = (n) => (n > 0 ? "+" : n < 0 ? "−" : "") + money(Math.abs(n));
const ERR = {
  forbidden: "Це доступно лише керівництву.", bot_unreachable: "Бот сімʼї зараз не відповідає — спробуй за хвилину.", network: "Немає звʼязку з сервером.",
  unauthorized: "Сесія закінчилась — увійди знову.", rank_too_high: "Не можна змінювати звання, рівне або вище за твоє.", bot_no_permission: "У бота немає прав змінити ці ролі в Discord (його роль має бути вище).",
  role_missing: "Такої ролі немає на сервері Discord.", member_not_found: "Учасника немає на сервері.",
  discord_error: "Discord не відповів — спробуй ще раз.",
  not_found: "Бот сімʼї ще не оновлений — завантаж новий bot.py на хостинг і перезапусти бота.",
};
const errText = (c) => ERR[c] || "Помилка: " + c;

// ---------- транспорт ----------
const api = isDemo ? demoApi() : async (method, path, body) => {
  let r;
  try { r = await fetch(API + path, { method, credentials: "include", cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error("network"); }
  const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
  if (!d.ok) throw new Error(d.error || "server_error");
  return d;
};
const fetchStaff = () => api("GET", "/contracts/staff");
function toast(text, ok = true) {
  const t = document.createElement("div");
  t.className = "ct-toast" + (ok ? "" : " is-err"); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3600);
}

// Статус учасника: відпустка → неактивний (N днів без активності) → активний.
function statusOf(m, limit) {
  if (m.vacation_until) return { key: "vac", icon: "🏖️", text: "Відпустка" };
  if (m.idle_days != null && m.idle_days >= limit) return { key: "idle", icon: "💤", text: `Неактивний ${days(m.idle_days)}` };
  return { key: "ok", icon: "●", text: m.idle_days === 0 ? "Активний сьогодні" : "Активний" };
}
const lastSeen = (m) => m.idle_days == null ? "немає даних" : m.idle_days === 0 ? "сьогодні" : m.idle_days === 1 ? "вчора" : `${days(m.idle_days)} тому`;

// ---------- стан ----------
let D = null, tab = "overview", mode = "tree", q = "", fDept = "", fRank = "", fStatus = "", sort = ["rank", -1], loading = false, openId = null;
let detail = null, busy = false, logs = null, logFilter = "", mq = "", logView = "log", lq = "", logReq = 0, logTimer = 0;

async function load(quiet) {
  if (loading) return; loading = true;
  if (!quiet && !D) root.innerHTML = `<div class="ct-empty">Завантаження панелі…</div>`;
  try { D = await fetchStaff(); draw(); }
  catch (e) { if (!D) root.innerHTML = `<div class="ct-empty">${esc(ERR[e.message] || "Помилка: " + e.message)} <button class="ct-btn" data-sact="reload">Спробувати ще</button></div>`; }
  loading = false;
}

const matches = (m, s) => `${m.name} ${m.username} ${m.nickname || ""} ${m.static_id || ""}`.toLowerCase().includes(s);
const deptOf = (k) => (k && D.departments[k]) || null;
const deptLabel = (k) => { const d = deptOf(k); return d ? `${d.emoji} ${d.name}` : "Без відділу"; };
const avatar = (m, size = "") => m.avatar
  ? `<img class="sf-ava ${size}" src="${esc(m.avatar)}" alt="" loading="lazy">`
  : `<span class="sf-ava sf-ava--txt ${size}">${esc((m.name || "?").trim().charAt(0).toUpperCase())}</span>`;
const rankPill = (r) => `<span class="sf-rank sf-rank--${r.level >= 11 ? "top" : r.level >= 9 ? "mid" : r.level ? "low" : "none"}">${r.level ? `<i>${r.level}</i>` : ""}${esc(r.name)}</span>`;
const statusPill = (s) => `<span class="sf-st sf-st--${s.key}"><i aria-hidden="true">${s.icon}</i>${esc(s.text)}</span>`;

// ---------- рендер ----------
function draw() {
  if (!D) return;
  const tabs = [["overview", "Огляд"], ["staff", "Штат"], ["activity", "Активність"], ["manage", "Керування"], ["cash", `Каса${D.cash?.pending ? ` · ${D.cash.pending}` : ""}`], ["log", "Журнал"]];
  root.innerHTML = `
    <div class="cb-kinds sf-tabs" role="tablist">${tabs.map(([k, n]) => `<button class="${tab === k ? "is-on" : ""}" data-stab="${k}" role="tab" aria-selected="${tab === k}">${n}</button>`).join("")}
      <span class="sf-upd">Оновлено ${new Date(D.server_time).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" })} <button class="sf-link" data-sact="reload">↻</button></span></div>
    ${tab === "overview" ? overview() : tab === "staff" ? staff() : tab === "activity" ? activity() : tab === "manage" ? manageTab() : tab === "cash" ? `<div id="sfCash"><div class="ct-empty">Завантаження заявок…</div></div>` : logTab()}`;
  drawDrawer();
  if (tab === "cash") import("./cash.js?v=20261222a").then((m) => m.mountQueue(document.getElementById("sfCash"), () => { logs = null; fetchStaff().then((d) => { D = d; }).catch(() => {}); }));   // заявки на поповнення / вивід
  if (tab === "manage") import("./board.js?v=20261222f").then((m) => { m.mountMapAccess(document.getElementById("sfMapAccess"), D.ranks); m.mountPoints(document.getElementById("sfPoints")); });   // точки на карті
}

// Картка учасника — поверх усієї сторінки (у body, щоб її не перекривала шапка сайту).
const host = document.createElement("div");
host.className = "sf-host";
document.body.appendChild(host);
function drawDrawer() {
  const m = openId && D?.members.find((x) => x.id === openId);
  host.innerHTML = m ? drawer(m) : "";
  document.documentElement.classList.toggle("sf-locked", !!m);
  if (m) host.querySelector(".sf-x")?.focus();
}
host.addEventListener("click", (e) => {
  if (e.target.closest("[data-sclose]")) { openId = null; drawDrawer(); return; }
  const o = e.target.closest("[data-sopen]"); if (o) openMember(o.dataset.sopen);
});
host.addEventListener("submit", (e) => { e.preventDefault(); submitForm(e.target); });
root.addEventListener("submit", (e) => { e.preventDefault(); submitForm(e.target); });

function overview() {
  const ms = D.members, lim = D.inactive_days || 7;
  const st = ms.map((m) => statusOf(m, lim).key);
  const today = D.series[D.series.length - 1] || { active: 0 };
  const act7 = ms.filter((m) => m.act.d7.days > 0).length;
  const tiles = [
    ["👥", num(ms.length), "Учасників"],
    ["🟢", num(today.active), "Активні сьогодні"],
    ["📅", num(act7), "Активні за 7 днів"],
    ["💤", num(st.filter((s) => s === "idle").length), `Неактивні ${lim}+ днів`],
    ["🏖️", num(st.filter((s) => s === "vac").length), "У відпустці"],
    ["📥", num(D.reports?.pending || 0), "Звіти на перевірку"],
    ["💵", money(D.paid?.d30 || 0), "Виплачено за 30 днів"],
  ];
  const depts = [...Object.keys(D.departments), ""].map((k) => {
    const people = ms.filter((m) => (m.dept || "") === k);
    if (!k && !people.length) return "";
    const head = people.filter((m) => m.rank.level === 11)[0], dep = people.filter((m) => m.rank.level === 10)[0];
    const active = people.filter((m) => m.act.d7.days > 0).length;
    const pct = people.length ? Math.round(active / people.length * 100) : 0;
    return `<button class="sf-dept" data-sdept="${k || "none"}">
      <span class="sf-dept__head"><b>${esc(deptLabel(k))}</b><em>${num(people.length)}</em></span>
      <span class="sf-dept__row"><small>Начальник</small>${head ? esc(head.name) : "<i>не призначено</i>"}</span>
      <span class="sf-dept__row"><small>Заступник</small>${dep ? esc(dep.name) : "<i>не призначено</i>"}</span>
      <span class="sf-meter" title="Активні за 7 днів: ${active} з ${people.length}"><span style="width:${pct}%"></span></span>
      <span class="sf-dept__foot">Активні за 7 днів: <b>${active}</b> з ${people.length} · ${pct} %</span>
    </button>`;
  }).join("");
  // Потребують уваги
  const idle = ms.filter((m) => statusOf(m, lim).key === "idle").sort((a, b) => b.idle_days - a.idle_days);
  const noRank = ms.filter((m) => !m.rank.level), noProfile = ms.filter((m) => !m.has_profile), noDept = ms.filter((m) => !m.dept);
  const bdays = upcomingBirthdays(ms, 14);
  const list = (arr, extra) => arr.length ? arr.slice(0, 6).map((m) => `<button class="sf-mini" data-sopen="${m.id}">${avatar(m, "sf-ava--s")}<span>${esc(m.name)}</span><small>${esc(extra(m))}</small></button>`).join("")
    + (arr.length > 6 ? `<span class="sf-more">і ще ${arr.length - 6}</span>` : "") : `<p class="sf-none">Нікого 👌</p>`;
  return `
    <div class="sf-tiles">${tiles.map(([i, v, l]) => `<div class="cb-stat sf-tile"><span class="cb-stat__icon">${i}</span><b>${v}</b><span>${l}</span></div>`).join("")}</div>
    <h3 class="sf-h">Відділи</h3>
    <div class="sf-depts">${depts}</div>
    <div class="sf-grid2">
      <article class="cb-card"><header class="cb-card__head"><span class="cb-card__icon">📈</span><h2>Активних за день</h2></header>${chart("active")}</article>
      <article class="cb-card sf-attn"><header class="cb-card__head"><span class="cb-card__icon">⚠️</span><h2>Потребують уваги</h2></header>
        <div class="sf-attn__g"><h4>💤 Неактивні ${lim}+ днів <em>${idle.length}</em></h4>${list(idle, (m) => lastSeen(m))}</div>
        <div class="sf-attn__g"><h4>🎖️ Без рангу <em>${noRank.length}</em></h4>${list(noRank, (m) => deptLabel(m.dept))}</div>
        <div class="sf-attn__g"><h4>🏷️ Без відділу <em>${noDept.length}</em></h4>${list(noDept, (m) => m.rank.name)}</div>
        <div class="sf-attn__g"><h4>📝 Без анкети в боті <em>${noProfile.length}</em></h4>${list(noProfile, (m) => m.rank.name)}</div>
        <div class="sf-attn__g"><h4>🎂 Дні народження (14 днів) <em>${bdays.length}</em></h4>${list(bdays.map((b) => b.m), (m) => bdays.find((b) => b.m === m).label)}</div>
      </article>
    </div>`;
}

function upcomingBirthdays(ms, within) {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  const out = [];
  for (const m of ms) {
    const x = String(m.birth_date || "").match(/^(\d{1,2})\.(\d{1,2})/);
    if (!x) continue;
    let d = new Date(now.getFullYear(), +x[2] - 1, +x[1]);
    if (d < now) d = new Date(now.getFullYear() + 1, +x[2] - 1, +x[1]);
    const n = Math.round((d - now) / 864e5);
    if (n <= within) out.push({ m, n, label: n === 0 ? "сьогодні 🎉" : n === 1 ? "завтра" : `через ${days(n)} · ${x[1].padStart(2, "0")}.${x[2].padStart(2, "0")}` });
  }
  return out.sort((a, b) => a.n - b.n);
}

// Стовпчики за 30 днів: одна серія, тож без легенди — назву дає заголовок картки. Наведення → підказка.
const METRIC = { active: ["Активних учасників", (v) => num(v)], voice_min: ["Години в голосових", (v) => hours(v)], messages: ["Повідомлень", (v) => num(v)] };
function chart(metric) {
  const s = D.series || [];
  const vals = s.map((d) => (Number(d[metric]) || 0) / (metric === "voice_min" ? 60 : 1));   // голосові — у годинах
  const max = Math.max(1, ...vals);
  const W = 720, H = 200, pad = 28, bw = (W - pad) / Math.max(1, s.length);
  const step = max <= 5 ? 1 : Math.ceil(max / 4 / Math.pow(10, Math.floor(Math.log10(max / 4)))) * Math.pow(10, Math.floor(Math.log10(max / 4)));
  const ticks = []; for (let t = 0; t <= max; t += step) ticks.push(t);
  const top = ticks[ticks.length - 1] < max ? ticks[ticks.length - 1] + step : Math.max(ticks[ticks.length - 1], 1);
  const y = (v) => H - (v / top) * (H - 10);
  const grid = ticks.map((t) => `<line x1="${pad}" x2="${W}" y1="${y(t)}" y2="${y(t)}" class="sf-ch__grid"/><text x="${pad - 6}" y="${y(t) + 4}" class="sf-ch__ax" text-anchor="end">${t}</text>`).join("");
  const bars = s.map((d, i) => {
    const v = vals[i], h = Math.max(v ? 3 : 0, H - y(v)), x = pad + i * bw + 1, w = Math.max(2, bw - 2);
    const r = Math.min(4, w / 2, h);
    const path = h ? `M${x},${H} V${H - h + r} Q${x},${H - h} ${x + r},${H - h} H${x + w - r} Q${x + w},${H - h} ${x + w},${H - h + r} V${H} Z` : "";
    return `<g class="sf-ch__b" data-tip="${esc(dayShort(d.date))}: ${esc(METRIC[metric][1](d[metric]))}"><rect x="${pad + i * bw}" y="0" width="${bw}" height="${H}" fill="transparent"/>${path ? `<path d="${path}" class="${i === s.length - 1 ? "is-today" : ""}"/>` : ""}</g>`;
  }).join("");
  const labels = s.map((d, i) => (i % 5 === 4 || i === s.length - 1) ? `<text x="${pad + i * bw + bw / 2}" y="${H + 16}" class="sf-ch__ax" text-anchor="middle">${esc(dayShort(d.date))}</text>` : "").join("");
  const since = D.tracked_since && s.length && D.tracked_since > s[0].date ? `<p class="sf-note">Облік ведеться з ${esc(dateUA(D.tracked_since))} — раніші дні порожні.</p>` : "";
  return `<div class="sf-ch" data-chart><svg viewBox="0 0 ${W} ${H + 22}" role="img" aria-label="${esc(METRIC[metric][0])} за ${s.length} днів">${grid}${bars}${labels}</svg><div class="sf-tip" hidden></div></div>
    ${since}
    <details class="sf-tbl"><summary>Таблиця по днях</summary><table><thead><tr><th>День</th><th>Активних</th><th>Повідомлень</th><th>Голосові</th></tr></thead><tbody>
    ${s.slice().reverse().map((d) => `<tr><td>${esc(dayShort(d.date))}</td><td>${num(d.active)}</td><td>${num(d.messages)}</td><td>${hours(d.voice_min)}</td></tr>`).join("")}</tbody></table></details>`;
}

// ---------- Штат ----------
function filtered() {
  const lim = D.inactive_days || 7;
  return D.members.filter((m) => {
    if (fDept && (fDept === "none" ? m.dept : m.dept !== fDept)) return false;
    if (fRank && String(m.rank.level) !== fRank) return false;
    if (fStatus && statusOf(m, lim).key !== fStatus) return false;
    if (q && !matches(m, q)) return false;
    return true;
  });
}

function staff() {
  const opts = (arr, cur) => arr.map(([v, n]) => `<option value="${esc(v)}" ${cur === v ? "selected" : ""}>${esc(n)}</option>`).join("");
  const list = filtered();
  return `
    <div class="sf-bar">
      <div class="sf-seg"><button class="${mode === "tree" ? "is-on" : ""}" data-smode="tree">Структура</button><button class="${mode === "table" ? "is-on" : ""}" data-smode="table">Таблиця</button></div>
      <input class="sf-in" type="search" placeholder="Пошук: імʼя, нік, статик" value="${esc(q)}" data-sq>
      <select class="sf-in" data-sf="dept">${opts([["", "Усі відділи"], ...Object.entries(D.departments).map(([k, d]) => [k, `${d.emoji} ${d.name}`]), ["none", "Без відділу"]], fDept)}</select>
      <select class="sf-in" data-sf="rank">${opts([["", "Усі ранги"], ...D.ranks.slice().reverse().map((r) => [String(r.level), `${r.level}. ${r.name}`]), ["0", "Без рангу"]], fRank)}</select>
      <select class="sf-in" data-sf="status">${opts([["", "Будь-який статус"], ["ok", "Активні"], ["idle", "Неактивні"], ["vac", "У відпустці"]], fStatus)}</select>
      <span class="sf-count">${list.length} з ${D.members.length}</span>
    </div>
    ${mode === "tree" ? tree(list) : table(list)}`;
}

function tree(list) {
  const lim = D.inactive_days || 7;
  const card = (m, big) => `<button class="sf-person ${big ? "sf-person--big" : ""}" data-sopen="${m.id}">${avatar(m, big ? "sf-ava--l" : "")}
    <span class="sf-person__t"><b>${esc(m.name)}</b>${rankPill(m.rank)}${big && m.rank.title ? `<small>${esc(m.rank.title)}</small>` : ""}</span>
    <span class="sf-dot sf-dot--${statusOf(m, lim).key}" title="${esc(statusOf(m, lim).text)}"></span></button>`;
  const heads = list.filter((m) => m.rank.level >= 12);
  const rest = list.filter((m) => m.rank.level < 12);
  const cols = [...Object.keys(D.departments), ""].map((k) => {
    const people = rest.filter((m) => (m.dept || "") === k);
    if (!people.length) return "";
    const lead = people.filter((m) => m.rank.level >= 10);
    const groups = new Map();
    for (const m of people.filter((m) => m.rank.level < 10)) { const g = groups.get(m.rank.level) || []; g.push(m); groups.set(m.rank.level, g); }
    return `<section class="sf-col"><header><b>${esc(deptLabel(k))}</b><em>${people.length}</em></header>
      ${lead.length ? `<div class="sf-col__lead">${lead.map((m) => card(m, true)).join("")}</div>` : `<p class="sf-none">Начальника не призначено</p>`}
      ${[...groups.entries()].sort((a, b) => b[0] - a[0]).map(([lvl, g]) => `<div class="sf-grp"><h5>${esc(lvl ? D.ranks[lvl - 1].name : "Без рангу")} <em>${g.length}</em></h5>${g.map((m) => card(m)).join("")}</div>`).join("")}
    </section>`;
  }).join("");
  if (!list.length) return `<p class="sf-empty">Нікого не знайдено за цими фільтрами.</p>`;
  return `<div class="sf-tree">
    ${heads.length ? `<div class="sf-top">${heads.sort((a, b) => b.rank.level - a.rank.level).map((m) => card(m, true)).join("")}</div><div class="sf-link-line" aria-hidden="true"></div>` : ""}
    <div class="sf-cols">${cols}</div></div>`;
}

const COLS = [
  ["name", "Учасник", (m) => m.name.toLowerCase()], ["rank", "Ранг", (m) => m.rank.level], ["dept", "Відділ", (m) => m.dept || "я"],
  ["family", "У сімʼї", (m) => m.days_in_family ?? -1], ["act", "Активність 7 дн.", (m) => m.act.d7.voice_min + m.act.d7.messages * 2],
  ["seen", "Востаннє", (m) => -(m.idle_days ?? 9999)], ["money", "Зароблено 30 дн.", (m) => m.money?.d30 || 0], ["rep", "Звіти 30 дн.", (m) => m.reports30 || 0],
  ["inv", "Запросив", (m) => (m.invites || []).length],
];
function table(list) {
  const lim = D.inactive_days || 7;
  const [key, dir] = sort, col = COLS.find((c) => c[0] === key) || COLS[1];
  const rows = list.slice().sort((a, b) => { const x = col[2](a), y = col[2](b); return (x > y ? 1 : x < y ? -1 : 0) * dir || a.name.localeCompare(b.name); });
  if (!rows.length) return `<p class="sf-empty">Нікого не знайдено за цими фільтрами.</p>`;
  return `<div class="sf-table"><table><thead><tr>${COLS.map(([k, n]) => `<th><button data-ssort="${k}" class="${key === k ? "is-on" : ""}">${n}${key === k ? (dir > 0 ? " ↑" : " ↓") : ""}</button></th>`).join("")}</tr></thead><tbody>
    ${rows.map((m) => { const s = statusOf(m, lim); return `<tr data-sopen="${m.id}" tabindex="0">
      <td><span class="sf-who">${avatar(m, "sf-ava--s")}<span><b>${esc(m.name)}</b><small>${esc(m.nickname || "@" + m.username)}</small></span></span></td>
      <td>${rankPill(m.rank)}</td><td>${esc(deptLabel(m.dept))}</td>
      <td>${m.days_in_family != null ? esc(days(m.days_in_family)) : "—"}</td>
      <td><span class="sf-act">${spark(m.daily)}<small>${hours(m.act.d7.voice_min)} · ${num(m.act.d7.messages)} повід.</small></span></td>
      <td>${statusPill(s)}<small class="sf-sub">${esc(lastSeen(m))}</small></td>
      <td class="sf-num">${money(m.money?.d30 || 0)}</td><td class="sf-num">${num(m.reports30 || 0)}</td><td class="sf-num">${num((m.invites || []).length)}</td></tr>`; }).join("")}
    </tbody></table></div>`;
}

// Мініграфік активності за 14 днів (хвилини в голосовому + повідомлення).
function spark(daily) {
  const v = (daily || []).map((d) => d[1] + d[0] * 2), max = Math.max(1, ...v), n = v.length || 1;
  return `<svg class="sf-spark" viewBox="0 0 ${n * 5} 20" aria-hidden="true">${v.map((x, i) => `<rect x="${i * 5}" y="${20 - Math.max(x ? 2 : 1, x / max * 20)}" width="4" height="${Math.max(x ? 2 : 1, x / max * 20)}" rx="1" class="${x ? "" : "is-zero"}"/>`).join("")}</svg>`;
}

// ---------- Активність ----------
let metric = "active";
function activity() {
  const ms = D.members, lim = D.inactive_days || 7;
  const top = ms.slice().sort((a, b) => (b.act.d7.voice_min + b.act.d7.messages * 2) - (a.act.d7.voice_min + a.act.d7.messages * 2)).filter((m) => m.act.d7.days).slice(0, 10);
  const idle = ms.filter((m) => statusOf(m, lim).key === "idle").sort((a, b) => b.idle_days - a.idle_days);
  const vac = ms.filter((m) => m.vacation_until);
  const sum7 = D.series.slice(-7);
  const row = (m, extra) => `<button class="sf-mini" data-sopen="${m.id}">${avatar(m, "sf-ava--s")}<span>${esc(m.name)}<small>${esc(m.rank.name)} · ${esc(deptLabel(m.dept))}</small></span><em>${extra}</em></button>`;
  return `
    <div class="sf-tiles sf-tiles--4">
      <div class="cb-stat sf-tile"><span class="cb-stat__icon">🎙️</span><b>${hours(sum7.reduce((a, d) => a + d.voice_min, 0))}</b><span>У голосових за 7 днів</span></div>
      <div class="cb-stat sf-tile"><span class="cb-stat__icon">💬</span><b>${num(sum7.reduce((a, d) => a + d.messages, 0))}</b><span>Повідомлень за 7 днів</span></div>
      <div class="cb-stat sf-tile"><span class="cb-stat__icon">📊</span><b>${num(Math.round(sum7.reduce((a, d) => a + d.active, 0) / Math.max(1, sum7.length)))}</b><span>Активних у середньому за день</span></div>
      <div class="cb-stat sf-tile"><span class="cb-stat__icon">💤</span><b>${num(idle.length)}</b><span>Неактивні ${lim}+ днів</span></div>
    </div>
    <article class="cb-card sf-chartcard"><header class="cb-card__head"><span class="cb-card__icon">📈</span><h2>${esc(METRIC[metric][0])} за 30 днів</h2>
      <div class="sf-seg sf-seg--r">${Object.entries(METRIC).map(([k, [n]]) => `<button class="${metric === k ? "is-on" : ""}" data-smetric="${k}">${k === "active" ? "Активні" : k === "voice_min" ? "Голосові" : "Повідомлення"}</button>`).join("")}</div></header>
      ${chart(metric)}</article>
    <div class="sf-grid3">
      <article class="cb-card"><header class="cb-card__head"><span class="cb-card__icon">🔥</span><h2>Найактивніші за 7 днів</h2></header>
        ${top.length ? top.map((m, i) => row(m, `${i + 1}. ${hours(m.act.d7.voice_min)} · ${num(m.act.d7.messages)} пов.`)).join("") : `<p class="sf-none">Ще немає даних.</p>`}</article>
      <article class="cb-card"><header class="cb-card__head"><span class="cb-card__icon">💤</span><h2>Неактивні</h2></header>
        ${idle.length ? idle.map((m) => row(m, lastSeen(m))).join("") : `<p class="sf-none">Усі активні 💪</p>`}</article>
      <article class="cb-card"><header class="cb-card__head"><span class="cb-card__icon">🏖️</span><h2>У відпустці</h2></header>
        ${vac.length ? vac.map((m) => row(m, `до ${dateUA(m.vacation_until)}`)).join("") : `<p class="sf-none">Ніхто не у відпустці.</p>`}</article>
    </div>
    <p class="sf-note">Активність — повідомлення на сервері Discord і час у голосових каналах (без AFK). Неактивний — понад ${days(lim)} без жодної активності.</p>`;
}

// ---------- Керування ----------
function manageTab() {
  const rates = D.rates || {};
  const list = D.members.filter((m) => !mq || matches(m, mq));
  const totalBal = D.members.reduce((a, m) => a + (m.money?.balance || 0), 0);
  return `
    <div class="sf-grid2 sf-grid2--manage">
      <article class="cb-card sf-rates"><header class="cb-card__head"><span class="cb-card__icon">🤝</span><h2>Виплати за запрошення</h2></header>
        <p class="sf-note sf-note--top">Ставка відділу — скільки запрошувач із цього відділу отримує на рахунок за кожну нову людину, прийняту в сімʼю.
          Нараховується автоматично, один раз за кожного запрошеного, лише за тих, кого прийняли після ввімкнення ставки. 0 — вимкнено.</p>
        <form data-sform="rates">
          ${Object.entries(D.departments).map(([k, d]) => `<label class="sf-rate"><span>${esc(d.emoji)} ${esc(d.name)}</span>
            <span class="sf-money"><i>$</i><input class="sf-in" type="number" min="0" step="1000" name="${k}" value="${Number(rates[k]?.amount) || 0}"></span>
            <small>${rates[k]?.amount > 0 ? `діє з ${esc(dateUA(rates[k].since))}` : "вимкнено"}</small></label>`).join("")}
          <button class="ct-btn" type="submit">Зберегти ставки</button>
        </form>
      </article>
      <article class="cb-card"><header class="cb-card__head"><span class="cb-card__icon">💼</span><h2>Рахунки сімʼї</h2></header>
        <div class="sf-dstats sf-dstats--2">
          <div><b>${money(totalBal)}</b><span>на рахунках учасників</span></div>
          <div><b>${money(D.paid?.d30 || 0)}</b><span>зароблено за 30 днів</span></div>
          <div><b>${money(D.paid?.total || 0)}</b><span>зароблено всього</span></div>
          <div><b>${num(D.members.reduce((a, m) => a + (m.invites || []).filter((i) => i.in_family).length, 0))}</b><span>запрошених зараз у сімʼї</span></div>
        </div>
        <p class="sf-note">Звання й відділ змінюються в картці учасника — натисни «Керувати» в списку нижче. Усе записується в «Журнал».</p>
      </article>
    </div>
    <div id="sfMapAccess"></div>
    <div id="sfPoints"></div>
    <div class="sf-bar sf-bar--m"><input class="sf-in" type="search" placeholder="Знайти учасника: імʼя, нік, статик" value="${esc(mq)}" data-smq><span class="sf-count">${list.length} з ${D.members.length}</span></div>
    <div class="sf-table"><table><thead><tr><th><span>Учасник</span></th><th><span>Звання</span></th><th><span>Відділ</span></th><th class="sf-num"><span>Баланс</span></th><th class="sf-num"><span>Зароблено</span></th><th class="sf-num"><span>Запросив</span></th><th></th></tr></thead><tbody>
      ${list.map((m) => `<tr data-sopen="${m.id}" tabindex="0">
        <td><span class="sf-who">${avatar(m, "sf-ava--s")}<span><b>${esc(m.name)}</b><small>${esc(m.nickname || "@" + m.username)}</small></span></span></td>
        <td>${rankPill(m.rank)}</td><td>${esc(deptLabel(m.dept))}</td>
        <td class="sf-num ${m.money?.balance < 0 ? "is-neg" : ""}"><b>${money(m.money?.balance || 0)}</b></td>
        <td class="sf-num">${money(m.money?.total || 0)}</td>
        <td class="sf-num">${num((m.invites || []).filter((i) => i.in_family).length)}${(m.invites || []).length > (m.invites || []).filter((i) => i.in_family).length ? `<small class="sf-sub">усього ${(m.invites || []).length}</small>` : ""}</td>
        <td><span class="sf-go">Керувати →</span></td></tr>`).join("")}
    </tbody></table></div>`;
}

// ---------- Журнал ----------
const LOG = {
  balance: ["💵", "Баланс"], rank: ["🎖️", "Звання"], dept: ["🏷️", "Відділ"], rates: ["🤝", "Ставки за запрошення"], invite_pay: ["🎁", "Виплата за запрошення"],
  shop_deliver: ["📦", "Магазин: видано"], shop_cancel: ["↩️", "Магазин: скасовано"], shop_item: ["🛍️", "Магазин: товар"],
  cash: ["🏦", "Каса"],
};
function logText(l) {
  const d = l.details || {};
  if (l.action === "balance") return `${signed(d.amount)} · ${d.note || ""}`;
  if (l.action === "rank" || l.action === "dept") return `${d.before || "—"} → ${d.after || "—"}`;
  if (l.action === "invite_pay") return `+${money(d.amount)} за запрошення ${d.invitee || ""}`;
  if (l.action === "shop_deliver") return `${d.title || ""}${d.qty > 1 ? ` × ${d.qty}` : ""} · ${money(d.total)}${d.note ? ` · ${d.note}` : ""}`;
  if (l.action === "shop_cancel") return `${d.title || ""} · повернуто ${money(d.total)}${d.reason ? ` · ${d.reason}` : ""}`;
  if (l.action === "shop_item") return d.deleted ? `«${d.title}» видалено` : d.created ? `Новий: «${d.title}» за ${money(d.price)}`
    : `«${d.title}»: ` + Object.entries(d.diff || {}).map(([k, [a, b]]) => `${{ title: "назва", price: "ціна", stock: "залишок", limit: "ліміт", active: "показ" }[k] || k} ${k === "price" ? money(a) : a ?? "∞"} → ${k === "price" ? money(b) : b ?? "∞"}`).join(", ");
  if (l.action === "cash") return `${d.kind === "deposit" ? "Поповнення +" : "Вивід −"}${money(d.amount)} · ${d.status === "accepted" ? "підтверджено" : "відхилено"}`;
  if (l.action === "rates") return (d.changes || []).map((c) => `${D?.departments[c.dept]?.name || c.dept}: ${money(c.before)} → ${money(c.after)}`).join(", ");
  return "";
}
const logItem = (l, withTarget = true) => `<li class="sf-log sf-log--${esc(l.action)}"><span class="sf-log__i" aria-hidden="true">${(LOG[l.action] || ["•"])[0]}</span>
  <span class="sf-log__b"><b>${esc((LOG[l.action] || [l.action])[1])}${withTarget && l.target?.name ? ` · <button class="sf-link2" data-sopen="${esc(l.target.id)}">${esc(l.target.name)}</button>` : ""}</b>
  <span>${esc(logText(l))}</span></span>
  <span class="sf-log__m">${esc(l.actor?.name || "")}<small>${esc(dtUA(l.ts))}</small></span></li>`;
// Казино: кожна ставка, виграш і повернення — рядок рахунку учасника (рулетка, блекджек, дуель).
const CASINO = { roulette: ["🎡", "Рулетка"], blackjack: ["🃏", "Блекджек"], duel: ["🔫", "Дуель"] };
function casinoItem(l) {
  const m = D.members.find((x) => x.id === l.user.id), name = m?.name || l.user.name || l.user.id;
  return `<li class="sf-log"><span class="sf-log__i" aria-hidden="true">${CASINO[l.kind][0]}</span>
  <span class="sf-log__b"><b>${m ? `<button class="sf-link2" data-sopen="${esc(m.id)}">${esc(name)}</button>` : esc(name)}${m?.static_id ? ` · ${esc(m.static_id)}` : ""}</b>
  <span>${esc(l.note)}</span></span>
  <span class="sf-log__m"><b class="${l.amount < 0 ? "is-neg" : "is-pos"}">${signed(l.amount)}</b><small>${esc(dtUA(l.ts))}</small></span></li>`;
}
function logTab() {
  const casino = logView === "casino";
  const head = `<div class="sf-bar"><div class="sf-seg">${[["log", "Дії керівництва"], ["casino", "🎰 Казино"]].map(([k, n]) => `<button class="${logView === k ? "is-on" : ""}" data-slogview="${k}">${n}</button>`).join("")}</div>
    <input class="sf-in" type="search" placeholder="Знайти: імʼя або статик" aria-label="Пошук у журналі за іменем або статиком" value="${esc(lq)}" data-slq></div>`;
  if (!logs) { loadLogs(); return `${head}<div class="ct-empty">Завантаження журналу…</div>`; }
  const list = logs.filter((l) => casino || !logFilter || l.action === logFilter);
  return `${head}<div class="sf-bar"><div class="sf-seg">${[["", "Усі"], ...Object.entries(casino ? CASINO : LOG).map(([k, [, n]]) => [k, n])].map(([k, n]) => `<button class="${logFilter === k ? "is-on" : ""}" data-slog="${k}">${esc(n)}</button>`).join("")}</div>
    <button class="sf-link" data-sact="logs" title="Оновити">↻</button></div>
    ${list.length ? `<ul class="sf-logs">${list.map((l) => casino ? casinoItem(l) : logItem(l)).join("")}</ul>` : `<p class="sf-empty">${lq.trim() ? "Нічого не знайдено." : "Записів ще немає."}</p>`}
    ${logs.length >= 100 && logs.length % 100 === 0 ? `<button class="ct-btn sf-more-btn" data-sact="logmore">Показати ще</button>` : ""}`;
}
async function loadLogs(more) {
  const req = ++logReq, s = lq.trim(), p = new URLSearchParams();   // req: відповідь на застарілий запит не показуємо
  if (more && logs?.length) p.set("before", logs[logs.length - 1].id);
  if (s) { p.set("q", s); p.set("ids", D.members.filter((m) => matches(m, s.toLowerCase())).map((m) => m.id).join(",")); }
  if (logView === "casino" && logFilter) p.set("kind", logFilter);
  try {
    const r = await api("GET", `/contracts/manage/${logView}?${p}`);
    if (req !== logReq) return;
    logs = more ? [...(logs || []), ...r.logs] : r.logs;
  } catch (e) { if (req !== logReq) return; logs = logs || []; toast(errText(e.message), false); }
  if (tab !== "log") return;
  const el = document.activeElement, pos = el?.matches("[data-slq]") ? el.selectionStart : null;
  draw();
  if (pos !== null) { const i = root.querySelector("[data-slq]"); i.focus(); i.setSelectionRange(pos, pos); }
}

// ---------- Картка учасника ----------
const KIND = { contract: "Контракт", invite: "Запрошення", manual: "Вручну", shop: "Магазин", gift: "Подарунок", roulette: "Рулетка", blackjack: "Блекджек", duel: "Дуель", cash: "Каса" };
function drawer(m) {
  if (!m) return "";
  const lim = D.inactive_days || 7, s = statusOf(m, lim);
  const inviter = m.invited_by && D.members.find((x) => x.id === m.invited_by);
  const inv = m.invites || [], invIn = inv.filter((i) => i.in_family);
  const mo = m.money || {};
  const rows = [
    ["Нік у грі", m.nickname || "—"], ["Статичний ID", m.static_id || "—"], ["Відділ", deptLabel(m.dept)],
    ["Звання", m.rank.level ? `${m.rank.level}. ${m.rank.name}${m.rank.title ? " — " + m.rank.title : ""}` : "Без рангу"],
    ["У сімʼї", m.join_date ? `з ${m.join_date}${m.days_in_family != null ? ` · ${days(m.days_in_family)}` : ""}` : "—"],
    ["На сервері Discord", m.joined_guild_at ? `з ${dateUA(m.joined_guild_at)}` : "—"],
    ["День народження", m.birth_date || "—"], ["Telegram", m.telegram || "—"],
    ["Запросив його", inviter ? inviter.name : m.invited_by ? "учасник поза сімʼєю" : "—"],
    ["Востаннє активний", lastSeen(m)],
  ];
  if (m.vacation_until) rows.push(["Відпустка", `до ${dateUA(m.vacation_until)}${m.vacation_reason ? " · " + m.vacation_reason : ""}`]);
  const det = detail && detail.id === m.id ? detail : null;
  return `<div class="sf-drawer" role="dialog" aria-modal="true" aria-label="${esc(m.name)}"><div class="sf-drawer__bg" data-sclose></div>
    <aside class="sf-drawer__p">
      <button class="sf-x" data-sclose aria-label="Закрити">✕</button>
      <header class="sf-dh">${avatar(m, "sf-ava--xl")}<div><h3>${esc(m.name)}</h3><p>@${esc(m.username)}</p>${rankPill(m.rank)} ${statusPill(s)}</div></header>
      <div class="sf-balance"><span>На рахунку</span><b class="${mo.balance < 0 ? "is-neg" : ""}">${money(mo.balance || 0)}</b></div>
      <div class="sf-dstats">
        <div><b>${money(mo.total || 0)}</b><span>зароблено всього</span></div>
        <div><b>${money(mo.d30 || 0)}</b><span>зароблено, 30 дн.</span></div>
        <div><b>${num(invIn.length)}</b><span>запросив, зараз у сімʼї${inv.length > invIn.length ? ` (усього ${inv.length})` : ""}</span></div>
        <div><b>${det ? num(det.reports.accepted) : "…"}</b><span>звітів прийнято, усього</span></div>
        <div><b>${num(m.reports30 || 0)}</b><span>звітів, 30 дн.</span></div>
        <div><b>${m.act.d30.days}</b><span>активних днів з 30</span></div>
        <div><b>${hours(m.act.d7.voice_min)}</b><span>голосові, 7 дн.</span></div>
        <div><b>${num(m.act.d7.messages)}</b><span>повідомлень, 7 дн.</span></div>
        <div><b>${det ? num(det.reports.pending) : "…"}</b><span>звітів на перевірці</span></div>
      </div>
      <h4 class="sf-h4">Заробіток за джерелами</h4>
      <div class="sf-src">
        <span><i>📄</i>Контракти<b>${money(mo.contract || 0)}</b></span>
        <span><i>🤝</i>Запрошення<b>${money(mo.invite || 0)}</b></span>
        <span><i>✍️</i>Вручну (бонуси/штрафи)<b class="${mo.manual < 0 ? "is-neg" : ""}">${signed(mo.manual || 0) || "$0"}</b></span>
        <span><i>🛍️</i>Витрачено в магазині<b class="${mo.shop < 0 ? "is-neg" : ""}">${mo.shop ? signed(mo.shop) : "$0"}</b></span>
      </div>

      <h4 class="sf-h4">Керування</h4>
      <div class="sf-manage">
        <form data-sform="rank" class="sf-mrow"><label>Звання</label>
          <select class="sf-in" name="level">${[{ level: 0, name: "Без рангу" }, ...D.ranks].map((r) => `<option value="${r.level}" ${r.level === m.rank.level ? "selected" : ""}>${r.level ? r.level + ". " : ""}${esc(r.name)}</option>`).join("")}</select>
          <button class="ct-btn ct-btn--ghost" type="submit" ${busy ? "disabled" : ""}>Змінити</button></form>
        <form data-sform="dept" class="sf-mrow"><label>Відділ</label>
          <select class="sf-in" name="dept"><option value="">Без відділу</option>${Object.entries(D.departments).map(([k, d]) => `<option value="${k}" ${m.dept === k ? "selected" : ""}>${esc(d.emoji)} ${esc(d.name)}</option>`).join("")}</select>
          <button class="ct-btn ct-btn--ghost" type="submit" ${busy ? "disabled" : ""}>Змінити</button></form>
      </div>

      <h4 class="sf-h4">Запрошені (${inv.length})</h4>
      ${inv.length ? `<ul class="sf-inv">${inv.map((i) => `<li><span>${esc(i.name)}</span><small>${i.join_date ? "з " + esc(i.join_date) : ""}</small><em class="${i.in_family ? "is-in" : "is-out"}">${i.in_family ? "у сімʼї" : "пішов"}</em></li>`).join("")}</ul>` : `<p class="sf-none">Ще нікого не запросив.</p>`}

      <h4 class="sf-h4">Рух по рахунку</h4>
      ${!det ? `<p class="sf-none">Завантаження…</p>` : det.ledger.length ? `<ul class="sf-ledger">${det.ledger.map((l) => `<li><span><b>${esc(KIND[l.kind] || l.kind)}</b><small>${esc(l.note || "")}</small></span><em class="${l.amount < 0 ? "is-neg" : "is-pos"}">${signed(l.amount)}</em><small class="sf-ledger__t">${esc(dtUA(l.ts))}</small></li>`).join("")}</ul>` : `<p class="sf-none">Рухів ще немає.</p>`}

      <h4 class="sf-h4">Журнал щодо учасника</h4>
      ${!det ? `<p class="sf-none">Завантаження…</p>` : det.logs.length ? `<ul class="sf-logs sf-logs--s">${det.logs.map((l) => logItem(l, false)).join("")}</ul>` : `<p class="sf-none">Записів немає.</p>`}

      <h4 class="sf-h4">Активність за 14 днів</h4>
      <div class="sf-dspark">${spark(m.daily)}</div>
      <dl class="sf-dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      ${m.has_profile ? "" : `<p class="sf-note">Анкети в боті немає — учасник не проходив реєстрацію.</p>`}
      <a class="ct-btn sf-dbtn" href="https://discord.com/users/${esc(m.id)}" target="_blank" rel="noopener">Профіль у Discord ↗</a>
    </aside></div>`;
}

async function openMember(id) {
  openId = id; detail = null; drawDrawer();
  try { const r = await api("GET", `/contracts/staff/member?id=${encodeURIComponent(id)}`); if (openId === id) { detail = { id, ...r }; drawDrawer(); } }
  catch (e) { toast(errText(e.message), false); }
}

async function submitForm(form) {
  if (busy) return;
  const kind = form.dataset.sform, m = openId && D.members.find((x) => x.id === openId);
  let body, okText;
  if (kind === "rates") {
    body = { action: "rates", rates: Object.fromEntries(Object.keys(D.departments).map((k) => [k, Number(form.elements[k].value) || 0])) };
    okText = "Ставки збережено";
  } else if (!m) return;
  else if (kind === "rank") {
    const level = Number(form.elements.level.value);
    if (level === m.rank.level) return toast("Звання не змінилося", false);
    if (!confirm(`Змінити звання ${m.name}: ${m.rank.name} → ${level ? D.ranks[level - 1].name : "Без рангу"}?\nБот змінить роль у Discord.`)) return;
    body = { action: "rank", target_id: m.id, target_name: m.name, level }; okText = "Звання змінено";
  } else if (kind === "dept") {
    const dept = form.elements.dept.value;
    if (dept === (m.dept || "")) return toast("Відділ не змінився", false);
    if (!confirm(`Перевести ${m.name} у відділ «${dept ? D.departments[dept].name : "Без відділу"}»?\nБот змінить роль у Discord.`)) return;
    body = { action: "dept", target_id: m.id, target_name: m.name, dept }; okText = "Відділ змінено";
  }
  busy = true; drawDrawer();
  try {
    await api("POST", "/contracts/manage", body);
    toast(okText); logs = null;
    D = await fetchStaff(); draw();
    if (openId) await openMember(openId);
  } catch (e) { toast(errText(e.message), false); }
  busy = false; drawDrawer();
}

// ---------- події ----------
root.addEventListener("click", (e) => {
  const t = e.target.closest("[data-stab],[data-smode],[data-ssort],[data-sopen],[data-sact],[data-sdept],[data-smetric],[data-slog],[data-slogview]");
  if (!t) return;
  if (t.dataset.stab) { tab = t.dataset.stab; draw(); }
  else if (t.dataset.smode) { mode = t.dataset.smode; draw(); }
  else if (t.dataset.smetric) { metric = t.dataset.smetric; draw(); }
  else if (t.dataset.ssort) { sort = sort[0] === t.dataset.ssort ? [sort[0], -sort[1]] : [t.dataset.ssort, t.dataset.ssort === "name" || t.dataset.ssort === "dept" ? 1 : -1]; draw(); }
  else if (t.dataset.sdept) { tab = "staff"; fDept = t.dataset.sdept; draw(); }
  else if (t.dataset.sopen) { openMember(t.dataset.sopen); }
  else if (t.dataset.slog !== undefined) { logFilter = t.dataset.slog; if (logView === "casino") logs = null; draw(); }
  else if (t.dataset.slogview) { logView = t.dataset.slogview; logFilter = ""; logs = null; draw(); }
  else if (t.dataset.sact === "reload") { load(true); }
  else if (t.dataset.sact === "logs") { logs = null; draw(); }
  else if (t.dataset.sact === "logmore") { loadLogs(true); }
});
root.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("tr[data-sopen]")) openMember(e.target.dataset.sopen); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && openId) { openId = null; drawDrawer(); } });
root.addEventListener("change", (e) => {
  if (e.target.dataset.sf === "dept") fDept = e.target.value;
  else if (e.target.dataset.sf === "rank") fRank = e.target.value;
  else if (e.target.dataset.sf === "status") fStatus = e.target.value;
  else return;
  draw();
});
root.addEventListener("input", (e) => {
  if (e.target.matches("[data-slq]")) { lq = e.target.value; clearTimeout(logTimer); logTimer = setTimeout(loadLogs, 300); return; }
  const sel = e.target.matches("[data-sq]") ? "[data-sq]" : e.target.matches("[data-smq]") ? "[data-smq]" : null;
  if (!sel) return;
  if (sel === "[data-sq]") q = e.target.value.trim().toLowerCase(); else mq = e.target.value.trim().toLowerCase();
  const pos = e.target.selectionStart; draw();
  const s = root.querySelector(sel); s.focus(); s.setSelectionRange(pos, pos);
});
// підказка над стовпчиком графіка
root.addEventListener("pointermove", (e) => {
  const box = e.target.closest("[data-chart]"); if (!box) return;
  const tip = box.querySelector(".sf-tip"), b = e.target.closest("[data-tip]");
  box.querySelectorAll(".sf-ch__b.is-hover").forEach((x) => x !== b && x.classList.remove("is-hover"));
  if (!b) { tip.hidden = true; return; }
  b.classList.add("is-hover");
  const r = box.getBoundingClientRect();
  tip.textContent = b.dataset.tip; tip.hidden = false;
  tip.style.left = `${Math.min(r.width - 10, Math.max(10, e.clientX - r.left))}px`; tip.style.top = `${e.clientY - r.top - 12}px`;
});
root.addEventListener("pointerleave", () => root.querySelectorAll(".sf-tip").forEach((t) => { t.hidden = true; }), true);

// Завантажуємо, коли відкрили вкладку «Керівництво»; далі — раз на 2 хвилини, поки вкладка відкрита.
let started = false;
const panel = () => document.querySelector('[data-panel="leadership"]');
const tryStart = () => {
  const p = panel();
  if (!p || p.hidden || document.getElementById("cbApp")?.hidden) return;
  if (!started) { started = true; load(); setInterval(() => { if (!panel().hidden && !document.hidden && !openId) load(true); }, 120000); }
};
new MutationObserver(tryStart).observe(document.getElementById("cabinet"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
tryStart();

// ---------- демо ----------
function demoStaff() {
  const ranks = [["Солдат", ""], ["Мол. сержант", ""], ["Сержант", ""], ["Ст. сержант", ""], ["Штаб-сержант", ""], ["Мол. лейтенант", ""], ["Лейтенант", ""], ["Ст. лейтенант", ""], ["Капітан", ""],
    ["Майор", "Заступник начальника відділу"], ["Полковник", "Начальник відділу"], ["Бригадний генерал", "Заступник голови сімʼї"], ["Генерал", "Голова сімʼї"]]
    .map(([name, title], i) => ({ level: i + 1, name, title }));
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const names = ["Aileen", "Nice", "Kevin", "Sem", "Kaluvan", "Maks", "Oleh", "Rico", "Vito", "Lola", "Tony", "Mia", "Leo", "Nika", "Bruno", "Dante", "Sasha", "Ivy", "Marco", "Yana", "Paolo", "Ksenia", "Enzo", "Liza", "Taras", "Gino"];
  const plan = [[13, null], [12, null], [11, "piar"], [10, "piar"], [11, "farm"], [10, "farm"], [11, "kapt"], [10, "kapt"]];
  const people = [["Dominic", 13, "piar"], ["Aileen", 12, null], ...plan.slice(2).map(([lvl, d], i) => [names[i + 1], lvl, d])];
  names.slice(8).forEach((n, i) => people.push([n, Math.max(0, Math.floor(rnd() * 9.9)), i % 9 === 8 ? null : ["piar", "farm", "kapt"][i % 3]]));
  const today = new Date(); const iso = (d) => d.toISOString().slice(0, 10);
  const members = people.map(([n, lvl, dept], i) => {
    const lazy = i > 8 && rnd() < 0.2, vac = !lazy && i > 8 && rnd() < 0.1;
    const daily = Array.from({ length: 30 }, (_, k) => (lazy && k > 18) || vac ? [0, 0] : rnd() < 0.65 ? [Math.floor(rnd() * 40), Math.floor(rnd() * 240)] : [0, 0]);
    const idle = lazy ? 10 + Math.floor(rnd() * 20) : Math.floor(rnd() * 3);
    const d7 = daily.slice(-7), sum = (a, j) => a.reduce((x, d) => x + d[j], 0);
    const joined = 20 + Math.floor(rnd() * 300);
    return {
      id: String(916397417421738034n + BigInt(i)), name: `${n} Castro`, username: n.toLowerCase() + "_castro", avatar: null,
      rank: lvl ? ranks[lvl - 1] : { level: 0, name: "Без рангу", title: "" }, dept,
      nickname: `${n} Castro | ${100 + i * 7}`, static_id: String(100 + i * 7), join_date: new Date(Date.now() - joined * 864e5).toLocaleDateString("uk-UA"), days_in_family: joined,
      joined_guild_at: new Date(Date.now() - (joined + 5) * 864e5).toISOString(), birth_date: `${String(1 + (i * 3) % 28).padStart(2, "0")}.${String(1 + (today.getMonth() + (i % 3 === 0 ? 0 : 5)) % 12).padStart(2, "0")}.199${i % 10}`,
      telegram: i % 2 ? "@" + n.toLowerCase() : null, vacation_until: vac ? iso(new Date(Date.now() + 9 * 864e5)) : null, vacation_reason: vac ? "Сесія в універі" : null,
      last_active: new Date(Date.now() - idle * 864e5).toISOString(), idle_days: idle, has_profile: i % 11 !== 10, invited_by: i > 2 ? String(916397417421738034n + BigInt([0, 3, 3, 4, 2, 6][i % 6])) : null,
      act: { d7: { messages: sum(d7, 0), voice_min: sum(d7, 1), days: d7.filter((d) => d[0] || d[1]).length }, d30: { messages: sum(daily, 0), voice_min: sum(daily, 1), days: daily.filter((d) => d[0] || d[1]).length } },
      daily: daily.slice(-14), money: { d30: Math.floor(rnd() * 40) * 1000, total: Math.floor(rnd() * 120) * 1000 }, reports30: Math.floor(rnd() * 6), _daily: daily,
    };
  });
  const series = Array.from({ length: 30 }, (_, k) => {
    const d = new Date(Date.now() - (29 - k) * 864e5);
    const rows = members.map((m) => m._daily[k]);
    return { date: iso(d), active: rows.filter((r) => r[0] || r[1] >= 1).length, messages: rows.reduce((a, r) => a + r[0], 0), voice_min: rows.reduce((a, r) => a + r[1], 0) };
  });
  members.forEach((m) => delete m._daily);
  // запрошені — з поля invited_by; двоє «пішли» з сімʼї
  for (const m of members) m.invites = [];
  for (const m of members) { const by = members.find((x) => x.id === m.invited_by); if (by) by.invites.push({ id: m.id, name: m.name, in_family: true, join_date: m.join_date }); }
  members[3].invites.push({ id: "1", name: "Rocco Castro", in_family: false, join_date: "01.03.2026" }, { id: "2", name: "Pia Castro", in_family: false, join_date: "11.05.2026" });
  members.sort((a, b) => b.rank.level - a.rank.level || a.name.localeCompare(b.name));
  return { ok: true, ranks, departments: { piar: { name: "Піар", emoji: "📢" }, farm: { name: "Фарм", emoji: "🌾" }, kapt: { name: "Капт", emoji: "⚔️" } },
    members, series, tracked_since: series[8].date, inactive_days: 7, server_time: new Date().toISOString(), reports: { pending: 2 }, paid: { d30: 243500, total: 812000 } };
}

// Демо-API: та сама поведінка, що й Worker (рахунки, журнал, ставки, виплати за запрошення) — у localStorage.
function demoApi() {
  const KEY = "castro.staff.demo.v1";
  let st; try { st = JSON.parse(localStorage.getItem(KEY)); } catch {}
  st ||= { ledger: [], logs: [], rates: {}, over: {}, seq: 1 };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
  const me = { id: "916397417421738034", name: "Dominic Castro" };
  const base = demoStaff();
  const log = (actor, action, target, details) => st.logs.unshift({ id: st.seq++, ts: Date.now(), actor, action, target: target || { id: "", name: "" }, details });
  const credit = (userId, userName, amount, kind, ref, note) => {
    if (ref && st.ledger.some((l) => l.ref === ref && l.userId === userId)) return false;
    st.ledger.unshift({ userId, userName, amount, kind, ref, note, ts: Date.now() }); return true;
  };
  const joinMs = (v) => { const m = String(v || "").match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : 0; };
  const cl = (v) => JSON.parse(JSON.stringify(v));
  return async (method, path, body) => {
    await new Promise((r) => setTimeout(r, 150));
    const d = cl(base);
    for (const m of d.members) {
      const o = st.over[m.id] || {};
      if (o.level !== undefined) m.rank = o.level ? d.ranks[o.level - 1] : { level: 0, name: "Без рангу", title: "" };
      if (o.dept !== undefined) m.dept = o.dept || null;
    }
    const find = (id) => d.members.find((m) => m.id === id);
    if (method === "GET" && path === "/contracts/staff") {
      for (const m of d.members) {
        const rate = st.rates[m.dept || ""];
        if (!rate?.amount) continue;
        const since = new Date(rate.since); const s0 = Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()) - 400 * 864e5; // демо: «нещодавні» запрошення
        for (const inv of m.invites) if (inv.in_family && joinMs(inv.join_date) >= s0 && credit(m.id, m.name, rate.amount, "invite", "invite:" + inv.id, "За запрошення: " + inv.name))
          log({ id: "system", name: "Автоматично" }, "invite_pay", { id: m.id, name: m.name }, { amount: rate.amount, invitee: inv.name, dept: m.dept });
      }
      save();
      const since30 = Date.now() - 30 * 864e5;
      for (const m of d.members) {
        const mine = st.ledger.filter((l) => l.userId === m.id), sum = (f) => mine.filter(f).reduce((a, l) => a + l.amount, 0);
        const earn = (l) => l.kind === "contract" || l.kind === "invite";
        m.money = { balance: sum(() => true), total: sum(earn) + (m.money?.total || 0), d30: sum((l) => earn(l) && l.ts > since30) + (m.money?.d30 || 0),
          contract: m.money?.total || 0, invite: sum((l) => l.kind === "invite"), manual: sum((l) => l.kind === "manual"), shop: sum((l) => l.kind === "shop") };
        m.money.balance += m.money.contract;
      }
      return { ...d, rates: st.rates };
    }
    if (method === "GET" && path.startsWith("/contracts/staff/member")) {
      const id = new URLSearchParams(path.split("?")[1]).get("id");
      const m = find(id);
      const ledger = st.ledger.filter((l) => l.userId === id).map((l) => ({ amount: l.amount, kind: l.kind, note: l.note, ts: l.ts }));
      if (m?.money?.total) ledger.push({ amount: m.money.total, kind: "contract", note: "Природний антибіотик III · 35 %", ts: Date.now() - 6 * 864e5 });
      return { ok: true, ledger, logs: st.logs.filter((l) => l.target.id === id), reports: { accepted: (m?.reports30 || 0) + 3, pending: id === me.id ? 1 : 0, rejected: 0 } };
    }
    if (method === "GET" && path.startsWith("/contracts/manage/")) {
      const p = new URLSearchParams(path.split("?")[1]), s = (p.get("q") || "").toLowerCase(), ids = (p.get("ids") || "").split(",");
      const hit = (u) => !s || ids.includes(u.id) || u.name.toLowerCase().includes(s);
      if (path.startsWith("/contracts/manage/log")) return { ok: true, logs: cl(st.logs.filter((l) => hit(l.target) || hit(l.actor)).slice(0, 100)) };
      const rows = Object.keys(CASINO).flatMap((k) => { try { return JSON.parse(localStorage.getItem(`castro.${k}.demo.v1`))?.ledger || []; } catch { return []; } });
      return { ok: true, logs: rows.map((l, id) => ({ id, ts: l.ts, kind: l.kind, amount: l.amount, note: l.note || "", user: { id: l.userId, name: l.userName || "" } }))
        .filter((l) => hit(l.user) && (!p.get("kind") || l.kind === p.get("kind"))).sort((a, b) => b.ts - a.ts).slice(0, 100) };
    }
    if (method === "POST" && path === "/contracts/manage") {
      const t = { id: body.target_id, name: body.target_name };
      if (body.action === "rank") {
        const m = find(t.id), before = m.rank.name, after = body.level ? d.ranks[body.level - 1].name : "Без рангу";
        if (m.rank.level >= 13 && m.id !== me.id) throw new Error("rank_too_high");
        st.over[t.id] = { ...(st.over[t.id] || {}), level: body.level }; log(me, "rank", t, { before, after });
      } else if (body.action === "dept") {
        const m = find(t.id), name = (k) => k ? d.departments[k].name : "Без відділу";
        st.over[t.id] = { ...(st.over[t.id] || {}), dept: body.dept }; log(me, "dept", t, { before: name(m.dept), after: name(body.dept) });
      } else if (body.action === "rates") {
        const changes = [];
        for (const k of Object.keys(d.departments)) {
          const amount = Math.max(0, Math.trunc(body.rates[k] || 0)), prev = st.rates[k] || { amount: 0 };
          if (amount !== (prev.amount || 0)) changes.push({ dept: k, before: prev.amount || 0, after: amount });
          st.rates[k] = { amount, since: amount ? (prev.amount ? prev.since : Date.now()) : 0 };
        }
        if (changes.length) log(me, "rates", null, { changes });
      }
      save(); return { ok: true };
    }
    throw new Error("not_found");
  };
}
