// Міні-гра «Дуель» (кабінет → вкладка «Ігри»): російська рулетка на гроші з рахунку між двома учасниками сімʼї, наживо.
// Усе вирішує сервер (auth.family-castro.com/contracts/duel/*): тут — виклики, стіл (сірники, барабан, курок) і 3D-показ (duel-scene.js).
// За столом клієнт раз на секунду питає сервер про стан і показує нові кроки; свої ходи надсилає кнопками.
// У демо на localhost (?demo=1) — те саме ядро (duel-core.js) з localStorage; за суперника в демо грає бот.
// playDuel() — відкрити вікно дуелей.
import { createDuelApi, DUEL_MAX_BET, DUEL_FEE_PCT, DUEL_CHAMBERS, DUEL_TURN_MS, DUEL_SPINS } from "/cabinet/duel-core.js?v=20261221g";

const API = "https://auth.family-castro.com";
const SCENE = "/cabinet/game/minigames/duel-scene.js?v=20261223a";
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
const bulletsText = (n) => `${n} ${n === 1 ? "патрон" : n < 5 ? "патрони" : "патронів"}`;
const ERR = {
  insufficient: "Не вистачає грошей на рахунку", bad_amount: `Ставка — ціле число від 1 до ${DUEL_MAX_BET.toLocaleString("uk-UA")}`, bad_bullets: `Патронів — від 1 до ${DUEL_CHAMBERS}`,
  self_duel: "Себе на дуель не викличеш", no_opponent: "Обери суперника зі списку сімʼї", too_many: "У тебе вже забагато відкритих викликів — дочекайся відповіді або скасуй",
  already_handled: "Цей виклик уже закрито", not_your_turn: "Зараз не твій хід", no_spins: "Прокрутки закінчились", busy: "Сервер зайнятий — натисни ще раз", not_found: "Виклик не знайдено", forbidden: "Прийняти може лише той, кого викликали",
  no_access: "Доступ лише для членів сімʼї", unauthorized: "Сесія закінчилась — увійди знову", bot_unreachable: "Бот сімʼї не відповідає — спробуй ще раз", network: "Немає звʼязку з сервером",
};
const errText = (c) => ERR[c] || "Помилка: " + c;

// ---------- транспорт ----------
let call;
if (isDemo) {
  const KEY = "castro.duel.demo.v1";
  const me = { id: "916397417421738034", name: "Dominic Castro" };
  const others = [{ id: "100002", name: "Kevin Castro" }, { id: "100003", name: "Sem Castro" }, { id: "100004", name: "Tony Castro" }];
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
  let s = read(KEY);
  if (!s.duels) s = { ledger: [], duels: { demo1: { id: "demo1", challengerId: "100002", challengerName: "Kevin Castro", opponentId: me.id, opponentName: me.name, amount: 5000, bullets: 2, status: "pending", ts: Date.now() - 600e3 } } };
  const save = () => localStorage.setItem(KEY, JSON.stringify(s));
  const cl = (v) => JSON.parse(JSON.stringify(v));
  const row = (userId, userName, amount, ref, note, ts) => s.ledger.push({ userId, userName, amount, kind: "duel", ref, note, ts });
  // мій баланс у демо = контракти + магазин + решта ігор; в інших грошей завжди вистачає
  const balance = async (uid) => (uid !== me.id ? 1e9 : ["castro.contracts.demo.v3", "castro.shop.demo.v1", "castro.roulette.demo.v1", "castro.blackjack.demo.v1"].flatMap((k) => read(k).ledger || []).concat(s.ledger)
    .filter((l) => l.userId === uid).reduce((a, l) => a + l.amount, 0));
  const store = {
    balance,
    async get(id) { return s.duels[id] ? cl({ ver: 0, ...s.duels[id] }) : null; },
    async list(uid) {
      const all = Object.values(s.duels).filter((d) => d.challengerId === uid || d.opponentId === uid || (!d.opponentId && d.status === "pending")).map((d) => ({ ver: 0, ...d }));
      return cl([...all.filter((d) => d.status === "pending" || d.status === "live").sort((a, b) => b.ts - a.ts), ...all.filter((d) => d.status === "done").sort((a, b) => b.resolvedAt - a.resolvedAt).slice(0, 15)]);
    },
    async pendingCount(uid) { return Object.values(s.duels).filter((d) => d.challengerId === uid && d.status === "pending").length; },
    async create(d) {
      if ((await balance(d.challengerId)) < d.amount) return false;
      row(d.challengerId, d.challengerName, -d.amount, "duel:" + d.id, `Дуель: ставка проти ${d.opponentName}`, d.ts);
      s.duels[d.id] = cl(d); save(); return true;
    },
    async accept(d, ts) {
      const cur = s.duels[d.id];
      if (cur?.status !== "pending" || (cur.opponentId && cur.opponentId !== d.opponentId) || (await balance(d.opponentId)) < d.amount) return false;
      row(d.opponentId, d.opponentName, -d.amount, "duel:" + d.id, `Дуель: ставка проти ${d.challengerName}`, ts);
      Object.assign(cur, { status: "live", opponentId: d.opponentId, opponentName: d.opponentName, live: d.live, ver: 1 }); save(); return true;
    },
    async save(d) {
      const cur = s.duels[d.id];
      if (cur?.status !== "live" || cur.ver !== d.ver) return false;
      Object.assign(cur, { live: d.live, secret: d.secret, ver: d.ver + 1 }); save(); return true;
    },
    async finish(d, x) {
      const cur = s.duels[d.id];
      if (cur?.status !== "live" || cur.ver !== d.ver) return false;
      row(x.winnerId, x.winnerName, x.prize, "duel-win:" + d.id, "Дуель: перемога", x.resolvedAt);
      delete cur.live; delete cur.secret;
      Object.assign(cur, { status: "done", ver: d.ver + 1, ...x }); save(); return true;
    },
    async close(d, status, ts) {
      const cur = s.duels[d.id];
      if (!["pending", "live"].includes(cur?.status) || (cur.ver || 0) !== d.ver) return false;
      for (const [id, name] of [[d.challengerId, d.challengerName], [d.opponentId, d.opponentName]])
        if (s.ledger.some((l) => l.ref === "duel:" + d.id && l.userId === id)) row(id, name, d.amount, "duel-refund:" + d.id, "Дуель: повернення ставки", ts);
      Object.assign(cur, { status, resolvedAt: ts, ver: d.ver + 1 }); save(); return true;
    },
  };
  const handle = createDuelApi(store, { listMembers: async () => [me, ...others] });
  // бот-суперник: приймає виклик, сідає за стіл і ходить із затримкою, як жива людина
  const bot = {};
  const botTick = async (id) => {
    const d = s.duels[id]; if (d?.status !== "live") return;
    const i = d.challengerId === me.id ? 1 : 0, u = { id: i ? d.opponentId : d.challengerId, name: i ? d.opponentName : d.challengerName }, L = d.live;
    await handle("POST", "/contracts/duel/live", { id }, u);
    let act = L.phase === "draw" ? "draw" : L.turn === i ? { spin: "spin", shoot: "pull" }[L.phase] : null;
    const key = L.phase + (L.log?.length || 0);
    if (act === "pull" && L.spins[i] && L.passed >= 2 && bot[id]?.key !== key && Math.random() < 0.6) bot[id] = { key, at: Date.now() + 2500, spin: true };   // коли стає гаряче — бот прокручує барабан
    if (bot[id]?.key === key && bot[id].spin) act = "spin";
    if (!act) return void (bot[id] = null);
    if (bot[id]?.key !== key) bot[id] = { key, at: Date.now() + (act === "draw" ? 6000 : 2500 + Math.random() * 2500) };
    else if (Date.now() > bot[id].at) await handle("POST", "/contracts/duel/act", { id, act, pick: Math.random() < 0.5 ? 0 : 1 }, u);
  };
  call = async (m, p, b) => {
    if (p.endsWith("/live")) await botTick(b.id);
    const { data } = await handle(m, p, b, me);
    if (!data.ok) throw new Error(data.error);
    if (p.endsWith("/challenge")) {                          // демо: суперник сам приймає свіжий виклик
      const d = data.duels.find((x) => x.status === "pending" && x.challengerId === me.id);
      const who = d.opponentId ? { id: d.opponentId, name: d.opponentName } : others[Math.floor(Math.random() * others.length)];   // на відкритий виклик озивається хтось із сімʼї
      setTimeout(async () => { await handle("POST", "/contracts/duel/accept", { id: d.id }, who); load(); }, d.opponentId ? 2500 : 5000);
    }
    return data;
  };
} else {
  call = async (method, path, body) => {
    let r;
    try { r = await fetch(API + path, { method, credentials: "include", cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }); }
    catch { throw new Error("network"); }
    const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
    if (!d.ok) throw new Error(d.error || "server_error");
    return d;
  };
}

// ---------- стан ----------
// shortcut: «переглянуті» дуелі памʼятає лише цей браузер (localStorage); якщо треба між пристроями — зберігати на сервері.
const SEEN_KEY = "castro.duel.seen";
const seen = new Set((() => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || []; } catch { return []; } })());
const markSeen = (id) => { seen.add(id); try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200))); } catch {} };
let S = null, dlg = null, busy = false, playing = null;
const meId = () => S?.me?.id;
const incoming = () => (S?.duels || []).filter((d) => d.status === "pending" && d.challengerId !== meId());   // особисті виклики й чужі відкриті
const outgoing = () => (S?.duels || []).filter((d) => d.status === "pending" && d.challengerId === meId());
const running = () => (S?.duels || []).filter((d) => d.status === "live");
const entered = new Set();                                  // за які столи вже сідали самі (щоб не затягувати назад після «Вийти»)
const finished = () => (S?.duels || []).filter((d) => d.status === "done");
const rival = (d) => (d.challengerId === meId() ? d.opponentName : d.challengerName);

function notify() {
  const n = incoming().length + running().length + finished().filter((d) => !seen.has(d.id)).length;
  for (const b of document.querySelectorAll("[data-duel-badge]")) { b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n); }
}
async function load() {
  try {
    S = await call("GET", "/contracts/duel/state"); notify();
    if (!dlg?.open || playing) return;
    draw();
    const fresh = running().find((d) => !entered.has(d.id));          // суперник прийняв виклик — одразу за стіл
    if (fresh) watch(fresh);
  }
  catch (e) { if (dlg?.open && !S) say(errText(e.message), "bad"); }
}

// ---------- вікно ----------
const $ = (sel) => dlg.querySelector(sel);
const say = (text, tone = "") => { const m = $("[data-msg]"); m.textContent = text; m.dataset.tone = tone; };

function build() {
  dlg = document.createElement("dialog");
  dlg.className = "rl dl";
  dlg.setAttribute("aria-labelledby", "dlTitle");
  dlg.innerHTML = `
    <div class="rl__box">
      <header class="rl__head"><h3 id="dlTitle">Дуель</h3><span class="rl__btns"><button type="button" class="rl__close" data-full aria-label="На весь екран"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button><button type="button" class="rl__close" data-close aria-label="Закрити">✕</button></span></header>
      <div class="dl__stage" data-stage hidden>
        <canvas data-canvas aria-hidden="true"></canvas>
        <span class="dl__name dl__name--a" data-name="0"></span><span class="dl__name dl__name--b" data-name="1"></span>
        <div class="dl__matches" data-matches hidden>
          <button type="button" class="dl__match" data-match="0" aria-label="Лівий сірник"><i></i><small></small></button>
          <button type="button" class="dl__match" data-match="1" aria-label="Правий сірник"><i></i><small></small></button>
        </div>
        <p class="dl__cap" data-cap role="status" aria-live="polite"></p>
        <div class="dl__drum" data-drum hidden><span class="dl__chambers" data-chambers aria-hidden="true"></span><span data-odds></span></div>
        <button type="button" class="ct-btn dl__trigger" data-trigger hidden>Натиснути на курок</button>
        <button type="button" class="ct-btn ct-btn--ghost dl__respin" data-respin hidden>Прокрутити барабан</button>
        <div class="dl__stagebtns">
          <button type="button" class="ct-btn ct-btn--ghost dl__skip" data-view hidden>Вид: збоку</button>
          <button type="button" class="ct-btn ct-btn--ghost dl__skip" data-skip>Вийти</button>
        </div>
      </div>
      <div class="dl__lobby" data-lobby>
        <div class="dl__top">
          <div class="sh-wallet"><span>На рахунку</span><b data-bal>…</b><small>Гроші справжні — ті самі, що за звіти й у магазині.</small></div>
          <p class="rl__msg" data-msg role="status" aria-live="polite">Шукай суперника серед усієї сімʼї або виклич когось особисто.</p>
        </div>
        <form class="rl__form" data-form novalidate>
          <div class="rl__row">
            <label class="rl__field dl__who">Суперник<select name="opponent" required></select></label>
            <label class="rl__field">Ставка, $<input type="number" name="amount" min="1" max="${DUEL_MAX_BET}" step="1" inputmode="numeric" value="1000"></label>
            <div class="rl__chips" role="group" aria-label="Швидка ставка">
              <button type="button" data-amt="1000">1 000</button><button type="button" data-amt="10000">10 000</button><button type="button" data-amt="max">Макс</button>
            </div>
          </div>
          <fieldset class="rl__bets dl__bullets">
            <legend>Патронів у барабані (з ${DUEL_CHAMBERS})</legend>
            ${Array.from({ length: DUEL_CHAMBERS }, (_, i) => `<label class="rl__bet"><input type="radio" name="bullets" value="${i + 1}"${i ? "" : " checked"}><span>${i + 1}</span></label>`).join("")}
          </fieldset>
          <div class="rl__row"><button class="ct-btn rl__go" data-go>Кинути виклик</button></div>
          <p class="rl__rules">Виклич когось особисто або шукай суперника: відкритий виклик бачить уся сімʼя, приймає перший охочий. Твоя ставка списується одразу. Суперник має добу: приймає — ставить стільки ж, відмовляється — гроші повертаються. Дуель іде наживо, коли обоє зайшли за стіл: тягнете сірники — у кого коротка, той крутить барабан на ${DUEL_CHAMBERS} камор і тисне на курок першим, далі по черзі. Перед своїм пострілом можеш прокрутити барабан ще раз — шанс пострілу знову стає «патронів із ${DUEL_CHAMBERS}»; таких прокруток у кожного ${DUEL_SPINS} на дуель. На хід — ${DUEL_TURN_MS / 1000} секунд, потім курок спрацьовує сам. Якщо за добу за стіл не зібрались — ставки повертаються. Шанси рівні 50/50; що більше патронів, то швидше розвʼязка. Переможець забирає обидві ставки мінус комісія ${DUEL_FEE_PCT} % з виграшу. Найбільша ставка — ${money(DUEL_MAX_BET)}.</p>
        </form>
        <div data-lists></div>
      </div>
    </div>`;
  document.body.appendChild(dlg);
  const form = $("[data-form]");

  dlg.addEventListener("close", stopScene);
  dlg.addEventListener("click", async (e) => {
    if (e.target === dlg || e.target.closest("[data-close]")) return dlg.close();
    if (e.target.closest("[data-skip]")) return stopScene();
    if (e.target.closest("[data-trigger]")) return playing?.pull?.();
    if (e.target.closest("[data-respin]")) return playing?.respin?.();
    if (e.target.closest("[data-view]")) return playing?.setView(playing.view === "first" ? "side" : "first");
    const m = e.target.closest("[data-match]");
    if (m) return playing?.pick?.(Number(m.dataset.match));
    const chip = e.target.closest("[data-amt]");
    if (chip) return void (form.amount.value = chip.dataset.amt === "max" ? Math.max(1, Math.min(S?.balance || 0, DUEL_MAX_BET)) : chip.dataset.amt);
    const act = e.target.closest("[data-act]");
    if (!act || busy) return;
    const d = S.duels.find((x) => x.id === act.dataset.id);
    if (!d) return;
    if (act.dataset.act === "watch") return watch(d);
    if (act.dataset.act === "accept" && !confirm(`Прийняти дуель із ${d.challengerName}? З рахунку спишеться ${money(d.amount)}; у барабані ${bulletsText(d.bullets)}.`)) return;
    busy = true;
    try {
      if (act.dataset.act === "accept") {
        const r = await call("POST", "/contracts/duel/accept", { id: d.id });
        S = r; notify(); window.dispatchEvent(new Event("castro:wallet")); watch(r.duel);
      } else {
        S = await call("POST", "/contracts/duel/decline", { id: d.id });
        say(d.challengerId === meId() ? "Виклик скасовано, ставку повернуто." : "Ти відмовився від дуелі."); draw(); notify();
        window.dispatchEvent(new Event("castro:wallet"));
      }
    } catch (err) { say(errText(err.message), "bad"); load(); }
    busy = false;
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const amount = Number(form.amount.value), bullets = Number(form.bullets.value);
    if (!form.opponent.value) return say(errText("no_opponent"), "bad");
    if (!Number.isInteger(amount) || amount < 1 || amount > DUEL_MAX_BET) return say(errText("bad_amount"), "bad");
    if (amount > (S?.balance || 0)) return say(errText("insufficient"), "bad");
    busy = true; $("[data-go]").disabled = true;
    try {
      S = await call("POST", "/contracts/duel/challenge", { opponentId: form.opponent.value, amount, bullets });
      say(`${form.opponent.value === "*" ? "Шукаємо суперника: виклик бачить уся сімʼя" : "Виклик кинуто"}. ${money(amount)} заблоковано. Щойно хтось прийме — тут відкриється стіл.`, "good"); draw(); notify();
      window.dispatchEvent(new Event("castro:wallet"));
    } catch (err) { say(errText(err.message), "bad"); }
    busy = false; $("[data-go]").disabled = false;
  });
}

function draw() {
  if (!S) return;
  $("[data-bal]").textContent = money(S.balance);
  const sel = $("[name=opponent]"), cur = sel.value;
  sel.innerHTML = `<option value="*">Будь-хто з сімʼї — пошук суперника</option>` + S.members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
  sel.value = cur || "*";
  const item = (d, text, buttons) => `<li><span>${text}</span><span class="dl__acts">${buttons.map(([act, label, ghost]) => `<button type="button" class="ct-btn${ghost ? " ct-btn--ghost" : ""}" data-act="${act}" data-id="${esc(d.id)}">${label}</button>`).join("")}</span></li>`;
  const info = (d) => `ставка <b>${money(d.amount)}</b> · ${bulletsText(d.bullets)}`;
  const block = (title, rows) => (rows.length ? `<h4>${title}</h4><ul class="dl__list">${rows.join("")}</ul>` : "");
  $("[data-lists]").innerHTML =
    block("Іде дуель", running().map((d) => item(d, `Ти проти <b>${esc(rival(d))}</b> · ${info(d)} · ${d.live?.phase === "wait" ? "чекає, поки обоє сядуть за стіл" : "триває"}`, [["watch", "За стіл"]]))) +
    block("Тебе викликають", incoming().map((d) => item(d, `<b>${esc(d.challengerName)}</b> ${d.opponentId ? "викликає тебе" : "шукає суперника"} · ${info(d)}`, d.opponentId ? [["accept", "Прийняти"], ["decline", "Відмовитись", 1]] : [["accept", "Прийняти"]]))) +
    block("Твої виклики", outgoing().map((d) => item(d, `Ти → <b>${esc(d.opponentName || "будь-хто з сімʼї")}</b> · ${info(d)} · ${d.opponentId ? "чекає відповіді" : "шукаємо суперника"}`, [["decline", "Скасувати", 1]]))) +
    block("Останні дуелі", finished().map((d) => {
      const won = d.winnerId === meId();
      return item(d, `${seen.has(d.id) ? "" : `<em class="dl__new">нове</em> `}${won ? `Перемога над <b>${esc(rival(d))}</b> · <b class="ct-plus">+${money(d.prize - d.amount)}</b>` : `Поразка від <b>${esc(rival(d))}</b> · <b class="dl__minus">−${money(d.amount)}</b>`} · ${bulletsText(d.bullets)}`, [["watch", "▶ Дивитись", 1]]);
    }));
}

// ---------- стіл ----------
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function stopScene() {
  if (!playing) return;
  clearInterval(playing.timer);
  playing.scene?.stop();
  const d = playing.duel; playing = null;
  if (!dlg) return;
  $("[data-trigger]").hidden = true; $("[data-respin]").hidden = true; $("[data-drum]").hidden = true; $("[data-matches]").hidden = true;
  $("[data-stage]").hidden = true; $("[data-stage]").classList.remove("is-fear", "is-hit"); $("[data-lobby]").hidden = false;
  if (d.status === "done") {
    const won = d.winnerId === meId();
    say(won ? `Ти переміг ${rival(d)}: +${money(d.prize - d.amount)} на рахунку (комісія ${money(d.fee)}).` : `${rival(d)} переміг. Ти втратив ${money(d.amount)}.`, won ? "good" : "bad");
    markSeen(d.id);
  } else say("Ти вийшов з-за столу. Дуель триває: не повернешся — у твій хід курок спрацює сам.", "bad");
  window.dispatchEvent(new Event("castro:wallet"));
  load();
}

// Сісти за стіл (жива дуель) або переглянути завершену. Нові кроки зі стану сервера стають у чергу й показуються по одному.
async function watch(d) {
  const names = [d.challengerName, d.opponentName], tags = [...dlg.querySelectorAll("[data-name]")], cap = $("[data-cap]"), stage = $("[data-stage]");
  const trigger = $("[data-trigger]"), respin = $("[data-respin]"), drum = $("[data-drum]"), matches = $("[data-matches]"), viewBtn = $("[data-view]");
  const mine = d.challengerId === meId() ? 0 : 1, replay = d.status === "done";
  entered.add(d.id);
  $("[data-lobby]").hidden = true; stage.hidden = false; stage.classList.remove("is-fear", "is-hit");
  tags.forEach((t, i) => { t.textContent = names[i]; t.classList.remove("is-on", "is-out"); });
  trigger.hidden = true; respin.hidden = true; drum.hidden = true; matches.hidden = true; matches.className = "dl__matches";
  $("[data-skip]").textContent = replay ? "До викликів" : "Вийти";
  const P = playing = { duel: d, view: replay ? "side" : "first" };
  const on = () => playing === P;
  let scene = null, queue = Promise.resolve(), offset = 0, sending = false, turnSince = 0;
  const cur = { match: false, spun: false, n: 0, end: false, turn: null };
  // панель барабана: скільки камор уже проклацано після останньої прокрутки (де патрони — не знає ніхто, крім сервера)
  let passed = 0;
  const drawDrum = () => {
    const b = P.duel.bullets, left = DUEL_CHAMBERS - passed, sp = P.duel.live?.spins;
    drum.hidden = false;
    $("[data-chambers]").innerHTML = Array.from({ length: DUEL_CHAMBERS }, (_, i) => `<i${i < passed ? ' class="is-empty"' : ""}></i>`).join("");
    $("[data-odds]").innerHTML = `${bulletsText(b)} · камор лишилось ${left} · шанс пострілу <b>${Math.round((b / left) * 100)} %</b>` + (sp ? `<small>Прокруток: у тебе ${sp[mine]}, у суперника ${sp[1 - mine]}</small>` : "");
  };
  const step = (fn) => { queue = queue.then(() => on() && fn()).catch((e) => console.warn("duel step", e)); };
  const turn = (s) => tags.forEach((t, i) => t.classList.toggle("is-on", i === s));
  P.setView = (v) => { P.view = v; scene?.setView(v); viewBtn.textContent = v === "first" ? "Вид: з очей" : "Вид: збоку"; };

  // кнопки під поточний стан — лише коли всі попередні кроки вже показано
  const controls = () => {
    const x = P.duel, L = x.live;
    P.pull = P.pick = P.respin = null; trigger.hidden = true; respin.hidden = true;
    let fear = 0;
    if (x.status !== "live") { scene?.setFear(0); stage.classList.remove("is-fear"); return; }
    const left = L.deadline ? ` · ${Math.max(0, Math.ceil((L.deadline - Date.now() - offset) / 1000))} с` : "";
    const send = (act, pick) => async () => {
      if (sending) return;
      sending = true; trigger.hidden = true; respin.hidden = true;
      try { sync((await call("POST", "/contracts/duel/act", { id: x.id, act, pick })).duel); } catch (e) { if (!["not_your_turn", "already_handled"].includes(e.message)) cap.textContent = errText(e.message); }
      sending = false;
    };
    const button = (label, act) => { trigger.textContent = label; trigger.hidden = sending; P.pull = send(act); };
    if (L.phase === "wait") cap.textContent = `Чекаємо на ${names[1 - mine]}… Стіл відкриється, щойно суперник зайде в «Ігри» → «Дуель».`;
    else if (L.phase === "draw") {
      cap.textContent = `Тягніть сірники: у кого коротка — той стріляє першим.${left}`;
      matches.hidden = false; P.pick = (i) => send("draw", i)();
    } else if (L.turn !== mine) cap.textContent = (L.phase === "spin" ? `${names[L.turn]} крутить барабан…` : `${names[L.turn]} тримає револьвер біля скроні…`) + left;
    else if (L.phase === "spin") { cap.textContent = `Коротка в тебе. Крути барабан.${left}`; button("Крутити барабан", "spin"); }
    else {
      cap.textContent = `Твій хід. Револьвер біля скроні — тисни на курок.${left}`; button("Натиснути на курок", "pull");
      if (L.spins?.[mine]) { respin.textContent = `Прокрутити барабан (лишилось ${L.spins[mine]})`; respin.hidden = sending; P.respin = send("spin"); }
      drawDrum();
      turnSince ||= Date.now();
      fear = Math.min(1, 0.4 + (Date.now() - turnSince) / DUEL_TURN_MS);                       // що довше тягнеш — то сильніше трясе
    }
    if (!fear) turnSince = 0;
    scene?.setFear(fear); stage.classList.toggle("is-fear", fear > 0);
  };

  // порівняти свіжий стан із уже показаним і поставити нові кроки в чергу
  const sync = (x) => {
    if (!on() || !x) return;
    P.duel = x;
    const L = x.live || {}, done = x.status === "done", first = done ? x.first : L.first, match = done ? x.match : L.match, shots = (done ? x.shots : L.shots) || [];
    const log = (done ? x.log : L.log) || shots.map((h) => (h ? "b" : "c"));                  // старі дуелі — без журналу прокруток
    if (!["live", "done"].includes(x.status)) return step(() => { cap.textContent = "Дуель скасовано, ставки повернуто."; });
    if (!cur.match && first != null) {
      cur.match = true;
      if (match) step(async () => {                                                             // сірники відкриваються
        const [a, b] = matches.querySelectorAll("[data-match]"), own = [a, b][match.pick], other = [a, b][1 - match.pick];
        own.dataset.len = match.short ? "short" : "long"; other.dataset.len = match.short ? "long" : "short";
        own.querySelector("small").textContent = names[match.by]; other.querySelector("small").textContent = names[1 - match.by];
        matches.hidden = false; matches.classList.add("is-open");
        cap.textContent = `Коротка — у ${first === mine ? "тебе" : names[first]}. ${first === mine ? "Ти стріляєш" : names[first] + " стріляє"} першим.`;
        turn(first); await wait(replay ? 1800 : 2600); matches.hidden = true;
      });
    }
    if (!cur.spun && (done || L.phase === "shoot")) {
      cur.spun = true;
      step(async () => {
        turn(first); cap.textContent = `${first === mine ? "Ти крутиш" : names[first] + " крутить"} барабан… ${bulletsText(x.bullets)} із ${DUEL_CHAMBERS}.`;
        await scene?.spin(first, x.bullets); passed = 0; drawDrum(); await scene?.aim(first);
      });
    }
    while (cur.n < log.length) {
      const ev = log[cur.n++], s = (cur.turn ??= first), hit = ev === "b";
      const quiet = () => { P.pull = P.respin = null; trigger.hidden = true; respin.hidden = true; scene?.setFear(0); stage.classList.remove("is-fear"); };
      if (ev === "S") {                                                                         // прокрутка перед пострілом
        step(async () => {
          quiet(); cap.textContent = `${s === mine ? "Ти прокручуєш" : names[s] + " прокручує"} барабан…`;
          if (scene) await scene.respin(s); else await wait(900);
          passed = 0; drawDrum();
        });
        continue;
      }
      if (!hit) cur.turn = 1 - s;
      step(async () => {
        quiet();
        if (replay) { cap.textContent = `${names[s]} тримає револьвер біля скроні…`; await wait(1200); }
        cap.textContent = hit ? "ПОСТРІЛ!" : `${s === mine ? "Ти" : names[s]}: клац. Порожньо.`;
        if (hit && s === mine) stage.classList.add("is-hit");
        if (!hit) { passed++; drawDrum(); }
        if (scene) await scene.shot(s, hit); else await wait(700);
        if (!hit) { turn(1 - s); await scene?.aim(1 - s); }
      });
    }
    if (done && !cur.end) {
      cur.end = true;
      step(() => {
        const loser = x.winnerId === x.challengerId ? 1 : 0;
        tags[loser].classList.add("is-out"); turn(-1);
        cap.textContent = `${shots.length - 1 ? `Клацань: ${shots.length - 1}. ` : ""}Постріл — ${names[loser]} вибуває. ${x.winnerId === meId() ? `Ти переміг: +${money(x.prize - x.amount)}.` : `Переміг ${names[1 - loser]}.`}`;
        $("[data-skip]").textContent = "До викликів"; clearInterval(P.timer);
        if (!replay) window.dispatchEvent(new Event("castro:wallet"));
      });
    }
    step(controls);
  };

  cap.textContent = "Готуємо стіл…";
  viewBtn.hidden = true;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {                                // без руху — лише підписи й кнопки
    try {
      const { createDuelScene } = await import(SCENE);
      if (!on()) return;
      scene = P.scene = createDuelScene($("[data-canvas]"), { me: mine });
      await scene.ready;
      if (!on()) return;
      viewBtn.hidden = false; P.setView(P.view);
    } catch (e) { console.warn("duel scene", e); scene?.stop(); scene = P.scene = null; }       // 3D не завантажилось — граємо текстом
  }
  if (!on()) return;
  sync(d);
  if (replay) return;
  // стіл: раз на секунду кажемо серверу «я тут» і забираємо нові кроки
  let asking = false;
  const poll = async () => {
    if (asking || sending || document.hidden) return controls();
    asking = true;
    try { const r = await call("POST", "/contracts/duel/live", { id: d.id }); offset = r.serverTime - Date.now(); if (!sending) sync(r.duel); }
    catch (e) { if (on() && e.message !== "network") cap.textContent = errText(e.message); }
    asking = false;
  };
  P.timer = setInterval(poll, 1000); poll();
}

export function playDuel() {
  if (!dlg) build();
  if (!dlg.open) dlg.showModal();
  draw(); load();
}

document.querySelectorAll("[data-duel]").forEach((b) => b.addEventListener("click", playDuel));

// виклики й результати перевіряємо у фоні, щоб на вкладці «Ігри» зʼявлялась позначка
let started = false, tick = 0;
const tryStart = () => {
  if (started || document.getElementById("cbApp")?.hidden) return;
  started = true; load();
  setInterval(() => { tick++; if (!busy && !playing && !document.hidden && (dlg?.open || tick % 12 === 0)) load(); }, 5000);   // вікно відкрите — раз на 5 с, інакше раз на хвилину
};
const host = document.getElementById("cabinet");
if (host) new MutationObserver(tryStart).observe(host, { attributes: true, subtree: true, attributeFilter: ["hidden"] });
tryStart();
