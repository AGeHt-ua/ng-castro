import { getDb, upsert, remove, byId } from "../store.js";
import { can } from "../auth.js";
import { esc, money, num, waterChip, modal, formData, toast, $, fmtDate } from "../ui.js";
import { spotsSummary } from "../calc.js";
import { calib, toWorld, fromWorld } from "../map.js";

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9а-яіїєґ]+/gi, "-").replace(/^-|-$/g, "").slice(0, 30) || null;

export function editSpot(spot, onSaved, onDeleted) {
  const db = getDb();
  const isNew = !spot.id;
  const world = calib() ? toWorld({ x: spot.x ?? 50, y: spot.y ?? 50 }) : null;
  const fishRows = (s) => db.fish.map((f) => {
    const cur = (s.fish || []).find((x) => x.id === f.id);
    return `<label class="row" style="gap:8px;padding:3px 0"><span style="width:150px">${esc(f.icon || "")} ${esc(f.name)} <span class="dim">(${f.level})</span></span>
      <input class="input num" type="number" min="0" max="100" name="share_${f.id}" value="${cur ? cur.share : ""}" placeholder="0" style="width:80px"> %</label>`;
  }).join("");
  modal({
    title: isNew ? "Нове місце лову" : "Редагування: " + spot.name,
    wide: true,
    body: `<div class="grid g2">
      <label class="f">Назва<input class="input" name="name" required value="${esc(spot.name || "")}"></label>
      <label class="f">Вода<select class="input" name="water"><option value="fresh" ${spot.water === "fresh" ? "selected" : ""}>Прісна</option><option value="salt" ${spot.water === "salt" ? "selected" : ""}>Солона (море)</option></select></label>
      <label class="f">З якого рівня<input class="input" type="number" min="1" max="99" name="level" value="${spot.level || 1}"></label>
      <label class="f">Глибини (текст)<input class="input" name="depth" value="${esc(spot.depth || "")}" placeholder="0–20 м"></label>
      ${world ? `<label class="f">Ігрова X<input class="input" type="number" name="gX" value="${world.X}"></label>
      <label class="f">Ігрова Y<input class="input" type="number" name="gY" value="${world.Y}"></label>` : `<label class="f">X, % мапи<input class="input" type="number" step="0.1" name="x" value="${spot.x ?? 50}"></label>
      <label class="f">Y, % мапи<input class="input" type="number" step="0.1" name="y" value="${spot.y ?? 50}"></label>`}
      <label class="f">Розмір кола<input class="input" type="number" min="1" max="20" name="r" value="${spot.r || 4}"></label>
      <label class="f">Примітка<input class="input" name="note" value="${esc(spot.note || "")}" placeholder="ліцензія, човен…"></label>
    </div>
    <div class="h2" style="margin-top:14px">Склад улову (частка клювань, %)</div>
    <div class="grid g2" style="gap:0 14px">${fishRows(spot)}</div>
    <p class="note">Сума не обов'язково 100 — частки перераховуються автоматично.</p>`,
    onOk: (form) => {
      const d = formData(form);
      const fish = db.fish.map((f) => ({ id: f.id, share: Number(d["share_" + f.id]) || 0 })).filter((x) => x.share > 0);
      const pos = world ? fromWorld({ X: d.gX ?? world.X, Y: d.gY ?? world.Y }) : { x: d.x, y: d.y };
      const item = { ...spot, name: d.name, water: d.water, level: d.level || 1, depth: d.depth, x: pos.x, y: pos.y, r: d.r || 4, note: d.note, fish };
      if (isNew) { const id = slug(d.name); item.id = id && !byId("spots", id) ? id : undefined; }
      const saved = upsert("spots", item);
      toast(isNew ? "Місце додано" : "Збережено");
      onSaved?.(saved);
    },
    onDelete: isNew ? null : () => { remove("spots", spot.id); toast("Місце видалено"); onDeleted?.(); },
  });
}

const PERIODS = [["day", "Сьогодні"], ["week", "Тиждень"], ["month", "Місяць"], ["all", "Усе"]];
const SORTS = [["catch", "За уловом"], ["money", "За заробітком"], ["level", "За рівнем"]];

export function render(root) {
  let period = "all", sort = "catch";
  const draw = () => {
    const db = getDb();
    const sum = spotsSummary(period);
    const empty = { records: 0, qty: 0, total: 0, perFish: 0, people: 0, last: 0, topFish: [] };
    const rows = db.spots.map((s) => ({ s, st: sum.get(s.id) || empty }));
    rows.sort((a, b) => sort === "level" ? a.s.level - b.s.level || a.s.name.localeCompare(b.s.name)
      : sort === "money" ? b.st.total - a.st.total || a.s.level - b.s.level
      : b.st.qty - a.st.qty || a.s.level - b.s.level);
    const totQty = [...sum.values()].reduce((a, r) => a + r.qty, 0);
    const totMoney = [...sum.values()].reduce((a, r) => a + r.total, 0);
    const noSpot = sum.get("");
    const active = rows.filter((r) => r.st.records).length;
    root.innerHTML = `<div class="wrap">
      <a class="crumb" href="#fish">Каталог</a>
      <div class="row"><h1 class="h1 sp">Місця лову</h1>${can("elder") ? `<button class="btn btn--red" id="add">+ Додати місце</button>` : ""}</div>
      <p class="lead">Статистика водойм рахується із записів «Мого улову» всієї сім'ї: що реально ловиться, скільки заробляють і хто там рибалить. Натисніть на водойму — відкриється повна статистика.</p>
      <div class="row" style="margin-bottom:12px">
        <div class="seg" id="period">${PERIODS.map(([k, n]) => `<button data-p="${k}" class="${k === period ? "on" : ""}">${n}</button>`).join("")}</div>
        <div class="seg" id="sort">${SORTS.map(([k, n]) => `<button data-s="${k}" class="${k === sort ? "on" : ""}">${n}</button>`).join("")}</div>
      </div>
      <div class="grid g4" style="margin-bottom:12px">
        <div class="stat"><small>Зловлено риби</small><b>${num(totQty)} шт</b></div>
        <div class="stat"><small>Заробили</small><b class="green">${money(totMoney)}</b></div>
        <div class="stat"><small>Водойм з уловом</small><b>${active} з ${rows.length}</b></div>
        <div class="stat"><small>Записів без місця</small><b>${noSpot ? num(noSpot.records) : 0}</b></div>
      </div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Місце</th><th>Вода</th><th>Рівень</th><th>Що ловиться</th><th>Улов сім'ї</th><th>За рибу</th><th>Рибалок</th><th>Останній</th><th></th></tr></thead><tbody>
      ${rows.map(({ s, st }) => `<tr class="click" data-go="${s.id}">
        <td><a href="#spot?id=${s.id}"><b>${esc(s.name)}</b></a>${s.note ? `<div class="dim" style="font-size:12px">${esc(s.note)}</div>` : ""}</td>
        <td>${waterChip(s.water)}</td><td>${s.level}+</td>
        <td>${st.topFish.length
          ? st.topFish.map((f) => { const x = byId("fish", f.id); return `<span class="chip">${esc(x?.icon || "")} ${esc(x?.name || f.id)} ${num(f.share)}%</span>`; }).join(" ")
          : `<span class="dim" title="За каталогом — записів ще немає">${(s.fish || []).map((f) => byId("fish", f.id)?.name).filter(Boolean).slice(0, 3).map(esc).join(", ") || "—"}</span>`}</td>
        <td class="num">${st.qty ? `<b>${num(st.qty)} шт</b><div class="green" style="font-size:12px">${money(st.total)}</div>` : `<span class="dim">—</span>`}</td>
        <td class="num">${st.qty ? money(st.perFish) : `<span class="dim">—</span>`}</td>
        <td class="num">${st.people || `<span class="dim">—</span>`}</td>
        <td class="dim" style="white-space:nowrap;font-size:12px">${st.last ? fmtDate(st.last) : "—"}</td>
        <td style="white-space:nowrap"><a class="btn btn--sm" href="#map?spot=${s.id}">Мапа</a> ${can("elder") ? `<button class="btn btn--sm" data-edit="${s.id}">✏️</button>` : ""}</td></tr>`).join("")}
      </tbody></table></div>
      ${noSpot ? `<p class="note">ℹ️ ${num(noSpot.records)} записів (${num(noSpot.qty)} риб) без вказаного місця — вони не потрапляють у статистику водойм. Обирайте «Місце» під час запису улову.</p>` : ""}
    </div>`;
    $("#period", root).onclick = (e) => { const b = e.target.closest("[data-p]"); if (b) { period = b.dataset.p; draw(); } };
    $("#sort", root).onclick = (e) => { const b = e.target.closest("[data-s]"); if (b) { sort = b.dataset.s; draw(); } };
    $("#add", root)?.addEventListener("click", () => editSpot({ water: "fresh", level: 1, x: 50, y: 50, r: 4, fish: [] }, draw));
    root.querySelectorAll("[data-edit]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); editSpot(byId("spots", b.dataset.edit), draw, draw); });
    root.querySelectorAll("tr[data-go]").forEach((tr) => tr.onclick = (e) => { if (!e.target.closest("a,button")) location.hash = "#spot?id=" + tr.dataset.go; });
  };
  draw();
}
