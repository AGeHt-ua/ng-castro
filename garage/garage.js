/* /garage — шоурум: вибір машини стрілками, клавіатурою, свайпом або зі стрічки; адреса зберігає вибір (#id) */
(() => {
  const CARS = window.CASTRO_CARS || [];
  const $ = (id) => document.getElementById(id);
  const stage = $("grStage");
  if (!stage || !CARS.length) return;

  const img = $("grCar");
  const rail = $("grRail");
  const tabs = [...document.querySelectorAll(".gr-tabs [data-cat]")];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const pad = (n) => String(n).padStart(2, "0");

  // ---------- Смуги характеристик: число з тексту картки, шкала — найкращий показник у парку ----------
  const num = (text, re) => {
    const m = re.exec(text || "");
    return m ? Number(m[1].replace(",", ".")) : null;
  };
  const stat = (car) => {
    const quick = car.quick.join(" | ");
    const accel = car.specs.find(([k]) => k === "0–100");
    return {
      hp: num(quick, /(\d+)\s*к\.с\./),
      top: num(quick, /(\d+)\s*км\/год/),
      accel: accel ? num(accel[1], /(\d+(?:[.,]\d+)?)\s*с/) : null,
    };
  };
  const stats = CARS.map(stat);
  const maxOf = (key) => Math.max(...stats.map((s) => s[key] || 0));
  const minOf = (key) => Math.min(...stats.map((s) => s[key] || Infinity));
  const MAX_HP = maxOf("hp"), MAX_TOP = maxOf("top"), MIN_ACCEL = minOf("accel");

  const bars = (car, s) => {
    const rows = [];
    const quickText = (re) => car.quick.find((q) => re.test(q));
    if (s.hp) rows.push(["Потужність", quickText(/к\.с\./), Math.pow(s.hp / MAX_HP, .6)]);
    if (s.top) rows.push(["Макс. швидкість", quickText(/км\/год/), s.top / MAX_TOP]);
    if (s.accel) rows.push(["Розгін 0–100", car.specs.find(([k]) => k === "0–100")[1], MIN_ACCEL / s.accel]);
    return rows;
  };

  // ---------- Стрічка ----------
  rail.innerHTML = "";
  const thumbs = CARS.map((car, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "gr-thumb";
    b.setAttribute("role", "option");
    b.setAttribute("aria-selected", "false");
    const im = document.createElement("img");
    im.src = car.img; im.alt = ""; im.loading = "lazy"; im.width = 1280; im.height = 800;
    const name = document.createElement("span");
    name.textContent = car.name;
    b.append(im, name);
    b.addEventListener("click", () => go(i));
    rail.append(b);
    return b;
  });

  // ---------- Стан ----------
  let filter = "all";
  let index = -1;
  let busy = 0;
  const visible = () => CARS.map((c, i) => i).filter((i) => filter === "all" || CARS[i].cat === filter);

  tabs.forEach((tab) => {
    const cat = tab.dataset.cat;
    tab.querySelector("small").textContent = cat === "all" ? CARS.length : CARS.filter((c) => c.cat === cat).length;
    tab.addEventListener("click", () => setFilter(cat));
  });

  function setFilter(cat, keepIndex){
    filter = cat;
    tabs.forEach((t) => t.setAttribute("aria-selected", String(t.dataset.cat === cat)));
    thumbs.forEach((t, i) => { t.hidden = cat !== "all" && CARS[i].cat !== cat; });
    $("grTotal").textContent = pad(visible().length);
    if (!keepIndex && !visible().includes(index)) go(visible()[0]);
    else paintPosition();
  }

  function paintPosition(){
    const pos = visible().indexOf(index) + 1;
    $("grPos").textContent = pad(pos);
    $("grNum").textContent = pad(pos);
  }

  function paint(car, i){
    img.src = car.img;
    img.alt = car.name;
    $("grCount").textContent = car.count;
    $("grRank").textContent = car.rank;
    $("grLine").textContent = car.line;
    $("grName").textContent = car.name;
    $("grNote").textContent = car.note;
    paintPosition();

    const s = stats[i];
    const barRows = bars(car, s);
    const barsBox = $("grBars");
    barsBox.innerHTML = "";
    barRows.forEach(([label, value, share]) => {
      const row = document.createElement("div");
      row.className = "gr-bar";
      const head = document.createElement("div");
      head.className = "gr-bar__head";
      const l = document.createElement("span"); l.textContent = label;
      const v = document.createElement("b"); v.textContent = value;
      head.append(l, v);
      const track = document.createElement("div");
      track.className = "gr-bar__track";
      const fill = document.createElement("i");
      track.append(fill);
      row.append(head, track);
      barsBox.append(row);
      // з нуля до значення — щоб смуга «набігала» при кожній зміні машини
      requestAnimationFrame(() => requestAnimationFrame(() => fill.style.setProperty("--v", Math.max(.04, Math.min(1, share)).toFixed(3))));
    });

    // решта коротких фактів — ті, що не пішли у смуги
    const used = new Set(barRows.map((r) => r[1]));
    const chips = $("grChips");
    chips.innerHTML = "";
    car.quick.filter((q) => !used.has(q)).forEach((q) => {
      const c = document.createElement("span"); c.textContent = q; chips.append(c);
    });

    const specs = $("grSpecs");
    specs.innerHTML = "";
    car.specs.filter(([, v]) => !used.has(v)).forEach(([k, v]) => {
      const d = document.createElement("div");
      const dt = document.createElement("dt"); dt.textContent = k;
      const dd = document.createElement("dd"); dd.textContent = v;
      d.append(dt, dd); specs.append(d);
    });

    thumbs.forEach((t, n) => t.setAttribute("aria-selected", String(n === i)));
    // гортаємо лише саму стрічку (scrollIntoView зсував би й сторінку)
    const t = thumbs[i];
    rail.scrollTo({ left: t.offsetLeft - (rail.clientWidth - t.offsetWidth) / 2, behavior: reduced.matches ? "auto" : "smooth" });
    document.title = `${car.name} • Гараж Family Castro`;
  }

  function preload(i){
    const list = visible();
    const at = list.indexOf(i);
    [list[(at + 1) % list.length], list[(at - 1 + list.length) % list.length]].forEach((n) => {
      if (n != null) new Image().src = CARS[n].img;
    });
  }

  function go(next, dir){
    if (next == null || next === index) return;
    const car = CARS[next];
    const first = index === -1;
    if (dir == null) dir = next > index ? 1 : -1;
    index = next;
    history.replaceState(null, "", "#" + car.id);

    if (first || reduced.matches) { paint(car, next); preload(next); return; }

    const token = ++busy;
    const out = dir > 0 ? "is-out-left" : "is-out-right";
    const pre = dir > 0 ? "is-pre-right" : "is-pre-left";
    stage.classList.remove("is-out-left", "is-out-right", "is-pre-left", "is-pre-right");
    stage.classList.add(out);
    setTimeout(() => {
      if (token !== busy) return;
      stage.classList.remove(out);
      stage.classList.add(pre);
      paint(car, next);
      const show = () => {
        if (token !== busy) return;
        void img.offsetWidth;
        stage.classList.remove(pre);
      };
      if (img.complete) requestAnimationFrame(show);
      else { img.addEventListener("load", show, { once: true }); img.addEventListener("error", show, { once: true }); }
      preload(next);
    }, 220);
  }

  const step = (dir) => {
    const list = visible();
    const at = list.indexOf(index);
    go(list[(at + dir + list.length) % list.length], dir);
  };

  $("grPrev").addEventListener("click", () => step(-1));
  $("grNext").addEventListener("click", () => step(1));

  document.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, select, [contenteditable]")) return;
    if (document.querySelector(".profile-modal.is-open, [role='dialog']:not([hidden])")) return;
    if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
  });

  // свайп по сцені
  let touchX = null, touchY = null;
  stage.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; touchY = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener("touchend", (e) => {
    if (touchX == null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    const dy = e.changedTouches[0].clientY - touchY;
    touchX = null;
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
  }, { passive: true });

  // посилання на конкретну машину
  const share = $("grShare");
  // на телефоні — системне меню «Поділитися»; на компʼютері швидше просто скопіювати
  const nativeShare = navigator.share && matchMedia("(pointer: coarse)").matches;
  if (nativeShare) share.textContent = "Поділитися";
  share.addEventListener("click", async () => {
    if (nativeShare) { navigator.share({ title: document.title, url: location.href }).catch(() => {}); return; }
    try {
      await navigator.clipboard.writeText(location.href);
      share.textContent = "Посилання скопійовано";
      share.classList.add("is-done");
    } catch {
      share.textContent = location.href;
    }
    setTimeout(() => { share.textContent = "Скопіювати посилання"; share.classList.remove("is-done"); }, 2200);
  });

  const fromHash = () => {
    const id = decodeURIComponent(location.hash.slice(1));
    const i = CARS.findIndex((c) => c.id === id);
    return i >= 0 ? i : 0;
  };
  window.addEventListener("hashchange", () => {
    const i = fromHash();
    if (!visible().includes(i)) setFilter("all", true);
    go(i);
  });

  setFilter("all", true);
  go(fromHash());
})();
