// Гроші кабінету на справжньому SQL воркера (D1 → node:sqlite у памʼяті). Запуск: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { splitPayout, createContractsApi } from "../cabinet/contracts-core.js";
import { createShopApi } from "../cabinet/shop-core.js";
import { d1ContractsStore } from "../workers/auth/src/contracts.js";
import { d1ShopStore } from "../workers/auth/src/shop.js";
import * as Empire from "../workers/auth/src/empire.js";

// Мінімальний D1: prepare().bind().first/all/run і batch.
function d1() {
  const db = new DatabaseSync(":memory:");
  for (const m of ["0001_empire", "0002_incidents", "0004_contracts"]) db.exec(readFileSync(new URL(`../workers/auth/migrations/${m}.sql`, import.meta.url), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    async first() { return db.prepare(sql).get(...args) ?? null; },
    async all() { return { results: db.prepare(sql).all(...args) }; },
    async run() { return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
  });
  return { prepare: (sql) => stmt(sql), async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; } };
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
