// «Збір» і календар сімʼї для CASTRO CONTROL (раніше — бот CASTRO, тепер — сімʼя NG).
//
//   GET  /live/state   → { ok, can_lead, rally, events }
//   POST /live/action  { action: rally_start | rally_reply | rally_stop | event_add | event_delete, … }
//                      → { ok, message, rally, events }
//
// Учасник сімʼї — роль у Discord NG, керівництво — прапорець leadership від бота (як у кабінеті); обидва
// беруться з кешу ct_access (10 хв), який веде й contracts.js. Дані — в D1 GAME_DB, таблиці live_*
// створюються самі при першому зверненні.

const ACCESS_TTL_MS = 10 * 60 * 1000;
const ACCESS_STALE_MS = 24 * 60 * 60 * 1000;
const RALLY_MINUTES = [5, 10, 15, 30];
const EVENTS_AHEAD = 30;
const EVENT_KEEP_AFTER_S = 2 * 3600;          // подія видна ще 2 год після початку
const EVENT_MAX_AHEAD_S = 120 * 24 * 3600;

import { ngLight } from "./ng.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS live_rally (id TEXT PRIMARY KEY, text TEXT NOT NULL, by_id TEXT, by_name TEXT,
     created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, stopped INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS live_rally_reply (rally_id TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT,
     answer TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (rally_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS live_events (id TEXT PRIMARY KEY, title TEXT NOT NULL, note TEXT, starts_at INTEGER NOT NULL,
     by_id TEXT, by_name TEXT, created_at INTEGER NOT NULL)`,
];
let schemaReady = false;
const ensureSchema = async (db) => {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  schemaReady = true;
};

const nowS = () => Math.floor(Date.now() / 1000);
const str = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const newId = () => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

class LiveError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new LiveError(status, message); };

export async function memberInfo(env, userId, callCabinet, fresh = false) {
  const now = Date.now();
  const cached = await env.GAME_DB.prepare("SELECT ok, lead, checked_at FROM ct_access WHERE user_id = ?").bind(userId).first();
  if (!fresh && cached && now - Number(cached.checked_at) < ACCESS_TTL_MS) return { ok: !!cached.ok, lead: !!cached.lead };
  const { status, data } = await callCabinet(env, "state", { user_id: userId });
  if (status === 200 && data?.ok) {
    const ok = !!data.access, lead = !!(data.access && data.leadership);
    await env.GAME_DB.prepare("INSERT INTO ct_access (user_id, ok, lead, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET ok = excluded.ok, lead = excluded.lead, checked_at = excluded.checked_at")
      .bind(userId, ok ? 1 : 0, lead ? 1 : 0, now).run();
    return { ok, lead, reason: data.reason };
  }
  // бот недоступний: учасника пускаємо за добовим кешем, але без прав керівництва (гроші, звання)
  if (cached && cached.ok && now - Number(cached.checked_at) < ACCESS_STALE_MS) return { ok: true, lead: false };
  return { ok: false, unavailable: true };
}

// Поточний збір очима користувача; імена відповідей — лише керівництву.
async function rallyFor(db, user) {
  const row = await db.prepare("SELECT * FROM live_rally WHERE stopped = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 1")
    .bind(nowS()).first();
  if (!row) return null;
  const replies = (await db.prepare("SELECT user_id, user_name, answer FROM live_rally_reply WHERE rally_id = ? ORDER BY ts")
    .bind(row.id).all()).results || [];
  const going = replies.filter((r) => r.answer === "going");
  const declined = replies.filter((r) => r.answer === "no");
  const rally = {
    id: row.id, text: row.text, by_name: row.by_name || "Керівництво", expires_at: Number(row.expires_at),
    mine: (replies.find((r) => r.user_id === user.id) || {}).answer || (row.by_id === user.id ? "going" : ""),
    going: going.length, declined: declined.length,
  };
  if (user.lead) {
    rally.going_names = going.map((r) => r.user_name || r.user_id);
    rally.declined_names = declined.map((r) => r.user_name || r.user_id);
  }
  return rally;
}

async function eventsList(db) {
  const rows = (await db.prepare("SELECT * FROM live_events WHERE starts_at > ? ORDER BY starts_at LIMIT ?")
    .bind(nowS() - EVENT_KEEP_AFTER_S, EVENTS_AHEAD).all()).results || [];
  return rows.map((r) => ({ id: r.id, title: r.title, note: r.note || "", starts_at: Number(r.starts_at), by_name: r.by_name || "" }));
}

// ng — коротко про війни сімей з API NG (ng.js): застосунок нагадує про війни й показує результат.
const state = async (db, user, env) => ({ can_lead: user.lead, rally: await rallyFor(db, user), events: await eventsList(db), ng: await ngLight(env).catch(() => null) });

const ACTIONS = {
  async rally_start(db, user, body) {
    if (!user.lead) fail(403, "forbidden");
    const text = str(body.text, 160);
    if (!text) fail(400, "text_required");
    const minutes = RALLY_MINUTES.includes(Number(body.minutes)) ? Number(body.minutes) : 10;
    const created = nowS();
    await db.prepare("UPDATE live_rally SET stopped = 1 WHERE stopped = 0").run();
    await db.prepare("INSERT INTO live_rally (id, text, by_id, by_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(newId(), text, user.id, user.name, created, created + minutes * 60).run();
    return { message: `Збір оголошено на ${minutes} хв.` };
  },
  async rally_reply(db, user, body) {
    const answer = body.answer === "going" ? "going" : body.answer === "no" ? "no" : fail(400, "bad_answer");
    const row = await db.prepare("SELECT id FROM live_rally WHERE id = ? AND stopped = 0 AND expires_at > ?")
      .bind(str(body.rally_id, 40), nowS()).first();
    if (!row) fail(409, "rally_over");
    await db.prepare("INSERT INTO live_rally_reply (rally_id, user_id, user_name, answer, ts) VALUES (?, ?, ?, ?, ?) ON CONFLICT(rally_id, user_id) DO UPDATE SET answer = excluded.answer, user_name = excluded.user_name, ts = excluded.ts")
      .bind(row.id, user.id, user.name, answer, nowS()).run();
    return { message: answer === "going" ? "Відповідь: їду." : "Відповідь: не можу." };
  },
  async rally_stop(db, user) {
    if (!user.lead) fail(403, "forbidden");
    await db.prepare("UPDATE live_rally SET stopped = 1 WHERE stopped = 0").run();
    return { message: "Збір завершено." };
  },
  async event_add(db, user, body) {
    if (!user.lead) fail(403, "forbidden");
    const title = str(body.title, 80);
    const startsAt = Math.trunc(Number(body.starts_at));
    if (!title) fail(400, "title_required");
    if (!(startsAt > nowS() - 60) || startsAt > nowS() + EVENT_MAX_AHEAD_S) fail(400, "bad_time");
    await db.prepare("INSERT INTO live_events (id, title, note, starts_at, by_id, by_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(newId(), title, str(body.note, 200), startsAt, user.id, user.name, nowS()).run();
    return { message: "Подію додано." };
  },
  async event_delete(db, user, body) {
    if (!user.lead) fail(403, "forbidden");
    await db.prepare("DELETE FROM live_events WHERE id = ?").bind(str(body.event_id, 40)).run();
    return { message: "Подію видалено." };
  },
};

const MESSAGES = {
  forbidden: "Це доступно лише керівництву.",
  text_required: "Напишіть, куди й навіщо збір.",
  bad_answer: "Невідома відповідь.",
  rally_over: "Збір уже завершився.",
  title_required: "Вкажіть назву події.",
  bad_time: "Оберіть час події в майбутньому.",
};

/** handleLive(request, env, url, { getSession, callCabinet, json }) */
export async function handleLive(request, env, url, h) {
  const session = await h.getSession(request, env);
  if (!session) return h.json(request, env, { ok: false, error: "unauthorized" }, 401);
  if (!env.GAME_DB) return h.json(request, env, { ok: false, error: "not_configured" }, 503);
  const info = await memberInfo(env, String(session.user.id), h.callCabinet);
  if (!info.ok) {
    return info.unavailable
      ? h.json(request, env, { ok: false, error: "bot_unreachable" }, 503)
      : h.json(request, env, { ok: false, error: "no_access", reason: info.reason || "no_role" }, 403);
  }
  const db = env.GAME_DB;
  await ensureSchema(db);
  const user = { id: String(session.user.id), name: str(session.user.name || session.user.username || "Discord", 60), lead: info.lead };
  try {
    if (request.method === "GET" && url.pathname === "/live/state") {
      return h.json(request, env, { ok: true, ...(await state(db, user, env)) });
    }
    if (request.method === "POST" && url.pathname === "/live/action") {
      let body;
      try { body = await request.json(); } catch { body = null; }
      const name = String(body?.action || "");
      const action = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : null;
      if (!action) return h.json(request, env, { ok: false, error: "invalid_action" }, 400);
      const result = await action(db, user, body);
      return h.json(request, env, { ok: true, ...result, ...(await state(db, user, env)) });
    }
    return h.json(request, env, { ok: false, error: "not_found" }, 404);
  } catch (error) {
    if (error instanceof LiveError) {
      return h.json(request, env, { ok: false, error: error.message, message: MESSAGES[error.message] }, error.status);
    }
    console.error("live", error);
    return h.json(request, env, { ok: false, error: "server_error" }, 500);
  }
}
