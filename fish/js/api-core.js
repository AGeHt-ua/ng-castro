// Ядро API CASTRO Fishing. Один і той самий код працює:
//  • у Worker-і ng-castro-auth (сховище — D1, див. workers/auth/src/fish.js);
//  • у браузері в локальному режимі (сховище — localStorage, див. local-backend.js).
// Тут — права доступу, перевірка даних і бізнес-правила. Без залежностей від середовища.
import { SEED } from "./seed.js";

export const KINDS = ["fish", "baits", "gear", "spots", "tours"];
const ROLES = ["member", "elder", "leader"];
const RANK = { member: 1, elder: 2, leader: 3 };
const MAX_ITEM_BYTES = 16000;
const MAX_CATCHES = 20000;

class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (status, code) => { throw new ApiError(status, code); };

const str = (v, max = 120) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const numIn = (v, lo, hi, def = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const idOk = (v) => typeof v === "string" && /^[a-zA-Z0-9а-яА-ЯіїєґІЇЄҐ_-]{1,40}$/.test(v);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---- очищення записів каталогу (нічого зайвого в базу не потрапляє) ----
const CLEAN = {
  fish: (x) => ({
    name: str(x.name, 60) || fail(400, "name_required"), icon: str(x.icon, 8), img: str(x.img, 300),
    water: x.water === "salt" ? "salt" : "fresh", level: numIn(x.level, 1, 99, 1), rarity: ["common", "rare", "epic"].includes(x.rarity) ? x.rarity : "common",
    price: numIn(x.price, 0, 1e7), wMin: numIn(x.wMin, 0, 1e4), wMax: numIn(x.wMax, 0, 1e4), dMin: numIn(x.dMin, 0, 1e4), dMax: numIn(x.dMax, 0, 1e4),
    baits: Array.isArray(x.baits) ? x.baits.filter(idOk).slice(0, 20) : [],
  }),
  baits: (x) => ({ name: str(x.name, 60) || fail(400, "name_required"), icon: str(x.icon, 8), price: numIn(x.price, 0, 1e7) }),
  gear: (x) => ({
    name: str(x.name, 60) || fail(400, "name_required"), type: ["rod", "reel", "line", "hook", "weight"].includes(x.type) ? x.type : "rod",
    level: numIn(x.level, 1, 99, 1), price: numIn(x.price, 0, 1e8), power: numIn(x.power, 1, 5, 1), shop: str(x.shop, 80),
  }),
  spots: (x) => ({
    name: str(x.name, 60) || fail(400, "name_required"), water: x.water === "salt" ? "salt" : "fresh", level: numIn(x.level, 1, 99, 1),
    depth: str(x.depth, 30), x: numIn(x.x, -50, 150, 50), y: numIn(x.y, -50, 150, 50), r: numIn(x.r, 1, 20, 4), note: str(x.note, 200),
    desc: str(x.desc, 1000),
    // контур водойми: до 400 точок у канонічних %
    shape: Array.isArray(x.shape) ? x.shape.slice(0, 400).filter((p) => Array.isArray(p) && p.length === 2 && p.every((v) => Number.isFinite(+v))).map((p) => [numIn(p[0], -50, 150), numIn(p[1], -50, 150)]) : [],
    fish: Array.isArray(x.fish) ? x.fish.filter((f) => idOk(f?.id)).slice(0, 30).map((f) => ({ id: f.id, share: numIn(f.share, 0, 100) })) : [],
  }),
  tours: (x) => {
    const start = numIn(x.start, 0, 9e15), end = numIn(x.end, 0, 9e15);
    if (!(end > start)) fail(400, "bad_time");
    return {
      title: str(x.title, 80) || fail(400, "name_required"), metric: ["total", "count", "biggest"].includes(x.metric) ? x.metric : "total",
      start, end, spotId: idOk(x.spotId) ? x.spotId : null, prize: str(x.prize, 80), desc: str(x.desc, 500),
      fishIds: Array.isArray(x.fishIds) ? x.fishIds.filter(idOk).slice(0, 30) : [], createdBy: str(x.createdBy, 60),
    };
  },
};

const SETTINGS_CLEAN = {
  familyName: (v) => str(v, 40),
  mapImage: (v) => str(v, 400),
  mapStyle: (v) => (["dark", "road"].includes(v) ? v : "dark"),
  mapCalib: (v) => (v && typeof v === "object" ? {
    ax: numIn(v.ax, -100, 200), ay: numIn(v.ay, -100, 200), aX: numIn(v.aX, -1e5, 1e5), aY: numIn(v.aY, -1e5, 1e5),
    bx: numIn(v.bx, -100, 200), by: numIn(v.by, -100, 200), bX: numIn(v.bX, -1e5, 1e5), bY: numIn(v.bY, -1e5, 1e5),
  } : null),
  defaultBitesPerHour: (v) => numIn(v, 1, 500, 30),
  maxLevel: (v) => numIn(v, 1, 50, 15),
};

// Оснащення, на яке зловили: id предметів по слотах (вудка, котушка, волосінь, гачок, грузило, наживка).
export const RIG_SLOTS = ["rod", "reel", "line", "hook", "weight", "bait"];
function cleanRig(r) {
  const out = {};
  if (r && typeof r === "object") for (const k of RIG_SLOTS) if (idOk(r[k])) out[k] = r[k];
  return out;
}

function cleanCatch(x, user, now) {
  const qty = Math.round(numIn(x.qty, 1, 1000, 1));
  return {
    id: idOk(x.id) ? x.id : newId(), userId: user.id, userName: str(user.name, 60),
    fishId: idOk(x.fishId) ? x.fishId : fail(400, "fish_required"), spotId: idOk(x.spotId) ? x.spotId : null,
    qty, total: Math.round(numIn(x.total, 0, 1e9)), weight: numIn(x.weight, 0, 1e4), note: str(x.note, 120), rig: cleanRig(x.rig),
    ts: Math.min(numIn(x.ts, 0, 9e15, now) || now, now),
  };
}

/**
 * store — асинхронне сховище:
 *   listCatalog(kind) → [item]; putCatalog(kind, item, by); delCatalog(kind, id); replaceCatalog({kind: [items]}, by)
 *   getSettings() → {}; putSettings(obj)
 *   getRoles() → {id: role}; putRole(id, role)
 *   touchMember(user); getMembers() → {id: {name, avatar}}
 *   listCatches(sinceTs, limit) → [c]; getCatch(id); putCatch(c); delCatch(id); clearCatches(); countCatches()
 * opts.leaders — Discord ID, які завжди мають роль «Лідер» (щоб було кому роздати ролі).
 */
export function createFishApi(store, opts = {}) {
  const leaders = new Set((opts.leaders || []).map(String));
  const now = () => (opts.now ? opts.now() : Date.now());

  async function roleOf(id, roles) {
    if (leaders.has(String(id))) return "leader";
    roles ||= await store.getRoles();
    return ROLES.includes(roles[id]) ? roles[id] : "member";
  }
  const need = async (user, min, roles) => { if ((RANK[await roleOf(user.id, roles)] || 0) < RANK[min]) fail(403, "forbidden"); };

  async function ensureSeed(by) {
    const first = await store.listCatalog("fish");
    if (first.length) return;
    const spots = await store.listCatalog("spots");
    if (spots.length) return;
    await store.replaceCatalog({ fish: SEED.fish, baits: SEED.baits, gear: SEED.gear, spots: SEED.spots, tours: [] }, by);
    const s = await store.getSettings();
    if (!Object.keys(s).length) await store.putSettings({ ...SEED.settings });
  }

  async function state(user) {
    await ensureSeed("seed");
    await store.touchMember(user);
    const [settings, roles, members, catches, ...lists] = await Promise.all([
      store.getSettings(), store.getRoles(), store.getMembers(), store.listCatches(0, MAX_CATCHES), ...KINDS.map((k) => store.listCatalog(k)),
    ]);
    const allRoles = { ...roles };
    leaders.forEach((id) => (allRoles[id] = "leader"));
    const db = { settings: { ...SEED.settings, ...settings }, roles: allRoles, members, catches };
    KINDS.forEach((k, i) => (db[k] = lists[i]));
    return { me: { ...user, role: await roleOf(user.id, roles) }, db };
  }

  const routes = {
    "GET /fish/state": (u) => state(u),

    "POST /fish/catalog/upsert": async (u, b) => {
      await need(u, "elder");
      if (!KINDS.includes(b?.kind)) fail(400, "bad_kind");
      const item = { id: idOk(b.item?.id) ? b.item.id : newId(), ...CLEAN[b.kind](b.item || {}) };
      if (JSON.stringify(item).length > MAX_ITEM_BYTES) fail(413, "too_big");
      await store.putCatalog(b.kind, item, u.id);
      return { item };
    },
    "POST /fish/catalog/delete": async (u, b) => {
      await need(u, "elder");
      if (!KINDS.includes(b?.kind) || !idOk(b.id)) fail(400, "bad_request");
      await store.delCatalog(b.kind, b.id);
      return {};
    },

    "POST /fish/catch": async (u, b) => {
      const c = cleanCatch(b?.item || {}, u, now());
      const prev = await store.getCatch(c.id);
      if (prev && prev.userId !== u.id) fail(403, "forbidden");
      if (!prev && (await store.countCatches()) >= MAX_CATCHES) fail(507, "storage_full");
      await store.putCatch(c);
      return { item: c };
    },
    "POST /fish/catch/delete": async (u, b) => {
      if (!idOk(b?.id)) fail(400, "bad_request");
      const c = await store.getCatch(b.id);
      if (!c) return {};
      if (c.userId !== u.id) await need(u, "elder");
      await store.delCatch(b.id);
      return {};
    },

    "POST /fish/settings": async (u, b) => {
      await need(u, "leader");
      const cur = await store.getSettings();
      const next = { ...cur };
      for (const [k, fn] of Object.entries(SETTINGS_CLEAN)) if (b?.patch && k in b.patch) next[k] = fn(b.patch[k]);
      await store.putSettings(next);
      return { settings: { ...SEED.settings, ...next } };
    },
    "POST /fish/role": async (u, b) => {
      await need(u, "leader");
      const id = str(b?.userId, 40);
      if (!/^[\w-]{1,40}$/.test(id) || !ROLES.includes(b?.role)) fail(400, "bad_request");
      if (id === u.id) fail(400, "cannot_change_self");
      await store.putRole(id, b.role);
      return {};
    },

    "POST /fish/import": async (u, b) => {
      await need(u, "leader");
      const data = b?.db;
      if (!data || !Array.isArray(data.fish) || !Array.isArray(data.spots)) fail(400, "bad_file");
      const lists = {};
      for (const k of KINDS) lists[k] = (Array.isArray(data[k]) ? data[k] : []).slice(0, 500).map((x) => ({ id: idOk(x?.id) ? x.id : newId(), ...CLEAN[k](x || {}) }));
      await store.replaceCatalog(lists, u.id);
      if (data.settings) await routes["POST /fish/settings"](u, { patch: data.settings });
      return {};
    },
    "POST /fish/reset-catalog": async (u) => {
      await need(u, "leader");
      const tours = await store.listCatalog("tours");
      await store.replaceCatalog({ fish: SEED.fish, baits: SEED.baits, gear: SEED.gear, spots: SEED.spots, tours }, u.id);
      return {};
    },
    "POST /fish/clear-catches": async (u) => { await need(u, "leader"); await store.clearCatches(); return {}; },
    "POST /fish/demo-catches": async (u, b) => {
      await need(u, "leader");
      const list = (Array.isArray(b?.items) ? b.items : []).slice(0, 100);
      const members = await store.getMembers();
      for (const x of list) {
        const owner = members[x.userId] ? { id: x.userId, name: members[x.userId].name } : u;
        await store.putCatch({ ...cleanCatch({ ...x, id: undefined }, owner, now()), note: "демо" });
      }
      return {};
    },
  };

  /** handle(method, path, body, user) → { status, data } */
  return async function handle(method, path, body, user) {
    const fn = routes[`${method} ${path}`];
    if (!fn) return { status: 404, data: { ok: false, error: "not_found" } };
    if (!user?.id) return { status: 401, data: { ok: false, error: "unauthorized" } };
    try {
      return { status: 200, data: { ok: true, ...(await fn(user, body)) } };
    } catch (e) {
      if (e instanceof ApiError) return { status: e.status, data: { ok: false, error: e.message } };
      console.error("fish api", e);
      return { status: 500, data: { ok: false, error: "server_error" } };
    }
  };
}
