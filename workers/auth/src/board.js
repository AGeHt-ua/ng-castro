// Дошка сімʼї (головна кабінету) — маршрути /board/* і подарунок на день народження.
//   GET  /board/state   → { ok, me, tags, gift, posts, birthdays }
//   POST /board/post    { post: { id?, title, text, tag, pinned } }   — керівництво; нове оголошення бот дублює в Discord → { discord: true|false }
//   POST /board/delete  { id }                                         — керівництво
//   GET  /board/map → { ok, items, minRank, canEdit }; POST /board/map/item { item }, /board/map/delete { id } — керівництво і звання від minRank;
//   POST /board/map/access { minRank } — керівництво. Закрита карта сімʼї (кабінет → «Карта»).
//   GET  /board/points  → { ok, points }                               — відкрито всім: точки на карті сторінки «Сімʼя»
//   POST /board/point   { point: { id?, name, note, X, Y } }, POST /board/point/delete { id }   — керівництво
// Правила — у спільному ядрі cabinet/board-core.js. Оголошення лежать у D1 (bd_posts), таблиці створюються самі.
// Подарунок: Cron воркера раз на день після 09:00 за Києвом питає бота, у кого сьогодні день народження,
// і зараховує BIRTHDAY_GIFT на рахунок (ct_ledger, kind 'gift', ref birthday:<рік> — двічі за рік неможливо).
import { createBoardApi, BIRTHDAY_GIFT } from "../../../cabinet/board-core.js";
import { d1ContractsStore, familyMembers } from "./contracts.js";
import { memberInfo } from "./live.js";
import { kyiv } from "./ng.js";

const parse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS bd_posts (id TEXT PRIMARY KEY, data TEXT NOT NULL DEFAULT '{}', pinned INTEGER NOT NULL DEFAULT 0, ts INTEGER NOT NULL)`,
  "CREATE TABLE IF NOT EXISTS bd_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
];
const ready = new WeakSet();
const ensure = async (db) => { if (!ready.has(db)) { await db.batch(SCHEMA.map((q) => db.prepare(q))); ready.add(db); } };
const rowPost = (r) => ({ ...parse(r.data, {}), id: r.id, pinned: !!r.pinned, ts: Number(r.ts) });
const todayKyiv = (ms = Date.now()) => { const [y, m, d] = kyiv(ms).date.split("-").map(Number); return { y, m, d }; };

export function d1BoardStore(db) {
  return {
    async listPosts(limit) {
      await ensure(db);
      return ((await db.prepare("SELECT * FROM bd_posts ORDER BY pinned DESC, ts DESC LIMIT ?").bind(limit).all()).results || []).map(rowPost);
    },
    async getPost(id) { await ensure(db); const r = await db.prepare("SELECT * FROM bd_posts WHERE id = ?").bind(id).first(); return r ? rowPost(r) : null; },
    async putPost(p) {
      await ensure(db);
      const { id, pinned, ts, ...d } = p;
      await db.prepare("INSERT INTO bd_posts (id, data, pinned, ts) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, pinned = excluded.pinned")
        .bind(id, JSON.stringify(d), pinned ? 1 : 0, ts).run();
    },
    async delPost(id) { await ensure(db); await db.prepare("DELETE FROM bd_posts WHERE id = ?").bind(id).run(); },
    // shortcut: увесь список одним записом, останній запис перемагає; окрема таблиця — якщо точки правитимуть кілька людей одночасно
    async getPoints() {
      await ensure(db);
      const list = parse((await db.prepare("SELECT value FROM bd_meta WHERE key = 'map_points'").first())?.value, []);
      return Array.isArray(list) ? list : [];
    },
    async getMap() {
      await ensure(db);
      const m = parse((await db.prepare("SELECT value FROM bd_meta WHERE key = 'family_map'").first())?.value, null);
      return { minRank: Number(m?.minRank) || 0, items: Array.isArray(m?.items) ? m.items : [] };
    },
    async setMap(m) {
      await ensure(db);
      await db.prepare("INSERT INTO bd_meta (key, value) VALUES ('family_map', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(m)).run();
    },
    async setPoints(list) {
      await ensure(db);
      await db.prepare("INSERT INTO bd_meta (key, value) VALUES ('map_points', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(list)).run();
    },
  };
}

/** Раз на день: +BIRTHDAY_GIFT кожному, в кого сьогодні день народження. Викликається з Cron щохвилини. */
export async function birthdayTick(env, callCabinet, now = Date.now()) {
  const db = env.GAME_DB;
  if (!db) return { ok: false };
  const k = kyiv(now);
  if (k.hour < 9) return { ok: true, early: true };            // разом із привітанням бота о 09:00
  await ensure(db);
  if ((await db.prepare("SELECT value FROM bd_meta WHERE key = 'birthday_day'").first())?.value === k.date) return { ok: true, done: true };
  const { status, data } = await callCabinet(env, "members", {});
  if (status !== 200 || !data?.ok || !Array.isArray(data.members)) return { ok: false };   // бот недоступний — спробуємо наступної хвилини
  const rows = data.members.filter((m) => m.birthday_today && /^\d{5,25}$/.test(String(m.id))).map((m) => ({
    userId: String(m.id), userName: String(m.name || m.id).slice(0, 60), amount: BIRTHDAY_GIFT, kind: "gift",
    ref: `birthday:${k.date.slice(0, 4)}`, note: "🎂 Подарунок від сімʼї на день народження",
  }));
  await d1ContractsStore(db).credit(rows);
  await db.prepare("INSERT INTO bd_meta (key, value) VALUES ('birthday_day', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k.date).run();
  return { ok: true, paid: rows.length };
}

let cached = null;
/** handleBoard(request, env, url, { getSession, callCabinet, json }) */
export async function handleBoard(request, env, url, h) {
  if (request.method === "GET" && url.pathname === "/board/points") {   // публічно: карту бачать і гості сайту
    return h.json(request, env, { ok: true, points: env.GAME_DB ? await d1BoardStore(env.GAME_DB).getPoints() : [] });
  }
  const session = await h.getSession(request, env);
  if (!session) return h.json(request, env, { ok: false, error: "unauthorized" }, 401);
  if (!env.GAME_DB) return h.json(request, env, { ok: false, error: "not_configured" }, 503);
  const userId = String(session.user.id);
  const info = await memberInfo(env, userId, h.callCabinet);
  if (!info.ok) {
    return info.unavailable
      ? h.json(request, env, { ok: false, error: "bot_unreachable" }, 503)
      : h.json(request, env, { ok: false, error: "no_access" }, 403);
  }
  let body = null;
  if (request.method === "POST") {
    const raw = await request.text();
    if (raw.length > 20_000) return h.json(request, env, { ok: false, error: "too_big" }, 413);
    try { body = raw ? JSON.parse(raw) : {}; } catch { return h.json(request, env, { ok: false, error: "bad_json" }, 400); }
  }
  if (!cached || cached.db !== env.GAME_DB) {
    cached = { db: env.GAME_DB, handle: createBoardApi(d1BoardStore(env.GAME_DB), { listMembers: () => familyMembers(env, h.callCabinet), today: () => todayKyiv() }) };
  }
  const user = { id: userId, name: session.user.name || session.user.username || "Discord", lead: info.lead };
  // звання потрібне лише карті (хто може ставити точки); бот не відповів — звання 0, тобто без права редагувати
  if (url.pathname.startsWith("/board/map")) {
    user.rank = await h.callCabinet(env, "state", { user_id: userId }).then((r) => Number(r.data?.member?.rank?.level) || 0, () => 0);
  }
  const { status, data } = await cached.handle(request.method, url.pathname, body, user);
  // нове оголошення (не правка) бот дублює в Discord-канал; не вийшло — запис на дошці лишається, сайт про це скаже
  if (status === 200 && url.pathname === "/board/post" && !data.post.editedAt) {
    const { title, text, tag, byName } = data.post;
    data.discord = await h.callCabinet(env, "board_post", { title, text, tag, by: byName }).then((r) => r.status === 200 && !!r.data?.ok, () => false);
  }
  return h.json(request, env, data, status);
}
