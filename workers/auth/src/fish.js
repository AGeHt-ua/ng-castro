// CASTRO Fishing — маршрути /fish/* і сховище на D1 (GAME_DB, таблиці fish_* з migrations/0003_fish.sql).
// Права й перевірка даних — у спільному ядрі fish/js/api-core.js (той самий код, що й у локальному режимі сайту).
import { createFishApi, KINDS } from "../../../fish/js/api-core.js";

const parse = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };

export function d1FishStore(db) {
  const all = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  const now = () => Date.now();
  const rowToCatch = (r) => ({ id: r.id, userId: r.user_id, userName: r.user_name, fishId: r.fish_id, spotId: r.spot_id, qty: r.qty, total: r.total, weight: r.weight, note: r.note, rig: parse(r.rig, {}), ts: r.ts });
  const putCatalogStmt = (kind, item, by) => {
    const { id, ...data } = item;
    return db.prepare("INSERT INTO fish_catalog (kind, id, data, updated_by, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET data = excluded.data, updated_by = excluded.updated_by, updated_at = excluded.updated_at")
      .bind(kind, id, JSON.stringify(data), String(by || ""), now());
  };

  return {
    async listCatalog(kind) {
      return (await all("SELECT id, data FROM fish_catalog WHERE kind = ? ORDER BY rowid", kind)).map((r) => ({ id: r.id, ...parse(r.data, {}) }));
    },
    async putCatalog(kind, item, by) { await putCatalogStmt(kind, item, by).run(); },
    async delCatalog(kind, id) { await run("DELETE FROM fish_catalog WHERE kind = ? AND id = ?", kind, id); },
    async replaceCatalog(lists, by) {
      const stmts = [];
      for (const kind of KINDS) {
        if (!Array.isArray(lists[kind])) continue;
        stmts.push(db.prepare("DELETE FROM fish_catalog WHERE kind = ?").bind(kind));
        for (const item of lists[kind]) stmts.push(putCatalogStmt(kind, item, by));
      }
      if (stmts.length) await db.batch(stmts);
    },

    async getSettings() {
      const out = {};
      for (const r of await all("SELECT key, value FROM fish_settings")) out[r.key] = parse(r.value, null);
      return out;
    },
    async putSettings(obj) {
      const stmts = Object.entries(obj).map(([k, v]) => db.prepare("INSERT INTO fish_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, JSON.stringify(v)));
      if (stmts.length) await db.batch(stmts);
    },

    async getRoles() {
      const out = {};
      for (const r of await all("SELECT user_id, role FROM fish_roles")) out[r.user_id] = r.role;
      return out;
    },
    async putRole(id, role) {
      await run("INSERT INTO fish_roles (user_id, role, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, updated_at = excluded.updated_at", id, role, now());
    },

    async touchMember(user) {
      await run("INSERT INTO fish_members (user_id, name, avatar, last_seen) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, avatar = excluded.avatar, last_seen = excluded.last_seen",
        user.id, String(user.name || ""), String(user.avatar || ""), now());
    },
    async getMembers() {
      const out = {};
      for (const r of await all("SELECT user_id, name, avatar FROM fish_members ORDER BY last_seen DESC")) out[r.user_id] = { name: r.name, avatar: r.avatar };
      return out;
    },

    async listCatches(since, limit) {
      return (await all("SELECT * FROM fish_catches WHERE ts >= ? ORDER BY ts DESC LIMIT ?", since || 0, limit || 20000)).map(rowToCatch);
    },
    async getCatch(id) {
      const r = await db.prepare("SELECT * FROM fish_catches WHERE id = ?").bind(id).first();
      return r ? rowToCatch(r) : null;
    },
    async putCatch(c) {
      await run("INSERT INTO fish_catches (id, user_id, user_name, fish_id, spot_id, qty, total, weight, note, rig, ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET fish_id = excluded.fish_id, spot_id = excluded.spot_id, qty = excluded.qty, total = excluded.total, weight = excluded.weight, note = excluded.note, rig = excluded.rig",
        c.id, c.userId, c.userName, c.fishId, c.spotId, c.qty, c.total, c.weight, c.note, JSON.stringify(c.rig || {}), c.ts);
    },
    async delCatch(id) { await run("DELETE FROM fish_catches WHERE id = ?", id); },
    async clearCatches() { await run("DELETE FROM fish_catches"); },
    async countCatches() { return Number((await db.prepare("SELECT COUNT(*) AS n FROM fish_catches").first())?.n || 0); },
  };
}

let cached = null;
const apiFor = (env) => {
  if (!cached || cached.db !== env.GAME_DB) {
    const leaders = String(env.FISH_LEADER_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
    cached = { db: env.GAME_DB, handle: createFishApi(d1FishStore(env.GAME_DB), { leaders }) };
  }
  return cached.handle;
};

/**
 * handleFish(request, env, url, { getSession, gameAccess, json, avatarUrl })
 * Доступ — лише члени сім'ї (та сама перевірка ролі через бота, що й для CASTRO: Empire).
 */
export async function handleFish(request, env, url, h) {
  const session = await h.getSession(request, env);
  if (!session) return h.json(request, env, { ok: false, error: "unauthorized" }, 401);
  if (!env.GAME_DB) return h.json(request, env, { ok: false, error: "not_configured" }, 503);
  const userId = String(session.user.id);
  const access = await h.gameAccess(env, userId);
  if (!access.ok) {
    return access.unavailable
      ? h.json(request, env, { ok: false, error: "bot_unreachable" }, 503)
      : h.json(request, env, { ok: false, error: "no_access", reason: access.reason || "no_role" }, 403);
  }
  let body = null;
  if (request.method === "POST") {
    const text = await request.text();
    if (text.length > 600_000) return h.json(request, env, { ok: false, error: "too_big" }, 413);
    try { body = text ? JSON.parse(text) : {}; } catch { return h.json(request, env, { ok: false, error: "bad_json" }, 400); }
  }
  const user = { id: userId, name: session.user.name || session.user.username || "Discord", avatar: h.avatarUrl(session.user) || "" };
  const { status, data } = await apiFor(env)(request.method, url.pathname, body, user);
  return h.json(request, env, data, status);
}
