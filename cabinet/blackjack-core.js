// Блекджек кабінету проти дилера: ставки з рахунку учасника — того самого, що в рулетці, дуелях і магазині.
// Колоду, роздачу, результат і виплату визначає лише сервер; закриту карту дилера й решту колоди клієнт не отримує до кінця роздачі.
// Правила: щоразу свіжа колода на 52 карти; блекджек платить 3:2; дилер добирає до 16 і зупиняється на будь-яких 17; нічия повертає ставку;
// подвоїти можна на перших двох картах; дві карти однакової вартості можна один раз розділити (спліт) на дві руки з окремими ставками:
// після спліту 21 — звичайний виграш 1:1, подвоїти не можна, на розділені тузи — по одній карті. Якщо в дилера блекджек, роздача закінчується одразу.
// Той самий код працює у Worker-і (D1) і в демо кабінету на localhost (localStorage).
import { randomInt } from "./duel-core.js";

class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (s, c) => { throw new ApiError(s, c); };
const idOk = (v) => typeof v === "string" && /^[a-z0-9-]{16,40}$/i.test(v);

export const BLACKJACK_MAX_BET = 10_000;
export const DEALER_STANDS = 17;

// Карта — два знаки: ранг (A 2–9 T J Q K) і масть (S H D C).
export function newDeck(rand = randomInt) {
  const deck = [..."SHDC"].flatMap((s) => [..."A23456789TJQK"].map((r) => r + s));
  for (let i = deck.length - 1; i > 0; i--) { const j = rand(i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
  return deck;
}

// Очки: туз — 11, а якщо виходить перебір — 1.
export function score(cards) {
  let total = 0, aces = 0;
  for (const [r] of cards) { if (r === "A") aces++; total += r === "A" ? 11 : Number(r) || 10; }
  while (total > 21 && aces) { total -= 10; aces--; }
  return total;
}
export const isBlackjack = (cards) => cards.length === 2 && score(cards) === 21;

// Підсумок завершеної роздачі; stake — уся ставка (після подвоєння — подвійна), payout — скільки повертається разом зі ставкою.
// Пів долара з виплати 3:2 — на користь казино, як у рулетці.
export function settle(player, dealer, stake, split = false) {
  const p = score(player), d = score(dealer), bj = !split && isBlackjack(player), dbj = isBlackjack(dealer);
  if (p > 21) return { result: "bust", payout: 0 };
  if (bj && !dbj) return { result: "blackjack", payout: stake + Math.floor((stake * 3) / 2) };
  if (dbj && !bj) return { result: "lose", payout: 0 };
  if (d > 21 || p > d) return { result: "win", payout: stake * 2 };
  return p === d ? { result: "push", payout: stake } : { result: "lose", payout: 0 };
}

const canSplit = (h) => !h.second && h.player.length === 2 && score([h.player[0]]) === score([h.player[1]]);

// Що бачить гравець: поки роздача триває, з карт дилера — лише відкрита.
const pub = (h) => {
  const live = h.status === "live", dealer = live ? h.dealer.slice(0, 1) : h.dealer;
  return { id: h.id, ver: h.ver, status: h.status, bet: h.bet, stake: h.stake, player: h.player, dealer, playerScore: score(h.player), dealerScore: score(dealer),
    canDouble: live && !h.second && h.player.length === 2, canSplit: live && canSplit(h),
    ...(h.second ? { second: h.second, secondScore: score(h.second), turn: h.turn } : {}), ...(live ? {} : { result: h.result, result2: h.result2, payout: h.payout }) };
};

/**
 * hand = { id, userId, userName, bet, stake, status: live|done, ver, player, dealer, deck, result, payout, ts, resolvedAt,
 *          second?, result2? — друга рука після спліту; turn? — яка рука ходить (0 | 1) }
 * store (async); зміни атомарні:
 *   balance(userId) → число; get(id) → hand | null; live(userId) → hand | null
 *   create(hand) → bool — списати ставку (якщо вистачає й незавершеної роздачі немає), записати роздачу; якщо вона вже done — одразу виплатити
 *   save(hand, extra) → bool — лише з live тієї самої версії: дописати ставку extra (якщо вистачає; подвоєння або спліт), записати крок; якщо done — виплатити один раз
 * opts.deck() — готова колода (для тестів); opts.now()
 */
export function createBlackjackApi(store, opts = {}) {
  const now = () => (opts.now ? opts.now() : Date.now());
  const answer = async (u, h) => ({ hand: h && pub(h), balance: await store.balance(u.id) });
  const finish = (h) => {
    const split = !!h.second;
    if (split ? [h.player, h.second].some((c) => score(c) <= 21) : score(h.player) <= 21 && !isBlackjack(h.player)) while (score(h.dealer) < DEALER_STANDS) h.dealer.push(h.deck.shift());
    const first = settle(h.player, h.dealer, split ? h.bet : h.stake, split), other = split ? settle(h.second, h.dealer, h.bet, true) : null;
    Object.assign(h, first, other && { result2: other.result, payout: first.payout + other.payout }, { status: "done", resolvedAt: now(), deck: [] });
  };
  const own = async (u, id) => {
    if (!idOk(id)) fail(400, "bad_request");
    const h = await store.get(id);
    if (h && h.userId !== u.id) fail(404, "not_found");
    return h;
  };

  const routes = {
    "GET /contracts/blackjack/state": async (u) => ({ ...(await answer(u, await store.live(u.id))), maxBet: BLACKJACK_MAX_BET }),

    // id вигадує клієнт: повтор того самого запиту повертає ту саму роздачу й нічого не списує.
    "POST /contracts/blackjack/deal": async (u, b) => {
      const bet = b?.amount;
      const same = await own(u, b?.id);
      if (same) return answer(u, same);
      if (!Number.isSafeInteger(bet) || bet < 1 || bet > BLACKJACK_MAX_BET) fail(400, "bad_amount");
      if (await store.live(u.id)) fail(409, "hand_live");
      const deck = opts.deck ? opts.deck() : newDeck();
      const [p1, d1, p2, d2] = deck.splice(0, 4);
      const h = { id: b.id, userId: u.id, userName: String(u.name || "").slice(0, 60), bet, stake: bet, status: "live", ver: 0, player: [p1, p2], dealer: [d1, d2], deck, result: "", payout: 0, ts: now(), resolvedAt: null };
      if (isBlackjack(h.player) || isBlackjack(h.dealer)) finish(h);
      if (await store.create(h)) return answer(u, h);
      const raced = await own(u, b.id);                      // той самий запит паралельно вже пройшов
      if (raced) return answer(u, raced);
      fail(409, (await store.live(u.id)) ? "hand_live" : "insufficient");
    },

    // ver — версія роздачі, яку бачить гравець: повторний або запізнілий хід нічого не робить, лише повертає поточний стан.
    "POST /contracts/blackjack/act": async (u, b) => {
      if (!["hit", "stand", "double", "split"].includes(b?.act)) fail(400, "bad_request");
      const h = (await own(u, b?.id)) || fail(404, "not_found");
      if (h.status !== "live" || h.ver !== b.ver) return answer(u, h);
      const double = b.act === "double", split = b.act === "split", extra = double || split ? h.bet : 0;
      if (double && (h.second || h.player.length !== 2)) fail(409, "no_double");
      if (split && !canSplit(h)) fail(409, "no_split");
      h.turn ??= 0; h.stake += extra;
      if (split) {
        const aces = h.player[0][0] === "A";
        h.second = [h.player.pop(), h.deck.shift()]; h.player.push(h.deck.shift());
        if (aces) h.turn = 2;
      } else {
        if (b.act !== "stand") (h.turn ? h.second : h.player).push(h.deck.shift());
        if (b.act !== "hit") h.turn++;
      }
      const hands = h.second ? [h.player, h.second] : [h.player];
      while (h.turn < hands.length && score(hands[h.turn]) >= 21) h.turn++;      // 21 або перебір — рука зіграна
      if (h.turn >= hands.length) finish(h);
      if (!(await store.save(h, extra))) {
        const cur = await store.get(h.id);
        if (extra && cur.status === "live" && cur.ver === b.ver) fail(409, "insufficient");
        return answer(u, cur);
      }
      return answer(u, { ...h, ver: h.ver + 1 });
    },
  };

  return async function handle(method, path, body, user) {
    const fn = routes[`${method} ${path}`];
    if (!fn) return { status: 404, data: { ok: false, error: "not_found" } };
    if (!user?.id) return { status: 401, data: { ok: false, error: "unauthorized" } };
    try { return { status: 200, data: { ok: true, ...(await fn(user, body)) } }; }
    catch (e) {
      if (e instanceof ApiError) return { status: e.status, data: { ok: false, error: e.message } };
      console.error("blackjack api", e);
      return { status: 500, data: { ok: false, error: "server_error" } };
    }
  };
}
