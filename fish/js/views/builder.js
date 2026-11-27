import { getDb, byId, pref, setPref } from "../store.js";
import { gearFor } from "../calc.js";
import { esc, money, icon, waterChip, $, GEAR_TYPES } from "../ui.js";

const SLOTS = [...Object.keys(GEAR_TYPES), "bait"];
const SLOT_NAMES = { ...GEAR_TYPES, bait: "Наживка" };

export function render(root, params) {
  const db = getDb();
  let level = +params.level || pref("level", 1);
  let rig = pref("rig", {});
  let open = null;

  root.innerHTML = `<div class="wrap">
    <a class="crumb" href="#builder">Інструменти</a>
    <h1 class="h1">Конструктор снасті</h1>
    <p class="lead">Зберіть комплект: побачите вартість, мінімальний рівень і яку рибу ним можна ловити.</p>
    <div class="row" style="margin-bottom:14px"><span class="muted">Мій рівень</span><input class="input num" type="number" id="lvl" min="1" max="${db.settings.maxLevel}" style="width:80px"><button class="btn btn--sm" id="auto">Підібрати найкраще для рівня</button><button class="btn btn--sm btn--ghost" id="clear">Очистити</button></div>
    <div class="grid g-main"><div class="card"><div class="grid g2" id="slots"></div><div id="picker" style="margin-top:14px"></div></div><div class="card" id="sum"></div></div>
  </div>`;
  const lvlEl = $("#lvl", root); lvlEl.value = level;
  lvlEl.addEventListener("change", () => { level = Math.max(1, +lvlEl.value || 1); setPref("level", level); draw(); });
  $("#auto", root).onclick = () => {
    const g = gearFor(level); rig = {}; for (const k of Object.keys(GEAR_TYPES)) if (g[k]) rig[k] = g[k].id;
    const fishOk = db.fish.filter((f) => f.level <= level); const score = {};
    fishOk.forEach((f) => (f.baits || []).forEach((b) => (score[b] = (score[b] || 0) + f.price)));
    rig.bait = Object.entries(score).sort((a, b) => b[1] - a[1])[0]?.[0];
    save(); draw();
  };
  $("#clear", root).onclick = () => { rig = {}; save(); draw(); };
  const save = () => setPref("rig", rig);
  const item = (slot, id) => (slot === "bait" ? byId("baits", id) : byId("gear", id));

  function draw() {
    $("#slots", root).innerHTML = SLOTS.map((s) => {
      const it = item(s, rig[s]);
      const tooHigh = it && it.level > level;
      return `<div class="slot ${it ? "" : "empty-slot"} ${open === s ? "on" : ""}" data-s="${s}" style="${open === s ? "border-color:var(--red)" : ""}">
        <span class="ico">${s === "bait" ? esc(it?.icon || "🪱") : it ? it.power : "+"}</span>
        <div class="sp"><small>${SLOT_NAMES[s]}</small><b>${esc(it?.name || "Не обрано")}</b>${tooHigh ? `<div class="red" style="font-size:12px">потрібен ${it.level} рів.</div>` : ""}</div>
        <span class="dim num">${it ? money(it.price) : ""}</span></div>`;
    }).join("");
    $("#slots", root).querySelectorAll("[data-s]").forEach((n) => n.onclick = () => { open = open === n.dataset.s ? null : n.dataset.s; draw(); });

    const pk = $("#picker", root);
    if (open) {
      const list = open === "bait" ? db.baits : db.gear.filter((g) => g.type === open).sort((a, b) => a.level - b.level);
      pk.innerHTML = `<div class="h2">Оберіть: ${SLOT_NAMES[open]}</div><div class="pick">${list.map((x) => `<div class="slot ${rig[open] === x.id ? "on" : ""}" data-pick="${x.id}" style="${x.level > level ? "opacity:.5" : ""}"><span class="ico">${esc(x.icon || x.power || "")}</span><div class="sp"><b>${esc(x.name)}</b><small>${x.level ? x.level + " рів. · " : ""}${money(x.price)}</small></div></div>`).join("")}</div>`;
      pk.querySelectorAll("[data-pick]").forEach((n) => n.onclick = () => { rig[open] = n.dataset.pick; save(); open = null; draw(); });
    } else pk.innerHTML = "";

    const parts = SLOTS.map((s) => item(s, rig[s])).filter(Boolean);
    const cost = parts.reduce((a, x) => a + (x.price || 0), 0);
    const need = Math.max(1, ...parts.map((x) => x.level || 1));
    const power = Math.min(...Object.keys(GEAR_TYPES).map((k) => item(k, rig[k])?.power || 0));
    const fishOk = db.fish.filter((f) => f.level <= Math.min(level, 99) && (!rig.bait || (f.baits || []).includes(rig.bait)));
    $("#sum", root).innerHTML = `<div class="h2">Підсумок</div>
      <div class="grid g3"><div class="stat"><small>Вартість</small><b>${money(cost)}</b></div><div class="stat"><small>Потрібен рівень</small><b class="${need > level ? "red" : ""}">${need}</b></div><div class="stat"><small>Сила комплекту</small><b>${power || "—"}</b></div></div>
      ${parts.length < SLOTS.length ? `<p class="note">Не вистачає: ${SLOTS.filter((s) => !rig[s]).map((s) => SLOT_NAMES[s]).join(", ")}</p>` : ""}
      <div class="h2" style="margin-top:14px">Що можна ловити${rig.bait ? " на " + esc(byId("baits", rig.bait)?.name || "") : ""}</div>
      ${fishOk.length ? fishOk.sort((a, b) => b.price - a.price).map((f) => `<div class="fishrow">${icon(f)}<div class="sp"><b>${esc(f.name)}</b><div>${waterChip(f.water)}</div></div><b class="num">${money(f.price)}</b></div>`).join("") : `<div class="dim">Немає риби під цю наживку на вашому рівні.</div>`}
      <p class="note">Сила — найслабша ланка комплекту. Важка риба (сом, тунець) потребує сили 3+.</p>`;
  }
  draw();
}
