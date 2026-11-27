// Статистика однієї водойми — усе рахується з записів улову сім'ї.
import { getDb, byId, pref } from "../store.js";
import { user, can } from "../auth.js";
import { spotStats, spotMix, rateSpot, LOG_MIX_MIN } from "../calc.js";
import { esc, money, num, icon, waterChip, $, fmtDate } from "../ui.js";
import { editSpot } from "./spots.js";

const PERIODS = [["day", "Сьогодні"], ["week", "Тиждень"], ["month", "Місяць"], ["all", "Усе"]];

export function render(root, params) {
  let period = params.p && PERIODS.some(([k]) => k === params.p) ? params.p : "all";

  function draw() {
    const s = byId("spots", params.id);
    if (!s) { root.innerHTML = `<div class="wrap empty">Такого місця немає. <a href="#spots">До списку місць</a></div>`; return; }
    const st = spotStats(s.id, period);
    const all = period === "all" ? st : spotStats(s.id, "all");
    const me = user();
    const catalog = spotMix(s, 99);
    const catShare = Object.fromEntries(catalog.map((r) => [r.fish.id, r.p]));
    const r = rateSpot(s, Math.max(pref("level", 1), s.level), pref("bph", getDb().settings.defaultBitesPerHour || 30));

    // по днях, 14 днів
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i);
      const from = d.getTime(), to = from + 864e5;
      const list = all.list.filter((c) => c.ts >= from && c.ts < to);
      days.push({ label: d.getDate() + "." + String(d.getMonth() + 1).padStart(2, "0"), v: list.reduce((a, c) => a + c.qty, 0), m: list.reduce((a, c) => a + c.total, 0) });
    }
    const maxDay = Math.max(...days.map((d) => d.v), 1);
    // ids риби: з записів + з каталогу
    const ids = [...new Set([...st.mix.map((m) => m.id), ...catalog.map((c) => c.fish.id)])];
    const mixById = Object.fromEntries(st.mix.map((m) => [m.id, m]));
    const bf = st.biggest && byId("fish", st.biggest.fishId);

    root.innerHTML = `<div class="wrap">
      <a class="crumb" href="#spots">Місця лову</a>
      <div class="row" style="align-items:flex-start">
        <div class="sp"><h1 class="h1" style="margin-bottom:6px">${esc(s.name)}</h1>
          <div class="row">${waterChip(s.water)}<span class="chip">від ${s.level} рів.</span>${s.depth ? `<span class="chip">${esc(s.depth)}</span>` : ""}</div></div>
        <div class="row"><a class="btn btn--red" href="#log?spot=${s.id}">+ Записати улов</a><a class="btn" href="#map?spot=${s.id}">На мапі</a>${can("elder") ? `<button class="btn" id="editSpot">✏️</button>` : ""}</div>
      </div>
      <p class="lead" style="margin-top:12px">Статистика водойми за записами улову сім'ї: що тут реально ловиться, скільки заробляють і хто тут рибалить.</p>

      <div class="seg" id="period" style="margin-bottom:14px">${PERIODS.map(([k, n]) => `<button data-p="${k}" class="${k === period ? "on" : ""}">${n}</button>`).join("")}</div>

      ${st.records ? `<div class="grid g4">
        <div class="stat"><small>Зловлено риби</small><b>${num(st.qty)} шт</b></div>
        <div class="stat"><small>Заробили</small><b class="green">${money(st.total)}</b></div>
        <div class="stat"><small>Середньо за рибу</small><b>${money(st.perFish)}</b></div>
        <div class="stat"><small>Рибалок · записів</small><b>${st.top.length} · ${st.records}</b></div>
        <div class="stat"><small>Днів з уловом</small><b>${st.days}</b></div>
        <div class="stat"><small>Останній улов</small><b>${fmtDate(st.last)}</b></div>
        <div class="stat"><small>Найбільша риба</small><b>${st.biggest?.weight ? `${esc(bf?.name || "")} ${num(st.biggest.weight, 2)} кг` : "—"}</b></div>
        <div class="stat"><small>Оцінка за годину</small><b class="green">${r ? "~" + money(r.perHour) : "—"}</b></div>
      </div>` : `<div class="empty">${period === "all" ? "Тут ще ніхто не записував улов. Перший запис — і з'явиться статистика." : "За цей період записів тут немає."}</div>`}

      <div class="grid g-main" style="margin-top:14px">
        <div class="card">
          <div class="h2">Що тут ловиться</div>
          <p class="dim" style="margin-top:-6px;font-size:12px">«За записами» — частка від усієї риби, яку сім'я записала тут${period === "all" ? "" : " за обраний період"}. «Каталог» — як заповнили старші.
            ${all.qty >= LOG_MIX_MIN ? `<br>✅ Записів достатньо (${num(all.qty)} риб) — «Де клює» рахує це місце за реальним складом.` : `<br>Ще ${num(LOG_MIX_MIN - all.qty)} риб у записах — і «Де клює» рахуватиме місце за реальним складом, а не за каталогом.`}</p>
          ${ids.length ? `<div class="tbl-wrap" style="border:0"><table class="tbl" style="min-width:560px"><thead><tr><th>Риба</th><th>Зловлено</th><th>За записами</th><th>Каталог</th><th>Сер. ціна</th><th>Рекорд</th></tr></thead><tbody>
            ${ids.map((id) => { const f = byId("fish", id), m = mixById[id]; return `<tr>
              <td><div class="row" style="flex-wrap:nowrap">${icon(f)} ${esc(f?.name || id)}</div></td>
              <td class="num">${m ? num(m.qty) : `<span class="dim">0</span>`}</td>
              <td><div class="share"><i style="width:${m ? m.share : 0}%"></i><span>${m ? num(m.share, 1) + "%" : "—"}</span></div></td>
              <td class="num dim">${catShare[id] != null ? num(catShare[id]) + "%" : "—"}</td>
              <td class="num">${m ? money(m.avg) : `<span class="dim">${money(f?.price)}</span>`}</td>
              <td class="num">${m?.biggest ? num(m.biggest, 2) + " кг" : "—"}</td></tr>`; }).join("")}
          </tbody></table></div>` : `<div class="dim">Склад ще не відомий.</div>`}
        </div>
        <div class="card">
          <div class="h2">Улов по днях (шт, 14 днів)</div>
          <div class="bars">${days.map((d) => `<div title="${num(d.v)} шт · ${money(d.m)}"><i style="height:${(d.v / maxDay) * 100}%"></i><span>${d.label}</span></div>`).join("")}</div>
          <div class="h2" style="margin-top:14px">Хто тут ловить</div>
          ${st.top.slice(0, 8).map((p, i) => `<div class="row" style="padding:4px 0${p.userId === me?.id ? ";color:#fff;font-weight:700" : ""}"><span class="dim" style="width:18px">${i + 1}</span><span class="sp">${esc(p.name || "—")}</span><span class="dim">${num(p.qty)} шт</span><b class="num" style="width:90px;text-align:right">${money(p.total)}</b></div>`).join("") || `<div class="dim">Поки нікого.</div>`}
        </div>
      </div>

      <div class="card" style="margin-top:14px">
        <div class="h2">Останні записи тут</div>
        ${st.list.length ? `<div class="tbl-wrap" style="border:0"><table class="tbl" style="min-width:560px"><thead><tr><th>Коли</th><th>Хто</th><th>Риба</th><th>К-сть</th><th>Сума</th></tr></thead><tbody>
          ${st.list.slice().sort((a, b) => b.ts - a.ts).slice(0, 30).map((c) => { const f = byId("fish", c.fishId); return `<tr><td class="dim">${fmtDate(c.ts)}</td><td>${esc(c.userName || "—")}</td><td><div class="row" style="flex-wrap:nowrap">${icon(f)} ${esc(f?.name || c.fishId)}${c.weight ? ` <span class="chip">${num(c.weight, 2)} кг</span>` : ""}</div>${c.note ? `<div class="dim" style="font-size:12px">${esc(c.note)}</div>` : ""}</td><td class="num">${c.qty}</td><td class="num"><b>${money(c.total)}</b></td></tr>`; }).join("")}
        </tbody></table></div>` : `<div class="empty">Записів немає.</div>`}
      </div>
    </div>`;

    $("#period", root).onclick = (e) => { const b = e.target.closest("[data-p]"); if (!b) return; period = b.dataset.p; draw(); };
    $("#editSpot", root)?.addEventListener("click", () => editSpot(s, draw, () => (location.hash = "#spots")));
  }
  draw();
}
