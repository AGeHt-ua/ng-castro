# Карта GTA 5

Карта для сайту family-castro.com: плитки, рушій (зум, перетягування, ігрові координати, контури) і малювання контурів.

## Файли
- `tiles/gta/{z}_{x}_{y}.jpg` — **темна** мінікарта GTA 5, відрендерена з файлів гри (рівні 0–6, 2049 плиток;
  рівень 6 — 8192×12288 px, 0,90538 px/м; лівий верхній кут X −4151.55, Y 8465.44).
- `tiles/road/{z}-{x}_{y}.png` — **«Дороги»**, [CreepPork/GTAV-Maps](https://github.com/CreepPork/GTAV-Maps) (MIT), рівні 0–6, 5500×5500 px на рівні 6.
- `map.js` — рушій: `mountMap(el, opts)` → `{ redraw, focus, fit, center, destroy }`; `MAP_STYLES`, `toWorld/fromWorld`, `smoothPath`, `shapeCenter`.
- `draw.js` — `startDrawing(map, el, { shape, color, onChange })`: «Олівець», «Точки», «Рух».
- `map.css` — стилі карти, контурів і панелі малювання.
- `tools/GtaMapRender.cs` — рендер темної карти з файлів гри (CodeWalker.Core + System.Drawing).

## Підключення
```html
<link rel="stylesheet" href="/map/map.css">
<div id="map" style="height:600px"></div>
<script type="module">
  import { mountMap, configureMap } from "/map/map.js";
  import { startDrawing } from "/map/draw.js";
  configureMap({ getDb: () => ({ settings: { mapCalib: CALIB }, spots: [] }) });
  const el = document.getElementById("map");
  const map = mountMap(el, {});
  // const d = startDrawing(map, el, { onChange: (shape) => console.log(shape) });
</script>
```

Координати точок і контурів — «канонічні %» (від квадрата карти «Дороги»). Зв'язок з ігровими X/Y задає калібрування:
```js
const CALIB = { ax: 13.45, ay: 3.44, aX: -4000, aY: 8000, bx: 78.2, by: 99.53, bX: 4000, bY: -4000 };
```
Точки задаються як `{ id, name, x, y, water: "fresh"|"salt", shape?: [[x, y], …] }` — з `shape` малюються контуром.
