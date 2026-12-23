// Гроші кабінету на справжньому SQL воркера (D1 → node:sqlite у памʼяті). Запуск: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { splitPayout, createContractsApi } from "../cabinet/contracts-core.js";
import { createShopApi } from "../cabinet/shop-core.js";
import { d1ContractsStore, handleContracts, settleInvites, mgLog } from "../workers/auth/src/contracts.js";
import { d1ShopStore } from "../workers/auth/src/shop.js";
import * as Empire from "../workers/auth/src/empire.js";
import { handleCash, cashBotReview } from "../workers/auth/src/cash.js";

// Мінімальний D1: prepare().bind().first/all/run і batch.
function d1() {
  const db = new DatabaseSync(":memory:");
  for (const m of ["0001_empire", "0002_incidents", "0004_contracts"]) db.exec(readFileSync(new URL(`../workers/auth/migrations/${m}.sql`, import.meta.url), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    runSync: () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
    async run() { return this.runSync(); },
  });
  // batch у справжньому D1 — одна транзакція: чужі запити між її кроками не вклинюються, тож і тут виконуємо без пауз
  return { prepare: (sql) => stmt(sql), async batch(list) { return list.map((s) => s.runSync()); } };
}
const lead = { id: "100001", name: "Lead", lead: true };
const lead2 = { id: "100002", name: "Lead Two", lead: true };
const member = { id: "200001", name: "Member", lead: false };

test("splitPayout: частки в цілих доларах разом дорівнюють пулу", () => {
  const out = splitPayout(1000, [{ id: "a", pct: 33.3 }, { id: "b", pct: 33.3 }, { id: "c", pct: 33.4 }]);
  assert.equal(out.reduce((a, x) => a + x.amount, 0), 1000);
});

test("звіт: гроші зараховуються один раз, друга перевірка — «вже перевірено»", async () => {
  const store = d1ContractsStore(d1());
  const api = createContractsApi(store);
  const { data: st } = await api("GET", "/contracts/state", null, member);
  const contractId = st.contracts[0].id;
  const { data: made } = await api("POST", "/contracts/report", { contractId, shots: ["a".repeat(20)], shares: { [member.id]: 100 } }, member);
  assert.equal(made.ok, true);
  const id = made.report.id;
  const [a, b] = await Promise.all([
    api("POST", "/contracts/review", { id, accept: true, profit: 1000, payoutPct: 75 }, lead),
    api("POST", "/contracts/review", { id, accept: false, reason: "ні" }, lead2),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const again = await api("POST", "/contracts/review", { id, accept: true, profit: 1000, payoutPct: 75 }, lead);
  assert.equal(again.status, 409);
  const report = await store.getReport(id);
  const wallet = await store.wallet(member.id);
  assert.equal(wallet.balance, report.status === "accepted" ? 750 : 0);   // статус і рахунок не розходяться
});

test("магазин: без грошей не купити; ліміт на людину тримає й сам SQL", async () => {
  const db = d1();
  const store = d1ShopStore(db);
  const api = createShopApi(store);
  const { data: made } = await api("POST", "/contracts/shop/item", { item: { title: "Форма", price: 100, limit: 1, stock: 5 } }, lead);
  const item = made.item;
  assert.equal((await api("POST", "/contracts/shop/buy", { itemId: item.id, price: 100 }, member)).data.error, "insufficient");
  await d1ContractsStore(db).credit([{ userId: member.id, userName: "Member", amount: 1000, kind: "manual", ref: "t1", note: "тест" }]);
  // два запити, які обидва пройшли попередню перевірку ліміту (гонка): другий має відбити сам запит списання
  const order = (id) => ({ id, userId: member.id, userName: "Member", itemId: item.id, title: item.title, emoji: "", qty: 1, price: 100, total: 100, comment: "", status: "pending", ts: Date.now() });
  assert.equal(await store.buy(order("o1"), item.limit), "ok");
  assert.equal(await store.buy(order("o2"), item.limit), "limit_reached");
  assert.equal(await store.balance(member.id), 900);
  assert.equal((await store.getItem(item.id)).stock, 4);
  // скасування повертає гроші й залишок рівно один раз
  const o = await store.getOrder("o1");
  assert.equal(await store.cancel(o, { handledBy: "Member", handledAt: Date.now(), reason: "" }), true);
  assert.equal(await store.cancel(o, { handledBy: "Member", handledAt: Date.now() + 1, reason: "" }), false);
  assert.equal(await store.balance(member.id), 1000);
  assert.equal((await store.getItem(item.id)).stock, 5);
});

test("гра: два запити на одному стані — другий запис відхилено", async () => {
  const db = d1();
  const now = Date.now();
  const fresh = (await Empire.loadState(db, "u1", now)).state;
  await Empire.saveState(db, "u1", { name: "P" }, fresh);
  const a = (await Empire.loadState(db, "u1", now + 1000)).state;
  const b = (await Empire.loadState(db, "u1", now + 1000)).state;
  Empire.settle(a, now + 1000); Empire.settle(b, now + 2000);
  await Empire.saveState(db, "u1", { name: "P" }, a);
  await assert.rejects(Empire.saveState(db, "u1", { name: "P" }, b), /conflict/);
});

// ---- дошка й подарунок на день народження ----
import { upcomingBirthdays, createBoardApi, BIRTHDAY_GIFT } from "../cabinet/board-core.js";
import { d1BoardStore, birthdayTick } from "../workers/auth/src/board.js";

test("дні народження: порядок, сьогодні, перехід через рік, 29.02", () => {
  const list = upcomingBirthdays([
    { id: "1", name: "A", birth_date: "05.01" }, { id: "2", name: "B", birth_date: "21.12" }, { id: "3", name: "C", birth_date: "29.02" },
    { id: "4", name: "D", birth_date: "" }, { id: "5", name: "E", birth_date: "31.02" },
  ], { y: 2026, m: 12, d: 21 });
  assert.deepEqual(list.map((b) => [b.id, b.inDays]), [["2", 0], ["1", 15], ["3", 69]]);   // 29.02 у 2027 → 28.02
});

test("подарунок: раз на рік, не раніше 09:00 за Києвом, повтор не дублює", async () => {
  const db = d1();
  const env = { GAME_DB: db };
  let calls = 0;
  const bot = async () => { calls++; return { status: 200, data: { ok: true, members: [{ id: "200001", name: "Member", birthday_today: true }, { id: "200002", name: "Other", birthday_today: false }] } }; };
  const at = (h) => Date.UTC(2026, 11, 21, h - 2);                       // Київ узимку = UTC+2
  assert.equal((await birthdayTick(env, bot, at(8))).early, true);
  assert.equal((await birthdayTick(env, bot, at(9))).paid, 1);
  assert.equal((await birthdayTick(env, bot, at(15))).done, true);       // того ж дня бота вдруге не питаємо
  assert.equal(calls, 1);
  const store = d1ContractsStore(db);
  assert.equal((await store.wallet("200001")).balance, BIRTHDAY_GIFT);
  assert.equal((await store.wallet("200002")).balance, 0);
  await db.prepare("DELETE FROM bd_meta").run();                         // навіть якщо позначку дня втрачено — вдруге не платимо
  await birthdayTick(env, bot, at(16));
  assert.equal((await store.wallet("200001")).balance, BIRTHDAY_GIFT);
});

test("дошка: пише лише керівництво, закріплене — першим", async () => {
  const api = createBoardApi(d1BoardStore(d1()), { listMembers: async () => [{ id: "1", name: "A", birth_date: "22.12" }], today: () => ({ y: 2026, m: 12, d: 21 }) });
  assert.equal((await api("POST", "/board/post", { post: { title: "x" } }, member)).status, 403);
  await api("POST", "/board/post", { post: { title: "Перше", pinned: true } }, lead);
  await api("POST", "/board/post", { post: { title: "Друге", text: "a\n\n\n\nb", tag: "news" } }, lead);
  const { data } = await api("GET", "/board/state", null, member);
  assert.deepEqual(data.posts.map((p) => p.title), ["Перше", "Друге"]);
  assert.equal(data.posts[1].text, "a\n\nb");
  assert.equal(data.birthdays[0].inDays, 1);
  assert.equal((await api("POST", "/board/delete", { id: data.posts[0].id }, member)).status, 403);
  // закрита карта: редагують керівництво і звання від minRank; зона — щонайменше 3 вершини
  const sgt = { id: "30", name: "Сержант", lead: false, rank: 3 };
  const zone = { kind: "zone", name: "Наша зона", shape: [[0, 0], [100, 0], [100, 100]] };
  assert.equal((await api("POST", "/board/map/item", { item: zone }, sgt)).status, 403);          // minRank 0 — лише керівництво
  assert.equal((await api("POST", "/board/map/access", { minRank: 3 }, sgt)).status, 403);
  await api("POST", "/board/map/access", { minRank: 3 }, lead);
  assert.equal((await api("POST", "/board/map/item", { item: zone }, { ...sgt, rank: 2 })).status, 403);
  assert.equal((await api("POST", "/board/map/item", { item: { ...zone, shape: [[0, 0], [1, 1]] } }, sgt)).data.error, "bad_shape");
  const z = (await api("POST", "/board/map/item", { item: zone }, sgt)).data.item;
  assert.equal(z.color, "#e0182d");
  await api("POST", "/board/map/item", { item: { kind: "point", name: "Схрон", X: 5, Y: 6, icon: "📦" } }, lead);
  const seen = (await api("GET", "/board/map", null, member)).data;
  assert.deepEqual([seen.items.map((i) => i.kind).join(), seen.canEdit, seen.minRank], ["zone,point", false, 3]);
  assert.equal((await api("POST", "/board/map/delete", { id: z.id }, member)).status, 403);
  assert.equal((await api("POST", "/board/map/delete", { id: z.id }, sgt)).data.items.length, 1);
  // точки карти: тільки керівництво, координати в межах карти, правка не плодить дублікати
  assert.equal((await api("POST", "/board/point", { point: { name: "Склад", X: 10, Y: 20 } }, member)).status, 403);
  assert.equal((await api("POST", "/board/point", { point: { name: "Склад", X: 99999, Y: 20 } }, lead)).data.error, "bad_coords");
  assert.equal((await api("POST", "/board/point", { point: { name: "Склад", X: "", Y: 20 } }, lead)).data.error, "bad_coords");
  const made = (await api("POST", "/board/point", { point: { name: "Склад", X: 10.4, Y: -20 } }, lead)).data.point;
  assert.deepEqual([made.X, made.Y], [10, -20]);
  assert.equal((await api("POST", "/board/point", { point: { id: made.id, name: "Склад", icon: "<img>", X: 1, Y: 1 } }, lead)).data.point.icon, "");
  assert.equal((await api("POST", "/board/point", { point: { id: made.id, name: "Склад", icon: "📦", X: 1, Y: 1 } }, lead)).data.point.icon, "📦");
  await api("POST", "/board/point", { point: { id: made.id, name: "Склад 2", X: 0, Y: 0 } }, lead);
  assert.deepEqual((await api("GET", "/board/points", null, member)).data.points.map((p) => p.name), ["Склад 2"]);
  assert.equal((await api("POST", "/board/point/delete", { id: made.id }, lead)).data.points.length, 0);
});

// ---- рулетка ----
import { payout, cleanBet, colorOf, createRouletteApi, ROULETTE_MAX_BET } from "../cabinet/roulette-core.js";
import { d1RouletteStore } from "../workers/auth/src/roulette.js";

test("рулетка: виплати — колір і парність ×2, число ×36, на зеро колір і парність повертають половину", () => {
  const bet = (type, value) => ({ type, value, amount: 100 });
  assert.deepEqual([colorOf(0), colorOf(1), colorOf(2), colorOf(19), colorOf(20)], ["green", "red", "black", "red", "black"]);
  assert.equal(Array.from({ length: 37 }, (_, n) => colorOf(n)).filter((c) => c === "red").length, 18);
  assert.equal(payout(bet("color", "red"), 1), 200);
  assert.equal(payout(bet("color", "red"), 2), 0);
  assert.equal(payout(bet("color", "black"), 2), 200);
  assert.equal(payout(bet("parity", "even"), 2), 200);
  assert.equal(payout(bet("parity", "odd"), 2), 0);
  assert.equal(payout(bet("number", 17), 17), 3600);
  assert.equal(payout(bet("number", 17), 18), 0);
  assert.equal(payout(bet("number", 0), 0), 3600);
  for (const b of [bet("color", "red"), bet("color", "black"), bet("parity", "even"), bet("parity", "odd")]) assert.equal(payout(b, 0), 50);
  assert.equal(payout({ type: "color", value: "red", amount: 1 }, 0), 0);        // пів долара не повертається
  assert.equal(payout({ type: "number", value: 5, amount: 100 }, 0), 0);
  // на всіх 37 числах: прості ставки виграють 18 разів, число — один
  const wins = (b) => Array.from({ length: 37 }, (_, n) => payout(b, n)).filter((x) => x > b.amount).length;
  assert.deepEqual([wins(bet("color", "black")), wins(bet("parity", "odd")), wins(bet("number", 5))], [18, 18, 1]);
});

test("рулетка: ставка — лише ціле число від 1 до межі, відомий тип", () => {
  for (const amount of [0, -5, 1.5, "100", NaN, Infinity, ROULETTE_MAX_BET + 1, null]) assert.throws(() => cleanBet({ type: "color", value: "red", amount }), /bad_amount/);
  for (const [type, value] of [["color", "green"], ["parity", "x"], ["number", 37], ["number", -1], ["number", 1.5], ["number", "7"], ["dozen", 1]]) assert.throws(() => cleanBet({ type, value, amount: 10 }), /bad_bet/);
  assert.deepEqual(cleanBet({ type: "number", value: 0, amount: ROULETTE_MAX_BET, extra: 1 }), { type: "number", value: 0, amount: ROULETTE_MAX_BET });
});

test("рулетка: рахунок змінює лише сервер, у мінус не піти, паралельні спіни не подвоюють", async () => {
  const db = d1();
  const store = d1RouletteStore(db);
  let next = 2;                                                           // чорне, парне
  const api = createRouletteApi(store, { spin: () => next });
  const spin = (b) => api("POST", "/contracts/roulette/spin", b, member);
  assert.equal((await spin({ type: "color", value: "red", amount: 10 })).data.error, "insufficient");   // порожній рахунок
  await d1ContractsStore(db).credit([{ userId: member.id, userName: "Member", amount: 1000, kind: "manual", ref: "r1", note: "тест" }]);
  const lost = (await spin({ type: "color", value: "red", amount: 300 })).data;
  assert.deepEqual([lost.number, lost.win, lost.delta, lost.balance], [2, 0, -300, 700]);
  const won = (await spin({ type: "parity", value: "even", amount: 200 })).data;
  assert.deepEqual([won.win, won.delta, won.balance], [400, 200, 900]);
  next = 7;
  assert.equal((await spin({ type: "number", value: 7, amount: 10 })).data.balance, 900 + 350);
  assert.equal((await spin({ type: "color", value: "red", amount: 1251 })).data.error, "insufficient");
  assert.equal((await spin({ type: "color", value: "red", amount: 12.5 })).status, 400);
  // два спіни на весь рахунок одночасно (зеро — повертається половина): проходить один
  next = 0;
  const both = await Promise.all([spin({ type: "color", value: "red", amount: 1250 }), spin({ type: "color", value: "black", amount: 1250 })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await store.balance(member.id), 625);
  // заробіток для ТОПу рулетка не чіпає; у русі по рахунку — по рядку на спін
  const wallet = await d1ContractsStore(db).wallet(member.id);
  assert.equal(wallet.earned, 0);
  assert.equal(wallet.history.filter((h) => h.kind === "roulette").length, 4);
});

// ---- дуель «російська рулетка» ----
import { rollShots, duelFee, duelPrize, createDuelApi, DUEL_MAX_BET, DUEL_MAX_PENDING, DUEL_TTL_MS, DUEL_TURN_MS } from "../cabinet/duel-core.js";
import { d1DuelStore } from "../workers/auth/src/duel.js";

test("дуель: барабан — клаци до першого пострілу; комісія 10 %", () => {
  const seq = (...v) => { let i = 0; return () => v[i++]; };
  assert.deepEqual(rollShots(1, seq(3, 0)), [false, false, false, true]);      // 1 патрон у каморі 3, барабан став на 0
  assert.deepEqual(rollShots(1, seq(3, 3)), [true]);
  assert.deepEqual(rollShots(2, seq(0, 0, 5)), [false, true]);                  // патрони в каморах 0 і 1, старт із 5
  for (let b = 1; b <= 6; b++) for (let i = 0; i < 200; i++) {
    const r = rollShots(b);
    assert.ok(r.length >= 1 && r.length <= 7 - b && r.at(-1) === true && r.slice(0, -1).every((s) => s === false));
  }
  assert.deepEqual([duelFee(1000), duelPrize(1000), duelFee(15), duelPrize(15), duelPrize(1)], [100, 1900, 1, 29, 2]);
});

test("дуель: ставки блокуються, переможець отримує банк мінус комісію, повернення й виграш — один раз", async () => {
  const db = d1();
  const store = d1DuelStore(db);
  const a = { id: "300001", name: "Ann" }, b = { id: "300002", name: "Bob" }, c = { id: "300003", name: "Cat" };
  let clock = 1_000_000, script = [];
  const sent = [];                                                         // сповіщення в Discord: кого викликали й чий виклик прийняли
  const api = createDuelApi(store, { listMembers: async () => [a, b, c], now: () => clock++, rand: () => script.shift() ?? 0,
    notify: async (kind, d) => { sent.push(kind + ":" + (kind === "accepted" ? d.challengerId : d.opponentId)); throw new Error("бот недоступний"); } });
  const bal = (u) => store.balance(u.id);
  const credit = (u, amount, ref) => d1ContractsStore(db).credit([{ userId: u.id, userName: u.name, amount, kind: "manual", ref, note: "тест" }]);
  const challenge = (u, o, amount, bullets = 1) => api("POST", "/contracts/duel/challenge", { opponentId: o.id, amount, bullets }, u);
  await credit(a, 1000, "d1"); await credit(b, 500, "d2");
  // перевірки виклику
  assert.equal((await challenge(a, a, 100)).data.error, "self_duel");
  assert.equal((await challenge(a, { id: "999999" }, 100)).data.error, "no_opponent");
  for (const amount of [0, -1, 1.5, "100", DUEL_MAX_BET + 1]) assert.equal((await challenge(a, b, amount)).data.error, "bad_amount");
  for (const bullets of [0, 7, 1.5, "2"]) assert.equal((await challenge(a, b, 100, bullets)).data.error, "bad_bullets");
  assert.equal((await challenge(a, b, 1001)).data.error, "insufficient");
  // виклик: ставку списано одразу
  const st = (await challenge(a, b, 400)).data;
  const id = st.duels[0].id;
  assert.deepEqual([st.balance, st.duels[0].status, await bal(a)], [600, "pending", 600]);
  // чужий не може ні прийняти, ні скасувати; той, хто викликав, — не може прийняти сам
  assert.equal((await api("POST", "/contracts/duel/accept", { id }, c)).status, 404);
  assert.equal((await api("POST", "/contracts/duel/decline", { id }, c)).status, 404);
  assert.equal((await api("POST", "/contracts/duel/accept", { id }, a)).status, 403);
  // прийняли двічі одночасно: ставку суперника списано один раз, дуель чекає, поки обоє сядуть за стіл
  const both = await Promise.all([api("POST", "/contracts/duel/accept", { id }, b), api("POST", "/contracts/duel/accept", { id }, b)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  const live = async (u) => (await api("POST", "/contracts/duel/live", { id }, u)).data.duel;
  const act = (u, name, pick) => api("POST", "/contracts/duel/act", { id, act: name, pick }, u);
  assert.deepEqual([await bal(a), await bal(b), (await live(a)).live.phase], [600, 100, "wait"]);
  assert.deepEqual(sent, ["challenge:" + b.id, "accepted:" + a.id]);                        // по одному, і збій бота грі не завадив
  assert.equal((await api("POST", "/contracts/duel/decline", { id }, a)).status, 409);      // прийняту дуель не скасувати
  assert.equal((await api("POST", "/contracts/duel/live", { id }, c)).status, 404);
  assert.equal((await live(b)).live.phase, "draw");                                         // обоє за столом — сірники
  // сірники: хто схопив першим — тягне; коротка → він перший
  assert.equal((await act(a, "pull")).data.error, "not_your_turn");
  assert.equal((await act(a, "draw", 5)).data.error, "bad_request");
  script = [1];
  const drawn = (await act(a, "draw", 0)).data.duel.live;
  assert.deepEqual([drawn.phase, drawn.first, drawn.turn, drawn.match], ["spin", 0, 0, { by: 0, pick: 0, short: true }]);
  // барабан крутить лише перший; де патрон — у відповідях немає
  assert.equal((await act(b, "spin")).data.error, "not_your_turn");
  script = [2, 1];                                                                          // патрон у каморі 2, барабан став на 1 → клац, постріл
  const spun = await act(a, "spin");
  assert.equal(spun.data.duel.live.phase, "shoot");
  assert.ok(!JSON.stringify(spun.data).includes("seq") && !JSON.stringify((await api("GET", "/contracts/duel/state", null, b)).data).includes("seq"));
  // прокрутка перед своїм пострілом: барабан перемішано, хід і час ті самі; не у свій хід — не можна
  assert.equal((await act(b, "spin")).data.error, "not_your_turn");
  script = [2, 1];
  const re = (await act(a, "spin")).data.duel.live;
  script = [2, 1]; await act(a, "spin"); script = [2, 1];
  assert.equal((await act(a, "spin")).data.error, "no_spins");                              // лише дві прокрутки на гравця
  assert.deepEqual([re.phase, re.turn, (await live(a)).live.spins, (await live(a)).live.log, re.passed, re.deadline], ["shoot", 0, [0, 2], ["S", "S"], 0, spun.data.duel.live.deadline]);
  // двоє натискань одночасно — рахується одне; далі хід суперника
  const pulls = await Promise.all([act(a, "pull"), act(a, "pull")]);
  assert.deepEqual(pulls.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual([(await live(a)).live.shots, (await live(a)).live.turn], [[false], 1]);
  assert.equal((await act(a, "pull")).data.error, "not_your_turn");
  // суперник тягне час — через 30 с сервер тисне за нього: постріл, він програв
  clock += DUEL_TURN_MS + 1;
  const done = await live(a);
  assert.deepEqual([done.status, done.winnerId, done.first, done.shots, done.log, done.fee, done.prize, done.secret], ["done", a.id, 0, [false, true], ["S", "S", "c", "b"], 40, 760, undefined]);
  assert.deepEqual([await bal(a), await bal(b)], [600 + 760, 100]);
  assert.equal((await act(b, "pull")).status, 409);
  assert.equal((await live(b)).status, "done");
  assert.deepEqual([await bal(a), await bal(b)], [1360, 100]);
  // прийняли, але за стіл за добу не зібрались — ставки повертаються обом
  const id3 = (await challenge(b, a, 50)).data.duels.find((d) => d.status === "pending").id;
  assert.equal((await api("POST", "/contracts/duel/accept", { id: id3 }, a)).status, 200);
  assert.deepEqual([await bal(a), await bal(b)], [1310, 50]);
  clock += DUEL_TTL_MS + 1;
  await api("GET", "/contracts/duel/state", null, a); await api("GET", "/contracts/duel/state", null, b);
  assert.deepEqual([await bal(a), await bal(b), (await store.get(id3)).status], [1360, 100, "expired"]);
  // суперникові не вистачає грошей — дуель лишається відкритою, ніхто нічого не втрачає
  const id2 = (await challenge(a, c, 300, 6)).data.duels.find((d) => d.status === "pending").id;
  assert.equal((await api("POST", "/contracts/duel/accept", { id: id2 }, c)).data.error, "insufficient");
  assert.deepEqual([await bal(a), await bal(c), (await store.get(id2)).status], [1060, 0, "pending"]);
  // відмова й скасування повертають ставку рівно один раз
  const [x, y] = await Promise.all([api("POST", "/contracts/duel/decline", { id: id2 }, c), api("POST", "/contracts/duel/decline", { id: id2 }, a)]);
  assert.deepEqual([x.status, y.status].sort(), [200, 409]);
  assert.deepEqual([await bal(a), (await store.get(id2)).status], [1360, "declined"]);
  // не більше DUEL_MAX_PENDING відкритих викликів; прострочені закриваються самі з поверненням
  for (let i = 0; i < DUEL_MAX_PENDING; i++) assert.equal((await challenge(a, b, 10)).status, 200);
  assert.equal((await challenge(a, b, 10)).data.error, "too_many");
  assert.equal(await bal(a), 1360 - 10 * DUEL_MAX_PENDING);
  clock += DUEL_TTL_MS + 1;
  const late = (await api("GET", "/contracts/duel/state", null, b)).data;
  assert.equal(late.duels.filter((d) => d.status === "pending").length, 0);
  assert.equal(await bal(a), 1360);
  // відкритий виклик («пошук суперника»): бачать усі, приймає перший — і лише його ставку списано
  await credit(c, 100, "d3");
  const open = (await api("POST", "/contracts/duel/challenge", { opponentId: "*", amount: 100, bullets: 1 }, a)).data.duels.find((d) => d.status === "pending");
  assert.equal(sent.at(-1), "open:");                                                       // оголошення в канал, без адресата
  assert.deepEqual([open.opponentId, (await api("GET", "/contracts/duel/state", null, c)).data.duels.some((d) => d.id === open.id)], ["", true]);
  assert.equal((await api("POST", "/contracts/duel/accept", { id: open.id }, a)).status, 403);
  assert.equal((await api("POST", "/contracts/duel/decline", { id: open.id }, b)).status, 404);
  const race = await Promise.all([api("POST", "/contracts/duel/accept", { id: open.id }, b), api("POST", "/contracts/duel/accept", { id: open.id }, c)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const taken = await store.get(open.id), winner = race[0].status === 200 ? b : c, other = winner === b ? c : b;
  assert.deepEqual([taken.status, taken.opponentId, await bal(winner), await bal(other)], ["live", winner.id, 0, 100]);
  assert.equal((await api("POST", "/contracts/duel/live", { id: open.id }, other)).status, 404);
  clock += DUEL_TTL_MS + 1;                                                                 // за стіл не сіли — ставки назад
  await api("GET", "/contracts/duel/state", null, a);
  assert.deepEqual([await bal(a), await bal(b), await bal(c)], [1360, 100, 100]);
  // загалом гроші не зʼявились нізвідки: було 1600, зникла лише комісія 40
  assert.equal((await bal(a)) + (await bal(b)) + (await bal(c)), 1600 - 40);
});

test("каса: поповнення — лише після підтвердження й один раз; вивід — не більше, ніж є", async () => {
  const env = { GAME_DB: d1() }, bot = async () => ({ status: 200, data: { ok: true } });
  const cash = (m, p, b, u) => handleCash(env, m, "/contracts/cash/" + p, b, u, bot);
  const store = d1ContractsStore(env.GAME_DB), bal = async () => (await store.wallet(member.id)).balance;
  // поповнення: без скріншота не приймається; до підтвердження рахунок не міняється
  assert.equal((await cash("POST", "request", { kind: "deposit", amount: 500 }, member)).data.error, "shot_required");
  const dep = (await cash("POST", "request", { kind: "deposit", amount: 500, shot: "a".repeat(20) }, member)).data.id;
  assert.equal(await bal(), 0);
  assert.equal((await cash("POST", "review", { id: dep, accept: true }, member)).status, 403);
  assert.equal((await cash("GET", "state", null, lead)).data.queue.length, 1);
  const two = await Promise.all([cash("POST", "review", { id: dep, accept: true }, lead), cash("POST", "review", { id: dep, accept: true }, lead2)]);
  assert.deepEqual([two.map((r) => r.status).sort(), await bal()], [[200, 409], 500]);
  // вивід: не більше за рахунок, разом з уже поданими заявками
  assert.equal((await cash("POST", "request", { kind: "withdraw", amount: 600 }, member)).data.error, "insufficient");
  const out = (await cash("POST", "request", { kind: "withdraw", amount: 400 }, member)).data.id;
  assert.equal((await cash("POST", "request", { kind: "withdraw", amount: 200 }, member)).data.error, "insufficient");
  assert.equal(await bal(), 100);
  assert.equal((await cash("GET", "state", null, lead)).data.queue[0].balance, 500);   // керівник бачить рахунок до цієї заявки
  await store.credit([{ userId: member.id, userName: "Member", amount: -100, kind: "shop", ref: "spent" }]);
  assert.equal((await cash("POST", "review", { id: out, accept: false }, lead)).status, 200);
  assert.equal(await bal(), 400);
  // кнопка в Discord (бот) — той самий шлях
  const out2 = (await cash("POST", "request", { kind: "withdraw", amount: 200 }, member)).data.id;
  const viaBot = { id: out2, accept: true, reviewer_id: lead.id, reviewer_name: "Lead" };
  assert.deepEqual([(await cashBotReview(env, viaBot)).status, (await cashBotReview(env, viaBot)).data.error, await bal()], [200, "already_reviewed", 200]);
});

test("керівництво: вручну змінити баланс учасника не можна", async () => {
  const env = { GAME_DB: d1() };
  const h = {
    getSession: async () => ({ user: lead }), json: (_r, _e, data, status = 200) => ({ data, status }),
    callCabinet: async () => ({ status: 200, data: { ok: true, access: true, leadership: true } }),
  };
  const url = new URL("https://auth.test/contracts/manage");
  const post = (body) => handleContracts(new Request(url, { method: "POST", body: JSON.stringify(body) }), env, url, h);
  const r = await post({ action: "balance", target_id: member.id, target_name: member.name, amount: 500, note: "тест" });
  assert.deepEqual([r.status, r.data.error], [400, "invalid_action"]);
  assert.equal((await d1ContractsStore(env.GAME_DB).wallet(member.id)).balance, 0);
});

test("каса: гроші під заявку на вивід заблоковані — витратити їх, поки керівник видає готівку, не можна", async () => {
  const env = { GAME_DB: d1() }, bot = async () => ({ status: 200, data: { ok: true } });
  const cash = (p, b, u) => handleCash(env, "POST", "/contracts/cash/" + p, b, u, bot);
  const store = d1ContractsStore(env.GAME_DB), bal = async () => (await store.wallet(member.id)).balance;
  await store.credit([{ userId: member.id, userName: "Member", amount: 1000, kind: "contract", ref: "w1" }]);
  // дві паралельні заявки на всю суму — проходить лише одна
  const two = await Promise.all([1, 2].map(() => cash("request", { kind: "withdraw", amount: 1000 }, member)));
  assert.deepEqual([two.map((r) => r.status).sort(), await bal()], [[200, 409], 0]);
  const id = two.find((r) => r.status === 200).data.id;
  // відхилили — гроші повертаються рівно один раз
  assert.equal((await cash("review", { id, accept: false }, lead)).status, 200);
  assert.equal((await cash("review", { id, accept: false }, lead2)).data.error, "already_reviewed");
  assert.equal(await bal(), 1000);
  // підтвердили — вдруге не списуємо
  const ok = (await cash("request", { kind: "withdraw", amount: 400 }, member)).data.id;
  assert.equal((await cash("review", { id: ok, accept: true }, lead)).status, 200);
  assert.equal(await bal(), 600);
  // не більше 3 заявок на розгляді, навіть якщо надіслати всі разом
  const many = await Promise.all(Array.from({ length: 6 }, () => cash("request", { kind: "deposit", amount: 5, shot: "a".repeat(20) }, member)));
  assert.equal(many.filter((r) => r.status === 200).length, 3);
});

test("каса: заявка на вивід, подана до блокування грошей, списується при підтвердженні й лише якщо грошей вистачає", async () => {
  const env = { GAME_DB: d1() }, bot = async () => ({ status: 200, data: { ok: true } });
  const review = (id, accept) => handleCash(env, "POST", "/contracts/cash/review", { id, accept }, lead, bot);
  const store = d1ContractsStore(env.GAME_DB), bal = async () => (await store.wallet(member.id)).balance;
  await store.credit([{ userId: member.id, userName: "Member", amount: 500, kind: "contract", ref: "w1" }]);
  await handleCash(env, "GET", "/contracts/cash/state", null, lead, bot);
  for (const [id, amount] of [["old1", 300], ["old2", 300], ["old3", 50]])
    await env.GAME_DB.prepare("INSERT INTO cash_requests (id, user_id, kind, amount, ts) VALUES (?, ?, 'withdraw', ?, 1)").bind(id, member.id, amount).run();
  assert.equal((await review("old1", true)).status, 200);
  assert.equal((await review("old2", true)).data.error, "insufficient");
  assert.equal((await review("old3", false)).status, 200);
  assert.equal(await bal(), 200);
});

test("звіт: перевірений не видалити; без списку сімʼї — лише від себе", async () => {
  const store = d1ContractsStore(d1()), api = createContractsApi(store);
  const contractId = (await api("GET", "/contracts/state", null, member)).data.contracts[0].id;
  const send = (shares) => api("POST", "/contracts/report", { contractId, shots: ["a".repeat(20)], participants: Object.keys(shares), shares }, member);
  assert.equal((await send({ [member.id]: 10, 999999: 90 })).data.error, "bad_shares");
  const { id } = (await send({ [member.id]: 100 })).data.report;
  await api("POST", "/contracts/review", { id, accept: true, profit: 1000, payoutPct: 75 }, lead);
  assert.equal((await api("POST", "/contracts/report/delete", { id }, lead)).status, 409);
  assert.equal((await store.getReport(id)).status, "accepted");
});

test("права: керівника зняли — гроші він не рухає одразу, а не через 10 хвилин кешу", async () => {
  const env = { GAME_DB: d1() }; let leadership = true;
  const h = {
    getSession: async () => ({ user: lead }), json: (_r, _e, data, status = 200) => ({ data, status }),
    callCabinet: async () => ({ status: 200, data: { ok: true, access: true, leadership } }),
  };
  const post = (path) => { const url = new URL("https://auth.test" + path); return handleContracts(new Request(url, { method: "POST", body: '{"id":"x"}' }), env, url, h); };
  assert.equal((await post("/contracts/cash/review")).status, 404);
  leadership = false;
  for (const path of ["/contracts/cash/review", "/contracts/review", "/contracts/manage", "/contracts/shop/item"]) assert.equal((await post(path)).status, 403, path);
});

test("собі не схвалює ніхто, крім голови (OWNER_ID): каса на сайті й у Discord, звіти, видача в магазині", async () => {
  const env = { GAME_DB: d1(), OWNER_ID: lead2.id }, bot = async () => ({ status: 200, data: { ok: true } });
  const cash = (p, b, u) => handleCash(env, "POST", "/contracts/cash/" + p, b, u, bot);
  const deposit = async (u) => (await cash("request", { kind: "deposit", amount: 500, shot: "a".repeat(20) }, u)).data.id;
  const store = d1ContractsStore(env.GAME_DB), bal = async (u) => (await store.wallet(u.id)).balance;
  const own = await deposit(lead);
  assert.equal((await cash("review", { id: own, accept: true }, lead)).data.error, "own_request");
  assert.equal((await cashBotReview(env, { id: own, accept: true, reviewer_id: lead.id, reviewer_name: "Lead" })).data.error, "own_request");
  assert.equal(await bal(lead), 0);
  assert.equal((await cash("review", { id: own, accept: true }, lead2)).status, 200);
  assert.equal((await cash("review", { id: await deposit(lead2), accept: true }, lead2)).status, 200);
  assert.deepEqual([await bal(lead), await bal(lead2)], [500, 500]);
  const head = { ...lead2, owner: true };
  // звіт: керівник серед учасників, хоч подав його інший
  const api = createContractsApi(store, { listMembers: () => [lead, lead2, member] });
  const contractId = (await api("GET", "/contracts/state", null, member)).data.contracts[0].id;
  const { id } = (await api("POST", "/contracts/report", { contractId, shots: ["a".repeat(20)], participants: [lead.id, lead2.id], shares: { [member.id]: 0, [lead.id]: 50, [lead2.id]: 50 } }, member)).data.report;
  const accept = (u) => api("POST", "/contracts/review", { id, accept: true, profit: 100, payoutPct: 100 }, u);
  assert.equal((await accept(lead)).data.error, "own_request");
  assert.equal((await accept(head)).status, 200);
  // магазин — через справжній маршрут воркера (owner визначає він сам за OWNER_ID)
  const shop = (path, body, user) => {
    const url = new URL("https://auth.test/contracts/shop/" + path);
    return handleContracts(new Request(url, { method: "POST", body: JSON.stringify(body) }), env, url, {
      getSession: async () => ({ user }), json: (_r, _e, data, status = 200) => ({ data, status }),
      callCabinet: async () => ({ status: 200, data: { ok: true, access: true, leadership: true } }),
    });
  };
  const { item } = (await shop("item", { item: { title: "X", price: 1 } }, lead)).data;
  const buy = async (u) => (await shop("buy", { itemId: item.id, price: 1 }, u)).data.order.id;
  const mine = await buy(lead);
  assert.equal((await shop("deliver", { id: mine }, lead)).data.error, "own_request");
  assert.equal((await shop("deliver", { id: mine }, lead2)).status, 200);
  assert.equal((await shop("deliver", { id: await buy(lead2) }, lead2)).status, 200);
});

test("журнал: казино окремо від решти рахунку, пошук за іменем і статиком, лише для керівництва", async () => {
  const env = { GAME_DB: d1() };
  let leadership = true;
  const get = (path) => { const url = new URL("https://auth.test/contracts/manage/" + path); return handleContracts(new Request(url), env, url, {
    getSession: async () => ({ user: leadership ? lead : member }), json: (_r, _e, data, status = 200) => ({ data, status }),
    callCabinet: async () => ({ status: 200, data: { ok: true, access: true, leadership } }),
  }); };
  const refs = async (path) => (await get(path)).data.logs.map((l) => l.note);
  assert.deepEqual(await refs("casino"), []);                                       // порожня база — без помилки
  const row = (u, kind, note) => ({ userId: u.id, userName: u.name, amount: -5, kind, ref: note, note });
  await d1ContractsStore(env.GAME_DB).credit([row(member, "roulette", "r"), row(member, "contract", "c"), row(lead2, "duel", "d"), row({ id: "300001", name: "Іван_" }, "blackjack", "b")]);
  assert.deepEqual(await refs("casino"), ["b", "d", "r"]);
  assert.deepEqual(await refs("casino?kind=duel"), ["d"]);
  assert.deepEqual(await refs("casino?q=MEMB"), ["r"]);
  assert.deepEqual(await refs("casino?q=_"), ["b"]);                                // «_» — звичайний символ
  assert.deepEqual(await refs(`casino?q=777&ids=${lead2.id}`), ["d"]);              // статик → id учасника
  assert.deepEqual(await refs("casino?q=777"), []);
  const last = (await get("casino")).data.logs[0].id;
  assert.deepEqual(await refs("casino?before=" + last), ["d", "r"]);
  await mgLog(env.GAME_DB, lead, "rank", member, {}); await mgLog(env.GAME_DB, lead2, "rates", null, {});
  const acts = async (path) => (await get(path)).data.logs.map((l) => l.action);
  assert.deepEqual(await acts("log"), ["rates", "rank"]);
  assert.deepEqual(await acts("log?q=member"), ["rank"]);
  assert.deepEqual(await acts(`log?q=777&ids=${lead2.id}`), ["rates"]);
  leadership = false;
  const { memberInfo } = await import("../workers/auth/src/live.js");
  await memberInfo(env, member.id, async () => ({ status: 200, data: { ok: true, access: true, leadership: false } }), true);
  assert.equal((await get("casino")).status, 403);
});

test("запрошення: за одну людину платимо один раз, навіть якщо вдруге її запросив інший", async () => {
  const db = d1(), rates = { piar: { amount: 100, since: Date.UTC(2026, 0, 1) } };
  const inv = [{ id: "300001", name: "New", in_family: true, join_date: "05.05.2026" }];
  const pay = (id) => settleInvites(db, [{ id, name: id, dept: "piar", invites: inv }], rates);
  await mgLog(db, lead, "test", null, {});
  await d1ContractsStore(db).wallet("-");
  assert.deepEqual([await pay("200001"), await pay("200001"), await pay("200002")], [1, 0, 0]);
});

// ---- блекджек проти дилера ----
import { score, isBlackjack, settle, newDeck, createBlackjackApi, BLACKJACK_MAX_BET } from "../cabinet/blackjack-core.js";
import { d1BlackjackStore } from "../workers/auth/src/blackjack.js";

const cards = (s) => (s ? s.split(" ") : []);
const bjId = (n) => `hand-${String(n).padStart(16, "0")}`;
// Стіл із підкладеною колодою: порядок роздачі — гравець, дилер (відкрита), гравець, дилер (закрита), далі добір.
async function bjTable(money = 1000) {
  const db = d1(), store = d1BlackjackStore(db);
  let next = "";
  const api = createBlackjackApi(store, { deck: () => cards(next) });
  if (money) await d1ContractsStore(db).credit([{ userId: member.id, userName: "Member", amount: money, kind: "manual", ref: "bj", note: "тест" }]);
  return { db, store, bal: () => store.balance(member.id), state: () => api("GET", "/contracts/blackjack/state", null, member),
    deal: (n, amount, deck, user = member) => { next = deck; return api("POST", "/contracts/blackjack/deal", { id: bjId(n), amount }, user); },
    act: (n, act, ver, user = member) => api("POST", "/contracts/blackjack/act", { id: bjId(n), act, ver }, user) };
}

test("блекджек: очки — туз 11 або 1, картинки по 10; колода — 52 різні карти", () => {
  for (const [hand, total] of [["AS KD", 21], ["AS AD", 12], ["AS AD AH AC", 14], ["AS 9D AH", 21], ["AS 6D KH", 17], ["TS JD QH", 30], ["AS 5D 5H", 21], ["AS KD QH", 21], ["9S 8D", 17]]) assert.equal(score(cards(hand)), total, hand);
  assert.equal(isBlackjack(cards("AS TD")), true);
  assert.equal(isBlackjack(cards("7S 7D 7H")), false);
  const deck = newDeck();
  assert.equal(new Set(deck).size, 52);
  assert.notDeepEqual(newDeck(), deck);
});

test("блекджек: виплати — 3:2, ×2, нічия повертає ставку", () => {
  const r = (p, d, stake = 100) => { const x = settle(cards(p), cards(d), stake); return [x.result, x.payout]; };
  assert.deepEqual(r("AS KD", "9S 9D"), ["blackjack", 250]);
  assert.deepEqual(r("AS KD", "7S 7D 7H"), ["blackjack", 250]);      // звичайні 21 слабші за блекджек
  assert.deepEqual(r("AS KD", "AH QD"), ["push", 100]);
  assert.deepEqual(r("7S 7D 7H", "AH QD"), ["lose", 0]);
  assert.deepEqual(r("AS KD", "9S 9D", 15), ["blackjack", 37]);       // 22,5 → 22: пів долара не платимо
  assert.deepEqual(r("KS 9D", "KD 8H"), ["win", 200]);
  assert.deepEqual(r("KS 2D", "KD 6H 9S"), ["win", 200]);
  assert.deepEqual(r("KS 8D", "KD 8H"), ["push", 100]);
  assert.deepEqual(r("KS 7D", "KD 8H"), ["lose", 0]);
  assert.deepEqual(r("KS 7D 9H", "KD 6H 9S"), ["bust", 0]);           // перебір програє, хоч би що було в дилера
});

test("блекджек: ставка — ціле число до межі й не більше рахунку; id обовʼязковий", async () => {
  const t = await bjTable(500), deck = "KS 6D 9S KD 5H";
  for (const amount of [0, -5, 1.5, "100", null, BLACKJACK_MAX_BET + 1]) assert.equal((await t.deal(1, amount, deck)).data.error, "bad_amount");
  assert.equal((await t.deal(1, 501, deck)).data.error, "insufficient");
  assert.equal((await t.state()).data.hand, null);                    // без грошей роздачі немає
  assert.equal(await t.bal(), 500);
  const api = createBlackjackApi(t.store);
  assert.equal((await api("POST", "/contracts/blackjack/deal", { amount: 10 }, member)).status, 400);
  assert.equal((await api("POST", "/contracts/blackjack/deal", { id: bjId(1), amount: 10 }, null)).status, 401);
});

test("блекджек: закрита карта й колода не виходять назовні; роздача відновлюється; хід — лише власника", async () => {
  const t = await bjTable(), dealt = await t.deal(1, 100, "KS 6D 5S 9D 2H 3C 8H");
  const { hand, balance } = dealt.data;
  assert.equal(balance, 900);                                         // ставку списано одразу
  assert.deepEqual([hand.player, hand.dealer, hand.playerScore, hand.dealerScore], [cards("KS 5S"), ["6D"], 15, 6]);
  const restored = (await t.state()).data;                            // «перезавантажили сторінку»
  assert.deepEqual(restored.hand, hand);
  const hit = await t.act(1, "hit", 0);
  for (const r of [dealt, { data: restored }, hit]) assert.doesNotMatch(JSON.stringify(r.data), /9D|3C|8H|deck/);
  assert.equal((await t.act(1, "stand", 1, lead)).status, 404);
  assert.equal((await t.deal(1, 100, "", lead)).status, 404);
  assert.equal((await t.act(1, "double", 1)).data.error, "no_double");
  assert.equal((await t.deal(2, 100, "")).data.error, "hand_live");   // друга роздача — лише після першої
  const end = (await t.act(1, "stand", 1)).data;                      // 17 проти 6+9+3 = 18
  assert.deepEqual([end.hand.result, end.hand.dealer, end.balance], ["lose", cards("6D 9D 3C"), 900]);
  assert.equal((await t.state()).data.hand, null);
});

test("блекджек: дилер добирає до 16 і стоїть на мʼяких 17; 21 і перебір закінчують роздачу самі", async () => {
  const t = await bjTable();
  let r = (await (await t.deal(1, 100, "KS AD 8S 6D 5H"), t.act(1, "stand", 0))).data;
  assert.deepEqual([r.hand.dealer.length, r.hand.dealerScore, r.hand.result, r.balance], [2, 17, "win", 1100]);
  await t.deal(2, 100, "KS 6D 5S KD 6H 9C"); r = (await t.act(2, "hit", 0)).data;      // 21 — далі ходить дилер: 16 + 9
  assert.deepEqual([r.hand.playerScore, r.hand.dealerScore, r.hand.result, r.balance], [21, 25, "win", 1200]);
  await t.deal(3, 100, "KS 6D 5S KD KH 9C"); r = (await t.act(3, "hit", 0)).data;      // перебір — дилер не добирає
  assert.deepEqual([r.hand.result, r.hand.dealer, r.balance], ["bust", cards("6D KD"), 1100]);
  r = (await t.deal(4, 100, "AS 6D KS KD")).data;
  assert.deepEqual([r.hand.status, r.hand.result, r.balance], ["done", "blackjack", 1250]);
  r = (await t.deal(5, 100, "9S AD KS KD")).data;
  assert.deepEqual([r.hand.status, r.hand.result, r.balance], ["done", "lose", 1150]);
  r = (await t.deal(6, 100, "AS AD KS KD")).data;
  assert.deepEqual([r.hand.result, r.balance], ["push", 1150]);
  const wallet = await d1ContractsStore(t.db).wallet(member.id);
  assert.equal(wallet.earned, 0);                                     // на ТОП заробітку гра не впливає
});

test("блекджек: подвоєння — друга ставка, одна карта; без грошей — ні", async () => {
  const t = await bjTable(250);
  await t.deal(1, 100, "6S 6D 5S KD KH 2C");
  const r = (await t.act(1, "double", 0)).data;                       // 21 проти 18
  assert.deepEqual([r.hand.stake, r.hand.playerScore, r.hand.result, r.hand.payout, r.balance], [200, 21, "win", 400, 450]);
  await t.deal(2, 300, "6S 9D 5S KD KH");
  assert.equal((await t.act(2, "double", 0)).data.error, "insufficient");
  assert.equal(await t.bal(), 150);
  assert.equal((await t.state()).data.hand.canDouble, true);          // роздача жива, можна грати далі
  assert.equal((await t.act(2, "stand", 0)).data.hand.result, "lose");
});

test("блекджек: повторні й паралельні запити не списують і не платять двічі", async () => {
  const t = await bjTable();
  const count = (kind) => t.db.prepare("SELECT COUNT(*) AS n FROM ct_ledger WHERE ref LIKE ?").bind(kind + ":%").first().then((r) => r.n);
  // та сама роздача двічі одночасно й ще раз згодом
  const twin = await Promise.all([t.deal(1, 400, "6S 6D 5S KD KH 2C"), t.deal(1, 400, "6S 6D 5S KD KH 2C")]);
  assert.deepEqual(twin.map((r) => r.status), [200, 200]);
  assert.deepEqual(twin[0].data.hand, twin[1].data.hand);
  assert.equal(await t.bal(), 600);
  assert.equal((await t.deal(1, 400, "")).data.balance, 600);
  // подвоєння, «ще» й «досить» одночасно: спрацьовує одне, решта бачить його підсумок
  const race = await Promise.all([t.act(1, "double", 0), t.act(1, "double", 0), t.act(1, "stand", 0), t.act(1, "hit", 0)]);
  const last = (await t.act(1, "stand", 0)).data;
  assert.ok(race.every((r) => r.status === 200));
  assert.equal(last.hand.ver, 1);
  assert.equal(last.balance, 1000 - last.hand.stake + (last.hand.payout || 0));
  assert.deepEqual([await count("blackjack"), await count("blackjack-double"), await count("blackjack-win")], [1, last.hand.stake / 400 - 1, last.hand.payout ? 1 : 0]);
  if (last.hand.status === "live") await t.act(1, "stand", 1);
  // дві різні роздачі одночасно: незавершена лише одна, списано одну ставку
  const before = await t.bal();
  const two = await Promise.all([t.deal(2, 100, "KS 6D 5S 9D"), t.deal(3, 100, "KS 6D 5S 9D")]);
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await t.bal(), before - 100);
});

test("блекджек: хто програв перегони за хід, чужої виплати не запише", async () => {
  const t = await bjTable();
  await t.deal(1, 100, "KS 6D 5S KD 9H 2C");
  const a = await t.store.live(member.id), b = structuredClone(a);
  assert.equal(await t.store.save({ ...a, status: "done", result: "bust", payout: 0, resolvedAt: 5 }, 0), true);
  assert.equal(await t.store.save({ ...b, status: "done", result: "win", payout: 200, resolvedAt: 5 }, 0), false);
  assert.equal(await t.bal(), 900);
});

test("блекджек: маршрут воркера — потрібен вхід, гроші з рахунку ct_ledger", async () => {
  const env = { GAME_DB: d1() }; let session = { user: { id: "500001", name: "Player" } };
  const h = { getSession: async () => session, json: (_r, _e, data, status = 200) => ({ data, status }), callCabinet: async () => ({ status: 200, data: { ok: true, access: true, leadership: false } }) };
  const post = (body) => { const url = new URL("https://auth.test/contracts/blackjack/deal"); return handleContracts(new Request(url, { method: "POST", body: JSON.stringify(body) }), env, url, h); };
  await d1ContractsStore(env.GAME_DB).credit([{ userId: "500001", userName: "Player", amount: 100, kind: "manual", ref: "x", note: "" }]);
  const r = await post({ id: bjId(1), amount: 100 });
  assert.equal(r.status, 200);
  assert.equal(r.data.balance, r.data.hand.payout || 0);
  assert.equal((await post({ id: bjId(2), amount: 100_000 })).data.error, "bad_amount");
  session = null;
  assert.equal((await post({ id: bjId(3), amount: 10 })).status, 401);
});

test("блекджек: спліт — дві руки з окремими ставками, 21 після спліту платить 1:1", async () => {
  const t = await bjTable(1000);
  // 8+8 проти 6: перша рука 8+3, друга 8+K; перша бере 9 → 20, друга стоїть на 18; дилер 6+K+2 = 18
  await t.deal(1, 100, "8S 6D 8D KD KH 3C 9H 2C");
  let r = (await t.act(1, "split", 0)).data;
  assert.deepEqual([r.hand.player, r.hand.second, r.hand.turn, r.hand.stake, r.hand.canDouble, r.hand.canSplit, r.balance], [cards("8S 3C"), cards("8D KH"), 0, 200, false, false, 800]);
  assert.doesNotMatch(JSON.stringify(r), /"KD"|9H|2C|deck/);
  assert.deepEqual((await t.state()).data.hand, r.hand);              // відновлення посеред спліту
  assert.equal((await t.act(1, "double", 1)).data.error, "no_double");
  assert.equal((await t.act(1, "split", 1)).data.error, "no_split");
  assert.equal((await t.act(1, "split", 0)).data.balance, 800);        // повтор того самого запиту
  await t.act(1, "hit", 1); r = (await t.act(1, "stand", 2)).data;
  assert.equal(r.hand.turn, 1);
  r = (await t.act(1, "stand", 3)).data;
  assert.deepEqual([r.hand.result, r.hand.result2, r.hand.payout, r.balance], ["win", "push", 300, 1100]);
  // тузи: по одній карті й одразу підсумок; туз із десяткою — не блекджек
  await t.deal(2, 100, "AS 6D AD KD KH 5C 9H"); r = (await t.act(2, "split", 0)).data;
  assert.deepEqual([r.hand.status, r.hand.result, r.hand.result2, r.hand.payout, r.balance], ["done", "win", "win", 400, 1300]);
  // обидві руки перебрали — дилер не добирає
  await t.deal(3, 100, "KS 6D QD KD 5H 6C TH JC"); await t.act(3, "split", 0);
  await t.act(3, "hit", 1); r = (await t.act(3, "hit", 2)).data;
  assert.deepEqual([r.hand.result, r.hand.result2, r.hand.dealer.length, r.balance], ["bust", "bust", 2, 1100]);
});

test("блекджек: спліт — лише пара, лише з грошима на другу ставку й лише один раз", async () => {
  const t = await bjTable(150);
  await t.deal(1, 50, "8S 6D 9D KD 2H"); assert.equal((await t.act(1, "split", 0)).data.error, "no_split"); await t.act(1, "stand", 0);
  await t.db.prepare("UPDATE ct_ledger SET amount = 150 - (SELECT SUM(amount) FROM ct_ledger WHERE ref <> 'bj') WHERE ref = 'bj'").run();
  await t.deal(2, 100, "8S 6D 8D KD 3H 4C");
  assert.equal((await t.act(2, "split", 0)).data.error, "insufficient");
  assert.deepEqual([(await t.state()).data.hand.second, await t.bal()], [undefined, 50]);
  const rich = await bjTable(1000);
  await rich.deal(1, 100, "8S 6D 8D KD 3H 4C");
  const both = await Promise.all([rich.act(1, "split", 0), rich.act(1, "split", 0), rich.act(1, "double", 0)]);
  assert.ok(both.every((r) => r.status === 200));
  const h = both[0].data.hand;
  assert.equal(await rich.bal(), 1000 - h.stake + (h.payout || 0));
  assert.equal(h.stake, 200);
});
