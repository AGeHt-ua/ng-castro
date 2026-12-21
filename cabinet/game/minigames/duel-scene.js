// 3D-сцена дуелі «Російська рулетка»: двоє бійців біля столу під лампою, револьвер ходить по черзі.
// Сцена лише показує кроки, які вже вирішив сервер, — сама нічого не вирішує. API — біля createDuelScene нижче.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

// Моделі: чоловік у костюмі (скелет без анімацій, у T-позі — позу ставимо самі) і револьвер Colt SAA (текстури стиснуті з оригіналу).
const MODELS = ["/assets/models/Action_suit_model_man.glb?v=1", "/assets/models/colt_saa.glb?v=1"];
let modelPromise = null;
const loadModels = () => (modelPromise ||= Promise.all(MODELS.map((u) => new GLTFLoader().loadAsync(u))).catch((e) => { modelPromise = null; throw e; }));

const TABLE_Y = 1.02, SEAT_X = 0.95;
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
  g.userData = { inner, drum: inner.getObjectByName("cylinder"), hammer: inner.getObjectByName("hammer") };
  return g;
}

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
// Рука зі скелета в T-позі: запамʼятовуємо, куди в кисті дивляться пальці, тил долоні й великий палець, щоб потім ставити кисть як треба.
function makeArm(bone, h) {
  const bones = ["Shoulder", "Arm", "ForeArm", "Hand"].map((n) => bone(h + n)), hand = bones[3], out = h === "Right" ? -1 : 1;
  const f0 = bone(h + "HandMiddle1").getWorldPosition(new THREE.Vector3()).sub(hand.getWorldPosition(new THREE.Vector3())).normalize();
  const b0 = new THREE.Vector3(0, 1, 0).addScaledVector(f0, -f0.y).normalize(), t0 = new THREE.Vector3().crossVectors(f0, b0), sgn = t0.z > 0 ? 1 : -1;
  const m0inv = new THREE.Matrix4().makeBasis(f0, b0, t0.multiplyScalar(sgn)).transpose(), q0 = hand.getWorldQuaternion(new THREE.Quaternion());
  // у який бік гнуться пальці: пробуємо зігнути й дивимось, чи кінчик пішов до долоні (у T-позі — вниз)
  const m1 = bone(h + "HandMiddle1"), tip = bone(h + "HandMiddle3"), y0 = tip.getWorldPosition(new THREE.Vector3()).y;
  m1.rotateX(0.5); m1.updateMatrixWorld(true);
  const bend = tip.getWorldPosition(new THREE.Vector3()).y < y0 ? 1 : -1;
  m1.rotateX(-0.5); m1.updateMatrixWorld(true);
  rotateWorld(bones[0], new THREE.Vector3(0, 0, 1), -out * 0.14);                                        // ключиця трохи вниз — плече не «ламається»
  const fingers = ["Index", "Middle", "Ring", "Pinky"].flatMap((n) => [1, 2, 3].map((j) => bone(h + "Hand" + n + j))).map((b) => ({ b, q: b.quaternion.clone() }));
  return { bones, chain: bones.slice(1), hand, base: bones.map((b) => b.quaternion.clone()), out, sgn, m0inv, q0, fingers, bend, curl: 0.3, cur: null };
}
const _m = new THREE.Matrix4(), _b1 = new THREE.Vector3(), _hq = new THREE.Quaternion(), _cq = new THREE.Quaternion();
// Поставити кисть: пальці вздовж f, великий палець у бік t (світові осі); поворот згладжується між кадрами.
function orientHand(arm, f, t, k) {
  _b1.crossVectors(t, f).multiplyScalar(arm.sgn);
  _hq.setFromRotationMatrix(_m.makeBasis(f, _b1, t).multiply(arm.m0inv)).multiply(arm.q0);
  arm.cur = arm.cur ? arm.cur.slerp(_hq, k) : _hq.clone();
  arm.hand.quaternion.copy(arm.hand.parent.getWorldQuaternion(_pw).invert().multiply(arm.cur));
  arm.hand.updateMatrixWorld(true);
}

// Сцена дуелі. Нею керує duel.js: spin(first) → aim(s) → shot(s, hit) … ; усі три повертають проміс, що завершується разом із рухом.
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
  const REST = [new THREE.Vector3(-0.27, TABLE_Y + 0.032, 0.12), new THREE.Vector3(0.27, TABLE_Y + 0.032, 0.12)];   // де револьвер лежить перед кожним
  const FLAT = [new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, Math.PI / 2)), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.PI / 2, Math.PI / 2))];
  gun.position.set(0, TABLE_Y + 0.032, 0.12); gun.quaternion.copy(FLAT[0]);
  scene.add(gun);
  const puffs = Array.from({ length: 6 }, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: 0xb8b8c0, transparent: true, opacity: 0, depthWrite: false })); scene.add(m); return m; });
  const spark = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false })); scene.add(spark);

  let stopped = false, raf = 0, tweens = [], last = 0, shake = 0, view = "side", fear = 0;
  const grabs = [], ats = [];
  const players = [], armK = [0, 0], goal = [new THREE.Vector3(), new THREE.Vector3()];
  let holder = -1, tremble = 0;                              // у чиїй руці револьвер (-1 — на столі)
  const tween = (ms, fn) => new Promise((res) => tweens.push({ t0: performance.now(), ms, fn, res }));
  const wait = (ms) => tween(ms, () => {});
  const mq = new THREE.Quaternion(), fwd = new THREE.Vector3(), up = new THREE.Vector3(), XA = new THREE.Vector3(1, 0, 0);
  const head = new THREE.Vector3(), handPos = new THREE.Vector3(), tmp = new THREE.Vector3(), look = new THREE.Matrix4(), aimQ = new THREE.Quaternion();
  const temple = (s) => players[s].head.getWorldPosition(tmp).add(new THREE.Vector3(s ? -0.16 : 0.16, 0.09, 0.42)).clone();   // запʼястя збоку від голови, дуло — за кілька сантиметрів від скроні

  const WIDE = [new THREE.Vector3(0, 1.72, 3.5), new THREE.Vector3(0, 1.3, 0)];
  const far = (s) => { const x = s ? 0.75 : -0.75; return [new THREE.Vector3(x, 1.9, 5.3), new THREE.Vector3(x, 0.9, 0)]; };   // після пострілу — видно й того, хто впав
  const closeUp = (s) => { const side = s ? 1 : -1; return [new THREE.Vector3(side * -0.2, 1.7, 0.85), new THREE.Vector3(side * 0.95, 1.6, 0.14)]; };   // спереду-збоку: револьвер видно в профіль
  const camPos = WIDE[0].clone(), camLook = WIDE[1].clone();
  let camGoal = WIDE;
  const frame = (t) => {
    if (stopped) return;
    const dt = Math.min(0.25, (t - last) / 1000 || 0); last = t;
    tweens = tweens.filter((x) => { const k = Math.min(1, (t - x.t0) / x.ms); x.fn(ease(k), k); if (k >= 1) x.res(); return k < 1; });
    const sm = (rate) => 1 - Math.exp(-dt * rate);                            // згладжування за часом, а не за кадрами — однаково на повільних пристроях
    players.forEach((p, s) => {
      p.spine.rotation.x = p.spineX + Math.sin(t / 1100 + s * 2) * 0.012;      // дихання
      p.root.updateMatrixWorld(true);
      p.model.getWorldQuaternion(mq);
      const local = (v, x, y, z) => v.set(x, y, z).applyQuaternion(mq);       // напрямок «відносно персонажа» → у світ
      p.arms.forEach((arm, ai) => {
        arm.bones.forEach((b, i) => b.quaternion.copy(arm.base[i]));
        arm.bones[0].updateMatrixWorld(true);
        const k = ai === 0 ? armK[s] : 0, held = ai === 0 && holder === s;
        // у спокої кисть біля стегна, лікоть назад; з револьвером — лікоть убік і вниз
        arm.chain[0].getWorldPosition(handPos).add(local(tmp, arm.out * 0.06, -0.535, 0.09));
        tmp.copy(goal[s]); if (held && tremble) tmp.y += Math.sin(t / 28) * 0.004 * tremble;
        reach(arm.chain, handPos.lerp(tmp, k));
        aimElbow(arm.chain, local(tmp, arm.out * (0.25 + 0.75 * k), -0.2 + 0.25 * k, -1 + 0.8 * k));
        if (held) {
          aimQ.setFromRotationMatrix(look.lookAt(head.copy(p.head.getWorldPosition(tmp)).setY(tmp.y + 0.1), gun.position, THREE.Object3D.DEFAULT_UP));   // +Z револьвера — на голову
          gun.quaternion.slerp(aimQ, sm(13));
          fwd.set(0, 0, 1).applyQuaternion(gun.quaternion); up.set(0, 1, 0).applyQuaternion(gun.quaternion);
          arm.hand.getWorldPosition(gun.position).addScaledVector(fwd, 0.14).addScaledVector(up, 0.005);   // руківʼя — в долоні
          orientHand(arm, fwd, up, sm(14));
        } else {
          local(fwd, 0, -1, 0.15).normalize(); local(up, 0, 0.15, 1); up.addScaledVector(fwd, -up.dot(fwd)).normalize();
          orientHand(arm, fwd, up, sm(14));                                    // пальці вниз, великий палець уперед
        }
        arm.curl += ((held ? 1.1 : 0.3) - arm.curl) * sm(10);                    // пальці стискають руківʼя
        _cq.setFromAxisAngle(XA, arm.curl * arm.bend);
        arm.fingers.forEach((x) => x.b.quaternion.copy(x.q).multiply(_cq));
      });
    });
    shake *= 1 - sm(9);
    const fp = view === "first" && players[me];
    if (players[me]) players[me].head.scale.setScalar(fp ? 0.001 : 1);                  // власна голова не затуляє огляд
    if (fp) {                                                                           // очима гравця: дивимось на суперника
      players[me].head.getWorldPosition(camPos).y += 0.1; players[1 - me].head.getWorldPosition(camLook).y += 0.06;
      camPos.addScaledVector(tmp.subVectors(camLook, camPos).setY(0).normalize(), 0.07);
    } else { camPos.lerp(camGoal[0], sm(2.8)); camLook.lerp(camGoal[1], sm(2.8)); }      // збоку: камера плавно їде до стрільця й назад
    const jit = shake + fear * (fp ? 0.016 : 0.007), rnd = () => (Math.random() - 0.5) * jit;
    camera.position.set(camPos.x + (fp ? 0 : Math.sin(t / 3100) * 0.08) + rnd(), camPos.y + rnd(), camPos.z + rnd());
    const fov = fp ? 58 - fear * 4 * (0.5 + 0.5 * Math.sin(t / 130)) : 34;              // у страху поле зору «пульсує»
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov += (fov - camera.fov) * sm(6); camera.updateProjectionMatrix(); }
    camera.lookAt(camLook);
    camera.rotation.z += (Math.random() - 0.5) * fear * (fp ? 0.035 : 0.012);
    renderer.render(scene, camera);
    raf = requestAnimationFrame(frame);
  };

  const ready = (async () => {
    const [gltf, gunGltf] = await loadModels();
    if (stopped) return;
    const revolver = makeRevolver(gunGltf);
    gun.add(revolver); gun.userData = revolver.userData;
    [-1, 1].forEach((side, s) => {
      const root = new THREE.Group(), model = cloneSkinned(gltf.scene);
      model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
      root.add(model); scene.add(root); root.updateMatrixWorld(true);
      const bone = (n) => model.getObjectByName(n), spine = bone("Spine1");
      const arms = (s === 0 ? ["Right", "Left"] : ["Left", "Right"]).map((h) => makeArm(bone, h));   // перша — з боку камери, вона бере револьвер
      root.position.set(side * SEAT_X, 0, 0); root.rotation.y = -side * Math.PI / 2;                 // обличчям до столу
      players.push({ root, model, head: bone("Head"), arms, spine, spineX: spine.rotation.x });
    });
    raf = requestAnimationFrame(frame);
  })();

  // барабан крутять, револьвер їде до першого
  async function spin(first) {
    let ticks = 0;
    await tween(1400, (k, raw) => { gun.userData.drum.rotation.z = k * Math.PI * 9; if (raw * 16 > ticks) { ticks++; audio.tick(); } });
    await tween(450, (k) => { gun.position.lerpVectors(tmp.set(0, REST[0].y, REST[0].z), REST[first], k); gun.quaternion.slerpQuaternions(FLAT[0], FLAT[first], k); });
  }

  // гравець s бере револьвер і підносить до скроні
  async function aim(s) {
      const grab = grabs[s] = REST[s].clone().setY(REST[s].y + 0.07);                // запʼястя над револьвером, пальці вниз
      goal[s].copy(grab);
      await tween(550, (k) => { armK[s] = k; });                                    // тягнеться до револьвера
      holder = s; camGoal = closeUp(s);
      const at = ats[s] = temple(s);
      await tween(950, (k) => { goal[s].lerpVectors(grab, at, k); });               // підносить до скроні
      tremble = 1;
  }

  // гравець s тисне на курок: hit — постріл, інакше клац і револьвер їде суперникові
  async function shot(s, hit) {
      const p = players[s], grab = grabs[s], at = ats[s];
      tremble = 0;
      gun.userData.hammer.rotation.x = 0;
      gun.userData.drum.rotation.z += Math.PI / 3;
      if (hit) {
        audio.bang(); shake = 0.09; camGoal = far(s);
        const muzzle = gun.localToWorld(new THREE.Vector3(0, 0.05, 0.21));
        flash.position.copy(muzzle); spark.position.copy(muzzle);
        puffs.forEach((m, j) => { m.position.copy(muzzle); m.userData.v = new THREE.Vector3((Math.random() - 0.5) * 0.25, 0.25 + Math.random() * 0.3, (Math.random() - 0.5) * 0.25); m.userData.d = j * 0.04; });
        holder = -1;
        const from = gun.position.clone(), fromQ = gun.quaternion.clone(), side = s ? 1 : -1, drop = new THREE.Vector3(side * 0.42, TABLE_Y + 0.04, 0.3);
        setTimeout(() => !stopped && audio.thud(), 620);
        await tween(1100, (k, raw) => {
          flash.intensity = raw < 0.08 ? 60 : 60 * Math.max(0, 1 - raw * 5);
          spark.material.opacity = Math.max(0, 1 - raw * 7); spark.scale.setScalar(1 + raw * 6);
          puffs.forEach((m) => { const a = clamp((raw - m.userData.d) * 1.2, 0, 1); m.position.addScaledVector(m.userData.v, 0.012); m.scale.setScalar(0.5 + a * 2.2); m.material.opacity = a > 0 ? 0.35 * (1 - a) : 0; });
          const fall = clamp(raw * 1.5, 0, 1);
          p.model.rotation.x = -1.42 * fall * fall;                                  // падає навзнак
          armK[s] = Math.max(0, 1 - raw * 4);
          const g = clamp(raw * 2.2, 0, 1);
          gun.position.lerpVectors(from, drop, g * g); gun.quaternion.slerpQuaternions(fromQ, FLAT[s], g);
        });
        flash.intensity = 0;
      } else {
        audio.click();
        await wait(650);
        camGoal = WIDE;
        await tween(700, (k) => { goal[s].lerpVectors(at, grab, k); });            // кладе на стіл
        holder = -1;
        const fromQ = gun.quaternion.clone(), from = gun.position.clone();
        await tween(250, (k) => { gun.quaternion.slerpQuaternions(fromQ, FLAT[s], k); gun.position.lerpVectors(from, REST[s], k); });
        gun.userData.hammer.rotation.x = 0.6;
        await tween(520, (k) => { goal[s].lerpVectors(grab, REST[1 - s], k * 0.5).setY(grab.y); gun.position.lerpVectors(REST[s], REST[1 - s], k); gun.quaternion.slerpQuaternions(FLAT[s], FLAT[1 - s], k); });   // штовхає супернику
        tween(450, (k) => { armK[s] = 1 - k; });
      }
  }

  return {
    ready, spin, aim, shot,
    setView(v) { view = v; },
    setFear(k) { fear = k; },
    stop() {
      stopped = true; cancelAnimationFrame(raf);
      tweens.forEach((x) => x.res()); tweens = [];
      audio.close(); pmrem.dispose(); scene.environment?.dispose();
      scene.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh) { o.geometry?.dispose(); o.material?.dispose?.(); } });
      renderer.dispose();
    },
  };
}
