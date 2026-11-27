// 3D-оснащення вудки: процедурна модель (three.js), яку можна крутити мишкою/пальцем.
// Точки кріплення на моделі — кнопки: вудка, котушка, волосінь, грузило, гачок, наживка.
// openRig3D({ spot, rig, onSave(rig) })
import { getDb, byId } from "./store.js";
import { RIG_SLOTS, RIG_NAMES, rigItem, spotStats } from "./calc.js";
import { esc, money, num } from "./ui.js";

const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js";
const SLOT_ICONS = { rod: "🎣", reel: "⚙️", line: "🧵", hook: "🪝", weight: "⚓", bait: "🪱" };
// чого не вистачає — у порядку збирання
const NEED = ["rod", "reel", "line", "hook", "bait"];

let THREE = null;

const tier = (it) => (!it ? 0 : (it.level || 1) <= 3 ? 0 : (it.level || 1) <= 8 ? 1 : 2);

export async function openRig3D({ spot, rig: start, onSave }) {
  const db = getDb();
  let rig = { ...(start || {}) };
  let focus = null; // слот, для якого відкрито вибір

  const root = document.createElement("div");
  root.className = "rig3d";
  root.innerHTML = `<div class="rig3d__stage"><canvas></canvas><div class="rig3d__spots"></div>
      <div class="rig3d__loading">Завантаження 3D…</div></div>
    <div class="rig3d__top">
      <div class="rig3d__card rig3d__catch" id="r3catch"></div>
      <div class="rig3d__card rig3d__info" id="r3info"></div>
    </div>
    <div class="rig3d__picker hidden" id="r3pick"></div>
    <div class="rig3d__bar" id="r3bar"></div>
    <button class="rig3d__close" id="r3close" title="Закрити (Esc)">✕</button>
    <div class="rig3d__help">Тягніть — обертати · коліщатко — масштаб · натисніть на деталь, щоб змінити</div>`;
  document.body.appendChild(root);
  document.body.style.overflow = "hidden";

  const close = (save) => {
    if (save) onSave?.({ ...rig });
    cancelAnimationFrame(raf); ro.disconnect(); renderer?.dispose();
    document.removeEventListener("keydown", onKey);
    document.body.style.overflow = ""; root.remove();
  };
  const onKey = (e) => { if (e.key === "Escape") { if (focus) { focus = null; panels(); } else close(true); } };
  document.addEventListener("keydown", onKey);
  root.querySelector("#r3close").onclick = () => close(true);

  // ---------- 3D ----------
  let renderer, scene, camera, group, raf = 0;
  const anchors = {}; // слот → THREE.Vector3 (локальні координати групи)
  const canvas = root.querySelector("canvas");
  const stage = root.querySelector(".rig3d__stage");
  let rotY = -0.35, rotX = 0.18, dist = 13, tRotY = rotY, tRotX = rotX, tDist = dist;

  try {
    THREE = THREE || (await import(THREE_URL));
  } catch {
    root.querySelector(".rig3d__loading").textContent = "Не вдалося завантажити 3D. Перевірте інтернет і спробуйте ще раз.";
    panels();
    return;
  }
  root.querySelector(".rig3d__loading").remove();

  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0b1016, 18, 34);
  camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight(0xbcd8ff, 0x1a1208, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(4, 8, 6); scene.add(key);
  const rim = new THREE.DirectionalLight(0xff5a6a, 1.4); rim.position.set(-6, 2, -6); scene.add(rim);
  const fill = new THREE.DirectionalLight(0x6fb6ff, 0.8); fill.position.set(-3, -4, 5); scene.add(fill);
  // відблиск «води» під вудкою
  const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshBasicMaterial({ color: 0x0f2a3a, transparent: true, opacity: 0.35 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -3.6; scene.add(floor);

  group = new THREE.Group(); scene.add(group);

  const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.2, ...o });
  const ROD_X0 = -5, ROD_X1 = 5;
  const blankR = (x, rod) => { const t = (x - ROD_X0) / (ROD_X1 - ROD_X0); const base = 0.085 + (rod?.power || 1) * 0.008; return base * (1 - t) + 0.016 * t; };
  const cyl = (r0, r1, len, mat, seg = 24) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, seg), mat); m.rotation.z = -Math.PI / 2; return m; };
  const GUIDES = [-2.3, -0.7, 0.8, 2.2, 3.4, 4.35];

  function build() {
    group.clear();
    const rod = rigItem("rod", rig.rod), reel = rigItem("reel", rig.reel), line = rigItem("line", rig.line);
    const hook = rigItem("hook", rig.hook), weight = rigItem("weight", rig.weight), bait = rigItem("bait", rig.bait);
    const rt = tier(rod);
    const blankCol = rod ? [0x1b2433, 0x2f3d24, 0x161616][rt] : 0x3a3f47;
    const accent = [0x4c8dff, 0x8bc34a, 0xe0182d][rt];

    // бланк (сегментами — щоб тоншав до кінчика)
    const blankMat = M(blankCol, { roughness: rod ? 0.32 : 0.7, metalness: rod ? 0.35 : 0.05, transparent: !rod, opacity: rod ? 1 : 0.45 });
    const segs = 14;
    for (let i = 0; i < segs; i++) {
      const a = -3.0 + (i * (ROD_X1 + 3.0)) / segs, b = -3.0 + ((i + 1) * (ROD_X1 + 3.0)) / segs;
      const s = cyl(blankR(a, rod), blankR(b, rod), b - a + 0.002, blankMat); s.position.x = (a + b) / 2; group.add(s);
    }
    // рукоять (корок/EVA), котушкотримач, передня ручка, торець
    const grip = cyl(0.13, 0.12, 1.5, M(rod ? (rt === 1 ? 0xb08a5a : 0x222222) : 0x555555, { roughness: 0.9, metalness: 0 })); grip.position.x = -4.25; group.add(grip);
    const butt = cyl(0.135, 0.135, 0.12, M(0x111111, { metalness: 0.6 })); butt.position.x = -5.03; group.add(butt);
    const seat = cyl(0.1, 0.1, 0.8, M(rod ? 0x8a8f99 : 0x666666, { metalness: 0.85, roughness: 0.25 })); seat.position.x = -3.1; group.add(seat);
    const ring = cyl(0.115, 0.115, 0.08, M(accent, { metalness: 0.7, roughness: 0.3 })); ring.position.x = -2.68; group.add(ring);
    const fore = cyl(0.11, 0.095, 0.5, M(rod ? (rt === 1 ? 0xb08a5a : 0x222222) : 0x555555, { roughness: 0.9, metalness: 0 })); fore.position.x = -2.4; group.add(fore);
    // обмотки й кільця
    const guidePts = [];
    GUIDES.forEach((gx, i) => {
      const r = blankR(gx, rod), h = 0.34 - i * 0.045, rr = 0.16 - i * 0.022;
      const wrap = cyl(r + 0.012, r + 0.012, 0.14, M(accent, { metalness: 0.4 })); wrap.position.x = gx; group.add(wrap);
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, h, 8), M(0xb9c0c9, { metalness: 0.95, roughness: 0.2 }));
      stalk.position.set(gx, r + h / 2, 0); group.add(stalk);
      const torus = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.018, 10, 28), M(0xd9dde3, { metalness: 1, roughness: 0.15 }));
      torus.position.set(gx, r + h + rr, 0); torus.rotation.y = Math.PI / 2; group.add(torus);
      guidePts.push(new THREE.Vector3(gx, r + h + rr * 0.6, 0));
    });
    const tipTop = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.012, 8, 16), M(0xd9dde3, { metalness: 1, roughness: 0.15 }));
    tipTop.position.set(ROD_X1 + 0.03, 0.02, 0); tipTop.rotation.y = Math.PI / 2; group.add(tipTop);
    anchors.rod = new THREE.Vector3(-4.3, 0.18, 0);

    // котушка
    const reelPos = new THREE.Vector3(-3.1, -0.62, 0);
    anchors.reel = reelPos.clone().add(new THREE.Vector3(0, -0.05, 0.45));
    if (reel) {
      const t = tier(reel), body = [0x8f969f, 0x2f6fd6, 0xc9a24a][t];
      const g = new THREE.Group(); g.position.copy(reelPos);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.42, 0.06), M(body, { metalness: 0.7, roughness: 0.3 })); foot.position.y = 0.3; g.add(foot);
      const housing = new THREE.Mesh(new THREE.SphereGeometry(0.3, 24, 16), M(body, { metalness: 0.75, roughness: 0.28 })); housing.scale.set(1.2, 1, 0.9); g.add(housing);
      const spool = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.42, 32), M(0xd0d4da, { metalness: 0.9, roughness: 0.2 }));
      spool.rotation.z = -Math.PI / 2; spool.position.x = 0.48; g.add(spool);
      if (line) { const lt = tier(line); const wound = new THREE.Mesh(new THREE.CylinderGeometry(0.235, 0.255, 0.3, 32), M([0x9fd3ff, 0x5fb7e6, 0xc6e83a][lt], { roughness: 0.6, metalness: 0 })); wound.rotation.z = -Math.PI / 2; wound.position.x = 0.48; g.add(wound); }
      const bail = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.015, 8, 32, Math.PI), M(0xe8eaee, { metalness: 1, roughness: 0.1 })); bail.position.x = 0.48; bail.rotation.y = Math.PI / 2; g.add(bail);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.5), M(0x22252a, { metalness: 0.6 })); arm.position.set(0, -0.05, 0.38); g.add(arm);
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.18, 16), M(accent, { roughness: 0.5 })); knob.rotation.x = Math.PI / 2; knob.position.set(0, -0.05, 0.68); g.add(knob);
      group.add(g);
      group.userData.knob = arm;
    }

    // волосінь: котушка → кільця → кінчик → вниз
    const tip = new THREE.Vector3(ROD_X1 + 0.03, 0.02, 0);
    const hang = new THREE.Vector3(ROD_X1 + 0.03, -1.55, 0);
    anchors.line = reel ? reelPos.clone().add(new THREE.Vector3(0.48, 0.3, 0)) : new THREE.Vector3(-1.5, 0.35, 0);
    if (line && reel) {
      const lt = tier(line), col = [0xcfe9ff, 0x7cc7ff, 0xd4ff3a][lt];
      const pts = [reelPos.clone().add(new THREE.Vector3(0.48, 0.25, 0)), ...guidePts, tip];
      const curve = new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.05);
      const lm = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9 });
      group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 120, 0.008 + lt * 0.003, 6, false), lm));
      const down = new THREE.LineCurve3(tip, hang);
      group.add(new THREE.Mesh(new THREE.TubeGeometry(down, 8, 0.008 + lt * 0.003, 6, false), lm));
    }
    const hasLine = !!(line && reel);
    // грузило
    const wPos = new THREE.Vector3(ROD_X1 + 0.03, -1.7, 0);
    anchors.weight = wPos.clone().add(new THREE.Vector3(0.75, 0.05, 0));
    if (weight && hasLine) {
      const t = tier(weight), s = (0.09 + t * 0.045) * 1.7;
      const w = new THREE.Mesh(new THREE.SphereGeometry(s, 20, 14), M(0x6d727a, { metalness: 0.8, roughness: 0.45 }));
      w.scale.set(1, 1.7, 1); w.position.copy(wPos); group.add(w);
      const sw = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.008, 6, 12), M(0xd9dde3, { metalness: 1 })); sw.position.set(wPos.x, wPos.y + s * 1.7 + 0.02, 0); group.add(sw);
    }
    // повідець до гачка
    const hPos = new THREE.Vector3(ROD_X1 + 0.03, -2.75, 0);
    if (hasLine && (hook || bait)) {
      const lm = new THREE.MeshBasicMaterial({ color: 0xcfe9ff, transparent: true, opacity: 0.8 });
      group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(wPos, hPos.clone().add(new THREE.Vector3(0, 0.38, 0))), 6, 0.006, 5, false), lm));
    }
    // гачок
    anchors.hook = hPos.clone().add(new THREE.Vector3(-0.95, 0.1, 0));
    if (hook && hasLine) {
      const t = tier(hook), sc = (0.7 + t * 0.35) * 2.2;
      const hg = new THREE.Group(); hg.position.copy(hPos); hg.scale.setScalar(sc);
      const steel = M(0xc7ccd3, { metalness: 1, roughness: 0.18 });
      const shank = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 8), steel); shank.position.y = 0.0; hg.add(shank);
      const eye = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.009, 6, 12), steel); eye.position.y = 0.17; hg.add(eye);
      const bend = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.012, 8, 20, Math.PI * 1.15), steel); bend.position.set(0.08, -0.15, 0); bend.rotation.z = Math.PI; hg.add(bend);
      const point = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.07, 6), steel); point.position.set(0.17, -0.11, 0); hg.add(point);
      group.add(hg);
    }
    // наживка
    anchors.bait = hPos.clone().add(new THREE.Vector3(0.95, -0.45, 0));
    if (bait && hasLine) group.add(baitMesh(bait.id, hPos));
  }

  function baitMesh(id, at) {
    const g = new THREE.Group(); g.position.copy(at).add(new THREE.Vector3(0.18, -0.38, 0)); g.scale.setScalar(2.2);
    const add = (m) => (g.add(m), m);
    if (id === "worm" || id === "mealworm") {
      const col = id === "worm" ? 0xc8645f : 0xd9b26a;
      const pts = []; for (let i = 0; i <= 14; i++) pts.push(new THREE.Vector3(Math.sin(i * 0.9) * 0.09, -i * 0.035 + 0.2, Math.cos(i * 0.7) * 0.05));
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, id === "worm" ? 0.028 : 0.022, 10, false), M(col, { roughness: 0.55, metalness: 0 })));
    } else if (id === "bread") {
      const b = add(new THREE.Mesh(new THREE.DodecahedronGeometry(0.11, 1), M(0xf1dfb2, { roughness: 1, metalness: 0 }))); b.scale.set(1.1, 0.8, 0.9);
    } else if (id === "corn") {
      for (let i = 0; i < 3; i++) { const k = add(new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), M(0xf5c21b, { roughness: 0.4, metalness: 0 }))); k.position.set(0, 0.05 - i * 0.09, 0); k.scale.set(1, 0.8, 0.9); }
    } else if (id === "shrimp") {
      const pts = []; for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI * 1.1; pts.push(new THREE.Vector3(Math.cos(a) * 0.12, Math.sin(a) * 0.12, 0)); }
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.035, 10, false), M(0xff8a65, { roughness: 0.45, metalness: 0 })));
    } else if (id === "squidbait") {
      const s = add(new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.26, 12), M(0xf3e6f0, { roughness: 0.35, metalness: 0.05, transparent: true, opacity: 0.92 }))); s.rotation.z = Math.PI;
      for (let i = 0; i < 5; i++) { const t = add(new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.16, 6), M(0xf0d5e6))); t.position.set(Math.cos(i * 1.25) * 0.04, -0.2, Math.sin(i * 1.25) * 0.04); }
    } else if (id === "lure") {
      const s = add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 20, 12), M(0xe8e8ea, { metalness: 1, roughness: 0.08 }))); s.scale.set(0.55, 1.4, 0.18);
      const r = add(new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), M(0xe0182d, { metalness: 0.3 }))); r.position.set(0, 0.08, 0.025);
    } else {
      add(new THREE.Mesh(new THREE.SphereGeometry(0.08, 16, 12), M(0xa46bff, { roughness: 0.5 })));
    }
    return g;
  }

  // ---------- керування камерою ----------
  let drag = null;
  canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, ry: tRotY, rx: tRotX }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    if (!drag) return;
    tRotY = drag.ry + (e.clientX - drag.x) * 0.008;
    tRotX = Math.max(-0.9, Math.min(1.1, drag.rx + (e.clientY - drag.y) * 0.006));
  });
  canvas.addEventListener("pointerup", () => (drag = null));
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); tDist = Math.max(6, Math.min(22, tDist * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });

  const spotsEl = root.querySelector(".rig3d__spots");
  function resize() {
    const r = stage.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / Math.max(r.height, 1);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(stage);

  const v = new THREE.Vector3();
  const clock = new THREE.Clock();
  function frame() {
    raf = requestAnimationFrame(frame);
    const t = clock.getElapsedTime();
    rotY += (tRotY - rotY) * 0.12; rotX += (tRotX - rotX) * 0.12; dist += (tDist - dist) * 0.12;
    if (!drag) tRotY += 0.0008; // легке самообертання
    const fitDist = dist * (camera.aspect < 1 ? Math.max(1, 0.62 / camera.aspect) : Math.max(1, 1.5 / camera.aspect));
    camera.position.set(Math.sin(rotY) * Math.cos(rotX) * fitDist, Math.sin(rotX) * fitDist - 0.4, Math.cos(rotY) * Math.cos(rotX) * fitDist);
    camera.lookAt(0, -0.7, 0);
    group.position.y = Math.sin(t * 1.2) * 0.04;
    if (group.userData.knob) group.userData.knob.rotation.x = t * 0.6;
    renderer.render(scene, camera);
    // кнопки-точки кріплення
    const r = stage.getBoundingClientRect();
    for (const k of RIG_SLOTS) {
      const btn = spotsEl.querySelector(`[data-s="${k}"]`); if (!btn || !anchors[k]) continue;
      v.copy(anchors[k]); group.localToWorld(v); v.project(camera);
      const hidden = v.z > 1;
      btn.style.transform = `translate(${((v.x + 1) / 2) * r.width}px, ${((1 - v.y) / 2) * r.height}px) translate(-50%,-50%)`;
      btn.style.opacity = hidden ? 0 : 1;
    }
  }

  // ---------- панелі ----------
  function hotspots() {
    spotsEl.innerHTML = RIG_SLOTS.map((k) => {
      const it = rigItem(k, rig[k]);
      const blocked = (k === "hook" || k === "weight" || k === "bait") && !(rig.line && rig.reel);
      return `<button class="r3spot ${it ? "on" : ""} ${focus === k ? "focus" : ""} ${blocked ? "blocked" : ""}" data-s="${k}" title="${RIG_NAMES[k]}">
        <span class="r3spot__i">${it && k === "bait" ? esc(it.icon || SLOT_ICONS.bait) : SLOT_ICONS[k]}</span>
        <span class="r3spot__t"><small>${RIG_NAMES[k]}</small><b>${esc(it ? it.name : "+ додати")}</b></span></button>`;
    }).join("");
    spotsEl.querySelectorAll("[data-s]").forEach((b) => b.onclick = (e) => { e.stopPropagation(); focus = focus === b.dataset.s ? null : b.dataset.s; panels(); });
  }

  function panels() {
    hotspots();
    // можливий улов
    const st = spotStats(spot.id);
    const baitId = rig.bait;
    const known = st.mix.map((m) => {
      const f = byId("fish", m.id); if (!f) return null;
      const onBait = baitId ? (m.baits?.get(baitId) || 0) : 0;
      return { f, share: m.share, onBait, qty: m.qty };
    }).filter(Boolean);
    let list, note;
    if (known.length && (!baitId || known.some((x) => x.onBait))) {
      list = known.map((x) => ({ f: x.f, pct: baitId ? Math.round((x.onBait / x.qty) * 100) : Math.round(x.share), dim: baitId && !x.onBait }))
        .sort((a, b) => b.pct - a.pct);
      note = baitId ? `частка улову на «${esc(rigItem("bait", baitId)?.name || "")}» за записами` : "частка в улові на цій водоймі";
    } else {
      list = db.fish.filter((f) => f.water === spot.water && (!baitId || (f.baits || []).includes(baitId))).sort((a, b) => a.level - b.level).slice(0, 6).map((f) => ({ f, pct: null }));
      note = known.length ? "на цю наживку тут ще не ловили — за довідником" : "записів тут ще немає — за довідником";
    }
    root.querySelector("#r3catch").innerHTML = `<div class="r3h">🐟 Можливий улов <small>${note}</small></div>
      <div class="r3fish">${list.slice(0, 6).map((x) => `<div class="${x.dim ? "dim" : ""}"><span class="r3fish__i">${esc(x.f.icon || "🐟")}</span>${x.pct != null ? `<em>${x.pct}%</em>` : ""}<b>${esc(x.f.name)}</b></div>`).join("") || `<div class="dim">—</div>`}</div>`;

    // характеристики
    const parts = RIG_SLOTS.map((k) => [k, rigItem(k, rig[k])]);
    const powers = ["rod", "reel", "line", "hook"].map((k) => rigItem(k, rig[k])?.power || 0);
    const weak = Math.min(...powers);
    const cost = parts.reduce((a, [, it]) => a + (it?.price || 0), 0);
    const rodIt = rigItem("rod", rig.rod);
    root.querySelector("#r3info").innerHTML = `<div class="r3h">${esc(rodIt ? rodIt.name : "Вудка не обрана")} <small>${esc(spot.name)}</small></div>
      ${parts.map(([k, it]) => `<div class="r3stat"><span>${RIG_NAMES[k]}</span><b>${it ? esc(it.name) : "—"}</b>${k !== "bait" && k !== "weight" ? `<i class="r3pw">${[1, 2, 3, 4, 5].map((n) => `<u class="${it && it.power >= n ? "on" : ""}"></u>`).join("")}</i>` : ""}</div>`).join("")}
      <div class="r3stat r3weak"><span>⚡ Слабка ланка</span><b>${weak ? "сила " + weak : "—"}</b></div>
      <div class="r3stat"><span>Вартість</span><b>${money(cost)}</b></div>`;

    // вибір деталі
    const pick = root.querySelector("#r3pick");
    if (focus) {
      const items = focus === "bait" ? db.baits : db.gear.filter((g) => g.type === focus).sort((a, b) => a.level - b.level);
      const used = st.byBait && focus === "bait" ? Object.fromEntries(st.byBait.map((b) => [b.id, b.qty])) : focus === "rod" ? Object.fromEntries(st.byRod.map((b) => [b.id, b.qty])) : {};
      pick.classList.remove("hidden");
      pick.innerHTML = `<div class="r3h">${SLOT_ICONS[focus]} ${RIG_NAMES[focus]} <button class="btn btn--sm btn--ghost" id="r3pclose">✕</button></div>
        <div class="r3items">${items.map((x) => `<button class="r3item ${rig[focus] === x.id ? "on" : ""}" data-id="${x.id}">
          <span class="r3item__i">${esc(focus === "bait" ? x.icon || "🪱" : SLOT_ICONS[focus])}</span>
          <span class="sp"><b>${esc(x.name)}</b><small>${x.level ? x.level + " рів. · " : ""}${money(x.price)}${x.power ? " · сила " + x.power : ""}${used[x.id] ? ` · тут зловили ${num(used[x.id])}` : ""}</small></span></button>`).join("")}
          ${rig[focus] ? `<button class="r3item r3item--off" data-id="">Зняти</button>` : ""}</div>`;
      pick.querySelector("#r3pclose").onclick = () => { focus = null; panels(); };
      pick.querySelectorAll("[data-id]").forEach((b) => b.onclick = () => {
        if (b.dataset.id) rig[focus] = b.dataset.id; else delete rig[focus];
        const next = NEED.find((k) => !rig[k]);
        focus = null; build(); panels();
        if (next && b.dataset.id) { focus = next; panels(); }
      });
    } else pick.classList.add("hidden");

    // статус
    const missing = NEED.filter((k) => !rig[k]);
    root.querySelector("#r3bar").innerHTML = missing.length
      ? `<span class="r3bar__i">🔧</span><div class="sp"><b>Прикріпіть ще: ${missing.map((k) => RIG_NAMES[k].toLowerCase()).join(", ")}</b><small>Натисніть на точку на вудці, щоб обрати деталь</small></div><button class="btn" id="r3done">Готово</button>`
      : `<span class="r3bar__i ok">✓</span><div class="sp"><b>Снасть готова — можна рибалити</b><small>Ця снасть записуватиметься в кожен улов на «${esc(spot.name)}»</small></div><button class="btn btn--red" id="r3done">Рибалити →</button>`;
    root.querySelector("#r3done").onclick = () => close(true);
  }

  build(); panels(); resize();
  if (camera.aspect < 1) { rotY = tRotY = -1.15; rotX = tRotX = 0.32; } // на телефоні — вудка по діагоналі вглиб
  frame();
  if (!rig.rod) { focus = "rod"; panels(); }
}
