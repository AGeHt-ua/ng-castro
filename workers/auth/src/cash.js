// Каса кабінету: заявки на поповнення / вивід рахунку (таблиця cash_requests, migrations/0008_cash.sql).
// Рішення приймає керівництво — на сайті («Керівництво → Каса») або кнопкою під заявкою в Discord (бот → POST /cash/bot).
// Поповнення: +сума після підтвердження. Вивід: −сума одразу з заявкою (щоб гроші не витратили, поки їх видають у грі),
// відхилили — повертаємо. Рядки ct_ledger з kind 'cash': ref cash:<id>, повернення — cash-refund:<id>.
import { d1ContractsStore, mgLog } from "./contracts.js";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS cash_requests (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL,
     amount INTEGER NOT NULL, shot TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', ts INTEGER NOT NULL,
     reviewed_by TEXT NOT NULL DEFAULT '', reviewed_at INTEGER NOT NULL DEFAULT 0, msg TEXT NOT NULL DEFAULT '')`,
  "CREATE INDEX IF NOT EXISTS cash_requests_status ON cash_requests (status, ts)",
  "CREATE INDEX IF NOT EXISTS cash_requests_user ON cash_requests (user_id, ts DESC)",
];
const ready = new WeakSet();
const ensure = async (db) => { if (!ready.has(db)) { await d1ContractsStore(db).wallet("-"); await db.batch(SCHEMA.map((q) => db.prepare(q))); ready.add(db); } };

const MAX_AMOUNT = 10_000_000;
const MAX_PENDING = 3;
const SHOT_ID = /^[A-Za-z0-9_-]{16,40}$/;
const SHOT_URL = "https://auth.family-castro.com/contracts/shot/";
const REVIEW_URL = "https://family-castro.com/cabinet/#leadership";
// гроші під цю заявку вже списані (заявки, подані до цього правила, списуються під час підтвердження)
const HELD = "EXISTS (SELECT 1 FROM ct_ledger WHERE ref = 'cash:' || cash_requests.id AND user_id = cash_requests.user_id)";
const fail = (status, error) => ({ status, data: { ok: false, error } });
const row = (r) => ({ id: r.id, userId: r.user_id, userName: r.user_name, kind: r.kind, amount: r.amount, shot: r.shot, status: r.status, ts: r.ts,
  reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at, ...(r.balance === undefined ? {} : { balance: Number(r.balance) || 0 }) });

export async function cashPending(db) {
  await ensure(db);
  return Number((await db.prepare("SELECT COUNT(*) AS n FROM cash_requests WHERE status = 'pending'").first())?.n) || 0;
}

// Одна транзакція (batch): статус міняється лише з pending; рядок рахунку зʼявляється лише якщо заявку розглянули
// саме ми (reviewed_at + reviewed_by). Для вже списаного виводу другий рядок cash:<id> не пройде через унікальний ref.
async function review(env, id, accept, reviewer) {
  const db = env.GAME_DB;
  await ensure(db);
  // власну заявку підтверджує інший керівник (виняток — голова сімʼї, OWNER_ID); відхилити свою можна
  if (accept && reviewer.id !== env.OWNER_ID && await db.prepare("SELECT 1 AS own FROM cash_requests WHERE id = ? AND user_id = ?").bind(id, reviewer.id).first()) return fail(403, "own_request");
  const now = Date.now(), name = String(reviewer.name || "").slice(0, 60);
  const enough = ` AND (kind = 'deposit' OR ${HELD} OR (SELECT COALESCE(SUM(amount), 0) FROM ct_ledger WHERE user_id = cash_requests.user_id) >= amount)`;
  const res = await db.batch([
    db.prepare(`UPDATE cash_requests SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'${accept ? enough : ""}`)
      .bind(accept ? "accepted" : "rejected", name, now, id),
    db.prepare(`INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts)
      SELECT user_id, user_name, CASE kind WHEN 'deposit' THEN amount ELSE -amount END, 'cash', 'cash:' || id,
        (CASE kind WHEN 'deposit' THEN 'Поповнення рахунку' ELSE 'Вивід коштів' END) || ' · ' || reviewed_by, reviewed_at
      FROM cash_requests WHERE id = ? AND status = 'accepted' AND reviewed_at = ? AND reviewed_by = ?`).bind(id, now, name),
    db.prepare(`INSERT OR IGNORE INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts)
      SELECT user_id, user_name, amount, 'cash', 'cash-refund:' || id, 'Повернення: вивід відхилено · ' || reviewed_by, reviewed_at
      FROM cash_requests WHERE id = ? AND kind = 'withdraw' AND status = 'rejected' AND reviewed_at = ? AND reviewed_by = ? AND ${HELD}`).bind(id, now, name),
  ]);
  const r = await db.prepare("SELECT * FROM cash_requests WHERE id = ?").bind(id).first();
  if (!r) return fail(404, "not_found");
  if (!res[0]?.meta?.changes) return fail(409, r.status === "pending" ? "insufficient" : "already_reviewed");
  await mgLog(db, reviewer, "cash", { id: r.user_id, name: r.user_name }, { kind: r.kind, amount: r.amount, status: r.status });
  return { status: 200, data: { ok: true, request: row(r) }, msg: r.msg };
}

/** Кнопка під заявкою в Discord. Підпис перевірено в index.js, права — у боті; повідомлення бот оновлює сам. */
export async function cashBotReview(env, body) {
  const id = String(body?.id || ""), reviewer = { id: String(body?.reviewer_id || ""), name: String(body?.reviewer_name || "") };
  if (!env.GAME_DB) return fail(503, "not_configured");
  if (!id || id.length > 40 || !/^\d{5,25}$/.test(reviewer.id)) return fail(400, "bad_request");
  const { status, data } = await review(env, id, !!body.accept, reviewer);
  return { status, data };
}

/** Маршрути /contracts/cash/* — сесію, доступ і тіло вже перевірив handleContracts; user = { id, name, lead }. */
export async function handleCash(env, method, path, body, user, callCabinet) {
  const db = env.GAME_DB;
  await ensure(db);

  if (method === "GET" && path === "/contracts/cash/state") {
    const mine = (await db.prepare("SELECT * FROM cash_requests WHERE user_id = ? ORDER BY ts DESC LIMIT 10").bind(user.id).all()).results || [];
    const queue = user.lead ? (await db.prepare(`SELECT *, (SELECT COALESCE(SUM(amount), 0) FROM ct_ledger WHERE user_id = cash_requests.user_id)
        + CASE WHEN kind = 'withdraw' AND ${HELD} THEN amount ELSE 0 END AS balance
      FROM cash_requests WHERE status = 'pending' ORDER BY ts LIMIT 100`).all()).results || [] : [];
    return { status: 200, data: { ok: true, mine: mine.map(row), queue: queue.map(row) } };
  }

  if (method === "POST" && path === "/contracts/cash/request") {
    const kind = ["deposit", "withdraw"].includes(body?.kind) ? body.kind : null;
    const amount = Math.trunc(Number(body?.amount));
    const shot = kind === "deposit" ? String(body?.shot || "") : "";
    if (!kind) return fail(400, "bad_request");
    if (!(amount > 0 && amount <= MAX_AMOUNT)) return fail(400, "bad_amount");
    if (kind === "deposit" && !SHOT_ID.test(shot)) return fail(400, "shot_required");
    const { balance } = await d1ContractsStore(db).wallet(user.id);
    const id = crypto.randomUUID(), name = String(user.name || "").slice(0, 60), now = Date.now();
    // одна транзакція: вивід списуємо, лише якщо вистачає грошей; заявка зʼявляється, лише якщо гроші списано
    const room = `(SELECT COUNT(*) FROM cash_requests WHERE user_id = ? AND status = 'pending') < ${MAX_PENDING}`;
    const res = await db.batch([
      ...(kind === "withdraw" ? [db.prepare(`INSERT INTO ct_ledger (user_id, user_name, amount, kind, ref, note, ts)
        SELECT ?, ?, ?, 'cash', ?, 'Вивід коштів', ? WHERE (SELECT COALESCE(SUM(amount), 0) FROM ct_ledger WHERE user_id = ?) >= ? AND ${room}`)
        .bind(user.id, name, -amount, "cash:" + id, now, user.id, amount, user.id)] : []),
      db.prepare(`INSERT INTO cash_requests (id, user_id, user_name, kind, amount, shot, ts) SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE ${room}${kind === "withdraw" ? " AND EXISTS (SELECT 1 FROM ct_ledger WHERE ref = ? AND user_id = ?)" : ""}`)
        .bind(id, user.id, name, kind, amount, shot, now, user.id, ...(kind === "withdraw" ? ["cash:" + id, user.id] : [])),
    ]);
    if (!res.at(-1)?.meta?.changes) {
      const n = Number((await db.prepare("SELECT COUNT(*) AS n FROM cash_requests WHERE user_id = ? AND status = 'pending'").bind(user.id).first())?.n);
      return fail(409, n >= MAX_PENDING ? "too_many_pending" : "insufficient");
    }
    // Discord — додатково: якщо бот мовчить, заявка однаково чекає в «Керівництво → Каса»
    try {
      const { status, data } = await callCabinet(env, "cash_new", { request_id: id, user_id: user.id, user_name: name, kind, amount, balance, shot: shot ? SHOT_URL + shot : "", review_url: REVIEW_URL });
      if (status === 200 && data?.ok && data.message) await db.prepare("UPDATE cash_requests SET msg = ? WHERE id = ?").bind(String(data.message).slice(0, 60), id).run();
    } catch (e) { console.warn("cash_new", e); }
    return { status: 200, data: { ok: true, id } };
  }

  if (method === "POST" && path === "/contracts/cash/review") {
    if (!user.lead) return fail(403, "forbidden");
    const id = String(body?.id || "");
    if (!id || id.length > 40) return fail(400, "bad_request");
    const out = await review(env, id, !!body.accept, { id: user.id, name: user.name });
    if (out.data.ok) {
      // бот знімає кнопки з повідомлення в Discord і пише учаснику в ЛС
      try { await callCabinet(env, "cash_review", { ...out.data.request, message: out.msg }); } catch (e) { console.warn("cash_review", e); }
    }
    return { status: out.status, data: out.data };
  }

  return fail(404, "not_found");
}
