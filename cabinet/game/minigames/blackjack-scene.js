// 3D-стіл блекджека: сукно, карти, фішки й анімація роздачі. Лише показує те, що вже вирішив сервер.
// createBlackjackScene(canvas) → { ready, show(hand, instant), stop }. show сам знаходить нові карти й програє рухи; проміс — коли все лягло.
// Кадри малюються тільки під час руху — у спокої стіл не гріє телефон.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const CARD_W = 0.3, CARD_H = 0.42, CHIP_R = 0.075, CHIP_H = 0.02;
const HAND_Z = { dealer: -0.45, player: 0.42, second: 0.42 }, BET = [-0.13, 0.93], DOUBLE = [0.24, 0.93], TRAY = [0, -1.0], SHOE = new THREE.Vector3(1.35, 0.16, -0.72);
const TABLE = { x: 1.95, back: -1.12, front: 1.3 };                         // пряма сторона — дилера, дуга — гравця
const DISPLAY = 'Anton, Impact, "Arial Narrow", sans-serif', GOLD = "#f2c14e";
const SUIT = { S: "♠", H: "♥", D: "♦", C: "♣" };
const CHIPS = [[5000, "#d8a62c"], [1000, "#e0182d"], [500, "#6b2fa0"], [100, "#17171b"], [25, "#1f8a4c"], [5, "#2563a8"], [1, "#8d909b"]];
const ease = (k) => k * k * (3 - 2 * k);
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, ...o });

// Малюнок на canvas → текстура.
function paint(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const facePaint = (card) => (g, w, h) => {
  const rank = card[0] === "T" ? "10" : card[0], suit = SUIT[card[1]] + "\uFE0E", color = "HD".includes(card[1]) ? "#c8102e" : "#141418";
  g.fillStyle = "#f7f3ea"; g.fillRect(0, 0, w, h);
  g.fillStyle = color; g.textAlign = "center"; g.textBaseline = "middle";
  const corner = () => { g.font = `400 84px ${DISPLAY}`; g.fillText(rank, 48, 62); g.font = "62px serif"; g.fillText(suit, 48, 136); };
  corner(); g.save(); g.translate(w, h); g.rotate(Math.PI); corner(); g.restore();
  if ("JQK".includes(card[0])) {
    g.strokeStyle = "#c79a35"; g.lineWidth = 5; g.strokeRect(92, 46, w - 184, h - 92);
    g.font = `400 190px ${DISPLAY}`; g.fillText(rank, w / 2, h / 2 - 34); g.font = "88px serif"; g.fillText(suit, w / 2, h / 2 + 104);
  } else { g.font = "210px serif"; g.fillText(suit, w / 2, h / 2 + 8); }
};
const backPaint = (logo) => (g, w, h) => {
  g.fillStyle = "#f7f3ea"; g.fillRect(0, 0, w, h);
  g.fillStyle = "#8f0f1e"; g.fillRect(16, 16, w - 32, h - 32);
  g.save(); g.beginPath(); g.rect(16, 16, w - 32, h - 32); g.clip();
  g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 5;
  for (let i = -h; i < w + h; i += 30) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.moveTo(i, 0); g.lineTo(i - h, h); g.stroke(); }
  g.restore();
  g.strokeStyle = GOLD; g.lineWidth = 4; g.strokeRect(28, 28, w - 56, h - 56);
  if (logo) g.drawImage(logo, w / 2 - 85, h / 2 - 85, 170, 170);
};
// Сукно: напис дугою, місце для ставки, емблема. Координати — метри столу.
const feltPaint = (logo) => (g, w, h) => {
  const k = w / (TABLE.x * 2), X = (x) => (x + TABLE.x) * k, Z = (z) => (z - TABLE.back) * k;
  const bg = g.createRadialGradient(X(0), Z(0.1), 0, X(0), Z(0.1), TABLE.x * k);
  bg.addColorStop(0, "#560c19"); bg.addColorStop(1, "#24050a"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 24000; i++) { g.fillStyle = i % 2 ? "rgba(255,255,255,.025)" : "rgba(0,0,0,.06)"; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }   // ворс
  const arc = (text, z, size, color) => {                                  // центр дуги — за спиною дилера
    const R = 3.2, chars = [...text]; g.font = `400 ${size * k}px ${DISPLAY}`; g.fillStyle = color; g.textAlign = "center"; g.textBaseline = "middle";
    const gap = 0.018 * k, sizes = chars.map((c) => g.measureText(c).width + gap); let at = -sizes.reduce((a, b) => a + b, 0) / 2;
    chars.forEach((c, i) => { const a = (at + sizes[i] / 2) / (R * k); at += sizes[i]; g.save(); g.translate(X(Math.sin(a) * R), Z(z - R + Math.cos(a) * R)); g.rotate(-a); g.fillText(c, 0, 0); g.restore(); });
  };
  arc("БЛЕКДЖЕК ПЛАТИТЬ 3 ДО 2", -0.06, 0.125, GOLD);
  arc("ДИЛЕР ЗУПИНЯЄТЬСЯ НА 17", 0.09, 0.062, "rgba(255,255,255,.72)");
  g.strokeStyle = GOLD; g.lineWidth = 0.009 * k;
  g.beginPath(); g.arc(X(BET[0]), Z(BET[1]), 0.165 * k, 0, 7); g.stroke();
  g.globalAlpha = 0.45; g.beginPath(); g.arc(X(DOUBLE[0]), Z(DOUBLE[1]), 0.165 * k, 0, 7); g.stroke();
  g.fillStyle = GOLD; g.font = `400 ${0.1 * k}px ${DISPLAY}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("×2", X(DOUBLE[0]), Z(DOUBLE[1]));
  g.globalAlpha = 0.5;
  if (logo) for (const x of [-1.12, 1.12]) g.drawImage(logo, X(x) - 0.17 * k, Z(0.2) - 0.17 * k, 0.34 * k, 0.34 * k);
  g.globalAlpha = 1;
};

// Контур столу, розширений на d; y форми = −z столу.
function tableShape(d) {
  const s = new THREE.Shape(), X = TABLE.x + d;
  s.moveTo(-X, -TABLE.back + d); s.lineTo(-X, -TABLE.back - 0.25);
  s.absellipse(0, -TABLE.back - 0.25, X, TABLE.front - TABLE.back - 0.25 + d, Math.PI, Math.PI * 2, false);
  s.lineTo(X, -TABLE.back + d); s.closePath();
  return s;
}

export function createBlackjackScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x060608);
  const pmrem = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04); scene.environment = env.texture; pmrem.dispose();
  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 20);
  camera.position.set(0, 2.5, 2.0); camera.lookAt(0, 0, 0.17);
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const own = new Set([env]), keep = (x) => { own.add(x); return x; };        // усе, що треба звільнити у stop()
  const texture = (...a) => { const t = keep(paint(...a)); t.anisotropy = aniso; return t; };

  // світло
  scene.add(new THREE.HemisphereLight(0x9aa0b8, 0x1a1012, 0.4));
  const lamp = new THREE.SpotLight(0xffe0b8, 26, 9, 0.72, 0.6, 1.3);
  lamp.position.set(0, 3.6, 0.2); lamp.target.position.set(0, 0, 0.1); lamp.castShadow = true; lamp.shadow.mapSize.set(1024, 1024); lamp.shadow.bias = -0.0004; lamp.shadow.radius = 5;
  const rim = new THREE.PointLight(0xe0182d, 5, 6); rim.position.set(0, 1.2, -2.4);
  scene.add(lamp, lamp.target, rim);

  // стіл
  const add = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(keep(geo), keep(mat)); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
  const feltGeo = new THREE.ShapeGeometry(tableShape(0), 48), pos = feltGeo.attributes.position, uv = feltGeo.attributes.uv, depth = TABLE.front - TABLE.back;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + TABLE.x) / (TABLE.x * 2), (pos.getY(i) + TABLE.front) / depth);
  const felt = add(feltGeo.rotateX(-Math.PI / 2), std(0xffffff, { roughness: 0.95, envMapIntensity: 0.25 })); felt.castShadow = false;
  const ring = tableShape(0.13); ring.holes.push(tableShape(0));
  add(new THREE.ExtrudeGeometry(ring, { depth: 0.05, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 4, curveSegments: 48 }).rotateX(-Math.PI / 2), std(0x15100f, { roughness: 0.42 }), 0, -0.02, 0);
  const inlay = tableShape(0.004); inlay.holes.push(tableShape(-0.012));
  add(new THREE.ShapeGeometry(inlay, 48).rotateX(-Math.PI / 2), std(0xd8a62c, { metalness: 0.9, roughness: 0.3 }), 0, 0.003, 0).castShadow = false;
  // шуз, звідки їдуть карти, і лоток дилера з фішками
  const shoe = add(new THREE.BoxGeometry(0.36, 0.15, 0.5), std(0x0b0b0d, { roughness: 0.5, envMapIntensity: 0.4 }), SHOE.x + 0.05, 0.075, SHOE.z - 0.1); shoe.rotation.y = 0.35;
  const lip = add(new THREE.BoxGeometry(0.34, 0.02, 0.04), std(0xd8a62c, { metalness: 0.9, roughness: 0.3 }), SHOE.x - 0.05, 0.02, SHOE.z + 0.15); lip.rotation.y = 0.35;
  add(new THREE.BoxGeometry(1.1, 0.03, 0.2), std(0x101013, { roughness: 0.4 }), 0, 0.015, TRAY[1]);

  // фішки
  const chipGeo = keep(new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_H, 40));
  const chipMats = CHIPS.map(([value, color]) => {
    const edge = texture(512, 32, (g, w, h) => { g.fillStyle = color; g.fillRect(0, 0, w, h); g.fillStyle = "#f7f3ea"; for (let i = 0; i < 8; i++) g.fillRect(i * 64, 0, 26, h); });
    const top = texture(256, 256, (g) => {
      g.fillStyle = color; g.fillRect(0, 0, 256, 256); g.translate(128, 128); g.fillStyle = "#f7f3ea";
      for (let i = 0; i < 8; i++) { g.rotate(Math.PI / 4); g.fillRect(-15, -128, 30, 32); }
      g.beginPath(); g.arc(0, 0, 80, 0, 7); g.lineWidth = 6; g.strokeStyle = "#f7f3ea"; g.stroke();
      g.font = `400 ${value > 999 ? 58 : 70}px ${DISPLAY}`; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(value > 999 ? value / 1000 + "K" : value, 0, 4);
    });
    const face = keep(std(0xffffff, { map: top, roughness: 0.45 }));
    return [keep(std(0xffffff, { map: edge, roughness: 0.45 })), face, face];
  });
  for (let i = 0; i < 6; i++) for (let j = 0; j < 7; j++) {                 // запас дилера лежить у лотку рядами
    const c = new THREE.Mesh(chipGeo, chipMats[i]); c.rotation.z = Math.PI / 2; c.position.set(-0.45 + i * 0.165 + j * CHIP_H, 0.06, TRAY[1]); c.castShadow = true; scene.add(c);
  }
  // Купка на суму: найбільші номінали знизу, стовпчики по 6.
  const makeChips = (amount) => {
    const g = new THREE.Group(), list = [];
    CHIPS.forEach(([v], i) => { while (amount >= v) { amount -= v; list.push(i); } });
    const cols = Math.ceil(list.length / 6), spots = cols < 2 ? [[0, 0]] : [[-0.08, -0.05], [0.08, -0.05], [0, 0.085], [0.16, 0.085], [-0.16, 0.085], [0, -0.185]];
    list.forEach((m, i) => {
      const c = new THREE.Mesh(chipGeo, chipMats[m]), [x, z] = spots[Math.floor(i / 6) % spots.length];
      c.position.set(x + Math.sin(i * 7) * 0.004, CHIP_H / 2 + (i % 6) * CHIP_H, z + Math.cos(i * 5) * 0.004); c.rotation.y = i * 1.7; c.castShadow = c.receiveShadow = true; g.add(c);
    });
    return g;
  };

  // карти
  const cardShape = new THREE.Shape(), r = 0.022, x0 = -CARD_W / 2, y0 = -CARD_H / 2;
  cardShape.moveTo(x0 + r, y0); cardShape.lineTo(-x0 - r, y0); cardShape.absarc(-x0 - r, y0 + r, r, -Math.PI / 2, 0); cardShape.lineTo(-x0, -y0 - r); cardShape.absarc(-x0 - r, -y0 - r, r, 0, Math.PI / 2);
  cardShape.lineTo(x0 + r, -y0); cardShape.absarc(x0 + r, -y0 - r, r, Math.PI / 2, Math.PI); cardShape.lineTo(x0, y0 + r); cardShape.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5);
  const front = keep(new THREE.ShapeGeometry(cardShape, 6)), fp = front.attributes.position;
  for (let i = 0; i < fp.count; i++) front.attributes.uv.setXY(i, (fp.getX(i) - x0) / CARD_W, (fp.getY(i) - y0) / CARD_H);
  front.rotateX(-Math.PI / 2);
  const back = keep(front.clone().rotateZ(Math.PI));
  front.translate(0, 0.0012, 0); back.translate(0, -0.0012, 0);
  const backMat = keep(std(0xffffff, { roughness: 0.55, envMapIntensity: 0.4 })), faceMats = new Map();
  const faceMat = (card) => { if (!faceMats.has(card)) faceMats.set(card, keep(std(0xffffff, { map: texture(300, 420, facePaint(card)), roughness: 0.55, envMapIntensity: 0.4 }))); return faceMats.get(card); };
  const makeCard = (card) => {                                              // card = null — закрита: що на ній, браузер не знає
    const g = new THREE.Group(), f = new THREE.Mesh(front, card ? faceMat(card) : backMat), b = new THREE.Mesh(back, backMat);
    f.castShadow = b.castShadow = f.receiveShadow = b.receiveShadow = true; g.add(f, b); g.userData = { face: f, card };
    g.position.copy(SHOE); g.rotation.set(0, 0.35, Math.PI); scene.add(g);
    return g;
  };

  // рух: кадри йдуть лише поки є що рухати
  let stopped = false, raf = 0, tweens = [];
  const render = () => { if (!stopped) renderer.render(scene, camera); };
  const frame = () => {
    raf = 0; if (stopped) return;
    const now = performance.now(), done = [];
    for (const t of tweens) { const k = Math.min(1, Math.max(0, (now - t.t0) / t.ms)); t.fn(ease(k)); if (k === 1) done.push(t); }
    tweens = tweens.filter((t) => !done.includes(t)); render(); done.forEach((t) => t.res());
    if (tweens.length && !raf) raf = requestAnimationFrame(frame);
  };
  const tween = (ms, fn) => {
    if (stopped) return Promise.resolve();
    if (!ms) { fn(1); return Promise.resolve(); }
    return new Promise((res) => { tweens.push({ t0: performance.now(), ms, fn, res }); raf ||= requestAnimationFrame(frame); });
  };
  const slide = (o, x, y, z, ms, hop = 0) => { const from = o.position.clone(); return tween(ms, (k) => o.position.set(from.x + (x - from.x) * k, from.y + (y - from.y) * k + Math.sin(Math.PI * k) * hop, from.z + (z - from.z) * k)); };

  let id = null, settled = false, hands = { player: [], second: [], dealer: [] }, piles = [], doubled = false, split = false;
  const mark = add(new THREE.BoxGeometry(0.5, 0.006, 0.018), new THREE.MeshBasicMaterial({ color: 0xf2c14e }), 0, 0.006, 0.69); mark.visible = false;   // яка рука ходить після спліту
  // місце карти i з n: до чотирьох — поруч, далі — внапуск, щоб уміщались на телефоні
  const slot = (who, i, n) => { const two = split && who !== "dealer", gap = Math.min(CARD_W + 0.03, (two ? 0.46 : 0.95) / Math.max(1, n - 1)); return [(two ? (who === "second" ? 0.5 : -0.5) : 0) + (i - (n - 1) / 2) * gap, 0.006 + i * 0.004, HAND_Z[who]]; };
  const dealCard = async (who, card, ms) => {
    const list = hands[who], c = makeCard(card), n = list.push(c);
    list.slice(0, -1).forEach((o, i) => { slide(o, ...slot(who, i, n), ms * 0.6); });
    await Promise.all([slide(c, ...slot(who, n - 1, n), ms, 0.22), tween(ms, (k) => { c.rotation.y = 0.35 * (1 - k); c.rotation.z = card ? Math.PI * (1 - k) : Math.PI; })]);
  };
  const reveal = async (c, card, ms) => {
    c.userData.face.material = faceMat(card); c.userData.card = card;
    const y = c.position.y;
    await tween(ms, (k) => { c.rotation.z = Math.PI * (1 - k); c.position.y = y + Math.sin(Math.PI * k) * 0.2; });
  };
  const putChips = (amount, [x, z], from, ms) => { const g = makeChips(amount); g.position.set(from[0], 0.01, from[1]); scene.add(g); piles.push(g); return slide(g, x, 0.004, z, ms, 0.12); };
  const clear = async (ms) => {
    const cards = [...hands.dealer, ...hands.player, ...hands.second], old = [...cards, ...piles];
    hands = { player: [], second: [], dealer: [] }; piles = []; doubled = settled = split = mark.visible = false;
    await Promise.all(cards.map((c, i) => slide(c, -1.45, 0.02 + i * 0.003, -0.75, ms, 0.08)));
    scene.remove(...old);
  };

  async function show(hand, instant = false) {
    const t = (ms) => (instant ? 0 : ms);
    if (!hand || hand.id !== id) { await clear(t(350)); id = hand?.id ?? null; }
    if (!hand) return render();
    const { player, second, dealer } = hands, done = hand.status === "done";
    if (!piles.length && !settled) await putChips(hand.bet, BET, [BET[0], 1.7], t(350));
    if (!player.length) {                                                   // перша роздача: гравець, дилер, гравець, закрита
      await dealCard("player", hand.player[0], t(420)); await dealCard("dealer", hand.dealer[0], t(420));
      await dealCard("player", hand.second?.[0] ?? hand.player[1], t(420)); await dealCard("dealer", null, t(420));
    }
    if (!doubled && hand.stake > hand.bet) { doubled = true; await putChips(hand.stake - hand.bet, DOUBLE, [DOUBLE[0], 1.7], t(350)); }
    if (hand.second && !split) {                                            // спліт: друга карта пари відʼїжджає у власну руку
      split = true; second.push(player.pop());
      await Promise.all([slide(player[0], ...slot("player", 0, 1), t(450)), slide(second[0], ...slot("second", 0, 1), t(450), 0.08)]);
    }
    while (player.length < hand.player.length) await dealCard("player", hand.player[player.length], t(480));
    while (hand.second && second.length < hand.second.length) await dealCard("second", hand.second[second.length], t(480));
    mark.visible = !done && split; mark.position.x = hand.turn ? 0.5 : -0.5;
    if (done && !settled) {
      await tween(t(250), () => {});
      if (!dealer[1].userData.card) await reveal(dealer[1], hand.dealer[1], t(550));
      while (dealer.length < hand.dealer.length) { await tween(t(200), () => {}); await dealCard("dealer", hand.dealer[dealer.length], t(480)); }
      settled = true;
      await tween(t(350), () => {});
      const wins = [hand.result, hand.result2].filter((x) => x === "win").length, prize = split ? wins * hand.bet : hand.payout - hand.stake;
      if (prize > 0) { await putChips(prize, [-0.55, 0.93], TRAY, t(600)); await tween(t(350), () => {}); }
      const kept = (i) => !/lose|bust/.test(i === 1 && split ? hand.result2 : i < 2 ? hand.result : "win"), gone = piles; piles = [];
      await Promise.all(gone.map((g, i) => slide(g, kept(i) ? g.position.x : 0, 0.02, kept(i) ? 2.1 : TRAY[1], t(600), 0.06)));
      scene.remove(...gone);
    }
    render();
  }

  const fit = new ResizeObserver(() => {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    renderer.setSize(W, H, false); camera.aspect = W / H;
    camera.fov = 2 * Math.atan(Math.max(0.33, 0.335 / camera.aspect)) * (180 / Math.PI);   // на вузькому екрані ширше — карти вміщаються
    camera.updateProjectionMatrix(); render();
  });
  fit.observe(canvas);

  const logo = new Image(); logo.src = "/assets/castro-logo.webp";
  const dress = (img) => { felt.material.map = texture(1600, Math.round((1600 * depth) / (TABLE.x * 2)), feltPaint(img)); backMat.map = texture(300, 420, backPaint(img)); felt.material.needsUpdate = backMat.needsUpdate = true; render(); };
  const ready = logo.decode().then(() => logo, () => null).then((img) => { if (!stopped) dress(img); });

  return {
    ready, show,
    stop() {
      stopped = true; cancelAnimationFrame(raf); fit.disconnect();
      tweens.forEach((t) => t.res()); tweens = [];
      own.forEach((x) => x.dispose()); renderer.dispose();
    },
  };
}
