// Дуель «Російська рулетка» в кабінеті: учасник викликає іншого члена сімʼї, ставить гроші з рахунку й обирає кількість патронів.
// Ставка того, хто викликав, списується одразу; суперник приймає (ставить стільки ж) або відмовляється (гроші повертаються).
// Далі дуель іде наживо, крок за кроком, і кожен крок вирішує сервер: обоє заходять за стіл → тягнуть сірники (коротка — перший) →
// перший крутить барабан на 6 камор → тиснуть на курок по черзі до першого пострілу. Перед своїм пострілом можна ще раз прокрутити
// барабан (по 2 рази на гравця) — шанс пострілу знову стає «патронів із 6». Хто тягне час довше 30 с — за нього тисне на курок сервер.
// Хто «отримав кулю» — програв; переможець забирає банк мінус комісія. Де лежать патрони, клієнт не знає до самого пострілу.
// Той самий код працює у Worker-і (D1) і в демо кабінету на localhost (localStorage).

class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (s, c) => { throw new ApiError(s, c); };
const idOk = (v) => typeof v === "string" && /^[a-z0-9_-]{1,40}$/i.test(v);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const DUEL_MAX_BET = 100_000;
export const DUEL_FEE_PCT = 10;                 // комісія з виграшу (зі ставки того, хто програв)
export const DUEL_CHAMBERS = 6;
export const DUEL_MAX_PENDING = 5;              // скільки викликів одна людина може тримати відкритими
export const DUEL_TTL_MS = 24 * 3600 * 1000;    // виклик без відповіді (або прийнятий, але за стіл не зібрались) згорає, гроші повертаються
export const DUEL_TURN_MS = 30_000;             // стільки є на хід; далі сервер ходить сам
export const DUEL_SPINS = 2;                    // стільки разів за дуель кожен може прокрутити барабан перед своїм пострілом
export const DUEL_SEEN_MS = 6000;               // гравець «за столом», якщо озивався не давніше

// Рівномірне ціле 0..n-1 з криптографічного генератора.
export function randomInt(n) {
  const a = new Uint32Array(1), limit = Math.floor(2 ** 32 / n) * n;
  do crypto.getRandomValues(a); while (a[0] >= limit);
  return a[0] % n;
}

// Комісія й виплата переможцю (його ставка + ставка суперника − комісія), у цілих доларах.
export const duelFee = (amount) => Math.floor((amount * DUEL_FEE_PCT) / 100);
export const duelPrize = (amount) => amount * 2 - duelFee(amount);

// Барабан після прокрутки: rand(n) → ціле 0..n-1. Повертає натискання курка по черзі: false — клац, true — постріл (завжди останній).
export function rollShots(bullets, rand = randomInt) {
  const chambers = Array(DUEL_CHAMBERS).fill(false);
  const free = chambers.map((_, i) => i);
  for (let left = bullets; left > 0; left--) chambers[free.splice(rand(free.length), 1)[0]] = true;
  const start = rand(DUEL_CHAMBERS), shots = [];
  for (let i = 0; i < DUEL_CHAMBERS; i++) { const hit = chambers[(start + i) % DUEL_CHAMBERS]; shots.push(hit); if (hit) break; }
  return shots;
}

// Один крок живої дуелі. d — дуель зі status "live"; i — хто діє (0 — хто викликав, 1 — кого викликали); act — "seen" | "draw" | "spin" | "pull" | null.
// live.log — що вже сталося з барабаном, по порядку: "S" — прокрутили (перед своїм пострілом), "c" — клац, "b" — постріл; live.passed — клацань після останньої прокрутки.
// Спершу сервер доганяє прострочені ходи, потім виконує дію. Повертає { next, result } (result — підсумок, якщо пролунав постріл) або null, якщо нічого не змінилось.
function run(d, i, act, pick, rand, t) {
  const n = structuredClone(d), L = n.live;
  let changed = false, result = null;
  const names = [d.challengerName, d.opponentName], ids = [d.challengerId, d.opponentId];
  const one = (who, a, p, base) => {
    if (a === "draw") {                                   // хто перший схопив сірник — тягне; другому лишається інший
      const short = rand(2) === 1;
      L.match = { by: who, pick: p, short }; L.first = L.turn = short ? who : 1 - who; L.phase = "spin";
    } else if (a === "spin") {
      n.secret = { seq: rollShots(d.bullets, rand) }; L.passed = 0;
      if (L.phase === "shoot") { L.spins[who]--; L.log.push("S"); return null; }      // прокрутка посеред дуелі: хід і час лишаються ті самі
      L.shots = []; L.log = []; L.spins = [DUEL_SPINS, DUEL_SPINS]; L.phase = "shoot";
    } else {
      const hit = n.secret.seq[L.passed++]; L.shots.push(hit); L.log.push(hit ? "b" : "c");
      if (hit) return { first: L.first, shots: L.shots, log: L.log, match: L.match, winnerId: ids[1 - L.turn], winnerName: names[1 - L.turn], fee: duelFee(d.amount), prize: duelPrize(d.amount), resolvedAt: t };
      L.turn = 1 - L.turn;
    }
    L.deadline = base + DUEL_TURN_MS; return null;
  };
  const ACT = { draw: "draw", spin: "spin", shoot: "pull" };
  while (!result && L.phase !== "wait" && t > L.deadline) {   // час вийшов — хід робить сервер
    result = L.phase === "draw" ? one(rand(2), "draw", rand(2), L.deadline) : one(L.turn, ACT[L.phase], 0, L.deadline);
    changed = true;
  }
  if (result || !act) return changed ? { next: n, result } : null;
  if (act === "seen") {
    if (L.phase !== "wait") return changed ? { next: n, result } : null;
    L.seen[i] = t;
    if (t - L.seen[1 - i] <= DUEL_SEEN_MS) { L.phase = "draw"; L.deadline = t + DUEL_TURN_MS; }   // обоє за столом — тягнемо сірники
    return { next: n, result };
  }
  const respin = act === "spin" && L.phase === "shoot";
  if ((ACT[L.phase] !== act && !respin) || (act !== "draw" && L.turn !== i)) fail(409, "not_your_turn");
  if (respin && !L.spins[i]) fail(409, "no_spins");
  if (act === "draw" && pick !== 0 && pick !== 1) fail(400, "bad_request");
  result = one(i, act, pick, t);
  return { next: n, result };
}

/**
 * store (async); усі зміни атомарні й спрацьовують лише якщо дуель досі у версії d.ver (інакше false — хтось устиг раніше):
 *   balance(userId) → число
 *   get(id) → duel | null; list(userId) → [duel] (де людина — учасник, плюс чужі відкриті виклики без суперника; відкриті, живі й останні завершені)
 *   pendingCount(userId) → скільки відкритих викликів людина кинула
 *   create(duel) → bool — списати ставку з того, хто викликав (якщо вистачає), і записати виклик
 *   accept(duel, ts) → bool — лише з pending, де суперник — duel.opponentId або ще ніхто: списати його ставку (якщо вистачає), записати суперника й перевести в live з duel.live
 *   save(duel) → bool — лише live: записати live + secret
 *   finish(duel, result) → bool — лише live: записати підсумок і зарахувати виграш переможцю
 *   close(duel, status, ts) → bool — з pending або live: статус declined | cancelled | expired і повернення ставок усім, хто їх вніс
 * duel = { id, challengerId, challengerName, opponentId, opponentName, amount, bullets, status, ts, ver,
 *          live?: { phase: wait|draw|spin|shoot, seen: [ts, ts], acceptedAt, match?, first?, turn?, shots?, log?, passed?, spins?: [n, n], deadline? }, secret?,
 *          winnerId?, winnerName?, first?, shots?, log?, match?, fee?, prize?, resolvedAt? }
 * opts.listMembers() → [{ id, name }]; opts.rand(n); opts.now()
 * opts.notify(kind, duel) — необовʼязково: "challenge" (особистий виклик кинуто) | "open" (відкритий виклик усім) | "accepted" (виклик прийнято); помилки сповіщення грі не заважають
 */
export function createDuelApi(store, opts = {}) {
  const now = () => (opts.now ? opts.now() : Date.now());
  const members = async () => (opts.listMembers ? await opts.listMembers() : []);
  const rand = opts.rand || randomInt;
  const notify = async (kind, d) => { try { await opts.notify?.(kind, d); } catch (e) { console.warn("duel notify", e); } };
  const pub = (d) => { const { secret, ...rest } = d; return rest; };       // де патрони — клієнтам не кажемо
  const mine = async (u, id, status = "pending") => {
    if (!idOk(id)) fail(400, "bad_request");
    const d = (await store.get(id)) || fail(404, "not_found");
    if (d.challengerId !== u.id && d.opponentId !== u.id) fail(404, "not_found");
    if (status && d.status !== status) fail(409, "already_handled");
    return d;
  };
  // Крок живої дуелі з повтором: якщо хтось записав раніше (інша версія) — перечитуємо й пробуємо ще раз.
  const step = async (d, i, act, pick) => {
    for (let tries = 0; d?.status === "live" && tries < 4; tries++) {
      const t = now();
      if (d.live.phase === "wait" && t - d.live.acceptedAt > DUEL_TTL_MS) { await store.close(d, "expired", t); return store.get(d.id); }
      const r = run(d, i, act, pick, rand, t);
      if (!r) return d;
      if (await (r.result ? store.finish(r.next, r.result) : store.save(r.next))) return store.get(d.id);
      d = await store.get(d.id);
    }
    if (act && act !== "seen") fail(409, d?.status === "live" ? "busy" : "already_handled");
    return d;
  };
  const state = async (u) => {
    let list = await store.list(u.id);
    // прострочені виклики закриваємо, щойно хтось із двох зайшов у кабінет
    const old = list.filter((d) => d.status === "pending" && now() - d.ts > DUEL_TTL_MS);
    if (old.length) for (const d of old) await store.close(d, "expired", now());
    const live = list.filter((d) => d.status === "live");                  // живі дуелі доганяємо навіть коли за столом нікого
    for (const d of live) await step(d, -1, null);
    if (old.length || live.length) list = await store.list(u.id);
    return {
      me: { id: u.id, name: u.name }, balance: await store.balance(u.id), maxBet: DUEL_MAX_BET, feePct: DUEL_FEE_PCT, chambers: DUEL_CHAMBERS,
      members: (await members()).filter((m) => m.id !== u.id).map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
      duels: list.map(pub), turnMs: DUEL_TURN_MS, spins: DUEL_SPINS, serverTime: now(),
    };
  };

  const routes = {
    "GET /contracts/duel/state": state,

    "POST /contracts/duel/challenge": async (u, b) => {
      const amount = b?.amount, bullets = b?.bullets;
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > DUEL_MAX_BET) fail(400, "bad_amount");
      if (!Number.isInteger(bullets) || bullets < 1 || bullets > DUEL_CHAMBERS) fail(400, "bad_bullets");
      // opponentId "*" — відкритий виклик: суперника ще немає, прийняти може будь-хто з сімʼї (хто перший)
      const opponent = b?.opponentId === "*" ? { id: "", name: "" }
        : String(b?.opponentId || "") === u.id ? fail(400, "self_duel") : (await members()).find((m) => m.id === String(b?.opponentId || "")) || fail(404, "no_opponent");
      if ((await store.pendingCount(u.id)) >= DUEL_MAX_PENDING) fail(409, "too_many");
      const duel = { id: newId(), challengerId: u.id, challengerName: String(u.name || "").slice(0, 60), opponentId: opponent.id, opponentName: String(opponent.name || "").slice(0, 60),
        amount, bullets, status: "pending", ts: now() };
      if (!(await store.create(duel))) fail(409, "insufficient");
      await notify(opponent.id ? "challenge" : "open", duel);
      return state(u);
    },

    "POST /contracts/duel/accept": async (u, b) => {
      if (!idOk(b?.id)) fail(400, "bad_request");
      let d = (await store.get(b.id)) || fail(404, "not_found");
      if (d.challengerId === u.id) fail(403, "forbidden");
      if (d.opponentId && d.opponentId !== u.id) fail(404, "not_found");
      if (d.status !== "pending") fail(409, "already_handled");
      d = { ...d, opponentId: u.id, opponentName: String(u.name || "").slice(0, 60) };        // відкритий виклик дістається тому, хто прийняв
      if (now() - d.ts > DUEL_TTL_MS) { await store.close(d, "expired", now()); fail(409, "already_handled"); }
      const t = now();
      if (!(await store.accept({ ...d, live: { phase: "wait", seen: [0, 0], acceptedAt: t } }, t))) fail(409, (await store.balance(u.id)) < d.amount ? "insufficient" : "already_handled");
      await notify("accepted", d);
      return { duel: pub(await store.get(d.id)), ...(await state(u)) };
    },

    // Стіл: гравець озивається раз на секунду й отримує свіжий стан (заодно сервер доганяє прострочені ходи).
    "POST /contracts/duel/live": async (u, b) => {
      const d = await mine(u, b?.id, null);
      return { duel: pub(await step(d, d.challengerId === u.id ? 0 : 1, "seen")), serverTime: now() };
    },

    // Хід: act = "draw" (pick 0|1 — який сірник) | "spin" (перший раз — зарядити й крутнути; далі — прокрутка перед своїм пострілом) | "pull".
    "POST /contracts/duel/act": async (u, b) => {
      if (!["draw", "spin", "pull"].includes(b?.act)) fail(400, "bad_request");
      const d = await mine(u, b?.id, "live");
      return { duel: pub(await step(d, d.challengerId === u.id ? 0 : 1, b.act, b.pick)), serverTime: now() };
    },

    "POST /contracts/duel/decline": async (u, b) => {
      const d = await mine(u, b?.id);
      if (!(await store.close(d, d.challengerId === u.id ? "cancelled" : "declined", now()))) fail(409, "already_handled");
      return state(u);
    },
  };

  return async function handle(method, path, body, user) {
    const fn = routes[`${method} ${path}`];
    if (!fn) return { status: 404, data: { ok: false, error: "not_found" } };
    if (!user?.id) return { status: 401, data: { ok: false, error: "unauthorized" } };
    try { return { status: 200, data: { ok: true, ...(await fn(user, body)) } }; }
    catch (e) {
      if (e instanceof ApiError) return { status: e.status, data: { ok: false, error: e.message } };
      console.error("duel api", e);
      return { status: 500, data: { ok: false, error: "server_error" } };
    }
  };
}
