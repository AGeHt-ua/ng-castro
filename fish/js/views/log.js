// Мої записи: історія власного улову (записувати — через «На рибалку» на водоймі).
import { getDb, remove, byId } from "../store.js";
import { user } from "../auth.js";
import { catchesIn, rigText } from "../calc.js";
import { esc, money, num, icon, $, fmtDate } from "../ui.js";

export function render(root) {
  const me = user();
  let period = "week";

  root.innerHTML = `<div class="wrap">
    <h1 class="h1">Мої записи</h1>
    <p class="lead">Ваш улов з усіх водойм. Новий запис — на карті: оберіть водойму → «🎣 На рибалку».</p>
    <div class="grid g4" id="kpi" style="margin-bottom:14px"></div>
    <div class="card">
      <div class="row" style="margin-bottom:10px"><div class="h2 sp" style="margin:0">Історія</div>
        <div class="seg" id="period"><button data-p="day">Сьогодні</button><button data-p="week" class="on">Тиждень</button><button data-p="month">Місяць</button><button data-p="all">Усе</button></div></div>
      <div id="hist"></div>
    </div>
  </div>`;

  $("#period", root).addEventListener("click", (e) => {
    const b = e.target.closest("[data-p]"); if (!b) return;
    period = b.dataset.p; $("#period", root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); draw();
  });

  function draw() {
    const sumOf = (l) => l.reduce((s, c) => s + c.total, 0);
    const all = catchesIn("all", me.id);
    const spots = new Set(all.map((c) => c.spotId).filter(Boolean)).size;
    $("#kpi", root).innerHTML = `<div class="stat"><small>Сьогодні</small><b class="green">${money(sumOf(catchesIn("day", me.id)))}</b></div>
      <div class="stat"><small>Тиждень</small><b>${money(sumOf(catchesIn("week", me.id)))}</b></div>
      <div class="stat"><small>Усього риб</small><b>${num(all.reduce((s, c) => s + c.qty, 0))}</b></div>
      <div class="stat"><small>Водойм</small><b>${spots}</b></div>`;
    const list = catchesIn(period, me.id).sort((a, b) => b.ts - a.ts);
    $("#hist", root).innerHTML = list.length ? `<div class="tbl-wrap" style="border:0"><table class="tbl" style="min-width:640px"><thead><tr><th>Коли</th><th>Риба</th><th>Водойма</th><th>К-сть</th><th>Сума</th><th></th></tr></thead><tbody>
      ${list.map((c) => { const f = byId("fish", c.fishId), s = byId("spots", c.spotId); return `<tr><td class="dim">${fmtDate(c.ts)}</td>
        <td><div class="row" style="flex-wrap:nowrap">${icon(f)} ${esc(f?.name || c.fishId)}${c.weight ? ` <span class="chip">${num(c.weight, 2)} кг</span>` : ""}</div>${c.rig?.bait || c.rig?.rod ? `<div class="dim" style="font-size:12px">🎣 ${esc(rigText(c.rig))}</div>` : ""}</td>
        <td>${s ? `<a href="#map?w=${s.id}">${esc(s.name)}</a>` : `<span class="dim">—</span>`}</td><td class="num">${c.qty}</td><td class="num"><b>${money(c.total)}</b></td>
        <td><button class="btn btn--sm btn--ghost" data-del="${c.id}" title="Видалити">🗑</button></td></tr>`; }).join("")}
      </tbody></table></div>` : `<div class="empty">За цей період записів немає.</div>`;
    root.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => { if (confirm("Видалити запис?")) { remove("catches", b.dataset.del); draw(); } });
  }
  draw();
}
