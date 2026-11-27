import { getDb, upsert, remove, byId, pref, setPref } from "../store.js";
import { user, can } from "../auth.js";
import { catchesIn } from "../calc.js";
import { esc, money, num, icon, options, formData, toast, $, fmtDate } from "../ui.js";

export function statsBlock(list) {
  const total = list.reduce((s, c) => s + c.total, 0);
  const qty = list.reduce((s, c) => s + c.qty, 0);
  // по днях за останні 14 днів
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
    const from = d.getTime(), to = from + 864e5;
    days.push({ label: d.getDate() + "." + String(d.getMonth() + 1).padStart(2, "0"), v: list.filter((c) => c.ts >= from && c.ts < to).reduce((s, c) => s + c.total, 0) });
  }
  const max = Math.max(...days.map((d) => d.v), 1);
  const byFish = {};
  list.forEach((c) => { const r = (byFish[c.fishId] ||= { qty: 0, total: 0 }); r.qty += c.qty; r.total += c.total; });
  const top = Object.entries(byFish).sort((a, b) => b[1].total - a[1].total).slice(0, 6);
  return { total, qty, days, max, top };
}

export function render(root, params) {
  const me = user();
  let period = "week";

  root.innerHTML = `<div class="wrap">
    <a class="crumb" href="#log">Облік</a>
    <h1 class="h1">Мій улов</h1>
    <p class="lead">Записуйте, що спіймали й продали — так рахується ваш заробіток, рейтинг сім'ї, турніри та реальні ціни в «Де клює».</p>
    <div class="grid g-main">
      <form class="card" id="form">
        <div class="h2">Записати улов</div>
        <div class="grid g2">
          <label class="f">Риба<select class="input" name="fishId" id="fishSel" required></select></label>
          <label class="f">Місце<select class="input" name="spotId" id="spotSel"><option value="">— не вказано —</option></select></label>
          <label class="f">Кількість<input class="input" type="number" min="1" name="qty" value="1" required></label>
          <label class="f">Сума продажу, $<input class="input" type="number" min="0" name="total" id="totalIn" placeholder="авто за каталогом"></label>
          <label class="f">Найбільша вага, кг (для турнірів)<input class="input" type="number" step="0.01" min="0" name="weight"></label>
          <label class="f">Коментар<input class="input" name="note" maxlength="120"></label>
        </div>
        <div class="row" style="margin-top:12px"><button class="btn btn--red">Записати</button><span class="dim" id="hint" style="font-size:12px"></span></div>
      </form>
      <div class="card" id="stats"></div>
    </div>
    <div class="card" style="margin-top:14px">
      <div class="row" style="margin-bottom:10px"><div class="h2 sp" style="margin:0">Історія</div>
        <div class="seg" id="period"><button data-p="day">Сьогодні</button><button data-p="week" class="on">Тиждень</button><button data-p="month">Місяць</button><button data-p="all">Усе</button></div></div>
      <div id="hist"></div>
    </div>
  </div>`;

  const db = getDb();
  const fishSel = $("#fishSel", root), spotSel = $("#spotSel", root), totalIn = $("#totalIn", root), hint = $("#hint", root);
  fishSel.innerHTML = options(db.fish.slice().sort((a, b) => a.name.localeCompare(b.name)), pref("lastFish", db.fish[0]?.id), (f) => `${f.name} (${f.level} рів.)`);
  spotSel.innerHTML += options(db.spots, params.spot || pref("lastSpot", ""));
  const form = $("#form", root);
  const upd = () => { const f = byId("fish", fishSel.value); const q = +form.qty.value || 1; hint.textContent = f ? `за каталогом: ${money(f.price * q)}` : ""; };
  form.addEventListener("input", upd); upd();

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const d = formData(form);
    const f = byId("fish", d.fishId); if (!f) return;
    const qty = Math.max(1, d.qty || 1);
    upsert("catches", { userId: me.id, userName: me.name, fishId: f.id, spotId: d.spotId || null, qty, total: d.total ?? f.price * qty, weight: d.weight || 0, note: d.note, ts: Date.now() });
    setPref("lastFish", f.id); setPref("lastSpot", d.spotId || "");
    form.qty.value = 1; totalIn.value = ""; form.weight.value = ""; form.note.value = "";
    toast(`Записано: ${f.name} × ${qty}`); upd(); draw();
  });
  $("#period", root).addEventListener("click", (e) => { const b = e.target.closest("[data-p]"); if (!b) return; period = b.dataset.p; $("#period", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); draw(); });

  function draw() {
    const list = catchesIn(period, me.id).sort((a, b) => b.ts - a.ts);
    const st = statsBlock(catchesIn("all", me.id));
    const today = catchesIn("day", me.id).reduce((s, c) => s + c.total, 0);
    const week = catchesIn("week", me.id).reduce((s, c) => s + c.total, 0);
    $("#stats", root).innerHTML = `<div class="h2">Заробіток</div>
      <div class="grid g3"><div class="stat"><small>Сьогодні</small><b class="green">${money(today)}</b></div><div class="stat"><small>Тиждень</small><b>${money(week)}</b></div><div class="stat"><small>Усього</small><b>${money(st.total)}</b></div></div>
      <div class="bars">${st.days.map((d) => `<div title="${money(d.v)}"><i style="height:${(d.v / st.max) * 100}%"></i><span>${d.label}</span></div>`).join("")}</div>
      ${st.top.length ? `<div class="h2" style="margin-top:12px">Найприбутковіша риба</div>${st.top.map(([id, r]) => { const f = byId("fish", id); return `<div class="row" style="padding:3px 0"><span>${esc(f?.icon || "🐟")} ${esc(f?.name || id)}</span><span class="sp"></span><span class="dim">${num(r.qty)} шт</span><b class="num" style="width:90px;text-align:right">${money(r.total)}</b></div>`; }).join("")}` : ""}`;
    $("#hist", root).innerHTML = list.length ? `<div class="tbl-wrap" style="border:0"><table class="tbl" style="min-width:600px"><thead><tr><th>Коли</th><th>Риба</th><th>Місце</th><th>К-сть</th><th>Сума</th><th></th></tr></thead><tbody>
      ${list.map((c) => { const f = byId("fish", c.fishId), s = byId("spots", c.spotId); return `<tr><td class="dim">${fmtDate(c.ts)}</td><td><div class="row" style="flex-wrap:nowrap">${icon(f)} ${esc(f?.name || c.fishId)}${c.weight ? ` <span class="chip">${num(c.weight, 2)} кг</span>` : ""}</div>${c.note ? `<div class="dim" style="font-size:12px">${esc(c.note)}</div>` : ""}</td><td>${esc(s?.name || "—")}</td><td class="num">${c.qty}</td><td class="num"><b>${money(c.total)}</b></td><td><button class="btn btn--sm btn--ghost" data-del="${c.id}" title="Видалити">🗑</button></td></tr>`; }).join("")}
      </tbody></table></div>` : `<div class="empty">За цей період записів немає.</div>`;
    root.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { if (confirm("Видалити запис?")) { remove("catches", b.dataset.del); draw(); } });
  }
  draw();
}
