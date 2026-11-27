// Дані сайту. Завантажуються одним запитом GET /fish/state, зміни йдуть окремими POST-ами.
// Зміни застосовуються одразу (оптимістично); якщо сервер відмовив — показуємо помилку
// і перезавантажуємо стан із сервера.
//  • На сайті: https://auth.family-castro.com/fish/* (Worker ng-castro-auth, база D1).
//  • Локально: те саме ядро API (api-core.js) прямо в браузері, сховище — localStorage.
import { createFishApi } from "./api-core.js?v=9";
import { localFishStore } from "./local-backend.js";
import { DEV_USERS } from "./seed.js";

const API_BASE = "https://auth.family-castro.com";
const listeners = new Set();
let db = null;
let me = null;
let call = null;

const ERRORS = {
  forbidden: "Недостатньо прав для цієї дії",
  name_required: "Вкажіть назву",
  bad_time: "Кінець має бути пізніше за початок",
  fish_required: "Оберіть рибу",
  cannot_change_self: "Свою роль змінити не можна",
  bad_file: "Це не файл бази CASTRO Fishing",
  too_big: "Забагато даних в одному записі",
  storage_full: "База улову переповнена — попросіть лідера почистити старі записи",
  unauthorized: "Сесія закінчилась — увійдіть знову",
  no_access: "Доступ лише для членів сім'ї",
  bot_unreachable: "Бот сім'ї не відповідає — спробуйте за хвилину",
};
export const errorText = (code) => ERRORS[code] || "Помилка: " + code;

export class StoreError extends Error { constructor(code, status) { super(code); this.code = code; this.status = status; } }

function emit() { listeners.forEach((fn) => { try { fn(db); } catch (e) { console.error(e); } }); }
function notify(text) { window.dispatchEvent(new CustomEvent("fish-error", { detail: text })); }

export function initTransport({ local, user }) {
  if (local) {
    const handle = createFishApi(localFishStore(), { leaders: [DEV_USERS[0].id] });
    call = async (method, path, body) => {
      const { status, data } = await handle(method, path, body ? JSON.parse(JSON.stringify(body)) : null, user);
      if (!data.ok) throw new StoreError(data.error, status);
      return data;
    };
  } else {
    call = async (method, path, body) => {
      let res;
      try {
        res = await fetch(API_BASE + path, {
          method, credentials: "include", cache: "no-store",
          headers: body ? { "Content-Type": "application/json" } : undefined,
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch { throw new StoreError("network", 0); }
      const data = await res.json().catch(() => ({ ok: false, error: "bad_response" }));
      if (!data.ok) throw new StoreError(data.error || "server_error", res.status);
      return data;
    };
  }
}

export async function loadState() {
  const data = await call("GET", "/fish/state");
  db = data.db; me = data.me;
  emit();
  return data;
}

function send(path, body, after) {
  return call("POST", path, body)
    .then((data) => { after?.(data); return data; })
    .catch((e) => {
      notify(errorText(e.code || e.message));
      loadState().then(() => window.dispatchEvent(new Event("fish-reloaded"))).catch(() => {});
    });
}

export const getDb = () => db;
export const getMe = () => me;
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export function byId(col, id) { return (db?.[col] || []).find((x) => x.id === id) || null; }

function putLocal(col, item) {
  const list = db[col] || (db[col] = []);
  const i = list.findIndex((x) => x.id === item.id);
  if (i >= 0) list[i] = { ...list[i], ...item }; else list.push(item);
}

export function upsert(col, item) {
  if (!item.id) item.id = uid();
  if (col === "catches") {
    item = { ...item, userId: item.userId || me.id, userName: item.userName || me.name, ts: item.ts || Date.now() };
    putLocal(col, item); emit();
    send("/fish/catch", { item }, (d) => { putLocal(col, d.item); });
  } else {
    putLocal(col, item); emit();
    send("/fish/catalog/upsert", { kind: col, item }, (d) => { putLocal(col, d.item); });
  }
  return item;
}

export function remove(col, id) {
  db[col] = (db[col] || []).filter((x) => x.id !== id); emit();
  if (col === "catches") send("/fish/catch/delete", { id });
  else send("/fish/catalog/delete", { kind: col, id });
}

export function setSettings(patch) {
  db.settings = { ...db.settings, ...patch }; emit();
  return send("/fish/settings", { patch }, (d) => { db.settings = d.settings; emit(); });
}
export function setRole(userId, role) { db.roles = { ...db.roles, [userId]: role }; emit(); return send("/fish/role", { userId, role }); }

export function exportJson() {
  const { fish, baits, gear, spots, tours, settings } = db;
  return JSON.stringify({ app: "castro-fishing", exported: new Date().toISOString(), settings, fish, baits, gear, spots, tours, catches: db.catches }, null, 2);
}
export async function importJson(text) {
  let data; try { data = JSON.parse(text); } catch { throw new StoreError("bad_file"); }
  await call("POST", "/fish/import", { db: data });
  await loadState();
}
export async function resetCatalog() { await call("POST", "/fish/reset-catalog", {}); await loadState(); }
export async function clearCatches() { await call("POST", "/fish/clear-catches", {}); await loadState(); }
export async function addCatches(items) { await call("POST", "/fish/demo-catches", { items }); await loadState(); }

// Особисті налаштування цього браузера (рівень, темп, снасть) — не спільні.
export function pref(key, fallback) {
  try { const v = localStorage.getItem("cfish.pref." + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
}
export function setPref(key, value) { try { localStorage.setItem("cfish.pref." + key, JSON.stringify(value)); } catch {} }
