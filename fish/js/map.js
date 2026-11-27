// Компонент мапи GTA 5: стилі карти (тайли), точки лову, зум/перетягування, ігрові координати.
//
// Координати точок у базі — «канонічні» % (від квадрата карти «Дороги»). Зв'язок з грою задає
// settings.mapCalib (дві опорні точки). Кожен стиль карти має свою лінійну формулу «ігрові X/Y → % сцени»,
// тож точки однаково стоять на будь-якому стилі.
import { getDb, pref } from "./store.js";
import { esc } from "./ui.js";

const W = 1000, H = 1000; // логічний розмір сцени (квадрат), позиції в % від нього

// ---- стилі карти ----
// ext — сторона квадрата сцени в пікселях найдетальнішого рівня (maxZ); тайли починаються з лівого верхнього кута.
// world — «ігрові X/Y → % сцени»: x% = ax·X + bx, y% = ay·Y + by.
export const MAP_STYLES = {
  dark: {
    name: "Темна",
    // Мінікарта GTA 5, відрендерена з файлів гри: векторні дороги/будівлі/береги (levels/gta5/minimap.rpf)
    // поверх морської текстури з глибинами (scaleform_generic.rpf/minimap_sea_*). Рівні 0–6, 2049 тайлів.
    url: "./img/map/gta/{z}_{x}_{y}.jpg", minZ: 2, maxZ: 6, ext: 12288,
    px: { w: 8192, h: 12288 },                   // розмір карти в пікселях рівня 6 (0,90538 px на метр)
    bg: "#384951",
    content: { w: 8192 / 12288, h: 1 },
    // лівий верхній кут карти — X −4151.55, Y 8465.44; x% = (X − X0)·0.90538 / 122.88
    world: { ax: 0.90538 / 122.88, bx: 4151.55 * 0.90538 / 122.88, ay: -0.90538 / 122.88, by: 8465.44 * 0.90538 / 122.88 },
    attr: "Карта: мінікарта GTA 5 (файли гри) · © Rockstar Games",
  },
  road: {
    name: "Дороги",
    url: "./img/map/road/{z}-{x}_{y}.png", minZ: 2, maxZ: 6, ext: 5500,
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
    // підписи лишаються одного розміру незалежно від зуму
    stage.querySelectorAll(".map__spot").forEach((s) => (s.style.transform = `translate(-50%,-50%) scale(${1 / scale})`));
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
    stage.innerHTML = bg + spots.map((s) => {
      const q = project(s, style);
      const size = Math.max(14, (s.r || 4) * 4);
      const label = o.labels ? `<span class="map__label">${esc(s.name)} <b>${s.level}+</b>${o.extra ? o.extra(s) : ""}</span>` : "";
      return `<div class="map__spot ${s.water} ${s.id === o.selected ? "sel" : ""}" data-id="${s.id}" style="left:${q.x}%;top:${q.y}%">
        <span class="map__dot" style="width:${size}px;height:${size}px"></span>${label}</div>`;
    }).join("");
    el.classList.toggle("editing", !!o.editable);
    const attr = el.querySelector(".map__attr");
    attr.classList.toggle("hidden", !style);
    attr.innerHTML = style?.attr || "";
    apply();
  }

  // ---- взаємодія ----
  let drag = null, moved = false;
  const local = (e) => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const toStagePct = (p) => ({ x: ((p.x - tx) / scale / W) * 100, y: ((p.y - ty) / scale / H) * 100 });
  const toPct = (p) => { const q = unproject(toStagePct(p), style); return { x: +(+q.x).toFixed(2), y: +(+q.y).toFixed(2) }; };

  const onDown = (e) => {
    if (e.target.closest(".map__tools") || e.target.closest(".map__attr")) return;
    const spot = e.target.closest(".map__spot");
    pendingFocus = null;
    drag = { p: local(e), tx, ty, spot: o.editable && spot ? spot.dataset.id : null };
    moved = false; el.setPointerCapture(e.pointerId);
  };
  const onMove = (e) => {
    const p = local(e);
    coords.textContent = coordText(toPct(p));
    if (!drag) return;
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
    if (d.spot && moved && d.pos) { o.onMove?.(d.spot, d.pos); return; }
    if (moved) return;
    const spot = e.target.closest(".map__spot");
    if (spot) { o.onSelect?.(spot.dataset.id); return; }
    if (o.editable && o.onPlace) o.onPlace(toPct(local(e)));
  };
  const onWheel = (e) => { e.preventDefault(); pendingFocus = null; const p = local(e); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, p.x, p.y); };
  el.addEventListener("pointerdown", onDown);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("wheel", onWheel, { passive: false });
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
    focus(id, zoom = 3) {
      pendingFocus = [id, zoom];
      const s = getDb().spots.find((x) => x.id === id); if (!s) return;
      const q = project(s, style);
      const r = el.getBoundingClientRect();
      scale = base * zoom; tx = r.width / 2 - (q.x / 100) * W * scale; ty = r.height / 2 - (q.y / 100) * H * scale; apply();
    },
    destroy() { ro.disconnect(); if (tilesRaf) cancelAnimationFrame(tilesRaf); },
  };
  return api;
}
