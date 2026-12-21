// Дошка сімʼї на головній кабінету: оголошення й новини від керівництва + дні народження учасників.
// Той самий код працює у Worker-і (сховище D1, src/board.js) і в демо кабінету на localhost (localStorage).
// user = { id, name, lead } — lead: доступ «Керівництво» (з бота).

class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (s, c) => { throw new ApiError(s, c); };
const line = (v, max) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
// текст оголошення: переноси рядків лишаються, решта керівних символів — ні
const text = (v, max) => String(v ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
const idOk = (v) => typeof v === "string" && /^[a-z0-9_-]{1,40}$/i.test(v);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const BOARD_TAGS = {
  announce: { name: "Оголошення", emoji: "📢" },
  news: { name: "Новина", emoji: "📰" },
  important: { name: "Важливо", emoji: "❗" },
};
// Подарунок на день народження, $ на рахунок. Те саме число — у привітанні бота (bot.py, BIRTHDAY_GIFT).
export const BIRTHDAY_GIFT = 50_000;
export const BOARD_POSTS_LIMIT = 30;
// Точки сімʼї на карті (сторінка «Сімʼя»): ігрові координати X/Y у межах карти /map/.
export const POINTS_LIMIT = 40;
export const POINT_ICONS = ["🏠", "🏢", "📦", "💰", "🔫", "⚔️", "🚩", "🚗", "🚁", "⚓", "🎣", "🌿", "🏥", "🛠️", "⛽", "⭐"];
// Закрита карта сімʼї (кабінет → «Карта»): точки й зони, бачать лише члени сімʼї.
// Додавати й правити можуть керівництво і всі зі званням від minRank (0 — лише керівництво); minRank задає керівництво.
export const MAP_ITEMS_LIMIT = 100;
export const ZONE_POINTS_LIMIT = 120;
export const ZONE_COLORS = ["#e0182d", "#f2b84b", "#3ddc8a", "#6aa5ff", "#b98cff", "#c9ccd4"];
export const canEditMap = (u, minRank) => !!u.lead || (minRank > 0 && Number(u.rank) >= minRank);
const coord = (v, min, max) => { const n = v === "" || v == null ? NaN : Math.round(Number(v)); return n >= min && n <= max ? n : fail(400, "bad_coords"); };

const leap = (y) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const dayNo = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;

/**
 * Найближчі дні народження. members: [{ id, name, avatar, birth_date: "ДД.ММ" }], today: { y, m, d } (Київ).
 * → [{ id, name, avatar, date: "ДД.ММ", inDays }] від найближчого; inDays 0 — сьогодні.
 * 29.02 у невисокосний рік святкуємо 28.02 — так само, як бот.
 */
export function upcomingBirthdays(members, today) {
  const out = [];
  for (const m of members || []) {
    const match = /^(\d{1,2})\.(\d{1,2})$/.exec(String(m?.birth_date || ""));
    if (!match) continue;
    const d = Number(match[1]), mo = Number(match[2]);
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(2000, mo, 0)).getUTCDate()) continue;
    const at = (y) => dayNo(y, mo, mo === 2 && d === 29 && !leap(y) ? 28 : d) - dayNo(today.y, today.m, today.d);
    let inDays = at(today.y);
    if (inDays < 0) inDays = at(today.y + 1);
    out.push({ id: String(m.id), name: String(m.name || m.id), avatar: m.avatar || null, date: `${String(d).padStart(2, "0")}.${String(mo).padStart(2, "0")}`, inDays });
  }
  return out.sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
}

/**
 * store (async): listPosts(limit) → [post] (закріплені першими, далі новіші); getPost(id); putPost(post); delPost(id)
 * getPoints() → [point]; setPoints([point]) — точки карти одним списком
 * getMap() → { minRank, items }; setMap(m) — закрита карта сімʼї одним записом
 * opts.listMembers() → [{ id, name, avatar, birth_date }]; opts.today() → { y, m, d } за Києвом
 */
export function createBoardApi(store, opts = {}) {
  const now = () => (opts.now ? opts.now() : Date.now());
  const needLead = (u) => { if (!u.lead) fail(403, "forbidden"); };

  const routes = {
    "GET /board/state": async (u) => {
      let members = [];
      try { members = (await opts.listMembers?.()) || []; } catch {}
      const all = upcomingBirthdays(members, opts.today());
      return {
        me: { id: u.id, name: u.name, lead: !!u.lead }, tags: BOARD_TAGS, gift: BIRTHDAY_GIFT,
        posts: await store.listPosts(BOARD_POSTS_LIMIT),
        // усі сьогоднішні + найближчі (разом до 8)
        birthdays: all.filter((b, i) => b.inDays === 0 || i < 8),
      };
    },

    "POST /board/post": async (u, b) => {
      needLead(u);
      const x = b?.post || {};
      const prev = idOk(x.id) ? await store.getPost(x.id) : null;
      const post = {
        id: prev?.id || newId(),
        title: line(x.title, 80) || fail(400, "title_required"),
        text: text(x.text, 1500),
        tag: BOARD_TAGS[x.tag] ? x.tag : "announce",
        pinned: !!x.pinned,
        byId: prev?.byId || u.id, byName: prev?.byName || line(u.name, 60),
        ts: prev?.ts || now(), ...(prev ? { editedAt: now() } : {}),
      };
      await store.putPost(post);
      return { post };
    },

    "GET /board/points": async () => ({ points: await store.getPoints() }),

    "POST /board/point": async (u, b) => {
      needLead(u);
      const x = b?.point || {};
      const list = await store.getPoints();
      const i = idOk(x.id) ? list.findIndex((p) => p.id === x.id) : -1;
      if (i < 0 && list.length >= POINTS_LIMIT) fail(400, "points_limit");
      const point = { id: i < 0 ? newId() : list[i].id, name: line(x.name, 40) || fail(400, "name_required"), note: line(x.note, 40), icon: POINT_ICONS.includes(x.icon) ? x.icon : "", X: coord(x.X, -4000, 4000), Y: coord(x.Y, -4000, 8000) };
      if (i < 0) list.push(point); else list[i] = point;
      await store.setPoints(list);
      return { point, points: list };
    },

    "POST /board/point/delete": async (u, b) => {
      needLead(u);
      if (!idOk(b?.id)) fail(400, "bad_request");
      const points = (await store.getPoints()).filter((p) => p.id !== b.id);
      await store.setPoints(points);
      return { points };
    },

    "GET /board/map": async (u) => {
      const m = await store.getMap();
      return { items: m.items, minRank: m.minRank, canEdit: canEditMap(u, m.minRank), me: { id: u.id, lead: !!u.lead }, icons: POINT_ICONS, colors: ZONE_COLORS };
    },

    "POST /board/map/item": async (u, b) => {
      const m = await store.getMap();
      if (!canEditMap(u, m.minRank)) fail(403, "forbidden");
      const x = b?.item || {};
      const i = idOk(x.id) ? m.items.findIndex((p) => p.id === x.id) : -1;
      if (i < 0 && m.items.length >= MAP_ITEMS_LIMIT) fail(400, "points_limit");
      const prev = m.items[i];
      const base = { id: prev?.id || newId(), name: line(x.name, 40) || fail(400, "name_required"), note: line(x.note, 120), byId: prev?.byId || u.id, byName: prev?.byName || line(u.name, 60) };
      let item;
      if ((prev?.kind || x.kind) === "zone") {
        const shape = Array.isArray(x.shape) ? x.shape : [];
        if (shape.length < 3 || shape.length > ZONE_POINTS_LIMIT) fail(400, "bad_shape");
        item = { ...base, kind: "zone", color: ZONE_COLORS.includes(x.color) ? x.color : ZONE_COLORS[0], shape: shape.map((p) => [coord(p?.[0], -4000, 4000), coord(p?.[1], -4000, 8000)]) };
      } else {
        item = { ...base, kind: "point", icon: POINT_ICONS.includes(x.icon) ? x.icon : "", X: coord(x.X, -4000, 4000), Y: coord(x.Y, -4000, 8000) };
      }
      if (i < 0) m.items.push(item); else m.items[i] = item;
      await store.setMap(m);
      return { item, items: m.items };
    },

    "POST /board/map/delete": async (u, b) => {
      const m = await store.getMap();
      if (!canEditMap(u, m.minRank)) fail(403, "forbidden");
      if (!idOk(b?.id)) fail(400, "bad_request");
      m.items = m.items.filter((p) => p.id !== b.id);
      await store.setMap(m);
      return { items: m.items };
    },

    "POST /board/map/access": async (u, b) => {
      needLead(u);
      const m = await store.getMap();
      m.minRank = coord(b?.minRank, 0, 50);
      await store.setMap(m);
      return { minRank: m.minRank };
    },

    "POST /board/delete": async (u, b) => {
      needLead(u);
      if (!idOk(b?.id)) fail(400, "bad_request");
      await store.delPost(b.id);
      return {};
    },
  };

  return async function handle(method, path, body, user) {
    const fn = routes[`${method} ${path}`];
    if (!fn) return { status: 404, data: { ok: false, error: "not_found" } };
    if (!user?.id) return { status: 401, data: { ok: false, error: "unauthorized" } };
    try { return { status: 200, data: { ok: true, ...(await fn(user, body)) } }; }
    catch (e) {
      if (e instanceof ApiError) return { status: e.status, data: { ok: false, error: e.message } };
      console.error("board api", e);
      return { status: 500, data: { ok: false, error: "server_error" } };
    }
  };
}
