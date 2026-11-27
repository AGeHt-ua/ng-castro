// Ядро API контрактів сімʼї. Той самий код працює у Worker-і ng-castro-auth (сховище D1,
// workers/auth/src/contracts.js) і в демо-режимі кабінету на localhost (сховище localStorage).
// user = { id, name, lead } — lead: чи має людина доступ «Керівництво» (з бота).
import { CONTRACTS_SEED } from "./contracts-seed.js";

const MAX_CONTRIB = 100000;
const SHOT_ID = /^[A-Za-z0-9_-]{16,40}$/;          // id скріншота у сховищі Worker-а
class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (s, c) => { throw new ApiError(s, c); };
const str = (v, max = 120) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const num = (v, lo, hi, def = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const idOk = (v) => typeof v === "string" && /^[a-z0-9_-]{1,40}$/i.test(v);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function cleanContract(x) {
  const goals = (Array.isArray(x.goals) ? x.goals : []).slice(0, 6).map((g) => ({
    name: str(g?.name, 60) || fail(400, "goal_name_required"), target: num(g?.target, 1, 1e7, 1),
    ...(g?.unitPrice ? { unitPrice: num(g.unitPrice, 0, 1e7) } : {}),
  }));
  if (!goals.length) fail(400, "goals_required");
  const r = x.reward || {};
  return {
    title: str(x.title, 60) || fail(400, "title_required"), issuer: str(x.issuer, 40), dialog: str(x.dialog, 600),
    sort: num(x.sort, 0, 9999, 100), job: ["fish"].includes(x.job) ? x.job : "",
    goals,
    reward: { money: num(r.money, 0, 1e9), rep: num(r.rep, 0, 1e5), minMembers: num(r.minMembers, 0, 100), fee: num(r.fee, 0, 1e9), xp: num(r.xp, 0, 1e6), materials: str(r.materials, 120) },
  };
}

/**
 * store (async):
 *   listContracts() → [c]; putContract(c); delContract(id); seeded() → bool; markSeeded()
 *   getStates() → {contractId: {availableAt, runId}}; putState(contractId, state)
 *   getRun(id); putRun(run); listRuns(status, limit) → [run]
 *   listContribs(runIds[]) → [report]; getContrib(id); putContrib(r) (insert або оновлення); delContrib(id)
 *   listContribsByStatus(status, limit) → [report]; listContribsByUser(userId, limit) → [report]
 *   getMeta() → {}; putMeta(meta)
 */
/**
 * opts.onReport(report, contract)  — новий звіт (сповіщення в Discord; помилка не зупиняє звіт)
 * opts.onReview({ report, contract, status, points, reason, reviewer }) — перевірка звіту.
 *   Для прийнятого звіту з Е-балами помилка = звіт лишається «на перевірці» (бали мають дійти).
 */
export function createContractsApi(store, opts = {}) {
  const now = () => (opts.now ? opts.now() : Date.now());
  const needLead = (u) => { if (!u.lead) fail(403, "forbidden"); };

  async function ensureSeed() {
    if (await store.seeded()) return;
    for (const c of CONTRACTS_SEED.contracts) await store.putContract({ ...c });
    for (const [id, st] of Object.entries(CONTRACTS_SEED.state)) await store.putState(id, { availableAt: st.availableAt, runId: null });
    for (const r of CONTRACTS_SEED.activeRuns) {
      const run = { id: newId(), contractId: r.contractId, status: "active", startedAt: r.startedAt, deadline: r.deadline, progress: r.progress, startedBy: "гра" };
      await store.putRun(run);
      await store.putState(r.contractId, { availableAt: null, runId: run.id });
    }
    await store.putMeta({ ...CONTRACTS_SEED.meta });
    await store.markSeeded();
  }

  async function activeRunOf(contractId) {
    const st = (await store.getStates())[contractId];
    if (!st?.runId) return null;
    const run = await store.getRun(st.runId);
    return run && run.status === "active" ? run : null;
  }

  async function state(user) {
    await ensureSeed();
    const [contracts, states, meta, active, history] = await Promise.all([
      store.listContracts(), store.getStates(), store.getMeta(), store.listRuns("active", 50), store.listRuns("finished", 30),
    ]);
    const contribs = active.length ? await store.listContribs(active.map((r) => r.id)) : [];
    const runById = Object.fromEntries(active.map((r) => [r.id, { ...r, contribs: contribs.filter((c) => c.runId === r.id) }]));
    const list = contracts.sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title)).map((c) => {
      const st = states[c.id] || {};
      const run = st.runId ? runById[st.runId] || null : null;
      return { ...c, availableAt: st.availableAt || null, run };
    });
    const queue = user.lead ? await store.listContribsByStatus("pending", 100) : [];
    const mine = await store.listContribsByUser(user.id, 30);
    return { me: user, meta, contracts: list, history, queue, mine, serverTime: now() };
  }

  async function addProgress(run, goal, delta) {
    const p = run.progress.slice();
    p[goal] = Math.max(0, (Number(p[goal]) || 0) + delta);
    run.progress = p;
    await store.putRun(run);
  }

  const routes = {
    "GET /contracts/state": (u) => state(u),

    // Будь-хто з сімʼї: звіт «що здав у грі» зі скріншотами → «на перевірці»
    "POST /contracts/report": async (u, b) => {
      if (!idOk(b?.contractId)) fail(400, "bad_request");
      const c = (await store.listContracts()).find((x) => x.id === b.contractId) || fail(404, "not_found");
      const items = (Array.isArray(b.items) ? b.items : []).map((it) => ({ goal: Math.trunc(num(it?.goal, 0, 10, -1)), amount: num(it?.amount, 0, MAX_CONTRIB, 0) }))
        .filter((it) => it.goal >= 0 && it.goal < c.goals.length && it.amount > 0);
      if (!items.length) fail(400, "bad_amount");
      const forName = u.lead ? str(b.forName, 60) : "";
      const shots = (Array.isArray(b.shots) ? b.shots : []).filter((x) => typeof x === "string" && SHOT_ID.test(x)).slice(0, 3);
      if (!shots.length && !forName) fail(400, "shot_required");
      // контракт запускають у грі: перший звіт сам відкриває раунд на сайті
      let run = await activeRunOf(c.id);
      if (!run) {
        run = { id: newId(), contractId: c.id, status: "active", startedAt: now(), deadline: null, progress: c.goals.map(() => 0), startedBy: "звіт" };
        await store.putRun(run);
        const st = (await store.getStates())[c.id] || {};
        await store.putState(c.id, { availableAt: st.availableAt && st.availableAt > now() ? st.availableAt : null, runId: run.id });
      }
      const report = {
        id: newId(), runId: run.id, contractId: c.id, goal: items.length === 1 ? items[0].goal : -1,
        amount: items.reduce((s2, it) => s2 + it.amount, 0), items, shots, comment: str(b.comment, 300),
        userId: forName ? "name:" + forName.toLowerCase() : u.id, userName: forName || str(u.name, 60),
        by: forName ? str(u.name, 60) : "", ts: now(),
        // запис керівництва «за когось» (з гри) — одразу прийнятий, без Е-балів
        status: forName ? "accepted" : "pending", points: 0,
        ...(forName ? { reviewedBy: str(u.name, 60), reviewedAt: now() } : {}),
      };
      await store.putContrib(report);
      if (report.status === "accepted") for (const it of items) await addProgress(run, it.goal, it.amount);
      else if (opts.onReport) { try { await opts.onReport(report, c); } catch (e) { console.warn("onReport", e); } }
      return { report };
    },
    "POST /contracts/report/delete": async (u, b) => {
      if (!idOk(b?.id)) fail(400, "bad_request");
      const r = await store.getContrib(b.id);
      if (!r) return {};
      if (!(r.userId === u.id && r.status === "pending")) needLead(u);
      await store.delContrib(r.id);
      if (r.status === "accepted") {
        const run = await store.getRun(r.runId);
        if (run) for (const it of reportItems(r)) await addProgress(run, it.goal, -it.amount);
      }
      return {};
    },
    "POST /contracts/review": async (u, b) => {
      needLead(u);
      if (!idOk(b?.id)) fail(400, "bad_request");
      const r = await store.getContrib(b.id);
      if (!r) fail(404, "not_found");
      if (r.status !== "pending") fail(409, "already_reviewed");
      const c = (await store.listContracts()).find((x) => x.id === r.contractId);
      const accept = !!b.accept;
      const points = accept ? Math.trunc(num(b.points, 0, 10000, 0)) : 0;
      const reason = str(b.reason, 200);
      const payload = { report: r, contract: c, status: accept ? "accepted" : "rejected", points, reason, reviewer: { id: u.id, name: str(u.name, 60) } };
      if (opts.onReview) {
        try { await opts.onReview(payload); }
        catch (e) { if (accept && points > 0) fail(503, "bot_unreachable"); console.warn("onReview", e); }
      }
      Object.assign(r, { status: payload.status, points, reason, reviewedBy: str(u.name, 60), reviewedAt: now() });
      await store.putContrib(r);
      if (accept) {
        const run = await store.getRun(r.runId);
        if (run) for (const it of reportItems(r)) await addProgress(run, it.goal, it.amount);
      }
      return { report: r };
    },

    // ---- Керівництво ----
    "POST /contracts/start": async (u, b) => {
      needLead(u);
      if (!idOk(b?.contractId)) fail(400, "bad_request");
      const c = (await store.listContracts()).find((x) => x.id === b.contractId) || fail(404, "not_found");
      if (await activeRunOf(c.id)) fail(409, "already_active");
      const st = (await store.getStates())[c.id] || {};
      if (st.availableAt && st.availableAt > now() && !b.force) fail(409, "on_cooldown");
      const startedAt = now();
      const deadline = b.deadline ? num(b.deadline, startedAt + 6e4, startedAt + 30 * 864e5, startedAt + 3 * 864e5) : startedAt + 3 * 864e5;
      const run = { id: newId(), contractId: c.id, status: "active", startedAt, deadline, progress: c.goals.map(() => 0), startedBy: str(u.name, 60) };
      await store.putRun(run);
      await store.putState(c.id, { availableAt: null, runId: run.id });
      return { run };
    },
    "POST /contracts/progress": async (u, b) => {
      needLead(u);
      const run = idOk(b?.runId) && (await store.getRun(b.runId));
      if (!run || run.status !== "active") fail(409, "run_not_active");
      const goal = Math.trunc(num(b.goal, 0, 10, -1));
      if (goal < 0 || goal >= run.progress.length) fail(400, "bad_goal");
      const p = run.progress.slice(); p[goal] = num(b.value, 0, 1e7, 0); run.progress = p;
      if (b.deadline) run.deadline = num(b.deadline, 0, 9e15, run.deadline);
      await store.putRun(run);
      return { run };
    },
    "POST /contracts/finish": async (u, b) => {
      needLead(u);
      const run = idOk(b?.runId) && (await store.getRun(b.runId));
      if (!run || run.status !== "active") fail(409, "run_not_active");
      run.status = "finished"; run.result = b.result === "failed" ? "failed" : "done";
      run.finishedAt = now(); run.finishedBy = str(u.name, 60);
      await store.putRun(run);
      const availableAt = b.availableAt ? num(b.availableAt, 0, 9e15, null) : now() + 24 * 36e5;
      await store.putState(run.contractId, { availableAt, runId: null });
      if (run.result === "done" && b.addReward) {
        const c = (await store.listContracts()).find((x) => x.id === run.contractId);
        const m = await store.getMeta();
        await store.putMeta({ ...m, money: (m.money || 0) + (c?.reward.money || 0), rep: (m.rep || 0) + (c?.reward.rep || 0) });
      }
      return { run };
    },
    "POST /contracts/cooldown": async (u, b) => {
      needLead(u);
      if (!idOk(b?.contractId)) fail(400, "bad_request");
      if (await activeRunOf(b.contractId)) fail(409, "already_active");
      await store.putState(b.contractId, { availableAt: b.availableAt ? num(b.availableAt, 0, 9e15, null) : null, runId: null });
      return {};
    },
    "POST /contracts/meta": async (u, b) => {
      needLead(u);
      const m = await store.getMeta();
      const next = { ...m };
      if ("money" in (b || {})) next.money = num(b.money, -1e10, 1e10, m.money || 0);
      if ("rep" in (b || {})) next.rep = num(b.rep, -1e6, 1e6, m.rep || 0);
      if ("repLabel" in (b || {})) next.repLabel = str(b.repLabel, 30);
      await store.putMeta(next);
      return { meta: next };
    },
    "POST /contracts/upsert": async (u, b) => {
      needLead(u);
      const id = idOk(b?.contract?.id) ? b.contract.id : newId();
      const c = { id, ...cleanContract(b?.contract || {}) };
      await store.putContract(c);
      return { contract: c };
    },
    "POST /contracts/delete": async (u, b) => {
      needLead(u);
      if (!idOk(b?.id)) fail(400, "bad_request");
      if (await activeRunOf(b.id)) fail(409, "already_active");
      await store.delContract(b.id);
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
      console.error("contracts api", e);
      return { status: 500, data: { ok: false, error: "server_error" } };
    }
  };
}

export function reportItems(r) {
  return Array.isArray(r?.items) && r.items.length ? r.items : (r && r.goal >= 0 ? [{ goal: r.goal, amount: r.amount }] : []);
}

// Частка кожного учасника: сума (внесок / ціль) по цілях, нормована на весь внесок сімʼї.
export function shares(contract, run) {
  const by = new Map();
  for (const c of run?.contribs || []) {
    if (c.status && c.status !== "accepted") continue;   // рахуються лише прийняті звіти
    for (const it of reportItems(c)) {
      const g = contract.goals[it.goal]; if (!g) continue;
      const r = by.get(c.userId) || { name: c.userName, pts: 0, units: {} };
      r.pts += it.amount / g.target; r.name = c.userName; r.units[it.goal] = (r.units[it.goal] || 0) + it.amount;
      by.set(c.userId, r);
    }
  }
  const total = [...by.values()].reduce((s, r) => s + Math.max(0, r.pts), 0) || 1;
  return [...by.entries()].map(([id, r]) => ({ id, ...r, pct: Math.max(0, r.pts) / total * 100 })).filter((r) => r.pts > 0).sort((a, b) => b.pct - a.pct);
}
