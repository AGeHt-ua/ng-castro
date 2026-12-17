// Перевірка збирача NG (workers/auth/src/ng.js) без wrangler: у браузері (localhost, сервер сайту), D1 — sql.js.
// Запуск: відкрити http://localhost:5511/cabinet/ і в консолі: await (await import("/tools/ng-worker-test.js")).run()
export async function run() {
  const log = [];
  const ok = (cond, msg) => { log.push((cond ? "✅ " : "❌ ") + msg); if (!cond) console.error(msg); };
  if (!window.initSqlJs) {
    await new Promise((res, rej) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/sql-wasm.js"; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  }
  const SQL = await window.initSqlJs({ locateFile: (f) => `https://cdn.jsdelivr.net/npm/sql.js@1.10.3/dist/${f}` });
  const sdb = new SQL.Database();
  // мінімальний D1 поверх sql.js
  const stmt = (sql) => {
    let args = [];
    const s = {
      bind(...a) { args = a; return s; },
      async first() { const r = await s.all(); return r.results[0] || null; },
      async all() {
        const st = sdb.prepare(sql); st.bind(args.map((v) => (v === undefined ? null : v)));
        const results = []; while (st.step()) results.push(st.getAsObject()); st.free();
        return { results };
      },
      async run() { sdb.run(sql, args.map((v) => (v === undefined ? null : v))); return { meta: { changes: sdb.getRowsModified() } }; },
    };
    return s;
  };
  const DB = { prepare: stmt, async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; } };

  // фейкове API NG
  const H = 3600_000, now = Date.now(), iso = (ms) => new Date(ms).toISOString();
  const US = { id: 777, name: "Family Castro", tag: "CASTRO" }, KZK = { id: 101, name: "Kozaky", tag: "KZK" };
  const P = (side, n, base) => Array.from({ length: n }, (_, i) => ({ characterId: base + i, name: (side === "us" ? "Castro " : "Enemy ") + i, side: "x", kills: i + 1, deaths: 1, damage: 100 * i, hits: 10, headshots: 1 }));
  const st = {
    squares: [
      { zoneId: 1, type: "business", bounds: { minX: 0, maxX: 600, minY: 0, maxY: 600 }, center: { x: 300, y: 300 }, incomePerHour: 300, influencePerDay: 3, owner: { ...US, color: "#e0182d" }, war: null },
      { zoneId: 2, type: "normal", bounds: { minX: 600, maxX: 1200, minY: 0, maxY: 600 }, center: { x: 900, y: 300 }, incomePerHour: 0, influencePerDay: 1, owner: { ...KZK, color: "#46ede2" }, war: null },
    ],
    wars: [{ id: 1, zoneId: 2, status: "completed", attacker: US, defender: KZK, winnerFamilyId: 777, attackerKills: 9, defenderKills: 4, startedAt: iso(now - 30 * H), endedAt: iso(now - 29 * H),
      players: [...P("us", 3, 500).map((p) => ({ ...p, side: "attacker" })), ...P("en", 3, 900).map((p) => ({ ...p, side: "defender" }))] }],
  };
  const calls = [];
  const realFetch = window.fetch;
  window.fetch = async (url, init) => {
    if (!String(url).startsWith("https://api.ng-gta5.com/")) return realFetch(url, init);
    calls.push(String(url));
    const u = new URL(url);
    const body = u.pathname.includes("/family-map/") ? { grid: {}, squares: st.squares }
      : u.pathname.includes("/family-wars/") ? { wars: st.wars }
      : u.pathname.includes("/family-rating/") ? { season: "2026-12", currentSeason: true, families: [{ rank: 3, familyId: 777, name: US.name, tag: US.tag, rating: 9000, prevRank: 5 }] }
      : u.pathname.includes("/arena/") ? { players: 10, topByWins: [], topByKills: [] }
      : u.pathname.includes("/family/") ? { family: { ...US, members: 30 }, rating: [{ season: "2026-12", currentSeason: true, rank: 3, rating: 9000, prevRank: 5 }], territories: [], warSummary: { days: 14, played: 1, won: 1, lost: 0, kills: 9, deaths: 4 }, wars: st.wars }
      : {};
    if (init?.headers?.["X-API-KEY"] !== "test-key") return new Response(JSON.stringify({ error: "UNAUTHORIZED" }), { status: 401 });
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const sent = [];
  const callCabinet = async (_env, action, payload) => {
    if (action === "members") return { status: 200, data: { ok: true, members: [{ id: "111111", name: "Dom", game_name: "Castro 0", static_id: "" }, { id: "222222", name: "Kev", game_name: "", static_id: "501" }] } };
    sent.push({ action, ...payload });
    return { status: 200, data: { ok: true } };
  };
  const env = { GAME_DB: DB, NG_API_KEY: "test-key", NG_SERVER: "ua01", NG_FAMILY_TAG: "CASTRO" };
  const ng = await import("/workers/auth/src/ng.js?t=" + Date.now());
  const tick = () => ng.ngTick(env, { callCabinet }, { force: true });
  const clearBudget = () => sdb.run("DELETE FROM ng_calls");

  try {
    // 1) перший запуск: дані в кеші, старі війни не оголошуються
    const r1 = await tick();
    ok(r1.ok && r1.jobs.family === 200 && r1.jobs.map === 200, "перший тик: family і map завантажено " + JSON.stringify(r1.jobs));
    ok(calls.every((c) => c.includes("/ua01")), "запити йдуть на сервер ua01");
    ok(calls.some((c) => c.includes("tag=CASTRO")), "сімʼя шукається за тегом");
    ok(sent.filter((x) => x.kind?.startsWith("war")).length === 0, "старі війни не оголошено при першому запуску");
    const fid = sdb.exec("SELECT value FROM ng_meta WHERE key='family_id'")[0]?.values[0][0];
    ok(fid === "777", "id сімʼї запамʼятовано: " + fid);
    ok(calls.length <= 3, "не більше 3 запитів за тик: " + calls.length);

    // 2) нова запланована війна на карті (KZK атакує наш квадрат 1)
    clearBudget();
    st.squares[0].war = { id: 2, status: "scheduled", attacker: KZK, scheduledAt: iso(now + 2 * H), startedAt: null };
    await tick();
    const s1 = sent.find((x) => x.kind === "war_scheduled");
    ok(!!s1 && s1.war.side === "defender" && s1.war.enemy?.tag === "KZK", "оголошено нову війну (захист проти KZK)");

    // 3) повторний тик — без дубля
    clearBudget();
    await tick();
    ok(sent.filter((x) => x.kind === "war_scheduled").length === 1, "війну не оголошено вдруге");

    // 4) війна почалась
    clearBudget();
    st.squares[0].war = { ...st.squares[0].war, status: "active", startedAt: iso(now) };
    await tick();
    ok(sent.some((x) => x.kind === "war_started" && x.war.id === 2), "оголошено початок війни");

    // 5) війну завершено: прийшла з family.wars із бійцями; квадрат 1 втрачено
    clearBudget();
    st.squares[0].war = null; st.squares[0].owner = { ...KZK, color: "#46ede2" };
    st.wars.unshift({ id: 2, zoneId: 1, status: "completed", attacker: KZK, defender: US, winnerFamilyId: 101, attackerKills: 12, defenderKills: 7, startedAt: iso(now), endedAt: iso(now + 1000),
      players: [...P("us", 4, 500).map((p) => ({ ...p, side: "defender" })), ...P("en", 4, 900).map((p) => ({ ...p, side: "attacker" }))] });
    await tick();
    const res = sent.find((x) => x.kind === "war_result");
    ok(!!res && res.war.result === "loss" && res.war.ourKills === 7 && res.war.ours.length === 4, "результат: поразка 7:12, 4 наших бійці");
    ok(sent.some((x) => x.kind === "zone_lost" && x.square.zoneId === 1), "втрату квадрата #1 оголошено");

    // 6) збій бота — подія повторюється на наступному тику
    clearBudget();
    st.squares[1].war = { id: 3, status: "scheduled", attacker: US, scheduledAt: iso(now + 5 * H), startedAt: null };
    let fail = true;
    const flaky = async (e, a, p) => (fail && a === "ng_event" ? { status: 503, data: { ok: false } } : callCabinet(e, a, p));
    await ng.ngTick(env, { callCabinet: flaky }, { force: true });
    ok(!sent.some((x) => x.war?.id === 3), "бот недоступний — подію не позначено");
    fail = false; clearBudget();
    await ng.ngTick(env, { callCabinet: flaky }, { force: true });
    ok(sent.some((x) => x.kind === "war_scheduled" && x.war.id === 3 && x.war.side === "attacker"), "після відновлення бота подію надіслано");

    // 7) ліміт: 4 запити за хвилину
    clearBudget();
    for (let i = 0; i < 4; i++) sdb.run("INSERT INTO ng_calls (ts) VALUES (?)", [Date.now()]);
    const before = calls.length;
    const r7 = await tick();
    ok(calls.length === before && r7.jobs.family === 429, "ліміт вичерпано — до API не звертаємось");

    // 8) замок: звичайний тик не частіше ніж раз на 55 с
    clearBudget();
    const r8a = await ng.ngTick(env, { callCabinet });
    const r8 = await ng.ngTick(env, { callCabinet });
    ok(!r8a.skipped && r8.skipped === true, "другий тик одразу після першого — пропущено замком");

    // 9) маршрути
    const json = (_req, _env, data, status = 200) => new Response(JSON.stringify(data), { status });
    const h = { getSession: async () => ({ user: { id: "111111", name: "Dom" } }), callCabinet, json, memberInfo: async () => ({ ok: true, lead: false }) };
    const get = async (path, body) => {
      const req = new Request("https://auth.family-castro.com" + path, body ? { method: "POST", body: JSON.stringify(body) } : {});
      const res = await ng.handleNg(req, env, new URL(req.url), h, { waitUntil() {} });
      return { status: res.status, data: await res.json() };
    };
    const s = await get("/ng/state");
    ok(s.status === 200 && s.data.family?.tag === "CASTRO" && s.data.family.rank === 3, "/ng/state: сімʼя і місце");
    ok(s.data.upcoming.some((w) => w.id === 3), "/ng/state: найближча війна #3");
    ok(s.data.last?.id === 2 && s.data.last.result === "loss", "/ng/state: остання війна — поразка");
    const m = await get("/ng/map");
    ok(m.data.map?.squares.length === 2 && m.data.familyId === 777, "/ng/map: 2 квадрати");
    const f = await get("/ng/fighters?days=0");
    const c0 = f.data.fighters.find((x) => x.characterId === 500), c1 = f.data.fighters.find((x) => x.characterId === 501);
    ok(c0?.member?.id === "111111", "бійця звʼязано за іменем персонажа");
    ok(c1?.member?.id === "222222", "бійця звʼязано за статичним ID");
    ok(c0.wars === 2 && c0.wins === 1, "статистика бійця: 2 війни, 1 перемога");
    const l1 = await get("/ng/link", { character_id: 502 });
    ok(l1.status === 200, "учасник привʼязав свого персонажа");
    const l2 = await get("/ng/link", { character_id: 503, user_id: "222222" });
    ok(l2.status === 403, "не-керівник не може привʼязати іншого");
    const l3 = await get("/ng/link", { character_id: 99999 });
    ok(l3.status === 404, "чужого персонажа привʼязати не можна");
    const f2 = await get("/ng/fighters?days=0");
    ok(f2.data.fighters.find((x) => x.characterId === 502)?.member?.id === "111111", "ручна привʼязка враховується");
    const rv = await get("/ng/family?tag=" + encodeURIComponent("<x>"));
    ok(rv.status === 400, "розвідка: поганий тег відхилено");
    const nf = await get("/ng/nope");
    ok(nf.status === 404, "невідомий маршрут — 404");
    const noKey = await ng.ngTick({ ...env, NG_API_KEY: "" }, { callCabinet }, { force: true });
    ok(noKey.error === "not_configured", "без ключа збирач не працює");
  } finally {
    window.fetch = realFetch;
  }
  return log.join("\n");
}
