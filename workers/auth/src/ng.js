// Дані сервера NG для кабінету, CASTRO CONTROL і бота — з публічного API https://api.ng-gta5.com/v1/ext.
//
// Ключ NG дозволено використовувати лише на сервері, ліміт — 5 запитів за 60 с, дані оновлюються раз на хвилину.
// Тому збирає дані ОДИН збирач: Cron Trigger воркера раз на хвилину (ngTick) робить до 3 запитів і кладе
// нормалізовані відповіді в D1 (ng_cache), наші війни — в ng_wars (історія лишається й після 14 днів API).
// Сайт, застосунок і бот читають лише з D1. Якщо Cron ще не ввімкнено, збирач запускається з запитів сайту
// (не частіше ніж раз на 55 с, під замком у ng_meta).
//
//   GET  /ng/state                 → коротко: наша сімʼя, найближчі й останні війни, квадрати, місце в рейтингу
//   GET  /ng/map                   → усі квадрати війни сімей (межі в координатах GTA, власники, війни)
//   GET  /ng/wars                  → історія наших воєн + стрічка воєн сервера за 14 днів
//   GET  /ng/fighters?days=30      → статистика наших бійців з воєн, привʼязана до учасників Discord
//   GET  /ng/rating, /ng/arena     → рейтинг сімей сезону, топ арени
//   GET  /ng/family?tag=|id=       → картка будь-якої сімʼї (розвідка; кеш 10 хв, з вільного ліміту)
//   POST /ng/link {character_id, user_id?}  → привʼязати персонажа до учасника (себе; керівництво — будь-кого)
//
// Події для бота (POST /cabinet/ng_event через callCabinet): war_scheduled, war_started, war_result,
// zone_gained, zone_lost, weekly. Кожна війна позначається в ng_wars.notified лише після відповіді бота 200,
// тож збій бота не губить оголошення (повтор на наступній хвилині, доки подія ще актуальна).
import {
  normWar, ourView, familyCard, mapView, warsFromMap, fighterStats, matchMembers, ratingView, arenaView, NG_SERVERS,
} from "../../../cabinet/ng-core.js";

const API = "https://api.ng-gta5.com/v1/ext";
const FETCH_TIMEOUT_MS = 10_000;
const BUDGET_PER_MIN = 4;                 // з 5 дозволених — один про запас
const TICK_EVERY_MS = 55_000;
const STALE_MS = 150_000;                 // дані старші — запустити збирач із запиту сайту
const RIVAL_TTL_MS = 10 * 60_000;
const MEMBERS_TTL_MS = 10 * 60_000;
const RESULT_NOTIFY_MAX_MS = 6 * 3600_000;
const SITE = "https://family-castro.com/cabinet/#ng";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ng_cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ng_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ng_calls (ts INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ng_wars (id INTEGER PRIMARY KEY, status TEXT NOT NULL, when_at INTEGER, data TEXT NOT NULL,
     updated_at INTEGER NOT NULL, notified TEXT NOT NULL DEFAULT '')`,
  "CREATE INDEX IF NOT EXISTS ng_wars_when ON ng_wars (when_at DESC)",
  `CREATE TABLE IF NOT EXISTS ng_links (character_id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, by_id TEXT, at INTEGER NOT NULL)`,
];
let schemaReady = false;
const ensureSchema = async (db) => {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((sql) => db.prepare(sql)));
  schemaReady = true;
};

const parse = (t, d) => { try { return JSON.parse(t); } catch { return d; } };
const server = (env) => (NG_SERVERS[env.NG_SERVER] ? env.NG_SERVER : "ua01");
const familyQuery = (env, meta) => {
  const id = Number(env.NG_FAMILY_ID || meta?.family_id || 0);
  if (id > 0) return `id=${id}`;
  const tag = String(env.NG_FAMILY_TAG || "").trim();
  return tag ? `tag=${encodeURIComponent(tag)}` : null;
};

const getMeta = async (db, key) => (await db.prepare("SELECT value FROM ng_meta WHERE key = ?").bind(key).first())?.value ?? null;
const setMeta = (db, key, value) => db.prepare("INSERT INTO ng_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, String(value)).run();
const getCache = async (db, key) => {
  const row = await db.prepare("SELECT data, fetched_at FROM ng_cache WHERE key = ?").bind(key).first();
  return row ? { data: parse(row.data, null), at: Number(row.fetched_at) } : null;
};
const putCache = (db, key, data, at = Date.now()) =>
  db.prepare("INSERT INTO ng_cache (key, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at")
    .bind(key, JSON.stringify(data), at).run();

// ---- запит до API NG у межах ліміту ----
async function ngFetch(env, db, path) {
  if (!env.NG_API_KEY) return { status: 503, error: "no_key" };
  const now = Date.now();
  const cooldown = Number(await getMeta(db, "cooldown_until")) || 0;
  if (cooldown > now) return { status: 429, error: "cooldown" };
  await db.prepare("DELETE FROM ng_calls WHERE ts < ?").bind(now - 120_000).run();
  const used = (await db.prepare("SELECT COUNT(*) AS n FROM ng_calls WHERE ts > ?").bind(now - 60_000).first())?.n || 0;
  if (used >= BUDGET_PER_MIN) return { status: 429, error: "budget" };
  await db.prepare("INSERT INTO ng_calls (ts) VALUES (?)").bind(now).run();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(API + path, { headers: { "X-API-KEY": env.NG_API_KEY, "X-LANGUAGE": "uk", Accept: "application/json" }, signal: controller.signal });
    const data = await res.json().catch(() => null);
    if (res.status === 429) {
      const wait = Math.min(Math.max(Number(res.headers.get("Retry-After")) || 60, 5), 600);
      await setMeta(db, "cooldown_until", now + wait * 1000);
    }
    if (!res.ok) {
      await setMeta(db, "last_error", JSON.stringify({ at: now, path, status: res.status, error: data?.error || "" }));
      return { status: res.status, error: data?.error || "http_" + res.status };
    }
    return { status: 200, data };
  } catch {
    return { status: 503, error: "network" };
  } finally {
    clearTimeout(timer);
  }
}

// ---- збирач ----
async function takeTickLock(db, now) {
  await db.prepare("INSERT OR IGNORE INTO ng_meta (key, value) VALUES ('tick', '0')").run();
  const r = await db.prepare("UPDATE ng_meta SET value = ? WHERE key = 'tick' AND CAST(value AS INTEGER) < ?").bind(String(now), now - TICK_EVERY_MS).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Що оновлювати цієї хвилини (до 3 запитів). */
function plan(minute, have) {
  const jobs = ["family", "map"];          // спершу сімʼя: з неї береться наш id для карти
  if (minute % 5 === 2 || !have.wars) jobs.push("wars");
  else if (minute % 10 === 4 || !have.rating) jobs.push("rating");
  else if (minute % 30 === 7 || !have.arena) jobs.push("arena");
  return jobs;
}

/** Злити дані про наші війни: карта (заплановані/поточні) + family/family-wars (результати з бійцями). */
async function saveWars(db, views, now) {
  if (!views.length) return;
  const ids = views.map((v) => v.id);
  const rows = (await db.prepare(`SELECT id, status, data FROM ng_wars WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all()).results || [];
  const old = new Map(rows.map((r) => [Number(r.id), r]));
  const stmts = [];
  for (const v of views) {
    const prev = old.get(v.id);
    if (prev && prev.status === "completed" && v.status !== "completed") continue;     // результат не відкочуємо назад
    const merged = prev ? { ...parse(prev.data, {}), ...v } : v;
    if (!merged.square && prev) merged.square = parse(prev.data, {}).square;
    stmts.push(db.prepare("INSERT INTO ng_wars (id, status, when_at, data, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, when_at = excluded.when_at, data = excluded.data, updated_at = excluded.updated_at")
      .bind(v.id, merged.status, merged.when || null, JSON.stringify(merged), now));
  }
  if (stmts.length) await db.batch(stmts);
}

export async function ngTick(env, h = {}, opts = {}) {
  const db = env.GAME_DB;
  if (!db || !env.NG_API_KEY) return { ok: false, error: "not_configured" };
  await ensureSchema(db);
  const now = Date.now();
  if (!opts.force && !(await takeTickLock(db, now))) return { ok: true, skipped: true };
  const meta = { family_id: await getMeta(db, "family_id") };
  const sv = server(env);
  const have = Object.fromEntries(await Promise.all(["wars", "rating", "arena"].map(async (k) => [k, !!(await getCache(db, k))])));
  const jobs = plan(Math.floor(now / 60_000), have);
  const done = {};
  for (const job of jobs) {
    let path;
    if (job === "map") path = `/family-map/${sv}`;
    else if (job === "family") { const q = familyQuery(env, meta); if (!q) continue; path = `/family/${sv}?${q}`; }
    else if (job === "wars") path = `/family-wars/${sv}`;
    else if (job === "rating") path = `/family-rating/${sv}`;
    else if (job === "arena") path = `/arena/${sv}`;
    const r = await ngFetch(env, db, path);
    done[job] = r.status;
    if (r.status !== 200) { if (r.status === 429) break; continue; }
    if (job === "family") {
      const card = familyCard(r.data);
      if (card.id && String(card.id) !== meta.family_id) { await setMeta(db, "family_id", card.id); meta.family_id = String(card.id); }
      await putCache(db, "family", card, now);
    } else if (job === "map") {
      await putCache(db, "map", mapView(r.data, meta.family_id), now);
    } else if (job === "wars") {
      await putCache(db, "wars", (r.data?.wars || []).map(normWar), now);
    } else if (job === "rating") {
      await putCache(db, "rating", ratingView(r.data), now);
    } else if (job === "arena") {
      await putCache(db, "arena", arenaView(r.data), now);
    }
  }
  const fid = Number(meta.family_id) || 0;
  if (fid) {
    const map = (await getCache(db, "map"))?.data;
    const fam = (await getCache(db, "family"))?.data;
    const feed = (await getCache(db, "wars"))?.data || [];
    const views = [];
    if (done.map === 200 && map) views.push(...warsFromMap({ squares: map.squares.map((s) => ({ ...s })) }, fid));
    if (done.family === 200 && fam) views.push(...fam.wars.map((w) => ourView(w, fid)).filter(Boolean));
    if (done.wars === 200) views.push(...feed.map((w) => ourView(w, fid)).filter(Boolean));
    // одна війна може прийти з кількох джерел — повніша (з бійцями) перемагає
    const byId = new Map();
    for (const v of views) { const p = byId.get(v.id); if (!p || (v.ours && !p.ours) || v.status === "completed") byId.set(v.id, { ...p, ...v }); }
    await saveWars(db, [...byId.values()], now);
    if (done.map === 200 && map) await zoneEvents(env, db, h, map, now);
    await warEvents(env, db, h, now);
    await weekly(env, db, h, now);
  }
  return { ok: true, jobs: done };
}

// ---- події для бота ----
export const kyiv = (ms) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", weekday: "short", hour: "2-digit", year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { weekday: p.weekday, hour: Number(p.hour), date: `${p.year}-${p.month}-${p.day}` };
};

async function send(env, h, kind, payload) {
  if (!h.callCabinet) return false;
  const { status, data } = await h.callCabinet(env, "ng_event", { kind, site: SITE, server: server(env), ...payload });
  return status === 200 && !!data?.ok;
}

async function warEvents(env, db, h, now) {
  const rows = (await db.prepare("SELECT id, status, data, notified FROM ng_wars WHERE updated_at > ? ORDER BY when_at").bind(now - 3 * 86400_000).all()).results || [];
  const seeded = await getMeta(db, "seeded");
  if (!seeded) {
    // перший запуск: не засипати канал старими війнами за 14 днів
    await db.prepare("UPDATE ng_wars SET notified = 'sar'").run();
    await setMeta(db, "seeded", now);
    return;
  }
  for (const r of rows) {
    const w = parse(r.data, null);
    if (!w) continue;
    let flag = null, kind = null, skip = false;
    if (r.status === "scheduled" && !r.notified.includes("s")) { flag = "s"; kind = "war_scheduled"; skip = (w.when || 0) < now; }
    else if (r.status === "active" && !r.notified.includes("a")) { flag = "sa"; kind = "war_started"; }
    else if (r.status === "completed" && !r.notified.includes("r") && w.result) {
      flag = "sar"; kind = "war_result"; skip = now - (w.endedAt || w.when || now) > RESULT_NOTIFY_MAX_MS;
    }
    if (!flag) continue;
    const ok = skip || (await send(env, h, kind, { war: compactWar(w) }));
    if (ok) await db.prepare("UPDATE ng_wars SET notified = ? WHERE id = ?").bind([...new Set((r.notified + flag).split(""))].join(""), r.id).run();
  }
}

const compactWar = (w) => ({
  id: w.id, zoneId: w.zoneId, status: w.status, side: w.side, result: w.result || null, enemy: w.enemy || null,
  ourKills: w.ourKills ?? null, enemyKills: w.enemyKills ?? null, participantLimit: w.participantLimit || null,
  scheduledAt: w.scheduledAt || null, startedAt: w.startedAt || null, endedAt: w.endedAt || null, square: w.square || null,
  ours: (w.ours || []).slice(0, 15),
});

async function zoneEvents(env, db, h, map, now) {
  const zones = map.squares.filter((s) => s.ours).map((s) => s.zoneId).sort((a, b) => a - b);
  const prevRaw = await getMeta(db, "zones");
  await setMeta(db, "zones", JSON.stringify(zones));
  if (prevRaw == null) return;
  const prev = new Set(parse(prevRaw, []));
  const next = new Set(zones);
  const sq = (id) => { const s = map.squares.find((x) => x.zoneId === id); return s ? { zoneId: id, type: s.type, label: s.label, center: s.center, incomePerHour: s.incomePerHour, influencePerDay: s.influencePerDay, owner: s.owner } : { zoneId: id }; };
  for (const z of next) if (!prev.has(z)) await send(env, h, "zone_gained", { square: sq(z), total: zones.length });
  for (const z of prev) if (!next.has(z)) await send(env, h, "zone_lost", { square: sq(z), total: zones.length });
}

async function weekly(env, db, h, now) {
  const k = kyiv(now);
  if (k.weekday !== "Mon" || k.hour < 12) return;
  if ((await getMeta(db, "weekly")) === k.date) return;
  const fam = (await getCache(db, "family"))?.data;
  if (!fam) return;
  const views = await ourWarsSince(db, now - 7 * 86400_000);
  const done = views.filter((w) => w.status === "completed");
  const map = (await getCache(db, "map"))?.data;
  const ok = await send(env, h, "weekly", {
    family: { name: fam.name, tag: fam.tag, rank: fam.rank, prevRank: fam.prevRank, rating: fam.rating, members: fam.members, season: fam.season },
    week: { played: done.length, won: done.filter((w) => w.result === "win").length, lost: done.filter((w) => w.result === "loss").length },
    squares: map?.ours || null,
    top: fighterStats(done).slice(0, 5),
  });
  if (ok) await setMeta(db, "weekly", k.date);
}

async function ourWarsSince(db, since, limit = 500) {
  const rows = (await db.prepare("SELECT data FROM ng_wars WHERE when_at >= ? ORDER BY when_at DESC LIMIT ?").bind(since, limit).all()).results || [];
  return rows.map((r) => parse(r.data, null)).filter(Boolean);
}

// ---- коротко для /live/state (CASTRO CONTROL) і /ng/state ----
export async function ngLight(env) {
  const db = env.GAME_DB;
  if (!db) return null;
  await ensureSchema(db);
  const fam = await getCache(db, "family");
  const map = await getCache(db, "map");
  const now = Date.now();
  const upcoming = ((await db.prepare("SELECT data FROM ng_wars WHERE status IN ('scheduled','active') AND (when_at IS NULL OR when_at > ?) ORDER BY when_at LIMIT 5")
    .bind(now - 3 * 3600_000).all()).results || []).map((r) => compactWar(parse(r.data, {})));
  const last = await db.prepare("SELECT data FROM ng_wars WHERE status = 'completed' ORDER BY when_at DESC LIMIT 1").first();
  return {
    configured: !!env.NG_API_KEY, server: server(env),
    family: fam?.data ? { id: fam.data.id, name: fam.data.name, tag: fam.data.tag, color: fam.data.color, logoUrl: fam.data.logoUrl, members: fam.data.members,
      rank: fam.data.rank, prevRank: fam.data.prevRank, rating: fam.data.rating, season: fam.data.season, warSummary: fam.data.warSummary } : null,
    squares: map?.data?.ours || null,
    upcoming, last: last ? compactWar(parse(last.data, {})) : null,
    updated: Math.max(fam?.at || 0, map?.at || 0) || null,
  };
}

// ---- учасники сімʼї (бот) для привʼязки бійців ----
async function familyMembers(env, db, h) {
  const c = await getCache(db, "members");
  if (c && Date.now() - c.at < MEMBERS_TTL_MS) return c.data;
  const { status, data } = await h.callCabinet(env, "members", {});
  if (status === 200 && data?.ok && Array.isArray(data.members)) {
    await putCache(db, "members", data.members);
    return data.members;
  }
  return c?.data || [];
}
const linksMap = async (db) => Object.fromEntries(((await db.prepare("SELECT character_id, user_id FROM ng_links").all()).results || []).map((r) => [String(r.character_id), String(r.user_id)]));

// ---- маршрути ----
export async function handleNg(request, env, url, h, ctx) {
  // публічне: склад сімʼї в грі для сторінки «Сімʼя» (дані й так публічні в API NG)
  if (request.method === "GET" && url.pathname === "/ng/public") {
    if (!env.GAME_DB) return h.json(request, env, { ok: false, error: "not_configured" }, 503);
    await ensureSchema(env.GAME_DB);
    const fam = await getCache(env.GAME_DB, "family");
    const f = fam?.data;
    return h.json(request, env, f ? { ok: true, name: f.name, tag: f.tag, members: f.members, rank: f.rank, rating: f.rating, updated: fam.at }
      : { ok: false, error: "no_data" }, f ? 200 : 503, { "Cache-Control": "public, max-age=60" });
  }
  const session = await h.getSession(request, env);
  if (!session) return h.json(request, env, { ok: false, error: "unauthorized" }, 401);
  if (!env.GAME_DB) return h.json(request, env, { ok: false, error: "not_configured" }, 503);
  const info = await h.memberInfo(env, String(session.user.id), h.callCabinet);
  if (!info.ok) {
    return info.unavailable
      ? h.json(request, env, { ok: false, error: "bot_unreachable" }, 503)
      : h.json(request, env, { ok: false, error: "no_access" }, 403);
  }
  const db = env.GAME_DB;
  await ensureSchema(db);
  const me = String(session.user.id);
  const out = (data, status = 200) => h.json(request, env, data, status);

  // збирач із запиту — якщо Cron ще не ввімкнено або він відстав
  const fam = await getCache(db, "family"), map = await getCache(db, "map");
  if (env.NG_API_KEY && Date.now() - Math.min(fam?.at || 0, map?.at || 0) > STALE_MS && ctx?.waitUntil) ctx.waitUntil(ngTick(env, h).catch((e) => console.error("ng tick", e)));

  try {
    if (request.method === "GET" && url.pathname === "/ng/state") {
      const light = await ngLight(env);
      const rating = (await getCache(db, "rating"))?.data;
      const fid = light.family?.id;
      const err = parse(await getMeta(db, "last_error"), null);
      return out({ ok: true, lead: info.lead, ...light, familyConfigured: !!(env.NG_FAMILY_ID || env.NG_FAMILY_TAG), lastError: err && Date.now() - err.at < 10 * 60_000 ? err : null,
        rating: rating ? { season: rating.season, top: rating.families.slice(0, 10), mine: rating.families.find((f) => f.id === fid) || null } : null,
        seasons: (fam?.data?.seasons) || [] });
    }
    if (request.method === "GET" && url.pathname === "/ng/map") {
      const m = await getCache(db, "map");
      return out({ ok: true, familyId: Number(await getMeta(db, "family_id")) || null, updated: m?.at || null, map: m?.data || null });
    }
    if (request.method === "GET" && url.pathname === "/ng/wars") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
      const rows = (await db.prepare("SELECT data FROM ng_wars ORDER BY when_at DESC LIMIT ?").bind(limit).all()).results || [];
      const feed = await getCache(db, "wars");
      return out({ ok: true, wars: rows.map((r) => parse(r.data, null)).filter(Boolean), feed: { updated: feed?.at || null, wars: (feed?.data || []).slice(0, 60).map((w) => ({ ...w, players: undefined })) } });
    }
    if (request.method === "GET" && url.pathname === "/ng/fighters") {
      const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 0, 0), 3650);
      const views = await ourWarsSince(db, days ? Date.now() - days * 86400_000 : 0, 2000);
      const stats = matchMembers(fighterStats(views), await familyMembers(env, db, h), await linksMap(db));
      return out({ ok: true, days, wars: views.filter((w) => w.status === "completed").length, fighters: stats, me });
    }
    if (request.method === "GET" && (url.pathname === "/ng/rating" || url.pathname === "/ng/arena")) {
      const key = url.pathname.slice(4);
      const c = await getCache(db, key);
      return out({ ok: true, updated: c?.at || null, [key]: c?.data || null });
    }
    if (request.method === "GET" && url.pathname === "/ng/family") {
      const id = Number(url.searchParams.get("id")) || 0;
      const tag = String(url.searchParams.get("tag") || "").trim().slice(0, 12);
      if (!id && !/^[\p{L}\p{N}_.-]{1,12}$/u.test(tag)) return out({ ok: false, error: "bad_query" }, 400);
      const key = id ? `fam:id:${id}` : `fam:tag:${tag.toLowerCase()}`;
      const c = await getCache(db, key);
      if (c && Date.now() - c.at < RIVAL_TTL_MS) return out({ ok: true, updated: c.at, family: c.data });
      const r = await ngFetch(env, db, `/family/${server(env)}?${id ? "id=" + id : "tag=" + encodeURIComponent(tag)}`);
      if (r.status === 200) { const card = familyCard(r.data); await putCache(db, key, card); return out({ ok: true, updated: Date.now(), family: card }); }
      if (c) return out({ ok: true, updated: c.at, family: c.data, stale: true });
      if (r.status === 404) return out({ ok: false, error: "family_not_found" }, 404);
      return out({ ok: false, error: r.status === 429 ? "busy" : "ng_unavailable" }, r.status === 429 ? 429 : 503);
    }
    if (request.method === "POST" && url.pathname === "/ng/link") {
      let body; try { body = await request.json(); } catch { body = null; }
      const characterId = Math.trunc(Number(body?.character_id));
      if (!(characterId > 0)) return out({ ok: false, error: "bad_character" }, 400);
      const target = body?.user_id == null ? me : String(body.user_id);
      if (target !== me && !info.lead) return out({ ok: false, error: "forbidden" }, 403);
      if (body?.unlink) {
        const row = await db.prepare("SELECT user_id FROM ng_links WHERE character_id = ?").bind(characterId).first();
        if (row && row.user_id !== me && !info.lead) return out({ ok: false, error: "forbidden" }, 403);
        await db.prepare("DELETE FROM ng_links WHERE character_id = ?").bind(characterId).run();
        return out({ ok: true });
      }
      if (!/^\d{5,25}$/.test(target)) return out({ ok: false, error: "bad_user" }, 400);
      const known = (await ourWarsSince(db, 0, 2000)).some((w) => (w.ours || []).some((p) => p.characterId === characterId));
      if (!known) return out({ ok: false, error: "unknown_character" }, 404);
      const taken = await db.prepare("SELECT user_id FROM ng_links WHERE character_id = ?").bind(characterId).first();
      if (taken && taken.user_id !== target && !info.lead) return out({ ok: false, error: "taken" }, 409);
      await db.prepare("INSERT INTO ng_links (character_id, user_id, by_id, at) VALUES (?, ?, ?, ?) ON CONFLICT(character_id) DO UPDATE SET user_id = excluded.user_id, by_id = excluded.by_id, at = excluded.at")
        .bind(characterId, target, me, Date.now()).run();
      return out({ ok: true });
    }
    return out({ ok: false, error: "not_found" }, 404);
  } catch (error) {
    console.error("ng", error);
    return out({ ok: false, error: "server_error" }, 500);
  }
}
