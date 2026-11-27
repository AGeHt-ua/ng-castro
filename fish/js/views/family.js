import { getDb, byId } from "../store.js";
import { user, roleOf, ROLE_NAMES } from "../auth.js";
import { catchesIn, leaderboard } from "../calc.js";
import { statsBlock } from "./log.js";
import { esc, money, num, avatar, $ } from "../ui.js";

const MEDAL = ["🥇", "🥈", "🥉"];

export function render(root) {
  let period = "week", metric = "total";
  root.innerHTML = `<div class="wrap">
    <a class="crumb" href="#log">Облік</a>
    <h1 class="h1">Рейтинг сім'ї</h1>
    <p class="lead">Хто з CASTRO наловив найбільше. Рахується з записів «Мій улов».</p>
    <div class="row" style="margin-bottom:14px">
      <div class="seg" id="period"><button data-p="day">Сьогодні</button><button data-p="week" class="on">Тиждень</button><button data-p="month">Місяць</button><button data-p="all">Увесь час</button></div>
      <div class="seg" id="metric"><button data-m="total" class="on">Заробіток</button><button data-m="count">Кількість</button><button data-m="biggest">Найбільша риба</button></div>
    </div>
    <div class="grid g-main"><div class="card" id="board"></div><div class="card" id="sum"></div></div>
  </div>`;
  const seg = (id, key, fn) => $(id, root).addEventListener("click", (e) => { const b = e.target.closest(`[data-${key}]`); if (!b) return; fn(b.dataset[key]); $(id, root).querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); draw(); });
  seg("#period", "p", (v) => (period = v));
  seg("#metric", "m", (v) => (metric = v));

  function draw() {
    const db = getDb(); const me = user();
    const list = catchesIn(period);
    const rows = leaderboard(list, metric);
    const val = (r) => metric === "count" ? `${num(r.qty)} шт` : metric === "biggest" ? (r.biggest ? `${num(r.biggest, 2)} кг ${esc(byId("fish", r.biggestFish)?.name || "")}` : "—") : money(r.total);
    $("#board", root).innerHTML = rows.length ? rows.map((r, i) => {
      const m = db.members?.[r.userId] || { name: r.name };
      const rl = roleOf(r.userId);
      return `<div class="fishrow" style="${r.userId === me.id ? "border-color:rgba(224,24,45,.45)" : ""}"><span class="ico" style="font-size:${i < 3 ? 22 : 14}px">${MEDAL[i] || i + 1}</span>${avatar({ name: m.name, avatar: m.avatar }, 32)}<div class="sp"><b>${esc(m.name || r.name)}</b> <span class="role role--${rl}">${ROLE_NAMES[rl]}</span><div class="dim" style="font-size:12px">${num(r.qty)} риб · ${money(r.total)}</div></div><b class="num">${val(r)}</b></div>`;
    }).join("") : `<div class="empty">За цей період ще ніхто нічого не записав.</div>`;
    const st = statsBlock(list);
    $("#sum", root).innerHTML = `<div class="h2">Сім'я разом</div>
      <div class="grid g2"><div class="stat"><small>Заробіток</small><b class="green">${money(st.total)}</b></div><div class="stat"><small>Риб спіймано</small><b>${num(st.qty)}</b></div><div class="stat"><small>Рибалок</small><b>${rows.length}</b></div><div class="stat"><small>Середнє на рибалку</small><b>${money(rows.length ? st.total / rows.length : 0)}</b></div></div>
      <div class="bars">${st.days.map((d) => `<div title="${money(d.v)}"><i style="height:${(d.v / st.max) * 100}%"></i><span>${d.label}</span></div>`).join("")}</div>`;
  }
  draw();
}
