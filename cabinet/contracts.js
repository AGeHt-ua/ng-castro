// Контракти сімʼї у кабінеті (вкладка #roadmap). На сайті — API auth.family-castro.com/contracts/*,
// у демо-режимі на localhost (?demo=1) — те саме ядро з localStorage.
import { createContractsApi, shares } from "./contracts-core.js";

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
  forbidden: "Це може тільки керівництво", run_not_active: "Контракт уже не активний", already_active: "Контракт уже запущено",
  on_cooldown: "Контракт ще на КД", bad_amount: "Вкажіть кількість", bad_goal: "Невідома ціль", no_access: "Доступ лише для членів сімʼї",
  unauthorized: "Сесія закінчилась — увійдіть знову", bot_unreachable: "Бот сімʼї не відповідає, спробуйте за хвилину",
  title_required: "Вкажіть назву", goals_required: "Додайте хоча б одну ціль", network: "Немає звʼязку з сервером",
};
const errText = (c) => ERR[c] || "Помилка: " + c;

// ---------- транспорт ----------
let call;
if (isDemo) {
  const KEY = "castro.contracts.demo.v1";
  let s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
  s ||= { contracts: {}, states: {}, runs: {}, contribs: {}, meta: {}, seeded: false };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  const cl = (v) => JSON.parse(JSON.stringify(v));
  const store = {
    async listContracts() { return cl(Object.values(s.contracts)); }, async putContract(c) { s.contracts[c.id] = cl(c); save(); },
    async delContract(id) { delete s.contracts[id]; delete s.states[id]; save(); },
    async seeded() { return s.seeded; }, async markSeeded() { s.seeded = true; save(); },
    async getStates() { return cl(s.states); }, async putState(id, st) { s.states[id] = cl(st); save(); },
    async getRun(id) { return s.runs[id] ? cl(s.runs[id]) : null; }, async putRun(r) { s.runs[r.id] = cl(r); save(); },
    async listRuns(st, n) { return cl(Object.values(s.runs).filter((r) => r.status === st).sort((a, b) => b.startedAt - a.startedAt).slice(0, n)); },
    async listContribs(ids) { return cl(Object.values(s.contribs).filter((c) => ids.includes(c.runId)).sort((a, b) => a.ts - b.ts)); },
    async getContrib(id) { return s.contribs[id] ? cl(s.contribs[id]) : null; }, async putContrib(c) { s.contribs[c.id] = cl(c); save(); },
    async delContrib(id) { delete s.contribs[id]; save(); },
    async getMeta() { return cl(s.meta); }, async putMeta(m) { s.meta = cl(m); save(); },
  };
  const handle = createContractsApi(store);
  const user = { id: "916397417421738034", name: "Dominic Castro", lead: true };
  call = async (m, p, b) => { const { data } = await handle(m, p, b ? cl(b) : null, user); if (!data.ok) throw new Error(data.error); return data; };
} else {
  call = async (m, p, b) => {
    let r; try { r = await fetch(API + p, { method: m, credentials: "include", cache: "no-store", headers: b ? { "Content-Type": "application/json" } : undefined, body: b ? JSON.stringify(b) : undefined }); }
    catch { throw new Error("network"); }
    const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
    if (!d.ok) throw new Error(d.error || "server_error");
    return d;
  };
}

// ---------- стан ----------
let S = null, sel = null, filter = "all", q = "", busy = false, skew = 0;
const now = () => Date.now() + skew;
const statusOf = (c) => c.run ? "active" : c.availableAt && c.availableAt > now() ? "cd" : "free";
const STATUS = { active: ["Активно", "act"], cd: ["КД", "cd"], free: ["Доступно", "free"] };

function toast(text, ok = true) {
  const t = document.createElement("div");
  t.className = "ct-toast" + (ok ? "" : " is-err"); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
}

async function load(keepSel = true) {
  try {
    S = await call("GET", "/contracts/state");
    skew = (S.serverTime || Date.now()) - Date.now();
    if (!keepSel || !S.contracts.some((c) => c.id === sel)) sel = (S.contracts.find((c) => c.run) || S.contracts[0])?.id || null;
    draw();
  } catch (e) {
    root.innerHTML = `<div class="ct-empty">${esc(errText(e.message))} <button class="ct-btn" data-act="reload">Спробувати ще</button></div>`;
  }
}

async function act(fn, okText) {
  if (busy) return; busy = true;
  try { await fn(); if (okText) toast(okText); await load(); }
  catch (e) { toast(errText(e.message), false); }
  busy = false;
}

// ---------- рендер ----------
function draw() {
  if (!S) return;
  const lead = !!S.me?.lead;
  const list = S.contracts.filter((c) => (filter === "all" || statusOf(c) === filter) && (!q || (c.title + " " + c.issuer).toLowerCase().includes(q)));
  const counts = { all: S.contracts.length, free: 0, active: 0, cd: 0 };
  S.contracts.forEach((c) => counts[statusOf(c)]++);
  const c = S.contracts.find((x) => x.id === sel);

  root.innerHTML = `
    <div class="ct-head">
      <div class="ct-meta">
        <span class="ct-meta__item"><i>💵</i><b>${money(S.meta.money)}</b><small>рахунок сімʼї</small></span>
        <span class="ct-meta__item"><i>✚</i><b>${fmt(S.meta.rep)}</b><small>репутація${S.meta.repLabel ? " · " + esc(S.meta.repLabel) : ""}</small></span>
        ${lead ? `<button class="ct-link" data-act="meta">змінити</button>` : ""}
      </div>
      <div class="ct-filters">
        ${[["all", "Усі"], ["free", "Доступні"], ["active", "Активні"], ["cd", "На КД"]].map(([k, n]) => `<button class="${filter === k ? "is-on" : ""}" data-filter="${k}">${n} <span>${counts[k]}</span></button>`).join("")}
      </div>
    </div>
    <div class="ct-body">
      <aside class="ct-list">
        <input class="ct-search" type="search" placeholder="Пошук контракту…" value="${esc(q)}" data-search>
        ${list.map((x) => { const st = statusOf(x); return `<button class="ct-item ${x.id === sel ? "is-sel" : ""}" data-sel="${x.id}">
          <span class="ct-item__ico">${x.job === "fish" ? "🎣" : "📄"}</span>
          <span class="ct-item__txt"><b>${esc(x.title)}</b><small>${esc(x.issuer)}</small></span>
          <span class="ct-badge ct-badge--${STATUS[st][1]}">${st === "cd" ? left(x.availableAt - now()) : STATUS[st][0]}</span></button>`; }).join("") || `<div class="ct-empty">Нічого не знайдено</div>`}
        ${lead ? `<button class="ct-btn ct-btn--ghost ct-add" data-act="new">+ Новий контракт</button>` : ""}
      </aside>
      <section class="ct-detail">${c ? detail(c, lead) : `<div class="ct-empty">Оберіть контракт зліва</div>`}</section>
    </div>
    ${S.history?.length ? `<details class="ct-history"><summary>Історія виконаних (${S.history.length})</summary>
      ${S.history.map((r) => { const x = S.contracts.find((k) => k.id === r.contractId); return `<div class="ct-hrow"><span class="ct-badge ct-badge--${r.result === "done" ? "free" : "cd"}">${r.result === "done" ? "Виконано" : "Провалено"}</span><b>${esc(x?.title || r.contractId)}</b><span>${dt(r.finishedAt || r.startedAt)}</span><small>${esc(r.finishedBy || "")}</small></div>`; }).join("")}</details>` : ""}`;
}

function detail(c, lead) {
  const st = statusOf(c), run = c.run, r = c.reward || {};
  const sh = run ? shares(c, run) : [];
  const mine = run ? run.contribs.filter((k) => k.userId === S.me.id) : [];
  const total = run ? run.progress.reduce((s, v, i) => s + Math.min(1, v / c.goals[i].target), 0) / c.goals.length * 100 : 0;
  return `
    <header class="ct-dhead">
      <div><span class="ct-issuer">${esc(c.issuer)}</span><h3>${esc(c.title)}</h3></div>
      <span class="ct-badge ct-badge--${STATUS[st][1]} ct-badge--lg">${st === "active" ? `Активно · до ${dt(run.deadline)}` : st === "cd" ? `Знову доступний ${dt(c.availableAt)}` : "Доступно зараз"}</span>
    </header>
    <blockquote class="ct-dialog">${esc(c.dialog)}</blockquote>

    <div class="ct-block"><h4>Цілі ${run ? `<span class="ct-total">${Math.round(total)}%</span>` : ""}</h4>
      ${c.goals.map((g, i) => { const v = run ? run.progress[i] || 0 : 0, p = Math.min(100, v / g.target * 100); return `
        <div class="ct-goal ${run && v >= g.target ? "is-done" : ""}">
          <div class="ct-goal__row"><b>${esc(g.name)}</b><span>${run ? `<b>${fmt(v)}</b> / ` : ""}${fmt(g.target)}${g.unitPrice ? ` · ${money(g.unitPrice)} за шт. одразу при здачі` : ""}</span></div>
          ${run ? `<div class="ct-bar"><i style="width:${p}%"></i></div>
          <form class="ct-contrib" data-goal="${i}">
            <input type="number" step="any" min="${lead ? "" : "0"}" name="amount" placeholder="Скільки здав" required>
            ${lead ? `<input type="text" name="forName" placeholder="За кого (порожньо — за себе)" maxlength="60">` : ""}
            <button class="ct-btn">+ Мій внесок</button>
            ${lead ? `<button type="button" class="ct-link" data-act="sync" data-goal="${i}" title="Виставити точне число з гри">синхр. з грою</button>` : ""}
          </form>` : ""}
        </div>`; }).join("")}
      ${c.job === "fish" ? `<a class="ct-job" href="/fish/">🎣 Відкрити помічник «Рибалка» — де зараз клює</a>` : ""}
    </div>

    <div class="ct-block"><h4>Нагорода</h4>
      <ul class="ct-reward">
        <li>Гроші: <b class="ct-plus">+${money(r.money)}</b></li>
        <li>Репутація: <b class="ct-plus">+${fmt(r.rep)}</b></li>
        ${r.minMembers ? `<li>Від ${r.minMembers} учасників · внесок ${money(r.fee)}</li>` : ""}
        ${r.xp ? `<li>Досвід сімʼї: <b>+${fmt(r.xp)}</b></li>` : ""}
        ${r.materials ? `<li>Матеріали: <b>${esc(r.materials)}</b></li>` : ""}
      </ul>
    </div>

    ${run ? `<div class="ct-block"><h4>Внесок учасників</h4>
      ${sh.length ? sh.map((x) => `<div class="ct-share ${x.id === S.me.id ? "is-me" : ""}"><span>${esc(x.name)}</span><div class="ct-bar ct-bar--thin"><i style="width:${x.pct}%"></i></div><b>${Math.round(x.pct)}%</b><small>${Object.entries(x.units).map(([g, u]) => `${fmt(u)} ${esc(c.goals[g]?.name.split(",")[0].toLowerCase() || "")}`).join(", ")}</small></div>`).join("") : `<p class="ct-muted">Ще ніхто не записав внесок. Здали щось у грі — додайте вище.</p>`}
      ${mine.length ? `<div class="ct-mine"><small>Мої записи:</small>${mine.map((k) => `<span class="ct-chip">${fmt(k.amount)} · ${esc(c.goals[k.goal]?.name || "")} <button data-del="${k.id}" title="Видалити">×</button></span>`).join("")}</div>` : ""}
      ${lead && run.contribs.some((k) => k.userId !== S.me.id) ? `<details class="ct-allc"><summary>Усі записи (${run.contribs.length})</summary>${run.contribs.slice().reverse().map((k) => `<div class="ct-hrow"><b>${esc(k.userName)}</b><span>${fmt(k.amount)} · ${esc(c.goals[k.goal]?.name || "")}</span><small>${dt(k.ts)}${k.by ? " · вніс " + esc(k.by) : ""}</small><button class="ct-link" data-del="${k.id}">видалити</button></div>`).join("")}</details>` : ""}
    </div>` : ""}

    ${lead ? `<div class="ct-block ct-lead"><h4>Керівництво</h4>
      ${run ? `
        <label>Кінцевий строк <input type="datetime-local" data-field="deadline" value="${toInput(run.deadline)}"></label>
        <label>Знову доступний після завершення <input type="datetime-local" data-field="nextAt" value="${toInput(now() + 24 * 36e5)}"></label>
        <label class="ct-check"><input type="checkbox" data-field="addReward" checked> Додати нагороду до рахунку й репутації сімʼї</label>
        <div class="ct-actions">
          <button class="ct-btn" data-act="finish">✓ Виконано</button>
          <button class="ct-btn ct-btn--ghost" data-act="fail">Провалено</button>
          <button class="ct-btn ct-btn--ghost" data-act="deadline">Зберегти строк</button>
        </div>` : `
        <label>Виконати до <input type="datetime-local" data-field="deadline" value="${toInput(now() + 3 * 864e5)}"></label>
        <div class="ct-actions">
          <button class="ct-btn" data-act="start">${st === "cd" ? "Почати попри КД" : "▶ Почати контракт"}</button>
        </div>
        <label>КД: знову доступний <input type="datetime-local" data-field="cd" value="${c.availableAt ? toInput(c.availableAt) : ""}"></label>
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
  if (t.dataset.del) { if (confirm("Видалити запис внеску?")) act(() => call("POST", "/contracts/contrib/delete", { id: t.dataset.del }), "Запис видалено"); return; }
  switch (t.dataset.act) {
    case "reload": load(); break;
    case "new": editor(null); break;
    case "edit": editor(c); break;
    case "delete": if (confirm(`Видалити контракт «${c.title}»?`)) act(() => call("POST", "/contracts/delete", { id: c.id }), "Контракт видалено"); break;
    case "start": act(() => call("POST", "/contracts/start", { contractId: c.id, deadline: fromInput(field("deadline").value), force: statusOf(c) === "cd" }), "Контракт запущено"); break;
    case "deadline": act(() => call("POST", "/contracts/progress", { runId: c.run.id, goal: 0, value: c.run.progress[0], deadline: fromInput(field("deadline").value) }), "Строк збережено"); break;
    case "finish": case "fail":
      if (confirm(t.dataset.act === "finish" ? `Позначити «${c.title}» як виконаний?` : `Позначити «${c.title}» як провалений?`))
        act(() => call("POST", "/contracts/finish", { runId: c.run.id, result: t.dataset.act === "finish" ? "done" : "failed", availableAt: fromInput(field("nextAt").value), addReward: t.dataset.act === "finish" && field("addReward").checked }), "Контракт завершено");
      break;
    case "cd": act(() => call("POST", "/contracts/cooldown", { contractId: c.id, availableAt: fromInput(field("cd").value) }), "КД збережено"); break;
    case "cdclear": act(() => call("POST", "/contracts/cooldown", { contractId: c.id, availableAt: null }), "КД знято"); break;
    case "sync": {
      const g = +t.dataset.goal, v = prompt(`Точне значення «${c.goals[g].name}» з гри:`, c.run.progress[g]);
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
root.addEventListener("submit", (e) => {
  const f = e.target.closest(".ct-contrib"); if (!f) return;
  e.preventDefault();
  const c = S.contracts.find((x) => x.id === sel);
  act(() => call("POST", "/contracts/contribute", { runId: c.run.id, goal: +f.dataset.goal, amount: +f.amount.value, forName: f.forName?.value || "" }), "Внесок записано");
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
  if (panel && !panel.hidden) { started = true; load(false); setInterval(() => { if (!panel.hidden && !document.querySelector(".ct-modal") && !root.contains(document.activeElement)) draw(); }, 30000); }
};
new MutationObserver(tryStart).observe(document.getElementById("cabinet"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
tryStart();
