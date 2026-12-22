// 3D-сцена дуелі «Російська рулетка»: двоє бійців біля столу під лампою, револьвер ходить по черзі.
// Сцена лише показує кроки, які вже вирішив сервер, — сама нічого не вирішує. API — біля createDuelScene нижче.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

// Моделі: чоловік у костюмі (скелет без анімацій, у T-позі — позу ставимо самі), револьвер Colt SAA (текстури стиснуті з оригіналу)
// і дівчина Red Techwear Girl (автор FERUL, CGTrader): оригінал без скелета — полегшено, скелет із тими самими назвами кісток додано скриптом.
const MODELS = ["/assets/models/Action_suit_model_man.glb?v=1", "/assets/models/colt_saa.glb?v=1", "/assets/models/red_techwear_girl.glb?v=4"];
let modelPromise = null;
const loadModels = () => (modelPromise ||= Promise.all(MODELS.map((u) => new GLTFLoader().loadAsync(u))).catch((e) => { modelPromise = null; throw e; }));

const TABLE_Y = 1.02, SEAT_X = [0.88, 0.8];                                               // дівчина стоїть ближче: руки коротші
const ease = (k) => k * k * (3 - 2 * k);
const clamp = (x, a = -1, b = 1) => Math.min(b, Math.max(a, x));
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...o });
const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; return m; };

// Револьвер: у файлі ствол дивиться в −Z — розвертаємо, щоб +Z обгортки був напрямком пострілу (lookAt наводить його на ціль).
function makeRevolver(gltf) {
  const g = new THREE.Group(), inner = gltf.scene.clone();
  inner.rotation.y = Math.PI; inner.position.y = -0.03;                      // обгортка тримається за руківʼя
  inner.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
  g.add(inner);
  g.userData = { inner, drum: inner.getObjectByName("cylinder"), hammer: inner.getObjectByName("hammer"), gate: inner.getObjectByName("loading_gate") };
  return g;
}

// Патрон .45: латунна гільза з закраїною й свинцева куля; початок координат — на закраїні, куля дивиться в −Z (до ствола).
function makeCartridge() {
  const g = new THREE.Group(), brass = std(0xc9a24a, { metalness: 0.9, roughness: 0.28 }), turn = (geo, z) => geo.rotateX(Math.PI / 2).translate(0, 0, z);
  g.add(new THREE.Mesh(turn(new THREE.CylinderGeometry(0.0052, 0.0052, 0.03, 14), -0.015), brass));
  g.add(new THREE.Mesh(turn(new THREE.CylinderGeometry(0.0062, 0.0062, 0.0016, 14), 0.0008), brass));
  g.add(new THREE.Mesh(turn(new THREE.CylinderGeometry(0.005, 0.0028, 0.009, 14), -0.0345), std(0x6f6f76, { metalness: 0.6, roughness: 0.5 })));
  return g;
}
const GUN_SCALE = 0.85, GRIP_AT = new THREE.Vector3(0, -0.008, -0.084), MUZZLE = new THREE.Vector3(0, 0.064, 0.205), GRIP_TILT = 0.28;   // центр руківʼя, зріз ствола й нахил руківʼя в моделі
const CHAMBER_R = 0.0118, CHAMBER_Z = 0.0224, GATE_ANGLE = -Math.PI / 6, STEP = Math.PI / 3;   // камори барабана цієї моделі; під дверцятами — нижня права

// Звук без файлів: шум через фільтри (клацання, постріл, тріскачка барабана, падіння).
function makeAudio() {
  let ctx;
  try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return { tick() {}, click() {}, bang() {}, thud() {}, close() {} }; }
  const burst = (dur, freq, type, vol) => {
    const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(f).connect(g).connect(ctx.destination); src.start();
  };
  return {
    tick: () => burst(0.025, 3500, "highpass", 0.12),
    click: () => { burst(0.045, 2200, "bandpass", 0.9); burst(0.02, 6000, "highpass", 0.4); },
    bang: () => { burst(1.1, 700, "lowpass", 1.6); burst(0.18, 3500, "highpass", 0.7); burst(0.5, 90, "lowpass", 1.8); },
    thud: () => burst(0.3, 110, "lowpass", 1.2),
    close: () => ctx.close().catch(() => {}),
  };
}

// Рука до точки: кут у лікті за теоремою косинусів, потім плече довертає кисть на ціль (усе у світових осях).
const _q = new THREE.Quaternion(), _pw = new THREE.Quaternion(), _bw = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _ax = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3();
function rotateWorld(bone, axis, angle) {
  _q.setFromAxisAngle(axis, angle);
  bone.parent.getWorldQuaternion(_pw); bone.getWorldQuaternion(_bw);
  bone.quaternion.copy(_pw.invert().multiply(_q.multiply(_bw)));
  bone.updateMatrixWorld(true);
}
function reach(arm, target) {
  const [upper, fore, hand] = arm;
  upper.getWorldPosition(_a); fore.getWorldPosition(_b); hand.getWorldPosition(_c);
  const lab = _a.distanceTo(_b), lcb = _b.distanceTo(_c), lat = clamp(_a.distanceTo(target), 0.08, lab + lcb - 0.004);
  const cur = Math.acos(clamp(_u.copy(_a).sub(_b).normalize().dot(_w.copy(_c).sub(_b).normalize())));
  const want = Math.acos(clamp((lab * lab + lcb * lcb - lat * lat) / (2 * lab * lcb)));
  _ax.crossVectors(_u, _w);
  if (_ax.lengthSq() < 1e-5) _ax.set(0, 0, 1);
  rotateWorld(fore, _ax.normalize(), want - cur);
  hand.getWorldPosition(_c);
  _u.copy(_c).sub(_a).normalize(); _w.copy(target).sub(_a).normalize();
  _ax.crossVectors(_u, _w);
  if (_ax.lengthSq() > 1e-8) rotateWorld(upper, _ax.normalize(), Math.acos(clamp(_u.dot(_w))));
}

// Лікоть дивиться в заданий бік: крутимо плече довкола осі «плече → кисть», кисть лишається на місці.
function aimElbow(arm, pole) {
  const [upper, fore, hand] = arm;
  upper.getWorldPosition(_a); fore.getWorldPosition(_b); hand.getWorldPosition(_c);
  const n = _u.copy(_c).sub(_a).normalize();
  const e = _b.sub(_a); e.addScaledVector(n, -e.dot(n));
  const p = _w.copy(pole).addScaledVector(n, -pole.dot(n));
  if (e.lengthSq() < 1e-8 || p.lengthSq() < 1e-8) return;
  rotateWorld(upper, n, Math.atan2(_ax.crossVectors(e, p).dot(n), e.dot(p)));
}
// Кістка + її осі: turn(кут, …) повертає її від вихідної пози довкола осей персонажа (T-поза, обличчям у +Z), хоч як повернуті власні осі кістки.
function joint(bone, ...axes) {
  const base = bone.quaternion.clone(), inv = bone.getWorldQuaternion(new THREE.Quaternion()).invert(), local = axes.map((a) => a.clone().applyQuaternion(inv));
  return { bone, base, turn(...angles) { bone.quaternion.copy(base); angles.forEach((a, i) => bone.quaternion.multiply(_q.setFromAxisAngle(local[i], a))); } };
}
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);

// Згини трьох суглобів кожного пальця: розслаблена кисть, розкрита (тягнеться по револьвер), хват руківʼя (вказівний — на гачку).
const FINGERS = ["Index", "Middle", "Ring", "Pinky"];
const RELAX = [[0.2, 0.35, 0.2], [0.28, 0.42, 0.25], [0.36, 0.48, 0.28], [0.42, 0.5, 0.3]];
const OPEN = [[0.1, 0.25, 0.15], [0.15, 0.3, 0.2], [0.2, 0.32, 0.2], [0.22, 0.35, 0.2]];
const GRIP = [[0.5, 0.75, 0.35], [1.2, 1.35, 0.7], [1.25, 1.35, 0.7], [1.3, 1.3, 0.7]];
const THUMB = [[0.1, 0.1], [0, 0.1], [0.75, 0.45]];                                          // [до долоні, вздовж пальців]: спокій, розкрита, хват

// Рука зі скелета в T-позі: запамʼятовуємо, куди в кисті дивляться пальці, тил долоні й великий палець, щоб потім ставити кисть як треба.
function makeArm(bone, h) {
  const bones = ["Shoulder", "Arm", "ForeArm", "Hand"].map((n) => bone(h + n)), hand = bones[3], out = h === "Right" ? -1 : 1, at = (b) => b.getWorldPosition(new THREE.Vector3());
  const f0 = at(bone(h + "HandMiddle1")).sub(at(hand)), palm = f0.length(); f0.normalize();
  const b0 = new THREE.Vector3(0, 1, 0).addScaledVector(f0, -f0.y).normalize(), t0 = new THREE.Vector3().crossVectors(f0, b0), sgn = t0.z > 0 ? 1 : -1;
  t0.multiplyScalar(sgn);
  const m0inv = new THREE.Matrix4().makeBasis(f0, b0, t0).transpose(), q0 = hand.getWorldQuaternion(new THREE.Quaternion());
  const curlAxis = new THREE.Vector3().crossVectors(b0, f0), oppose = new THREE.Vector3().crossVectors(b0, t0), along = new THREE.Vector3().crossVectors(t0, f0);
  const fingers = FINGERS.map((n) => [1, 2, 3].map((j) => joint(bone(h + "Hand" + n + j), curlAxis)));
  const thumb = [1, 2, 3].map((j) => joint(bone(h + "HandThumb" + j), oppose, along));
  const len = at(bones[1]).distanceTo(at(bones[2])) + at(bones[2]).distanceTo(at(hand));
  rotateWorld(bones[0], AZ, -out * 0.14);                                                    // ключиця трохи вниз — плече не «ламається»
  return { bones, chain: bones.slice(1), hand, base: bones.map((b) => b.quaternion.clone()), out, sgn, m0inv, q0, fingers, thumb, palm, len, trigger: 0 };
}
const _m = new THREE.Matrix4(), _b1 = new THREE.Vector3(), _hq = new THREE.Quaternion(), _n = new THREE.Vector3();
// Поворот кисті у світі: пальці вздовж f, великий палець у бік t.
function handQuat(arm, f, t, to) {
  _b1.crossVectors(t, f).multiplyScalar(arm.sgn);
  return to.setFromRotationMatrix(_m.makeBasis(f, _b1, t).multiply(arm.m0inv)).multiply(arm.q0);
}
// Поставити кисть; частину скручування бере на себе передпліччя — манжет повертається разом із кистю, запʼястя не перекручене.
function setHand(arm, q) {
  const fore = arm.chain[1];
  _n.copy(arm.hand.getWorldPosition(_c)).sub(fore.getWorldPosition(_b)).normalize();
  _hq.copy(q).multiply(arm.hand.getWorldQuaternion(_pw).invert());
  let tw = 2 * Math.atan2(_hq.x * _n.x + _hq.y * _n.y + _hq.z * _n.z, _hq.w);
  if (tw > Math.PI) tw -= 2 * Math.PI; else if (tw < -Math.PI) tw += 2 * Math.PI;
  rotateWorld(fore, _n, tw * 0.6);
  arm.hand.quaternion.copy(fore.getWorldQuaternion(_pw).invert().multiply(q));
  arm.hand.updateMatrixWorld(true);
}
function setFingers(arm, open, grip) {
  const mix = (a, b, c) => { const v = a + (b - a) * open; return v + (c - v) * grip; };
  arm.fingers.forEach((fg, i) => fg.forEach((x, j) => x.turn(mix(RELAX[i][j], OPEN[i][j], GRIP[i][j]) + (i ? 0 : arm.trigger * [0.05, 0.35, 0.15][j]))));
  arm.thumb.forEach((x, j) => x.turn(mix(THUMB[0][0], THUMB[1][0], THUMB[2][0]) * [1, 0.35, 0.15][j], mix(THUMB[0][1], THUMB[1][1], THUMB[2][1]) * [0.6, 1, 1][j]));
}

// Сцена дуелі. Нею керує duel.js: spin(first, bullets) → aim(s) → [respin(s)] → shot(s, hit) … ; усі повертають проміс, що завершується разом із рухом.
// me — за кого грає глядач (0 | 1 | -1); setView("first") — камера з його очей; setFear(0..1) — трясе камеру, поки він тримає револьвер.
export function createDuelScene(canvas, { me = -1 } = {}) {
  const w = canvas.clientWidth || 640, h = canvas.clientHeight || 360;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x060608);
  scene.fog = new THREE.Fog(0x060608, 5, 11);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;   // відблиски на металі
  const camera = new THREE.PerspectiveCamera(34, w / h, 0.05, 40);
  const audio = makeAudio();
  // вікно розгорнули на весь екран чи повернули телефон — підлаштовуємо картинку
  const fit = new ResizeObserver(() => {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (W && H) { renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix(); }
  });
  fit.observe(canvas);

  // світло: лампа над столом, слабке заповнення, червоний контур ззаду
  scene.add(new THREE.HemisphereLight(0x8a8fa8, 0x1a1410, 0.35));
  const lamp = new THREE.SpotLight(0xffd9a8, 28, 9, 0.8, 0.55, 1.3);
  lamp.position.set(0, 3.3, 0.5); lamp.target.position.set(0, 1, 0); lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.bias = -0.0005;
  scene.add(lamp, lamp.target);
  const rim = new THREE.PointLight(0xe0182d, 6, 7); rim.position.set(0, 2.2, -2.4); scene.add(rim);
  const key = new THREE.DirectionalLight(0xffe6cc, 0.55); key.position.set(0.5, 2.2, 4); scene.add(key);
  const flash = new THREE.PointLight(0xffe2a8, 0, 6); scene.add(flash);

  // кімната й стіл
  scene.add(mesh(new THREE.PlaneGeometry(24, 24).rotateX(-Math.PI / 2), std(0x1b1512, { roughness: 0.85 })));
  scene.add(mesh(new THREE.PlaneGeometry(24, 8), std(0x15151a, { roughness: 0.95 }), 0, 4, -3.2));
  scene.add(mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.02, 48), std(0x123d27, { roughness: 0.95 }), 0, TABLE_Y, 0));          // сукно
  scene.add(mesh(new THREE.CylinderGeometry(0.6, 0.58, 0.05, 48), std(0x3b2414, { roughness: 0.45 }), 0, TABLE_Y - 0.03, 0));    // стільниця
  scene.add(mesh(new THREE.CylinderGeometry(0.05, 0.07, TABLE_Y - 0.06, 16), std(0x1a1a1e, { metalness: 0.8, roughness: 0.4 }), 0, (TABLE_Y - 0.06) / 2, 0));
  scene.add(mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.03, 32), std(0x1a1a1e, { metalness: 0.8, roughness: 0.4 }), 0, 0.015, 0));
  const shade = mesh(new THREE.ConeGeometry(0.42, 0.3, 32, 1, true), std(0x101013, { side: THREE.DoubleSide, roughness: 0.5 }), 0, 2.75, 0.2); shade.castShadow = false; scene.add(shade);
  scene.add(mesh(new THREE.SphereGeometry(0.06, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe2b0 }), 0, 2.66, 0.2));
  scene.add(mesh(new THREE.CylinderGeometry(0.006, 0.006, 2, 6), std(0x101013), 0, 3.9, 0.2));

  const gun = new THREE.Group();                                           // модель револьвера додається після завантаження
  const REST = [new THREE.Vector3(-0.36, TABLE_Y + 0.03, 0.14), new THREE.Vector3(0.39, TABLE_Y + 0.03, 0.14)];   // де револьвер лежить перед кожним
  const FLAT = [new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, -Math.PI / 2)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.PI / 2, Math.PI / 2))];
  gun.position.set(0, TABLE_Y + 0.03, 0.14); gun.quaternion.copy(FLAT[0]); gun.scale.setScalar(GUN_SCALE);
  scene.add(gun);
  const puffs = Array.from({ length: 6 }, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: 0xb8b8c0, transparent: true, opacity: 0, depthWrite: false })); scene.add(m); return m; });
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })); scene.add(spark);

  let stopped = false, raf = 0, tweens = [], last = 0, shake = 0, view = "side", fear = 0, gaze = 0;
  let insert = null;                                         // крупний план револьвера: зсув камери від барабана
  const INSERT = [new THREE.Vector3(0, 0.06, 0.33), new THREE.Vector3(0, 0.06, -0.33)];   // дверцята барабана — з правого боку револьвера, тож у гравця 1 дивимось з іншого боку
  // револьвер боком до камери, ствол уперед від гравця s і трохи вглиб — видно барабан і його тильний бік
  const pres = (s) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, s ? 1 : -1), THREE.Object3D.DEFAULT_UP, new THREE.Vector3(s ? -1 : 1, 0, 0)))
    .premultiply(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, s ? -0.45 : 0.45));
  const players = [], armK = [0, 0];                         // armK: 0 — рука вільна, 1 — кисть на руківʼї
  const hold = [0, 1].map(() => ({ p: new THREE.Vector3(), q: new THREE.Quaternion() }));   // поза револьвера, за яку тримається кисть гравця
  let holder = -1, tremble = 0, move = null;                 // у чиїй руці револьвер (-1 — на столі); куди він зараз рухається
  const tween = (ms, fn) => new Promise((res) => tweens.push({ t0: performance.now(), ms, fn, res }));
  const wait = (ms) => tween(ms, () => {});
  const mq = new THREE.Quaternion(), fwd = new THREE.Vector3(), up = new THREE.Vector3(), f = new THREE.Vector3(), t3 = new THREE.Vector3(), hq = new THREE.Quaternion(), iq = new THREE.Quaternion();
  const handPos = new THREE.Vector3(), tmp = new THREE.Vector3(), look = new THREE.Matrix4(), wrist = new THREE.Vector3();
  // Револьвер у руці їде від поточної пози до to() (ціль рахується щокадру — іде за головою); arc — вигин шляху, щоб не крізь обличчя.
  const carry = (to, ms, arc = new THREE.Vector3()) => { const m = move = { p: gun.position.clone(), q: gun.quaternion.clone(), to, arc, k: 0 }; return tween(ms, (k) => { m.k = k; }); };
  const flat = (s) => () => ({ p: REST[s], q: FLAT[s] });
  // дуло біля скроні, трохи спереду й знизу: так зап'ястя не заламане
  const atTemple = (s) => () => {
    const x = s ? -1 : 1, dir = f.set(-x * 0.22, 0.42, -1).normalize(), q = new THREE.Quaternion().setFromRotationMatrix(look.lookAt(dir, tmp.set(0, 0, 0), THREE.Object3D.DEFAULT_UP));
    const p = players[s].head.getWorldPosition(new THREE.Vector3()).add(tmp.set(...players[s].temple));
    return { p: p.sub(tmp.copy(MUZZLE).multiplyScalar(GUN_SCALE).applyQuaternion(q)), q };
  };
  const atChest = (s) => () => ({ p: players[s].head.getWorldPosition(new THREE.Vector3()).add(tmp.set(s ? -0.3 : 0.36, -0.24, 0.16)), q: pres(s) });

  const WIDE = [new THREE.Vector3(0, 1.72, 3.5), new THREE.Vector3(0, 1.3, 0)];
  const far = (s) => { const x = s ? 0.75 : -0.75; return [new THREE.Vector3(x, 1.9, 5.3), new THREE.Vector3(x, 0.9, 0)]; };   // після пострілу — видно й того, хто впав
  const closeUp = (s) => { const side = s ? 1 : -1, y = players[s].headY; return [new THREE.Vector3(side * -0.2, y + 0.06, 0.85), new THREE.Vector3(side * 0.95, y - 0.04, 0.14)]; };   // спереду-збоку: револьвер видно в профіль
  const camPos = WIDE[0].clone(), camLook = WIDE[1].clone();
  let camGoal = WIDE;
  const frame = (t) => {
    if (stopped) return;
    const dt = Math.min(0.25, (t - last) / 1000 || 0); last = t;
    tweens = tweens.filter((x) => { const k = Math.min(1, (t - x.t0) / x.ms); x.fn(ease(k), k); if (k >= 1) x.res(); return k < 1; });
    const sm = (rate) => 1 - Math.exp(-dt * rate);                            // згладжування за часом, а не за кадрами — однаково на повільних пристроях
    players.forEach((p, s) => {
      for (const n of Object.keys(p.goal)) p.pose[n] += (p.goal[n] - p.pose[n]) * sm(n === "roll" ? p.snap : 5);      // нахил тулуба й голови — плавно
      const { lean, nod, roll, knee } = p.pose, breath = Math.sin(t / 1100 + s * 2) * 0.012, sway = Math.sin(t / 2300 + s * 3) * 0.012;
      p.spine.forEach((x) => x.turn(lean / 3 + breath / 2, sway));
      p.head_.turn(nod - lean * 0.5, roll - sway * 2);
      p.legs.forEach(([up1, low, foot], i) => { const a = knee * (i ? 0.8 : 1); up1.turn(-a); low.turn(a * 2); foot.turn(-a); });
      p.root.updateMatrixWorld(true);
    });
    if (holder >= 0 && move) {                                                          // револьвер у руці
      const g = move.to(), k = move.k, bow = Math.sin(Math.PI * k), j = tremble * 0.0022;
      gun.position.lerpVectors(move.p, g.p, k).addScaledVector(move.arc, bow); gun.quaternion.slerpQuaternions(move.q, g.q, k);
      gun.position.x += Math.sin(t / 31) * j; gun.position.y += Math.sin(t / 27) * j * 1.6;
    }
    gun.updateMatrixWorld(true);
    players.forEach((p, s) => {
      p.model.getWorldQuaternion(mq);
      const local = (v, x, y, z) => v.set(x, y, z).applyQuaternion(mq);       // напрямок «відносно персонажа» → у світ
      const h = hold[s];
      if (holder === s || p.reaching) { h.p.copy(gun.position); h.q.copy(gun.quaternion); }
      p.arms.forEach((arm, ai) => {
        arm.bones.forEach((b, i) => b.quaternion.copy(arm.base[i]));
        arm.bones[0].updateMatrixWorld(true);
        const k = ai === 0 ? armK[s] : 0, len = arm.len / 0.545;
        // спокій: кисть біля стегна, пальці вниз, великий палець уперед; flail — руки розкидає під час падіння
        const fl = p.pose.flail * (ai ? 1 : 0.8);
        arm.chain[0].getWorldPosition(handPos).add(local(tmp, arm.out * (0.07 + 0.3 * fl), (-0.53 + 0.2 * fl) * len, 0.07 + 0.05 * fl));
        local(f, arm.out * 0.5 * fl, -1, 0.12).normalize(); local(t3, 0, 0.12, 1).addScaledVector(f, -t3.dot(f)).normalize();
        handQuat(arm, f, t3, iq);
        if (k > 0) {                                                                  // кисть на руківʼї: пальці вздовж ствола з нахилом руківʼя, долоня збоку
          fwd.set(0, 0, 1).applyQuaternion(h.q); up.set(0, 1, 0).applyQuaternion(h.q);
          f.copy(fwd).multiplyScalar(Math.cos(GRIP_TILT)).addScaledVector(up, -Math.sin(GRIP_TILT)); t3.copy(up).multiplyScalar(Math.cos(GRIP_TILT)).addScaledVector(fwd, Math.sin(GRIP_TILT));
          handQuat(arm, f, t3, hq);                                                   // _b1 — тил долоні
          wrist.copy(GRIP_AT).multiplyScalar(GUN_SCALE).applyQuaternion(h.q).add(h.p).addScaledVector(f, -(arm.palm - 0.016)).addScaledVector(_b1, 0.015);
          handPos.lerp(wrist, k); handPos.y += Math.sin(Math.PI * k) * 0.07; iq.slerp(hq, k);
        }
        reach(arm.chain, handPos);
        const high = k * clamp((handPos.y - TABLE_Y - 0.1) / 0.35, 0, 1);              // біля столу лікоть назад-униз, біля скроні — убік-униз
        aimElbow(arm.chain, local(tmp, arm.out * (0.25 + 0.75 * high), -0.3 + 0.1 * high, -1 + 0.9 * high));
        setHand(arm, iq);
        arm.grip = (arm.grip || 0) + ((ai === 0 && holder === s ? 1 : 0) - (arm.grip || 0)) * sm(16);
        setFingers(arm, k, arm.grip);
      });
    });
    shake *= 1 - sm(9);
    const fp = view === "first" && players[me] && !insert;
    if (players[me]) players[me].head.scale.setScalar(fp ? 0.001 : 1);                  // власна голова не затуляє огляд
    if (fp) {                                                                           // очима гравця: дивимось на суперника
      players[me].head.getWorldPosition(camPos).y += 0.1; players[1 - me].head.getWorldPosition(camLook).y += 0.06;
      const own = holder === me || players[me].reaching, down = own && gun.position.y < camPos.y - 0.22 ? 1 : 0;   // бере, тримає перед собою чи кладе — дивиться на свою руку
      gaze += (down - gaze) * sm(5); camLook.lerp(gun.position, gaze * 0.95);
      camPos.addScaledVector(tmp.subVectors(camLook, camPos).setY(0).normalize(), 0.07);
    } else if (insert) {                                                               // крупний план: камера тримається біля барабана
      gun.localToWorld(handPos.set(0, 0.046, 0)); camLook.lerp(handPos, sm(7)); camPos.lerp(handPos.add(insert), sm(4.5));
    } else { camPos.lerp(camGoal[0], sm(2.8)); camLook.lerp(camGoal[1], sm(2.8)); }      // збоку: камера плавно їде до стрільця й назад
    const jit = shake + fear * (fp ? 0.016 : 0.007), rnd = () => (Math.random() - 0.5) * jit;
    camera.position.set(camPos.x + (fp || insert ? 0 : Math.sin(t / 3100) * 0.08) + rnd(), camPos.y + rnd(), camPos.z + rnd());
    const base = insert ? 30 : fp ? 58 - fear * 4 * (0.5 + 0.5 * Math.sin(t / 130)) : 34;              // у страху поле зору «пульсує»
    const fov = 2 * THREE.MathUtils.RAD2DEG * Math.atan(Math.tan(base * THREE.MathUtils.DEG2RAD / 2) * Math.max(1, 1.5 / camera.aspect));   // вузький екран — ширший кут, щоб влізли обоє
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov += (fov - camera.fov) * sm(6); camera.updateProjectionMatrix(); }
    camera.lookAt(camLook);
    camera.rotation.z += (Math.random() - 0.5) * fear * (fp ? 0.035 : 0.012);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };

  const ready = (async () => {
    const [man, gunGltf, girl] = await loadModels();
    if (stopped) return;
    const revolver = makeRevolver(gunGltf);
    gun.add(revolver); gun.userData = revolver.userData;
    [-1, 1].forEach((side, s) => {
      const root = new THREE.Group(), model = cloneSkinned((s ? girl : man).scene);   // ліворуч — чоловік, праворуч — дівчина
      model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; if (o.material.map) o.material.map.anisotropy = 8; } });   // текстура чітка й під кутом
      root.add(model); scene.add(root); root.updateMatrixWorld(true);
      const bone = (n) => model.getObjectByName(n);
      const spine = ["Spine", "Spine1", "Spine2"].map((n) => joint(bone(n), AX, AZ)), head_ = joint(bone("Head"), AX, AZ);
      const legs = ["Left", "Right"].map((h) => ["UpLeg", "Leg", "Foot"].map((n) => joint(bone(h + n), AX)));
      const arms = (s === 0 ? ["Right", "Left"] : ["Left", "Right"]).map((h) => makeArm(bone, h));   // перша — з боку камери, вона бере револьвер
      root.position.set(side * SEAT_X[s], 0, 0); root.rotation.y = -side * Math.PI / 2;                 // обличчям до столу
      root.updateMatrixWorld(true);
      const head = bone("Head");
      players.push({ root, model, head, head_, arms, spine, legs, headY: head.getWorldPosition(new THREE.Vector3()).y, away: s ? 1 : -1, snap: 5,
        pose: { lean: 0, nod: 0, roll: 0, knee: 0, flail: 0 }, goal: { lean: 0, nod: 0, roll: 0, knee: 0, flail: 0 },
        temple: s ? [-0.03, 0.1, 0.125] : [0.02, 0.1, 0.1] });                              // скроня відносно кістки голови
    });
    raf = requestAnimationFrame(frame);
  })();

  // барабан розкручується й поволі зупиняється; тріскотить на кожній каморі
  async function whirl() {
    const drum = gun.userData.drum, r0 = drum.rotation.z, total = STEP * (26 + Math.floor(Math.random() * 6));
    let ticks = 0;
    await tween(2000, (_, raw) => {
      const e = 1 - (1 - raw) ** 3;
      drum.rotation.z = r0 - e * total;
      for (const n = Math.floor((e * total) / STEP); ticks < n; ticks++) if (ticks % 2 === 0 || e > 0.75) audio.tick();
    });
    audio.click(); gun.userData.hammer.rotation.x = 0.6;                               // зупинився; курок зведено
  }

  // гравець s нахиляється, кладе кисть на руківʼя й стискає пальці
  async function take(s) {
    const p = players[s];
    p.reaching = true; Object.assign(p.goal, { lean: 0.46, nod: 0.3, roll: 0 });
    await tween(750, (k) => { armK[s] = k; });
    p.reaching = false; move = { p: gun.position.clone(), q: gun.quaternion.clone(), to: flat(s), arc: tmp.clone().set(0, 0, 0), k: 0 }; holder = s;
    await wait(170);
  }
  // кладе револьвер перед собою й відпускає
  async function put(s) {
    Object.assign(players[s].goal, { lean: 0.46, nod: 0.3, roll: 0 });
    await carry(flat(s), 850, new THREE.Vector3(0, 0, 0.1));
    holder = -1; move = null;
  }
  const letGo = (s, ms = 600) => { Object.assign(players[s].goal, { lean: 0, nod: 0, roll: 0 }); return tween(ms, (k) => { armK[s] = 1 - k; }); };

  // крупний план: монтажний перехід, а не проліт крізь сцену
  const closeOn = (s) => { insert = INSERT[s]; gun.localToWorld(camLook.set(0, 0.046, 0)); camPos.copy(camLook).add(insert); };

  // початок: перший бере револьвер, через дверцята заходять патрони, барабан крутять — і револьвер лишається в його руці
  async function spin(first, bullets = 1) {
    const drum = gun.userData.drum, gate = gun.userData.gate, slide = gun.position.clone(), slideQ = gun.quaternion.clone();
    await tween(500, (k) => { gun.position.lerpVectors(slide, REST[first], k); gun.quaternion.slerpQuaternions(slideQ, FLAT[first], k); });
    await take(first);
    Object.assign(players[first].goal, { lean: 0.08, nod: 0.3 });
    await carry(atChest(first), 700);
    closeOn(first);
    await tween(300, (k) => { if (gate) gate.rotation.z = -1.3 * k; });
    for (let i = 0; i < bullets && !stopped; i++) {
      const c = makeCartridge(), a = GATE_ANGLE - drum.rotation.z, r0 = drum.rotation.z;
      c.position.set(Math.cos(a) * CHAMBER_R, Math.sin(a) * CHAMBER_R, CHAMBER_Z + 0.08); c.rotation.z = a;
      drum.add(c);
      // патрон підходить збоку, повз руку, і лише тоді заходить у камору
      const side = c.position.clone().setZ(0).setLength(0.05);
      await tween(420, (k, raw) => { const o = ease(clamp(1 - raw / 0.45, 0, 1)); c.position.set(Math.cos(a) * CHAMBER_R + side.x * o, Math.sin(a) * CHAMBER_R + side.y * o, CHAMBER_Z + 0.042 * (1 - ease(clamp((raw - 0.45) / 0.55, 0, 1)))); });
      audio.tick();
      await tween(170, (k) => { drum.rotation.z = r0 - STEP * k; });
    }
    await tween(250, (k) => { if (gate) gate.rotation.z = -1.3 * (1 - k); });
    await whirl();
    await wait(350);
    insert = null; camGoal = closeUp(first); camPos.copy(camGoal[0]); camLook.copy(camGoal[1]);
  }

  // прокрутка посеред дуелі: гравець s опускає револьвер перед собою, крутить барабан і повертає до скроні
  async function respin(s) {
    tremble = 0; Object.assign(players[s].goal, { nod: 0.3, roll: 0, lean: 0.08 });
    await carry(atChest(s), 650, new THREE.Vector3(0, 0, 0.1));
    closeOn(s);
    await whirl();
    await wait(300);
    insert = null; camGoal = closeUp(s); camPos.copy(camGoal[0]); camLook.copy(camGoal[1]);
    await aim(s);
  }

  // гравець s бере револьвер (якщо ще не в руці) і підносить до скроні
  async function aim(s) {
    if (holder !== s) { await take(s); camGoal = closeUp(s); }
    Object.assign(players[s].goal, { lean: 0, nod: 0.06, roll: players[s].away * 0.1 });    // голова ледь відхиляється від дула
    await carry(atTemple(s), 1050, new THREE.Vector3(0, -0.02, 0.12));
    tremble = 1;
  }

  // гравець s тисне на курок: hit — постріл, інакше клац і револьвер їде суперникові
  async function shot(s, hit) {
    const p = players[s], foe = players[1 - s], arm = p.arms[0], { hammer, drum } = gun.userData, h0 = hammer.rotation.x, d0 = drum.rotation.z;
    tremble = 0.4;
    await tween(260, (k) => { arm.trigger = k; });                                          // палець дотискає гачок, курок падає
    await tween(45, (k) => { hammer.rotation.x = h0 * (1 - k); });
    tremble = 0; drum.rotation.z = d0 + STEP;
    if (hit) {
      audio.bang(); shake = 0.09; camGoal = far(s);
      const muzzle = gun.localToWorld(MUZZLE.clone());
      flash.position.copy(muzzle); spark.position.copy(muzzle);
      puffs.forEach((m, j) => { m.position.copy(muzzle); m.userData.v = new THREE.Vector3((Math.random() - 0.5) * 0.25, 0.25 + Math.random() * 0.3, (Math.random() - 0.5) * 0.25); m.userData.d = j * 0.04; });
      holder = -1; move = null;
      const from = gun.position.clone(), fromQ = gun.quaternion.clone(), side = s ? 1 : -1, drop = new THREE.Vector3(side * 0.42, TABLE_Y + 0.03, 0.3);
      p.snap = 22; Object.assign(p.goal, { roll: p.away * 0.5, nod: -0.25, lean: 0.12, flail: 0.9 });
      Object.assign(foe.goal, { lean: -0.16, nod: 0.1 });                                      // суперник відсахується
      setTimeout(() => !stopped && audio.thud(), 1000);
      await tween(1500, (_, raw) => {
        flash.intensity = raw < 0.06 ? 60 : 60 * Math.max(0, 1 - raw * 7);
        spark.material.opacity = Math.max(0, 1 - raw * 9); spark.scale.setScalar(1 + raw * 8);
        puffs.forEach((m) => { const a = clamp((raw - m.userData.d) * 1.2, 0, 1); m.position.addScaledVector(m.userData.v, 0.01); m.scale.setScalar(0.5 + a * 2.2); m.material.opacity = a > 0 ? 0.35 * (1 - a) : 0; });
        // спершу підламуються коліна, потім тіло валиться навзнак, на підлозі злегка підстрибує
        const buckle = ease(clamp(raw / 0.35, 0, 1)), fall = clamp((raw - 0.12) / 0.56, 0, 1), lie = fall * fall, end = clamp((raw - 0.68) / 0.32, 0, 1);
        p.goal.knee = p.pose.knee = 0.75 * buckle - 0.6 * lie;
        p.model.rotation.x = -1.52 * lie + Math.sin(Math.PI * clamp(end * 2, 0, 1)) * 0.05;
        p.model.position.y = -(1 - Math.cos(p.pose.knee)) * p.headY * 0.5 * (1 - lie) + 0.09 * lie;
        p.goal.flail = 0.9 - 0.35 * end;
        armK[s] = Math.max(0, 1 - raw * 5);
        const g = clamp(raw * 2.4, 0, 1);
        gun.position.lerpVectors(from, drop, g); gun.position.y = from.y + (drop.y - from.y) * g * g; gun.quaternion.slerpQuaternions(fromQ, FLAT[s], g);
      });
      flash.intensity = 0; arm.trigger = 0;
      Object.assign(foe.goal, { lean: 0, nod: 0.12 });
    } else {
      audio.click();
      Object.assign(p.goal, { nod: 0.22, lean: 0.05 });                                      // видихає
      tween(300, (k) => { arm.trigger = 1 - k; });
      await wait(700);
      camGoal = WIDE;
      await put(s);
      hammer.rotation.x = 0.6;
      letGo(s);
      await wait(180);
      // штовхає супернику: револьвер ковзає, розвертаючись руківʼям до нього, й перевалюється на інший бік
      await tween(700, (k) => {
        const r = ease(clamp((k - 0.25) / 0.5, 0, 1));
        gun.position.lerpVectors(REST[s], REST[1 - s], k).y += Math.sin(Math.PI * r) * 0.04;
        gun.quaternion.setFromAxisAngle(AY, (s ? -1 : 1) * Math.PI * k).multiply(FLAT[s]).multiply(_q.setFromAxisAngle(AZ, Math.PI * r));
      });
    }
  }

  return {
    ready, spin, respin, aim, shot,
    setView(v) { view = v; },
    setFear(k) { fear = k; },
    stop() {
      stopped = true; cancelAnimationFrame(raf); fit.disconnect();
      tweens.forEach((x) => x.res()); tweens = [];
      audio.close(); pmrem.dispose(); scene.environment?.dispose();
      scene.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) { o.geometry?.dispose(); o.material?.dispose?.(); } });
      renderer.dispose();
    },
  };
}
