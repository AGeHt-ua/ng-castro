import { getDb, upsert, remove, byId } from "../store.js";
import { can } from "../auth.js";
import { realPrice } from "../calc.js";
import { esc, money, num, icon, waterChip, rarityChip, modal, formData, toast, $, RARITY } from "../ui.js";

export function editFish(fish, onDone) {
  const db = getDb();
  const isNew = !fish.id;
  modal({
    title: isNew ? "Нова риба" : "Редагування: " + fish.name,
    wide: true,
    body: `<div class="grid g3">
      <label class="f">Назва<input class="input" name="name" required value="${esc(fish.name || "")}"></label>
      <label class="f">Іконка (емодзі)<input class="input" name="icon" value="${esc(fish.icon || "🐟")}"></label>
      <label class="f">Картинка (URL, необов'язково)<input class="input" name="img" value="${esc(fish.img || "")}" placeholder="./img/fish/roach.webp"></label>
      <label class="f">Вода<select class="input" name="water"><option value="fresh" ${fish.water !== "salt" ? "selected" : ""}>Прісна</option><option value="salt" ${fish.water === "salt" ? "selected" : ""}>Солона</option></select></label>
      <label class="f">Рівень<input class="input" type="number" min="1" name="level" value="${fish.level || 1}"></label>
      <label class="f">Рідкісність<select class="input" name="rarity">${Object.entries(RARITY).map(([k, v]) => `<option value="${k}" ${fish.rarity === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="f">Ціна продажу, $<input class="input" type="number" min="0" name="price" value="${fish.price ?? ""}"></label>
      <label class="f">Вага від, кг<input class="input" type="number" step="0.01" name="wMin" value="${fish.wMin ?? ""}"></label>
      <label class="f">Вага до, кг<input class="input" type="number" step="0.01" name="wMax" value="${fish.wMax ?? ""}"></label>
      <label class="f">Глибина від, м<input class="input" type="number" step="0.1" name="dMin" value="${fish.dMin ?? ""}"></label>
      <label class="f">Глибина до, м<input class="input" type="number" step="0.1" name="dMax" value="${fish.dMax ?? ""}"></label>
    </div>
    <div class="h2" style="margin-top:14px">Наживка</div>
    <div class="row">${db.baits.map((b) => `<label class="chip" style="cursor:pointer"><input type="checkbox" name="baits" value="${b.id}" ${(fish.baits || []).includes(b.id) ? "checked" : ""}> ${esc(b.icon)} ${esc(b.name)}</label>`).join("")}</div>`,
    onOk: (form) => {
      const d = formData(form);
      upsert("fish", { ...fish, ...d, baits: d.baits || [] });
      toast(isNew ? "Рибу додано" : "Збережено");
      onDone?.();
    },
    onDelete: isNew ? null : () => { remove("fish", fish.id); toast("Видалено"); onDone?.(); },
  });
}

export function render(root, params) {
  let q = params.q || "", water = "all", sort = "level", dir = 1;
  root.innerHTML = `<div class="wrap">
    <a class="crumb" href="#fish">Каталог</a>
    <div class="row"><h1 class="h1 sp">Риба</h1>${can("elder") ? `<button class="btn btn--red" id="add">+ Додати рибу</button>` : ""}</div>
    <p class="lead">Уся риба: де живе, з якого рівня, вага, глибина, ціна і на що бере. «Ціна сім'ї» — середня з журналу улову.</p>
    <div class="row" style="margin-bottom:12px">
      <input class="input sp" id="q" placeholder="Пошук риби…" style="max-width:420px">
      <div class="seg" id="water"><button data-w="all" class="on">Усі</button><button data-w="fresh">Прісна</button><button data-w="salt">Солона</button></div>
    </div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr>
      <th data-sort="level">Рів.</th><th data-sort="name">Риба</th><th>Вода</th><th data-sort="wMax">Вага, кг</th><th data-sort="dMax">Глибина, м</th><th>Наживка</th><th data-sort="price">Ціна</th><th>Ціна сім'ї</th><th></th>
    </tr></thead><tbody id="rows"></tbody></table></div>
    <p class="note">Цифри стартового каталогу — приклад. Старші виправляють їх кнопкою ✏️.</p>
  </div>`;
  const qEl = $("#q", root); qEl.value = q;
  qEl.addEventListener("input", () => { q = qEl.value; draw(); });
  $("#water", root).addEventListener("click", (e) => { const b = e.target.closest("[data-w]"); if (!b) return; water = b.dataset.w; $("#water", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); draw(); });
  root.querySelector("thead").addEventListener("click", (e) => { const th = e.target.closest("[data-sort]"); if (!th) return; dir = sort === th.dataset.sort ? -dir : 1; sort = th.dataset.sort; draw(); });
  $("#add", root)?.addEventListener("click", () => editFish({ water: "fresh", level: 1, rarity: "common", icon: "🐟" }, draw));

  function draw() {
    const db = getDb();
    const s = q.trim().toLowerCase();
    const list = db.fish.filter((f) => (water === "all" || f.water === water) && (!s || f.name.toLowerCase().includes(s)))
      .sort((a, b) => (typeof a[sort] === "string" ? a[sort].localeCompare(b[sort]) : (a[sort] || 0) - (b[sort] || 0)) * dir);
    $("#rows", root).innerHTML = list.map((f) => {
      const rp = realPrice(f.id);
      return `<tr>
        <td><b>${f.level}</b></td>
        <td><div class="row" style="flex-wrap:nowrap">${icon(f)}<div><b>${esc(f.name)}</b><div>${rarityChip(f.rarity)}</div></div></div></td>
        <td>${waterChip(f.water)}</td>
        <td class="num">${num(f.wMin, 2)}–${num(f.wMax, 2)}</td>
        <td class="num">${num(f.dMin, 1)}–${num(f.dMax, 1)}</td>
        <td>${(f.baits || []).map((b) => byId("baits", b)).filter(Boolean).map((b) => `<span class="chip">${esc(b.icon)} ${esc(b.name)}</span>`).join(" ")}</td>
        <td class="num"><b>${money(f.price)}</b></td>
        <td class="num">${rp !== f.price ? `<span class="${rp >= f.price ? "green" : "red"}">${money(rp)}</span>` : `<span class="dim">—</span>`}</td>
        <td>${can("elder") ? `<button class="btn btn--sm" data-edit="${f.id}">✏️</button>` : ""}</td></tr>`;
    }).join("") || `<tr><td colspan="9" class="dim" style="text-align:center;padding:30px">Нічого не знайдено</td></tr>`;
    root.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => editFish(byId("fish", b.dataset.edit), draw));
  }
  draw();
}
