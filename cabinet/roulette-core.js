// Рулетка кабінету (європейська, 0–36): ставки з рахунку учасника — того самого, що поповнюють звіти й запрошення.
// Число й виграш визначає лише сервер; клієнт надсилає ставку й показує анімацію.
// Той самий код працює у Worker-і (D1) і в демо кабінету на localhost (localStorage).

class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (s, c) => { throw new ApiError(s, c); };
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const ROULETTE_MAX_BET = 10_000;
export const ROULETTE_RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
export const colorOf = (n) => (n === 0 ? "green" : ROULETTE_RED.includes(n) ? "red" : "black");
const LABEL = { red: "червоне", black: "чорне", green: "зеро", even: "парне", odd: "непарне" };

// Ставка: { type: "color", value: "red" | "black" } | { type: "parity", value: "even" | "odd" } | { type: "number", value: 0..36 }; amount — цілі долари.
export function cleanBet(b, maxBet = ROULETTE_MAX_BET) {
  const amount = b?.amount;
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > maxBet) fail(400, "bad_amount");
  const { type, value } = b;
  const ok = type === "color" ? value === "red" || value === "black"
    : type === "parity" ? value === "even" || value === "odd"
    : type === "number" ? Number.isInteger(value) && value >= 0 && value <= 36 : false;
  if (!ok) fail(400, "bad_bet");
  return { type, value, amount };
}

// Скільки повертається гравцю разом зі ставкою (0 — програш).
// Зеро: ставки на колір і парність повертають половину (правило «La Partage», перевага казино 1,35 % замість 2,7 %); пів долара — на користь казино.
export function payout(bet, n) {
  if (bet.type === "number") return n === bet.value ? bet.amount * 36 : 0;
  if (n === 0) return Math.floor(bet.amount / 2);
  if (bet.type === "color") return colorOf(n) === bet.value ? bet.amount * 2 : 0;
  if (bet.type === "parity") return (n % 2 === 0 ? "even" : "odd") === bet.value ? bet.amount * 2 : 0;
  return 0;
}

// Рівномірне 0..36 з криптографічного генератора (без зсуву від залишку ділення).
export function spinNumber() {
  const a = new Uint32Array(1), limit = Math.floor(2 ** 32 / 37) * 37;
  do crypto.getRandomValues(a); while (a[0] >= limit);
  return a[0] % 37;
}

/**
 * store (async):
 *   balance(userId) → число
 *   settle({ id, userId, userName, bet, delta, note, ts }) → bool — атомарно: записати результат (delta = виграш − ставка),
 *     лише якщо на рахунку є щонайменше bet
 * opts.spin() — число 0..36 (для тестів); opts.now()
 */
export function createRouletteApi(store, opts = {}) {
  const routes = {
    "GET /contracts/roulette/state": async (u) => ({ balance: await store.balance(u.id), maxBet: ROULETTE_MAX_BET }),

    "POST /contracts/roulette/spin": async (u, b) => {
      const bet = cleanBet(b);
      const number = (opts.spin || spinNumber)();
      const win = payout(bet, number);
      const on = bet.type === "number" ? `число ${bet.value}` : LABEL[bet.value];
      const ok = await store.settle({
        id: newId(), userId: u.id, userName: String(u.name || "").slice(0, 60), bet: bet.amount, delta: win - bet.amount,
        note: `Рулетка: $${bet.amount} на ${on} → випало ${number} (${LABEL[colorOf(number)]})`, ts: opts.now ? opts.now() : Date.now(),
      });
      if (!ok) fail(409, "insufficient");
      return { number, color: colorOf(number), win, delta: win - bet.amount, balance: await store.balance(u.id) };
    },
  };

  return async function handle(method, path, body, user) {
    const fn = routes[`${method} ${path}`];
    if (!fn) return { status: 404, data: { ok: false, error: "not_found" } };
    if (!user?.id) return { status: 401, data: { ok: false, error: "unauthorized" } };
    try { return { status: 200, data: { ok: true, ...(await fn(user, body)) } }; }
    catch (e) {
      if (e instanceof ApiError) return { status: e.status, data: { ok: false, error: e.message } };
      console.error("roulette api", e);
      return { status: 500, data: { ok: false, error: "server_error" } };
    }
  };
}
