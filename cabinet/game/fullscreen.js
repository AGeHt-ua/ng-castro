// Повний екран для всіх ігор: досить кнопки з атрибутом data-full.
// У вікні <dialog> розгортається його вміст (сам dialog браузер на повний екран не пускає), на сторінці гри — уся сторінка.
// Де повного екрана для елементів немає (iPhone), вікно розтягується на всю сторінку класом is-full.
const paint = () => document.querySelectorAll("[data-full]").forEach((b) => {
  const dlg = b.closest("dialog"), on = dlg ? dlg.classList.contains("is-full") : !!document.fullscreenElement;
  b.hidden = !dlg && !document.fullscreenEnabled;
  b.setAttribute("aria-pressed", on);
  b.title = on ? "Згорнути" : "На весь екран";
});

const leave = (dlg) => {
  dlg?.classList.remove("is-full");
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  paint();
};

document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-full]");
  if (!b) return;
  const dlg = b.closest("dialog");
  if (dlg ? dlg.classList.contains("is-full") : document.fullscreenElement) return leave(dlg);
  dlg?.classList.add("is-full");
  (dlg ? dlg.firstElementChild : document.documentElement).requestFullscreen?.().catch(() => {});
  paint();
});
document.addEventListener("fullscreenchange", () => {                                        // вийшли через Esc
  if (!document.fullscreenElement) document.querySelectorAll("dialog.is-full").forEach((d) => d.classList.remove("is-full"));
  paint();
});
document.addEventListener("close", (e) => { if (e.target.classList?.contains("is-full")) leave(e.target); }, true);
new MutationObserver(paint).observe(document.body, { childList: true });                     // вікна ігор зʼявляються пізніше
paint();
