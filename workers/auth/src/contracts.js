// Звітність по контрактах — маршрути /contracts/* і сховище на D1 (таблиці ct_* з migrations/0004_contracts.sql).
// Звіти лежать у ct_contribs (run_id = id контракту, user_id = автор, data = учасники/скріншоти/статус).
// Права й перевірка даних — у спільному ядрі cabinet/contracts-core.js (той самий код, що й у демо кабінету).
import { createContractsApi } from "../../../cabinet/contracts-core.js";
import { shopApi } from "./shop.js";
import { rouletteApi } from "./roulette.js";
import { duelApi } from "./duel.js";
import { blackjackApi } from "./blackjack.js";
import { memberInfo } from "./live.js";
import { handleCash, cashPending } from "./cash.js";

const parse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const MEMBERS_TTL_MS = 10 * 60 * 1000;

// Рахунок учасника в доларах: кожен рядок — зарахування (+) чи списання (−). Створюється сам (0007_wallet.sql).
const LEDGER_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ct_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '',
     amount INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', ts INTEGER NOT NULL)`,
  "CREATE UNIQUE INDEX IF NOT EXISTS ct_ledger_ref ON ct_ledger (ref, user_id) WHERE ref <> ''",
  "CREATE INDEX IF NOT EXISTS ct_ledger_user ON ct_ledger (user_id, ts DESC)",
];
const ledgerReady = new WeakSet();

export function d1ContractsStore(db) {
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results || [];
  const ensureLedger = async () => { if (!ledgerReady.has(db)) { await db.batch(LEDGER_SCHEMA.map((q) => db.prepare(q))); ledgerReady.add(db); } };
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
    async delReport(id) { return !!(await run("DELETE FROM ct_contribs WHERE id = ? AND json_extract(data, '$.status') = 'pending'", id)).meta?.changes; },
    // Одна транзакція (batch): статус міняється лише з pending, гроші — лише якщо статус змінили саме ми.
    async review(r, credits) {
      await ensureLedger();
      const { id, contractId, userId, userName, ts, ...d } = r;
      const mine = "EXISTS (SELECT 1 FROM ct_contribs WHERE id = ? AND json_extract(data, '$.reviewedAt') = ? AND json_extract(data, '$.reviewedBy') = ?)";
      const res = await db.batch([
        db.prepare("UPDATE ct_contribs SET data = ? WHERE id = ? AND json_extract(data, '$.status') = 'pending'").bind(JSON.stringify(d), id),
        ...credits.map((x) => db.prepare(`INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${mine}`)
          .bind(x.userId, x.userName || "", Math.trunc(x.amount), x.kind, x.ref || "", x.note || "", r.reviewedAt, id, r.reviewedAt, r.reviewedBy)),
      ]);
      return !!res[0]?.meta?.changes;
    },

    async credit(rows) {
      if (!rows.length) return;
      await ensureLedger();
      const ts = Date.now();
      await db.batch(rows.map((x) => db.prepare("INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(x.userId, x.userName || "", Math.trunc(x.amount), x.kind, x.ref || "", x.note || "", ts)));
    },
    async wallet(userId) {
      await ensureLedger();
      const sum = await first("SELECT COALESCE(SUM(amount), 0) AS balance, COALESCE(SUM(CASE WHEN kind IN ('contract', 'invite') THEN amount ELSE 0 END), 0) AS earned FROM ct_ledger WHERE user_id = ?", userId);
      const history = (await all("SELECT amount, kind, note, ts FROM ct_ledger WHERE user_id = ? ORDER BY ts DESC, id DESC LIMIT 30", userId));
      return { balance: Number(sum?.balance) || 0, earned: Number(sum?.earned) || 0, history };
    },
    async top(limit) {
      await ensureLedger();
      return (await all(`SELECT user_id AS id, MAX(user_name) AS name, SUM(amount) AS earned FROM ct_ledger WHERE kind IN ('contract', 'invite')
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
// повний запис (з аватаром і днем народження) — для дошки (board.js)
export async function familyMembers(env, callCabinet) {
  if (Date.now() - membersCache.at < MEMBERS_TTL_MS && membersCache.list.length) return membersCache.list;
  const { status, data } = await callCabinet(env, "members", {});
  if (status === 200 && data?.ok && Array.isArray(data.members)) {
    membersCache = { at: Date.now(), list: data.members.map((m) => ({ id: String(m.id), name: String(m.name || m.id).slice(0, 60), avatar: m.avatar ? String(m.avatar) : null, birth_date: String(m.birth_date || "") })) };
  }
  return membersCache.list;
}
const listMembers = async (env, callCabinet) => (await familyMembers(env, callCabinet)).map(({ id, name }) => ({ id, name }));

// ---- Панель керівництва: штат з бота (ранги, відділи, активність, запрошення) + гроші, звіти, журнал з D1 ----
// mg_log — журнал дій керівництва (і автоматичних виплат), mg_settings — налаштування (ставки відділів).
const MG_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS mg_log (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL DEFAULT '',
     action TEXT NOT NULL, target_id TEXT NOT NULL DEFAULT '', target_name TEXT NOT NULL DEFAULT '', details TEXT NOT NULL DEFAULT '{}')`,
  "CREATE INDEX IF NOT EXISTS mg_log_ts ON mg_log (ts DESC)",
  "CREATE INDEX IF NOT EXISTS mg_log_target ON mg_log (target_id, ts DESC)",
  "CREATE TABLE IF NOT EXISTS mg_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
];
const mgReady = new WeakSet();
const ensureMg = async (db) => { if (!mgReady.has(db)) { await db.batch(MG_SCHEMA.map((q) => db.prepare(q))); mgReady.add(db); } };
const STAFF_TTL_MS = 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;
const MAX_AMOUNT = 10_000_000;
let staffCache = { at: 0, data: null };

async function getSetting(db, key, fallback) {
  const r = await db.prepare("SELECT value FROM mg_settings WHERE key = ?").bind(key).first();
  return r ? parse(r.value, fallback) : fallback;
}
const setSetting = (db, key, value) => db.prepare("INSERT INTO mg_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify(value)).run();
const addLog = (db, actor, action, target, details) => db.prepare("INSERT INTO mg_log (ts, actor_id, actor_name, action, target_id, target_name, details) VALUES (?, ?, ?, ?, ?, ?, ?)")
  .bind(Date.now(), String(actor.id), String(actor.name || "").slice(0, 60), action, String(target?.id || ""), String(target?.name || "").slice(0, 60), JSON.stringify(details || {})).run();
export const mgLog = async (db, actor, action, target, details) => { await ensureMg(db); await addLog(db, actor, action, target, details); };
const logRow = (r) => ({ id: r.id, ts: r.ts, actor: { id: r.actor_id, name: r.actor_name }, action: r.action, target: { id: r.target_id, name: r.target_name }, details: parse(r.details, {}) });

// "17.04.2026" → мс опівночі (UTC; для порівняння з датою вмикання ставки достатньо)
const joinMs = (v) => { const m = String(v || "").match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/); return m ? Date.UTC(+m[3], +m[2] - 1, +m[1]) : 0; };

// Виплати за запрошення: якщо відділ запрошувача має ставку, за кожного прийнятого в сімʼю після ввімкнення ставки —
// одноразове зарахування (ref invite:<id запрошеного>): повторно не платимо, навіть якщо людину вдруге запросив хтось інший.
export async function settleInvites(db, members, rates) {
  const rows = [];
  for (const m of members) {
    const rate = rates[m.dept || ""];
    if (!rate || !(rate.amount > 0)) continue;
    const since = Date.UTC(new Date(rate.since).getUTCFullYear(), new Date(rate.since).getUTCMonth(), new Date(rate.since).getUTCDate());
    for (const inv of m.invites || []) {
      if (!inv.in_family || joinMs(inv.join_date) < since) continue;
      rows.push({ m, inv, amount: Math.trunc(rate.amount) });
    }
  }
  if (!rows.length) return 0;
  const res = await db.batch(rows.map(({ m, inv, amount }) => db.prepare("INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts) SELECT ?, ?, ?, 'invite', ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM ct_ledger WHERE ref = ?)")
    .bind(m.id, m.name, amount, `invite:${inv.id}`, `За запрошення: ${String(inv.name).slice(0, 60)}`, Date.now(), `invite:${inv.id}`)));
  let paid = 0;
  for (let i = 0; i < rows.length; i++) {
    if (!res[i]?.meta?.changes) continue;
    paid++;
    const { m, inv, amount } = rows[i];
    await addLog(db, { id: "system", name: "Автоматично" }, "invite_pay", m, { amount, invitee: inv.name, invitee_id: inv.id, dept: m.dept });
  }
  return paid;
}

async function staffPanel(env, userId, callCabinet) {
  let bot = staffCache.data;
  if (!bot || Date.now() - staffCache.at > STAFF_TTL_MS) {
    const { status, data } = await callCabinet(env, "staff", { user_id: userId });
    if (status !== 200 || !data?.ok) return { status: status === 403 ? 403 : 503, data: { ok: false, error: status === 403 ? "forbidden" : (data?.error || "bot_unreachable") } };
    bot = data; staffCache = { at: Date.now(), data };
  }
  const db = env.GAME_DB;
  await d1ContractsStore(db).wallet("-");                   // створює ct_ledger, якщо його ще немає
  await ensureMg(db);
  const rates = await getSetting(db, "invite_rates", {});
  await settleInvites(db, bot.members || [], rates);
  const since30 = Date.now() - 30 * DAY_MS;
  const money = new Map(((await db.prepare(`SELECT user_id, SUM(amount) AS balance,
      SUM(CASE WHEN kind IN ('contract', 'invite') THEN amount ELSE 0 END) AS total,
      SUM(CASE WHEN kind IN ('contract', 'invite') AND ts > ? THEN amount ELSE 0 END) AS d30,
      SUM(CASE WHEN kind = 'contract' THEN amount ELSE 0 END) AS contract,
      SUM(CASE WHEN kind = 'invite' THEN amount ELSE 0 END) AS invite,
      SUM(CASE WHEN kind = 'manual' THEN amount ELSE 0 END) AS manual,
      SUM(CASE WHEN kind = 'shop' THEN amount ELSE 0 END) AS shop
    FROM ct_ledger GROUP BY user_id`).bind(since30).all()).results || []).map((r) => [String(r.user_id), r]));
  const reports = new Map();
  const rows = (await db.prepare("SELECT data FROM ct_contribs WHERE ts > ? AND json_extract(data, '$.status') = 'accepted'").bind(since30).all()).results || [];
  for (const r of rows) for (const p of (parse(r.data, {}).participants || [])) reports.set(String(p.id), (reports.get(String(p.id)) || 0) + 1);
  const pending = await db.prepare("SELECT COUNT(*) AS n FROM ct_contribs WHERE json_extract(data, '$.status') = 'pending'").first();
  const paid = await db.prepare("SELECT COALESCE(SUM(amount), 0) AS total, COALESCE(SUM(CASE WHEN ts > ? THEN amount ELSE 0 END), 0) AS d30 FROM ct_ledger WHERE kind IN ('contract', 'invite')").bind(since30).first();
  const members = (bot.members || []).map((m) => {
    const w = money.get(String(m.id)) || {};
    const n = (k) => Number(w[k]) || 0;
    return { ...m, money: { balance: n("balance"), total: n("total"), d30: n("d30"), contract: n("contract"), invite: n("invite"), manual: n("manual"), shop: n("shop") }, reports30: reports.get(String(m.id)) || 0 };
  });
  return { status: 200, data: { ...bot, members, rates, reports: { pending: Number(pending?.n) || 0 }, cash: { pending: await cashPending(db) }, paid: { total: Number(paid?.total) || 0, d30: Number(paid?.d30) || 0 } } };
}

// Деталі учасника для картки: рух по рахунку, журнал дій щодо нього, звіти за весь час.
async function staffMember(env, id) {
  const db = env.GAME_DB;
  await d1ContractsStore(db).wallet("-"); await ensureMg(db);
  const ledger = (await db.prepare("SELECT amount, kind, note, ts FROM ct_ledger WHERE user_id = ? ORDER BY ts DESC, id DESC LIMIT 50").bind(id).all()).results || [];
  const logs = ((await db.prepare("SELECT * FROM mg_log WHERE target_id = ? ORDER BY ts DESC, id DESC LIMIT 50").bind(id).all()).results || []).map(logRow);
  const rep = (await db.prepare("SELECT json_extract(data, '$.status') AS st, COUNT(*) AS n FROM ct_contribs WHERE user_id = ? OR data LIKE ? GROUP BY st").bind(id, `%"id":"${id}"%`).all()).results || [];
  const by = Object.fromEntries(rep.map((r) => [r.st, Number(r.n) || 0]));
  return { ok: true, ledger, logs, reports: { accepted: by.accepted || 0, pending: by.pending || 0, rejected: by.rejected || 0 } };
}

// Журнали панелі з пошуком: q — частина імені, ids — учасники, яких клієнт знайшов за іменем чи статиком (статики знає лише бот).
const CASINO = ["roulette", "blackjack", "duel"];
async function journal(db, params, casino) {
  await ensureMg(db);
  const before = Number(params.get("before")) || Number.MAX_SAFE_INTEGER;
  const q = String(params.get("q") || "").trim().slice(0, 60);
  const ids = JSON.stringify(String(params.get("ids") || "").split(",").filter((x) => /^\d{5,25}$/.test(x)).slice(0, 500));
  const who = (id, name) => `${id} IN (SELECT value FROM json_each(?3)) OR instr(lower(${name}), lower(?2)) > 0`;
  if (!casino) {
    return ((await db.prepare(`SELECT * FROM mg_log WHERE id < ?1 AND (?2 = '' OR ${who("target_id", "target_name")} OR ${who("actor_id", "actor_name")}) ORDER BY id DESC LIMIT 100`)
      .bind(before, q, ids).all()).results || []).map(logRow);
  }
  await d1ContractsStore(db).wallet("-");                   // створює ct_ledger, якщо його ще немає
  const kinds = JSON.stringify(CASINO.includes(params.get("kind")) ? [params.get("kind")] : CASINO);
  return ((await db.prepare(`SELECT * FROM ct_ledger WHERE id < ?1 AND kind IN (SELECT value FROM json_each(?4)) AND (?2 = '' OR ${who("user_id", "user_name")}) ORDER BY id DESC LIMIT 100`)
    .bind(before, q, ids, kinds).all()).results || []).map((r) => ({ id: r.id, ts: r.ts, kind: r.kind, amount: r.amount, note: r.note, user: { id: r.user_id, name: r.user_name } }));
}

const DEPTS = ["piar", "farm", "kapt"];
async function manage(env, user, body, callCabinet) {
  const db = env.GAME_DB;
  await d1ContractsStore(db).wallet("-"); await ensureMg(db);
  const target = { id: String(body?.target_id || "").slice(0, 30), name: String(body?.target_name || "").slice(0, 60) };
  switch (body?.action) {
    case "rank":
    case "dept": {
      const payload = body.action === "rank" ? { level: Math.trunc(Number(body.level)) } : { dept: DEPTS.includes(body.dept) ? body.dept : "" };
      const { status, data } = await callCabinet(env, "manage", { user_id: user.id, target_id: target.id, action: body.action, ...payload });
      if (status !== 200 || !data?.ok) return { status: status === 200 ? 400 : status, data: { ok: false, error: data?.error || "bot_unreachable" } };
      staffCache = { at: 0, data: null };
      await addLog(db, user, body.action, target, { before: data.before, after: data.after });
      return { status: 200, data: { ok: true, before: data.before, after: data.after } };
    }
    case "rates": {
      const old = await getSetting(db, "invite_rates", {});
      const next = {}, changes = [];
      for (const k of DEPTS) {
        const amount = Math.max(0, Math.min(MAX_AMOUNT, Math.trunc(Number(body.rates?.[k]) || 0)));
        const prev = old[k] || { amount: 0 };
        next[k] = { amount, since: amount > 0 ? (prev.amount > 0 ? prev.since : Date.now()) : 0 };
        if (amount !== (prev.amount || 0)) changes.push({ dept: k, before: prev.amount || 0, after: amount });
      }
      await setSetting(db, "invite_rates", next);
      if (changes.length) await addLog(db, user, "rates", null, { changes });
      return { status: 200, data: { ok: true, rates: next } };
    }
  }
  return { status: 400, data: { ok: false, error: "invalid_action" } };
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

// Дії керівництва з грошима: права питаємо в бота щоразу, без кешу — знятий керівник втрачає їх одразу.
const LEAD_ACTION = /^\/contracts\/(review|upsert|delete|manage|cash\/review|shop\/(deliver|cancel|item|item\/delete))$/;

/** handleContracts(request, env, url, { getSession, callCabinet, json }) */
export async function handleContracts(request, env, url, h) {
  // скріншот звіту — публічно за випадковим id (щоб показувався в Discord)
  if (request.method === "GET" && url.pathname.startsWith("/contracts/shot/")) return serveShot(env, url.pathname.slice("/contracts/shot/".length));
  const session = await h.getSession(request, env);
  if (!session) return h.json(request, env, { ok: false, error: "unauthorized" }, 401);
  if (!env.GAME_DB) return h.json(request, env, { ok: false, error: "not_configured" }, 503);
  const userId = String(session.user.id);
  const info = await memberInfo(env, userId, h.callCabinet, request.method === "POST" && LEAD_ACTION.test(url.pathname));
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
  // рулетка: ставки з того самого рахунку
  if (url.pathname.startsWith("/contracts/roulette/")) {
    const { status, data } = await rouletteApi(env)(request.method, url.pathname, body, { id: userId, name: session.user.name || session.user.username || "Discord" });
    return h.json(request, env, data, status);
  }
  // дуелі «російська рулетка»: ставки між учасниками з того самого рахунку
  if (url.pathname.startsWith("/contracts/duel/")) {
    const { status, data } = await duelApi(env, h.callCabinet)(request.method, url.pathname, body, { id: userId, name: session.user.name || session.user.username || "Discord" });
    return h.json(request, env, data, status);
  }
  // блекджек проти дилера: ставки з того самого рахунку
  if (url.pathname.startsWith("/contracts/blackjack/")) {
    const { status, data } = await blackjackApi(env)(request.method, url.pathname, body, { id: userId, name: session.user.name || session.user.username || "Discord" });
    return h.json(request, env, data, status);
  }
  // магазин: покупки за долари з рахунку, замовлення, каталог (керівництво)
  if (url.pathname.startsWith("/contracts/shop/")) {
    const user = { id: userId, name: session.user.name || session.user.username || "Discord", lead: info.lead, owner: userId === env.OWNER_ID };
    const handle = shopApi(env, {
      onLog: async (actor, action, target, details) => { await ensureMg(env.GAME_DB); await addLog(env.GAME_DB, actor, action, target, details); },
    });
    const { status, data } = await handle(request.method, url.pathname, body, user);
    return h.json(request, env, data, status);
  }
  // каса: заявки на поповнення / вивід рахунку, підтвердження керівництвом
  if (url.pathname.startsWith("/contracts/cash/")) {
    const user = { id: userId, name: session.user.name || session.user.username || "Discord", lead: info.lead, owner: userId === env.OWNER_ID };
    const { status, data } = await handleCash(env, request.method, url.pathname, body, user, h.callCabinet);
    return h.json(request, env, data, status);
  }
  if (url.pathname === "/contracts/staff" || url.pathname.startsWith("/contracts/staff/") || url.pathname.startsWith("/contracts/manage")) {
    if (!info.lead) return h.json(request, env, { ok: false, error: "forbidden" }, 403);
    const lead = { id: userId, name: session.user.name || session.user.username || "Discord" };
    if (request.method === "GET" && url.pathname === "/contracts/staff") {
      const { status, data } = await staffPanel(env, userId, h.callCabinet);
      return h.json(request, env, data, status);
    }
    if (request.method === "GET" && url.pathname === "/contracts/staff/member") {
      const id = String(url.searchParams.get("id") || "");
      if (!/^\d{5,25}$/.test(id)) return h.json(request, env, { ok: false, error: "bad_user_id" }, 400);
      return h.json(request, env, await staffMember(env, id));
    }
    if (request.method === "GET" && (url.pathname === "/contracts/manage/log" || url.pathname === "/contracts/manage/casino")) {
      return h.json(request, env, { ok: true, logs: await journal(env.GAME_DB, url.searchParams, url.pathname.endsWith("/casino")) });
    }
    if (request.method === "POST" && url.pathname === "/contracts/manage") {
      // тіло вже прочитане й розібране вище (body) — вдруге request.json() не прочитати
      const { status, data } = await manage(env, lead, body || {}, h.callCabinet);
      return h.json(request, env, data, status);
    }
    return h.json(request, env, { ok: false, error: "not_found" }, 404);
  }
  const user = { id: userId, name: session.user.name || session.user.username || "Discord", lead: info.lead, owner: userId === env.OWNER_ID };
  const { status, data } = await apiFor(env, h.callCabinet)(request.method, url.pathname, body, user);
  return h.json(request, env, data, status);
}
