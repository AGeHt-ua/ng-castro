// Розрахунки: «де клює», статистика улову, результати турнірів.
import { getDb, byId } from "./store.js";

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
  const mix = spotMix(spot, level);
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
  return { spot, mix, perBite, perHour: perBite * bitesPerHour, bait: byId("baits", baitId), dMin, dMax, fromLog };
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
