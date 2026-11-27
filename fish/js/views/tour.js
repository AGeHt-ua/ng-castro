import { getDb, upsert, remove, byId } from "../store.js";
import { can, user } from "../auth.js";
import { tourStatus, tourResults } from "../calc.js";
import { esc, money, num, icon, modal, formData, toast, $, timeLeft, fmtDate, toLocalInput, options } from "../ui.js";

const METRICS = { total: "Найбільший заробіток", count: "Найбільше риб", biggest: "Найбільша риба (вага)" };
const ST = { live: ["live", "Іде зараз"], soon: ["soon", "Скоро"], done: ["done", "Завершено"] };

function editTour(t, onDone) {
  const db = getDb();
  const isNew = !t.id;
  modal({
    title: isNew ? "Новий турнір" : t.title,
    wide: true,
    body: `<div class="grid g2">
      <label class="f">Назва<input class="input" name="title" required value="${esc(t.title || "")}" placeholder="Нічна риболовля CASTRO"></label>
      <label class="f">Умова перемоги<select class="input" name="metric">${Object.entries(METRICS).map(([k, v]) => `<option value="${k}" ${t.metric === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="f">Початок<input class="input" type="datetime-local" name="start" required value="${toLocalInput(t.start || Date.now() + 36e5)}"></label>
      <label class="f">Кінець<input class="input" type="datetime-local" name="end" required value="${toLocalInput(t.end || Date.now() + 3 * 36e5)}"></label>
      <label class="f">Місце (необов'язково)<select class="input" name="spotId"><option value="">Будь-де</option>${options(db.spots, t.spotId)}</select></label>
      <label class="f">Приз<input class="input" name="prize" value="${esc(t.prize || "")}" placeholder="$50 000 з казни сім'ї"></label>
    </div>
    <label class="f" style="margin-top:10px">Опис / правила<textarea class="input" name="desc" rows="2">${esc(t.desc || "")}</textarea></label>
    <div class="h2" style="margin-top:12px">Яка риба зараховується (порожньо — будь-яка)</div>
    <div class="row">${db.fish.map((f) => `<label class="chip" style="cursor:pointer"><input type="checkbox" name="fishIds" value="${f.id}" ${(t.fishIds || []).includes(f.id) ? "checked" : ""}> ${esc(f.icon || "")} ${esc(f.name)}</label>`).join("")}</div>`,
    onOk: (form) => {
      const d = formData(form);
      const start = new Date(d.start).getTime(), end = new Date(d.end).getTime();
      if (!(end > start)) { toast("Кінець має бути пізніше за початок", false); return false; }
      upsert("tours", { ...t, ...d, start, end, fishIds: d.fishIds || [], spotId: d.spotId || null, createdBy: t.createdBy || user().name });
      toast("Турнір збережено"); onDone();
    },
    onDelete: isNew ? null : () => { remove("tours", t.id); onDone(); },
  });
}

export function render(root) {
  let timer;
  const draw = () => {
    const db = getDb();
    const order = { live: 0, soon: 1, done: 2 };
    const list = db.tours.slice().sort((a, b) => order[tourStatus(a)] - order[tourStatus(b)] || a.start - b.start);
    root.innerHTML = `<div class="wrap">
      <a class="crumb" href="#fish">Каталог</a>
      <div class="row"><h1 class="h1 sp">Турніри</h1>${can("elder") ? `<button class="btn btn--red" id="add">+ Новий турнір</button>` : ""}</div>
      <p class="lead">Сімейні змагання. Результати рахуються автоматично з «Мого улову» за час турніру — не забувайте записувати.</p>
      ${list.length ? `<div class="grid g3">${list.map((t) => {
        const st = tourStatus(t); const res = tourResults(t).slice(0, 3);
        const val = (r) => t.metric === "count" ? `${num(r.qty)} шт` : t.metric === "biggest" ? `${num(r.biggest, 2)} кг` : money(r.total);
        return `<div class="card tour ${st === "live" ? "card--hi" : ""}">
          <div class="tour__head"><span class="chip chip--${ST[st][0]}">${ST[st][1]}</span><span class="sp"></span><span class="dim">${st === "live" ? "ще " + timeLeft(t.end - Date.now()) : st === "soon" ? "через " + timeLeft(t.start - Date.now()) : fmtDate(t.end)}</span></div>
          <div class="tour__title">${esc(t.title)}</div>
          ${t.fishIds?.length ? `<div class="row" style="gap:4px">${t.fishIds.map((id) => icon(byId("fish", id))).join("")}</div>` : ""}
          <div class="kv"><span>Умова</span><b>${METRICS[t.metric] || METRICS.total}</b><span>Місце</span><b>${esc(byId("spots", t.spotId)?.name || "Будь-де")}</b><span>Час</span><b>${fmtDate(t.start)} – ${fmtDate(t.end)}</b>${t.prize ? `<span>Приз</span><b class="gold">${esc(t.prize)}</b>` : ""}</div>
          ${t.desc ? `<div class="dim" style="font-size:13px">${esc(t.desc)}</div>` : ""}
          <div class="podium">${res.length ? res.map((r, i) => `<div>${["🥇", "🥈", "🥉"][i]} <b class="sp">${esc(r.name)}</b><span class="num">${val(r)}</span></div>`).join("") : `<div class="dim">${st === "soon" ? "Ще не почався" : "Ще немає результатів"}</div>`}</div>
          ${can("elder") ? `<button class="btn btn--sm" data-edit="${t.id}">✏️ Редагувати</button>` : ""}
        </div>`;
      }).join("")}</div>` : `<div class="empty">Турнірів поки немає.${can("elder") ? " Створіть перший кнопкою вгорі." : " Старші сім'ї створюють їх тут."}</div>`}
    </div>`;
    $("#add", root)?.addEventListener("click", () => editTour({ metric: "total" }, draw));
    root.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => editTour(byId("tours", b.dataset.edit), draw));
  };
  draw();
  timer = setInterval(draw, 60000);
  return () => clearInterval(timer);
}
