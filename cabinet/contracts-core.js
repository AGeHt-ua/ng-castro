// Звітність по контрактах сімʼї. Сайт НЕ синхронізований з грою: контракти виконують у грі,
// а тут подають звіт — який контракт, хто працював і на скільки відсотків, скріншоти. Керівництво перевіряє:
// прийнято → частина прибутку контракту (відсоток відділу, напр. 75 %) ділиться між учасниками за їхніми
// відсотками й зараховується на рахунок кожного в доларах; бот пише в Discord.
// Той самий код працює у Worker-і (сховище D1) і в демо кабінету на localhost (localStorage).
// user = { id, name, lead, owner } — lead: доступ «Керівництво» (з бота); owner: голова сімʼї, може приймати й звіти зі своєю участю.
import { CONTRACTS_SEED } from "./contracts-seed.js";

const SHOT_ID = /^[A-Za-z0-9_-]{16,40}$/;          // id скріншота у сховищі Worker-а
const MAX_PARTICIPANTS = 30;
class ApiError extends Error { constructor(status, code) { super(code); this.status = status; } }
const fail = (s, c) => { throw new ApiError(s, c); };
const str = (v, max = 120) => String(v ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const num = (v, lo, hi, def = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const idOk = (v) => typeof v === "string" && /^[a-z0-9_-]{1,40}$/i.test(v);
const userIdOk = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{3,25}$/.test(v);
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function cleanContract(x) {
  const goals = (Array.isArray(x.goals) ? x.goals : []).slice(0, 6).map((g) => ({
    name: str(g?.name, 60) || fail(400, "goal_name_required"), target: num(g?.target, 1, 1e7, 1),
    ...(g?.unitPrice ? { unitPrice: num(g.unitPrice, 0, 1e7) } : {}),
  }));
  const r = x.reward || {};
  return {
    title: str(x.title, 60) || fail(400, "title_required"), issuer: str(x.issuer, 40), dialog: str(x.dialog, 600),
    sort: num(x.sort, 0, 9999, 100), job: ["fish"].includes(x.job) ? x.job : "", goals,
    dept: str(x.dept, 30), payoutPct: Math.round(num(x.payoutPct, 0, 100, DEFAULT_PAYOUT_PCT)),
    reward: { money: num(r.money, 0, 1e9), rep: num(r.rep, 0, 1e5), minMembers: num(r.minMembers, 0, 100), fee: num(r.fee, 0, 1e9), xp: num(r.xp, 0, 1e6), materials: str(r.materials, 120) },
  };
}

// Яка частка прибутку контракту йде учасникам (відділу), якщо в контракті не вказано інше.
export const DEFAULT_PAYOUT_PCT = 75;
export const payoutPctOf = (c) => (Number.isFinite(Number(c?.payoutPct)) && c?.payoutPct !== "" ? Math.min(100, Math.max(0, Number(c.payoutPct))) : DEFAULT_PAYOUT_PCT);

// Відсотки учасників: цілі або з одним знаком після коми, разом рівно 100.
const pctOk = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
const roundPct = (v) => Math.round(Number(v) * 10) / 10;
export function sharesValid(list) {
  if (!list.length || !list.every((x) => pctOk(x.pct))) return false;
  return Math.abs(list.reduce((a, x) => a + x.pct, 0) - 100) < 0.05;
}

// Ділимо суму виплати за відсотками в цілих доларах; залишок від округлення — тому, в кого найбільша частка.
export function splitPayout(pool, people) {
  const out = people.map((x) => ({ ...x, amount: Math.floor((pool * x.pct) / 100) }));
  // залишок від округлення (кілька доларів) — лише коли відсотки разом рівно 100
  const rest = pool - out.reduce((a, x) => a + x.amount, 0);
  if (out.length && rest > 0 && sharesValid(people)) out.reduce((m, x) => (x.pct > m.pct ? x : m), out[0]).amount += rest;
  return out;
}

/**
 * store (async):
 *   listContracts() → [c]; putContract(c); delContract(id); seeded() → bool; markSeeded()
 *   getReport(id); putReport(r) (insert/оновлення); delReport(id) → false, якщо звіт уже перевірили
 *   review(r, credits) → bool — записати перевірений звіт і зарахувати гроші, лише якщо звіт ще «pending» (одним кроком)
 *   listReports({ status?, userId?, limit }) → [r]
 *     status "reviewed" = прийняті й відхилені; userId — звіти, де людина автор або учасник
 * opts.listMembers() → [{ id, name }]   — члени сімʼї (з бота) для вибору учасників
 * opts.onReport(report, contract)       — новий звіт → Discord (помилка не зупиняє звіт)
 * opts.onReview({ report, contract, status, reason, reviewer }) — бот пише в Discord (помилка не зупиняє перевірку)
 *
 * Рахунок учасника (долари):
 *   store.credit(rows) — rows [{ userId, userName, amount, kind, ref, note }]; той самий (ref, userId) двічі не зараховується
 *   store.wallet(userId) → { balance, earned, history: [{ amount, kind, note, ts }] }
 *   store.top(limit) → [{ id, name, earned }] — за заробленим за весь час
 */
export function createContractsApi(store, opts = {}) {
  const now = () => (opts.now ? opts.now() : Date.now());
  const needLead = (u) => { if (!u.lead) fail(403, "forbidden"); };
  const members = async () => { try { return (await opts.listMembers?.()) || []; } catch { return []; } };

  async function ensureSeed() {
    if (await store.seeded()) return;
    for (const c of CONTRACTS_SEED.contracts) await store.putContract({ ...c });
    await store.markSeeded();
  }
  const contractOf = async (id) => (await store.listContracts()).find((x) => x.id === id) || null;

  async function state(user) {
    await ensureSeed();
    const [contracts, mine, queue, recent, people] = await Promise.all([
      store.listContracts(),
      store.listReports({ userId: user.id, limit: 40 }),
      user.lead ? store.listReports({ status: "pending", limit: 100 }) : [],
      user.lead ? store.listReports({ status: "reviewed", limit: 40 }) : [],
      members(),
    ]);
    contracts.sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title));
    return { me: user, contracts, members: people, mine, queue, recent, serverTime: now() };
  }

  const routes = {
    "GET /contracts/state": (u) => state(u),

    // Будь-хто з сімʼї: звіт про виконаний контракт
    "POST /contracts/report": async (u, b) => {
      if (!idOk(b?.contractId)) fail(400, "bad_request");
      const c = (await contractOf(b.contractId)) || fail(404, "not_found");
      const shots = (Array.isArray(b.shots) ? b.shots : []).filter((x) => typeof x === "string" && SHOT_ID.test(x)).slice(0, 3);
      if (!shots.length) fail(400, "shot_required");
      // учасники: автор завжди входить; решта — лише з членів сімʼї (список недоступний — звіт лише від себе)
      const people = await members();
      const known = new Map(people.map((m) => [String(m.id), str(m.name, 60)]));
      const ids = [...new Set([u.id, ...(Array.isArray(b.participants) ? b.participants : []).map(String)])].filter(userIdOk).slice(0, MAX_PARTICIPANTS);
      const shares = b.shares && typeof b.shares === "object" ? b.shares : {};
      const participants = ids.filter((id) => id === u.id || known.has(id))
        .map((id) => ({ id, name: id === u.id ? str(u.name, 60) : known.get(id) || id, pct: roundPct(shares[id]) }));
      if (!sharesValid(participants)) fail(400, "bad_shares");
      const report = {
        id: newId(), contractId: c.id, userId: u.id, userName: str(u.name, 60), participants, shots,
        comment: str(b.comment, 400), status: "pending", ts: now(),
      };
      await store.putReport(report);
      if (opts.onReport) { try { await opts.onReport(report, c); } catch (e) { console.warn("onReport", e); } }
      return { report };
    },

    "POST /contracts/report/delete": async (u, b) => {
      if (!idOk(b?.id)) fail(400, "bad_request");
      const r = await store.getReport(b.id);
      if (!r) return {};
      if (r.userId !== u.id) needLead(u);
      // перевірений звіт — підстава для виплати, його не видаляємо
      if (r.status !== "pending" || (await store.delReport(r.id)) === false) fail(409, "already_reviewed");
      return {};
    },

    "POST /contracts/review": async (u, b) => {
      needLead(u);
      if (!idOk(b?.id)) fail(400, "bad_request");
      const r = (await store.getReport(b.id)) || fail(404, "not_found");
      if (r.status !== "pending") fail(409, "already_reviewed");
      const c = await contractOf(r.contractId);
      const accept = !!b.accept;
      if (accept && !u.owner && (r.userId === u.id || r.participants.some((x) => x.id === u.id))) fail(403, "own_request");
      const reason = str(b.reason, 300);
      const reviewer = { id: u.id, name: str(u.name, 60) };
      let credits = [];
      if (accept) {
        // керівництво може поправити відсоток відділу й відсотки учасників перед прийняттям
        const pct = Math.round(num(b.payoutPct, 0, 100, payoutPctOf(c)));
        const shares = b.shares && typeof b.shares === "object" ? b.shares : {};
        const people = r.participants.map((x) => ({ id: x.id, name: x.name, pct: roundPct(shares[x.id] ?? x.pct) }));
        if (!sharesValid(people)) fail(400, "bad_shares");
        const profit = Math.round(num(b.profit, 0, 1e9, c?.reward?.money || 0));
        const pool = Math.round((profit * pct) / 100);
        r.participants = splitPayout(pool, people);
        r.payout = { profit, pct, pool, family: profit - pool, dept: c?.dept || "" };
        credits = r.participants.filter((x) => x.amount > 0).map((x) => ({
          userId: x.id, userName: x.name, amount: x.amount, kind: "contract", ref: r.id,
          note: `${c?.title || r.contractId} · ${x.pct} %`,
        }));
      }
      Object.assign(r, { status: accept ? "accepted" : "rejected", reason, reviewedBy: reviewer.name, reviewedAt: now() });
      // двоє керівників одночасно: виграє перший, другий отримує «вже перевірено» — гроші й статус не розходяться
      if (!(await store.review(r, credits))) fail(409, "already_reviewed");
      if (opts.onReview) { try { await opts.onReview({ report: r, contract: c, status: r.status, reason, reviewer }); } catch (e) { console.warn("onReview", e); } }
      return { report: r };
    },

    // Рахунок: баланс, зароблене за весь час, місце в топі, історія
    "GET /contracts/wallet": async (u) => {
      const [w, top] = await Promise.all([store.wallet(u.id), store.top(100)]);
      const i = top.findIndex((x) => x.id === u.id);
      return { ...w, place: i >= 0 ? i + 1 : 0, ranked: top.length, top: top.slice(0, 10) };
    },

    // ---- Керівництво: каталог контрактів ----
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
