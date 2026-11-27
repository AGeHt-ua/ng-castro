import { getDb, upsert, remove, byId } from "../store.js";
import { can } from "../auth.js";
import { esc, money, modal, formData, toast, $, GEAR_TYPES } from "../ui.js";

function editGear(g, onDone) {
  const isNew = !g.id;
  modal({
    title: isNew ? "Нова снасть" : g.name,
    body: `<div class="grid g2">
      <label class="f">Назва<input class="input" name="name" required value="${esc(g.name || "")}"></label>
      <label class="f">Тип<select class="input" name="type">${Object.entries(GEAR_TYPES).map(([k, v]) => `<option value="${k}" ${g.type === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="f">Рівень<input class="input" type="number" min="1" name="level" value="${g.level || 1}"></label>
      <label class="f">Ціна, $<input class="input" type="number" min="0" name="price" value="${g.price ?? ""}"></label>
      <label class="f">Сила (1–5)<input class="input" type="number" min="1" max="5" name="power" value="${g.power || 1}"></label>
      <label class="f">Де купити<input class="input" name="shop" value="${esc(g.shop || "")}"></label>
    </div>`,
    onOk: (f) => { upsert("gear", { ...g, ...formData(f) }); toast("Збережено"); onDone(); },
    onDelete: isNew ? null : () => { remove("gear", g.id); onDone(); },
  });
}

function editBait(b, onDone) {
  const isNew = !b.id;
  modal({
    title: isNew ? "Нова наживка" : b.name,
    body: `<div class="grid g3">
      <label class="f">Назва<input class="input" name="name" required value="${esc(b.name || "")}"></label>
      <label class="f">Іконка<input class="input" name="icon" value="${esc(b.icon || "🪱")}"></label>
      <label class="f">Ціна, $<input class="input" type="number" min="0" name="price" value="${b.price ?? ""}"></label>
    </div>`,
    onOk: (f) => { upsert("baits", { ...b, ...formData(f) }); toast("Збережено"); onDone(); },
    onDelete: isNew ? null : () => { remove("baits", b.id); onDone(); },
  });
}

export function render(root) {
  const draw = () => {
    const db = getDb();
    const ed = can("elder");
    root.innerHTML = `<div class="wrap">
      <a class="crumb" href="#fish">Каталог</a>
      <div class="row"><h1 class="h1 sp">Снасті та наживка</h1>${ed ? `<button class="btn" id="addBait">+ Наживка</button><button class="btn btn--red" id="addGear">+ Снасть</button>` : ""}</div>
      <p class="lead">Що купувати на кожному рівні і скільки це коштує.</p>
      <div class="grid g3">
      ${Object.entries(GEAR_TYPES).map(([type, title]) => `<div class="card"><div class="h2">${title}</div>
        ${db.gear.filter((g) => g.type === type).sort((a, b) => a.level - b.level).map((g) => `<div class="fishrow"><span class="ico">${g.level}</span><div class="sp"><b>${esc(g.name)}</b><div class="dim" style="font-size:12px">з ${g.level} рів.${g.shop ? " · " + esc(g.shop) : ""}</div></div><b class="num">${money(g.price)}</b>${ed ? `<button class="btn btn--sm btn--ghost" data-g="${g.id}">✏️</button>` : ""}</div>`).join("") || `<div class="dim">Порожньо</div>`}
      </div>`).join("")}
      <div class="card"><div class="h2">Наживка</div>
        ${db.baits.map((b) => `<div class="fishrow"><span class="ico">${esc(b.icon)}</span><div class="sp"><b>${esc(b.name)}</b><div class="dim" style="font-size:12px">${db.fish.filter((f) => (f.baits || []).includes(b.id)).map((f) => esc(f.name)).join(", ") || "—"}</div></div><b class="num">${money(b.price)}</b>${ed ? `<button class="btn btn--sm btn--ghost" data-b="${b.id}">✏️</button>` : ""}</div>`).join("")}
      </div></div></div>`;
    $("#addGear", root)?.addEventListener("click", () => editGear({ type: "rod", level: 1, power: 1 }, draw));
    $("#addBait", root)?.addEventListener("click", () => editBait({}, draw));
    root.querySelectorAll("[data-g]").forEach((x) => x.onclick = () => editGear(byId("gear", x.dataset.g), draw));
    root.querySelectorAll("[data-b]").forEach((x) => x.onclick = () => editBait(byId("baits", x.dataset.b), draw));
  };
  draw();
}
