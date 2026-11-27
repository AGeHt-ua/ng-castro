// Тренажер реакції: 1) закид у потрібний момент; 2) підсікання після клювання.
import { pref, setPref } from "../store.js";
import { $ } from "../ui.js";

export function render(root) {
  let raf = 0, timers = [];
  const best = pref("trainerBest", { cast: 0, hook: 0 });

  root.innerHTML = `<div class="wrap">
    <a class="crumb" href="#builder">Інструменти</a>
    <h1 class="h1">Тренажер</h1>
    <p class="lead">Потренуйте таймінг закиду й швидкість підсікання, щоб менше риби сходило з гачка. Найкращі результати зберігаються в профілі цього браузера.</p>
    <div class="grid g2">
      <div class="card"><div class="h2">Крок 1 — Закид</div>
        <p class="dim" style="margin-top:-6px">Біле коло стискається. Клікніть, коли воно збіжиться з золотим.</p>
        <div class="ring" id="cast"><div class="ring__target"></div><div class="ring__moving" id="castRing"></div></div>
        <div class="row" style="justify-content:center"><b id="castRes">Клікніть по полю, щоб почати</b></div>
        <p class="note" style="text-align:center">Рекорд точності: <b id="castBest">${best.cast ? best.cast + "%" : "—"}</b></p>
      </div>
      <div class="card"><div class="h2">Крок 2 — Підсікання</div>
        <p class="dim" style="margin-top:-6px">Чекайте, поки поплавок різко смикнеться, і клікніть якнайшвидше. Ранній клік — риба злякалась.</p>
        <div class="wave" id="hook" style="height:220px"><div class="float" id="float"></div></div>
        <div class="row" style="justify-content:center;margin-top:10px"><b id="hookRes">Клікніть по воді, щоб закинути</b></div>
        <p class="note" style="text-align:center">Рекорд реакції: <b id="hookBest">${best.hook ? best.hook + " мс" : "—"}</b></p>
      </div>
    </div>
    <div class="card" style="margin-top:14px"><div class="h2">Поради</div>
      <ul class="muted" style="margin:0;padding-left:18px;line-height:1.8">
        <li>Ставте глибину гачка з «Де клює» — на неправильній глибині клює слабше.</li>
        <li>Наживку беріть під головну рибу точки, а не найдорожчу.</li>
        <li>Важку рибу не тягніть безперервно — давайте волосіні відпочити.</li>
        <li>Записуйте улов у «Мій улов» одразу після продажу, поки пам'ятаєте суму.</li>
      </ul></div>
  </div>`;

  // --- закид ---
  const cast = $("#cast", root), ring = $("#castRing", root), castRes = $("#castRes", root);
  let castState = "idle", t0 = 0;
  const DUR = 1600, TARGET = 70, START = 200;
  const sizeAt = (t) => START - (START - 30) * ((t % DUR) / DUR);
  function anim() { const s = sizeAt(performance.now() - t0); ring.style.width = ring.style.height = s + "px"; raf = requestAnimationFrame(anim); }
  cast.onclick = () => {
    if (castState !== "run") { castState = "run"; t0 = performance.now(); castRes.textContent = "Чекайте… клік!"; cancelAnimationFrame(raf); anim(); return; }
    cancelAnimationFrame(raf); castState = "idle";
    const s = sizeAt(performance.now() - t0);
    const acc = Math.max(0, Math.round(100 - (Math.abs(s - TARGET) / TARGET) * 100));
    castRes.innerHTML = acc >= 90 ? `<span class="green">Ідеально! ${acc}%</span>` : acc >= 70 ? `<span class="gold">Добре: ${acc}%</span>` : `<span class="red">Мимо: ${acc}%</span>`;
    if (acc > best.cast) { best.cast = acc; setPref("trainerBest", best); $("#castBest", root).textContent = acc + "%"; }
  };

  // --- підсікання ---
  const hook = $("#hook", root), fl = $("#float", root), hookRes = $("#hookRes", root);
  let hookState = "idle", biteAt = 0;
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  hook.onclick = () => {
    if (hookState === "idle") {
      hookState = "wait"; hookRes.textContent = "Чекаємо клювання…"; fl.classList.remove("bite");
      // хибні посмикування
      for (let i = 0; i < 3; i++) timers.push(setTimeout(() => { fl.style.transform = "translateY(3px)"; setTimeout(() => (fl.style.transform = ""), 120); }, 600 + Math.random() * 2500));
      timers.push(setTimeout(() => { hookState = "bite"; biteAt = performance.now(); fl.classList.add("bite"); hookRes.innerHTML = `<span class="gold">Клює!</span>`; timers.push(setTimeout(() => { if (hookState === "bite") { hookState = "idle"; fl.classList.remove("bite"); hookRes.innerHTML = `<span class="red">Зійшла… занадто повільно</span>`; } }, 900)); }, 1800 + Math.random() * 3500));
      return;
    }
    if (hookState === "wait") { clear(); hookState = "idle"; fl.style.transform = ""; hookRes.innerHTML = `<span class="red">Зарано — риба злякалась</span>`; return; }
    if (hookState === "bite") {
      clear(); hookState = "idle"; fl.classList.remove("bite");
      const ms = Math.round(performance.now() - biteAt);
      hookRes.innerHTML = ms < 300 ? `<span class="green">Підсікли! ${ms} мс</span>` : `<span class="gold">Є! ${ms} мс</span>`;
      if (!best.hook || ms < best.hook) { best.hook = ms; setPref("trainerBest", best); $("#hookBest", root).textContent = ms + " мс"; }
    }
  };

  return () => { cancelAnimationFrame(raf); clear(); };
}
