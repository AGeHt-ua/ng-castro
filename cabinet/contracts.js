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
  return `<form class="cx-form" data-report-form>
    ${step(2, "Хто працював", "Познач усіх, хто був у грі — кожен отримає Е-бали",
      `<span class="cx-count ${enough ? "is-ok" : ""}">${count} ${plural(count)}${r.minMembers ? ` · треба від ${r.minMembers}` : ""}</span>`)}
    <div class="cx-pane">
      <div class="cx-picked"><span class="ct-chip is-me">${esc(S.me.name)} · ти</span>${[...picked].map((id) => `<span class="ct-chip is-on">${esc(nameOf(id))} <button type="button" data-unpick="${esc(id)}" title="Прибрати">×</button></span>`).join("")}</div>
      ${people.length ? `<input class="ct-search" type="search" placeholder="🔍  Знайти учасника за імʼям чи номером…" value="${esc(mq)}" data-msearch>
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
    <p class="cx-note">Керівництво перевірить звіт, і кожен учасник отримає Е-бали. Статус — на вкладці «Мої звіти».</p>
  </form>`;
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
  const t = e.target.closest("[data-sel],[data-view],[data-act],[data-del],[data-unpick],[data-unfile]");
  if (!t) return;
  const c = S?.contracts.find((x) => x.id === sel);
  if (t.dataset.view) { view = t.dataset.view; draw(); return; }
  if (t.dataset.sel) { sel = t.dataset.sel; redraw(); return; }
  if (t.dataset.unpick) { picked.delete(t.dataset.unpick); redraw(); return; }
  if (t.dataset.unfile) { const f = files[+t.dataset.unfile]; if (f && fileUrls.has(f)) { URL.revokeObjectURL(fileUrls.get(f)); fileUrls.delete(f); } files.splice(+t.dataset.unfile, 1); redraw(); return; }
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
  if (!files.length) { toast(errText("shot_required"), false); return; }
  const btn = f.querySelector(".cx-submit__btn"); btn.disabled = true; btn.textContent = "Завантажую скріншоти…";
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
