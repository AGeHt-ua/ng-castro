// Контракти сімʼї — маршрути /contracts/* і сховище на D1 (таблиці ct_* з migrations/0004_contracts.sql).
// Права й перевірка даних — у спільному ядрі cabinet/contracts-core.js (той самий код, що й у демо кабінету).
import { createContractsApi } from "../../../cabinet/contracts-core.js";

const parse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const ACCESS_TTL_MS = 10 * 60 * 1000;
const ACCESS_STALE_MS = 24 * 60 * 60 * 1000;

export function d1ContractsStore(db) {
  const all = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results || [];
  const first = (sql, ...a) => db.prepare(sql).bind(...a).first();
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const rowRun = (r) => ({ ...parse(r.data, {}), id: r.id, contractId: r.contract_id, status: r.status, startedAt: r.started_at });
  const rowContrib = (r) => ({ ...parse(r.data, {}), id: r.id, runId: r.run_id, userId: r.user_id, userName: r.user_name, goal: r.goal, amount: r.amount, ts: r.ts });

  return {
    async listContracts() { return (await all("SELECT id, data FROM ct_contracts")).map((r) => ({ ...parse(r.data, {}), id: r.id })); },
    async putContract(c) { const { id, ...d } = c; await run("INSERT INTO ct_contracts (id, data, sort) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, sort = excluded.sort", id, JSON.stringify(d), Number(c.sort) || 100); },
    async delContract(id) { await run("DELETE FROM ct_contracts WHERE id = ?", id); await run("DELETE FROM ct_state WHERE contract_id = ?", id); },
    async seeded() { return !!(await first("SELECT value FROM ct_meta WHERE key = 'seeded'")); },
    async markSeeded() { await run("INSERT INTO ct_meta (key, value) VALUES ('seeded', '1') ON CONFLICT(key) DO NOTHING"); },

    async getStates() { const o = {}; for (const r of await all("SELECT contract_id, data FROM ct_state")) o[r.contract_id] = parse(r.data, {}); return o; },
    async putState(id, st) { await run("INSERT INTO ct_state (contract_id, data) VALUES (?, ?) ON CONFLICT(contract_id) DO UPDATE SET data = excluded.data", id, JSON.stringify(st)); },

    async getRun(id) { const r = await first("SELECT * FROM ct_runs WHERE id = ?", id); return r ? rowRun(r) : null; },
    async putRun(r) {
      const { id, contractId, status, startedAt, ...d } = r;
      await run("INSERT INTO ct_runs (id, contract_id, status, started_at, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, data = excluded.data", id, contractId, status, startedAt, JSON.stringify(d));
    },
    async listRuns(status, limit) { return (await all("SELECT * FROM ct_runs WHERE status = ? ORDER BY started_at DESC LIMIT ?", status, limit || 50)).map(rowRun); },

    async listContribs(runIds) {
      if (!runIds.length) return [];
      const q = runIds.map(() => "?").join(",");
      return (await all(`SELECT * FROM ct_contribs WHERE run_id IN (${q}) ORDER BY ts`, ...runIds)).map(rowContrib);
    },
    async getContrib(id) { const r = await first("SELECT * FROM ct_contribs WHERE id = ?", id); return r ? rowContrib(r) : null; },
    async putContrib(c) {
      const { id, runId, userId, userName, goal, amount, ts, ...d } = c;
      await run("INSERT INTO ct_contribs (id, run_id, user_id, user_name, goal, amount, ts, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)", id, runId, userId, userName, goal, amount, ts, JSON.stringify(d));
    },
    async delContrib(id) { await run("DELETE FROM ct_contribs WHERE id = ?", id); },

    async getMeta() { const r = await first("SELECT value FROM ct_meta WHERE key = 'family'"); return parse(r?.value, {}); },
    async putMeta(m) { await run("INSERT INTO ct_meta (key, value) VALUES ('family', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(m)); },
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

let cached = null;
const apiFor = (env) => {
  if (!cached || cached.db !== env.GAME_DB) cached = { db: env.GAME_DB, handle: createContractsApi(d1ContractsStore(env.GAME_DB)) };
  return cached.handle;
};

/** handleContracts(request, env, url, { getSession, callCabinet, json }) */
export async function handleContracts(request, env, url, h) {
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
  let body = null;
  if (request.method === "POST") {
    const text = await request.text();
    if (text.length > 100_000) return h.json(request, env, { ok: false, error: "too_big" }, 413);
    try { body = text ? JSON.parse(text) : {}; } catch { return h.json(request, env, { ok: false, error: "bad_json" }, 400); }
  }
  const user = { id: userId, name: session.user.name || session.user.username || "Discord", lead: info.lead };
  const { status, data } = await apiFor(env)(request.method, url.pathname, body, user);
  return h.json(request, env, data, status);
}
