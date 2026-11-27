// Малювання контуру на карті: «Олівець» (обвести мишкою, лінія згладжується), «Точки» (тягнути, «+» — додати,
// подвійний клік — прибрати), «Рух» (просто рухати карту).
//
//   import { mountMap } from "/map/map.js";
//   import { startDrawing } from "/map/draw.js";
//   const map = mountMap(el, {});
//   const d = startDrawing(map, el, { shape: [], color: "fresh", onChange: (shape) => … });
//   d.shape  — поточний контур, масив [[x, y], …] у «канонічних %» карти;
//   d.stop() — прибрати панель і вийти з режиму малювання.
export function startDrawing(map, el, { id = "draw", shape = [], color = "fresh", onChange } = {}) {
  const state = { shape: shape.map((p) => [...p]), mode: shape.length >= 3 ? "points" : "pencil" };
  const bar = document.createElement("div");
  bar.className = "map__drawbar";
  el.appendChild(bar);

  function apply() {
    map.redraw({
      selected: id,
      edit: {
        id, shape: state.shape, mode: state.mode, water: color,
        onChange: (sh) => {
          state.shape = sh;
          if (state.mode === "pencil") { state.mode = "points"; apply(); }
          render(); onChange?.(state.shape);
        },
      },
    });
    render();
  }
  function render() {
    bar.innerHTML = `<div class="seg"><button data-m="pencil" class="${state.mode === "pencil" ? "on" : ""}">✏️ Олівець</button><button data-m="points" class="${state.mode === "points" ? "on" : ""}" ${state.shape.length < 3 ? "disabled" : ""}>⬤ Точки</button><button data-m="view" class="${state.mode === "view" ? "on" : ""}">✋ Рух</button></div>
      <span class="hint">${state.mode === "pencil" ? "Обведіть контур мишкою, не відпускаючи кнопку. Масштаб — коліщатком." : state.mode === "points" ? "Тягніть точки; «+» між ними — додати; подвійний клік — прибрати." : "Рухайте карту, щоб краще бачити."}</span>
      <span class="dim">${state.shape.length >= 3 ? state.shape.length + " точок" : "контур не намальовано"}</span>`;
    bar.querySelectorAll("[data-m]").forEach((b) => (b.onclick = () => { state.mode = b.dataset.m; apply(); }));
  }
  apply();

  return {
    get shape() { return state.shape; },
    setColor(c) { color = c; apply(); },
    clear() { state.shape = []; state.mode = "pencil"; apply(); onChange?.(state.shape); },
    stop() { bar.remove(); map.redraw({ edit: null, selected: null }); },
  };
}
