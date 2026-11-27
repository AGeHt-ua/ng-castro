// Вхід. На сайті — через Discord-сесію auth.family-castro.com (та сама, що на головній і в /cabinet/).
// Роль у CASTRO Fishing приходить з сервера разом зі станом (GET /fish/state).
// Локально (localhost) — тестові користувачі, перемикаються в профілі.
import { DEV_USERS } from "./seed.js";
import { getDb, getMe, pref, setPref } from "./store.js";

const AUTH_BASE = "https://auth.family-castro.com";
export const IS_LOCAL = ["localhost", "127.0.0.1", ""].includes(location.hostname) || location.protocol === "file:";

const RANK = { member: 1, elder: 2, leader: 3 };
export const ROLE_NAMES = { member: "Учасник", elder: "Старший", leader: "Лідер" };

let current = null;

export async function initAuth() {
  if (IS_LOCAL) {
    const id = pref("devUser", DEV_USERS[0].id);
    current = DEV_USERS.find((u) => u.id === id) || DEV_USERS[0];
    return current;
  }
  try {
    const res = await fetch(AUTH_BASE + "/auth/me", { credentials: "include", cache: "no-store" });
    const data = await res.json().catch(() => null);
    if (data?.ok && data.user?.id) {
      const u = data.user;
      current = {
        id: String(u.id),
        name: u.name || u.username || "Discord",
        avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=128` : "",
      };
    }
  } catch {}
  return current;
}

export const user = () => current;
export function roleOf(id) {
  if (!id) return null;
  if (id === current?.id && getMe()?.role) return getMe().role;
  return getDb()?.roles?.[id] || "member";
}
export const role = () => roleOf(current?.id);
export const can = (need) => !!current && !!getDb() && (RANK[role()] || 0) >= (RANK[need] || 99);

export function login() {
  if (IS_LOCAL) return;
  location.href = `${AUTH_BASE}/auth/login?return=${encodeURIComponent(location.href)}`;
}
export async function logout() {
  if (!IS_LOCAL) { try { await fetch(AUTH_BASE + "/auth/logout", { method: "POST", credentials: "include" }); } catch {} }
  location.reload();
}
export function switchDevUser(id) { setPref("devUser", id); location.reload(); }
export const devUsers = () => DEV_USERS;
