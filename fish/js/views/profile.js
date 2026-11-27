import { getDb, byId, pref } from "../store.js";
import { user, role, ROLE_NAMES, IS_LOCAL, devUsers, switchDevUser, roleOf } from "../auth.js";
import { catchesIn, leaderboard } from "../calc.js";
import { esc, money, num, avatar, $ } from "../ui.js";

export function render(root) {
  const me = user(); const r = role();
  const all = catchesIn("all", me.id);
  const total = all.reduce((s, c) => s + c.total, 0);
  const qty = all.reduce((s, c) => s + c.qty, 0);
  const big = all.reduce((m, c) => (c.weight > (m?.weight || 0) ? c : m), null);
  const place = leaderboard(catchesIn("week")).findIndex((x) => x.userId === me.id);
  const spots = Object.entries(all.reduce((m, c) => (c.spotId && (m[c.spotId] = (m[c.spotId] || 0) + c.qty), m), {})).sort((a, b) => b[1] - a[1]);
  const favFish = Object.entries(all.reduce((m, c) => ((m[c.fishId] = (m[c.fishId] || 0) + c.qty), m), {})).sort((a, b) => b[1] - a[1])[0];

  root.innerHTML = `<div class="wrap">
    <a class="crumb" href="#profile">Профіль</a>
    <div class="card card--hi row" style="gap:16px;margin:10px 0 14px">${avatar(me, 64)}<div class="sp"><div class="big">${esc(me.name)}</div><span class="role role--${r}">${ROLE_NAMES[r]}</span> <span class="dim" style="font-size:12px">ID ${esc(me.id)}</span></div>
      <a class="btn btn--red" href="#map">🎣 На карту водойм</a></div>
    <div class="grid g4">
      <div class="stat"><small>Зароблено всього</small><b class="green">${money(total)}</b></div>
      <div class="stat"><small>Риб спіймано</small><b>${num(qty)}</b></div>
      <div class="stat"><small>Місце в рейтингу тижня</small><b>${place >= 0 ? "#" + (place + 1) : "—"}</b></div>
      <div class="stat"><small>Улюблена риба</small><b>${favFish ? esc(byId("fish", favFish[0])?.name || "—") : "—"}</b></div>
      <div class="stat"><small>Найбільша риба</small><b>${big ? `${esc(byId("fish", big.fishId)?.name || "")} ${num(big.weight, 2)} кг` : "—"}</b></div>
      <div class="stat"><small>Водойм, де ловили</small><b>${spots.length}</b></div>
      <div class="stat"><small>Улюблена водойма</small><b>${spots[0] ? esc(byId("spots", spots[0][0])?.name || "—") : "—"}</b></div>
      <div class="stat"><small>Записів</small><b>${num(all.length)}</b></div>
    </div>
    ${IS_LOCAL ? `<div class="card" style="margin-top:14px"><div class="h2">Локальний режим: увійти як…</div>
      <p class="dim" style="margin-top:-6px">На сайті вхід буде через Discord. Тут можна перевірити, що бачить кожна роль.</p>
      <div class="row">${devUsers().map((u) => `<button class="btn ${u.id === me.id ? "btn--red" : ""}" data-u="${u.id}">${esc(u.name)} · ${ROLE_NAMES[roleOf(u.id)]}</button>`).join("")}</div></div>` : ""}
  </div>`;
  root.querySelectorAll("[data-u]").forEach((b) => b.onclick = () => switchDevUser(b.dataset.u));
}
