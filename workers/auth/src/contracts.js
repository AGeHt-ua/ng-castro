// Звітність по контрактах — маршрути /contracts/* і сховище на D1 (таблиці ct_* з migrations/0004_contracts.sql).
// Звіти лежать у ct_contribs (run_id = id контракту, user_id = автор, data = учасники/скріншоти/статус).
// Права й перевірка даних — у спільному ядрі cabinet/contracts-core.js (той самий код, що й у демо кабінету).
import { createContractsApi } from "../../../cabinet/contracts-core.js";

const parse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const ACCESS_TTL_MS = 10 * 60 * 1000;
const ACCESS_STALE_MS = 24 * 60 * 60 * 1000;
const MEMBERS_TTL_MS = 10 * 60 * 1000;

// Рахунок учасника в доларах: кожен рядок — зарахування (+) чи списання (−). Створюється сам (0007_wallet.sql).
const LEDGER_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ct_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '',
     amount INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS ct_ledger_ref ON ct_ledger (ref, user_id) WHERE ref <> ''",
  "CREATE INDEX IF NOT EXISTS ct_ledger_user ON ct_ledger (user_id, ts DESC)",
];
let ledgerReady = false;

export function d1ContractsStore(db) {
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results || [];
  const ensureLedger = async () => { if (!ledgerReady) { await db.batch(LEDGER_SCHEMA.map((q) => db.prepare(q))); ledgerReady = true; } };
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const rowReport = (r) => ({ ...parse(r.data, {}), id: r.id, contractId: r.run_id, userId: r.user_id, userName: r.user_name, ts: r.ts });

  return {
    async listContracts() { return (await all("SELECT id, data FROM ct_contracts")).map((r) => ({ ...parse(r.data, {}), id: r.id })); },
    async putContract(c) { const { id, ...d } = c; await run("INSERT INTO ct_contracts (id, data, sort) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, sort = excluded.sort", id, JSON.stringify(d), Number(c.sort) || 100); },
    async delContract(id) { await run("DELETE FROM ct_contracts WHERE id = ?", id); },
    async seeded() { return !!(await first("SELECT value FROM ct_meta WHERE key = 'seeded'")); },
    async markSeeded() { await run("INSERT INTO ct_meta (key, value) VALUES ('seeded', '1') ON CONFLICT(key) DO NOTHING"); },

    async getReport(id) { const r = await first("SELECT * FROM ct_contribs WHERE id = ?", id); return r ? rowReport(r) : null; },
    async putReport(r) {
      const { id, contractId, userId, userName, ts, ...d } = r;
      await run("INSERT INTO ct_contribs (id, run_id, user_id, user_name, goal, amount, ts, data) VALUES (?, ?, ?, ?, 0, 0, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
        id, contractId, userId, userName, ts, JSON.stringify(d));
    },
    async delReport(id) { await run("DELETE FROM ct_contribs WHERE id = ?", id); },

    async credit(rows) {
      if (!rows.length) return;
      await ensureLedger();
      const ts = Date.now();
      await db.batch(rows.map((x) => db.prepare("INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(x.userId, x.userName || "", Math.trunc(x.amount), x.kind, x.ref || "", x.note || "", ts)));
    },
    async wallet(userId) {
      await ensureLedger();
      const sum = await first("SELECT COALESCE(SUM(amount), 0) AS balance, COALESCE(SUM(CASE WHEN kind = 'contract' THEN amount ELSE 0 END), 0) AS earned FROM ct_ledger WHERE user_id = ?", userId);
      const history = (await all("SELECT amount, kind, note, ts FROM ct_ledger WHERE user_id = ? ORDER BY ts DESC, id DESC LIMIT 30", userId));
      return { balance: Number(sum?.balance) || 0, earned: Number(sum?.earned) || 0, history };
    },
    async top(limit) {
      await ensureLedger();
      return (await all(`SELECT user_id AS id, MAX(user_name) AS name, SUM(amount) AS earned FROM ct_ledger WHERE kind = 'contract'
        GROUP BY user_id HAVING earned > 0 ORDER BY earned DESC LIMIT ?`, limit)).map((r) => ({ id: r.id, name: r.name || r.id, earned: Number(r.earned) || 0 }));
    },
    async listReports({ status, userId, limit }) {
      const n = limit || 50;
      if (userId) {
        // автор або учасник (id учасника лежить у data.participants[].id)
        return (await all("SELECT * FROM ct_contribs WHERE user_id = ? OR data LIKE ? ORDER BY ts DESC LIMIT ?", userId, `%"id":"${userId}"%`, n)).map(rowReport);
      }
      if (status === "reviewed") return (await all("SELECT * FROM ct_contribs WHERE json_extract(data, '$.status') IN ('accepted', 'rejected') ORDER BY ts DESC LIMIT ?", n)).map(rowReport);
      return (await all("SELECT * FROM ct_contribs WHERE json_extract(data, '$.status') = ? ORDER BY ts DESC LIMIT ?", status || "pending", n)).map(rowReport);
    },
  };
}

// Доступ сімʼї + «керівництво» з бота CASTRO NG (те саме, що вкладка «Керівництво» в кабінеті).
async function memberInfo(env, userId, callCabinet) {
  const now = Date.now();
  const cached = await env.GAME_DB.prepare("SELECT ok, lead, checked_at FROM ct_access WHERE user_id = ?").bind(userId).first();
  if (cached && now - Number(cached.checked_at) < ACCESS_TTL_MS) return { ok: !!cached.ok, lead: !!cached.lead };
  const { status, data } = await callCabinet(env, "state", { user_id: userId });
  if (status === 200 && data?.ok) {
    const ok = !!data.access, lead = !!(data.access && data.leadership);
    await env.GAME_DB.prepare("INSERT INTO ct_access (user_id, ok, lead, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET ok = excluded.ok, lead = excluded.lead, checked_at = excluded.checked_at")
      .bind(userId, ok ? 1 : 0, lead ? 1 : 0, now).run();
    return { ok, lead, reason: data.reason };
  }
  if (cached && cached.ok && now - Number(cached.checked_at) < ACCESS_STALE_MS) return { ok: true, lead: !!cached.lead };
  return { ok: false, unavailable: true };
}

// ---- Скріншоти звітів: KV PROFILES, ключ ct-shot:<id>, публічне посилання з випадковим id (для Discord) ----
const SHOT_TTL = 120 * 24 * 3600;
const SHOT_MAX = 2 * 1024 * 1024;
const SHOT_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PUBLIC_BASE = "https://auth.family-castro.com";
const SITE = "https://family-castro.com";
const shotUrl = (id) => `${PUBLIC_BASE}/contracts/shot/${id}`;
const randomId = () => { const b = new Uint8Array(18); crypto.getRandomValues(b); return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };

async function serveShot(env, id) {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(id) || !env.PROFILES) return new Response("Not found", { status: 404 });
  const { value, metadata } = await env.PROFILES.getWithMetadata(`ct-shot:${id}`, "arrayBuffer");
  if (!value) return new Response("Not found", { status: 404 });
  return new Response(value, { headers: { "Content-Type": metadata?.type || "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff" } });
}

// Список членів сімʼї для вибору учасників — з бота, кеш на 10 хв у памʼяті Worker-а.
let membersCache = { at: 0, list: [] };
async function listMembers(env, callCabinet) {
  if (Date.now() - membersCache.at < MEMBERS_TTL_MS && membersCache.list.length) return membersCache.list;
  const { status, data } = await callCabinet(env, "members", {});
  if (status === 200 && data?.ok && Array.isArray(data.members)) {
    membersCache = { at: Date.now(), list: data.members.map((m) => ({ id: String(m.id), name: String(m.name || m.id).slice(0, 60) })) };
  }
  return membersCache.list;
}

// ---- Панель керівництва: штат з бота (ранги, відділи, активність) + гроші й звіти з D1 ----
const STAFF_TTL_MS = 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;
let staffCache = { at: 0, data: null };
async function staffPanel(env, userId, callCabinet) {
  let bot = staffCache.data;
  if (!bot || Date.now() - staffCache.at > STAFF_TTL_MS) {
    const { status, data } = await callCabinet(env, "staff", { user_id: userId });
    if (status !== 200 || !data?.ok) return { status: status === 403 ? 403 : 503, data: { ok: false, error: status === 403 ? "forbidden" : (data?.error || "bot_unreachable") } };
    bot = data; staffCache = { at: Date.now(), data };
  }
  const db = env.GAME_DB;
  const store = d1ContractsStore(db);
  await store.wallet("-");                                   // створює ct_ledger, якщо його ще немає
  const since30 = Date.now() - 30 * DAY_MS;
  const money = new Map(((await db.prepare(`SELECT user_id, SUM(amount) AS total, SUM(CASE WHEN ts > ? THEN amount ELSE 0 END) AS d30
    FROM ct_ledger WHERE kind = 'contract' GROUP BY user_id`).bind(since30).all()).results || []).map((r) => [String(r.user_id), r]));
  const reports = new Map();
  const rows = (await db.prepare("SELECT data FROM ct_contribs WHERE ts > ? AND json_extract(data, '$.status') = 'accepted'").bind(since30).all()).results || [];
  for (const r of rows) for (const p of (parse(r.data, {}).participants || [])) reports.set(String(p.id), (reports.get(String(p.id)) || 0) + 1);
  const pending = await db.prepare("SELECT COUNT(*) AS n FROM ct_contribs WHERE json_extract(data, '$.status') = 'pending'").first();
  const paid = await db.prepare("SELECT COALESCE(SUM(amount), 0) AS total, COALESCE(SUM(CASE WHEN ts > ? THEN amount ELSE 0 END), 0) AS d30 FROM ct_ledger WHERE kind = 'contract'").bind(since30).first();
  const members = (bot.members || []).map((m) => {
    const w = money.get(String(m.id));
    return { ...m, money: { total: Number(w?.total) || 0, d30: Number(w?.d30) || 0 }, reports30: reports.get(String(m.id)) || 0 };
  });
  return { status: 200, data: { ...bot, members, reports: { pending: Number(pending?.n) || 0 }, paid: { total: Number(paid?.total) || 0, d30: Number(paid?.d30) || 0 } } };
}

let cached = null;
const apiFor = (env, callCabinet) => {
  if (!cached || cached.db !== env.GAME_DB) {
    cached = { db: env.GAME_DB, handle: createContractsApi(d1ContractsStore(env.GAME_DB), {
      listMembers: () => listMembers(env, callCabinet),
      // новий звіт → бот пише в канал керівництва
      onReport: async (r, c) => {
        await callCabinet(env, "report_new", {
          report_id: r.id, user_id: r.userId, user_name: r.userName, contract: c.title, issuer: c.issuer,
          participants: r.participants, comment: r.comment || "", shots: (r.shots || []).map(shotUrl), review_url: `${SITE}/cabinet/#reports`,
        });
      },
      // перевірка → бот пише в ЛС і в аудит (гроші вже на рахунках у D1; points = 0 — Е-балів більше немає)
      onReview: async ({ report, contract, status, reason, reviewer }) => {
        const { status: code, data } = await callCabinet(env, "report_review", {
          report_id: report.id, user_id: report.userId, contract: contract?.title || report.contractId, participants: report.participants,
          status, points: 0, payout: report.payout || null, reason, reviewer_id: reviewer.id, reviewer_name: reviewer.name,
        });
        if (code !== 200 || !data?.ok) throw new Error(data?.error || "bot_error");
      },
    }) };
  }
  return cached.handle;
};

/** handleContracts(request, env, url, { getSession, callCabinet, json }) */
export async function handleContracts(request, env, url, h) {
  // скріншот звіту — публічно за випадковим id (щоб показувався в Discord)
  if (request.method === "GET" && url.pathname.startsWith("/contracts/shot/")) return serveShot(env, url.pathname.slice("/contracts/shot/".length));
  const session = await h.getSession(request, env);
  if (!session) return h.json(request, env, { ok: false, error: "unauthorized" }, 401);
  if (!env.GAME_DB) return h.json(request, env, { ok: false, error: "not_configured" }, 503);
  const userId = String(session.user.id);
  const info = await memberInfo(env, userId, h.callCabinet);
  if (!info.ok) {
    return info.unavailable
      ? h.json(request, env, { ok: false, error: "bot_unreachable" }, 503)
      : h.json(request, env, { ok: false, error: "no_access", reason: info.reason || "no_role" }, 403);
  }
  // завантаження скріншота (тіло — сам файл, вже стиснутий у браузері)
  if (request.method === "POST" && url.pathname === "/contracts/shot") {
    const type = (request.headers.get("Content-Type") || "").split(";")[0].trim();
    if (!SHOT_TYPES.includes(type)) return h.json(request, env, { ok: false, error: "bad_type" }, 415);
    const buf = await request.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > SHOT_MAX) return h.json(request, env, { ok: false, error: "too_big" }, 413);
    if (!env.PROFILES) return h.json(request, env, { ok: false, error: "not_configured" }, 503);
    const id = randomId();
    await env.PROFILES.put(`ct-shot:${id}`, buf, { expirationTtl: SHOT_TTL, metadata: { type, user: userId, at: Date.now() } });
    return h.json(request, env, { ok: true, id, url: shotUrl(id) });
  }
  let body = null;
  if (request.method === "POST") {
    const text = await request.text();
    if (text.length > 100_000) return h.json(request, env, { ok: false, error: "too_big" }, 413);
    try { body = text ? JSON.parse(text) : {}; } catch { return h.json(request, env, { ok: false, error: "bad_json" }, 400); }
  }
  if (request.method === "GET" && url.pathname === "/contracts/staff") {
    if (!info.lead) return h.json(request, env, { ok: false, error: "forbidden" }, 403);
    const { status, data } = await staffPanel(env, userId, h.callCabinet);
    return h.json(request, env, data, status);
  }
  const user = { id: userId, name: session.user.name || session.user.username || "Discord", lead: info.lead };
  const { status, data } = await apiFor(env, h.callCabinet)(request.method, url.pathname, body, user);
  return h.json(request, env, data, status);
}
