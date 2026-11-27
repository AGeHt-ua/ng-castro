// Дрібні помічники інтерфейсу.
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
export const num = (n, d = 0) => (Number(n) || 0).toLocaleString("uk-UA", { maximumFractionDigits: d, minimumFractionDigits: 0 });
export const pct = (n) => Math.round(Number(n) || 0) + "%";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function icon(item, cls = "") {
  if (!item) return `<span class="ico ${cls}">?</span>`;
  if (item.img) return `<span class="ico ${cls}"><img src="${esc(item.img)}" alt="" loading="lazy"></span>`;
  return `<span class="ico ${cls}">${esc(item.icon || "🐟")}</span>`;
}

export const WATER = { fresh: "Прісна", salt: "Солона" };
export const RARITY = { common: "Звичайна", rare: "Рідкісна", epic: "Епічна" };
export const GEAR_TYPES = { rod: "Вудка", reel: "Котушка", line: "Волосінь", hook: "Гачок", weight: "Грузило" };

export function waterChip(w) { return `<span class="chip chip--${w}">${WATER[w] || w}</span>`; }
export function rarityChip(r) { return r === "common" ? `<span class="chip">${RARITY[r]}</span>` : `<span class="chip chip--${r}">${RARITY[r] || r}</span>`; }

export function avatar(u, size = 26) {
  const st = `style="width:${size}px;height:${size}px"`;
  if (u?.avatar) return `<span class="ava" ${st}><img src="${esc(u.avatar)}" alt=""></span>`;
  return `<span class="ava" ${st}>${esc((u?.name || "?").trim()[0] || "?").toUpperCase()}</span>`;
}

export function toast(text, ok = true) {
  const box = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = "toast" + (ok ? " ok" : "");
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

// Модальне вікно. body — HTML; onOk(form) повертає false, щоб не закривати.
export function modal({ title, body, okText = "Зберегти", onOk, danger, onDelete, wide }) {
  const root = document.getElementById("modalRoot");
  const bg = document.createElement("div");
  bg.className = "modal-bg";
  bg.innerHTML = `<form class="modal" style="${wide ? "width:min(820px,100%)" : ""}">
    <h3>${esc(title)}</h3>${body}
    <div class="modal__foot">
      ${onDelete ? `<button type="button" class="btn btn--ghost red" data-del>Видалити</button><span class="sp"></span>` : ""}
      <button type="button" class="btn btn--ghost" data-close>Скасувати</button>
      ${onOk ? `<button class="btn ${danger ? "" : "btn--red"}">${esc(okText)}</button>` : ""}
    </div></form>`;
  const form = bg.querySelector("form");
  const close = () => { bg.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  bg.addEventListener("mousedown", (e) => { if (e.target === bg) close(); });
  bg.querySelector("[data-close]").onclick = close;
  if (onDelete) bg.querySelector("[data-del]").onclick = () => { if (confirm("Точно видалити?")) { onDelete(); close(); } };
  form.onsubmit = (e) => { e.preventDefault(); if (onOk && onOk(form) !== false) close(); };
  root.appendChild(bg);
  setTimeout(() => form.querySelector("input,select,textarea")?.focus(), 30);
  return { el: form, close };
}

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === "checkbox") { (out[el.name] ||= []); if (el.checked) out[el.name].push(el.value); continue; }
    out[el.name] = el.type === "number" ? (el.value === "" ? null : Number(el.value)) : el.value.trim();
  }
  return out;
}

export function options(list, selected, labelFn = (x) => x.name) {
  return list.map((x) => `<option value="${esc(x.id)}" ${x.id === selected ? "selected" : ""}>${esc(labelFn(x))}</option>`).join("");
}

export function timeLeft(ms) {
  if (ms <= 0) return "0 хв";
  const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d) return `${d} д ${h} год`;
  if (h) return `${h} год ${mm} хв`;
  return `${mm} хв`;
}
export const fmtDate = (ts) => new Date(ts).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export const toLocalInput = (ts) => { const d = new Date(ts); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
