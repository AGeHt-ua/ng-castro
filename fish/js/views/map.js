// Головна сторінка: карта GTA 5 з водоймами.
//  • клік по водоймі — карта наближається до неї, праворуч статистика (лише з записів улову);
//  • «На рибалку» — оснащуєте вудку на цій водоймі й записуєте улов;
//  • старші малюють водойми олівцем і правлять точки контуру.
import { getDb, upsert, remove, byId, pref, setPref, uid } from "../store.js";
import { user, can } from "../auth.js";
import { spotStats, spotsSummary, RIG_SLOTS, RIG_NAMES, rigItem, rigText } from "../calc.js";
import { esc, money, num, icon, waterChip, options, $, toast, fmtDate } from "../ui.js";
import { mountMap, MAP_STYLES, currentStyle, shapeCenter, hasShape } from "../map.js";

const PERIODS = [["week", "Тиждень"], ["month", "Місяць"], ["all", "Усе"]];

export function render(root, params) {
  let sel = params.w || params.spot || null;
  let mode = sel ? (params.fish && pref("session", null)?.spotId === sel ? "fish" : "spot") : "list";
  let water = "all", period = "all", q = "";
  let edit = null; // { id, isNew, shape, mode, name, water, desc, note }

  root.style.padding = "0";
  root.innerHTML = `<div class="map-page">
    <div class="map-wrap">
      <div id="mapEl"></div>
      <div class="map__filters">
        <div class="seg" id="water"><button data-w="all" class="on">Усі</button><button data-w="fresh">Прісні</button><button data-w="salt">Море</button></div>
        ${getDb().settings.mapImage ? "" : `<div class="seg" id="style">${Object.entries(MAP_STYLES).map(([k, v]) => `<button data-st="${k}" class="${currentStyle() === v ? "on" : ""}">${v.name}</button>`).join("")}</div>`}
      </div>
      <div class="map__drawbar hidden" id="drawbar"></div>
    </div>
    <aside class="panel" id="side"></aside>
  </div>`;

  const filter = () => (water === "all" ? null : (s) => s.water === water || (edit && s.id === edit.id));
  const map = mountMap($("#mapEl", root), {
    selected: sel, dimOthers: true, labels: true,
    onSelect: (id) => { if (!edit) open(id); },
  });

  // ---- навігація ----
  function setHash() {
    const h = sel ? `#map?w=${sel}${mode === "fish" ? "&fish=1" : ""}` : "#map";
    if (location.hash !== h) history.replaceState(null, "", h);
  }
  function open(id, m = "spot") {
    sel = id; mode = m;
    map.redraw({ selected: id, edit: null, filter: filter() });
    map.focus(id, 3, true);
    setHash(); side();
  }
  function back() {
    sel = null; mode = "list"; edit = null;
    map.redraw({ selected: null, edit: null, filter: filter() });
    map.fit(); setHash(); drawbar(); side();
  }

  $("#water", root).addEventListener("click", (e) => {
    const b = e.target.closest("[data-w]"); if (!b) return;
    water = b.dataset.w;
    $("#water", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    map.redraw({ filter: filter() }); if (mode === "list") side();
  });
  $("#style", root)?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-st]"); if (!b) return;
    setPref("mapStyle", b.dataset.st);
    $("#style", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    map.redraw({ restyle: true });
    if (sel) map.focus(sel);
  });

  // ---- панель ----
  function side() {
    const el = $("#side", root);
    el.scrollTop = 0;
    if (edit) return sideEdit(el);
    const s = sel && byId("spots", sel);
    if (!s) return sideList(el);
    if (mode === "fish") return sideFish(el, s);
    return sideSpot(el, s);
  }

  // список водойм
  function sideList(el) {
    const db = getDb();
    const sum = spotsSummary("all");
    const list = db.spots.filter((s) => (water === "all" || s.water === water) && (!q || s.name.toLowerCase().includes(q)))
      .sort((a, b) => (sum.get(b.id)?.qty || 0) - (sum.get(a.id)?.qty || 0) || a.name.localeCompare(b.name));
    const ses = pref("session", null), sesSpot = ses && byId("spots", ses.spotId);
    el.innerHTML = `<div class="panel__head"><div class="eyebrow">CASTRO Fishing</div><div class="big">Водойми</div>
        <p class="dim" style="margin:4px 0 0">Оберіть водойму на карті — побачите, яка риба там ловиться, на що й на які вудки. Уся статистика — із записів сім'ї.</p></div>
      ${sesSpot ? `<button class="fishing-now" id="resume"><span>🎣</span><div class="sp"><small>Ви на рибалці</small><b>${esc(sesSpot.name)}</b></div><span>Продовжити →</span></button>` : ""}
      <input class="input" id="q" placeholder="Пошук водойми…" value="${esc(q)}" style="margin:12px 0">
      <div class="wlist">${list.map((s) => { const st = sum.get(s.id); const top = st?.topFish?.slice(0, 3).map((f) => byId("fish", f.id)?.name).filter(Boolean) || [];
        return `<button class="wcard ${s.water}" data-go="${s.id}"><span class="wcard__sw"></span><div class="sp"><b>${esc(s.name)}</b>
          <div class="dim" style="font-size:12px">${s.water === "salt" ? "Море" : "Прісна"}${top.length ? " · " + esc(top.join(", ")) : " · ще немає записів"}</div></div>
          <div class="wcard__n">${st ? `<b>${num(st.qty)}</b><small>риб</small>` : `<small class="dim">—</small>`}</div></button>`; }).join("") || `<div class="empty">Водойм не знайдено.</div>`}</div>
      ${can("elder") ? `<button class="btn btn--red" id="add" style="width:100%;margin-top:12px">✏️ Намалювати нову водойму</button>` : ""}
      <p class="note">Коліщатко — масштаб, перетягування — рух карти.</p>`;
    const qi = $("#q", el);
    qi.oninput = () => { q = qi.value.trim().toLowerCase(); const pos = qi.selectionStart; side(); const n = $("#q", root); n.focus(); n.setSelectionRange(pos, pos); };
    el.querySelectorAll("[data-go]").forEach((n) => n.onclick = () => open(n.dataset.go));
    $("#resume", el)?.addEventListener("click", () => open(ses.spotId, "fish"));
    $("#add", el)?.addEventListener("click", () => startEdit(null));
  }

  // сторінка водойми
  function sideSpot(el, s) {
    const st = spotStats(s.id, period);
    const me = user();
    const kit = st.byKit[0];
    el.innerHTML = `<button class="btn btn--sm btn--ghost" id="back">← Усі водойми</button>
      <div class="panel__head" style="margin-top:10px">
        <div class="row" style="align-items:flex-start"><div class="sp"><div class="big">${esc(s.name)}</div>
          <div class="row" style="margin-top:6px">${waterChip(s.water)}${s.note ? `<span class="chip">${esc(s.note)}</span>` : ""}</div></div>
          ${can("elder") ? `<button class="btn btn--sm" id="editSpot" title="Редагувати водойму">✏️</button>` : ""}</div>
        ${s.desc ? `<p class="muted" style="margin:10px 0 0;white-space:pre-line">${esc(s.desc)}</p>` : ""}
      </div>
      <button class="btn btn--red btn--big" id="goFish">🎣 На рибалку</button>

      <div class="seg" id="period" style="margin:16px 0 12px">${PERIODS.map(([k, n]) => `<button data-p="${k}" class="${k === period ? "on" : ""}">${n}</button>`).join("")}</div>
      ${st.records ? `<div class="grid g2">
          <div class="stat"><small>Зловлено</small><b>${num(st.qty)} риб</b></div>
          <div class="stat"><small>Заробили</small><b class="green">${money(st.total)}</b></div>
          <div class="stat"><small>За рибу в середньому</small><b>${money(st.perFish)}</b></div>
          <div class="stat"><small>Рибалок · записів</small><b>${st.top.length} · ${st.records}</b></div>
        </div>

        <div class="h2 sec">🐟 Яка риба водиться</div>
        ${st.mix.map((m) => { const f = byId("fish", m.id), b = rigItem("bait", m.topBait); return `<div class="fishrow">${icon(f)}<div class="sp"><b>${esc(f?.name || m.id)}</b>
          <div class="share"><i style="width:${m.share}%"></i><span>${num(m.share, 1)}% · ${num(m.qty)} шт</span></div>
          <div class="dim" style="font-size:12px;margin-top:3px">${b ? `найчастіше на ${esc(b.icon || "")} ${esc(b.name)} · ` : ""}${m.biggest ? `рекорд ${num(m.biggest, 2)} кг · ` : ""}сер. ${money(m.avg)}</div></div></div>`; }).join("")}

        ${kit ? `<div class="h2 sec">🏆 Найуловистіший комплект</div>
          <div class="kit">${RIG_SLOTS.map((k) => { const it = rigItem(k, kit.rig[k]); return `<div><small>${RIG_NAMES[k]}</small><b>${esc(it ? (k === "bait" ? (it.icon || "") + " " : "") + it.name : "—")}</b></div>`; }).join("")}
            <p class="dim" style="grid-column:1/-1;margin:4px 0 0;font-size:12px">${num(kit.qty)} риб (${num(kit.share)}% улову з комплектом) · ${money(kit.perFish)} за рибу</p></div>
          <button class="btn btn--sm" id="useKit" style="margin-top:8px">Оснастити так само</button>` : ""}

        <div class="h2 sec">🪱 На що клює</div>
        ${st.byBait.length ? st.byBait.map((b) => { const it = rigItem("bait", b.id); return `<div class="barrow"><span class="sp">${esc(it?.icon || "🪱")} ${esc(it?.name || b.id)}<small class="dim"> · ${b.topFish.map(([fid]) => esc(byId("fish", fid)?.name || fid)).join(", ")}</small></span><b>${num(b.qty)}</b><div class="share"><i style="width:${b.share}%"></i><span>${num(b.share, 1)}%</span></div></div>`; }).join("") : `<div class="dim">Ще немає записів із наживкою.</div>`}

        <div class="h2 sec">🎣 Якими вудками</div>
        ${st.byRod.length ? st.byRod.map((b) => { const it = rigItem("rod", b.id); return `<div class="barrow"><span class="sp">${esc(it?.name || b.id)}<small class="dim"> · ${money(b.perFish)}/риба</small></span><b>${num(b.qty)}</b><div class="share"><i style="width:${b.share}%"></i><span>${num(b.share, 1)}%</span></div></div>`; }).join("") : `<div class="dim">Ще немає даних.</div>`}

        <div class="h2 sec">👥 Хто тут ловить</div>
        ${st.top.slice(0, 8).map((p, i) => `<div class="row" style="padding:4px 0${p.userId === me?.id ? ";color:#fff;font-weight:700" : ""}"><span class="dim" style="width:18px">${i + 1}</span><span class="sp">${esc(p.name || "—")}</span><span class="dim">${num(p.qty)} шт</span><b class="num" style="width:80px;text-align:right">${money(p.total)}</b></div>`).join("")}

        <div class="h2 sec">🕒 Останні записи</div>
        ${st.list.slice().sort((a, b) => b.ts - a.ts).slice(0, 12).map((c) => catchRow(c, true)).join("")}`
      : `<div class="empty" style="margin-top:6px">${period === "all" ? "Тут ще ніхто не рибалив. Натисніть «На рибалку» — ваші записи сформують статистику: яка риба тут водиться, на що й на які вудки клює." : "За цей період записів немає."}</div>`}`;
    $("#back", el).onclick = back;
    $("#goFish", el).onclick = () => startFishing(s);
    $("#period", el).onclick = (e) => { const b = e.target.closest("[data-p]"); if (b) { period = b.dataset.p; side(); } };
    $("#editSpot", el)?.addEventListener("click", () => startEdit(s));
    $("#useKit", el)?.addEventListener("click", () => { setPref("rig:" + s.id, { ...kit.rig }); setPref("rig", { ...kit.rig }); startFishing(s); toast("Вудку оснащено як у найуловистішому комплекті"); });
  }

  function catchRow(c, who) {
    const f = byId("fish", c.fishId);
    return `<div class="crow">${icon(f)}<div class="sp"><b>${esc(f?.name || c.fishId)}</b> <span class="dim">× ${c.qty}</span>${c.weight ? ` <span class="chip">${num(c.weight, 2)} кг</span>` : ""}
      <div class="dim" style="font-size:12px">${who ? esc(c.userName || "—") + " · " : ""}${fmtDate(c.ts)}${c.rig?.bait || c.rig?.rod ? " · 🎣 " + esc(rigText(c.rig)) : ""}</div></div><b class="num">${money(c.total)}</b>
      ${!who || c.userId === user()?.id ? `<button class="btn btn--sm btn--ghost" data-del="${c.id}" title="Видалити">🗑</button>` : ""}</div>`;
  }

  // ---- рибалка ----
  function startFishing(s) {
    const ses = pref("session", null);
    if (!ses || ses.spotId !== s.id) setPref("session", { spotId: s.id, start: Date.now() });
    open(s.id, "fish");
  }
  function sideFish(el, s) {
    const db = getDb();
    const ses = pref("session", null) || { spotId: s.id, start: Date.now() };
    const rig = pref("rig:" + s.id, null) || pref("rig", {});
    const me = user();
    const mine = db.catches.filter((c) => c.spotId === s.id && c.userId === me.id && c.ts >= ses.start).sort((a, b) => b.ts - a.ts);
    const here = spotStats(s.id).mix.map((m) => byId("fish", m.id)).filter(Boolean);
    const last = pref("lastFish:" + s.id, here[0]?.id || db.fish[0]?.id);
    const fishList = db.fish.slice().sort((a, b) => a.name.localeCompare(b.name));
    const ready = rig.rod && rig.bait;
    el.innerHTML = `<button class="btn btn--sm btn--ghost" id="back">← До водойми</button>
      <div class="panel__head" style="margin-top:10px"><div class="eyebrow">🎣 Рибалка</div><div class="big">${esc(s.name)}</div>
        <p class="dim" style="margin:4px 0 0">Оснастіть вудку і записуйте кожен улов — так формується статистика водойми.</p></div>

      <div class="h2 sec">1. Оснащення вудки</div>
      <button class="rigcard ${ready ? "ok" : ""}" id="rig3d">
        <span class="rigcard__i">🎣</span>
        <span class="sp"><b>${ready ? esc(rigItem("rod", rig.rod)?.name || "") : "Оснастити вудку"}</b>
          <small>${RIG_SLOTS.filter((k) => k !== "rod").map((k) => { const it = rigItem(k, rig[k]); return it ? esc((k === "bait" ? (it.icon || "") + " " : "") + it.name) : `<span class="red">${RIG_NAMES[k].toLowerCase()} —</span>`; }).join(" · ")}</small></span>
        <span class="rigcard__go">3D →</span>
      </button>
      <details class="rigplain"><summary>Простий вибір зі списку</summary>
      <form class="rig" id="rig">${RIG_SLOTS.map((k) => {
        const list = k === "bait" ? db.baits : db.gear.filter((g) => g.type === k).sort((a, b) => a.level - b.level);
        return `<label class="f">${RIG_NAMES[k]}<select class="input" name="${k}"><option value="">— не обрано —</option>${options(list, rig[k], (x) => `${k === "bait" && x.icon ? x.icon + " " : ""}${x.name}${x.level ? ` · ${x.level} рів.` : ""}`)}</select></label>`;
      }).join("")}</form></details>
      ${ready ? "" : `<p class="note warn">Оберіть хоча б вудку й наживку — без них запис мало що скаже про водойму.</p>`}

      <div class="h2 sec">2. Що зловили</div>
      <form id="catch" class="catchf">
        ${here.length ? `<div class="chips" id="quick">${here.slice(0, 8).map((f) => `<button type="button" class="qf ${f.id === last ? "on" : ""}" data-f="${f.id}">${esc(f.icon || "🐟")} ${esc(f.name)}</button>`).join("")}</div>` : ""}
        <label class="f">Риба<select class="input" name="fishId" required>${options(fishList, last, (f) => `${f.name}${f.level ? ` (${f.level} рів.)` : ""}`)}</select></label>
        <div class="grid g3">
          <label class="f">Кількість<input class="input" type="number" min="1" name="qty" value="1" required></label>
          <label class="f">Вага, кг<input class="input" type="number" step="0.01" min="0" name="weight" placeholder="—"></label>
          <label class="f">Продав за, $<input class="input" type="number" min="0" name="total" placeholder="авто"></label>
        </div>
        <button class="btn btn--red btn--big" style="margin-top:10px">+ Записати улов</button>
      </form>

      <div class="h2 sec">Цей вихід <span class="dim" style="font-weight:400">· з ${fmtDate(ses.start)}</span></div>
      ${mine.length ? `<div class="grid g2" style="margin-bottom:8px"><div class="stat"><small>Риб</small><b>${num(mine.reduce((a, c) => a + c.qty, 0))}</b></div><div class="stat"><small>На суму</small><b class="green">${money(mine.reduce((a, c) => a + c.total, 0))}</b></div></div>
        ${mine.map((c) => catchRow(c, false)).join("")}` : `<div class="dim">Поки нічого. Закинули — чекаємо 🙂</div>`}
      <button class="btn" id="stop" style="width:100%;margin-top:14px">Завершити рибалку</button>`;

    $("#rig3d", el).onclick = async () => {
      const { openRig3D } = await import("../rig3d.js?v=6");
      openRig3D({ spot: s, rig: pref("rig:" + s.id, null) || pref("rig", {}), onSave: (r) => { setPref("rig:" + s.id, r); setPref("rig", r); side(); } });
    };
    const rigForm = $("#rig", el);
    rigForm.onchange = () => {
      const r = {}; for (const k of RIG_SLOTS) if (rigForm[k].value) r[k] = rigForm[k].value;
      setPref("rig:" + s.id, r); setPref("rig", r); side();
    };
    const cf = $("#catch", el);
    $("#quick", el)?.addEventListener("click", (e) => { const b = e.target.closest("[data-f]"); if (!b) return; cf.fishId.value = b.dataset.f; el.querySelectorAll(".qf").forEach((x) => x.classList.toggle("on", x === b)); });
    cf.onsubmit = (e) => {
      e.preventDefault();
      const f = byId("fish", cf.fishId.value); if (!f) return;
      const qty = Math.max(1, +cf.qty.value || 1);
      const total = cf.total.value === "" ? f.price * qty : +cf.total.value;
      upsert("catches", { userId: me.id, userName: me.name, fishId: f.id, spotId: s.id, qty, total, weight: +cf.weight.value || 0, note: "", rig: pref("rig:" + s.id, null) || {}, ts: Date.now() });
      setPref("lastFish:" + s.id, f.id);
      toast(`Записано: ${f.name} × ${qty}`);
      side();
    };
    $("#back", el).onclick = () => open(s.id, "spot");
    $("#stop", el).onclick = () => { setPref("session", null); toast("Рибалку завершено"); open(s.id, "spot"); };
  }

  // ---- малювання / редагування водойми ----
  function startEdit(s) {
    edit = s
      ? { id: s.id, isNew: false, shape: hasShape(s) ? s.shape.map((p) => [...p]) : [], mode: hasShape(s) ? "points" : "pencil", name: s.name, water: s.water, desc: s.desc || "", note: s.note || "" }
      : { id: "new-" + uid(), isNew: true, shape: [], mode: "pencil", name: "", water: "fresh", desc: "", note: "" };
    applyEdit();
    if (s) map.focus(s.id, 3, true);
    side();
  }
  function applyEdit() {
    map.redraw({ selected: edit ? edit.id : sel, filter: filter(), edit: edit ? { id: edit.id, shape: edit.shape, mode: edit.mode, water: edit.water, onChange: (sh) => { edit.shape = sh; if (edit.mode === "pencil") { edit.mode = "points"; applyEdit(); } drawbar(); } } : null });
    drawbar();
  }
  function drawbar() {
    const bar = $("#drawbar", root);
    if (!edit) { bar.classList.add("hidden"); return; }
    bar.classList.remove("hidden");
    bar.innerHTML = `<div class="seg"><button data-m="pencil" class="${edit.mode === "pencil" ? "on" : ""}">✏️ Олівець</button><button data-m="points" class="${edit.mode === "points" ? "on" : ""}" ${edit.shape.length < 3 ? "disabled" : ""}>⬤ Точки</button><button data-m="view" class="${edit.mode === "view" ? "on" : ""}">✋ Рух</button></div>
      <span class="hint">${edit.mode === "pencil" ? "Обведіть берег мишкою, не відпускаючи кнопку. Масштаб — коліщатком." : edit.mode === "points" ? "Тягніть точки; «+» між ними — додати; подвійний клік — прибрати." : "Рухайте карту, щоб краще бачити берег."}</span>
      <span class="dim">${edit.shape.length >= 3 ? edit.shape.length + " точок" : "контур не намальовано"}</span>`;
    bar.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => { edit.mode = b.dataset.m; applyEdit(); });
  }
  function sideEdit(el) {
    el.innerHTML = `<div class="panel__head"><div class="eyebrow">${edit.isNew ? "Нова водойма" : "Редагування"}</div><div class="big">${esc(edit.name || "Без назви")}</div></div>
      <form id="ef" class="catchf">
        <label class="f">Назва<input class="input" name="name" required maxlength="60" value="${esc(edit.name)}" placeholder="Напр. Alamo Sea"></label>
        <label class="f">Вода<select class="input" name="water"><option value="fresh" ${edit.water === "fresh" ? "selected" : ""}>Прісна</option><option value="salt" ${edit.water === "salt" ? "selected" : ""}>Солона (море)</option></select></label>
        <label class="f">Коротка примітка<input class="input" name="note" maxlength="200" value="${esc(edit.note)}" placeholder="ліцензія, тільки з човна…"></label>
        <label class="f">Опис водойми<textarea class="input" name="desc" rows="4" maxlength="1000" placeholder="Що це за місце, як дістатися, особливості…">${esc(edit.desc)}</textarea></label>
        <p class="note">Контур малюйте на карті: «Олівець» — обвести берег, «Точки» — підправити. Склад риби вводити не треба — він складеться із записів улову.</p>
        <div class="row" style="margin-top:10px"><button class="btn btn--red">Зберегти</button><button type="button" class="btn btn--ghost" id="cancel">Скасувати</button><span class="sp"></span>${edit.isNew ? "" : `<button type="button" class="btn btn--ghost red" id="del">Видалити</button>`}</div>
      </form>`;
    const f = $("#ef", el);
    f.oninput = () => { edit.name = f.name.value; edit.note = f.note.value; edit.desc = f.desc.value; };
    f.water.onchange = () => { edit.water = f.water.value; applyEdit(); };
    f.onsubmit = (e) => {
      e.preventDefault();
      if (edit.shape.length < 3) { toast("Спершу обведіть водойму на карті олівцем", false); return; }
      const c = shapeCenter(edit.shape);
      const prev = edit.isNew ? {} : byId("spots", edit.id) || {};
      const item = { ...prev, name: f.name.value.trim(), water: f.water.value, note: f.note.value.trim(), desc: f.desc.value.trim(), shape: edit.shape, x: c.x, y: c.y, level: prev.level || 1 };
      if (edit.isNew) { const slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30); item.id = slug && !byId("spots", slug) ? slug : uid(); }
      else item.id = edit.id;
      const saved = upsert("spots", item);
      toast(edit.isNew ? "Водойму додано" : "Збережено");
      edit = null; drawbar(); open(saved.id);
    };
    $("#cancel", el).onclick = () => { const id = edit.isNew ? null : edit.id; edit = null; drawbar(); if (id) open(id); else back(); };
    $("#del", el)?.addEventListener("click", () => {
      if (!confirm(`Видалити водойму «${edit.name}»? Записи улову залишаться, але без місця.`)) return;
      remove("spots", edit.id); toast("Водойму видалено"); back();
    });
  }

  // видалення своїх записів
  $("#side", root).addEventListener("click", (e) => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    if (confirm("Видалити запис?")) { remove("catches", b.dataset.del); side(); }
  });

  side();
  if (sel) setTimeout(() => map.focus(sel), 0);
  return () => { root.style.padding = ""; map.destroy(); };
}
