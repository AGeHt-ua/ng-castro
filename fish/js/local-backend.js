// Локальне сховище для режиму розробки: ті самі методи, що й D1-сховище у Worker-і,
// тільки дані лежать у localStorage цього браузера.
import { KINDS } from "./api-core.js";
import { DEV_ROLES } from "./seed.js";

const KEY = "cfish.local.v2";
const clone = (v) => JSON.parse(JSON.stringify(v));

export function localFishStore() {
  let s;
  try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!s || typeof s !== "object") s = { catalog: {}, settings: {}, roles: { ...DEV_ROLES }, members: {}, catches: [] };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  const list = (kind) => (s.catalog[kind] ||= []);

  return {
    async listCatalog(kind) { return clone(list(kind)); },
    async putCatalog(kind, item) { const l = list(kind); const i = l.findIndex((x) => x.id === item.id); if (i >= 0) l[i] = clone(item); else l.push(clone(item)); save(); },
    async delCatalog(kind, id) { s.catalog[kind] = list(kind).filter((x) => x.id !== id); save(); },
    async replaceCatalog(lists) { for (const k of KINDS) if (Array.isArray(lists[k])) s.catalog[k] = clone(lists[k]); save(); },
    async getSettings() { return clone(s.settings); },
    async putSettings(obj) { s.settings = clone(obj); save(); },
    async getRoles() { return clone(s.roles); },
    async putRole(id, role) { s.roles[id] = role; save(); },
    async touchMember(u) { s.members[u.id] = { name: u.name, avatar: u.avatar || "" }; save(); },
    async getMembers() { return clone(s.members); },
    async listCatches(since, limit) { return clone(s.catches.filter((c) => c.ts >= since).sort((a, b) => b.ts - a.ts).slice(0, limit)); },
    async getCatch(id) { const c = s.catches.find((x) => x.id === id); return c ? clone(c) : null; },
    async putCatch(c) { const i = s.catches.findIndex((x) => x.id === c.id); if (i >= 0) s.catches[i] = clone(c); else s.catches.push(clone(c)); save(); },
    async delCatch(id) { s.catches = s.catches.filter((x) => x.id !== id); save(); },
    async clearCatches() { s.catches = []; save(); },
    async countCatches() { return s.catches.length; },
  };
}
