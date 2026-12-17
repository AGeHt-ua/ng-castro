// Дані сервера NG (публічне API api.ng-gta5.com/v1/ext): спільне ядро для воркера (workers/auth/src/ng.js)
// і демо кабінету. Лише чисті функції: нормалізація відповідей API, війни нашої сімʼї, статистика бійців,
// підсумок квадратів і події для бота (нова війна, початок, результат, квадрат захоплено/втрачено).

export const NG_SERVERS = { ua01: "UA 01 · Україна", ge01: "GE 01 · Грузія" };
export const SQUARE_TYPES = { normal: "Звичайний", business: "Бізнес", special: "Особливий" };
export const WAR_STATUS = { scheduled: "Запланована", active: "Іде зараз", completed: "Завершена", cancelled: "Скасована" };

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const str = (v, max = 80) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const ts = (v) => { const t = Date.parse(v || ""); return Number.isFinite(t) ? t : null; };
const color = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || "")) ? String(v).toLowerCase() : null);
const httpsUrl = (v) => (/^https:\/\/[^\s"'<>]+$/i.test(String(v || "")) ? String(v) : null);
export const normName = (v) => String(v || "").toLowerCase().replace(/[_|]+/g, " ").replace(/[^\p{L}\p{N} ]+/gu, "").replace(/\s+/g, " ").trim();

const fam = (x) => (x && x.id != null ? { id: num(x.id), name: str(x.name, 40), tag: str(x.tag, 12) } : null);

function player(p) {
  return {
    characterId: num(p.characterId), name: str(p.name, 40), side: p.side === "attacker" ? "attacker" : "defender",
    kills: num(p.kills), deaths: num(p.deaths), damage: num(p.damage), hits: num(p.hits), headshots: num(p.headshots),
  };
}

/** Війна з family-wars / family → однаковий вигляд. */
export function normWar(w) {
  return {
    id: num(w.id), zoneId: num(w.zoneId), status: WAR_STATUS[w.status] ? w.status : "completed",
    attacker: fam(w.attacker), defender: fam(w.defender),
    winnerId: w.winnerFamilyId == null ? null : num(w.winnerFamilyId),
    attackerKills: num(w.attackerKills), defenderKills: num(w.defenderKills),
    participantLimit: num(w.participantLimit),
    scheduledAt: ts(w.scheduledAt), startedAt: ts(w.startedAt), endedAt: ts(w.endedAt),
    players: Array.isArray(w.players) ? w.players.map(player) : [],
  };
}

/** Війна очима нашої сімʼї: хто ми, хто суперник, рахунок, наші й чужі бійці. null — війна не наша. */
export function ourView(war, familyId) {
  const id = num(familyId, -1);
  const side = war.attacker?.id === id ? "attacker" : war.defender?.id === id ? "defender" : null;
  if (!side) return null;
  const enemySide = side === "attacker" ? "defender" : "attacker";
  const result = war.status !== "completed" ? null : war.winnerId == null ? "draw" : war.winnerId === id ? "win" : "loss";
  return {
    ...war, side, enemy: war[enemySide], result,
    ourKills: side === "attacker" ? war.attackerKills : war.defenderKills,
    enemyKills: side === "attacker" ? war.defenderKills : war.attackerKills,
    ours: war.players.filter((p) => p.side === side).sort((a, b) => b.kills - a.kills || b.damage - a.damage),
    theirs: war.players.filter((p) => p.side === enemySide).sort((a, b) => b.kills - a.kills || b.damage - a.damage),
    when: war.startedAt || war.scheduledAt || war.endedAt,
  };
}

/** Картка сімʼї (метод family) → компактний вигляд. */
export function familyCard(resp) {
  const f = resp?.family || {};
  const rating = (Array.isArray(resp?.rating) ? resp.rating : []).map((r) => ({
    season: str(r.season, 7), current: !!r.currentSeason, rank: r.rank == null ? null : num(r.rank), rating: num(r.rating), prevRank: r.prevRank == null ? null : num(r.prevRank),
  }));
  const now = rating.find((r) => r.current) || rating[0] || null;
  const ws = resp?.warSummary || {};
  return {
    id: num(f.id), name: str(f.name, 40), tag: str(f.tag, 12), color: color(f.color), logoUrl: httpsUrl(f.logoUrl), members: num(f.members),
    rank: now?.rank ?? null, rating: now?.rating ?? 0, prevRank: now?.prevRank ?? null, season: now?.season || "",
    seasons: rating,
    territories: (Array.isArray(resp?.territories) ? resp.territories : []).map((t) => ({ zoneId: num(t.zoneId), capturedAt: ts(t.capturedAt), cooldownUntil: ts(t.cooldownUntil) })),
    warSummary: { days: num(ws.days, 14), played: num(ws.played), won: num(ws.won), lost: num(ws.lost), kills: num(ws.kills), deaths: num(ws.deaths) },
    wars: (Array.isArray(resp?.wars) ? resp.wars : []).map(normWar),
  };
}

/** Квадрати (метод family-map) → сітка + список із власниками; підсумок по нашій сімʼї. */
export function mapView(resp, familyId) {
  const id = num(familyId, -1);
  const squares = (Array.isArray(resp?.squares) ? resp.squares : []).map((s) => {
    const b = s.bounds || {};
    const owner = s.owner ? { ...fam(s.owner), color: color(s.owner.color), logoUrl: httpsUrl(s.owner.logoUrl) } : null;
    const war = s.war ? { id: num(s.war.id), status: s.war.status === "active" ? "active" : "scheduled", attacker: fam(s.war.attacker), scheduledAt: ts(s.war.scheduledAt), startedAt: ts(s.war.startedAt) } : null;
    return {
      zoneId: num(s.zoneId), type: SQUARE_TYPES[s.type] ? s.type : "normal", key: s.key ? str(s.key, 20) : null, label: s.label ? str(s.label, 12) : null,
      col: num(s.col), row: num(s.row), cells: num(s.cells, 1), sizeMeters: num(s.sizeMeters),
      bounds: { minX: num(b.minX), maxX: num(b.maxX), minY: num(b.minY), maxY: num(b.maxY) },
      center: { x: num(s.center?.x), y: num(s.center?.y) },
      incomePerHour: num(s.incomePerHour), influencePerDay: num(s.influencePerDay),
      requiresOwnedAround: num(s.requiresOwnedAround), eventOnly: !!s.eventOnly, frozen: !!s.frozen,
      owner, capturedAt: ts(s.capturedAt), cooldownUntil: ts(s.cooldownUntil), war,
      ours: owner?.id === id, attackedByUs: war?.attacker?.id === id,
    };
  });
  const mine = squares.filter((s) => s.ours);
  const owners = new Map();
  for (const s of squares) {
    if (!s.owner) continue;
    const o = owners.get(s.owner.id) || { ...s.owner, squares: 0, income: 0, influence: 0 };
    o.squares++; o.income += s.incomePerHour; o.influence += s.influencePerDay;
    owners.set(s.owner.id, o);
  }
  return {
    grid: resp?.grid || null, incomePerHour: resp?.incomePerHour || {}, influencePerDay: resp?.influencePerDay || {},
    squares,
    ours: { squares: mine.length, income: mine.reduce((a, s) => a + s.incomePerHour, 0), influence: mine.reduce((a, s) => a + s.influencePerDay, 0),
      byType: Object.fromEntries(Object.keys(SQUARE_TYPES).map((t) => [t, mine.filter((s) => s.type === t).length])) },
    owners: [...owners.values()].sort((a, b) => b.squares - a.squares || b.income - a.income),
  };
}

/** Заплановані й поточні війни нашої сімʼї з карти квадратів (там вони видні раніше, ніж у family-wars). */
export function warsFromMap(map, familyId) {
  const id = num(familyId, -1);
  const out = [];
  for (const s of map?.squares || []) {
    if (!s.war) continue;
    const weAttack = s.war.attacker?.id === id, weDefend = s.owner?.id === id;
    if (!weAttack && !weDefend) continue;
    out.push({
      id: s.war.id, zoneId: s.zoneId, status: s.war.status, side: weAttack ? "attacker" : "defender",
      enemy: weAttack ? (s.owner ? { id: s.owner.id, name: s.owner.name, tag: s.owner.tag } : null) : s.war.attacker,
      scheduledAt: s.war.scheduledAt, startedAt: s.war.startedAt, when: s.war.startedAt || s.war.scheduledAt,
      square: { type: s.type, label: s.label, center: s.center, incomePerHour: s.incomePerHour, influencePerDay: s.influencePerDay },
    });
  }
  return out.sort((a, b) => (a.when || 0) - (b.when || 0));
}

/** Статистика бійців нашої сімʼї з наших завершених воєн (у views — результат ourView). */
export function fighterStats(views) {
  const by = new Map();
  for (const w of views) {
    if (w.status !== "completed") continue;
    for (const p of w.ours) {
      const key = p.characterId || "n:" + normName(p.name);
      const f = by.get(key) || { characterId: p.characterId, name: p.name, wars: 0, wins: 0, kills: 0, deaths: 0, damage: 0, hits: 0, headshots: 0, last: 0 };
      f.wars++; if (w.result === "win") f.wins++;
      f.kills += p.kills; f.deaths += p.deaths; f.damage += p.damage; f.hits += p.hits; f.headshots += p.headshots;
      if ((w.when || 0) >= f.last) { f.last = w.when || 0; f.name = p.name || f.name; }
      by.set(key, f);
    }
  }
  return [...by.values()].map((f) => ({ ...f, kd: f.deaths ? +(f.kills / f.deaths).toFixed(2) : f.kills, hsPct: f.hits ? Math.round((f.headshots / f.hits) * 100) : 0 }))
    .sort((a, b) => b.kills - a.kills || b.damage - a.damage);
}

/** Хто з бійців — учасник сімʼї в Discord: ручна привʼязка → статичний ID = characterId → ім'я персонажа. */
export function matchMembers(fighters, members, links = {}) {
  const bySid = new Map(), byName = new Map();
  for (const m of members || []) {
    if (m.static_id) bySid.set(String(m.static_id), m);
    if (m.game_name) byName.set(normName(m.game_name), m);
  }
  const byId = new Map((members || []).map((m) => [String(m.id), m]));
  return fighters.map((f) => {
    const linked = links[String(f.characterId)];
    const m = (linked && byId.get(String(linked))) || bySid.get(String(f.characterId)) || byName.get(normName(f.name)) || null;
    return m ? { ...f, member: { id: String(m.id), name: m.name } } : { ...f, member: null };
  });
}

/**
 * Події для бота й застосунку: порівняння старого й нового стану.
 * prev / next — { wars: Map(id → стан війни ourView|warsFromMap), zones: Set(zoneId наших квадратів) }.
 * Повертає [{ kind: war_scheduled|war_started|war_result|zone_gained|zone_lost, … }].
 */
export function diffEvents(prev, next) {
  const out = [];
  for (const [id, w] of next.wars) {
    const old = prev.wars.get(id);
    if (!old && (w.status === "scheduled" || w.status === "active")) out.push({ kind: w.status === "active" ? "war_started" : "war_scheduled", war: w });
    else if (old && old.status === "scheduled" && w.status === "active") out.push({ kind: "war_started", war: w });
    if (w.status === "completed" && (!old || old.status !== "completed") && w.result) out.push({ kind: "war_result", war: w });
  }
  if (prev.zones) {
    for (const z of next.zones) if (!prev.zones.has(z)) out.push({ kind: "zone_gained", zoneId: z });
    for (const z of prev.zones) if (!next.zones.has(z)) out.push({ kind: "zone_lost", zoneId: z });
  }
  return out;
}

/** Рейтинг сімей (метод family-rating). */
export function ratingView(resp) {
  return {
    season: str(resp?.season, 7), current: !!resp?.currentSeason, seasons: (Array.isArray(resp?.seasons) ? resp.seasons : []).map((s) => str(s, 7)),
    families: (Array.isArray(resp?.families) ? resp.families : []).map((f) => ({
      rank: num(f.rank), id: num(f.familyId), name: str(f.name, 40), tag: str(f.tag, 12), color: color(f.color), logoUrl: httpsUrl(f.logoUrl),
      rating: num(f.rating), prevRank: f.prevRank == null ? null : num(f.prevRank),
    })),
  };
}

/** Арена (метод arena). */
export function arenaView(resp) {
  const p = (x) => ({ rank: num(x.rank), characterId: num(x.characterId), name: str(x.name, 40), matches: num(x.matchesPlayed), wins: num(x.matchesWon), kills: num(x.kills), deaths: num(x.deaths) });
  return { players: num(resp?.players), topByWins: (resp?.topByWins || []).map(p), topByKills: (resp?.topByKills || []).map(p) };
}
