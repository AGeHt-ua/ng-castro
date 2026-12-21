// Компонент мапи GTA 5: стилі карти (тайли), точки лову, зум/перетягування, ігрові координати.
//
// Координати точок у базі — «канонічні» % (від квадрата карти «Дороги»). Зв'язок з грою задає
// settings.mapCalib (дві опорні точки). Кожен стиль карти має свою лінійну формулу «ігрові X/Y → % сцени»,
// тож точки однаково стоять на будь-якому стилі.
// Рушій не залежить від конкретного сайту: дані (налаштування, точки) і особисті налаштування передаються через configureMap().
let ctx = { getDb: () => ({ settings: {}, spots: [] }), pref: (k, d) => d };
export function configureMap(c) { ctx = { ...ctx, ...c }; }
const getDb = () => ctx.getDb();
const pref = (k, d) => ctx.pref(k, d);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const W = 1000, H = 1000; // логічний розмір сцени (квадрат), позиції в % від нього

// ---- стилі карти ----
// ext — сторона квадрата сцени в пікселях найдетальнішого рівня (maxZ); тайли починаються з лівого верхнього кута.
// world — «ігрові X/Y → % сцени»: x% = ax·X + bx, y% = ay·Y + by.
export const MAP_STYLES = {
  dark: {
    name: "Темна",
    // Мінікарта GTA 5, відрендерена з файлів гри: векторні дороги/будівлі/береги (levels/gta5/minimap.rpf)
    // поверх морської текстури з глибинами (scaleform_generic.rpf/minimap_sea_*). Рівні 0–6, 2049 тайлів.
    url: "/map/tiles/gta/{z}_{x}_{y}.jpg", minZ: 2, maxZ: 6, ext: 12288,
    px: { w: 8192, h: 12288 },                   // розмір карти в пікселях рівня 6 (0,90538 px на метр)
    bg: "#384951",
    content: { w: 8192 / 12288, h: 1 },
    // лівий верхній кут карти — X −4151.55, Y 8465.44; x% = (X − X0)·0.90538 / 122.88
    world: { ax: 0.90538 / 122.88, bx: 4151.55 * 0.90538 / 122.88, ay: -0.90538 / 122.88, by: 8465.44 * 0.90538 / 122.88 },
    attr: "Карта: мінікарта GTA 5 (файли гри) · © Rockstar Games",
  },
  road: {
    name: "Дороги",
    url: "/map/tiles/road/{z}-{x}_{y}.png", minZ: 2, maxZ: 6, ext: 5500,
    px: { w: 5500, h: 5500 },
    bg: "#1862ad",
    content: { w: 1, h: 1 },
    world: { ax: 0.02072 / 2.56, bx: 117.3 / 2.56, ay: -0.0205 / 2.56, by: 172.8 / 2.56 },
    attr: 'Карта: <a href="https://github.com/CreepPork/GTAV-Maps" target="_blank" rel="noopener">GTAV-Maps</a> (MIT) · © Rockstar Games',
  },
};

// ---- калібрування (канонічні % ↔ ігрові X/Y) ----
export function calib() {
  const c = getDb()?.settings?.mapCalib;
  return c && c.bx !== c.ax && c.by !== c.ay && c.bX !== c.aX && c.bY !== c.aY ? c : null;
}
export function toWorld(p) {
  const c = calib(); if (!c) return null;
  return { X: Math.round(c.aX + ((p.x - c.ax) * (c.bX - c.aX)) / (c.bx - c.ax)), Y: Math.round(c.aY + ((p.y - c.ay) * (c.bY - c.aY)) / (c.by - c.ay)) };
}
export function fromWorld(w) {
  const c = calib(); if (!c) return null;
  return { x: +(c.ax + ((w.X - c.aX) * (c.bx - c.ax)) / (c.bX - c.aX)).toFixed(2), y: +(c.ay + ((w.Y - c.aY) * (c.by - c.ay)) / (c.bY - c.aY)).toFixed(2) };
}
export function coordText(p) {
  const w = toWorld(p);
  return w ? `X ${w.X}, Y ${w.Y}` : `${p.x}%, ${p.y}%`;
}

export function currentStyle() {
  const st = getDb()?.settings || {};
  if (st.mapImage) return null;                         // власна картинка — канонічні % = % картинки
  return MAP_STYLES[pref("mapStyle", null)] || MAP_STYLES[st.mapStyle] || MAP_STYLES.dark;
}
// канонічні % → % сцени поточного стилю, і назад
function project(p, style) {
  const c = calib();
  if (!style || !c) return p;
  // власна формула замість toWorld — без округлення, щоб не втрачати точність
  const X = c.aX + ((p.x - c.ax) * (c.bX - c.aX)) / (c.bx - c.ax), Y = c.aY + ((p.y - c.ay) * (c.bY - c.aY)) / (c.by - c.ay);
  return { x: style.world.ax * X + style.world.bx, y: style.world.ay * Y + style.world.by };
}
function unproject(q, style) {
  if (!style || !calib()) return q;
  const X = (q.x - style.world.bx) / style.world.ax, Y = (q.y - style.world.by) / style.world.ay;
  const p = fromWorld({ X, Y });
  return { x: +p.x.toFixed(2), y: +p.y.toFixed(2) };
}

function schematic() {
  const db = getDb();
  const spots = db.spots.map((s) => `<circle cx="${s.x * 10}" cy="${s.y * 10}" r="${(s.r || 4) * 10}" fill="${s.water === "salt" ? "#16324a" : "#14352b"}"/>`).join("");
  return `<svg class="map__bg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><rect width="${W}" height="${H}" fill="#0d1218"/>${spots}</svg>`;
}

// ---- контури водойм ----
// Плавний замкнений контур через точки (Catmull-Rom → кубічні Безьє). pts — [[x,y]] в одиницях сцени.
export function smoothPath(pts) {
  const n = pts.length;
  const f = (v) => v.toFixed(2);
  if (n < 3) return n ? "M" + pts.map((p) => f(p[0]) + " " + f(p[1])).join("L") : "";
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d + "Z";
}
// Спрощення замкненої лінії: ділимо в найдальшій від старту точці, щоб початок=кінець не ламав алгоритм.
function simplifyClosed(pts, eps) {
  if (pts.length < 4) return pts;
  let far = 1, best = -1;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > best) { best = d; far = i; } }
  return [...simplify(pts.slice(0, far + 1), eps).slice(0, -1), ...simplify(pts.slice(far), eps)];
}
// Спрощення лінії олівця (Рамер–Дуглас–Пекер).
function simplify(pts, eps) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let idx = -1, max = eps;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) { const dd = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len; if (dd > max) { max = dd; idx = i; } }
    if (idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// Центр полігона (канонічні %) — для підпису.
export function shapeCenter(shape) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < shape.length; i++) {
    const [x0, y0] = shape[i], [x1, y1] = shape[(i + 1) % shape.length], k = x0 * y1 - x1 * y0;
    a += k; cx += (x0 + x1) * k; cy += (y0 + y1) * k;
  }
  if (Math.abs(a) < 1e-9) { const n = shape.length || 1; return { x: shape.reduce((s, p) => s + p[0], 0) / n, y: shape.reduce((s, p) => s + p[1], 0) / n }; }
  return { x: +(cx / (3 * a)).toFixed(3), y: +(cy / (3 * a)).toFixed(3) };
}
export const hasShape = (s) => Array.isArray(s?.shape) && s.shape.length >= 3;

/**
 * mountMap(el, { selected, onSelect, filter, editable, onPlace, onMove, labels, height, extra })
 * onPlace/onMove отримують канонічні %. Повертає { redraw(opts), focus(spotId), destroy() }
 */
export function mountMap(el, opts = {}) {
  let o = { labels: true, ...opts };
  el.classList.add("map");
  if (o.height) el.style.height = o.height;
  el.innerHTML = `<div class="map__stage"></div>
    <div class="map__tools"><button type="button" data-z="1" title="Наблизити">+</button><button type="button" data-z="-1" title="Віддалити">−</button><button type="button" data-z="0" title="Вся мапа">⤢</button></div>
    <div class="map__coords">Наведіть на мапу</div>
    <div class="map__attr hidden"></div>`;
  const stage = el.querySelector(".map__stage");
  const coords = el.querySelector(".map__coords");
  let scale = 1, tx = 0, ty = 0, base = 1;
  let style = null, tilesRaf = 0;
  const shown = new Map(); // key → img (детальний шар)

  // ---- тайли ----
  const gridN = (px, z) => Math.ceil(px / 2 ** (style.maxZ - z) / 256); // скільки тайлів по осі на рівні z
  const tileSize = (z) => (256 * W) / (style.ext / 2 ** (style.maxZ - z)); // розмір тайла в одиницях сцени
  function tileImg(z, x, y) {
    const t = tileSize(z);
    const img = document.createElement("img");
    img.className = "map__tile"; img.alt = ""; img.draggable = false; img.decoding = "async";
    // перекриття на пів пікселя тайла — щоб між сусідами не просвічувала щілина, але без помітного розтягування
    const o = t / 512;
    img.style.cssText = `left:${x * t}px;top:${y * t}px;width:${t + o}px;height:${t + o}px`;
    img.src = style.url.replace("{z}", z).replace("{x}", x).replace("{y}", y);
    return img;
  }
  function updateTiles() {
    tilesRaf = 0;
    if (!style) return;
    const baseLayer = stage.querySelector("[data-base]"), hi = stage.querySelector("[data-hi]");
    if (!baseLayer || !hi) return;
    // підкладка: одна картинка або всі тайли мінімального рівня
    if (!baseLayer.childElementCount) {
      if (style.base) {
        const img = document.createElement("img");
        img.className = "map__tile"; img.alt = ""; img.draggable = false; img.src = style.base.src;
        img.style.cssText = `left:0;top:0;width:${(style.base.w / style.ext) * W}px;height:${(style.base.h / style.ext) * H}px`;
        baseLayer.appendChild(img);
      } else {
        const nx = gridN(style.px.w, style.minZ), ny = gridN(style.px.h, style.minZ);
        for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) baseLayer.appendChild(tileImg(style.minZ, x, y));
      }
    }
    const r = el.getBoundingClientRect();
    const need = W * scale * (window.devicePixelRatio || 1);           // скільки пікселів екрана займає сцена
    const zNeed = style.maxZ - Math.log2(style.ext / need);
    const keep = new Set();
    // детальний шар — коли роздільності підкладки вже не вистачає
    const baseRes = style.base ? style.maxZ - Math.log2(style.base.w / style.base.natW) : style.minZ;
    if (zNeed > baseRes) {
      const z = Math.max(style.minZ, Math.min(style.maxZ, Math.ceil(zNeed)));
      const t = tileSize(z), nx = gridN(style.px.w, z), ny = gridN(style.px.h, z);
      const vx0 = -tx / scale, vy0 = -ty / scale, vx1 = (r.width - tx) / scale, vy1 = (r.height - ty) / scale;
      const rg = { x0: 0, x1: nx - 1, y0: 0, y1: ny - 1 };
      const x0 = Math.max(rg.x0, Math.floor(vx0 / t)), x1 = Math.min(rg.x1, Math.floor(vx1 / t));
      const y0 = Math.max(rg.y0, Math.floor(vy0 / t)), y1 = Math.min(rg.y1, Math.floor(vy1 / t));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const k = `${z}/${x}/${y}`; keep.add(k);
        if (!shown.has(k)) { const img = tileImg(z, x, y); shown.set(k, img); hi.appendChild(img); }
      }
    }
    // старі тайли прибираємо, коли нові вже завантажились (без «миготіння»)
    for (const [k, img] of shown) if (!keep.has(k)) {
      const later = () => { if (!keep.has(k)) { img.remove(); shown.delete(k); } };
      if (keep.size && [...keep].every((kk) => shown.get(kk)?.complete)) later(); else setTimeout(later, 600);
    }
  }
  const scheduleTiles = () => { if (style && !tilesRaf) tilesRaf = requestAnimationFrame(updateTiles); };

  // ---- вигляд ----
  function fit() {
    const r = el.getBoundingClientRect();
    const cw = W * (style?.content.w ?? 1), ch = H * (style?.content.h ?? 1);
    base = Math.min(r.width / cw, r.height / ch);
    scale = base; tx = (r.width - cw * scale) / 2; ty = (r.height - ch * scale) / 2;
    apply();
  }
  function apply() {
    stage.style.width = W + "px"; stage.style.height = H + "px";
    stage.style.transform = `translate(${tx}px,${ty}px) scale(${scale})`;
    stage.style.setProperty("--k", (1 / scale).toFixed(5)); // товщина контурів однакова на будь-якому зумі
    // підписи лишаються одного розміру незалежно від зуму
    stage.querySelectorAll(".map__spot,.map__h").forEach((s) => (s.style.transform = `translate(-50%,-50%) scale(${1 / scale})`));
    scheduleTiles();
  }
  function zoomAt(f, cx, cy) {
    const ns = Math.min(Math.max(scale * f, base * 0.8), base * (style ? 32 : 8));
    tx = cx - ((cx - tx) * ns) / scale; ty = cy - ((cy - ty) * ns) / scale; scale = ns; apply();
  }

  function draw() {
    const db = getDb();
    const img = db.settings.mapImage;
    style = currentStyle();
    shown.clear();
    el.style.background = style?.bg || "";
    const bg = style ? `<div class="map__tiles" data-base></div><div class="map__tiles" data-hi></div>`
      : img ? `<img class="map__bg" src="${esc(img)}" alt="" draggable="false" style="width:${W}px;height:${H}px;object-fit:fill">` : schematic();
    const spots = db.spots.filter((s) => !o.filter || o.filter(s));
    const sv = (pt) => { const q = project({ x: pt[0], y: pt[1] }, style); return [q.x * 10, q.y * 10]; };
    const cls = (s) => `${s.water} ${s.id === o.selected ? "sel" : ""} ${o.selected && o.dimOthers && s.id !== o.selected ? "dim" : ""}`;
    const editing = (s) => o.edit && s.id === o.edit.id;
    // s.sharp — прямі грані (квадрати війни сімей), s.fill — власний колір (колір сімʼї-власника)
    const pathOf = (s) => s.sharp ? "M" + s.shape.map(sv).map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join("L") + "Z" : smoothPath(s.shape.map(sv));
    const paint = (s) => (/^#[0-9a-f]{6}$/i.test(s.fill || "") ? ` style="--fill:${s.fill}"` : "");
    const shapes = spots.filter((s) => hasShape(s) && !editing(s)).map((s) => `<path class="map__shape ${cls(s)}${s.sharp ? " sharp" : ""}" data-id="${s.id}"${paint(s)} d="${pathOf(s)}"/>`).join("");
    stage.innerHTML = bg + `<svg class="map__shapes" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${shapes}<g class="map__editg"></g></svg>` + spots.map((s) => {
      if (editing(s)) return "";
      const shaped = hasShape(s);
      const q = project(shaped ? shapeCenter(s.shape) : s, style);
      const size = Math.max(14, (s.r || 4) * 4);
      const label = o.labels ? `<span class="map__label">${esc(s.name)}${o.extra ? o.extra(s) : ""}</span>` : "";
      return `<div class="map__spot ${cls(s)} ${shaped ? "shaped" : ""}" data-id="${s.id}" style="left:${q.x}%;top:${q.y}%">${shaped ? "" : `<span class="map__dot${s.icon ? " has-icon" : ""}" style="width:${size}px;height:${size}px">${esc(s.icon || "")}</span>`}${label}</div>`;
    }).join("") + `<div class="map__handles"></div>`;
    renderEdit();
    el.classList.toggle("editing", !!o.editable);
    const attr = el.querySelector(".map__attr");
    attr.classList.toggle("hidden", !style);
    attr.innerHTML = style?.attr || "";
    apply();
  }

  // ---- редагування контуру ----
  // o.edit = { id, shape: [[x,y]] канонічні %, mode: "pencil" | "points" | "view", water, onChange(shape) }
  function renderEdit() {
    const g = stage.querySelector(".map__editg"), hs = stage.querySelector(".map__handles");
    if (!g || !hs) return;
    if (!o.edit) { g.innerHTML = ""; hs.innerHTML = ""; return; }
    const pts = (o.edit.shape || []).map((pt) => project({ x: pt[0], y: pt[1] }, style));
    g.innerHTML = pts.length >= 3 ? `<path class="map__shape edit ${o.edit.water || "fresh"}" d="${smoothPath(pts.map((q) => [q.x * 10, q.y * 10]))}"/>` : "";
    if (o.edit.mode !== "points") { hs.innerHTML = ""; return; }
    let html = pts.map((q, i) => `<div class="map__h" data-i="${i}" style="left:${q.x}%;top:${q.y}%" title="Тягніть; подвійний клік — прибрати точку"></div>`).join("");
    html += pts.map((q, i) => { const r = pts[(i + 1) % pts.length]; return `<div class="map__h mid" data-m="${i}" style="left:${(q.x + r.x) / 2}%;top:${(q.y + r.y) / 2}%" title="Додати точку"></div>`; }).join("");
    hs.innerHTML = html;
    hs.querySelectorAll(".map__h").forEach((s) => (s.style.transform = `translate(-50%,-50%) scale(${1 / scale})`));
  }
  function strokePreview(list) {
    const g = stage.querySelector(".map__editg");
    if (g) g.innerHTML = `<path class="map__stroke" d="M${list.map((q) => (q.x * 10).toFixed(1) + " " + (q.y * 10).toFixed(1)).join("L")}"/>`;
  }

  // ---- взаємодія ----
  let drag = null, moved = false;
  const local = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const toStagePct = (p) => ({ x: ((p.x - tx) / scale / W) * 100, y: ((p.y - ty) / scale / H) * 100 });
  const toPct = (p) => { const q = unproject(toStagePct(p), style); return { x: +(+q.x).toFixed(2), y: +(+q.y).toFixed(2) }; };

  const onDown = (e) => {
    if (e.target.closest(".map__tools") || e.target.closest(".map__attr")) return;
    pendingFocus = null;
    if (o.edit) {
      const h = e.target.closest(".map__h");
      if (h) {
        let i = +h.dataset.i;
        if (h.dataset.m != null) { i = +h.dataset.m + 1; const q = toPct(local(e)); o.edit.shape.splice(i, 0, [q.x, q.y]); renderEdit(); }
        drag = { vertex: i }; moved = false; el.setPointerCapture(e.pointerId); return;
      }
      if (o.edit.mode === "pencil" && e.button === 0) {
        const p = local(e);
        drag = { stroke: [toStagePct(p)], last: p }; moved = false; el.setPointerCapture(e.pointerId); return;
      }
    }
    const spot = e.target.closest(".map__spot") || e.target.closest(".map__shape[data-id]");
    drag = { p: local(e), tx, ty, spot: o.editable && spot ? spot.dataset.id : null, hit: spot ? spot.dataset.id : null };
    moved = false; el.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    const p = local(e);
    coords.textContent = coordText(toPct(p));
    if (!drag) return;
    if (drag.stroke) {
      if (Math.hypot(p.x - drag.last.x, p.y - drag.last.y) >= 3) { drag.stroke.push(toStagePct(p)); drag.last = p; strokePreview(drag.stroke); }
      return;
    }
    if (drag.vertex != null) {
      const q = toPct(p); o.edit.shape[drag.vertex] = [q.x, q.y]; moved = true; renderEdit(); return;
    }
    const dx = p.x - drag.p.x, dy = p.y - drag.p.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
    if (!moved) return;
    if (drag.spot) {
      const node = stage.querySelector(`[data-id="${drag.spot}"]`);
      const sp = toStagePct(p);
      if (node) { node.style.left = sp.x + "%"; node.style.top = sp.y + "%"; }
      drag.pos = toPct(p);
    } else {
      el.classList.add("dragging"); tx = drag.tx + dx; ty = drag.ty + dy; apply();
    }
  };
  const onUp = (e) => {
    el.classList.remove("dragging");
    const d = drag; drag = null;
    if (!d) return;
    if (d.stroke) {
      // лінія олівця → спрощений контур (точність ~2,5 px екрана)
      const eps = 2.5 / (scale * 10);
      let pts = simplifyClosed(d.stroke.map((q) => [q.x, q.y]), eps);
      if (pts.length > 3 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < eps * 2) pts.pop();
      if (pts.length >= 3) {
        while (pts.length > 300) pts = pts.filter((_, i) => i % 2 === 0);
        o.edit.shape = pts.map(([x, y]) => { const c = unproject({ x, y }, style); return [+(+c.x).toFixed(3), +(+c.y).toFixed(3)]; });
        o.edit.onChange?.(o.edit.shape);
      }
      renderEdit(); return;
    }
    if (d.vertex != null) { if (moved) o.edit.onChange?.(o.edit.shape); return; }
    if (o.edit && o.edit.mode !== "view") return;
    if (d.spot && moved && d.pos) { o.onMove?.(d.spot, d.pos); return; }
    if (moved) return;
    // після setPointerCapture ціль pointerup — сама карта, тож точка/контур запамʼятовуються в pointerdown
    const spot = e.target.closest(".map__spot") || e.target.closest(".map__shape[data-id]");
    const hit = spot?.dataset.id || d.hit;
    if (hit) { o.onSelect?.(hit); return; }
    if (o.editable && o.onPlace) o.onPlace(toPct(local(e)));
  };
  const onWheel = (e) => { e.preventDefault(); pendingFocus = null; const p = local(e); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, p.x, p.y); };
  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("wheel", onWheel, { passive: false });
  el.addEventListener("dblclick", (e) => {
    const h = e.target.closest(".map__h:not(.mid)");
    if (!h || !o.edit || o.edit.shape.length <= 3) return;
    o.edit.shape.splice(+h.dataset.i, 1); renderEdit(); o.edit.onChange?.(o.edit.shape);
  });
  el.querySelector(".map__tools").addEventListener("click", (e) => {
    const z = e.target.dataset.z; if (z == null) return;
    const r = el.getBoundingClientRect();
    if (z === "0") fit(); else zoomAt(z === "1" ? 1.4 : 1 / 1.4, r.width / 2, r.height / 2);
  });
  let pendingFocus = null, lastSize = "";
  const ro = new ResizeObserver(() => {
    const r = el.getBoundingClientRect(), key = `${Math.round(r.width)}x${Math.round(r.height)}`;
    if (key === lastSize) return;
    lastSize = key; fit();
    if (pendingFocus) api.focus(...pendingFocus);
  });
  ro.observe(el);

  draw(); fit();

  const api = {
    redraw(next = {}) { const restyle = !!next.restyle; o = { ...o, ...next }; draw(); if (restyle) fit(); },
    focus(id, zoom = 3, animate = false) {
      pendingFocus = [id, zoom];
      const s = getDb().spots.find((x) => x.id === id); if (!s) return;
      const r = el.getBoundingClientRect();
      const shape = (o.edit && o.edit.id === id && o.edit.shape?.length >= 3) ? o.edit.shape : hasShape(s) ? s.shape : null;
      if (shape) {
        // вписати контур у вікно з полями
        const pts = shape.map((pt) => project({ x: pt[0], y: pt[1] }, style));
        const xs = pts.map((q) => q.x * 10), ys = pts.map((q) => q.y * 10);
        const bw = Math.max(Math.max(...xs) - Math.min(...xs), 4), bh = Math.max(Math.max(...ys) - Math.min(...ys), 4);
        scale = Math.min(r.width / (bw * 1.6), r.height / (bh * 1.6), base * 32);
        const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
        tx = r.width / 2 - cx * scale; ty = r.height / 2 - cy * scale;
      } else {
        const q = project(s, style);
        scale = base * zoom; tx = r.width / 2 - (q.x / 100) * W * scale; ty = r.height / 2 - (q.y / 100) * H * scale;
      }
      if (animate) { stage.style.transition = "transform .55s cubic-bezier(.2,.7,.2,1)"; setTimeout(() => { stage.style.transition = ""; scheduleTiles(); }, 600); }
      apply();
    },
    fit() { pendingFocus = null; fit(); },
    center() { const r = el.getBoundingClientRect(); return toPct({ x: r.width / 2, y: r.height / 2 }); },
    destroy() { ro.disconnect(); if (tilesRaf) cancelAnimationFrame(tilesRaf); },
  };
  return api;
}
