// Звітність по контрактах (кабінет → вкладка «Контракти»).
// Сайт не бачить гру: контракт виконують у грі, а тут подають звіт — який контракт, хто працював, скріншоти.
// Керівництво перевіряє: прийнято → кожен учасник отримує Е-бали (бот NG), бот пише в Discord.
// На сайті — API auth.family-castro.com/contracts/*, у демо на localhost (?demo=1) — те саме ядро з localStorage.
import { createContractsApi, defaultPoints } from "./contracts-core.js";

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
  forbidden: "Це може тільки керівництво", shot_required: "Додайте хоча б один скріншот з гри", already_reviewed: "Звіт уже перевірили",
  no_access: "Доступ лише для членів сімʼї", unauthorized: "Сесія закінчилась — увійдіть знову", too_big: "Скріншот завеликий",
  bad_type: "Підтримуються лише JPG, PNG, WEBP", bot_unreachable: "Бот сімʼї не відповідає — Е-бали не нараховано, спробуйте ще раз",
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
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  const cl = (v) => JSON.parse(JSON.stringify(v));
  const store = {
    async listContracts() { return cl(Object.values(s.contracts)); }, async putContract(c) { s.contracts[c.id] = cl(c); save(); },
    async delContract(id) { delete s.contracts[id]; save(); },
    async seeded() { return s.seeded; }, async markSeeded() { s.seeded = true; save(); },
    async getReport(id) { return s.reports[id] ? cl(s.reports[id]) : null; }, async putReport(r) { s.reports[r.id] = cl(r); save(); },
    async delReport(id) { delete s.reports[id]; save(); },
    async listReports({ status, userId, limit }) {
      return cl(Object.values(s.reports).filter((r) => userId ? (r.userId === userId || r.participants.some((p) => p.id === userId))
        : status === "reviewed" ? r.status !== "pending" : r.status === (status || "pending")).sort((a, b) => b.ts - a.ts).slice(0, limit || 50));
    },
  };
  const MEMBERS = ["Aileen Castro", "Nice Castro", "Kevin Castro", "Sem Castro", "Kaluvan Castro", "Maks Castro", "Oleh Castro"]
    .map((name, i) => ({ id: String(100000 + i), name }));
  const handle = createContractsApi(store, { listMembers: async () => [{ id: "916397417421738034", name: "Dominic Castro" }, ...MEMBERS], onReport: async () => {}, onReview: async () => {} });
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
let S = null, view = "new", sel = null, q = "", mq = "", picked = new Set(), files = [], busy = false;

function toast(text, ok = true) {
  const t = document.createElement("div");
  t.className = "ct-toast" + (ok ? "" : " is-err"); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3600);
}

async function load() {
  try {
    S = await call("GET", "/contracts/state");
    if (!S.contracts.some((c) => c.id === sel)) sel = S.contracts[0]?.id || null;
    if ((view === "queue" || view === "recent") && !S.me?.lead) view = "new";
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
}

function newReport(lead) {
  const list = S.contracts.filter((c) => !q || (c.title + " " + c.issuer).toLowerCase().includes(q));
  const c = S.contracts.find((x) => x.id === sel);
  return `<div class="ct-body">
    <aside class="ct-list">
      <input class="ct-search" type="search" placeholder="Пошук контракту…" value="${esc(q)}" data-search>
      ${list.map((x) => `<button class="ct-item ${x.id === sel ? "is-sel" : ""}" data-sel="${x.id}">
        <span class="ct-item__ico ${artOf(x) ? "has-art" : ""}">${artOf(x) ? `<img src="${artSrc(artOf(x), true)}" alt="" loading="lazy">` : "📄"}</span>
        <span class="ct-item__txt"><b>${esc(x.title)}</b><small>${esc(x.issuer)}</small></span></button>`).join("") || `<div class="ct-empty">Нічого не знайдено</div>`}
      ${lead ? `<button class="ct-btn ct-btn--ghost ct-add" data-act="new">+ Новий контракт</button>` : ""}
    </aside>
    <section class="ct-detail">${c ? reportForm(c, lead) : `<div class="ct-empty">Оберіть контракт зліва</div>`}</section>
  </div>`;
}

function reportForm(c, lead) {
  const r = c.reward || {};
  const me = S.me.id;
  const people = (S.members || []).filter((m) => m.id !== me);
  const shown = people.filter((m) => !mq || m.name.toLowerCase().includes(mq));
  return `
    <header class="ct-dhead"><div><span class="ct-issuer">${esc(c.issuer)}</span><h3>${esc(c.title)}</h3></div>${artOf(c) ? `<img class="ct-art" src="${artSrc(artOf(c))}" alt="">` : ""}</header>
    ${c.dialog ? `<blockquote class="ct-dialog">${esc(c.dialog)}</blockquote>` : ""}
    <div class="ct-info">
      ${c.goals?.length ? `<div><h4>Що треба здати в грі</h4><ul class="ct-reward">${c.goals.map((g) => `<li>${esc(g.name)}: <b>${fmt(g.target)}</b>${g.unitPrice ? ` · ${money(g.unitPrice)} за шт.` : ""}</li>`).join("")}</ul></div>` : ""}
      <div><h4>Нагорода сімʼї</h4><ul class="ct-reward">
        ${r.money ? `<li>Гроші: <b class="ct-plus">+${money(r.money)}</b></li>` : ""}${r.rep ? `<li>Репутація: <b class="ct-plus">+${fmt(r.rep)}</b></li>` : ""}
        ${r.minMembers ? `<li>Від ${r.minMembers} учасників · внесок ${money(r.fee)}</li>` : ""}${r.xp ? `<li>Досвід сімʼї: <b>+${fmt(r.xp)}</b></li>` : ""}
        ${r.materials ? `<li>Матеріали: <b>${esc(r.materials)}</b></li>` : ""}</ul></div>
    </div>

    <form class="ct-block ct-report" data-report-form>
      <h4>Звіт про виконання</h4>
      <div class="ct-people">
        <div class="ct-people__head"><b>Хто працював</b><span class="ct-muted">${picked.size + 1} ${plural(picked.size + 1)}${r.minMembers ? ` · у грі потрібно від ${r.minMembers}` : ""}</span></div>
        <div class="ct-picked"><span class="ct-chip is-me">${esc(S.me.name)} · ти</span>${[...picked].map((id) => `<span class="ct-chip">${esc(nameOf(id))} <button type="button" data-unpick="${esc(id)}" title="Прибрати">×</button></span>`).join("")}</div>
        ${people.length ? `<input class="ct-search" type="search" placeholder="Знайти учасника…" value="${esc(mq)}" data-msearch>
        <div class="ct-members">${shown.map((m) => `<label class="ct-member ${picked.has(m.id) ? "is-on" : ""}"><input type="checkbox" data-pick="${esc(m.id)}" ${picked.has(m.id) ? "checked" : ""}> ${esc(m.name)}</label>`).join("") || `<span class="ct-muted">Нікого не знайдено</span>`}</div>`
        : `<p class="ct-muted">Список учасників зараз недоступний (бот не відповідає). Звіт можна подати лише від себе — інших допише керівництво в коментарі.</p>`}
      </div>
      <label class="ct-file">📎 Скріншоти з гри (1–3) — наприклад, планшет із виконаним контрактом<input type="file" name="shots" accept="image/*" multiple></label>
      <div class="ct-file__list">${files.map((f) => `<span class="ct-chip">🖼 ${esc(f.name.slice(0, 28))}</span>`).join("")}</div>
      <textarea name="comment" rows="2" maxlength="400" placeholder="Коментар: що зробили, скільки здали (необовʼязково)"></textarea>
      <div class="ct-actions"><button class="ct-btn">Надіслати звіт</button><span class="ct-muted">Після перевірки кожен учасник отримає Е-бали.</span></div>
    </form>
    ${lead ? `<div class="ct-actions ct-actions--end"><button class="ct-link" data-act="edit">редагувати контракт</button><button class="ct-link ct-danger" data-act="delete">видалити</button></div>` : ""}`;
}

const plural = (n) => (n % 10 === 1 && n % 100 !== 11 ? "учасник" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "учасники" : "учасників");
const nameOf = (id) => (S.members || []).find((m) => m.id === id)?.name || id;

function reportList(list, empty, review) {
  if (!list?.length) return `<div class="ct-empty">${esc(empty)}</div>`;
  return `<div class="ct-queue">${list.map((r) => {
    const c = S.contracts.find((x) => x.id === r.contractId);
    const st = RSTATUS[r.status] || RSTATUS.pending;
    const mineDel = !review && r.status === "pending" && r.userId === S.me.id;
    return `<article class="ct-rcard ct-rcard--${r.status}" data-report="${r.id}">
      <header><span class="ct-badge ct-badge--${st[1]}">${st[0]}${r.status === "accepted" && r.points ? ` · +${r.points} Е-б. кожному` : ""}</span><b>${esc(c?.title || r.contractId)}</b><small>${dt(r.ts)}</small></header>
      <div class="ct-rpeople"><small>Подав: <b>${esc(r.userName)}</b> · працювали (${r.participants.length}):</small>
        <div>${r.participants.map((p) => `<span class="ct-chip ${p.id === S.me.id ? "is-me" : ""}">${esc(p.name)}</span>`).join("")}</div></div>
      ${r.comment ? `<p class="ct-rcomment">«${esc(r.comment)}»</p>` : ""}
      ${(r.shots || []).length ? `<div class="ct-shots">${r.shots.map((id) => `<a href="${esc(shotSrc(id))}" target="_blank" rel="noopener"><img src="${esc(shotSrc(id))}" alt="Скріншот" loading="lazy"></a>`).join("")}</div>` : ""}
      ${r.status === "rejected" && r.reason ? `<p class="ct-reason">Причина: ${esc(r.reason)}</p>` : ""}
      ${r.reviewedBy ? `<small class="ct-muted">Перевірив: ${esc(r.reviewedBy)}${r.reviewedAt ? " · " + dt(r.reviewedAt) : ""}</small>` : ""}
      ${review ? `<div class="ct-ractions">
        <label>Е-бали кожному <input type="number" min="0" max="10000" value="${defaultPoints(c)}" data-points></label>
        <button class="ct-btn" data-act="accept" data-id="${r.id}">✓ Прийняти</button>
        <button class="ct-btn ct-btn--ghost" data-act="reject" data-id="${r.id}">Відхилити</button>
      </div>` : ""}
      ${mineDel ? `<div class="ct-actions ct-actions--end"><button class="ct-link" data-del="${r.id}">скасувати звіт</button></div>` : ""}
    </article>`; }).join("")}</div>`;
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
      <label>Репутація (= Е-бали за звіт)<input name="rep" type="number" value="${r.rep ?? ""}"></label>
      <label>Досвід сімʼї<input name="xp" type="number" value="${r.xp ?? ""}"></label>
      <label>Мін. учасників<input name="minMembers" type="number" value="${r.minMembers ?? ""}"></label>
      <label>Внесок, $<input name="fee" type="number" value="${r.fee ?? ""}"></label>
      <label>Порядок у списку<input name="sort" type="number" value="${c?.sort ?? 100}"></label>
    </div>
    <label>Матеріали<input name="materials" value="${esc(r.materials || "")}"></label>
    <div class="ct-actions ct-actions--end"><button type="button" class="ct-btn ct-btn--ghost" data-close>Скасувати</button><button class="ct-btn">Зберегти</button></div>
  </form>`;
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) m.remove(); });
  m.querySelector("form").onsubmit = (e) => {
    e.preventDefault(); const f = e.target;
    const goals = [0, 1, 2].map((i) => ({ name: f[`g${i}name`].value.trim(), target: +f[`g${i}target`].value, unitPrice: +f[`g${i}price`].value || undefined })).filter((x) => x.name && x.target > 0);
    const contract = { id: c?.id, title: f.title.value, issuer: f.issuer.value, dialog: f.dialog.value, sort: +f.sort.value, job: c?.job || "", goals,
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
  const t = e.target.closest("[data-sel],[data-view],[data-act],[data-del],[data-unpick]");
  if (!t) return;
  const c = S?.contracts.find((x) => x.id === sel);
  if (t.dataset.view) { view = t.dataset.view; draw(); return; }
  if (t.dataset.sel) { sel = t.dataset.sel; redraw(); return; }
  if (t.dataset.unpick) { picked.delete(t.dataset.unpick); redraw(); return; }
  if (t.dataset.del) { if (confirm("Скасувати цей звіт?")) act(() => call("POST", "/contracts/report/delete", { id: t.dataset.del }), "Звіт скасовано"); return; }
  switch (t.dataset.act) {
    case "reload": load(); break;
    case "new": editor(null); break;
    case "edit": editor(c); break;
    case "delete": if (confirm(`Видалити контракт «${c.title}» з каталогу?`)) act(() => call("POST", "/contracts/delete", { id: c.id }), "Контракт видалено"); break;
    case "accept": {
      const card = t.closest("[data-report]"); const pts = +card.querySelector("[data-points]").value || 0;
      const n = S.queue.find((r) => r.id === t.dataset.id)?.participants.length || 1;
      if (!confirm(`Прийняти звіт і нарахувати по ${pts} Е-балів кожному з ${n} учасників?`)) return;
      act(() => call("POST", "/contracts/review", { id: t.dataset.id, accept: true, points: pts }), `Звіт прийнято${pts ? `, +${pts} Е-балів кожному` : ""}`);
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
    files = [...e.target.files].slice(0, 3);
    if (e.target.files.length > 3) toast("Взято перші 3 скріншоти");
    const box = root.querySelector(".ct-file__list");
    box.innerHTML = files.map((f) => `<span class="ct-chip">🖼 ${esc(f.name.slice(0, 28))}</span>`).join("");
  }
});

root.addEventListener("submit", async (e) => {
  const f = e.target.closest("[data-report-form]"); if (!f) return;
  e.preventDefault();
  const c = S.contracts.find((x) => x.id === sel);
  if (!files.length) { toast(errText("shot_required"), false); return; }
  const btn = f.querySelector("button.ct-btn"); btn.disabled = true; btn.textContent = "Завантажую скріншоти…";
  const ok = await act(async () => {
    const shots = [];
    for (const file of files) shots.push(await uploadShot(await shrink(file)));
    await call("POST", "/contracts/report", { contractId: c.id, participants: [...picked], shots, comment: f.comment.value });
    picked = new Set(); files = []; mq = ""; view = "mine";
  }, "Звіт надіслано на перевірку");
  if (!ok) { btn.disabled = false; btn.textContent = "Надіслати звіт"; }
});

root.addEventListener("input", (e) => {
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

// Завантажуємо, коли кабінет відкрив доступ (бот перевірив роль) і користувач відкрив вкладку
let started = false;
const tryStart = () => {
  if (started || document.getElementById("cbApp")?.hidden) return;
  const panel = document.querySelector('[data-panel="roadmap"]');
  if (panel && !panel.hidden) {
    started = true; load();
    // тихе оновлення раз на хвилину — але не тоді, коли людина заповнює звіт
    setInterval(() => { if (!panel.hidden && !busy && view !== "new" && !document.querySelector(".ct-modal")) load(); }, 60000);
  }
};
new MutationObserver(tryStart).observe(document.getElementById("cabinet"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
tryStart();
