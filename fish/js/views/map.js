import { getDb, upsert, byId, pref, setPref } from "../store.js";
import { can } from "../auth.js";
import { rateSpot, spotLogStats } from "../calc.js";
import { esc, money, num, icon, waterChip, $, toast } from "../ui.js";
import { mountMap, coordText, MAP_STYLES, currentStyle } from "../map.js";
import { editSpot } from "./spots.js";

export function render(root, params) {
  let sel = params.spot || null;
  let water = "all";
  let edit = false;
  const level = pref("level", 1);

  root.style.padding = "0";
  root.innerHTML = `<div class="map-page" style="padding:14px 16px">
    <div style="position:relative;min-height:400px">
      <div id="mapEl" style="height:100%"></div>
      <div class="map__filters">
        <div class="seg" id="water"><button data-w="all" class="on">Усі</button><button data-w="fresh">Прісні</button><button data-w="salt">Море</button></div>
        ${getDb().settings.mapImage ? "" : `<div class="seg" id="style">${Object.entries(MAP_STYLES).map(([k, v]) => `<button data-st="${k}" class="${(currentStyle() === v) ? "on" : ""}">${v.name}</button>`).join("")}</div>`}
        ${can("elder") ? `<button class="btn btn--sm" id="editBtn">✏️ Редагувати точки</button>` : ""}
      </div>
    </div>
    <aside class="card drawer" id="side"></aside>
  </div>`;

  const map = mountMap($("#mapEl", root), {
    selected: sel,
    extra: (s) => { const r = rateSpot(s, Math.max(level, s.level), pref("bph", 30)); return r ? ` · <span class="green">~${money(r.perHour)}</span>` : ""; },
    onSelect: (id) => { sel = id; map.redraw({ selected: id }); side(); },
    onPlace: (pos) => {
      editSpot({ name: "", water: "fresh", level: 1, x: pos.x, y: pos.y, r: 4, fish: [] }, (s) => { sel = s.id; map.redraw({ selected: s.id }); side(); });
    },
    onMove: (id, pos) => { upsert("spots", { ...byId("spots", id), ...pos }); toast("Точку переміщено"); map.redraw(); },
  });

  $("#water", root).addEventListener("click", (e) => {
    const b = e.target.closest("[data-w]"); if (!b) return;
    water = b.dataset.w;
    $("#water", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    map.redraw({ filter: water === "all" ? null : (s) => s.water === water });
  });
  $("#style", root)?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-st]"); if (!b) return;
    setPref("mapStyle", b.dataset.st);
    $("#style", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    map.redraw({ restyle: true });
    if (sel) map.focus(sel);
  });
  $("#editBtn", root)?.addEventListener("click", (e) => {
    edit = !edit; e.target.classList.toggle("btn--red", edit);
    e.target.textContent = edit ? "✅ Готово" : "✏️ Редагувати точки";
    map.redraw({ editable: edit });
    if (edit) toast("Клік по мапі — нова точка, перетягніть точку — перемістити");
  });

  function side() {
    const el = $("#side", root);
    const s = sel && byId("spots", sel);
    if (!s) {
      const db = getDb();
      el.innerHTML = `<div class="h2">Місця лову</div><p class="dim" style="margin-top:-6px">Оберіть точку на мапі.</p>
        ${db.spots.slice().sort((a, b) => a.level - b.level).map((x) => `<div class="fishrow" data-go="${x.id}" style="cursor:pointer"><span class="ico">📍</span><div class="sp"><b>${esc(x.name)}</b><div class="dim" style="font-size:12px">${x.water === "salt" ? "Море" : "Прісна"} · від ${x.level} рів.</div></div></div>`).join("")}
        <p class="note">Коліщатко миші — масштаб, перетягування — рух. Під картою — ігрові координати X, Y під курсором.</p>`;
      el.querySelectorAll("[data-go]").forEach((n) => n.onclick = () => { sel = n.dataset.go; map.redraw({ selected: sel }); map.focus(sel); side(); });
      return;
    }
    const r = rateSpot(s, Math.max(level, s.level), pref("bph", 30));
    const log = spotLogStats(s.id);
    el.innerHTML = `<button class="btn btn--sm btn--ghost" id="back">← Усі місця</button>
      <div class="big" style="margin-top:10px">${esc(s.name)}</div>
      <div class="row" style="margin:6px 0 14px">${waterChip(s.water)}<span class="chip">від ${s.level} рів.</span>${s.depth ? `<span class="chip">${esc(s.depth)}</span>` : ""}</div>
      ${r ? `<div class="grid g2"><div class="stat"><small>За годину</small><b class="green">~${money(r.perHour)}</b></div><div class="stat"><small>Наживка</small><b>${esc(r.bait?.name || "—")}</b></div><div class="stat"><small>Глибина</small><b>${num(r.dMin, 1)}–${num(r.dMax, 1)} м</b></div><div class="stat"><small>За клювання</small><b>~${money(r.perBite)}</b></div></div>` : ""}
      <div class="h2" style="margin-top:16px">Склад улову${r?.mixSource === "log" ? ` <span class="chip">за записами</span>` : ""}</div>
      ${(s.fish || []).map((f) => { const fish = byId("fish", f.id); return fish ? `<div class="fishrow">${icon(fish)}<div class="sp"><b>${esc(fish.name)}</b><div class="dim" style="font-size:12px">${f.share}% · ${fish.level} рів.</div></div><b>${money(fish.price)}</b></div>` : ""; }).join("") || `<div class="dim">Склад ще не заповнено.</div>`}
      ${log ? `<p class="note">📒 Улов сім'ї тут: ${num(log.qty)} риб, ${money(log.total)}.</p>` : ""}
      ${s.note ? `<p class="note">ℹ️ ${esc(s.note)}</p>` : ""}
      <p class="note">Координати: ${coordText(s)}</p>
      <div class="row" style="margin-top:12px"><a class="btn btn--red btn--sm" href="#log?spot=${s.id}">+ Записати улов</a><a class="btn btn--sm" href="#spot?id=${s.id}">📊 Статистика</a>${can("elder") ? `<button class="btn btn--sm" id="editSpot">Редагувати</button>` : ""}</div>`;
    $("#back", el).onclick = () => { sel = null; map.redraw({ selected: null }); side(); };
    $("#editSpot", el)?.addEventListener("click", () => editSpot(s, () => { map.redraw(); side(); }, () => { sel = null; map.redraw({ selected: null }); side(); }));
  }

  side();
  if (sel) setTimeout(() => map.focus(sel), 0);
  return () => { root.style.padding = ""; map.destroy(); };
}
