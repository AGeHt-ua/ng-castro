import { getDb, pref, setPref } from "../store.js";
import { bestSpots, gearFor, activeTour, tourStatus } from "../calc.js";
import { esc, money, num, icon, waterChip, $, timeLeft, GEAR_TYPES } from "../ui.js";
import { mountMap } from "../map.js";

export function render(root) {
  const db = getDb();
  let level = pref("level", 1);
  let bph = pref("bph", db.settings.defaultBitesPerHour);
  let mini = null;

  root.innerHTML = `<div class="wrap">
    <a class="crumb" href="#now">Порадник</a>
    <h1 class="h1">Де зараз клює</h1>
    <p class="lead">Оберіть рівень — покажемо найвигідніше місце, глибину й наживку за даними каталогу сім'ї. Коли в «Моєму улові» набереться статистика, ціни підставляються реальні.</p>
    <div class="card" style="margin-bottom:14px">
      <div class="levels" id="levels"></div>
      <div class="row" style="margin-top:14px">
        <label class="row muted" style="gap:8px">Клювань за годину <input class="input num" id="bph" type="number" min="1" max="200" style="width:80px"></label>
        <span class="sp"></span><span class="dim" style="font-size:12px">Типовий темп ${db.settings.defaultBitesPerHour}/год — змініть під себе</span>
      </div>
    </div>
    <div id="out"></div>
  </div>`;

  const lv = $("#levels", root);
  lv.innerHTML = Array.from({ length: db.settings.maxLevel }, (_, i) => `<button class="lvl" data-l="${i + 1}">${i + 1}</button>`).join("");
  lv.addEventListener("click", (e) => { const b = e.target.closest("[data-l]"); if (!b) return; level = +b.dataset.l; setPref("level", level); draw(); });
  const bphEl = $("#bph", root); bphEl.value = bph;
  bphEl.addEventListener("change", () => { bph = Math.max(1, +bphEl.value || 30); setPref("bph", bph); draw(); });

  function draw() {
    lv.querySelectorAll(".lvl").forEach((b) => b.classList.toggle("on", +b.dataset.l === level));
    const list = bestSpots(level, bph);
    const out = $("#out", root);
    mini?.destroy(); mini = null;
    if (!list.length) { out.innerHTML = `<div class="empty">Для ${level} рівня ще немає місць у каталозі. Старші можуть додати їх у «Каталог → Місця лову».</div>`; return; }
    const best = list[0];
    const gear = gearFor(level);
    const t = activeTour();
    out.innerHTML = `
      <div class="grid g-main">
        <div class="card card--hi">
          <div class="eyebrow">Найкраще місце для ${level} рівня</div>
          <div class="row" style="align-items:flex-start">
            <div class="sp"><div class="big">${esc(best.spot.name)}</div><div class="row" style="margin-top:6px">${waterChip(best.spot.water)}<span class="chip">від ${best.spot.level} рів.</span>${best.spot.depth ? `<span class="chip">${esc(best.spot.depth)}</span>` : ""}</div></div>
            <div style="text-align:right"><div class="dim" style="font-size:12px">за годину</div><div class="huge green">~${money(best.perHour)}</div><div class="dim" style="font-size:12px">~${money(best.perBite)} за клювання</div></div>
          </div>
          <div class="grid g4" style="margin-top:16px">
            <div class="stat"><small>Глибина гачка</small><b>${num(best.dMin, 1)}–${num(best.dMax, 1)} м</b></div>
            <div class="stat"><small>Наживка</small><b>${best.bait ? esc(best.bait.icon + " " + best.bait.name) : "—"}</b></div>
            <div class="stat"><small>Гачок</small><b>${esc(gear.hook?.name || "—")}</b></div>
            <div class="stat"><small>Вудка</small><b>${esc(gear.rod?.name || "—")}</b></div>
          </div>
          <div class="row" style="margin-top:14px">
            <a class="btn btn--red" href="#builder?level=${level}">Зібрати снасть →</a>
            <a class="btn" href="#map?spot=${best.spot.id}">Показати на мапі</a>
            <a class="btn btn--ghost" href="#log?spot=${best.spot.id}">+ Записати улов</a>
            <a class="btn btn--ghost" href="#spot?id=${best.spot.id}">📊 Статистика водойми</a>
          </div>
          ${best.spot.note ? `<p class="note">ℹ️ ${esc(best.spot.note)}</p>` : ""}
          ${best.fromLog ? `<p class="note">📒 Сім'я вже зловила тут ${num(best.fromLog.qty)} риб на ${money(best.fromLog.total)} (в середньому ${money(best.fromLog.perFish)} за рибу, ${best.fromLog.people} гравців).</p>` : ""}
        </div>
        <div class="card">
          <div class="h2">Що клює${best.mixSource === "log" ? ` <span class="chip" title="Частки взято з записів улову сім'ї">за записами</span>` : ""}</div>
          ${best.mix.map((r) => `<div class="fishrow">${icon(r.fish)}<div class="sp"><b>${esc(r.fish.name)}</b><div class="dim" style="font-size:12px">${num(r.p)}% клювань · ${r.fish.level} рів.</div></div><b class="num">${money(r.fish.price)}</b></div>`).join("")}
          <div class="h2" style="margin-top:16px">Комплект для ${level} рівня</div>
          ${Object.entries(GEAR_TYPES).map(([k, n]) => `<div class="row" style="justify-content:space-between;padding:4px 0"><span class="dim">${n}</span><span>${esc(gear[k]?.name || "—")}</span></div>`).join("")}
        </div>
      </div>
      <div class="grid g-main" style="margin-top:14px">
        <div class="card">
          <div class="h2">Інші вигідні місця</div>
          ${list.slice(1, 8).map((r, i) => `<a class="fishrow" style="text-decoration:none" href="#map?spot=${r.spot.id}"><span class="ico">${i + 2}</span><div class="sp"><b>${esc(r.spot.name)}</b><div class="dim" style="font-size:12px">${r.mix.slice(0, 3).map((m) => esc(m.fish.name)).join(", ")} · наживка: ${esc(r.bait?.name || "—")}</div></div><b class="green num">~${money(r.perHour)}/год</b></a>`).join("") || `<div class="dim">Інших місць для цього рівня немає.</div>`}
          ${t ? `<a class="fishrow" href="#tour" style="margin-top:12px;text-decoration:none;border-color:rgba(47,191,113,.35)"><span class="ico">🏁</span><div class="sp"><div class="eyebrow" style="margin:0">${tourStatus(t) === "live" ? "Турнір іде зараз" : "Скоро турнір"}</div><b>${esc(t.title)}</b></div><span class="green">${tourStatus(t) === "live" ? "ще " + timeLeft(t.end - Date.now()) : "через " + timeLeft(t.start - Date.now())}</span></a>` : ""}
        </div>
        <div class="card"><div class="row" style="margin-bottom:10px"><div class="h2" style="margin:0">Тактична міні-мапа</div><span class="sp"></span><a class="btn btn--sm" href="#map?spot=${best.spot.id}">На мапу</a></div><div id="mini"></div></div>
      </div>
      <p class="note">Оцінка = частка клювань × ціна риби × ваш темп. Коли на водоймі записано ≥20 риб, частки беруться з записів сім'ї. Це орієнтир, а не гарантія: точний вибір риби робить сервер. Неточні цифри? Скажіть старшим — вони виправлять каталог.</p>`;
    mini = mountMap($("#mini", out), { height: "300px", selected: best.spot.id, labels: true, filter: (s) => s.level <= level, onSelect: (id) => (location.hash = "#map?spot=" + id) });
    setTimeout(() => mini?.focus(best.spot.id, 2.2), 0);
  }
  draw();
  return () => mini?.destroy();
}
