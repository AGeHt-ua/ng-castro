// Звітність по контрактах сімʼї (кабінет → вкладка «Контракти»).
// Контракти запускають у грі; тут учасник звітує, що здав (кількість + скріншот), керівництво перевіряє:
// прийнято → рахується у внесок і дає Е-бали (через бота), бот пише в Discord.
// На сайті — API auth.family-castro.com/contracts/*, у демо на localhost (?demo=1) — те саме ядро з localStorage.
import { createContractsApi, shares, reportItems } from "./contracts-core.js";

const API = "https://auth.family-castro.com";
const root = document.getElementById("cbContracts");
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
const fmt = (n) => (Number(n) || 0).toLocaleString("uk-UA", { maximumFractionDigits: 1 });
const dt = (ms) => new Date(ms).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const left = (ms) => { if (ms <= 0) return "зараз"; const m = Math.round(ms / 6e4), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60); return d ? `${d} д ${h} год` : h ? `${h} год ${m % 60} хв` : `${m % 60} хв`; };
const toInput = (ms) => { const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromInput = (v) => (v ? new Date(v).getTime() : null);
const ERR = {
  forbidden: "Це може тільки керівництво", run_not_active: "Раунд контракту вже закрито", already_active: "Контракт уже йде",
  bad_amount: "Вкажіть, скільки здали", shot_required: "Додайте хоча б один скріншот з гри", already_reviewed: "Звіт уже перевірили",
  no_access: "Доступ лише для членів сімʼї", unauthorized: "Сесія закінчилась — увійдіть знову", too_big: "Скріншот завеликий",
  bad_type: "Підтримуються лише JPG, PNG, WEBP", bot_unreachable: "Бот сімʼї не відповідає — Е-бали не нараховано, спробуйте ще раз",
  title_required: "Вкажіть назву", goals_required: "Додайте хоча б одну ціль", network: "Немає звʼязку з сервером",
};
const errText = (c) => ERR[c] || "Помилка: " + c;
const RSTATUS = { pending: ["На перевірці", "cd"], accepted: ["Прийнято", "free"], rejected: ["Відхилено", "rej"] };
// Е-бали за прийнятий звіт за замовчуванням — як репутація за контракт (5 / 10 / 20)
const defaultPoints = (c) => Math.max(1, Math.round(c?.reward?.rep || 5));

// ---------- транспорт ----------
let call, uploadShot, shotSrc;
if (isDemo) {
  const KEY = "castro.contracts.demo.v2";
  let s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
  s ||= { contracts: {}, states: {}, runs: {}, contribs: {}, meta: {}, shots: {}, seeded: false };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  const cl = (v) => JSON.parse(JSON.stringify(v));
  const list = (f) => cl(Object.values(s.contribs).filter(f).sort((a, b) => b.ts - a.ts));
  const store = {
    async listContracts() { return cl(Object.values(s.contracts)); }, async putContract(c) { s.contracts[c.id] = cl(c); save(); },
    async delContract(id) { delete s.contracts[id]; delete s.states[id]; save(); },
    async seeded() { return s.seeded; }, async markSeeded() { s.seeded = true; save(); },
    async getStates() { return cl(s.states); }, async putState(id, st) { s.states[id] = cl(st); save(); },
    async getRun(id) { return s.runs[id] ? cl(s.runs[id]) : null; }, async putRun(r) { s.runs[r.id] = cl(r); save(); },
    async listRuns(st, n) { return cl(Object.values(s.runs).filter((r) => r.status === st).sort((a, b) => b.startedAt - a.startedAt).slice(0, n)); },
    async listContribs(ids) { return list((c) => ids.includes(c.runId)).reverse(); },
    async listContribsByStatus(st, n) { return list((c) => c.status === st).slice(0, n); },
    async listContribsByUser(u, n) { return list((c) => c.userId === u).slice(0, n); },
    async getContrib(id) { return s.contribs[id] ? cl(s.contribs[id]) : null; }, async putContrib(c) { s.contribs[c.id] = cl(c); save(); },
    async delContrib(id) { delete s.contribs[id]; save(); },
    async getMeta() { return cl(s.meta); }, async putMeta(m) { s.meta = cl(m); save(); },
  };
  const handle = createContractsApi(store, { onReport: async () => {}, onReview: async () => {} });
  const user = { id: "916397417421738034", name: "Dominic Castro", lead: true };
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
let S = null, sel = null, filter = "all", q = "", busy = false, skew = 0;
const now = () => Date.now() + skew;
const statusOf = (c) => c.run ? "active" : c.availableAt && c.availableAt > now() ? "cd" : "free";
const STATUS = { active: ["Іде", "act"], cd: ["КД", "cd"], free: ["Доступно", "free"] };
const pendingOf = (cid) => (S?.queue || []).filter((r) => r.contractId === cid);

function toast(text, ok = true) {
  const t = document.createElement("div");
  t.className = "ct-toast" + (ok ? "" : " is-err"); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3600);
}

async function load(keepSel = true) {
  try {
    S = await call("GET", "/contracts/state");
    skew = (S.serverTime || Date.now()) - Date.now();
    if (!keepSel || !S.contracts.some((c) => c.id === sel)) sel = (S.contracts.find((c) => c.run) || S.contracts[0])?.id || null;
    if (filter === "review" && !S.me?.lead) filter = "all";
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
  const qn = (S.queue || []).length;
  const list = S.contracts.filter((c) => (filter === "all" || filter === "review" || statusOf(c) === filter) && (!q || (c.title + " " + c.issuer).toLowerCase().includes(q)));
  const counts = { all: S.contracts.length, free: 0, active: 0, cd: 0 };
  S.contracts.forEach((c) => counts[statusOf(c)]++);
  const c = S.contracts.find((x) => x.id === sel);
  const filters = [["all", "Усі"], ["active", "Ідуть"], ["free", "Доступні"], ["cd", "На КД"]];
  if (lead) filters.push(["review", "На перевірці"]);

  root.innerHTML = `
    <div class="ct-head">
      <div class="ct-meta">
        <span class="ct-meta__item"><i>💵</i><b>${money(S.meta.money)}</b><small>рахунок сімʼї</small></span>
        <span class="ct-meta__item"><i>✚</i><b>${fmt(S.meta.rep)}</b><small>репутація${S.meta.repLabel ? " · " + esc(S.meta.repLabel) : ""}</small></span>
        ${lead ? `<button class="ct-link" data-act="meta">змінити</button>` : ""}
      </div>
      <div class="ct-filters">
        ${filters.map(([k, n]) => `<button class="${filter === k ? "is-on" : ""} ${k === "review" && qn ? "has-badge" : ""}" data-filter="${k}">${n} <span>${k === "review" ? qn : counts[k]}</span></button>`).join("")}
      </div>
    </div>
    ${filter === "review" ? reviewQueue() : `
    <div class="ct-body">
      <aside class="ct-list">
        <input class="ct-search" type="search" placeholder="Пошук контракту…" value="${esc(q)}" data-search>
        ${list.map((x) => { const st = statusOf(x), pn = pendingOf(x.id).length; return `<button class="ct-item ${x.id === sel ? "is-sel" : ""}" data-sel="${x.id}">
          <span class="ct-item__ico">${x.job === "fish" ? "🎣" : "📄"}</span>
          <span class="ct-item__txt"><b>${esc(x.title)}</b><small>${esc(x.issuer)}${lead && pn ? ` · <em>${pn} на перевірці</em>` : ""}</small></span>
          <span class="ct-badge ct-badge--${STATUS[st][1]}">${st === "cd" ? left(x.availableAt - now()) : STATUS[st][0]}</span></button>`; }).join("") || `<div class="ct-empty">Нічого не знайдено</div>`}
        ${lead ? `<button class="ct-btn ct-btn--ghost ct-add" data-act="new">+ Новий контракт</button>` : ""}
      </aside>
      <section class="ct-detail">${c ? detail(c, lead) : `<div class="ct-empty">Оберіть контракт зліва</div>`}</section>
    </div>`}
    ${myReports()}
    ${S.history?.length ? `<details class="ct-history"><summary>Закриті раунди (${S.history.length})</summary>
      ${S.history.map((r) => { const x = S.contracts.find((k) => k.id === r.contractId); return `<div class="ct-hrow"><span class="ct-badge ct-badge--${r.result === "done" ? "free" : "rej"}">${r.result === "done" ? "Виконано" : "Провалено"}</span><b>${esc(x?.title || r.contractId)}</b><span>${dt(r.finishedAt || r.startedAt)}</span><small>${esc(r.finishedBy || "")}</small></div>`; }).join("")}</details>` : ""}`;
}

function shotsHtml(r) {
  return (r.shots || []).length ? `<div class="ct-shots">${r.shots.map((id) => `<a href="${esc(shotSrc(id))}" target="_blank" rel="noopener"><img src="${esc(shotSrc(id))}" alt="Скріншот" loading="lazy"></a>`).join("")}</div>` : "";
}
function itemsText(r, c) {
  return reportItems(r).map((it) => `<b>${fmt(it.amount)}</b> ${esc(c?.goals?.[it.goal]?.name || "")}`).join(" · ");
}

function reviewQueue() {
  const qList = S.queue || [];
  if (!qList.length) return `<div class="ct-empty">Звітів на перевірці немає 👌</div>`;
  return `<div class="ct-queue">${qList.map((r) => { const c = S.contracts.find((x) => x.id === r.contractId); return `
    <article class="ct-rcard" data-report="${r.id}">
      <header><b>${esc(r.userName)}</b><span>${esc(c?.title || r.contractId)}</span><small>${dt(r.ts)}</small></header>
      <div class="ct-ritems">${itemsText(r, c)}</div>
      ${r.comment ? `<p class="ct-rcomment">«${esc(r.comment)}»</p>` : ""}
      ${shotsHtml(r)}
      <div class="ct-ractions">
        <label>Е-бали <input type="number" min="0" max="10000" value="${defaultPoints(c)}" data-points></label>
        <button class="ct-btn" data-act="accept" data-id="${r.id}">✓ Прийняти</button>
        <button class="ct-btn ct-btn--ghost" data-act="reject" data-id="${r.id}">Відхилити</button>
      </div>
    </article>`; }).join("")}</div>`;
}

function myReports() {
  const mine = S.mine || [];
  if (!mine.length) return "";
  return `<details class="ct-history ct-myreports" ${mine.some((r) => r.status === "pending") ? "open" : ""}><summary>Мої звіти (${mine.length})</summary>
    ${mine.map((r) => { const c = S.contracts.find((x) => x.id === r.contractId); const st = RSTATUS[r.status] || RSTATUS.pending; return `
      <div class="ct-hrow"><span class="ct-badge ct-badge--${st[1]}">${st[0]}${r.status === "accepted" && r.points ? ` · +${r.points} Е-б.` : ""}</span>
      <b>${esc(c?.title || r.contractId)}</b><span>${itemsText(r, c)}</span><small>${dt(r.ts)}${r.reason ? " · " + esc(r.reason) : ""}</small>
      ${r.status === "pending" ? `<button class="ct-link" data-del="${r.id}">скасувати</button>` : ""}</div>`; }).join("")}</details>`;
}

function detail(c, lead) {
  const st = statusOf(c), run = c.run, r = c.reward || {};
  const sh = run ? shares(c, run) : [];
  const pend = run ? run.contribs.filter((k) => k.status === "pending") : [];
  const pendBy = c.goals.map((_, i) => pend.reduce((s, k) => s + reportItems(k).filter((it) => it.goal === i).reduce((a, it) => a + it.amount, 0), 0));
  const total = run ? run.progress.reduce((s, v, i) => s + Math.min(1, v / c.goals[i].target), 0) / c.goals.length * 100 : 0;
  return `
    <header class="ct-dhead">
      <div><span class="ct-issuer">${esc(c.issuer)}</span><h3>${esc(c.title)}</h3></div>
      <span class="ct-badge ct-badge--${STATUS[st][1]} ct-badge--lg">${st === "active" ? (run.deadline ? `Іде · до ${dt(run.deadline)}` : `Іде · з ${dt(run.startedAt)}`) : st === "cd" ? `КД до ${dt(c.availableAt)}` : "Доступно в грі"}</span>
    </header>
    <blockquote class="ct-dialog">${esc(c.dialog)}</blockquote>

    <div class="ct-block"><h4>Цілі ${run ? `<span class="ct-total">${Math.round(total)}%</span>` : ""}</h4>
      ${c.goals.map((g, i) => { const v = run ? run.progress[i] || 0 : 0, p = Math.min(100, v / g.target * 100), pp = Math.min(100 - p, pendBy[i] / g.target * 100); return `
        <div class="ct-goal ${run && v >= g.target ? "is-done" : ""}">
          <div class="ct-goal__row"><b>${esc(g.name)}</b><span>${run ? `<b>${fmt(v)}</b> / ` : ""}${fmt(g.target)}${g.unitPrice ? ` · ${money(g.unitPrice)} за шт. одразу при здачі` : ""}</span></div>
          ${run ? `<div class="ct-bar"><i style="width:${p}%"></i><i class="is-pending" style="width:${pp}%"></i></div>${pendBy[i] ? `<small class="ct-pend">+${fmt(pendBy[i])} у звітах на перевірці</small>` : ""}` : ""}
        </div>`; }).join("")}
      ${c.job === "fish" ? `<a class="ct-job" href="/fish/">🎣 Відкрити помічник «Рибалка» — де зараз клює</a>` : ""}
    </div>

    <form class="ct-block ct-report" data-report-form>
      <h4>Звітувати</h4>
      <p class="ct-muted">Здав щось по цьому контракту в грі — вкажи скільки й додай скріншот. Після перевірки керівництвом зарахується у внесок і дасть Е-бали.</p>
      <div class="ct-report__goals">${c.goals.map((g, i) => `<label>${esc(g.name)}<input type="number" step="any" min="0" name="g${i}" placeholder="0"></label>`).join("")}</div>
      <label class="ct-file">📎 Скріншоти з гри (1–3)<input type="file" name="shots" accept="image/*" multiple></label>
      <div class="ct-file__list" data-files></div>
      <textarea name="comment" rows="2" maxlength="300" placeholder="Коментар (необовʼязково)"></textarea>
      ${lead ? `<input type="text" name="forName" maxlength="60" placeholder="Керівництво: внести за когось із гри (тоді без скріншота і одразу прийнято)">` : ""}
      <div class="ct-actions"><button class="ct-btn">Надіслати звіт</button></div>
    </form>

    <div class="ct-block"><h4>Нагорода сімʼї</h4>
      <ul class="ct-reward">
        <li>Гроші: <b class="ct-plus">+${money(r.money)}</b></li>
        <li>Репутація: <b class="ct-plus">+${fmt(r.rep)}</b></li>
        ${r.minMembers ? `<li>Від ${r.minMembers} учасників · внесок ${money(r.fee)}</li>` : ""}
        ${r.xp ? `<li>Досвід сімʼї: <b>+${fmt(r.xp)}</b></li>` : ""}
        ${r.materials ? `<li>Матеріали: <b>${esc(r.materials)}</b></li>` : ""}
      </ul>
    </div>

    ${run ? `<div class="ct-block"><h4>Внесок учасників</h4>
      ${sh.length ? sh.map((x) => `<div class="ct-share ${x.id === S.me.id ? "is-me" : ""}"><span>${esc(x.name)}</span><div class="ct-bar ct-bar--thin"><i style="width:${x.pct}%"></i></div><b>${Math.round(x.pct)}%</b><small>${Object.entries(x.units).map(([g, u]) => `${fmt(u)} ${esc(c.goals[g]?.name.split(",")[0].toLowerCase() || "")}`).join(", ")}</small></div>`).join("") : `<p class="ct-muted">Ще немає прийнятих звітів у цьому раунді.</p>`}
    </div>` : ""}

    ${lead ? `<div class="ct-block ct-lead"><h4>Керівництво</h4>
      ${pendingOf(c.id).length ? `<button class="ct-btn" data-filter="review">Перевірити звіти (${pendingOf(c.id).length})</button>` : ""}
      ${run ? `
        <p class="ct-muted">Раунд відкрився з першим звітом. Коли контракт у грі виконано чи провалено — закрийте раунд і вкажіть КД.</p>
        <label>Знову доступний <input type="datetime-local" data-field="nextAt" value="${toInput(now() + 24 * 36e5)}"></label>
        <label class="ct-check"><input type="checkbox" data-field="addReward" checked> Додати нагороду до рахунку й репутації сімʼї</label>
        <div class="ct-actions">
          <button class="ct-btn" data-act="finish">✓ Виконано в грі</button>
          <button class="ct-btn ct-btn--ghost" data-act="fail">Провалено</button>
          ${c.goals.map((g, i) => `<button class="ct-btn ct-btn--ghost" data-act="sync" data-goal="${i}">Синхр. «${esc(g.name)}»</button>`).join("")}
        </div>` : `
        <label>КД у грі: знову доступний <input type="datetime-local" data-field="cd" value="${c.availableAt ? toInput(c.availableAt) : ""}"></label>
        <div class="ct-actions"><button class="ct-btn ct-btn--ghost" data-act="cd">Зберегти КД</button><button class="ct-btn ct-btn--ghost" data-act="cdclear">Зняти КД</button></div>`}
      <div class="ct-actions ct-actions--end"><button class="ct-link" data-act="edit">редагувати контракт</button>${run ? "" : `<button class="ct-link ct-danger" data-act="delete">видалити</button>`}</div>
    </div>` : ""}`;
}

// ---------- редактор контракту (керівництво) ----------
function editor(c) {
  const g = c?.goals || [{ name: "", target: 1 }], r = c?.reward || {};
  const m = document.createElement("div");
  m.className = "ct-modal";
  m.innerHTML = `<form class="ct-modal__box">
    <h3>${c ? "Редагування контракту" : "Новий контракт"}</h3>
    <div class="ct-grid2">
      <label>Назва<input name="title" required value="${esc(c?.title || "")}"></label>
      <label>Замовник<input name="issuer" value="${esc(c?.issuer || "")}" placeholder="Мерія, Порт…"></label>
    </div>
    <label>Діалог<textarea name="dialog" rows="2">${esc(c?.dialog || "")}</textarea></label>
    <h4>Цілі</h4>
    <div class="ct-goals-ed">${[0, 1, 2].map((i) => `<div class="ct-grid3">
      <input name="g${i}name" placeholder="Ціль ${i + 1}" value="${esc(g[i]?.name || "")}">
      <input name="g${i}target" type="number" min="1" placeholder="Кількість" value="${g[i]?.target || ""}">
      <input name="g${i}price" type="number" min="0" placeholder="$ за шт. (необов.)" value="${g[i]?.unitPrice || ""}"></div>`).join("")}</div>
    <h4>Нагорода</h4>
    <div class="ct-grid3">
      <label>Гроші, $<input name="money" type="number" value="${r.money ?? ""}"></label>
      <label>Репутація<input name="rep" type="number" value="${r.rep ?? ""}"></label>
      <label>Досвід сімʼї<input name="xp" type="number" value="${r.xp ?? ""}"></label>
      <label>Мін. учасників<input name="minMembers" type="number" value="${r.minMembers ?? ""}"></label>
      <label>Внесок, $<input name="fee" type="number" value="${r.fee ?? ""}"></label>
      <label>Порядок у списку<input name="sort" type="number" value="${c?.sort ?? 100}"></label>
    </div>
    <label>Матеріали<input name="materials" value="${esc(r.materials || "")}"></label>
    <label class="ct-check"><input type="checkbox" name="fish" ${c?.job === "fish" ? "checked" : ""}> Повʼязаний з рибалкою (показати посилання на помічник)</label>
    <div class="ct-actions ct-actions--end"><button type="button" class="ct-btn ct-btn--ghost" data-close>Скасувати</button><button class="ct-btn">Зберегти</button></div>
  </form>`;
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) m.remove(); });
  m.querySelector("form").onsubmit = (e) => {
    e.preventDefault(); const f = e.target;
    const goals = [0, 1, 2].map((i) => ({ name: f[`g${i}name`].value.trim(), target: +f[`g${i}target`].value, unitPrice: +f[`g${i}price`].value || undefined })).filter((x) => x.name && x.target > 0);
    const contract = { id: c?.id, title: f.title.value, issuer: f.issuer.value, dialog: f.dialog.value, sort: +f.sort.value, job: f.fish.checked ? "fish" : "", goals,
      reward: { money: +f.money.value || 0, rep: +f.rep.value || 0, xp: +f.xp.value || 0, minMembers: +f.minMembers.value || 0, fee: +f.fee.value || 0, materials: f.materials.value } };
    act(async () => { const d = await call("POST", "/contracts/upsert", { contract }); sel = d.contract.id; m.remove(); }, "Контракт збережено");
  };
  document.body.appendChild(m);
  m.querySelector("input").focus();
}

// ---------- події ----------
const field = (name) => root.querySelector(`[data-field="${name}"]`);
root.addEventListener("click", (e) => {
  const t = e.target.closest("[data-sel],[data-filter],[data-act],[data-del]");
  if (!t) return;
  const c = S?.contracts.find((x) => x.id === sel);
  if (t.dataset.sel) { sel = t.dataset.sel; draw(); return; }
  if (t.dataset.filter) { filter = t.dataset.filter; draw(); return; }
  if (t.dataset.del) { if (confirm("Скасувати / видалити цей звіт?")) act(() => call("POST", "/contracts/report/delete", { id: t.dataset.del }), "Звіт видалено"); return; }
  switch (t.dataset.act) {
    case "reload": load(); break;
    case "new": editor(null); break;
    case "edit": editor(c); break;
    case "delete": if (confirm(`Видалити контракт «${c.title}»?`)) act(() => call("POST", "/contracts/delete", { id: c.id }), "Контракт видалено"); break;
    case "accept": {
      const card = t.closest("[data-report]"); const pts = +card.querySelector("[data-points]").value || 0;
      t.disabled = true;
      act(() => call("POST", "/contracts/review", { id: t.dataset.id, accept: true, points: pts }), `Звіт прийнято${pts ? `, +${pts} Е-балів` : ""}`).then(() => { t.disabled = false; });
      break;
    }
    case "reject": {
      const reason = prompt("Причина відхилення (учасник побачить її в ЛС):", "");
      if (reason === null) return;
      act(() => call("POST", "/contracts/review", { id: t.dataset.id, accept: false, reason }), "Звіт відхилено");
      break;
    }
    case "finish": case "fail":
      if (confirm(t.dataset.act === "finish" ? `Закрити раунд «${c.title}» як виконаний?` : `Закрити раунд «${c.title}» як провалений?`))
        act(() => call("POST", "/contracts/finish", { runId: c.run.id, result: t.dataset.act === "finish" ? "done" : "failed", availableAt: fromInput(field("nextAt").value), addReward: t.dataset.act === "finish" && field("addReward").checked }), "Раунд закрито");
      break;
    case "cd": act(() => call("POST", "/contracts/cooldown", { contractId: c.id, availableAt: fromInput(field("cd").value) }), "КД збережено"); break;
    case "cdclear": act(() => call("POST", "/contracts/cooldown", { contractId: c.id, availableAt: null }), "КД знято"); break;
    case "sync": {
      const g = +t.dataset.goal, v = prompt(`Точне значення «${c.goals[g].name}» з планшета в грі:`, c.run.progress[g]);
      if (v != null && v.trim() !== "") act(() => call("POST", "/contracts/progress", { runId: c.run.id, goal: g, value: +v }), "Прогрес оновлено");
      break;
    }
    case "meta": {
      const m = prompt("Рахунок сімʼї, $:", S.meta.money); if (m == null) return;
      const r = prompt("Репутація:", S.meta.rep); if (r == null) return;
      act(() => call("POST", "/contracts/meta", { money: +m, rep: +r }), "Збережено");
      break;
    }
  }
});

root.addEventListener("change", (e) => {
  if (e.target.name !== "shots") return;
  const files = [...e.target.files].slice(0, 3);
  const box = root.querySelector("[data-files]");
  box.innerHTML = files.map((f) => `<span class="ct-chip">🖼 ${esc(f.name.slice(0, 28))}</span>`).join("") + (e.target.files.length > 3 ? `<small class="ct-muted">Взято перші 3</small>` : "");
});

root.addEventListener("submit", async (e) => {
  const f = e.target.closest("[data-report-form]"); if (!f) return;
  e.preventDefault();
  const c = S.contracts.find((x) => x.id === sel);
  const items = c.goals.map((_, i) => ({ goal: i, amount: +f[`g${i}`].value || 0 })).filter((it) => it.amount > 0);
  if (!items.length) { toast(errText("bad_amount"), false); return; }
  const forName = f.forName?.value.trim() || "";
  const files = [...(f.shots.files || [])].slice(0, 3);
  if (!files.length && !forName) { toast(errText("shot_required"), false); return; }
  const btn = f.querySelector("button"); btn.disabled = true; btn.textContent = files.length ? "Завантажую скріншоти…" : "Надсилаю…";
  const ok = await act(async () => {
    const shots = [];
    for (const file of files) shots.push(await uploadShot(await shrink(file)));
    await call("POST", "/contracts/report", { contractId: c.id, items, shots, comment: f.comment.value, forName });
  }, forName ? "Внесок записано" : "Звіт надіслано на перевірку");
  if (!ok) { btn.disabled = false; btn.textContent = "Надіслати звіт"; }
});

root.addEventListener("input", (e) => {
  if (!e.target.matches("[data-search]")) return;
  q = e.target.value.trim().toLowerCase();
  const pos = e.target.selectionStart; draw();
  const s = root.querySelector("[data-search]"); s.focus(); s.setSelectionRange(pos, pos);
});

// Завантажуємо, коли кабінет відкрив доступ (бот перевірив роль) і користувач відкрив вкладку
let started = false;
const tryStart = () => {
  if (started || document.getElementById("cbApp")?.hidden) return;
  const panel = document.querySelector('[data-panel="roadmap"]');
  if (panel && !panel.hidden) {
    started = true; load(false);
    // тихе оновлення раз на хвилину — але не тоді, коли людина заповнює звіт
    const dirty = () => [...root.querySelectorAll("[data-report-form] input, [data-report-form] textarea")].some((i) => (i.type === "file" ? i.files.length : i.value));
    setInterval(() => { if (!panel.hidden && !busy && !document.querySelector(".ct-modal") && !root.contains(document.activeElement) && !dirty()) load(); }, 60000);
  }
};
new MutationObserver(tryStart).observe(document.getElementById("cabinet"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
tryStart();
