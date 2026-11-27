import { getDb, setSettings, setRole, exportJson, importJson, resetCatalog, clearCatches, addCatches, errorText } from "../store.js";
import { user, roleOf, ROLE_NAMES, IS_LOCAL } from "../auth.js";
import { esc, avatar, toast, $ } from "../ui.js";
import { mountMap, MAP_STYLES } from "../map.js";
import { SEED } from "../seed.js";

export function render(root) {
  let mini = null;
  const busy = async (btn, fn, okText) => {
    btn.disabled = true;
    try { await fn(); if (okText) toast(okText); } catch (e) { toast(errorText(e.code || e.message), false); }
    btn.disabled = false;
  };

  const draw = () => {
    mini?.destroy(); mini = null;
    const db = getDb(); const me = user();
    const members = Object.entries(db.members || {});
    const c = db.settings.mapCalib || {};
    root.innerHTML = `<div class="wrap">
      <a class="crumb" href="#admin">Адмінка</a>
      <h1 class="h1">Адмінка</h1>
      <p class="lead">Ролі, карта GTA 5, налаштування й резервні копії. ${IS_LOCAL ? "Зараз локальний режим — дані в цьому браузері." : "Дані зберігаються в спільній базі сім'ї."}</p>
      <div class="grid g2">
        <div class="card"><div class="h2">Ролі</div>
          <p class="dim" style="margin-top:-6px">Старші редагують каталог, мапу й турніри. Лідер — ще й цю сторінку.</p>
          ${members.map(([id, m]) => { const r = roleOf(id); return `<div class="fishrow">${avatar(m, 30)}<div class="sp"><b>${esc(m.name)}</b><div class="dim" style="font-size:12px">${esc(id)}</div></div>
            <select class="input" data-role="${esc(id)}" style="width:130px" ${id === me.id ? "disabled title='Свою роль змінити не можна'" : ""}>${Object.entries(ROLE_NAMES).map(([k, v]) => `<option value="${k}" ${r === k ? "selected" : ""}>${v}</option>`).join("")}</select></div>`; }).join("") || `<div class="dim">Ще ніхто не заходив.</div>`}
          <p class="note">Список поповнюється, коли член сім'ї вперше відкриває сайт.</p>
        </div>
        <form class="card" id="set"><div class="h2">Налаштування</div>
          <div class="grid">
            <label class="f">Типовий темп, клювань/год<input class="input" type="number" min="1" name="defaultBitesPerHour" value="${db.settings.defaultBitesPerHour}"></label>
            <label class="f">Максимальний рівень рибалки<input class="input" type="number" min="1" max="50" name="maxLevel" value="${db.settings.maxLevel}"></label>
          </div>
          <div class="row" style="margin-top:12px"><button class="btn btn--red">Зберегти</button></div>
        </form>
      </div>

      <form class="card" id="mapForm" style="margin-top:14px"><div class="h2">Карта GTA 5</div>
        <div class="grid g-main">
          <div>
            <label class="f">Стиль карти для всіх (кожен може перемкнути собі на сторінці «Карта»)<select class="input" name="mapStyle">${Object.entries(MAP_STYLES).map(([k, v]) => `<option value="${k}" ${db.settings.mapStyle === k ? "selected" : ""}>${v.name}</option>`).join("")}</select></label>
            <label class="f" style="margin-top:10px">Власна картинка карти (необов'язково)<input class="input" name="mapImage" value="${esc(db.settings.mapImage)}" placeholder="порожньо — вбудована карта GTA 5"></label>
            <p class="note" style="margin-top:6px">Порожнє поле — вбудовані карти GTA 5 (темна мінікарта та «Дороги»), уже відкалібровані. Свою картинку вказуйте, тільки якщо хочете зовсім інший вигляд — тоді відкалібруйте її нижче.</p>
            <div class="h2" style="margin-top:14px">Калібрування за ігровими координатами</div>
            <p class="dim" style="margin-top:-6px">Оберіть дві віддалені впізнавані точки (напр. край пірсу Del Perro і маяк Paleto). Натисніть «A», клікніть точку на мапі праворуч і впишіть її ігрові X/Y (з гри чи з /coords на сервері). Те саме для «B».</p>
            <div class="grid g2" style="margin-top:8px">
              ${["a", "b"].map((k) => `<div class="stat"><div class="row"><b>Точка ${k.toUpperCase()}</b><span class="sp"></span><button type="button" class="btn btn--sm" data-pick="${k}">Вибрати на мапі</button></div>
                <div class="dim" style="font-size:12px;margin:6px 0" id="pct_${k}">${c[k + "x"] != null ? `${c[k + "x"]}%, ${c[k + "y"]}%` : "не вибрано"}</div>
                <input type="hidden" name="${k}x" value="${c[k + "x"] ?? ""}"><input type="hidden" name="${k}y" value="${c[k + "y"] ?? ""}">
                <div class="grid g2"><input class="input" type="number" name="${k}X" placeholder="X у грі" value="${c[k + "X"] ?? ""}"><input class="input" type="number" name="${k}Y" placeholder="Y у грі" value="${c[k + "Y"] ?? ""}"></div></div>`).join("")}
            </div>
            <div class="row" style="margin-top:12px"><button class="btn btn--red">Зберегти карту</button><button type="button" class="btn btn--ghost" id="noCalib">Стандартна карта й калібрування</button><span class="dim" id="pickHint" style="font-size:12px"></span></div>
          </div>
          <div id="calibMap"></div>
        </div>
      </form>

      <div class="grid g2" style="margin-top:14px">
        <div class="card"><div class="h2">Резервна копія</div>
          <div class="row"><button class="btn" id="exp">⬇ Експорт JSON</button><label class="btn">⬆ Імпорт каталогу<input type="file" id="imp" accept=".json,application/json" hidden></label></div>
          <p class="note">Експорт містить каталог, турніри й улов. Імпорт замінює каталог і турніри (улов не чіпає).</p>
        </div>
        <div class="card"><div class="h2">Обережно</div>
          <div class="row"><button class="btn" id="demo">Додати демо-улов</button><button class="btn" id="clr">Очистити весь улов</button><button class="btn" id="rst">Скинути каталог до стартового</button></div>
          <p class="note">«Скинути каталог» повертає рибу, снасті й місця до прикладу, але зберігає улов, турніри й ролі.</p>
        </div>
      </div></div>`;

    root.querySelectorAll("[data-role]").forEach((s) => s.onchange = () => { setRole(s.dataset.role, s.value); toast("Роль змінено"); });
    $("#set", root).onsubmit = (e) => {
      e.preventDefault(); const f = e.target;
      setSettings({ defaultBitesPerHour: +f.defaultBitesPerHour.value || 30, maxLevel: +f.maxLevel.value || 15 });
      toast("Збережено");
    };

    // --- карта й калібрування ---
    const mf = $("#mapForm", root);
    let picking = null;
    mini = mountMap($("#calibMap", root), {
      height: "380px", labels: false, editable: true,
      onPlace: (p) => {
        if (!picking) { $("#pickHint", root).textContent = "Спершу натисніть «Вибрати на мапі» біля точки A або B"; return; }
        mf[picking + "x"].value = p.x; mf[picking + "y"].value = p.y;
        $("#pct_" + picking, root).textContent = `${p.x}%, ${p.y}% — тепер впишіть ігрові X/Y`;
        mf[picking + "X"].focus();
        picking = null; $("#pickHint", root).textContent = "";
      },
    });
    mf.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => { picking = b.dataset.pick; $("#pickHint", root).textContent = `Клікніть точку ${picking.toUpperCase()} на мапі →`; });
    mf.onsubmit = (e) => {
      e.preventDefault();
      const n = (k) => (mf[k].value === "" ? null : Number(mf[k].value));
      const keys = ["ax", "ay", "aX", "aY", "bx", "by", "bX", "bY"];
      const vals = Object.fromEntries(keys.map((k) => [k, n(k)]));
      const any = keys.some((k) => vals[k] != null), all = keys.every((k) => vals[k] != null);
      if (any && !all) { toast("Заповніть обидві точки повністю або скиньте калібрування", false); return; }
      if (all && (vals.ax === vals.bx || vals.ay === vals.by)) { toast("Точки A і B мають відрізнятися і по горизонталі, і по вертикалі", false); return; }
      setSettings({ mapStyle: mf.mapStyle.value, mapImage: mf.mapImage.value.trim(), mapCalib: all ? vals : SEED.settings.mapCalib }).then(() => draw());
      toast("Карту збережено");
    };
    $("#noCalib", root).onclick = () => { setSettings({ mapStyle: "dark", mapImage: "", mapCalib: SEED.settings.mapCalib }).then(() => draw()); toast("Повернуто стандартну карту GTA 5"); };

    // --- копії й небезпечні дії ---
    $("#exp", root).onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([exportJson()], { type: "application/json" }));
      a.download = `castro-fishing-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    };
    $("#imp", root).onchange = (e) => {
      const file = e.target.files[0]; if (!file) return;
      busy(e.target.parentElement, async () => { await importJson(await file.text()); draw(); }, "Каталог імпортовано");
    };
    $("#clr", root).onclick = (e) => { if (confirm("Видалити ВЕСЬ улов усіх членів сім'ї? Це не можна скасувати.")) busy(e.target, clearCatches, "Улов очищено"); };
    $("#rst", root).onclick = (e) => { if (confirm("Скинути рибу, снасті й місця до стартових?")) busy(e.target, async () => { await resetCatalog(); draw(); }, "Каталог скинуто"); };
    $("#demo", root).onclick = (e) => {
      const users = Object.keys(db.members || {}); if (!users.length) return;
      const out = [];
      const pick = (a) => a[Math.floor(Math.random() * a.length)];
      const demoRig = (f) => {
        const r = {}; for (const t of ["rod", "reel", "line", "hook", "weight"]) { const g = db.gear.filter((x) => x.type === t && x.level <= Math.max(f.level, 1) + 2); if (g.length) r[t] = pick(g).id; }
        if (f.baits?.length) r.bait = pick(f.baits); return r;
      };
      for (let i = 0; i < 40; i++) {
        const spot = db.spots[Math.floor(Math.random() * db.spots.length)];
        const f = db.fish.find((x) => x.id === spot?.fish?.[Math.floor(Math.random() * spot.fish.length)]?.id); if (!f) continue;
        const qty = 1 + Math.floor(Math.random() * 8);
        out.push({ userId: users[Math.floor(Math.random() * users.length)], fishId: f.id, spotId: spot.id, qty, total: Math.round(f.price * qty * (0.85 + Math.random() * 0.3)), weight: +(f.wMin + Math.random() * (f.wMax - f.wMin)).toFixed(2), rig: demoRig(f), ts: Date.now() - Math.floor(Math.random() * 12 * 864e5) });
      }
      busy(e.target, () => addCatches(out), `Додано ${out.length} демо-записів`);
    };
  };
  draw();
  return () => mini?.destroy();
}
