// Панель керівництва (кабінет → вкладка «Керівництво»): штатна структура, ранги, відділи, активність.
// Дані — GET auth.family-castro.com/contracts/staff (бот: ролі Discord і облік активності; Worker: гроші й звіти з D1).
// У демо на localhost (?demo=1) — згенеровані учасники.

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
const ERR = { forbidden: "Панель доступна лише керівництву.", bot_unreachable: "Бот сімʼї зараз не відповідає — спробуй за хвилину.", network: "Немає звʼязку з сервером.", unauthorized: "Сесія закінчилась — увійди знову." };

// ---------- дані ----------
async function fetchStaff() {
  if (isDemo) return demoStaff();
  let r;
  try { r = await fetch(API + "/contracts/staff", { credentials: "include", cache: "no-store" }); } catch { throw new Error("network"); }
  const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
  if (!d.ok) throw new Error(d.error || "server_error");
  return d;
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

async function load(quiet) {
  if (loading) return; loading = true;
  if (!quiet && !D) root.innerHTML = `<div class="ct-empty">Завантаження панелі…</div>`;
  try { D = await fetchStaff(); draw(); }
  catch (e) { if (!D) root.innerHTML = `<div class="ct-empty">${esc(ERR[e.message] || "Помилка: " + e.message)} <button class="ct-btn" data-sact="reload">Спробувати ще</button></div>`; }
  loading = false;
}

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
  const tabs = [["overview", "Огляд"], ["staff", "Штат"], ["activity", "Активність"]];
  root.innerHTML = `
    <div class="cb-kinds sf-tabs" role="tablist">${tabs.map(([k, n]) => `<button class="${tab === k ? "is-on" : ""}" data-stab="${k}" role="tab" aria-selected="${tab === k}">${n}</button>`).join("")}
      <span class="sf-upd">Оновлено ${new Date(D.server_time).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" })} <button class="sf-link" data-sact="reload">↻</button></span></div>
    ${tab === "overview" ? overview() : tab === "staff" ? staff() : activity()}`;
  drawDrawer();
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
host.addEventListener("click", (e) => { if (e.target.closest("[data-sclose]")) { openId = null; drawDrawer(); } });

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
    if (q && !`${m.name} ${m.username} ${m.nickname || ""} ${m.static_id || ""}`.toLowerCase().includes(q)) return false;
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
      <td class="sf-num">${money(m.money?.d30 || 0)}</td><td class="sf-num">${num(m.reports30 || 0)}</td></tr>`; }).join("")}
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

// ---------- Картка учасника ----------
function drawer(m) {
  if (!m) return "";
  const lim = D.inactive_days || 7, s = statusOf(m, lim);
  const inviter = m.invited_by && D.members.find((x) => x.id === m.invited_by);
  const rows = [
    ["Нік у грі", m.nickname || "—"], ["Статичний ID", m.static_id || "—"], ["Відділ", deptLabel(m.dept)],
    ["Ранг", m.rank.level ? `${m.rank.level}. ${m.rank.name}${m.rank.title ? " — " + m.rank.title : ""}` : "Без рангу"],
    ["У сімʼї", m.join_date ? `з ${m.join_date}${m.days_in_family != null ? ` · ${days(m.days_in_family)}` : ""}` : "—"],
    ["На сервері Discord", m.joined_guild_at ? `з ${dateUA(m.joined_guild_at)}` : "—"],
    ["День народження", m.birth_date || "—"], ["Telegram", m.telegram || "—"],
    ["Запросив", inviter ? inviter.name : m.invited_by ? "учасник поза сімʼєю" : "—"],
    ["Востаннє активний", lastSeen(m)],
  ];
  if (m.vacation_until) rows.push(["Відпустка", `до ${dateUA(m.vacation_until)}${m.vacation_reason ? " · " + m.vacation_reason : ""}`]);
  return `<div class="sf-drawer" role="dialog" aria-modal="true" aria-label="${esc(m.name)}"><div class="sf-drawer__bg" data-sclose></div>
    <aside class="sf-drawer__p">
      <button class="sf-x" data-sclose aria-label="Закрити">✕</button>
      <header class="sf-dh">${avatar(m, "sf-ava--xl")}<div><h3>${esc(m.name)}</h3><p>@${esc(m.username)}</p>${rankPill(m.rank)} ${statusPill(s)}</div></header>
      <div class="sf-dstats">
        <div><b>${hours(m.act.d7.voice_min)}</b><span>голосові, 7 дн.</span></div>
        <div><b>${num(m.act.d7.messages)}</b><span>повідомлень, 7 дн.</span></div>
        <div><b>${m.act.d30.days}</b><span>активних днів з 30</span></div>
        <div><b>${money(m.money?.d30 || 0)}</b><span>зароблено, 30 дн.</span></div>
        <div><b>${money(m.money?.total || 0)}</b><span>зароблено всього</span></div>
        <div><b>${num(m.reports30 || 0)}</b><span>звітів, 30 дн.</span></div>
      </div>
      <h4 class="sf-h4">Активність за 14 днів</h4>
      <div class="sf-dspark">${spark(m.daily)}</div>
      <dl class="sf-dl">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      ${m.has_profile ? "" : `<p class="sf-note">Анкети в боті немає — учасник не проходив реєстрацію.</p>`}
      <a class="ct-btn sf-dbtn" href="https://discord.com/users/${esc(m.id)}" target="_blank" rel="noopener">Профіль у Discord ↗</a>
    </aside></div>`;
}

// ---------- події ----------
root.addEventListener("click", (e) => {
  const t = e.target.closest("[data-stab],[data-smode],[data-ssort],[data-sopen],[data-sact],[data-sdept],[data-smetric]");
  if (!t) return;
  if (t.dataset.stab) { tab = t.dataset.stab; draw(); }
  else if (t.dataset.smode) { mode = t.dataset.smode; draw(); }
  else if (t.dataset.smetric) { metric = t.dataset.smetric; draw(); }
  else if (t.dataset.ssort) { sort = sort[0] === t.dataset.ssort ? [sort[0], -sort[1]] : [t.dataset.ssort, t.dataset.ssort === "name" || t.dataset.ssort === "dept" ? 1 : -1]; draw(); }
  else if (t.dataset.sdept) { tab = "staff"; fDept = t.dataset.sdept; draw(); }
  else if (t.dataset.sopen) { openId = t.dataset.sopen; drawDrawer(); }
  else if (t.dataset.sact === "reload") { load(true); }
});
root.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("tr[data-sopen]")) { openId = e.target.dataset.sopen; drawDrawer(); } });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && openId) { openId = null; drawDrawer(); } });
root.addEventListener("change", (e) => {
  if (e.target.dataset.sf === "dept") fDept = e.target.value;
  else if (e.target.dataset.sf === "rank") fRank = e.target.value;
  else if (e.target.dataset.sf === "status") fStatus = e.target.value;
  else return;
  draw();
});
root.addEventListener("input", (e) => {
  if (!e.target.matches("[data-sq]")) return;
  q = e.target.value.trim().toLowerCase();
  const pos = e.target.selectionStart; draw();
  const s = root.querySelector("[data-sq]"); s.focus(); s.setSelectionRange(pos, pos);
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
      last_active: new Date(Date.now() - idle * 864e5).toISOString(), idle_days: idle, has_profile: i % 11 !== 10, invited_by: i > 2 ? String(916397417421738034n) : null,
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
  members.sort((a, b) => b.rank.level - a.rank.level || a.name.localeCompare(b.name));
  return { ok: true, ranks, departments: { piar: { name: "Піар", emoji: "📢" }, farm: { name: "Фарм", emoji: "🌾" }, kapt: { name: "Капт", emoji: "⚔️" } },
    members, series, tracked_since: series[8].date, inactive_days: 7, server_time: new Date().toISOString(), reports: { pending: 2 }, paid: { d30: 243500, total: 812000 } };
}
