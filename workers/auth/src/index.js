import * as Empire from "./empire.js";
import { handleContracts } from "./contracts.js";
import { handleLive, memberInfo } from "./live.js";
import { handleNg, ngTick } from "./ng.js";
import { handleBoard, birthdayTick } from "./board.js";
import { cashBotReview } from "./cash.js";

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;
const STATE_TTL_SECONDS = 10 * 60;
const SESSION_COOKIE = "ng_castro_session";
const textEncoder = new TextEncoder();

const base64UrlEncode = (value) => {
  const bytes = value instanceof Uint8Array ? value : textEncoder.encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
};

const base64UrlDecode = (value) => {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(base64);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
};

const randomToken = (bytes = 32) => {
  const random = new Uint8Array(bytes);
  crypto.getRandomValues(random);
  return base64UrlEncode(random);
};

const allowedOrigins = (env) => String(env.SITE_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

const isAllowedOrigin = (request, env) => {
  const origin = request.headers.get("Origin");
  return !origin || allowedOrigins(env).includes(origin);
};

const corsHeaders = (request, env) => {
  const origin = request.headers.get("Origin");
  if (!origin || !allowedOrigins(env).includes(origin)) return { Vary: "Origin" };
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    Vary: "Origin",
  };
};

const json = (request, env, payload, status = 200, headers = {}) => new Response(JSON.stringify(payload), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(request, env), ...headers },
});

const readCookie = (request, name) => {
  const row = request.headers.get("Cookie") || "";
  return row.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1) || null;
};

const sessionCookie = (env, sessionId, maxAge) => [
  `${SESSION_COOKIE}=${sessionId}`,
  "Path=/",
  `Domain=${env.COOKIE_DOMAIN || ".family-castro.com"}`,
  "HttpOnly",
  "Secure",
  "SameSite=Lax",
  `Max-Age=${maxAge}`,
].join("; ");

const hmac = async (secret, value) => {
  const key = await crypto.subtle.importKey("raw", textEncoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, textEncoder.encode(value)));
};

const constantTimeEqual = (a, b) => {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) difference |= a[index] ^ b[index];
  return difference === 0;
};

// The nonce inside the signed state is also set as a cookie on /auth/login, so a callback URL only
// works in the browser that started the login (stops login CSRF with someone else's callback link).
const OAUTH_NONCE_COOKIE = "castro_oauth";
const oauthNonceCookie = (nonce, maxAge) => `${OAUTH_NONCE_COOKIE}=${nonce}; Path=/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

const makeState = async (env, returnUrl, nonce) => {
  const payload = base64UrlEncode(JSON.stringify({ returnUrl, exp: Date.now() + STATE_TTL_SECONDS * 1000, nonce }));
  const signature = base64UrlEncode(await hmac(env.OAUTH_STATE_SECRET, payload));
  return `${payload}.${signature}`;
};

const verifyState = async (env, state) => {
  const [payload, signature] = String(state || "").split(".");
  if (!payload || !signature) return null;
  const expected = await hmac(env.OAUTH_STATE_SECRET, payload);
  let received;
  try { received = base64UrlDecode(signature); } catch { return null; }
  if (!constantTimeEqual(expected, received)) return null;
  try {
    const decoded = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
    return Number(decoded.exp) > Date.now() && typeof decoded.returnUrl === "string" ? decoded : null;
  } catch { return null; }
};

const safeReturnUrl = (value, env) => {
  try {
    const url = new URL(value);
    return allowedOrigins(env).includes(url.origin) ? url.toString() : `${allowedOrigins(env)[0]}/`;
  } catch {
    return `${allowedOrigins(env)[0]}/`;
  }
};

// CASTRO CONTROL signs its user in here without a second Discord login: the app's own auth Worker
// (auth.family-castro.fun) issues a ticket for the Discord user signed in to the app, HMAC-signed with
// the shared APP_BRIDGE_SECRET, valid for a minute and good for one use.
const APP_TICKET_MAX_AGE_MS = 2 * 60 * 1000;

const verifyAppTicket = async (env, ticket) => {
  if (!env.APP_BRIDGE_SECRET) return null;
  const [payload, signature] = String(ticket || "").split(".");
  if (!payload || !signature || payload.length > 2048) return null;
  let received;
  try { received = base64UrlDecode(signature); } catch { return null; }
  if (!constantTimeEqual(await hmac(env.APP_BRIDGE_SECRET, payload), received)) return null;
  let data;
  try { data = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload))); } catch { return null; }
  const now = Date.now();
  const exp = Number(data?.exp);
  if (data?.v !== 1 || !(exp > now) || exp - now > APP_TICKET_MAX_AGE_MS) return null;
  if (!/^\d{5,25}$/.test(String(data.id || "")) || !/^[A-Za-z0-9_-]{16,64}$/.test(String(data.nonce || ""))) return null;
  return data;
};

// The site sends its cookie; CASTRO CONTROL (its «Сім'я» page) sends the same session id as a Bearer
// token. Browsers can't add that header cross-site: CORS allows only Content-Type.
const bearerSession = (request) => {
  const header = request.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : null;
};

// A valid unused app ticket → a new site session ({ sessionId, user }), or null.
const redeemAppTicket = async (env, raw) => {
  const ticket = await verifyAppTicket(env, raw);
  if (!ticket) return null;
  const nonceKey = `app-ticket:${ticket.nonce}`;
  if (await env.SESSIONS.get(nonceKey)) return null;
  await env.SESSIONS.put(nonceKey, "1", { expirationTtl: 300 });
  const sessionId = randomToken(32);
  const user = publicUser({ id: ticket.id, username: ticket.username, global_name: ticket.name, avatar: ticket.avatar });
  await env.SESSIONS.put(`session:${sessionId}`, JSON.stringify(user), { expirationTtl: SESSION_TTL_SECONDS });
  return { sessionId, user };
};

const getSession = async (request, env) => {
  const sessionId = readCookie(request, SESSION_COOKIE) || bearerSession(request);
  if (!sessionId || !/^[A-Za-z0-9_-]{20,200}$/.test(sessionId)) return null;
  const session = await env.SESSIONS.get(`session:${sessionId}`, "json");
  return session?.id ? { sessionId, user: session } : null;
};

const publicUser = (user) => ({
  id: String(user.id),
  username: user.username || "",
  name: user.global_name || user.username || "Discord",
  avatar: user.avatar || null,
});

const profileFor = async (env, userId) => (await env.PROFILES.get(`profile:${userId}`, "json")) || {};

const cleanProfile = (value, current) => {
  const ic = String(value?.ic ?? current.ic ?? "").trim().replace(/\s+/g, " ").slice(0, 32);
  const sid = String(value?.sid ?? current.sid ?? "").replace(/\D/g, "").slice(0, 10);
  if (ic && ic.trim().split(/\s+/).length < 2) throw new Error("Вкажи ім’я та прізвище персонажа.");
  if (sid && !/^\d{1,10}$/.test(sid)) throw new Error("Static ID має містити лише цифри.");
  return { ...current, ic, sid, updatedAt: new Date().toISOString() };
};

// ---- Особистий кабінет: підписаний запит до бота CASTRO NG (cabinet_api.py) ----
const CABINET_TIMEOUT_MS = 8000;

const callCabinet = async (env, action, payload) => {
  if (!env.CABINET_API_URL || !env.CABINET_API_SECRET) return { status: 503, data: { ok: false, error: "cabinet_not_configured" } };
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomToken(18);
  const signature = base64UrlEncode(await hmac(env.CABINET_API_SECRET, `${timestamp}.${nonce}.${body}`));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CABINET_TIMEOUT_MS);
  try {
    const response = await fetch(`${String(env.CABINET_API_URL).replace(/\/+$/, "")}/cabinet/${action}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Castro-Timestamp": timestamp,
        "X-Castro-Nonce": nonce,
        "X-Castro-Signature": signature,
      },
      body,
      signal: controller.signal,
    });
    // The bot signs its answer too (cabinet_api.py): the link is plain HTTP, so an unsigned answer could be forged.
    const text = await response.text();
    let received;
    try { received = base64UrlDecode(response.headers.get("X-Castro-Signature") || ""); } catch { received = new Uint8Array(); }
    if (!constantTimeEqual(await hmac(env.CABINET_API_SECRET, `${timestamp}.resp:${nonce}.${text}`), received)) {
      return { status: 503, data: { ok: false, error: "bad_bot_signature" } };
    }
    let data;
    try { data = JSON.parse(text); } catch { data = { ok: false, error: "bad_bot_response" }; }
    return { status: response.ok ? 200 : (response.status >= 500 ? 503 : response.status), data };
  } catch {
    return { status: 503, data: { ok: false, error: "bot_unreachable" } };
  } finally {
    clearTimeout(timer);
  }
};

// Запит від бота (кнопки під заявкою каси в Discord): той самий секрет і підпис, що й у callCabinet, але з
// "bot:" перед nonce — запит Worker'а до бота не видати за запит бота. Повтор запиту нешкідливий: заявку
// розглядають один раз (cash.js), тож одноразовість nonce не зберігаємо.
const signedBotBody = async (request, env) => {
  const text = await request.text();
  const timestamp = request.headers.get("X-Castro-Timestamp") || "";
  const nonce = request.headers.get("X-Castro-Nonce") || "";
  if (!env.CABINET_API_SECRET || text.length > 10_000 || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return null;
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= 60)) return null;
  let received;
  try { received = base64UrlDecode(request.headers.get("X-Castro-Signature") || ""); } catch { return null; }
  if (!constantTimeEqual(await hmac(env.CABINET_API_SECRET, `${timestamp}.bot:${nonce}.${text}`), received)) return null;
  try { return JSON.parse(text); } catch { return null; }
};

// ---- CASTRO: Empire — доступ лише учасникам (поки гра в кабінеті) ----
const ACCESS_TTL_MS = 10 * 60 * 1000;
const ACCESS_STALE_MS = 24 * 60 * 60 * 1000;

const gameAccess = async (env, userId) => {
  const now = Date.now();
  const cached = await env.GAME_DB.prepare("SELECT ok, checked_at FROM access_cache WHERE user_id = ?").bind(userId).first();
  if (cached && now - Number(cached.checked_at) < ACCESS_TTL_MS) return { ok: !!cached.ok };
  const { status, data } = await callCabinet(env, "state", { user_id: userId });
  if (status === 200 && data?.ok) {
    await env.GAME_DB.prepare("INSERT INTO access_cache (user_id, ok, checked_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET ok = excluded.ok, checked_at = excluded.checked_at")
      .bind(userId, data.access ? 1 : 0, now).run();
    return { ok: !!data.access, reason: data.reason };
  }
  // Бот тимчасово недоступний — пускаємо за нещодавньою успішною перевіркою.
  if (cached && cached.ok && now - Number(cached.checked_at) < ACCESS_STALE_MS) return { ok: true };
  return { ok: false, unavailable: true };
};

const avatarUrl = (user) => (user?.id && user?.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : null);

const gameRoute = async (request, env, url) => {
  const session = await getSession(request, env);
  if (!session) return json(request, env, { ok: false, error: "unauthorized" }, 401);
  if (!env.GAME_DB) return json(request, env, { ok: false, error: "game_not_configured" }, 503);
  const userId = String(session.user.id);
  const access = await gameAccess(env, userId);
  if (!access.ok) {
    return access.unavailable
      ? json(request, env, { ok: false, error: "bot_unreachable" }, 503)
      : json(request, env, { ok: false, error: "no_access", reason: access.reason || "no_role" }, 403);
  }
  const player = { name: session.user.name, avatar: avatarUrl(session.user) };
  const now = Date.now();

  if (request.method === "GET" && url.pathname === "/game/state") {
    const { state, isNew } = await Empire.loadState(env.GAME_DB, userId, now);
    const offline = isNew ? { gain: 0, seconds: 0, capped: false } : Empire.settle(state, now);
    await Empire.saveState(env.GAME_DB, userId, player, state);
    const place = await Empire.placeOf(env.GAME_DB, state.earned);
    return json(request, env, {
      ok: true, isNew, player: { id: userId, ...player }, config: Empire.publicConfig(),
      state: Empire.view(state), offline: offline.seconds >= 60 ? offline : null, place,
    });
  }

  if (request.method === "POST" && url.pathname === "/game/upgrade") {
    let body;
    try { body = await request.json(); } catch { return json(request, env, { ok: false, error: "bad_json" }, 400); }
    const target = String(body?.target || "");
    const count = body?.count === "max" ? "max" : Number(body?.count) || 1;
    const { state } = await Empire.loadState(env.GAME_DB, userId, now);
    Empire.settle(state, now);
    let result;
    try { result = Empire.upgrade(state, target, count); } catch { return json(request, env, { ok: false, error: "unknown_target" }, 400); }
    await Empire.saveState(env.GAME_DB, userId, player, state);
    return json(request, env, { ok: true, result, state: Empire.view(state) });
  }

  if (request.method === "POST" && url.pathname.startsWith("/game/incident/")) {
    let body;
    try { body = await request.json(); } catch { return json(request, env, { ok: false, error: "bad_json" }, 400); }
    const id = String(body?.id || "");
    const action = url.pathname.slice("/game/incident/".length);
    const { state } = await Empire.loadState(env.GAME_DB, userId, now);
    Empire.settle(state, now);
    let result;
    try {
      if (action === "start") result = Empire.startIncidentGame(state, id, now);
      else if (action === "finish") result = Empire.finishIncidentGame(state, id, String(body?.token || ""), body?.score, now);
      else if (action === "hire") result = Empire.hireForIncident(state, id, now);
      else return json(request, env, { ok: false, error: "Not found" }, 404);
    } catch (error) {
      await Empire.saveState(env.GAME_DB, userId, player, state);
      return json(request, env, { ok: false, error: error.message || "incident_error", state: Empire.view(state) }, 409);
    }
    await Empire.saveState(env.GAME_DB, userId, player, state);
    return json(request, env, { ok: true, result, state: Empire.view(state) });
  }

  if (request.method === "POST" && (url.pathname.startsWith("/game/battle/") || url.pathname === "/game/arsenal")) {
    let body;
    try { body = await request.json(); } catch { return json(request, env, { ok: false, error: "bad_json" }, 400); }
    const { state } = await Empire.loadState(env.GAME_DB, userId, now);
    Empire.settle(state, now);
    let result;
    try {
      if (url.pathname === "/game/battle/start") result = Empire.startBattle(state, body?.mode === "attack" ? "attack" : "defend", now, String(body?.family || ""));
      else if (url.pathname === "/game/battle/finish") result = Empire.finishBattle(state, String(body?.token || ""), { won: !!body?.won, boss: !!body?.boss }, now);
      else if (url.pathname === "/game/arsenal") result = Empire.buyArsenal(state, String(body?.item || ""));
      else return json(request, env, { ok: false, error: "Not found" }, 404);
    } catch (error) {
      await Empire.saveState(env.GAME_DB, userId, player, state);
      return json(request, env, { ok: false, error: error.message || "battle_error", state: Empire.view(state) }, 409);
    }
    await Empire.saveState(env.GAME_DB, userId, player, state);
    return json(request, env, { ok: true, result, state: Empire.view(state) });
  }

  if (request.method === "GET" && url.pathname === "/game/top") {
    const { state } = await Empire.loadState(env.GAME_DB, userId, now);
    return json(request, env, { ok: true, top: await Empire.topPlayers(env.GAME_DB), me: { id: userId, ...(await Empire.placeOf(env.GAME_DB, state.earned)) } });
  }

  return json(request, env, { ok: false, error: "Not found" }, 404);
};

// Паралельний запит того самого гравця змінив стан — пробуємо ще раз на свіжому стані (тіло запиту — з копії).
const handleGame = async (request, env, url) => {
  try { return await gameRoute(request.clone(), env, url); } catch (error) { if (error?.message !== "conflict") throw error; }
  try { return await gameRoute(request, env, url); } catch (error) {
    if (error?.message !== "conflict") throw error;
    return json(request, env, { ok: false, error: "busy" }, 409);
  }
};

export default {
  // Cron Trigger (раз на хвилину): збирач даних сервера NG — ng.js
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(ngTick(env, { callCabinet }).catch((e) => console.error("ng tick", e)));
    ctx.waitUntil(birthdayTick(env, callCabinet).catch((e) => console.error("birthday tick", e)));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return isAllowedOrigin(request, env) ? new Response(null, { status: 204, headers: corsHeaders(request, env) }) : new Response(null, { status: 403 });
    }
    if (!isAllowedOrigin(request, env)) return json(request, env, { ok: false, error: "Forbidden origin" }, 403);

    if (request.method === "GET" && url.pathname === "/auth/login") {
      if (!env.DISCORD_CLIENT_ID || !env.DISCORD_CLIENT_SECRET || !env.OAUTH_STATE_SECRET || !env.OAUTH_REDIRECT_URI) return json(request, env, { ok: false, error: "OAuth is not configured" }, 500);
      const returnUrl = safeReturnUrl(url.searchParams.get("return"), env);
      const nonce = randomToken(16);
      const state = await makeState(env, returnUrl, nonce);
      const authorizeUrl = new URL("https://discord.com/oauth2/authorize");
      authorizeUrl.search = new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        redirect_uri: env.OAUTH_REDIRECT_URI,
        response_type: "code",
        scope: "identify",
        state,
        prompt: "none",
      }).toString();
      return new Response(null, { status: 302, headers: { Location: authorizeUrl.toString(), "Set-Cookie": oauthNonceCookie(nonce, STATE_TTL_SECONDS), "Cache-Control": "no-store" } });
    }

    if (request.method === "GET" && url.pathname === "/auth/callback") {
      const state = await verifyState(env, url.searchParams.get("state"));
      const code = url.searchParams.get("code");
      if (!state || !code) return new Response("Invalid or expired authorization request.", { status: 400 });
      const cookieNonce = readCookie(request, OAUTH_NONCE_COOKIE);
      if (!state.nonce || !cookieNonce || cookieNonce !== state.nonce) {
        // Not the browser that started this login (or the cookie expired): send it back to start again.
        return new Response(null, { status: 302, headers: { Location: state.returnUrl, "Set-Cookie": oauthNonceCookie("", 0), "Cache-Control": "no-store" } });
      }

      const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: env.DISCORD_CLIENT_ID,
          client_secret: env.DISCORD_CLIENT_SECRET,
          grant_type: "authorization_code",
          code,
          redirect_uri: env.OAUTH_REDIRECT_URI,
        }),
      });
      if (!tokenResponse.ok) return new Response("Discord authorization failed.", { status: 502 });
      const token = await tokenResponse.json();
      const userResponse = await fetch("https://discord.com/api/v10/users/@me", { headers: { Authorization: `Bearer ${token.access_token}` } });
      if (!userResponse.ok) return new Response("Discord user lookup failed.", { status: 502 });
      const discordUser = await userResponse.json();
      const sessionId = randomToken(32);
      const user = publicUser(discordUser);
      await env.SESSIONS.put(`session:${sessionId}`, JSON.stringify(user), { expirationTtl: SESSION_TTL_SECONDS });
      const headers = new Headers({ Location: state.returnUrl, "Cache-Control": "no-store" });
      headers.append("Set-Cookie", sessionCookie(env, sessionId, SESSION_TTL_SECONDS));
      headers.append("Set-Cookie", oauthNonceCookie("", 0));
      return new Response(null, { status: 302, headers });
    }

    if (request.method === "GET" && url.pathname === "/auth/app") {
      // The CASTRO CONTROL tablet: an app ticket becomes a normal site session, then on to the page.
      const returnUrl = safeReturnUrl(url.searchParams.get("return"), env);
      const redeemed = await redeemAppTicket(env, url.searchParams.get("ticket"));
      if (!redeemed) {
        // Expired or used: the page as usual, its own «Увійти через Discord» still works.
        return new Response(null, { status: 302, headers: { Location: returnUrl, "Cache-Control": "no-store" } });
      }
      return new Response(null, { status: 302, headers: { Location: returnUrl, "Set-Cookie": sessionCookie(env, redeemed.sessionId, SESSION_TTL_SECONDS), "Cache-Control": "no-store" } });
    }

    if (request.method === "POST" && url.pathname === "/auth/app/session") {
      // CASTRO CONTROL's «Сім'я» page: the same ticket, a session id to send as a Bearer token.
      let body;
      try { body = await request.json(); } catch { body = null; }
      const redeemed = await redeemAppTicket(env, body?.ticket);
      if (!redeemed) return json(request, env, { ok: false, error: "invalid_ticket" }, 401);
      return json(request, env, { ok: true, session: redeemed.sessionId, user: redeemed.user, expires_in: SESSION_TTL_SECONDS });
    }

    if (request.method === "GET" && url.pathname === "/auth/me") {
      const session = await getSession(request, env);
      return session ? json(request, env, { ok: true, user: session.user }) : json(request, env, { ok: false, user: null }, 401);
    }

    if (request.method === "POST" && url.pathname === "/auth/logout") {
      const session = await getSession(request, env);
      if (session) await env.SESSIONS.delete(`session:${session.sessionId}`);
      return json(request, env, { ok: true }, 200, { "Set-Cookie": sessionCookie(env, "deleted", 0) });
    }

    if (url.pathname.startsWith("/game/")) return handleGame(request, env, url);
    if (url.pathname.startsWith("/ng/")) return handleNg(request, env, url, { getSession, callCabinet, json, memberInfo }, ctx);
    if (url.pathname.startsWith("/live/")) return handleLive(request, env, url, { getSession, callCabinet, json });
    if (url.pathname.startsWith("/contracts/")) return handleContracts(request, env, url, { getSession, callCabinet, json });
    if (url.pathname.startsWith("/board/")) return handleBoard(request, env, url, { getSession, callCabinet, json });

    if (request.method === "POST" && url.pathname === "/cash/bot") {
      const body = await signedBotBody(request, env);
      if (!body) return json(request, env, { ok: false, error: "unauthorized" }, 401);
      const { status, data } = await cashBotReview(env, body);
      return json(request, env, data, status);
    }

    if (request.method === "GET" && url.pathname === "/cabinet/state") {
      const session = await getSession(request, env);
      if (!session) return json(request, env, { ok: false, error: "unauthorized" }, 401);
      const { status, data } = await callCabinet(env, "state", { user_id: String(session.user.id) });
      return json(request, env, { ...data, user: session.user }, status);
    }

    if (url.pathname === "/profile") {
      const session = await getSession(request, env);
      if (!session) return json(request, env, { ok: false, error: "Unauthorized" }, 401);
      const current = await profileFor(env, session.user.id);
      if (request.method === "GET") return json(request, env, { ok: true, profile: current });
      if (request.method === "POST") {
        let body;
        try { body = await request.json(); } catch { return json(request, env, { ok: false, error: "Invalid JSON" }, 400); }
        try {
          const profile = cleanProfile(body, current);
          await env.PROFILES.put(`profile:${session.user.id}`, JSON.stringify(profile));
          return json(request, env, { ok: true, profile });
        } catch (error) {
          return json(request, env, { ok: false, error: error.message || "Invalid profile" }, 400);
        }
      }
    }

    return json(request, env, { ok: false, error: "Not found" }, 404);
  },
};
