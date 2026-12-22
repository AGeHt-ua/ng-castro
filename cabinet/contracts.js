// Звітність по контрактах (кабінет → вкладка «Контракти»).
// Сайт не бачить гру: контракт виконують у грі, а тут подають звіт — який контракт, хто працював, скріншоти.
// Керівництво перевіряє: прийнято → відсоток відділу від прибутку ділиться між учасниками за їхніми відсотками
// й зараховується на рахунок у доларах; бот пише в Discord.
// На сайті — API auth.family-castro.com/contracts/*, у демо на localhost (?demo=1) — те саме ядро з localStorage.
import { createContractsApi, payoutPctOf, splitPayout } from "./contracts-core.js?v=20261222b";

const API = "https://auth.family-castro.com";
const root = document.getElementById("cbContracts");
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");

// Картинка контракту за серією (id «logistics-2» → logistics); власні контракти керівництва — без картинки.
const ART = new Set(["antibiotic", "clean", "logistics", "darkwater"]);
const artOf = (c) => { const k = String(c?.id || "").replace(/-\d+$/, ""); return ART.has(k) ? k : c?.job === "fish" ? "darkwater" : ""; };
const artSrc = (k, small) => `/assets/contracts/${k}${small ? "-s" : ""}.webp?v=1`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
const fmt = (n) => (Number(n) || 0).toLocaleString("uk-UA", { maximumFractionDigits: 1 });
const dt = (ms) => new Date(ms).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const ERR = {
  forbidden: "Це може тільки керівництво", shot_required: "Додайте хоча б один скріншот з гри", own_request: "У звіті є ти — прийняти його має інший керівник", already_reviewed: "Звіт уже перевірили",
  no_access: "Доступ лише для членів сімʼї", unauthorized: "Сесія закінчилась — увійдіть знову", too_big: "Скріншот завеликий",
  bad_type: "Підтримуються лише JPG, PNG, WEBP", bot_unreachable: "Бот сімʼї не відповідає — спробуйте ще раз",
  bad_shares: "Відсотки учасників мають разом давати 100 %",
  title_required: "Вкажіть назву", network: "Немає звʼязку з сервером", not_found: "Контракт не знайдено",
};
const errText = (c) => ERR[c] || "Помилка: " + c;
const RSTATUS = { pending: ["На перевірці", "cd"], accepted: ["Прийнято", "free"], rejected: ["Відхилено", "rej"] };

// ---------- транспорт ----------
let call, uploadShot, shotSrc;
if (isDemo) {
  const KEY = "castro.contracts.demo.v3";
  let s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
  s ||= { contracts: {}, reports: {}, shots: {}, seeded: false };
  s.ledger ||= [];
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  const cl = (v) => JSON.parse(JSON.stringify(v));
  const store = {
    async listContracts() { return cl(Object.values(s.contracts)); }, async putContract(c) { s.contracts[c.id] = cl(c); save(); },
    async delContract(id) { delete s.contracts[id]; save(); },
    async seeded() { return s.seeded; }, async markSeeded() { s.seeded = true; save(); },
    async getReport(id) { return s.reports[id] ? cl(s.reports[id]) : null; }, async putReport(r) { s.reports[r.id] = cl(r); save(); },
    async delReport(id) { delete s.reports[id]; save(); },
    async review(r, credits) { if (s.reports[r.id]?.status !== "pending") return false; s.reports[r.id] = cl(r); await this.credit(credits); return true; },
    async credit(rows) {
      for (const x of rows) if (!s.ledger.some((l) => l.ref === x.ref && l.userId === x.userId)) s.ledger.push({ ...x, ts: Date.now() });
      save();
    },
    async wallet(userId) {
      const mine = s.ledger.filter((l) => l.userId === userId);
      return { balance: mine.reduce((a, l) => a + l.amount, 0), earned: mine.filter((l) => l.kind === "contract" || l.kind === "invite").reduce((a, l) => a + l.amount, 0),
        history: cl(mine).sort((a, b) => b.ts - a.ts).slice(0, 30) };
    },
    async top(limit) {
      const m = new Map();
      for (const l of s.ledger) if (l.kind === "contract" || l.kind === "invite") { const x = m.get(l.userId) || { id: l.userId, name: l.userName, earned: 0 }; x.earned += l.amount; m.set(l.userId, x); }
      return [...m.values()].sort((a, b) => b.earned - a.earned).slice(0, limit);
    },
    async listReports({ status, userId, limit }) {
      return cl(Object.values(s.reports).filter((r) => userId ? (r.userId === userId || r.participants.some((p) => p.id === userId))
        : status === "reviewed" ? r.status !== "pending" : r.status === (status || "pending")).sort((a, b) => b.ts - a.ts).slice(0, limit || 50));
    },
  };
  const MEMBERS = ["Aileen Castro", "Nice Castro", "Kevin Castro", "Sem Castro", "Kaluvan Castro", "Maks Castro", "Oleh Castro"]
    .map((name, i) => ({ id: String(100000 + i), name }));
  const handle = createContractsApi(store, { listMembers: async () => [{ id: "916397417421738034", name: "Dominic Castro" }, ...MEMBERS], onReport: async () => {}, onReview: async () => {} });
  const user = { id: "916397417421738034", name: "Dominic Castro", lead: true, owner: true };
  call = async (m, p, b) => { const { data } = await handle(m, p, b ? cl(b) : null, user); if (!data.ok) throw new Error(data.error); return data; };
  uploadShot = async (blob) => {
    const url = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    const id = "demo" + Math.random().toString(36).slice(2, 16) + Date.now().toString(36);
    s.shots[id] = url; save(); return id;
  };
  shotSrc = (id) => s.shots[id] || "";
} else {
  call = async (m, p, b) => {
    let r; try { r = await fetch(API + p, { method: m, credentials: "include", cache: "no-store", headers: b ? { "Content-Type": "application/json" } : undefined, body: b ? JSON.stringify(b) : undefined }); }
    catch { throw new Error("network"); }
    const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
    if (!d.ok) throw new Error(d.error || "server_error");
    return d;
  };
  uploadShot = async (blob) => {
    let r; try { r = await fetch(API + "/contracts/shot", { method: "POST", credentials: "include", headers: { "Content-Type": blob.type }, body: blob }); }
    catch { throw new Error("network"); }
    const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
    if (!d.ok) throw new Error(d.error || "server_error");
    return d.id;
  };
  shotSrc = (id) => `${API}/contracts/shot/${id}`;
}

// Стискаємо скріншот у браузері: до 1600 px по довшій стороні, JPEG.
async function shrink(file) {
  if (!/^image\//.test(file.type)) throw new Error("bad_type");
  const img = await createImageBitmap(file).catch(() => { throw new Error("bad_type"); });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return await new Promise((res) => c.toBlob(res, "image/jpeg", 0.82));
}

// ---------- стан ----------
let S = null, view = "new", sel = null, q = "", mq = "", picked = new Set(), files = [], busy = false;
const shares = new Map();                         // id учасника → відсоток виконання (рядок з поля)

function toast(text, ok = true) {
  const t = document.createElement("div");
  t.className = "ct-toast" + (ok ? "" : " is-err"); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3600);
}

// Сповіщення керівництву: число звітів на перевірку — на вкладці «Звіти», розділі «Контракти» й банером в «Огляді».
let seenQueue = null, firstLoad = true;
function notify(state) {
  const n = state?.me?.lead ? (state.queue || []).length : 0;
  const label = n > 99 ? "99+" : String(n);
  for (const el of document.querySelectorAll("#cbReportsBadge, [data-kind-badge=contracts]")) {
    el.hidden = !n; el.textContent = n ? label : "";
  }
  const alert = document.getElementById("cbReviewAlert");
  if (alert) {
    alert.hidden = !n;
    const t = document.getElementById("cbReviewAlertTitle");
    if (t) t.textContent = n === 1 ? "1 звіт чекає на перевірку" : `${label} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? "звіти чекають" : "звітів чекають"} на перевірку`;
  }
  document.title = document.title.replace(/^\(\d+\+?\) /, "");
  if (n) document.title = `(${label}) ${document.title}`;
  if (seenQueue !== null && n > seenQueue) toast(n - seenQueue === 1 ? "Новий звіт на перевірку" : `Нових звітів на перевірку: ${n - seenQueue}`);
  seenQueue = n;
}

async function load() {
  try {
    S = await call("GET", "/contracts/state");
    if (!S.contracts.some((c) => c.id === sel)) sel = S.contracts[0]?.id || null;
    if ((view === "queue" || view === "recent") && !S.me?.lead) view = "new";
    if (firstLoad && S.me?.lead && (S.queue || []).length) view = "queue";   // керівництво — одразу до черги
    firstLoad = false;
    notify(S);
    draw();
  } catch (e) {
    root.innerHTML = `<div class="ct-empty">${esc(errText(e.message))} <button class="ct-btn" data-act="reload">Спробувати ще</button></div>`;
  }
}

async function act(fn, okText) {
  if (busy) return false; busy = true;
  let ok = true;
  try { await fn(); if (okText) toast(okText); await load(); }
  catch (e) { ok = false; toast(errText(e.message), false); }
  busy = false; return ok;
}

// ---------- рендер ----------
function draw() {
  if (!S) return;
  const lead = !!S.me?.lead;
  const pendingMine = (S.mine || []).filter((r) => r.status === "pending").length;
  const tabs = [["new", "Подати звіт", 0], ["mine", "Мої звіти", pendingMine]];
  if (lead) tabs.push(["queue", "На перевірці", (S.queue || []).length], ["recent", "Перевірені", 0]);
  root.innerHTML = `
    <div class="ct-filters ct-tabs2">${tabs.map(([k, n, c]) => `<button class="${view === k ? "is-on" : ""} ${c ? "has-badge" : ""}" data-view="${k}">${n}${c ? ` <span>${c}</span>` : ""}</button>`).join("")}</div>
    ${view === "new" ? newReport(lead) : view === "mine" ? reportList(S.mine, "Ти ще не подавав звітів. Виконали контракт у грі — подай звіт на вкладці «Подати звіт».", false)
      : view === "queue" ? reportList(S.queue, "Звітів на перевірці немає 👌", true) : reportList(S.recent, "Ще немає перевірених звітів.", false)}`;
  updateShares();
  root.querySelectorAll("[data-review]").forEach(updateReview);
}

// Серія контракту — назва без римського рівня («Логістика II» → «Логістика», рівень «II»).
const ROMAN = /\s+(I{1,3}|IV|VI{0,3}|IX|X)$/;
const seriesOf = (c) => String(c.title || "").replace(ROMAN, "").trim() || String(c.title || "");
const levelOf = (c) => (String(c.title || "").match(ROMAN) || [])[1] || "";
function seriesList() {
  const m = new Map();
  for (const c of [...S.contracts].sort((x, y) => (x.sort ?? 100) - (y.sort ?? 100))) {
    const k = seriesOf(c);
    if (!m.has(k)) m.set(k, { name: k, issuer: c.issuer, art: artOf(c), items: [] });
    m.get(k).items.push(c);
  }
  return [...m.values()];
}
const step = (n, title, hint, extra = "") =>
  `<div class="cx-step"><span class="cx-step__n">${n}</span><div class="cx-step__t"><b>${title}</b>${hint ? `<small>${hint}</small>` : ""}</div>${extra}</div>`;
const fileUrls = new Map();
const fileUrl = (f) => { if (!fileUrls.has(f)) fileUrls.set(f, URL.createObjectURL(f)); return fileUrls.get(f); };

function newReport(lead) {
  const c = S.contracts.find((x) => x.id === sel);
  const groups = seriesList();
  return `<div class="cx">
    ${step(1, "Обери контракт", "Серію й рівень, який виконали в грі", lead ? `<button class="ct-btn ct-btn--ghost cx-step__btn" data-act="new">+ Новий контракт</button>` : "")}
    <div class="cx-series">${groups.map((g) => {
      const on = g.items.some((x) => x.id === sel);
      return `<div class="cx-s ${on ? "is-on" : ""}">
        <button type="button" class="cx-s__main" data-sel="${esc(on ? sel : g.items[0].id)}">
          <span class="cx-s__art">${g.art ? `<img src="${artSrc(g.art)}" alt="" loading="lazy">` : `<i>📄</i>`}</span>
          <span class="cx-s__name">${esc(g.name)}</span><small>${esc(g.issuer || "")}</small>
        </button>
        ${g.items.length > 1 || levelOf(g.items[0]) ? `<div class="cx-s__lv">${g.items.map((x) => `<button type="button" data-sel="${esc(x.id)}" class="${x.id === sel ? "is-on" : ""}" title="${esc(x.title)}">${esc(levelOf(x) || "•")}</button>`).join("")}</div>` : ""}
      </div>`; }).join("") || `<div class="ct-empty">Каталог контрактів порожній</div>`}</div>
    ${c ? contractCard(c, lead) + reportForm(c) : ""}
  </div>`;
}

function contractCard(c, lead) {
  const r = c.reward || {};
  const art = artOf(c);
  const tiles = [
    r.money ? ["Гроші сімʼї", `+${money(r.money)}`, "plus"] : null,
    r.rep ? ["Репутація", `+${fmt(r.rep)}`, "plus"] : null,
    r.xp ? ["Досвід сімʼї", `+${fmt(r.xp)}`, ""] : null,
    r.minMembers ? ["Склад", `від ${r.minMembers}`, "", r.fee ? `внесок ${money(r.fee)}` : ""] : null,
  ].filter(Boolean);
  return `<section class="cx-card ${art ? "has-art" : ""}">
    <div class="cx-card__info">
      <span class="ct-issuer">${esc(c.issuer || "Контракт")}</span>
      <h3>${esc(c.title)}</h3>
      ${c.dialog ? `<p class="cx-card__dialog">${esc(c.dialog)}</p>` : ""}
      ${c.goals?.length ? `<div class="cx-label">Що зробити в грі</div>
        <div class="cx-goals">${c.goals.map((g) => `<div class="cx-goal"><b>${fmt(g.target)}</b><span>${esc(g.name)}</span>${g.unitPrice ? `<small>${money(g.unitPrice)} за шт.</small>` : ""}</div>`).join("")}</div>` : ""}
    </div>
    ${art ? `<div class="cx-card__art"><img src="${artSrc(art)}" alt=""></div>` : ""}
    ${tiles.length || r.materials ? `<div class="cx-rewards">
      <div class="cx-label">Нагорода</div>
      <div class="cx-tiles">${tiles.map(([k, v, cls, sub]) => `<div class="cx-tile"><small>${k}</small><b class="${cls === "plus" ? "ct-plus" : ""}">${v}</b>${sub ? `<em>${sub}</em>` : ""}</div>`).join("")}
      ${r.materials ? `<div class="cx-tile cx-tile--wide"><small>Матеріали</small><b>${esc(r.materials)}</b></div>` : ""}</div>
    </div>` : ""}
    ${lead ? `<div class="cx-card__lead"><button class="ct-link" data-act="edit">редагувати</button><button class="ct-link ct-danger" data-act="delete">видалити</button></div>` : ""}
  </section>`;
}

function reportForm(c) {
  const r = c.reward || {};
  const me = S.me.id;
  const people = (S.members || []).filter((m) => m.id !== me);
  const shown = people.filter((m) => !mq || m.name.toLowerCase().includes(mq));
  const count = picked.size + 1;
  const enough = !r.minMembers || count >= r.minMembers;
  const team = [{ id: me, name: S.me.name, me: true }, ...[...picked].map((id) => ({ id, name: nameOf(id) }))];
  return `<form class="cx-form" data-report-form>
    ${step(2, "Хто працював", "Познач учасників і впиши кожному відсоток виконання контракту — разом 100 %",
      `<span class="cx-count ${enough ? "is-ok" : ""}">${count} ${plural(count)}${r.minMembers ? ` · треба від ${r.minMembers}` : ""}</span>`)}
    <div class="cx-pane">
      <div class="cx-team">
        ${team.map((x) => `<div class="cx-row"><span class="cx-row__name">${esc(x.name)}${x.me ? ` <em>ти</em>` : ""}</span>
          <label class="cx-pct"><input type="number" inputmode="decimal" min="0" max="100" step="0.1" value="${esc(shares.get(x.id) ?? "")}" placeholder="0" data-share="${esc(x.id)}"><span>%</span></label>
          <span class="cx-row__amt" data-share-amt="${esc(x.id)}"></span>
          ${x.me ? `<span class="cx-row__x"></span>` : `<button type="button" class="cx-row__x" data-unpick="${esc(x.id)}" title="Прибрати">×</button>`}</div>`).join("")}
        <div class="cx-row cx-row--sum"><span class="cx-row__name">Разом</span><b data-share-sum></b>
          <button type="button" class="ct-btn ct-btn--ghost cx-even" data-act="even">Порівну</button></div>
      </div>
      ${r.money ? `<p class="cx-poolnote">Учасникам ділиться <b>${payoutPctOf(c)} %</b> прибутку ${money(r.money)} = <b>${money(Math.round(r.money * payoutPctOf(c) / 100))}</b>${c.dept ? ` (відділ «${esc(c.dept)}»)` : ""}. Суми орієнтовні — керівництво може змінити відсотки під час перевірки.</p>` : ""}
      ${people.length ? `<input class="ct-search" type="search" placeholder="🔍  Додати учасника: імʼя чи номер…" value="${esc(mq)}" data-msearch>
      <div class="cx-members">${shown.map((m) => `<label class="cx-member ${picked.has(m.id) ? "is-on" : ""}"><input type="checkbox" data-pick="${esc(m.id)}" ${picked.has(m.id) ? "checked" : ""}><span>${esc(m.name)}</span></label>`).join("") || `<span class="ct-muted">Нікого не знайдено</span>`}</div>`
      : `<p class="ct-muted">Список учасників зараз недоступний (бот не відповідає). Звіт можна подати лише від себе — інших допише керівництво в коментарі.</p>`}
    </div>

    ${step(3, "Скріншоти з гри", "1–3 знімки: наприклад, планшет із виконаним контрактом", `<span class="cx-count ${files.length ? "is-ok" : ""}">${files.length} / 3</span>`)}
    <div class="cx-shots">
      ${files.map((f, i) => `<figure class="cx-shot"><img src="${fileUrl(f)}" alt=""><button type="button" data-unfile="${i}" title="Прибрати">×</button></figure>`).join("")}
      ${files.length < 3 ? `<label class="cx-drop"><input type="file" name="shots" accept="image/*" multiple><b>＋</b><span>${files.length ? "Додати ще" : "Додати скріншоти"}</span><small>JPG, PNG, WEBP</small></label>` : ""}
    </div>

    ${step(4, "Коментар", "Необовʼязково: що зробили, скільки здали")}
    <textarea class="cx-comment" name="comment" rows="2" maxlength="400" placeholder="Наприклад: здали 400 сироїжок, їздили вчотирьох"></textarea>

    <div class="cx-submit">
      <div class="cx-submit__sum"><b>${esc(c.title)}</b><span>${count} ${plural(count)} · ${files.length} ${files.length === 1 ? "скріншот" : files.length >= 2 && files.length <= 4 ? "скріншоти" : "скріншотів"}</span></div>
      <button class="ct-btn cx-submit__btn" ${files.length ? "" : "data-need-shot"}>Надіслати звіт</button>
    </div>
    <p class="cx-note">Керівництво перевірить звіт, і кожен отримає на рахунок свою частку виплати за відсотком. Статус — на вкладці «Мої звіти».</p>
  </form>`;
}

const plural = (n) => (n % 10 === 1 && n % 100 !== 11 ? "учасник" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "учасники" : "учасників");
const nameOf = (id) => (S.members || []).find((m) => m.id === id)?.name || id;

// Відсотки учасників звіту; у старих звітах (до відсотків) — порівну.
const reportShares = (r) => {
  const has = r.participants.every((p) => Number.isFinite(Number(p.pct)) && p.pct !== undefined);
  const even = Math.round((100 / Math.max(1, r.participants.length)) * 10) / 10;
  return r.participants.map((p) => ({ id: p.id, name: p.name, pct: has ? Number(p.pct) : even, amount: p.amount }));
};

function reportList(list, empty, review) {
  if (!list?.length) return `<div class="ct-empty">${esc(empty)}</div>`;
  return `<div class="ct-queue cx-queue">${list.map((r) => {
    const c = S.contracts.find((x) => x.id === r.contractId);
    const st = RSTATUS[r.status] || RSTATUS.pending;
    const mineDel = !review && r.status === "pending" && r.userId === S.me.id;
    const people = reportShares(r);
    const pay = r.payout;
    const myShare = people.find((p) => p.id === S.me.id);
    const art = artOf(c);
    return `<article class="ct-rcard cx-rcard ct-rcard--${r.status}" data-report="${r.id}">
      <header class="cx-rcard__head">
        ${art ? `<img class="cx-rcard__art" src="${artSrc(art, true)}" alt="">` : ""}
        <div class="cx-rcard__title"><b>${esc(c?.title || r.contractId)}</b><small>Подав ${esc(r.userName)} · ${dt(r.ts)}</small></div>
        <span class="ct-badge ct-badge--${st[1]}">${st[0]}</span>
      </header>
      ${r.status === "accepted" && myShare?.amount != null ? `<div class="cx-mine">Твоє виконання <b>${fmt(myShare.pct)} %</b> · на рахунок <b class="ct-plus">+${money(myShare.amount)}</b></div>` : ""}
      ${review ? reviewBox(r, c, people) : `
      <table class="cx-split"><tbody>${people.map((p) => `<tr class="${p.id === S.me.id ? "is-me" : ""}"><td>${esc(p.name)}</td><td>${fmt(p.pct)} %</td><td>${p.amount != null ? `<b>${money(p.amount)}</b>` : `<span class="ct-muted">—</span>`}</td></tr>`).join("")}</tbody></table>
      ${pay ? `<p class="cx-paynote">Прибуток ${money(pay.profit)} · учасникам ${pay.pct} % = ${money(pay.pool)}${pay.dept ? ` (відділ «${esc(pay.dept)}»)` : ""} · сімʼї ${money(pay.family)}</p>` : ""}`}
      ${r.comment ? `<p class="ct-rcomment">«${esc(r.comment)}»</p>` : ""}
      ${(r.shots || []).length ? `<div class="ct-shots">${r.shots.map((id) => `<a href="${esc(shotSrc(id))}" target="_blank" rel="noopener"><img src="${esc(shotSrc(id))}" alt="Скріншот" loading="lazy"></a>`).join("")}</div>` : ""}
      ${r.status === "rejected" && r.reason ? `<p class="ct-reason">Причина: ${esc(r.reason)}</p>` : ""}
      ${r.reviewedBy ? `<small class="ct-muted">Перевірив: ${esc(r.reviewedBy)}${r.reviewedAt ? " · " + dt(r.reviewedAt) : ""}</small>` : ""}
      ${mineDel ? `<div class="ct-actions ct-actions--end"><button class="ct-link" data-del="${r.id}">скасувати звіт</button></div>` : ""}
    </article>`; }).join("")}</div>`;
}

// Перевірка керівництвом: прибуток, відсоток відділу, відсотки учасників → суми (рахуються одразу, без перемальовування).
function reviewBox(r, c, people) {
  const profit = c?.reward?.money || 0;
  return `<div class="cx-review" data-review="${r.id}">
    <div class="cx-review__top">
      <label>Прибуток контракту, $<input type="number" min="0" step="100" value="${profit}" data-rprofit></label>
      <label>Учасникам${c?.dept ? ` (відділ «${esc(c.dept)}»)` : ""}, %<input type="number" min="0" max="100" step="1" value="${payoutPctOf(c)}" data-rpct></label>
      <div class="cx-review__pool"><small>До виплати</small><b data-rpool></b><em data-rfamily></em></div>
    </div>
    <table class="cx-split cx-split--edit"><tbody>${people.map((p) => `<tr><td>${esc(p.name)}</td>
      <td><label class="cx-pct"><input type="number" min="0" max="100" step="0.1" value="${p.pct}" data-rshare="${esc(p.id)}"><span>%</span></label></td>
      <td><b data-ramt="${esc(p.id)}"></b></td></tr>`).join("")}
      <tr class="cx-split__sum"><td>Разом</td><td><b data-rsum></b></td><td><b data-rtotal></b></td></tr></tbody></table>
    <div class="ct-ractions">
      <button class="ct-btn" data-act="accept" data-id="${r.id}">✓ Прийняти й зарахувати</button>
      <button class="ct-btn ct-btn--ghost" data-act="reject" data-id="${r.id}">Відхилити</button>
    </div>
  </div>`;
}

function readReview(box) {
  const profit = Math.max(0, Math.round(+box.querySelector("[data-rprofit]").value || 0));
  const pct = Math.min(100, Math.max(0, +box.querySelector("[data-rpct]").value || 0));
  const people = [...box.querySelectorAll("[data-rshare]")].map((i) => ({ id: i.dataset.rshare, pct: Math.round((+i.value || 0) * 10) / 10 }));
  const pool = Math.round((profit * pct) / 100);
  return { profit, pct, pool, people, sum: Math.round(people.reduce((a, x) => a + x.pct, 0) * 10) / 10 };
}

function updateReview(box) {
  const v = readReview(box);
  const ok = Math.abs(v.sum - 100) < 0.05;
  const split = splitPayout(v.pool, v.people);
  box.querySelector("[data-rpool]").textContent = money(v.pool);
  box.querySelector("[data-rfamily]").textContent = `сімʼї лишається ${money(v.profit - v.pool)}`;
  for (const x of split) { const el = box.querySelector(`[data-ramt="${CSS.escape(x.id)}"]`); if (el) el.textContent = ok ? money(x.amount) : "—"; }
  const sum = box.querySelector("[data-rsum]");
  sum.textContent = ok ? "100 % ✓" : `${fmt(v.sum)} % · ${v.sum < 100 ? "бракує " + fmt(100 - v.sum) : "зайві " + fmt(v.sum - 100)} %`;
  sum.classList.toggle("is-bad", !ok);
  box.querySelector("[data-rtotal]").textContent = ok ? money(v.pool) : "";
  box.querySelector('[data-act="accept"]').disabled = !ok;
}

// Відсотки у формі звіту: сума й орієнтовні суми — одразу при введенні.
function updateShares() {
  const form = root.querySelector("[data-report-form]"); if (!form) return;
  const c = S.contracts.find((x) => x.id === sel);
  const pool = Math.round(((c?.reward?.money || 0) * payoutPctOf(c)) / 100);
  const people = [...form.querySelectorAll("[data-share]")].map((i) => ({ id: i.dataset.share, pct: Math.round((+i.value || 0) * 10) / 10 }));
  const sum = Math.round(people.reduce((a, x) => a + x.pct, 0) * 10) / 10;
  const ok = Math.abs(sum - 100) < 0.05;
  const el = form.querySelector("[data-share-sum]");
  el.textContent = ok ? "100 % ✓" : `${fmt(sum)} % · ${sum < 100 ? "бракує " + fmt(100 - sum) : "зайві " + fmt(sum - 100)} %`;
  el.classList.toggle("is-bad", !ok);
  for (const x of splitPayout(pool, people)) {
    const a = form.querySelector(`[data-share-amt="${CSS.escape(x.id)}"]`);
    if (a) a.textContent = pool && x.pct ? "≈ " + money(x.amount) : "";
  }
  return ok;
}

// ---------- редактор контракту (керівництво) ----------
function editor(c) {
  const g = c?.goals || [], r = c?.reward || {};
  const m = document.createElement("div");
  m.className = "ct-modal";
  m.innerHTML = `<form class="ct-modal__box">
    <h3>${c ? "Редагування контракту" : "Новий контракт"}</h3>
    <div class="ct-grid2">
      <label>Назва<input name="title" required value="${esc(c?.title || "")}"></label>
      <label>Замовник<input name="issuer" value="${esc(c?.issuer || "")}" placeholder="Мерія, Порт…"></label>
    </div>
    <label>Діалог / опис<textarea name="dialog" rows="2">${esc(c?.dialog || "")}</textarea></label>
    <h4>Що треба здати (довідка)</h4>
    <div class="ct-goals-ed">${[0, 1, 2].map((i) => `<div class="ct-grid3">
      <input name="g${i}name" placeholder="Ціль ${i + 1}" value="${esc(g[i]?.name || "")}">
      <input name="g${i}target" type="number" min="1" placeholder="Кількість" value="${g[i]?.target || ""}">
      <input name="g${i}price" type="number" min="0" placeholder="$ за шт. (необов.)" value="${g[i]?.unitPrice || ""}"></div>`).join("")}</div>
    <h4>Нагорода</h4>
    <div class="ct-grid3">
      <label>Гроші, $<input name="money" type="number" value="${r.money ?? ""}"></label>
      <label>Репутація сімʼї<input name="rep" type="number" value="${r.rep ?? ""}"></label>
      <label>Досвід сімʼї<input name="xp" type="number" value="${r.xp ?? ""}"></label>
      <label>Мін. учасників<input name="minMembers" type="number" value="${r.minMembers ?? ""}"></label>
      <label>Внесок, $<input name="fee" type="number" value="${r.fee ?? ""}"></label>
      <label>Порядок у списку<input name="sort" type="number" value="${c?.sort ?? 100}"></label>
    </div>
    <label>Матеріали<input name="materials" value="${esc(r.materials || "")}"></label>
    <h4>Виплата учасникам</h4>
    <div class="ct-grid2">
      <label>Відділ (необовʼязково)<input name="dept" value="${esc(c?.dept || "")}" placeholder="Фарм, Логістика…"></label>
      <label>Частка прибутку учасникам, %<input name="payoutPct" type="number" min="0" max="100" value="${payoutPctOf(c)}"></label>
    </div>
    <div class="ct-actions ct-actions--end"><button type="button" class="ct-btn ct-btn--ghost" data-close>Скасувати</button><button class="ct-btn">Зберегти</button></div>
  </form>`;
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) m.remove(); });
  m.querySelector("form").onsubmit = (e) => {
    e.preventDefault(); const f = e.target;
    const goals = [0, 1, 2].map((i) => ({ name: f[`g${i}name`].value.trim(), target: +f[`g${i}target`].value, unitPrice: +f[`g${i}price`].value || undefined })).filter((x) => x.name && x.target > 0);
    const contract = { id: c?.id, title: f.title.value, issuer: f.issuer.value, dialog: f.dialog.value, sort: +f.sort.value, job: c?.job || "", goals,
      dept: f.dept.value, payoutPct: +f.payoutPct.value,
      reward: { money: +f.money.value || 0, rep: +f.rep.value || 0, xp: +f.xp.value || 0, minMembers: +f.minMembers.value || 0, fee: +f.fee.value || 0, materials: f.materials.value } };
    act(async () => { const d = await call("POST", "/contracts/upsert", { contract }); sel = d.contract.id; m.remove(); }, "Контракт збережено");
  };
  document.body.appendChild(m);
  m.querySelector("input").focus();
}

// ---------- події ----------
const keepComment = () => root.querySelector('[data-report-form] textarea[name="comment"]')?.value || "";
const redraw = () => { const cm = keepComment(); draw(); const t = root.querySelector('[data-report-form] textarea[name="comment"]'); if (t) t.value = cm; };

root.addEventListener("click", (e) => {
  const t = e.target.closest("[data-sel],[data-view],[data-act],[data-del],[data-unpick],[data-unfile]");
  if (!t) return;
  const c = S?.contracts.find((x) => x.id === sel);
  if (t.dataset.view) { view = t.dataset.view; draw(); return; }
  if (t.dataset.sel) { sel = t.dataset.sel; redraw(); return; }
  if (t.dataset.unpick) { picked.delete(t.dataset.unpick); shares.delete(t.dataset.unpick); redraw(); return; }
  if (t.dataset.unfile) { const f = files[+t.dataset.unfile]; if (f && fileUrls.has(f)) { URL.revokeObjectURL(fileUrls.get(f)); fileUrls.delete(f); } files.splice(+t.dataset.unfile, 1); redraw(); return; }
  if (t.dataset.del) { if (confirm("Скасувати цей звіт?")) act(() => call("POST", "/contracts/report/delete", { id: t.dataset.del }), "Звіт скасовано"); return; }
  switch (t.dataset.act) {
    case "reload": load(); break;
    case "even": {
      const ids = [S.me.id, ...picked]; const each = Math.floor((1000 / ids.length)) / 10;
      ids.forEach((id, i) => shares.set(id, String(i === 0 ? Math.round((100 - each * (ids.length - 1)) * 10) / 10 : each)));
      root.querySelectorAll("[data-share]").forEach((i) => { i.value = shares.get(i.dataset.share) ?? ""; });
      updateShares(); break;
    }
    case "new": editor(null); break;
    case "edit": editor(c); break;
    case "delete": if (confirm(`Видалити контракт «${c.title}» з каталогу?`)) act(() => call("POST", "/contracts/delete", { id: c.id }), "Контракт видалено"); break;
    case "accept": {
      const box = t.closest("[data-review]"); const v = readReview(box);
      const split = splitPayout(v.pool, v.people);
      const r = S.queue.find((x) => x.id === t.dataset.id);
      const names = new Map((r?.participants || []).map((p) => [p.id, p.name]));
      if (!confirm(`Прийняти звіт і зарахувати ${money(v.pool)} (${v.pct} % від ${money(v.profit)}):\n\n` +
        split.map((x) => `${names.get(x.id) || x.id} — ${fmt(x.pct)} % → ${money(x.amount)}`).join("\n"))) return;
      act(() => call("POST", "/contracts/review", { id: t.dataset.id, accept: true, profit: v.profit, payoutPct: v.pct,
        shares: Object.fromEntries(v.people.map((x) => [x.id, x.pct])) }), `Звіт прийнято, учасникам зараховано ${money(v.pool)}`)
        .then((ok) => ok && window.dispatchEvent(new Event("castro:wallet")));
      break;
    }
    case "reject": {
      const reason = prompt("Причина відхилення (учасники побачать її в ЛС):", "");
      if (reason === null) return;
      act(() => call("POST", "/contracts/review", { id: t.dataset.id, accept: false, reason }), "Звіт відхилено");
      break;
    }
  }
});

root.addEventListener("change", (e) => {
  if (e.target.dataset.pick) {
    const id = e.target.dataset.pick;
    if (e.target.checked) picked.add(id); else picked.delete(id);
    redraw();
    const s = root.querySelector("[data-msearch]"); if (s && mq) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
    return;
  }
  if (e.target.name === "shots") {
    const added = [...e.target.files].filter((f) => /^image\//.test(f.type));
    if (files.length + added.length > 3) toast("Можна до 3 скріншотів — взято перші");
    files = [...files, ...added].slice(0, 3);
    redraw();
  }
});

root.addEventListener("submit", async (e) => {
  const f = e.target.closest("[data-report-form]"); if (!f) return;
  e.preventDefault();
  const c = S.contracts.find((x) => x.id === sel);
  if (!updateShares()) { toast(errText("bad_shares"), false); return; }
  if (!files.length) { toast(errText("shot_required"), false); return; }
  const btn = f.querySelector(".cx-submit__btn"); btn.disabled = true; btn.textContent = "Завантажую скріншоти…";
  const ok = await act(async () => {
    const shots = [];
    for (const file of files) shots.push(await uploadShot(await shrink(file)));
    const sh = Object.fromEntries([S.me.id, ...picked].map((id) => [id, Math.round((+shares.get(id) || 0) * 10) / 10]));
    await call("POST", "/contracts/report", { contractId: c.id, participants: [...picked], shares: sh, shots, comment: f.comment.value });
    picked = new Set(); shares.clear(); files = []; mq = ""; view = "mine";
  }, "Звіт надіслано на перевірку");
  if (!ok) { btn.disabled = false; btn.textContent = "Надіслати звіт"; }
});

root.addEventListener("input", (e) => {
  if (e.target.matches("[data-share]")) { shares.set(e.target.dataset.share, e.target.value); updateShares(); return; }
  if (e.target.closest("[data-review]")) { updateReview(e.target.closest("[data-review]")); return; }
  if (e.target.matches("[data-search]")) {
    q = e.target.value.trim().toLowerCase();
    const pos = e.target.selectionStart; redraw();
    const s = root.querySelector("[data-search]"); s.focus(); s.setSelectionRange(pos, pos);
  } else if (e.target.matches("[data-msearch]")) {
    mq = e.target.value.trim().toLowerCase();
    const pos = e.target.selectionStart; redraw();
    const s = root.querySelector("[data-msearch]"); s.focus(); s.setSelectionRange(pos, pos);
  }
});

// Розділи «Звітів»: «Контракти» і «Війна сімей».
document.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll("[data-kind]").forEach((x) => { const on = x === b; x.classList.toggle("is-on", on); x.setAttribute("aria-selected", String(on)); });
  document.querySelectorAll("[data-kind-panel]").forEach((p) => { p.hidden = p.dataset.kindPanel !== b.dataset.kind; });
}));

// Стан тягнемо, щойно кабінет відкрив доступ (бот перевірив роль): керівництво бачить число звітів на перевірку
// на будь-якій вкладці. Сторінку звітів малюємо щоразу; поки людина заповнює звіт чи працює у вікні — не чіпаємо.
let started = false;
const panel = () => document.querySelector('[data-panel="reports"]');
const tryStart = () => {
  if (started || document.getElementById("cbApp")?.hidden) return;
  started = true; load();
  setInterval(() => {
    const visible = !panel()?.hidden;
    if (busy || document.hidden || document.querySelector(".ct-modal")) return;
    if (visible && view !== "new") load();
    else if (S?.me?.lead) call("GET", "/contracts/state").then(notify).catch(() => {});   // форму звіту не чіпаємо
  }, 60000);
};
new MutationObserver(tryStart).observe(document.getElementById("cabinet"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
tryStart();
