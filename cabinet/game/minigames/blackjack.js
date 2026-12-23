// Міні-гра «Блекджек» (кабінет → вкладка «Ігри»): проти дилера на гроші з рахунку учасника.
// Карти, результат і виплату рахує сервер (auth.family-castro.com/contracts/blackjack/*); тут — ставка, кнопки й показ (blackjack-scene.js).
// Без 3D (не завантажилось або вимкнено анімації) карти малює сама сторінка.
// У демо на localhost (?demo=1) — те саме ядро (blackjack-core.js) з localStorage.
// playBlackjack() — відкрити вікно гри.
import { createBlackjackApi, BLACKJACK_MAX_BET } from "/cabinet/blackjack-core.js?v=20261223c";

const API = "https://auth.family-castro.com";
const SCENE = "/cabinet/game/minigames/blackjack-scene.js?v=20261223c";
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");

const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
const ERR = {
  insufficient: "Не вистачає грошей на рахунку", bad_amount: `Ставка — ціле число від 1 до ${BLACKJACK_MAX_BET.toLocaleString("uk-UA")}`,
  hand_live: "Спершу дограй попередню роздачу", no_double: "Подвоїти можна лише на перших двох картах", no_split: "Розділити можна лише дві перші карти однакової вартості", not_found: "Роздачу не знайдено",
  no_access: "Доступ лише для членів сімʼї", unauthorized: "Сесія закінчилась — увійди знову", bot_unreachable: "Бот сімʼї не відповідає — спробуй ще раз",
  network: "Немає звʼязку з сервером. Натисни ще раз — двічі ставка не спишеться", server_error: "Сервер не відповів як слід. Натисни ще раз — двічі ставка не спишеться",
};
const errText = (c) => ERR[c] || "Помилка: " + c;
const UNSURE = ["network", "bad_response", "server_error"];                    // невідомо, чи дійшов запит, — повторюємо з тим самим id

// ---------- транспорт ----------
let call;
if (isDemo) {
  const KEY = "castro.blackjack.demo.v1", user = { id: "916397417421738034", name: "Dominic Castro" };
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } };
  const s = { ledger: [], hands: {}, ...read(KEY) }, copy = (v) => (v ? structuredClone(v) : null);
  const row = (h, amount, ref, note) => s.ledger.push({ userId: h.userId, userName: h.userName, amount, kind: "blackjack", ref: `${ref}:${h.id}`, note: "Блекджек: " + note, ts: Date.now() });
  const put = (h) => { if (h.status === "done" && h.payout) row(h, h.payout, "blackjack-win", "виплата"); s.hands = { [h.id]: h }; localStorage.setItem(KEY, JSON.stringify(s)); return true; };
  // баланс у демо = контракти + магазин + решта ігор
  const balance = async (uid) => ["castro.contracts.demo.v3", "castro.shop.demo.v1", "castro.roulette.demo.v1", "castro.duel.demo.v1"].flatMap((k) => read(k).ledger || []).concat(s.ledger)
    .filter((l) => l.userId === uid).reduce((a, l) => a + l.amount, 0);
  const handle = createBlackjackApi({
    balance,
    async get(id) { return copy(s.hands[id]); },
    async live() { return copy(Object.values(s.hands).find((h) => h.status === "live")); },
    async create(h) { if ((await balance(h.userId)) < h.bet) return false; row(h, -h.bet, "blackjack", "ставка"); return put(copy(h)); },
    async save(h, extra) {
      const cur = s.hands[h.id];
      if (cur?.status !== "live" || cur.ver !== h.ver || (extra && (await balance(h.userId)) < extra)) return false;
      if (extra) row(h, -extra, h.second ? "blackjack-split" : "blackjack-double", h.second ? "спліт" : "подвоєння");
      return put({ ...copy(h), ver: h.ver + 1 });
    },
  });
  call = async (m, p, b) => { const { data } = await handle(m, p, b, user); if (!data.ok) throw new Error(data.error); return data; };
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

// ---------- карти на сторінці (без 3D і для читачів екрана) ----------
const SUIT = { S: ["♠", "пік"], H: ["♥", "чирв"], D: ["♦", "бубон"], C: ["♣", "треф"] };
const RANK = { A: "туз", K: "король", Q: "дама", J: "валет", T: "10" };
const cardHtml = (c) => (c
  ? `<li class="bj__card${"HD".includes(c[1]) ? " is-red" : ""}"><span class="sr-only">${RANK[c[0]] || c[0]} ${SUIT[c[1]][1]}</span><b aria-hidden="true">${c[0] === "T" ? "10" : c[0]}</b><i aria-hidden="true">${SUIT[c[1]][0]}\uFE0E</i></li>`
  : `<li class="bj__card is-back"><span class="sr-only">закрита карта</span></li>`);

const HAND_END = { win: "виграш", push: "нічия", bust: "перебір", lose: "програш" };
const outcome = (h) => {
  if (h.second) {
    const net = h.payout - h.stake;
    return [`Рука 1: ${h.playerScore} — ${HAND_END[h.result]}. Рука 2: ${h.secondScore} — ${HAND_END[h.result2]}. У дилера ${h.dealerScore}. Разом: ${net > 0 ? "+" : net < 0 ? "−" : ""}${money(Math.abs(net))}.`, net > 0 ? "good" : net < 0 ? "bad" : ""];
  }
  const p = h.playerScore, d = h.dealerScore, plus = money(h.payout - h.stake), dbj = h.dealer.length === 2 && d === 21;
  return {
    blackjack: [`Блекджек! Виплата 3 до 2: +${plus}.`, "good"],
    win: [`${d > 21 ? `У дилера перебір — ${d}` : `${p} проти ${d}`}. Виграш +${plus}.`, "good"],
    push: [`Нічия, ${p} на ${d}. Ставка ${money(h.stake)} повернулась на рахунок.`, ""],
    bust: [`Перебір — ${p}. Ставка ${money(h.stake)} програла.`, "bad"],
    lose: [`${dbj ? "У дилера блекджек" : `${p} проти ${d} у дилера`}. Ставка ${money(h.stake)} програла.`, "bad"],
  }[h.result];
};

// ---------- вікно ----------
let dlg = null;
function build() {
  dlg = document.createElement("dialog");
  dlg.className = "rl bj";
  dlg.setAttribute("aria-labelledby", "bjTitle");
  dlg.innerHTML = `
    <div class="rl__box">
      <header class="rl__head"><h3 id="bjTitle">Блекджек</h3><span class="rl__btns"><button type="button" class="rl__close" data-full aria-label="На весь екран"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button><button type="button" class="rl__close" data-close aria-label="Закрити">✕</button></span></header>
      <div class="bj__table" data-table>
        <canvas data-canvas aria-hidden="true"></canvas>
        <section class="bj__hand bj__hand--dealer" aria-label="Карти дилера"><p>Дилер <b data-score="dealer"></b></p><ul data-cards="dealer"></ul></section>
        <section class="bj__hand bj__hand--player" aria-label="Твої карти"><p>Ти <b data-score="player"></b></p><ul data-cards="player"></ul><ul data-cards="second" aria-label="Друга рука" hidden></ul></section>
      </div>
      <p class="rl__msg bj__msg" data-msg role="status" aria-live="polite">Обери ставку й роздавай.</p>
      <div class="bj__acts" data-acts hidden>
        <button type="button" class="ct-btn" data-act="hit">Ще</button>
        <button type="button" class="ct-btn" data-act="stand">Досить</button>
        <button type="button" class="ct-btn ct-btn--ghost" data-act="double">Подвоїти</button>
        <button type="button" class="ct-btn ct-btn--ghost" data-act="split" hidden>Розділити</button>
      </div>
      <form class="rl__form" data-form novalidate>
        <div class="rl__row">
          <label class="rl__field">Ставка, $<input type="number" name="amount" min="1" max="${BLACKJACK_MAX_BET}" step="1" inputmode="numeric" value="100"></label>
          <div class="rl__chips" role="group" aria-label="Швидка ставка">
            <button type="button" data-amt="100">100</button><button type="button" data-amt="1000">1 000</button><button type="button" data-amt="5000">5 000</button><button type="button" data-amt="max">Макс</button>
          </div>
          <button class="ct-btn rl__go" data-go>Роздати</button>
        </div>
      </form>
      <div class="sh-wallet"><span>На рахунку</span><b data-bal>…</b><small>Гроші справжні — ті самі, що за звіти й у магазині.</small></div>
      <p class="rl__rules">Набери більше очок, ніж дилер, але не більше 21. Картинки — по 10, туз — 11 або 1. Блекджек (туз і десятка з роздачі) платить 3 до 2, звичайний виграш — 1 до 1, нічия повертає ставку. Дилер добирає до 16 і зупиняється на 17. «Подвоїти» — ще одна така сама ставка й рівно одна карта, лише на перших двох картах. Дві перші карти однакової вартості можна один раз розділити: друга така сама ставка, і граєш дві руки по черзі. Після розділення 21 платить 1 до 1, подвоїти вже не можна, а на тузи дають по одній карті. Колода — 52 карти, щоразу свіжа. Закриєш вікно посеред роздачі — вона дочекається тебе. Найбільша ставка — ${money(BLACKJACK_MAX_BET)}.</p>
    </div>`;
  document.body.appendChild(dlg);

  const $ = (s) => dlg.querySelector(s), form = $("[data-form]"), acts = $("[data-acts]"), table = $("[data-table]"), msg = $("[data-msg]");
  let balance = 0, maxBet = BLACKJACK_MAX_BET, busy = false, hand = null, scene = null, fresh = null, opened = 0, dealId = null;
  const say = (text, tone = "") => { msg.textContent = text; msg.dataset.tone = tone; };

  // кнопки, рахунок і карти під поточний стан
  const draw = () => {
    const live = hand?.status === "live";
    $("[data-bal]").textContent = money(balance);
    acts.hidden = !live; form.hidden = live;
    for (const b of dlg.querySelectorAll("[data-act], [data-go]")) b.disabled = busy;
    $("[data-act=double]").disabled = busy || !hand?.canDouble || balance < hand.bet;
    $("[data-act=double]").textContent = live ? `Подвоїти (+${money(hand.bet)})` : "Подвоїти";
    $("[data-act=double]").hidden = !!hand?.second;                             // після спліту подвоїти не можна
    const sp = $("[data-act=split]"); sp.hidden = !hand?.canSplit; sp.disabled = busy || balance < hand?.bet; sp.textContent = live ? `Розділити (+${money(hand.bet)})` : "Розділити";
    $("[data-cards=second]").hidden = !hand?.second; $("[data-cards=second]").innerHTML = (hand?.second || []).map(cardHtml).join("");
    for (const [who, i] of [["player", 0], ["second", 1]]) $(`[data-cards=${who}]`).classList.toggle("is-turn", !!(live && hand.second && hand.turn === i));
    for (const who of ["dealer", "player"]) {
      $(`[data-score=${who}]`).textContent = hand ? hand[who + "Score"] + (who === "player" && hand.second ? ` і ${hand.secondScore}` : "") : "";
      $(`[data-cards=${who}]`).innerHTML = hand ? (who === "dealer" && live ? [...hand.dealer, null] : hand[who]).map(cardHtml).join("") : "";
    }
  };
  const drop = () => { scene?.stop(); fresh?.stop(); scene = fresh = null; table.classList.remove("is-3d"); };
  // 3D готове: вмикаємо, щойно немає ходу, — роздачу посередині не перериваємо
  const adopt = () => { if (busy || !fresh) return; scene = fresh; fresh = null; table.classList.add("is-3d"); scene.show(hand, true).catch(drop); };
  const load3d = async () => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const turn = opened;
    try {
      const { createBlackjackScene } = await import(SCENE);
      if (turn !== opened || !dlg.open) return;
      const s = createBlackjackScene($("[data-canvas]"));
      fresh = s; await s.ready;
      if (fresh === s) adopt();
    } catch (e) { console.warn("blackjack scene", e); if (turn === opened) drop(); }   // не завантажилось — граємо картами на сторінці
  };
  $("[data-canvas]").addEventListener("webglcontextlost", drop);

  const refresh = async () => {
    try {
      const s = await call("GET", "/contracts/blackjack/state");
      if (busy) return;
      const back = s.hand && s.hand.id !== hand?.id;
      balance = s.balance; maxBet = s.maxBet; hand = s.hand; draw(); scene?.show(hand, true).catch(drop);
      if (back) say(`Незавершена роздача, ставка ${money(hand.stake)}. Твій хід.`);
    } catch (e) { say(errText(e.message), "bad"); }
  };

  // один запит до сервера: спершу показуємо рухи, потім — очки й підсумок
  const play = async (path, body, text) => {
    if (busy) return;
    busy = true; draw(); say(text); table.classList.add("is-moving");
    let error = null;
    try {
      const r = await call("POST", "/contracts/blackjack/" + path, body);
      if (path === "deal") dealId = null;
      try { await scene?.show(r.hand); } catch (e) { console.warn("blackjack scene", e); drop(); }
      ({ hand, balance } = r);
      if (hand.status === "done") say(...outcome(hand)); else say(`${hand.second ? `Рука ${hand.turn + 1} з 2: у` : "У"} тебе ${hand.turn ? hand.secondScore : hand.playerScore}, у дилера ${hand.dealerScore} і закрита карта. Твій хід.`);
      window.dispatchEvent(new Event("castro:wallet"));                         // оновити рахунок у шапці кабінету й магазині
    } catch (e) { error = e.message; if (!UNSURE.includes(error)) dealId = null; }
    busy = false; table.classList.remove("is-moving"); draw(); adopt();
    if (error) { if (!UNSURE.includes(error)) await refresh(); say(errText(error), "bad"); }
    if (dlg.open) $(hand?.status === "live" ? "[data-act=hit]" : "[data-go]").focus({ preventScroll: true });
  };

  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-close]")) return dlg.close();
    const chip = e.target.closest("[data-amt]"), act = e.target.closest("[data-act]");
    if (chip) form.amount.value = chip.dataset.amt === "max" ? Math.max(1, Math.min(balance, maxBet)) : chip.dataset.amt;
    if (act) play("act", { id: hand.id, ver: hand.ver, act: act.dataset.act }, { hit: "Беремо карту…", stand: hand.second && !hand.turn ? "Тепер друга рука…" : "Ходить дилер…", double: "Подвоюємо: одна карта…", split: "Ділимо на дві руки…" }[act.dataset.act]);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const amount = Number(form.amount.value);
    if (!Number.isInteger(amount) || amount < 1 || amount > maxBet) return say(errText("bad_amount"), "bad");
    if (amount > balance) return say(errText("insufficient"), "bad");
    play("deal", { id: (dealId ||= crypto.randomUUID()), amount }, "Роздаємо…");
  });
  dlg.addEventListener("close", () => { opened++; drop(); });
  dlg.start = () => { say("Обери ставку й роздавай."); if (hand?.status === "done") hand = null; draw(); refresh(); load3d(); };
}

export function playBlackjack() {
  if (!dlg) build();
  if (dlg.open) return;
  dlg.showModal(); dlg.start();
}

document.querySelectorAll("[data-blackjack]").forEach((b) => b.addEventListener("click", playBlackjack));
