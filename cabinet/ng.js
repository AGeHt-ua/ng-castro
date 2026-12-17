// Кабінет → вкладка «Війна сімей»: дані сервера NG (API api.ng-gta5.com) через наш воркер /ng/*.
// Огляд (місце в сезоні, квадрати, найближчі й остання війна), Війни (історія з бійцями), Карта квадратів,
// Бійці (статистика з воєн, привʼязка до учасників Discord), Рейтинг, Арена, Розвідка (картка будь-якої сімʼї).
// Демо на localhost (?demo=1): ті самі функції ядра ng-core.js на згенерованих відповідях API.
import {
  familyCard, mapView, normWar, ourView, warsFromMap, fighterStats, matchMembers, ratingView, arenaView, SQUARE_TYPES, NG_SERVERS,
} from "./ng-core.js?v=20261218a";

const API = "https://auth.family-castro.com";
const root = document.getElementById("cbNg");
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");
// Калібрування карти (як на сторінці «Сімʼя»): ігрові X/Y ↔ «канонічні %» /map/map.js
const CALIB = { ax: 13.45, ay: 3.44, aX: -4000, aY: 8000, bx: 78.2, by: 99.53, bX: 4000, bY: -4000 };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const int = (n) => Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
const money = (n) => "$" + int(n);
const dt = (ms) => (ms ? new Date(ms).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const ago = (ms) => {
  if (!ms) return "ще не оновлювались";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 60 ? "щойно" : s < 3600 ? `${Math.floor(s / 60)} хв тому` : s < 86400 ? `${Math.floor(s / 3600)} год тому` : dt(ms);
};
const left = (ms) => {
  const s = Math.round((ms - Date.now()) / 1000);
  if (s <= 0) return "зараз";
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return d ? `${d} д ${h} год` : h ? `${h} год ${String(m).padStart(2, "0")} хв` : `${m}:${String(ss).padStart(2, "0")}`;
};
const ERR = {
  unauthorized: "Сесія закінчилась — увійди знову", no_access: "Доступ лише для членів сімʼї", bot_unreachable: "Бот сімʼї не відповідає — спробуй ще раз",
  not_configured: "Дані NG ще не підключено", network: "Немає звʼязку з сервером", busy: "API NG зараз зайняте — спробуй за хвилину",
  family_not_found: "Сімʼю з таким тегом не знайдено", ng_unavailable: "API NG не відповідає", forbidden: "Це може тільки керівництво",
  taken: "Цей персонаж уже привʼязаний до іншого учасника", unknown_character: "Такого бійця немає в наших війнах", bad_query: "Вкажи тег сімʼї",
};
const errText = (c) => ERR[c] || "Помилка: " + c;
const TYPE_ICON = { normal: "▫️", business: "💼", special: "⭐" };
const RESULT = { win: ["Перемога", "win"], loss: ["Поразка", "loss"], draw: ["Нічия", "draw"] };
// кольори сімей (у війнах API колір не приходить — беремо з рейтингу й карти)
const COLORS = new Map();
const learn = (list) => (list || []).forEach((f) => { if (f?.id != null && f.color) COLORS.set(f.id, f.color); });
const famTag = (f) => (f ? `<span class="ng-tag"${f.color || COLORS.get(f.id) ? ` style="--tag:${esc(f.color || COLORS.get(f.id))}"` : ""}>${esc(f.tag || "?")}</span>` : `<span class="ng-tag ng-tag--none">—</span>`);
const famName = (f) => (f ? `${famTag(f)}<b>${esc(f.name)}</b>` : "<b>Нічия земля</b>");
const delta = (rank, prev) => {
  if (rank == null || prev == null || rank === prev) return `<i class="ng-delta">—</i>`;
  return rank < prev ? `<i class="ng-delta is-up">▲ ${prev - rank}</i>` : `<i class="ng-delta is-down">▼ ${rank - prev}</i>`;
};

// ---------- транспорт ----------
let call;
if (isDemo) {
  const D = demoData();
  call = async (path, body) => D.api(path, body);
} else {
  call = async (path, body) => {
    let r;
    try {
      r = await fetch(API + path, { method: body ? "POST" : "GET", credentials: "include", cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    } catch { return { ok: false, error: "network" }; }
    const data = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
    return r.ok ? data : { ok: false, error: data?.error || "http_" + r.status };
  };
}

// ---------- стан ----------
const S = { view: "overview", state: null, map: null, wars: null, fighters: {}, rating: null, arena: null, rival: null, days: 30, warFilter: "all", feed: false, sel: null, mapFilter: "all" };
const VIEWS = [
  ["overview", "📊", "Огляд"], ["wars", "⚔️", "Війни"], ["map", "🗺️", "Карта"], ["fighters", "🎯", "Бійці"],
  ["rating", "🏆", "Рейтинг"], ["arena", "🥊", "Арена"], ["scout", "🔎", "Розвідка"],
];

function shell() {
  root.innerHTML = `
    <div class="ng-bar"><span class="ng-live"><i></i>Дані сервера NG</span><span class="ng-bar__info" data-ng-updated></span></div>
    <div class="cb-kinds ng-kinds" role="tablist" aria-label="Розділи війни сімей">
      ${VIEWS.map(([k, ic, t]) => `<button type="button" data-ng-view="${k}" role="tab" aria-selected="${k === S.view}" class="${k === S.view ? "is-on" : ""}"><span aria-hidden="true">${ic}</span>${t}</button>`).join("")}
    </div>
    <div class="ng-body" data-ng-body><div class="ct-empty">Завантаження даних NG…</div></div>`;
}

const body = () => root.querySelector("[data-ng-body]");
const setUpdated = (ms, extra = "") => { const el = root.querySelector("[data-ng-updated]"); if (el) el.textContent = `${NG_SERVERS[S.state?.server] || "UA 01"} · оновлено ${ago(ms)}${extra}`; };
const fail = (e) => `<div class="ct-empty ng-err">⚠️ ${esc(errText(e))}</div>`;

async function show(view) {
  S.view = view;
  root.querySelectorAll("[data-ng-view]").forEach((b) => { const on = b.dataset.ngView === view; b.classList.toggle("is-on", on); b.setAttribute("aria-selected", String(on)); });
  const el = body();
  if (!S.state) {
    const st = await call("/ng/state");
    if (!st.ok) { el.innerHTML = fail(st.error); return; }
    S.state = st;
    learn(st.rating?.top); learn([st.rating?.mine, st.family]);
  }
  if (!S.state.configured) { el.innerHTML = notConfigured(); return; }
  setUpdated(S.state.updated);
  try {
    if (view === "overview") return renderOverview();
    if (view === "wars") return renderWars();
    if (view === "map") return renderMap();
    if (view === "fighters") return renderFighters();
    if (view === "rating") return renderRating();
    if (view === "arena") return renderArena();
    if (view === "scout") return renderScout();
  } catch (e) {
    console.error(e);
    el.innerHTML = fail("render");
  }
}

function notConfigured() {
  return `<div class="cb-locks"><article class="cb-lock"><span class="cb-lock__n">🔑</span><h3>Дані NG ще не підключено</h3>
    <p>Керівництву треба додати ключ API NG у налаштування сервера сайту. Після цього тут зʼявляться війни, квадрати й рейтинг сімей — оновлення щохвилини.</p>
    <span class="cb-lock__badge">Скоро</span></article></div>`;
}

// ---------- Огляд ----------
function renderOverview() {
  const st = S.state, f = st.family, sq = st.squares;
  const ws = f?.warSummary || {};
  if (!f) {
    body().innerHTML = st.familyConfigured === false
      ? `<div class="ct-empty">Вкажи тег нашої сімʼї в налаштуваннях сервера (NG_FAMILY_TAG), щоб бачити наші війни.</div>`
      : `<div class="ct-empty">Дані сімʼї ще збираються — зазирни за хвилину.</div>`;
    return;
  }
  const stat = (icon, value, label, extra = "") => `<div class="cb-stat"><span class="cb-stat__icon">${icon}</span><b>${value}</b><span>${label}</span>${extra}</div>`;
  const next = st.upcoming || [];
  const last = st.last;
  const seasons = (st.seasons || []).slice(0, 6).reverse();
  const maxR = Math.max(1, ...seasons.map((s) => s.rating));
  body().innerHTML = `
    <header class="ng-hero">
      <span class="cb-corners" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
      <div class="ng-hero__logo">${f.logoUrl ? `<img src="${esc(f.logoUrl)}" alt="">` : `<img src="/assets/castro-logo.webp" alt="">`}</div>
      <div class="ng-hero__meta">
        <span class="cb-eyebrow">Сімʼя на сервері ${esc(NG_SERVERS[st.server] || st.server)}</span>
        <h3 class="ng-hero__name">${esc(f.name)} ${famTag(f)}</h3>
        <span class="ng-hero__sub">Сезон ${esc(f.season || "—")} · ${int(f.members)} у складі сімʼї в грі</span>
      </div>
      <div class="ng-hero__rank"><span>Місце в сезоні</span><b>${f.rank ? "#" + f.rank : "—"}</b>${delta(f.rank, f.prevRank)}</div>
    </header>
    <section class="cb-stats ng-stats" aria-label="Показники NG">
      ${stat("🏆", int(f.rating), "Очки впливу")}
      ${stat("🗺️", int(sq?.squares ?? f.territories?.length ?? 0), "Квадратів", sq ? `<small class="ng-stat__sub">💼 ${sq.byType?.business || 0} · ⭐ ${sq.byType?.special || 0}</small>` : "")}
      ${stat("💵", money(sq?.income || 0), "Дохід за годину")}
      ${stat("⚡", int(sq?.influence || 0), "Вплив за добу")}
      ${stat("⚔️", `${int(ws.won)}<em>/</em>${int(ws.lost)}`, `Війни за ${ws.days || 14} дн`, `<small class="ng-stat__sub">K/D ${ws.deaths ? (ws.kills / ws.deaths).toFixed(2) : int(ws.kills)}</small>`)}
    </section>
    <div class="ng-grid">
      <article class="cb-card ng-next">
        <header class="cb-card__head"><span class="cb-card__icon">⏳</span><h2>Найближчі війни</h2></header>
        ${next.length ? `<ul class="ng-list">${next.map(upcomingRow).join("")}</ul>` : `<div class="cb-empty ng-muted">Запланованих воєн немає. Щойно хтось оголосить війну нам чи ми — вона зʼявиться тут і в Discord.</div>`}
      </article>
      <article class="cb-card ng-last">
        <header class="cb-card__head"><span class="cb-card__icon">🏁</span><h2>Остання війна</h2>${last ? `<span class="cb-card__tag">${dt(last.endedAt || last.startedAt || last.scheduledAt)}</span>` : ""}</header>
        ${last ? scoreboard(last) : `<div class="cb-empty ng-muted">Ще немає завершених воєн.</div>`}
      </article>
      <article class="cb-card ng-seasons">
        <header class="cb-card__head"><span class="cb-card__icon">📈</span><h2>Сезони</h2></header>
        ${seasons.length ? `<div class="ng-bars">${seasons.map((s) => `<div class="ng-bars__col ${s.current ? "is-now" : ""}"><b>${s.rank ? "#" + s.rank : "—"}</b><span class="ng-bars__bar" style="--h:${Math.max(6, Math.round((s.rating / maxR) * 100))}%"></span><small>${esc(s.season.slice(5))}.${esc(s.season.slice(2, 4))}</small><em>${int(s.rating)}</em></div>`).join("")}</div>` : `<div class="cb-empty ng-muted">Історії сезонів ще немає.</div>`}
      </article>
      <article class="cb-card cb-card--top ng-topfam">
        <header class="cb-card__head"><span class="cb-card__icon">👑</span><h2>Топ сімей</h2><span class="cb-card__tag">${esc(st.rating?.season || "")}</span></header>
        ${st.rating ? `<ol class="cb-top">${st.rating.top.map((x) => famRow(x, f.id)).join("")}${st.rating.mine && st.rating.mine.rank > 10 ? `<li class="ng-gap">…</li>${famRow(st.rating.mine, f.id)}` : ""}</ol>` : `<div class="cb-empty ng-muted">Рейтинг ще завантажується.</div>`}
        <button class="cb-btn ng-more" type="button" data-ng-go="rating">Увесь рейтинг →</button>
      </article>
    </div>`;
}

function famRow(x, myId) {
  return `<li class="${x.id === myId ? "is-me" : ""}"><span class="cb-top__pos">${x.rank}</span>${x.logoUrl ? `<img src="${esc(x.logoUrl)}" alt="">` : `<span class="ng-dot" style="--tag:${esc(x.color || "#555")}"></span>`}<span class="cb-top__name">${esc(x.name)} ${famTag(x)}</span>${delta(x.rank, x.prevRank)}<span class="cb-top__pts">${int(x.rating)}</span></li>`;
}

function upcomingRow(w) {
  const attack = w.side === "attacker";
  const when = w.startedAt || w.scheduledAt;
  const sq = w.square || {};
  return `<li class="ng-war ${w.status === "active" ? "is-live" : ""}">
    <span class="ng-war__side ${attack ? "is-atk" : "is-def"}">${attack ? "Атака" : "Захист"}</span>
    <span class="ng-war__vs">проти ${famName(w.enemy)}</span>
    <span class="ng-war__sq">${TYPE_ICON[sq.type] || "▫️"} Квадрат #${w.zoneId}${sq.label ? ` «${esc(sq.label)}»` : ""}${sq.incomePerHour ? ` · ${money(sq.incomePerHour)}/год` : ""}</span>
    <span class="ng-war__time">${w.status === "active" ? `<b class="ng-pulse">● Іде зараз</b>` : `${dt(when)} · <b data-until="${when || 0}">${when ? left(when) : "—"}</b>`}</span>
  </li>`;
}

function scoreboard(w) {
  const [label, cls] = RESULT[w.result] || ["—", "draw"];
  const top = (w.ours || []).slice(0, 3);
  return `<div class="ng-score ng-score--${cls}">
      <div class="ng-score__team"><small>Ми</small><b>${w.ourKills ?? "—"}</b></div>
      <div class="ng-score__mid"><span class="ng-res ng-res--${cls}">${label}</span><small>${w.side === "attacker" ? "атакували" : "захищались"} · #${w.zoneId}</small></div>
      <div class="ng-score__team"><small>${famTag(w.enemy)}</small><b>${w.enemyKills ?? "—"}</b></div>
    </div>
    ${top.length ? `<ul class="ng-mvp">${top.map((p, i) => `<li><span>${["🥇", "🥈", "🥉"][i]}</span><b>${esc(p.name)}</b><em>${p.kills} кілів · ${int(p.damage)} шкоди</em></li>`).join("")}</ul>` : ""}`;
}

// ---------- Війни ----------
async function renderWars() {
  if (!S.wars) {
    body().innerHTML = `<div class="ct-empty">Завантаження воєн…</div>`;
    const r = await call("/ng/wars?limit=120");
    if (!r.ok) { body().innerHTML = fail(r.error); return; }
    S.wars = r;
  }
  const fid = S.state.family?.id;
  const all = S.feed ? S.wars.feed.wars : S.wars.wars;
  // спершу майбутні (найближча — перша), далі завершені від найновішої
  const order = (x, y) => (x.status === "completed") - (y.status === "completed") || (x.status === "completed" ? (y.when || 0) - (x.when || 0) : (x.when || 0) - (y.when || 0));
  const list = S.feed ? all : all.filter((w) => S.warFilter === "all" || w.result === S.warFilter || (S.warFilter === "soon" && w.status !== "completed")).sort(order);
  const done = S.wars.wars.filter((w) => w.status === "completed");
  const wins = done.filter((w) => w.result === "win").length;
  body().innerHTML = `
    <div class="ng-toolbar">
      <div class="ng-seg" role="group">
        <button type="button" data-ng-feed="0" class="${!S.feed ? "is-on" : ""}">Наші війни</button>
        <button type="button" data-ng-feed="1" class="${S.feed ? "is-on" : ""}">Усі війни сервера · 14 дн</button>
      </div>
      ${S.feed ? "" : `<div class="ng-seg" role="group">${[["all", "Усі"], ["soon", "Майбутні"], ["win", "Перемоги"], ["loss", "Поразки"]].map(([k, t]) => `<button type="button" data-ng-wf="${k}" class="${S.warFilter === k ? "is-on" : ""}">${t}</button>`).join("")}</div>
      <span class="ng-muted">Усього ${done.length} · перемог ${wins} (${done.length ? Math.round((wins / done.length) * 100) : 0}%)</span>`}
    </div>
    ${list.length ? `<div class="ng-wars">${list.map((w) => (S.feed ? feedCard(w, fid) : warCard(w))).join("")}</div>` : `<div class="ct-empty">Тут поки порожньо.</div>`}`;
}

function warCard(w) {
  const [label, cls] = RESULT[w.result] || (w.status === "active" ? ["Іде зараз", "live"] : ["Запланована", "soon"]);
  const when = w.endedAt || w.startedAt || w.scheduledAt;
  const table = (rows, title) => rows.length ? `<div class="ng-tbl"><h4>${title}</h4><table><thead><tr><th>Боєць</th><th>K</th><th>D</th><th>Шкода</th><th>Влучань</th><th>HS</th></tr></thead><tbody>
    ${rows.map((p) => `<tr><td>${esc(p.name)}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${int(p.damage)}</td><td>${p.hits}</td><td>${p.headshots}</td></tr>`).join("")}</tbody></table></div>` : "";
  const detail = (w.ours?.length || w.theirs?.length) ? `<details class="ng-details"><summary>Бійці (${(w.ours || []).length} проти ${(w.theirs || []).length})</summary><div class="ng-tbls">${table(w.ours || [], "Наші")}${table(w.theirs || [], esc(w.enemy?.name || "Суперник"))}</div></details>` : "";
  return `<article class="ng-wcard ng-wcard--${cls}">
    <span class="cb-corners" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    <div class="ng-wcard__head">
      <span class="ng-res ng-res--${cls}">${label}</span>
      <span class="ng-wcard__vs">${w.side === "attacker" ? "⚔️ Ми атакували" : "🛡️ Ми захищались"} · ${famName(w.enemy)}</span>
      <span class="ng-wcard__when">${dt(when)}</span>
    </div>
    <div class="ng-wcard__row">
      <span class="ng-wcard__score">${w.status === "completed" ? `<b>${w.ourKills ?? 0}</b> : <b>${w.enemyKills ?? 0}</b>` : w.status === "active" ? `<b class="ng-pulse">● LIVE</b>` : `<b data-until="${w.scheduledAt || 0}">${w.scheduledAt ? left(w.scheduledAt) : "—"}</b>`}</span>
      <span class="ng-muted">Квадрат #${w.zoneId}${w.participantLimit ? ` · ліміт ${w.participantLimit} бійців` : ""}${w.square?.type ? ` · ${TYPE_ICON[w.square.type]} ${SQUARE_TYPES[w.square.type]}` : ""}</span>
    </div>
    ${detail}
  </article>`;
}

function feedCard(w, fid) {
  const v = ourView(w, fid);
  const win = w.winnerId == null ? null : w.winnerId === w.attacker?.id ? "attacker" : "defender";
  const side = (f, k, kills) => `<span class="ng-fside ${win === k ? "is-win" : ""} ${f?.id === fid ? "is-us" : ""}">${famName(f)}<b>${w.status === "completed" ? kills : ""}</b></span>`;
  return `<article class="ng-feed ${v ? "is-ours" : ""}">
    ${side(w.attacker, "attacker", w.attackerKills)}<span class="ng-feed__vs">vs</span>${side(w.defender, "defender", w.defenderKills)}
    <span class="ng-feed__meta">#${w.zoneId} · ${w.status === "completed" ? dt(w.endedAt) : w.status === "active" ? `<b class="ng-pulse">● LIVE</b>` : dt(w.scheduledAt)}</span>
  </article>`;
}

// ---------- Карта ----------
let mapMod = null, mapApi = null;
const toCanon = (X, Y) => [CALIB.ax + ((X - CALIB.aX) * (CALIB.bx - CALIB.ax)) / (CALIB.bX - CALIB.aX), CALIB.ay + ((Y - CALIB.aY) * (CALIB.by - CALIB.ay)) / (CALIB.bY - CALIB.aY)];

async function renderMap() {
  if (!S.map) {
    body().innerHTML = `<div class="ct-empty">Завантаження карти квадратів…</div>`;
    const r = await call("/ng/map");
    if (!r.ok) { body().innerHTML = fail(r.error); return; }
    S.map = r;
    learn(r.map?.owners);
  }
  const m = S.map.map;
  if (!m) { body().innerHTML = `<div class="ct-empty">Карта квадратів ще завантажується — зазирни за хвилину.</div>`; return; }
  const fid = S.map.familyId;
  const owners = m.owners.slice(0, 8);
  body().innerHTML = `
    <div class="ng-toolbar">
      <div class="ng-seg" role="group">${[["all", "Усі"], ["ours", "Наші"], ["wars", "Війни"], ["free", "Вільні"], ["rich", "💼 ⭐ Прибуткові"]].map(([k, t]) => `<button type="button" data-ng-mf="${k}" class="${S.mapFilter === k ? "is-on" : ""}">${t}</button>`).join("")}</div>
      <span class="ng-muted">${m.squares.length} квадратів · наших ${m.ours.squares}</span>
    </div>
    <div class="ng-mapwrap">
      <div class="ng-map" id="ngMap"></div>
      <aside class="ng-side">
        <div class="ng-side__card" data-ng-square><div class="ng-muted">Натисни на квадрат на карті.</div></div>
        <div class="ng-side__card">
          <h4>Хто тримає квадрати</h4>
          <ul class="ng-owners">${owners.map((o) => `<li class="${o.id === fid ? "is-me" : ""}"><span class="ng-dot" style="--tag:${esc(o.color || "#777")}"></span><span>${esc(o.name)} ${famTag(o)}</span><b>${o.squares}</b><em>${money(o.income)}/год</em></li>`).join("")}</ul>
        </div>
        <div class="ng-side__card ng-legend">
          <span><i class="lg lg--ours"></i>Наші</span><span><i class="lg lg--war"></i>Війна</span><span><i class="lg lg--free"></i>Вільний</span><span><i class="lg lg--frozen"></i>Заморожений</span>
          <span class="ng-muted">Дохід: 💼 ${money(m.incomePerHour?.business || 0)}/год · ⭐ ${money(m.incomePerHour?.special || 0)}/год</span>
        </div>
      </aside>
    </div>`;
  if (!mapMod) mapMod = await import("/map/map.js?v=2");
  const spots = m.squares.filter((s) => {
    if (S.mapFilter === "ours") return s.owner?.id === fid;
    if (S.mapFilter === "wars") return !!s.war;
    if (S.mapFilter === "free") return !s.owner;
    if (S.mapFilter === "rich") return s.type !== "normal";
    return true;
  }).map((s) => {
    const b = s.bounds;
    const shape = [[b.minX, b.maxY], [b.maxX, b.maxY], [b.maxX, b.minY], [b.minX, b.minY]].map(([X, Y]) => toCanon(X, Y).map((v) => +v.toFixed(3)));
    const cls = s.owner?.id === fid ? "ng-ours" : s.war ? "ng-war" : s.frozen ? "ng-frozen" : s.owner ? "ng-owned" : "ng-free";
    return { id: "z" + s.zoneId, name: `#${s.zoneId}`, water: `${cls} ng-t-${s.type}`, sharp: true, fill: s.owner?.id === fid ? null : s.owner?.color || null, shape };
  });
  // невидима рамка навколо всіх квадратів — щоб на старті показати всю зону війни сімей
  if (m.squares.length) {
    const xs = m.squares.flatMap((s) => [s.bounds.minX, s.bounds.maxX]), ys = m.squares.flatMap((s) => [s.bounds.minY, s.bounds.maxY]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    spots.push({ id: "all", name: "", water: "ng-bbox", sharp: true, shape: [[x0, y1], [x1, y1], [x1, y0], [x0, y0]].map(([X, Y]) => toCanon(X, Y)) });
  }
  const DB = { settings: { mapStyle: "dark", mapCalib: CALIB }, spots };
  mapMod.configureMap({ getDb: () => DB, pref: (k, d) => d });
  mapApi?.destroy?.();
  const el = document.getElementById("ngMap");
  mapApi = mapMod.mountMap(el, { labels: false, selected: S.sel ? "z" + S.sel : null, onSelect: (id) => { S.sel = Number(id.slice(1)); mapApi.redraw({ selected: id }); squareInfo(); } });
  if (S.sel && spots.some((s) => s.id === "z" + S.sel)) mapApi.focus("z" + S.sel, 4); else if (spots.length) mapApi.focus("all");
  squareInfo();
}

function squareInfo() {
  const el = root.querySelector("[data-ng-square]");
  const s = S.map?.map?.squares.find((x) => x.zoneId === S.sel);
  if (!el || !s) return;
  const fid = S.map.familyId;
  const rows = [
    ["Тип", `${TYPE_ICON[s.type]} ${SQUARE_TYPES[s.type]}${s.label ? ` «${esc(s.label)}»` : ""}`],
    ["Власник", s.owner ? famName(s.owner) : "Нічия земля"],
    ["Дохід", `${money(s.incomePerHour)}/год · ⚡ ${s.influencePerDay}/добу`],
    ["Розмір", `${s.sizeMeters} м · центр X ${Math.round(s.center.x)}, Y ${Math.round(s.center.y)}`],
    s.capturedAt ? ["Захоплено", dt(s.capturedAt)] : null,
    s.cooldownUntil && s.cooldownUntil > Date.now() ? ["Кулдаун", `до ${dt(s.cooldownUntil)} · <b data-until="${s.cooldownUntil}">${left(s.cooldownUntil)}</b>`] : null,
    s.requiresOwnedAround ? ["Для атаки", `треба ${s.requiresOwnedAround} своїх квадратів поруч`] : null,
    s.frozen ? ["Стан", "❄️ Заморожений"] : null,
    s.eventOnly ? ["Стан", "Лише під час івенту"] : null,
    s.war ? ["Війна", `${s.war.status === "active" ? `<b class="ng-pulse">● Іде зараз</b>` : `запланована ${dt(s.war.scheduledAt)}`} · атакує ${famName(s.war.attacker)}`] : null,
  ].filter(Boolean);
  el.innerHTML = `<h4>Квадрат #${s.zoneId} ${s.owner?.id === fid ? `<span class="ng-res ng-res--win">Наш</span>` : ""}</h4><dl class="cb-dl">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

// ---------- Бійці ----------
async function renderFighters() {
  const key = String(S.days);
  if (!S.fighters[key]) {
    body().innerHTML = `<div class="ct-empty">Рахуємо статистику бійців…</div>`;
    const r = await call(`/ng/fighters?days=${S.days}`);
    if (!r.ok) { body().innerHTML = fail(r.error); return; }
    S.fighters[key] = r;
  }
  const r = S.fighters[key];
  const meLinked = r.fighters.some((f) => f.member?.id === r.me);
  body().innerHTML = `
    <div class="ng-toolbar">
      <div class="ng-seg" role="group">${[[7, "7 днів"], [30, "30 днів"], [0, "Увесь час"]].map(([d, t]) => `<button type="button" data-ng-days="${d}" class="${S.days === d ? "is-on" : ""}">${t}</button>`).join("")}</div>
      <span class="ng-muted">${r.wars} воєн · ${r.fighters.length} бійців</span>
    </div>
    ${r.fighters.length ? `<div class="ng-tblwrap"><table class="ng-fighters">
      <thead><tr><th>#</th><th>Боєць</th><th>Учасник</th><th>Воєн</th><th>Перемог</th><th>Кіли</th><th>Смерті</th><th>K/D</th><th>Шкода</th><th>HS %</th></tr></thead>
      <tbody>${r.fighters.map((f, i) => `<tr class="${f.member?.id === r.me ? "is-me" : ""}">
        <td class="ng-pos">${i + 1}</td><td><b>${esc(f.name)}</b></td>
        <td>${f.member ? esc(f.member.name) : !meLinked ? `<button class="ng-link" type="button" data-ng-link="${f.characterId}">Це я</button>` : S.state.lead ? `<button class="ng-link ng-link--lead" type="button" data-ng-link-lead="${f.characterId}">Привʼязати</button>` : `<span class="ng-muted">—</span>`}</td>
        <td>${f.wars}</td><td>${f.wins}</td><td><b>${f.kills}</b></td><td>${f.deaths}</td><td>${f.kd}</td><td>${int(f.damage)}</td><td>${f.hsPct}%</td></tr>`).join("")}</tbody>
    </table></div>
    <p class="cb-note">Бійці автоматично звʼязуються з учасниками Discord за статичним ID чи іменем персонажа. Якщо тебе не знайшло — натисни «Це я» біля свого персонажа.</p>` : `<div class="ct-empty">За цей період немає завершених воєн.</div>`}`;
}

async function link(characterId, userId) {
  const r = await call("/ng/link", { character_id: characterId, ...(userId ? { user_id: userId } : {}) });
  if (!r.ok) { alert(errText(r.error)); return; }
  S.fighters = {};
  renderFighters();
}

// ---------- Рейтинг ----------
async function renderRating() {
  if (!S.rating) {
    body().innerHTML = `<div class="ct-empty">Завантаження рейтингу…</div>`;
    const r = await call("/ng/rating");
    if (!r.ok) { body().innerHTML = fail(r.error); return; }
    S.rating = r;
    learn(r.rating?.families);
  }
  const rt = S.rating.rating;
  if (!rt) { body().innerHTML = `<div class="ct-empty">Рейтинг ще завантажується.</div>`; return; }
  const fid = S.state.family?.id;
  body().innerHTML = `
    <div class="ng-toolbar"><span class="cb-eyebrow">Сезон ${esc(rt.season)}${rt.current ? " · поточний" : ""}</span><span class="ng-muted">Топ-100 сімей за очками впливу · оновлено ${ago(S.rating.updated)}</span></div>
    <article class="cb-card cb-card--top"><ol class="cb-top ng-rating">${rt.families.map((x) => famRow(x, fid)).join("")}</ol></article>`;
}

// ---------- Арена ----------
async function renderArena() {
  if (!S.arena) {
    body().innerHTML = `<div class="ct-empty">Завантаження арени…</div>`;
    const r = await call("/ng/arena");
    if (!r.ok) { body().innerHTML = fail(r.error); return; }
    S.arena = r;
  }
  const a = S.arena.arena;
  if (!a) { body().innerHTML = `<div class="ct-empty">Дані арени ще завантажуються.</div>`; return; }
  // наші — за іменами бійців з наших воєн
  const ours = new Set(Object.values(S.fighters).flatMap((r) => r.fighters.map((f) => f.characterId)));
  const list = (rows, key, label) => `<ol class="cb-top">${rows.slice(0, 50).map((p) => `<li class="${ours.has(p.characterId) ? "is-me" : ""}"><span class="cb-top__pos">${p.rank}</span><span class="cb-top__name">${esc(p.name)}</span><span class="ng-muted">${p.matches} матчів · K/D ${p.deaths ? (p.kills / p.deaths).toFixed(2) : p.kills}</span><span class="cb-top__pts">${int(p[key])} ${label}</span></li>`).join("")}</ol>`;
  body().innerHTML = `
    <div class="ng-toolbar"><span class="ng-muted">На арені грали ${int(a.players)} гравців · оновлено ${ago(S.arena.updated)}</span></div>
    <div class="ng-grid ng-grid--2">
      <article class="cb-card cb-card--top"><header class="cb-card__head"><span class="cb-card__icon">🏅</span><h2>За перемогами</h2></header>${list(a.topByWins, "wins", "перемог")}</article>
      <article class="cb-card cb-card--top"><header class="cb-card__head"><span class="cb-card__icon">💀</span><h2>За кілами</h2></header>${list(a.topByKills, "kills", "кілів")}</article>
    </div>`;
}

// ---------- Розвідка ----------
function renderScout() {
  const recent = new Map();
  for (const w of S.wars?.wars || []) if (w.enemy && !recent.has(w.enemy.id)) recent.set(w.enemy.id, w.enemy);
  for (const x of S.state.rating?.top || []) if (x.id !== S.state.family?.id && recent.size < 12 && !recent.has(x.id)) recent.set(x.id, x);
  body().innerHTML = `
    <form class="ng-scout" data-ng-scout>
      <input name="tag" maxlength="12" placeholder="Тег сімʼї, напр. KZK" autocomplete="off" required>
      <button class="cb-btn cb-btn--red" type="submit">🔎 Знайти</button>
    </form>
    <div class="ng-chips">${[...recent.values()].map((f) => `<button type="button" class="ng-chip" data-ng-rival="${f.id}">${famTag(f)} ${esc(f.name)}</button>`).join("")}</div>
    <div data-ng-rival-card>${S.rival ? rivalCard(S.rival) : `<div class="ct-empty">Введи тег або обери суперника — покажемо склад, рейтинг, території й останні війни. Дані беруться з вільного ліміту API, тому пошук може бути недоступний кілька секунд.</div>`}</div>`;
}

async function scout(q) {
  const el = root.querySelector("[data-ng-rival-card]");
  el.innerHTML = `<div class="ct-empty">Шукаємо…</div>`;
  const r = await call(`/ng/family?${q}`);
  if (!r.ok) { el.innerHTML = fail(r.error); return; }
  S.rival = r.family;
  el.innerHTML = rivalCard(r.family);
}

function rivalCard(f) {
  const ws = f.warSummary;
  const fighters = fighterStats(f.wars.map((w) => ourView(w, f.id)).filter(Boolean)).slice(0, 8);
  return `<article class="cb-card ng-rival">
    <span class="cb-corners" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    <header class="ng-rival__head">${f.logoUrl ? `<img src="${esc(f.logoUrl)}" alt="">` : `<span class="ng-dot ng-dot--big" style="--tag:${esc(f.color || "#777")}"></span>`}
      <div><span class="cb-eyebrow">Розвідка</span><h3>${esc(f.name)} ${famTag(f)}</h3><span class="ng-muted">${int(f.members)} у складі · сезон ${esc(f.season || "—")}</span></div>
      <div class="ng-hero__rank"><span>Місце</span><b>${f.rank ? "#" + f.rank : "—"}</b>${delta(f.rank, f.prevRank)}</div></header>
    <div class="ng-kv">
      <div><b>${int(f.rating)}</b><span>очок</span></div><div><b>${f.territories.length}</b><span>квадратів</span></div>
      <div><b>${ws.won}/${ws.lost}</b><span>війни ${ws.days} дн</span></div><div><b>${ws.deaths ? (ws.kills / ws.deaths).toFixed(2) : ws.kills}</b><span>K/D</span></div>
    </div>
    ${fighters.length ? `<h4>Найнебезпечніші бійці</h4><ol class="cb-top">${fighters.map((p, i) => `<li><span class="cb-top__pos">${i + 1}</span><span class="cb-top__name">${esc(p.name)}</span><span class="ng-muted">${p.wars} воєн · K/D ${p.kd}</span><span class="cb-top__pts">${p.kills} кілів</span></li>`).join("")}</ol>` : ""}
    ${f.wars.length ? `<h4>Останні війни</h4><div class="ng-wars">${f.wars.slice(0, 8).map((w) => feedCard(w, S.state.family?.id)).join("")}</div>` : ""}
  </article>`;
}

// ---------- події ----------
root?.addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t || !root.contains(t)) return;
  if (t.dataset.ngView) show(t.dataset.ngView);
  else if (t.dataset.ngGo) show(t.dataset.ngGo);
  else if (t.dataset.ngFeed != null) { S.feed = t.dataset.ngFeed === "1"; renderWars(); }
  else if (t.dataset.ngWf) { S.warFilter = t.dataset.ngWf; renderWars(); }
  else if (t.dataset.ngMf) { S.mapFilter = t.dataset.ngMf; renderMap(); }
  else if (t.dataset.ngDays != null) { S.days = Number(t.dataset.ngDays); renderFighters(); }
  else if (t.dataset.ngLink) link(Number(t.dataset.ngLink));
  else if (t.dataset.ngLinkLead) {
    const id = prompt("Discord ID учасника, якому належить цей персонаж:");
    if (id && /^\d{5,25}$/.test(id.trim())) link(Number(t.dataset.ngLinkLead), id.trim());
  } else if (t.dataset.ngRival) scout(`id=${encodeURIComponent(t.dataset.ngRival)}`);
});
root?.addEventListener("submit", (e) => {
  const f = e.target.closest("[data-ng-scout]");
  if (!f) return;
  e.preventDefault();
  const tag = String(new FormData(f).get("tag") || "").trim();
  if (tag) scout(`tag=${encodeURIComponent(tag)}`);
});

// живі відліки до воєн і кулдаунів
setInterval(() => {
  if (!root || root.closest("[hidden]")) return;
  root.querySelectorAll("[data-until]").forEach((el) => { const t = Number(el.dataset.until); if (t) el.textContent = left(t); });
}, 1000);
// дані на сервері оновлюються щохвилини — оновлюємо огляд, поки вкладка відкрита
setInterval(async () => {
  if (!root || root.closest("[hidden]") || document.hidden) return;
  const st = await call("/ng/state");
  if (!st.ok) return;
  S.state = st;
  setUpdated(st.updated);
  if (S.view === "overview") renderOverview();
}, 60_000);

let started = false;
const start = () => { if (started || !root || root.closest("[hidden]")) return; started = true; shell(); show(S.view); };
if (root) {
  new MutationObserver(start).observe(root.closest(".cb-panel") || root, { attributes: true, attributeFilter: ["hidden"] });
  start();
}

// ---------- демо (localhost ?demo=1) ----------
function demoData() {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const now = Date.now(), H = 3600_000, iso = (ms) => new Date(ms).toISOString();
  const FAMS = [
    [777, "Family Castro", "CASTRO", "#e0182d"], [101, "Kozaky", "KZK", "#46ede2"], [202, "Haidamaky", "HDM", "#e13d3d"], [303, "Sirko Clan", "SRK", "#f2c14e"],
    [404, "Black Sea", "BSEA", "#4c8dff"], [505, "Zaporizhzhia", "ZPR", "#22c55e"], [606, "Vovky", "VVK", "#a855f7"], [707, "Lviv Mafia", "LVM", "#f97316"],
    [808, "Odesa Port", "ODP", "#06b6d4"], [909, "Kharkiv Iron", "KHI", "#94a3b8"],
  ].map(([id, name, tag, color]) => ({ id, name, tag, color, logoUrl: null }));
  const US = FAMS[0];
  const NAMES = ["Dominic Castro", "Kevin Castro", "Sem Castro", "Marco Castro", "Leo Castro", "Nikita Castro", "Andrii Castro", "Taras Castro", "Ivan Castro", "Oleh Castro", "Max Castro", "Roman Castro"];
  const ENEMY = ["Taras Shevchuk", "Ivan Sirko", "Petro Doroshenko", "Bohdan Khmel", "Yurii Kotsiubynskyi", "Ostap Vyshnia", "Danylo Halytskyi", "Pavlo Polubotok", "Hryhorii Skovoroda", "Ivan Mazepa"];
  const players = (side, names, n, base) => names.slice(0, n).map((name, i) => ({ characterId: base + i, name, side, kills: Math.floor(rnd() * 9), deaths: Math.floor(rnd() * 7), damage: Math.floor(300 + rnd() * 1800), hits: Math.floor(10 + rnd() * 40), headshots: Math.floor(rnd() * 6) }));
  // квадрати: 600 м, сітка 300 м від X −4300, Y 8500
  const squares = [];
  let zid = 1;
  for (let col = 6; col <= 20; col += 2) for (let row = 24; row <= 38; row += 2) {
    const minX = -4300 + col * 300, maxY = 8500 - row * 300;
    const type = rnd() < 0.12 ? "special" : rnd() < 0.3 ? "business" : "normal";
    const owner = rnd() < 0.62 ? (rnd() < 0.16 ? US : pick(FAMS.slice(1))) : null;
    squares.push({ zoneId: zid++, type, key: null, label: type === "special" ? pick(["FZ", "PORT", "AIR", "MINE"]) : null, col, row, cells: 2, sizeMeters: 600,
      bounds: { minX, maxX: minX + 600, minY: maxY - 600, maxY }, center: { x: minX + 300, y: maxY - 300 },
      incomePerHour: { normal: 0, business: 300, special: 750 }[type], influencePerDay: { normal: 1, business: 3, special: 10 }[type],
      requiresOwnedAround: type === "special" ? 2 : 0, eventOnly: false, frozen: rnd() < 0.05,
      owner, capturedAt: owner ? iso(now - rnd() * 9 * 24 * H) : null, cooldownUntil: owner && rnd() < 0.2 ? iso(now + rnd() * 5 * H) : null, war: null });
  }
  const enemyOwned = squares.filter((s) => s.owner && s.owner.id !== US.id);
  const usOwned = squares.filter((s) => s.owner?.id === US.id);
  enemyOwned[2].war = { id: 9901, status: "scheduled", attacker: US, scheduledAt: iso(now + 1.4 * H), startedAt: null };
  if (usOwned[0]) usOwned[0].war = { id: 9902, status: "scheduled", attacker: FAMS[2], scheduledAt: iso(now + 26 * H), startedAt: null };
  enemyOwned[7].war = { id: 9903, status: "active", attacker: FAMS[3], scheduledAt: iso(now - 0.2 * H), startedAt: iso(now - 0.2 * H) };
  const mapResp = { serverId: "ua01", grid: { originX: -4300, originY: 8500, cols: 30, rows: 44, cellMeters: 300 }, incomePerHour: { normal: 0, business: 300, special: 750 }, influencePerDay: { normal: 1, business: 3, special: 10 }, squares };
  // війни за 14 днів
  const wars = [];
  for (let i = 0; i < 26; i++) {
    const ours = i % 2 === 0;
    const a = ours ? (rnd() < 0.5 ? US : pick(FAMS.slice(1))) : pick(FAMS.slice(1));
    let d = ours && a.id !== US.id ? US : pick(FAMS.slice(1).filter((f) => f.id !== a.id));
    const start = now - (i + 1) * 12 * H;
    const ak = Math.floor(5 + rnd() * 12), dk = Math.floor(5 + rnd() * 12);
    wars.push({ id: 9000 - i, zoneId: pick(squares).zoneId, status: "completed", attacker: a, defender: d, winnerFamilyId: ak === dk ? null : ak > dk ? a.id : d.id,
      attackerKills: ak, defenderKills: dk, participantLimit: 15, scheduledAt: iso(start), startedAt: iso(start + 10_000), endedAt: iso(start + 35 * 60_000),
      players: [...players("attacker", a.id === US.id ? NAMES : ENEMY, 6 + Math.floor(rnd() * 5), a.id === US.id ? 500 : 9000 + a.id), ...players("defender", d.id === US.id ? NAMES : ENEMY, 6 + Math.floor(rnd() * 5), d.id === US.id ? 500 : 9000 + d.id)] });
  }
  const famResp = (f) => {
    const fw = wars.filter((w) => w.attacker.id === f.id || w.defender.id === f.id);
    const won = fw.filter((w) => w.winnerFamilyId === f.id).length;
    const sumK = fw.reduce((acc, w) => acc + (w.attacker.id === f.id ? w.attackerKills : w.defenderKills), 0);
    const sumD = fw.reduce((acc, w) => acc + (w.attacker.id === f.id ? w.defenderKills : w.attackerKills), 0);
    const rk = ratingResp.families.find((x) => x.familyId === f.id);
    return { serverId: "ua01", family: { ...f, members: 20 + (f.id % 30) },
      rating: [{ season: "2026-12", currentSeason: true, rank: rk?.rank, rating: rk?.rating, prevRank: rk?.prevRank }, { season: "2026-11", currentSeason: false, rank: (rk?.rank || 5) + 1, rating: 14000, prevRank: 6 }, { season: "2026-10", currentSeason: false, rank: 7, rating: 9800, prevRank: 9 }, { season: "2026-09", currentSeason: false, rank: 9, rating: 7100, prevRank: 12 }],
      territories: squares.filter((s) => s.owner?.id === f.id).map((s) => ({ zoneId: s.zoneId, capturedAt: s.capturedAt, cooldownUntil: s.cooldownUntil })),
      warSummary: { days: 14, played: fw.length, won, lost: fw.length - won, kills: sumK, deaths: sumD }, wars: fw.slice(0, 20) };
  };
  const ratingResp = { serverId: "ua01", season: "2026-12", currentSeason: true, seasons: ["2026-12", "2026-11"],
    families: FAMS.map((f, i) => ({ familyId: f.id, name: f.name, tag: f.tag, color: f.color, logoUrl: null, rating: 16000 - i * 1100 + Math.floor(rnd() * 500), rank: 0, prevRank: Math.max(1, i + 1 + Math.floor(rnd() * 5) - 2) }))
      .sort((x, y) => y.rating - x.rating).map((f, i) => ({ ...f, rank: i + 1 })) };
  const arenaResp = { players: 4943, topByWins: [...NAMES, ...ENEMY].map((name, i) => ({ rank: i + 1, characterId: i < NAMES.length ? 500 + i : 8000 + i, name, matchesPlayed: 400 - i * 9, matchesWon: 300 - i * 11, kills: 1700 - i * 40, deaths: 1100 - i * 20 })) };
  arenaResp.topByKills = [...arenaResp.topByWins].sort((x, y) => y.kills - x.kills).map((p, i) => ({ ...p, rank: i + 1 }));
  const members = NAMES.slice(0, 9).map((name, i) => ({ id: String(916397417421738034n + BigInt(i)), name, game_name: name, static_id: "" }));
  const links = {};
  const card = familyCard(famResp(US));
  const map = mapView(mapResp, US.id);
  const views = () => {
    const byId = new Map();
    for (const v of warsFromMap(map, US.id)) byId.set(v.id, v);
    for (const w of wars.map(normWar)) { const v = ourView(w, US.id); if (v) byId.set(v.id, v); }
    return [...byId.values()].sort((x, y) => (y.when || 0) - (x.when || 0));
  };
  return {
    async api(path, body) {
      await new Promise((r) => setTimeout(r, 150));
      const u = new URL(path, location.origin);
      const p = u.pathname;
      const all = views();
      if (p === "/ng/state") {
        const rt = ratingView(ratingResp);
        return { ok: true, lead: true, configured: true, familyConfigured: true, server: "ua01", updated: now - 40_000,
          family: { ...card, wars: undefined }, squares: map.ours, seasons: card.seasons,
          upcoming: all.filter((w) => w.status !== "completed").sort((x, y) => (x.when || 0) - (y.when || 0)),
          last: all.find((w) => w.status === "completed") || null,
          rating: { season: rt.season, top: rt.families.slice(0, 10), mine: rt.families.find((f) => f.id === US.id) } };
      }
      if (p === "/ng/map") return { ok: true, familyId: US.id, updated: now - 40_000, map };
      if (p === "/ng/wars") return { ok: true, wars: all, feed: { updated: now - 90_000, wars: wars.map(normWar) } };
      if (p === "/ng/fighters") {
        const days = Number(u.searchParams.get("days")) || 0;
        const v = all.filter((w) => !days || (w.when || 0) > now - days * 86400_000);
        return { ok: true, days, wars: v.filter((w) => w.status === "completed").length, fighters: matchMembers(fighterStats(v), members, links), me: members[0].id };
      }
      if (p === "/ng/rating") return { ok: true, updated: now - 200_000, rating: ratingView(ratingResp) };
      if (p === "/ng/arena") return { ok: true, updated: now - 600_000, arena: arenaView(arenaResp) };
      if (p === "/ng/family") {
        const id = Number(u.searchParams.get("id")), tag = String(u.searchParams.get("tag") || "").toLowerCase();
        const f = FAMS.find((x) => x.id === id || x.tag.toLowerCase() === tag);
        return f ? { ok: true, updated: now, family: familyCard(famResp(f)) } : { ok: false, error: "family_not_found" };
      }
      if (p === "/ng/link") { links[String(body.character_id)] = body.user_id || members[0].id; return { ok: true }; }
      return { ok: false, error: "not_found" };
    },
  };
}
