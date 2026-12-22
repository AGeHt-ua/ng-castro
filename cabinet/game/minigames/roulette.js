// Міні-гра «Рулетка» (кабінет → вкладка «Ігри»): ставки з рахунку учасника.
// Число й виграш рахує сервер (auth.family-castro.com/contracts/roulette/*), тут — лише ставка й анімація.
// У демо на localhost (?demo=1) — те саме ядро (roulette-core.js) з localStorage.
// playRoulette() — відкрити вікно гри.
import { createRouletteApi, colorOf, ROULETTE_MAX_BET } from "/cabinet/roulette-core.js?v=20261221s";

const API = "https://auth.family-castro.com";
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");
// порядок чисел на європейському колесі
const WHEEL = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
const STEP = 360 / WHEEL.length;
const PAINT = { red: "#c8102e", black: "#17171b", green: "#1f8a4c" };
const COLOR_UA = { red: "червоне", black: "чорне", green: "зеро" };
const SPIN_MS = 4200;

const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString("uk-UA").replace(/,/g, " ");
const ERR = {
  insufficient: "Не вистачає грошей на рахунку", bad_amount: `Ставка — ціле число від 1 до ${ROULETTE_MAX_BET.toLocaleString("uk-UA")}`, bad_bet: "Обери, на що ставиш",
  no_access: "Доступ лише для членів сімʼї", unauthorized: "Сесія закінчилась — увійди знову", bot_unreachable: "Бот сімʼї не відповідає — спробуй ще раз", network: "Немає звʼязку з сервером",
};
const errText = (c) => ERR[c] || "Помилка: " + c;

// ---------- транспорт ----------
let call;
if (isDemo) {
  const KEY = "castro.roulette.demo.v1";
  const user = { id: "916397417421738034", name: "Dominic Castro" };
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k))?.ledger || []; } catch { return []; } };
  // баланс у демо = рахунок демо-контрактів + демо-магазин + решта ігор
  const balance = async (uid) => ["castro.contracts.demo.v3", "castro.shop.demo.v1", "castro.duel.demo.v1", "castro.blackjack.demo.v1", KEY].flatMap(read).filter((l) => l.userId === uid).reduce((a, l) => a + l.amount, 0);
  const handle = createRouletteApi({
    balance,
    async settle(x) {
      if ((await balance(x.userId)) < x.bet) return false;
      const ledger = read(KEY);
      ledger.push({ userId: x.userId, userName: x.userName, amount: x.delta, kind: "roulette", ref: "roulette:" + x.id, note: x.note, ts: x.ts });
      localStorage.setItem(KEY, JSON.stringify({ ledger }));
      return true;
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

// ---------- вікно ----------
let dlg = null;
function build() {
  const sectors = WHEEL.map((n, i) => `${PAINT[colorOf(n)]} ${(i * STEP).toFixed(3)}deg ${((i + 1) * STEP).toFixed(3)}deg`).join(", ");
  dlg = document.createElement("dialog");
  dlg.className = "rl";
  dlg.setAttribute("aria-labelledby", "rlTitle");
  dlg.innerHTML = `
    <div class="rl__box">
      <header class="rl__head"><h3 id="rlTitle">Рулетка</h3><span class="rl__btns"><button type="button" class="rl__close" data-full aria-label="На весь екран"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button><button type="button" class="rl__close" data-close aria-label="Закрити">✕</button></span></header>
      <div class="rl__top">
        <div class="rl__stage" aria-hidden="true">
          <div class="rl__wheel" data-wheel style="background:conic-gradient(from ${-STEP / 2}deg, ${sectors})">
            ${WHEEL.map((n, i) => `<i style="--a:${(i * STEP).toFixed(3)}deg">${n}</i>`).join("")}
          </div>
          <span class="rl__pin"></span>
          <b class="rl__hub" data-hub>?</b>
        </div>
        <div class="rl__side">
          <div class="sh-wallet"><span>На рахунку</span><b data-bal>…</b><small>Гроші справжні — ті самі, що за звіти й у магазині.</small></div>
          <p class="rl__msg" data-msg role="status" aria-live="polite">Обери ставку й крути.</p>
          <ol class="rl__last" data-last aria-label="Останні числа"></ol>
        </div>
      </div>
      <form class="rl__form" data-form novalidate>
        <fieldset class="rl__bets">
          <legend>На що ставиш</legend>
          <label class="rl__bet rl__bet--red"><input type="radio" name="bet" value="color:red" checked><span>Червоне<em>×2</em></span></label>
          <label class="rl__bet rl__bet--black"><input type="radio" name="bet" value="color:black"><span>Чорне<em>×2</em></span></label>
          <label class="rl__bet"><input type="radio" name="bet" value="parity:even"><span>Парне<em>×2</em></span></label>
          <label class="rl__bet"><input type="radio" name="bet" value="parity:odd"><span>Непарне<em>×2</em></span></label>
          <label class="rl__bet rl__bet--num"><input type="radio" name="bet" value="number"><span>Число<em>×36</em></span></label>
        </fieldset>
        <div class="rl__row">
          <label class="rl__field" data-numfield hidden>Число (0–36)<input type="number" name="num" min="0" max="36" step="1" inputmode="numeric" value="7"></label>
          <label class="rl__field">Ставка, $<input type="number" name="amount" min="1" max="${ROULETTE_MAX_BET}" step="1" inputmode="numeric" value="100"></label>
          <div class="rl__chips" role="group" aria-label="Швидка ставка">
            <button type="button" data-amt="100">100</button><button type="button" data-amt="1000">1 000</button><button type="button" data-amt="5000">5 000</button><button type="button" data-amt="max">Макс</button>
          </div>
          <button class="ct-btn rl__go" data-go>Крутити</button>
        </div>
        <p class="rl__rules">Європейська рулетка, числа 0–36. Колір і парність платять ×2, число — ×36. Якщо випало зеро, ставки на колір і парність повертають половину, а виграє лише ставка на 0. Найбільша ставка — ${money(ROULETTE_MAX_BET)}.</p>
      </form>
    </div>`;
  document.body.appendChild(dlg);

  const $ = (s) => dlg.querySelector(s);
  const form = $("[data-form]"), wheel = $("[data-wheel]"), msg = $("[data-msg]"), go = $("[data-go]");
  let balance = 0, maxBet = ROULETTE_MAX_BET, busy = false, turns = 0;
  const say = (text, tone = "") => { msg.textContent = text; msg.dataset.tone = tone; };
  const showBalance = () => { $("[data-bal]").textContent = money(balance); };
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  dlg.refresh = async () => {
    try { const s = await call("GET", "/contracts/roulette/state"); balance = s.balance; maxBet = s.maxBet; showBalance(); }
    catch (e) { say(errText(e.message), "bad"); }
  };

  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-close]")) return dlg.close();
    const chip = e.target.closest("[data-amt]");
    if (chip) form.amount.value = chip.dataset.amt === "max" ? Math.max(1, Math.min(balance, maxBet)) : chip.dataset.amt;
  });
  form.addEventListener("change", () => { $("[data-numfield]").hidden = form.bet.value !== "number"; });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const amount = Number(form.amount.value);
    if (!Number.isInteger(amount) || amount < 1 || amount > maxBet) return say(errText("bad_amount"), "bad");
    if (amount > balance) return say(errText("insufficient"), "bad");
    const [type, v] = form.bet.value.split(":");
    const value = type === "number" ? Number(form.num.value) : v;
    if (type === "number" && !(Number.isInteger(value) && value >= 0 && value <= 36 && form.num.value !== "")) return say("Число — від 0 до 36", "bad");
    busy = true; go.disabled = true;
    say("Колесо крутиться…");
    try {
      const r = await call("POST", "/contracts/roulette/spin", { type, value, amount });
      turns += 5;
      wheel.style.transform = `rotate(${turns * 360 - WHEEL.indexOf(r.number) * STEP}deg)`;
      $("[data-hub]").textContent = "?"; $("[data-hub]").dataset.color = "";
      if (!reduced()) await new Promise((done) => setTimeout(done, SPIN_MS));
      $("[data-hub]").textContent = r.number; $("[data-hub]").dataset.color = r.color;
      const li = document.createElement("li"); li.textContent = r.number; li.dataset.color = r.color;
      $("[data-last]").prepend(li);
      while ($("[data-last]").children.length > 10) $("[data-last]").lastChild.remove();
      balance = r.balance; showBalance();
      const fell = `Випало ${r.number} (${COLOR_UA[r.color]}).`;
      say(r.delta > 0 ? `${fell} Виграш ${money(r.win)} — на рахунку +${money(r.delta)}.`
        : r.win ? `${fell} Половина ставки повернулась — ${money(r.win)}.` : `${fell} Ставка ${money(amount)} програла.`, r.delta > 0 ? "good" : "bad");
      window.dispatchEvent(new Event("castro:wallet"));   // оновити рахунок у шапці кабінету й магазині
    } catch (err) { say(errText(err.message), "bad"); if (err.message === "insufficient") dlg.refresh(); }
    busy = false; go.disabled = false;
  });
}

export function playRoulette() {
  if (!dlg) build();
  if (!dlg.open) dlg.showModal();
  dlg.refresh();
}

document.querySelectorAll("[data-roulette]").forEach((b) => b.addEventListener("click", playRoulette));
