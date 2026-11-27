// Розрахунки: статистика водойм за записами улову.
import { getDb, byId } from "./store.js";

// ---- оснащення ----
export const RIG_SLOTS = ["rod", "reel", "line", "hook", "weight", "bait"];
export const RIG_NAMES = { rod: "Вудка", reel: "Котушка", line: "Волосінь", hook: "Гачок", weight: "Грузило", bait: "Наживка" };
export const rigItem = (slot, id) => (id ? byId(slot === "bait" ? "baits" : "gear", id) : null);
// Коротко: «🪱 Черв'яки · Вудка «Річкова»»
export function rigText(rig) {
  if (!rig) return "";
  const b = rigItem("bait", rig.bait), r = rigItem("rod", rig.rod);
  return [b && `${b.icon || ""} ${b.name}`.trim(), r?.name].filter(Boolean).join(" · ");
}
const rigKey = (rig) => RIG_SLOTS.map((k) => rig?.[k] || "").join("|");

// Склад улову точки з урахуванням рівня: риба вищого рівня не клює, частки перераховуються.
export function spotMix(spot, level) {
  const rows = (spot.fish || [])
    .map((f) => ({ fish: byId("fish", f.id), share: Number(f.share) || 0 }))
    .filter((r) => r.fish && r.fish.level <= level && r.share > 0);
  const total = rows.reduce((s, r) => s + r.share, 0) || 1;
  return rows.map((r) => ({ ...r, p: (r.share / total) * 100 })).sort((a, b) => b.p - a.p);
}

// Реальна середня ціна риби з журналу сім'ї (якщо є), інакше — з каталогу.
export function realPrice(fishId) {
  const list = getDb().catches.filter((c) => c.fishId === fishId && c.qty > 0);
  const qty = list.reduce((s, c) => s + c.qty, 0);
  if (qty >= 5) return list.reduce((s, c) => s + c.total, 0) / qty;
  return byId("fish", fishId)?.price || 0;
}

export function rateSpot(spot, level, bitesPerHour) {
  const fromLogMix = logMix(spot, level);
  const mix = fromLogMix || spotMix(spot, level);
  if (!mix.length) return null;
  const perBite = mix.reduce((s, r) => s + (r.p / 100) * realPrice(r.fish.id), 0);
  // Наживка: та, що підходить найбільшій частці улову.
  const baitScore = {};
  mix.forEach((r) => (r.fish.baits || []).forEach((b) => (baitScore[b] = (baitScore[b] || 0) + r.p)));
  const baitId = Object.entries(baitScore).sort((a, b) => b[1] - a[1])[0]?.[0];
  // Глибина: перетин діапазонів двох головних риб, інакше діапазон головної.
  const [a, b] = mix;
  let dMin = a.fish.dMin ?? 0, dMax = a.fish.dMax ?? 0;
  if (b) { const lo = Math.max(dMin, b.fish.dMin ?? 0), hi = Math.min(dMax, b.fish.dMax ?? 0); if (lo <= hi) { dMin = lo; dMax = hi; } }
  const fromLog = spotLogStats(spot.id);
  return { spot, mix, mixSource: fromLogMix ? "log" : "catalog", perBite, perHour: perBite * bitesPerHour, bait: byId("baits", baitId), dMin, dMax, fromLog };
}

export function bestSpots(level, bitesPerHour) {
  return getDb().spots
    .filter((s) => (s.level || 1) <= level)
    .map((s) => rateSpot(s, level, bitesPerHour))
    .filter(Boolean)
    .sort((a, b) => b.perHour - a.perHour);
}

export function spotLogStats(spotId) {
  const list = getDb().catches.filter((c) => c.spotId === spotId);
  if (!list.length) return null;
  const qty = list.reduce((s, c) => s + c.qty, 0);
  const total = list.reduce((s, c) => s + c.total, 0);
  return { qty, total, perFish: qty ? total / qty : 0, people: new Set(list.map((c) => c.userId)).size };
}

// Скільки риби з записів треба, щоб склад улову брався з журналу, а не з каталогу.
export const LOG_MIX_MIN = 20;

// Повна статистика водойми за записами сім'ї (period: day/week/month/all).
export function spotStats(spotId, period = "all") {
  const list = catchesIn(period).filter((c) => c.spotId === spotId);
  const qty = list.reduce((s, c) => s + c.qty, 0);
  const total = list.reduce((s, c) => s + c.total, 0);
  const fish = new Map(), people = new Map(), baits = new Map(), rods = new Map(), kits = new Map();
  const tally = (map, id, c) => {
    if (!id) return;
    const r = map.get(id) || { id, qty: 0, total: 0, fish: new Map() };
    r.qty += c.qty; r.total += c.total; r.fish.set(c.fishId, (r.fish.get(c.fishId) || 0) + c.qty);
    map.set(id, r);
  };
  let rigQty = 0;
  for (const c of list) {
    tally(baits, c.rig?.bait, c); tally(rods, c.rig?.rod, c);
    if (c.rig?.rod && c.rig?.bait) { const k = rigKey(c.rig); tally(kits, k, c); kits.get(k).rig = c.rig; }
    if (c.rig?.bait) rigQty += c.qty;
    const f = fish.get(c.fishId) || { id: c.fishId, qty: 0, total: 0, biggest: 0, records: 0, baits: new Map() };
    f.qty += c.qty; f.total += c.total; f.records++; f.biggest = Math.max(f.biggest, c.weight || 0);
    if (c.rig?.bait) f.baits.set(c.rig.bait, (f.baits.get(c.rig.bait) || 0) + c.qty);
    fish.set(c.fishId, f);
    const p = people.get(c.userId) || { userId: c.userId, name: c.userName, qty: 0, total: 0, records: 0, last: 0 };
    p.qty += c.qty; p.total += c.total; p.records++; p.last = Math.max(p.last, c.ts); p.name = c.userName || p.name;
    people.set(c.userId, p);
  }
  const mix = [...fish.values()].map((f) => ({ ...f, share: qty ? (f.qty / qty) * 100 : 0, avg: f.qty ? f.total / f.qty : 0, topBait: [...f.baits.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null })).sort((a, b) => b.qty - a.qty);
  const rank = (map, base) => [...map.values()].map((r) => ({ ...r, share: base ? (r.qty / base) * 100 : 0, perFish: r.qty ? r.total / r.qty : 0, topFish: [...r.fish.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3) })).sort((a, b) => b.qty - a.qty);
  const byBait = rank(baits, rigQty), byRod = rank(rods, [...rods.values()].reduce((a, r) => a + r.qty, 0));
  const byKit = rank(kits, [...kits.values()].reduce((a, r) => a + r.qty, 0));
  const top = [...people.values()].sort((a, b) => b.total - a.total);
  const biggest = list.reduce((m, c) => ((c.weight || 0) > (m?.weight || 0) ? c : m), null);
  const days = new Set(list.map((c) => new Date(c.ts).toDateString())).size;
  return { byBait, byRod, byKit, rigQty, list, records: list.length, qty, total, perFish: qty ? total / qty : 0, mix, top, biggest, days, last: list.reduce((m, c) => Math.max(m, c.ts), 0) };
}

// Зведення по всіх водоймах (для таблиці «Місця лову»).
export function spotsSummary(period = "all") {
  const out = new Map();
  for (const c of catchesIn(period)) {
    const k = c.spotId || "";
    const r = out.get(k) || { spotId: k, records: 0, qty: 0, total: 0, people: new Set(), last: 0, fish: new Map() };
    r.records++; r.qty += c.qty; r.total += c.total; r.people.add(c.userId); r.last = Math.max(r.last, c.ts);
    r.fish.set(c.fishId, (r.fish.get(c.fishId) || 0) + c.qty);
    if (c.rig?.bait) (r.baits ||= new Map()).set(c.rig.bait, (r.baits.get(c.rig.bait) || 0) + c.qty);
    out.set(k, r);
  }
  for (const r of out.values()) {
    r.perFish = r.qty ? r.total / r.qty : 0;
    r.topFish = [...r.fish.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, q]) => ({ id, q, share: (q / r.qty) * 100 }));
    r.people = r.people.size;
    r.topBait = r.baits ? [...r.baits.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] : null;
  }
  return out;
}

// Склад улову за журналом: частки з записів сім'ї (лише риба доступного рівня).
function logMix(spot, level) {
  const st = spotStats(spot.id);
  if (st.qty < LOG_MIX_MIN) return null;
  const rows = st.mix.map((m) => ({ fish: byId("fish", m.id), share: m.qty })).filter((r) => r.fish && r.fish.level <= level);
  const total = rows.reduce((s, r) => s + r.share, 0);
  if (!total) return null;
  return rows.map((r) => ({ ...r, p: (r.share / total) * 100 })).sort((a, b) => b.p - a.p);
}

// Мінімальна снасть для рівня: найкраща з доступних кожного типу.
export function gearFor(level) {
  const out = {};
  for (const g of getDb().gear) {
    if (g.level > level) continue;
    if (!out[g.type] || g.level > out[g.type].level) out[g.type] = g;
  }
  return out;
}

export const PERIODS = { day: 864e5, week: 7 * 864e5, month: 30 * 864e5, all: Infinity };

export function catchesIn(period, userId) {
  const since = period === "all" ? 0 : Date.now() - PERIODS[period];
  return getDb().catches.filter((c) => c.ts >= since && (!userId || c.userId === userId));
}

export function leaderboard(list, metric = "total") {
  const map = new Map();
  for (const c of list) {
    const r = map.get(c.userId) || { userId: c.userId, name: c.userName, total: 0, qty: 0, biggest: 0, biggestFish: null };
    r.total += c.total; r.qty += c.qty;
    if ((c.weight || 0) > r.biggest) { r.biggest = c.weight; r.biggestFish = c.fishId; }
    r.name = c.userName || r.name;
    map.set(c.userId, r);
  }
  const key = metric === "count" ? "qty" : metric === "biggest" ? "biggest" : "total";
  return [...map.values()].sort((a, b) => b[key] - a[key]);
}

export function tourStatus(t, now = Date.now()) {
  if (now < t.start) return "soon";
  if (now > t.end) return "done";
  return "live";
}

export function tourResults(t) {
  const list = getDb().catches.filter((c) =>
    c.ts >= t.start && c.ts <= t.end &&
    (!t.spotId || c.spotId === t.spotId) &&
    (!t.fishIds?.length || t.fishIds.includes(c.fishId)));
  return leaderboard(list, t.metric);
}

export function activeTour() {
  const now = Date.now();
  const tours = getDb().tours.slice().sort((a, b) => a.start - b.start);
  return tours.find((t) => tourStatus(t, now) === "live") || tours.find((t) => tourStatus(t, now) === "soon") || null;
}
