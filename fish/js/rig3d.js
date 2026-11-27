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
  let rotY = -0.35, rotX = 0.18, dist = 13, tRotY = rotY, tRotX = rotX, zoom = 1;
  // наскільки близько підлітати до деталі
  const FOCUS_DIST = { rod: 13, reel: 2.4, line: 7, weight: 1.6, hook: 1.3, bait: 1.3 };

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
  floor.rotation.x = -Math.PI / 2; floor.position.y = -2.9; scene.add(floor);

  group = new THREE.Group(); scene.add(group);

  // ---------- модель ----------
  // Масштаб: 1 одиниця ≈ 24 см (вудка ~2,4 м від торця до кінчика).
  const ROD_X0 = -5, ROD_X1 = 5;
  // легкий прогин бланка до кінчика (від ваги оснастки)
  const droop = (x) => (x <= -2.6 ? 0 : -0.34 * Math.pow((x + 2.6) / (ROD_X1 + 2.6), 2.3));
  const blankR = (x, rod) => {
    const t = Math.max(0, (x + 2.6) / (ROD_X1 + 2.6));
    const butt = 0.034 + (rod?.power || 1) * 0.004;   // ~8–10 мм діаметр біля рукояті
    return butt * Math.pow(1 - t, 1.25) + 0.0055 * t;   // ~2,5 мм на кінчику
  };
  const M = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.2, ...o });
  // циліндр між двома точками
  const seg = (a, b, ra, rb, mat, n = 20) => {
    const d = new THREE.Vector3().subVectors(b, a), len = d.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rb, ra, len, n), mat);
    m.position.copy(a).addScaledVector(d, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
  };
  const P = (x, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  // кільця: стартове велике, далі дрібнішають і густішають до кінчика
  const GUIDES = [-1.75, -0.35, 0.85, 1.9, 2.8, 3.55, 4.15, 4.62];
  const centers = {}; // центри деталей — куди наближати камеру

  function build() {
    group.clear();
    const rod = rigItem("rod", rig.rod), reel = rigItem("reel", rig.reel), line = rigItem("line", rig.line);
    const hook = rigItem("hook", rig.hook), weight = rigItem("weight", rig.weight), bait = rigItem("bait", rig.bait);
    const rt = tier(rod);
    const blankCol = rod ? [0x20262f, 0x23301f, 0x131313][rt] : 0x3a3f47;
    const wrapCol = [0x2f6fd6, 0x7fae3e, 0xc0142a][rt];
    const steel = M(0xc9ced6, { metalness: 1, roughness: 0.16 });
    const insert = M(0x1d1f23, { metalness: 0.4, roughness: 0.25 });      // керамічна вставка кільця
    const blankMat = M(blankCol, { roughness: rod ? 0.28 : 0.7, metalness: rod ? 0.4 : 0.05, transparent: !rod, opacity: rod ? 1 : 0.45 });

    // бланк — сегментами вздовж кривої прогину
    const N = 40, x0 = -2.95;
    for (let i = 0; i < N; i++) {
      const a = x0 + (i * (ROD_X1 - x0)) / N, b = x0 + ((i + 1) * (ROD_X1 - x0)) / N;
      group.add(seg(P(a, droop(a)), P(b, droop(b)), blankR(a, rod), blankR(b, rod), blankMat, 14));
    }
    // рукоять: розділений корок/EVA, котушкотримач з гайками, торець
    const gripMat = M(rod ? (rt === 1 ? 0xb48d5c : 0x1c1c1c) : 0x555555, { roughness: 0.95, metalness: 0 });
    const metal = M(rod ? 0x7d838c : 0x666666, { metalness: 0.85, roughness: 0.25 });
    group.add(seg(P(-5.0), P(-4.55), 0.06, 0.058, gripMat));               // нижня ручка
    group.add(seg(P(-5.04), P(-5.0), 0.062, 0.062, M(0x0e0e0e, { metalness: 0.5 })));  // торець
    group.add(seg(P(-4.55), P(-4.25), 0.03, 0.03, blankMat));               // проміжок (видно бланк)
    group.add(seg(P(-4.25), P(-3.62), 0.058, 0.052, gripMat));              // верхня ручка
    group.add(seg(P(-3.62), P(-3.5), 0.05, 0.05, metal));                  // гайка
    group.add(seg(P(-3.5), P(-3.0), 0.042, 0.042, metal));                 // котушкотримач
    group.add(seg(P(-3.0), P(-2.92), 0.05, 0.047, metal));                 // гайка
    group.add(seg(P(-2.92), P(-2.86), 0.046, 0.04, M(wrapCol, { metalness: 0.6, roughness: 0.3 }))); // декор-кільце
    centers.rod = P(0, 0, 0);
    anchors.rod = P(-4.0, 0.16, 0);

    // кільця висять ЗНИЗУ бланка (з того ж боку, що й котушка)
    const guidePts = [];
    GUIDES.forEach((gx, i) => {
      const k = i / (GUIDES.length - 1);
      const r = blankR(gx, rod), y0 = droop(gx);
      const rr = 0.075 * (1 - k) + 0.022 * k;          // радіус кільця: ~18 мм → ~5 мм
      const h = 0.25 * (1 - k) + 0.05 * k;             // висота ніжки
      const cy = y0 - r - h - rr;
      group.add(seg(P(gx - 0.05, y0 - r * 0.9), P(gx + 0.05, y0 - r * 0.9), r + 0.004, r + 0.004, M(wrapCol, { metalness: 0.3, roughness: 0.4 }), 12)); // обмотка
      group.add(seg(P(gx - 0.03, y0 - r), P(gx, cy + rr), 0.006, 0.005, steel, 6));   // ніжка-рамка
      group.add(seg(P(gx + 0.03, y0 - r), P(gx, cy + rr), 0.006, 0.005, steel, 6));
      const frame = new THREE.Mesh(new THREE.TorusGeometry(rr, 0.006 + rr * 0.06, 8, 32), steel);
      frame.position.set(gx, cy, 0); frame.rotation.y = Math.PI / 2; group.add(frame);
      const ins = new THREE.Mesh(new THREE.TorusGeometry(rr * 0.86, rr * 0.08, 8, 32), insert);
      ins.position.set(gx, cy, 0); ins.rotation.y = Math.PI / 2; group.add(ins);
      guidePts.push(P(gx, cy, 0));
    });
    // тюльпан на кінчику
    const tipY = droop(ROD_X1);
    const tipRing = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.005, 6, 16), steel);
    tipRing.position.set(ROD_X1 + 0.03, tipY - 0.012, 0); tipRing.rotation.y = Math.PI / 2; group.add(tipRing);
    const tip = P(ROD_X1 + 0.03, tipY - 0.012, 0);

    // ---- безінерційна котушка (під котушкотримачем) ----
    const reelY = -0.5;
    const spoolFront = P(-2.98, reelY, 0);
    centers.reel = P(-3.2, reelY + 0.1, 0);
    anchors.reel = P(-3.35, reelY - 0.25, 0.1);
    if (reel) {
      const t = tier(reel), bodyCol = [0x4a4e54, 0x33373d, 0x2a2c30][t], accentCol = [0x9aa1aa, 0x2f6fd6, 0xc9a24a][t];
      const body = M(bodyCol, { metalness: 0.8, roughness: 0.38 }), dark = M(0x15171a, { metalness: 0.5, roughness: 0.4 }), acc = M(accentCol, { metalness: 0.9, roughness: 0.25 });
      const g = new THREE.Group(); group.add(g);
      g.add(seg(P(-3.32, -0.044), P(-3.32, reelY + 0.16), 0.022, 0.03, body, 10));          // ніжка
      g.add(seg(P(-3.45, -0.05), P(-3.15, -0.05), 0.012, 0.012, body, 8));                  // лапка
      const housing = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 18), body);        // корпус
      housing.scale.set(1.25, 1, 0.8); housing.position.set(-3.36, reelY, 0); g.add(housing);
      g.add(seg(P(-3.26, reelY), P(-3.12, reelY), 0.1, 0.12, dark, 28));                    // ротор
      g.add(seg(P(-3.12, reelY), P(-3.08, reelY), 0.12, 0.085, dark, 28));
      g.add(seg(P(-3.2, reelY), P(-3.17, reelY), 0.113, 0.115, acc, 28));                     // кольорова смуга ротора
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 20), acc); cap.rotation.x = Math.PI / 2; cap.position.set(-3.38, reelY, 0.108); g.add(cap);
      g.add(seg(P(-3.1, reelY), P(-2.96, reelY), 0.075, 0.08, M(0xd4d8de, { metalness: 0.95, roughness: 0.15 }), 32)); // шпуля
      g.add(seg(P(-2.965, reelY), P(-2.95, reelY), 0.085, 0.085, M(0xd4d8de, { metalness: 0.95, roughness: 0.15 }), 32)); // губа шпулі
      if (line) {
        const lt = tier(line);
        g.add(seg(P(-3.08, reelY), P(-2.975, reelY), 0.071, 0.075, M([0xbfe3ff, 0x63b4e8, 0xb8e02c][lt], { roughness: 0.65, metalness: 0 }), 32)); // намотана волосінь
      }
      const bail = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.005, 6, 32, Math.PI), M(0xe6e9ee, { metalness: 1, roughness: 0.1 }));
      bail.position.set(-3.1, reelY, 0); bail.rotation.set(0, Math.PI / 2, Math.PI * 0.15); g.add(bail);   // дужка
      // ручка з кривошипом
      const crank = new THREE.Group(); crank.position.set(-3.38, reelY, 0.11); g.add(crank);
      crank.add(seg(P(0, 0, 0), P(0, 0, 0.06), 0.02, 0.02, body, 12));
      const arm = seg(P(0, 0, 0.06), P(0, -0.17, 0.08), 0.012, 0.01, body, 8); crank.add(arm);
      crank.add(seg(P(0, -0.17, 0.08), P(0, -0.17, 0.15), 0.025, 0.022, M(wrapCol, { roughness: 0.55 }), 14));  // ручка
      group.userData.knob = crank;
    }
    anchors.line = reel ? P(-2.9, reelY + 0.14, 0) : P(-1.7, -0.3, 0);
    centers.line = P(-1.0, -0.3, 0);

    // ---- волосінь: шпуля → кільця → тюльпан → вниз ----
    const hasLine = !!(line && reel);
    const sinkY = -1.75, hookY = -2.35;
    const lt = tier(line), lineCol = [0xd9efff, 0x8fd0ff, 0xd8ff3a][lt], lineR = 0.0035 + lt * 0.0012;
    const lm = new THREE.MeshBasicMaterial({ color: lineCol, transparent: true, opacity: 0.85 });
    if (hasLine) {
      const pts = [P(-2.95, reelY + 0.075, 0), ...guidePts, tip];
      group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.0), 160, lineR, 5, false), lm));
      group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(tip, P(ROD_X1 + 0.03, sinkY + 0.06, 0)), 4, lineR, 5, false), lm));
    }
    // грузило (ковзне, справжній розмір: ~1,2–2,5 см)
    const wPos = P(ROD_X1 + 0.03, sinkY, 0);
    centers.weight = wPos.clone();
    anchors.weight = wPos.clone().add(P(0.5, 0.05, 0));
    if (weight && hasLine) {
      const t = tier(weight), s = [0.026, 0.038, 0.052][t];
      const w = new THREE.Mesh(new THREE.SphereGeometry(s, 20, 14), M(0x74797f, { metalness: 0.65, roughness: 0.55 }));
      w.scale.set(1, 1.55, 1); w.position.copy(wPos); group.add(w);
      const sw = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.003, 6, 12), steel); sw.position.set(wPos.x, wPos.y + s * 1.55 + 0.012, 0); group.add(sw);
    }
    // повідець і вертлюг
    const hPos = P(ROD_X1 + 0.03, hookY, 0);
    if (hasLine && (hook || bait)) {
      const lead = new THREE.MeshBasicMaterial({ color: 0xe6f4ff, transparent: true, opacity: 0.7 });
      group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(P(wPos.x, sinkY - 0.06, 0), P(hPos.x, hookY + 0.07, 0)), 4, 0.0025, 5, false), lead));
    }
    // гачок (#16 ≈ 1 см, #2 ≈ 3 см)
    centers.hook = hPos.clone();
    anchors.hook = hPos.clone().add(P(-0.52, 0.0, 0));
    if (hook && hasLine) {
      const t = tier(hook), sc = [0.16, 0.24, 0.34][t];
      const hg = new THREE.Group(); hg.position.copy(hPos); hg.scale.setScalar(sc); group.add(hg);
      const hs = M(0xbfc5cc, { metalness: 1, roughness: 0.2 });
      hg.add(seg(P(0, 0.2), P(0, -0.12), 0.012, 0.012, hs, 8));                         // цівка
      const eye = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.01, 6, 14), hs); eye.position.y = 0.23; hg.add(eye); // вушко
      const bend = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.012, 8, 24, Math.PI * 1.05), hs);
      bend.position.set(0.075, -0.12, 0); bend.rotation.z = Math.PI; hg.add(bend);       // загин
      hg.add(seg(P(0.15, -0.12), P(0.15, 0.0), 0.012, 0.009, hs, 8));                  // жало
      const barb = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.05, 6), hs); barb.position.set(0.14, -0.02, 0); barb.rotation.z = 0.5; hg.add(barb);
    }
    // наживка
    centers.bait = hPos.clone().add(P(0, -0.04, 0));
    anchors.bait = hPos.clone().add(P(0.5, -0.2, 0));
    if (bait && hasLine) group.add(baitMesh(bait.id, hPos));
  }

  function baitMesh(id, at) {
    const g = new THREE.Group(); g.position.copy(at).add(P(0.012, -0.03, 0)); g.scale.setScalar(0.32);
    const add = (m) => (g.add(m), m);
    if (id === "worm" || id === "mealworm") {
      const col = id === "worm" ? 0xb85a55 : 0xd5ad66;
      const pts = []; for (let i = 0; i <= 16; i++) pts.push(P(Math.sin(i * 0.8) * 0.08, 0.15 - i * 0.03, Math.cos(i * 0.6) * 0.04));
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, id === "worm" ? 0.026 : 0.02, 10, false), M(col, { roughness: 0.5, metalness: 0 })));
    } else if (id === "bread") {
      const b = add(new THREE.Mesh(new THREE.DodecahedronGeometry(0.1, 1), M(0xf0dfb4, { roughness: 1, metalness: 0 }))); b.scale.set(1.1, 0.85, 0.9);
    } else if (id === "corn") {
      for (let i = 0; i < 3; i++) { const k = add(new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 10), M(0xf2be1a, { roughness: 0.35, metalness: 0 }))); k.position.set(0.02, 0.06 - i * 0.085, 0); k.scale.set(1, 0.8, 0.9); }
    } else if (id === "shrimp") {
      const pts = []; for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI * 1.15; pts.push(P(Math.cos(a) * 0.1, Math.sin(a) * 0.1 - 0.05, 0)); }
      add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, 0.03, 10, false), M(0xf08a68, { roughness: 0.4, metalness: 0 })));
    } else if (id === "squidbait") {
      const s = add(new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.22, 12), M(0xf1e4ee, { roughness: 0.35, transparent: true, opacity: 0.92 }))); s.rotation.z = Math.PI;
      for (let i = 0; i < 5; i++) { const t = add(new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.01, 0.14, 6), M(0xeed2e3))); t.position.set(Math.cos(i * 1.25) * 0.035, -0.17, Math.sin(i * 1.25) * 0.035); }
    } else if (id === "lure") {
      const s = add(new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 12), M(0xe9e9ec, { metalness: 1, roughness: 0.08 }))); s.scale.set(0.5, 1.35, 0.16);
      const r = add(new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), M(0xe0182d, { metalness: 0.3 }))); r.position.set(0, 0.07, 0.02);
    } else {
      add(new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), M(0xa46bff, { roughness: 0.5 })));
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
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoom = Math.max(0.25, Math.min(1.8, zoom * (e.deltaY > 0 ? 1.1 : 0.9))); }, { passive: false });

  const spotsEl = root.querySelector(".rig3d__spots");
  function resize() {
    const r = stage.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / Math.max(r.height, 1);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(stage);

  const v = new THREE.Vector3();
  const DEFAULT_LOOK = new THREE.Vector3(0, -0.75, 0), look = DEFAULT_LOOK.clone(), tLook = DEFAULT_LOOK.clone();
  const clock = new THREE.Clock();
  function frame() {
    raf = requestAnimationFrame(frame);
    const t = clock.getElapsedTime();
    const fk = focus && centers[focus] && focus !== "rod" ? focus : null;
    const tDist = (fk ? FOCUS_DIST[fk] : 13 * (camera.aspect < 1 ? Math.max(1, 0.62 / camera.aspect) : Math.max(1, 1.5 / camera.aspect))) * zoom;
    tLook.copy(fk ? centers[fk] : DEFAULT_LOOK);
    rotY += (tRotY - rotY) * 0.12; rotX += (tRotX - rotX) * 0.12; dist += (tDist - dist) * 0.08; look.lerp(tLook, 0.08);
    if (!drag && !fk) tRotY += 0.0008; // легке самообертання
    camera.position.set(look.x + Math.sin(rotY) * Math.cos(rotX) * dist, look.y + Math.sin(rotX) * dist, look.z + Math.cos(rotY) * Math.cos(rotX) * dist);
    camera.lookAt(look);
    group.position.y = Math.sin(t * 1.2) * 0.015;
    if (group.userData.knob) group.userData.knob.rotation.z = t * 0.8;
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
