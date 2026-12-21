/* /info — Сімʼя Castro: статистика Discord, керівництво, автопарк, галерея (бічна навігація — у /castro.js) */
(() => {
  // ---------- Статистика Discord (онлайн / всього) ----------
  const onlineEl = document.getElementById("fcOnline2");
  const totalEl = document.getElementById("fcTotal2");
  const STATS_URL = "https://api.family-castro.com/api/family/stats";
  const WIDGET_URL = "https://discord.com/api/guilds/920571973535428628/widget.json";

  const NG_URL = "https://auth.family-castro.com/ng/public";

  // скільки людей у сімʼї — склад у грі з сервера NG (воркер збирає раз на хвилину)
  async function updateMembers(){
    try {
      const r = await fetch(NG_URL, { cache: "no-store" });
      if (!r.ok) return false;
      const j = await r.json();
      if (typeof j.members !== "number") return false;
      totalEl.textContent = j.members;
      return true;
    } catch (e) { return false; }
  }

  async function updateStats(){
    const hasMembers = await updateMembers();
    // 1) власний API дає total + online
    try {
      const r = await fetch(STATS_URL, { cache: "no-store" });
      if (r.ok) {
        const j = await r.json();
        if (typeof j.online === "number") onlineEl.textContent = j.online;
        if (typeof j.total === "number" && !hasMembers) totalEl.textContent = j.total;
        return;
      }
    } catch (e) {}

    // 2) фолбек: Discord Widget (лише online)
    try {
      const r = await fetch(WIDGET_URL, { cache: "no-store" });
      if (!r.ok) throw new Error();
      const data = await r.json();
      onlineEl.textContent = data.presence_count ?? "—";
    } catch (e) {
      onlineEl.textContent = "—";
    }
  }
  if (onlineEl && totalEl) {
    updateStats();
    setInterval(updateStats, 60000);
  }

  // ---------- Керівництво: розкриття картки ----------
  const crews = [...document.querySelectorAll(".crew")];
  crews.forEach((card) => {
    const btn = card.querySelector(".crew__btn");
    btn?.addEventListener("click", () => {
      const open = !card.classList.contains("is-open");
      crews.forEach((other) => {
        other.classList.remove("is-open");
        other.querySelector(".crew__btn")?.setAttribute("aria-expanded", "false");
      });
      card.classList.toggle("is-open", open);
      btn.setAttribute("aria-expanded", String(open));
    });
  });

  // підсвітка курсора (cursor.js) живе в body, а <dialog> малюється над усім — на час показу переносимо її всередину
  const pulseTo = (el) => { const p = document.querySelector(".castro-cursor-pulse"); if (p) el.append(p); };

  // ---------- Карта сімʼї на живій карті GTA 5 (/map/): точки ставить керівництво в кабінеті ----------
  const map = document.getElementById("fmMap");
  const mapBtn = document.querySelector("[data-map-open]");
  if (map && mapBtn) {
    const gtaEl = document.getElementById("fmGta");
    const zoomBtn = map.querySelector(".fm-map__zoom");
    const closeBtn = map.querySelector(".fm-map__close");
    const CALIB = { ax: 13.45, ay: 3.44, aX: -4000, aY: 8000, bx: 78.2, by: 99.53, bX: 4000, bY: -4000 };
    const DB = { settings: { mapStyle: "dark", mapCalib: CALIB }, spots: [] };
    const NEAR = 5, FAR = 12;
    let gta = null, zoomed = false, cur = null;
    // Точки сімʼї з кабінету (Керівництво → Керування). Клік по точці — підлітаємо до неї, внизу її назва й координати.
    const addr = map.querySelector(".fm-map__addr"), xy = map.querySelector(".fm-map__coords");
    const pick = (id) => {
      const p = DB.spots.find((s) => s.id === id); if (!p) return;
      cur = id;
      addr.innerHTML = "<small></small><b></b>"; addr.firstChild.textContent = p.note || "Точка сімʼї"; addr.lastChild.textContent = p.name;
      xy.innerHTML = "X <span></span> • Y <span></span>"; xy.children[0].textContent = p.X; xy.children[1].textContent = p.Y;
      zoomBtn.hidden = false;
      gta?.redraw({ selected: id });
    };
    fetch("https://auth.family-castro.com/board/points").then((r) => r.json()).then((d) => {
      for (const p of d.points || []) DB.spots.push({ ...p, id: "p" + p.id, water: "pt", r: p.icon ? 7 : 4,
        x: CALIB.ax + ((p.X - CALIB.aX) * (CALIB.bx - CALIB.ax)) / (CALIB.bX - CALIB.aX), y: CALIB.ay + ((p.Y - CALIB.aY) * (CALIB.by - CALIB.ay)) / (CALIB.bY - CALIB.aY) });
      if (gta) { gta.redraw(); if (!cur) start(); }
    }).catch(() => {});
    // перша точка — куди «підлітаємо» при відкритті; точок немає — просто вся карта
    const start = () => { if (DB.spots[0]) { pick(DB.spots[0].id); setZoom(false, true); } };

    const setZoom = (on, animate = true) => {
      zoomed = on;
      zoomBtn.setAttribute("aria-pressed", String(on));
      zoomBtn.textContent = on ? "↺ Віддалити" : "🔍 Наблизити";
      gta?.focus(cur, on ? FAR : NEAR, animate);
    };
    const ensureMap = async () => {
      if (gta) return gta;
      const mod = await import("/map/map.js?v=3");
      mod.configureMap({ getDb: () => DB, pref: (k, d) => d });
      gta = mod.mountMap(gtaEl, { labels: true, onSelect: (id) => { pick(id); setZoom(true); } });
      return gta;
    };
    const openMap = async () => {
      map.showModal();
      pulseTo(map);
      try {
        await ensureMap();
        // спершу вся карта, потім «підлітаємо» до першої точки
        gta.fit();
        requestAnimationFrame(() => setTimeout(start, 250));
      } catch (e) {
        gtaEl.innerHTML = '<p class="fm-map__err">Не вдалося завантажити карту. Спробуйте ще раз.</p>';
      }
    };
    // Esc, фокус і повернення фокуса робить сам <dialog>
    const closeMap = () => map.close();
    map.addEventListener("close", () => pulseTo(document.body));
    mapBtn.addEventListener("click", openMap);
    closeBtn.addEventListener("click", closeMap);
    zoomBtn.addEventListener("click", () => setZoom(!zoomed));
    map.addEventListener("click", (e) => { if (e.target === map) closeMap(); });
  }

  // ---------- Галерея: лайтбокс ----------
  const lb = document.getElementById("fmLightbox");
  const shots = [...document.querySelectorAll(".fm-gallery .shot")];
  if (lb && shots.length) {
    const img = lb.querySelector("img");
    const tag = lb.querySelector("figcaption small");
    const title = lb.querySelector("figcaption b");
    let index = 0;
    let touchX = 0;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const thumb = () => shots[index].querySelector("img");
    // фото «розгортається» з мініатюри в лайтбокс і назад; без View Transitions — звичайний показ
    const morph = (from, to, change) => {
      if (!document.startViewTransition || reduced.matches) return change();
      from.style.viewTransitionName = "fm-shot";
      document.startViewTransition(async () => {
        from.style.viewTransitionName = "";
        to.style.viewTransitionName = "fm-shot";
        change();
        await to.decode?.().catch(() => {});
      }).finished.finally(() => { to.style.viewTransitionName = ""; });
    };

    const show = (i) => {
      index = (i + shots.length) % shots.length;
      const shot = shots[index];
      const src = shot.querySelector("img");
      img.src = src.currentSrc || src.src;
      img.alt = src.alt;
      tag.textContent = shot.querySelector("small")?.textContent || "";
      title.textContent = src.alt;
    };
    const open = (i) => {
      show(i);
      morph(thumb(), img, () => { lb.showModal(); pulseTo(lb); });
    };
    const close = () => morph(img, thumb(), () => lb.close());
    lb.addEventListener("close", () => { img.removeAttribute("src"); pulseTo(document.body); });
    // Esc закриває <dialog> сам — перехоплюємо, щоб і він ішов через морфінг
    lb.addEventListener("cancel", (e) => { e.preventDefault(); close(); });

    const shareBtn = lb.querySelector(".fm-lb__share");
    if (shareBtn && navigator.share) {
      shareBtn.hidden = false;
      shareBtn.addEventListener("click", () => navigator.share({ title: img.alt, url: img.src }).catch(() => {}));
    }

    shots.forEach((shot, i) => shot.addEventListener("click", () => open(i)));
    lb.querySelector(".fm-lb__close").addEventListener("click", close);
    lb.querySelector(".fm-lb__nav--prev").addEventListener("click", () => show(index - 1));
    lb.querySelector(".fm-lb__nav--next").addEventListener("click", () => show(index + 1));
    lb.addEventListener("click", (e) => { if (e.target === lb) close(); });
    lb.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
    lb.addEventListener("touchend", (e) => {
      const dx = e.changedTouches[0].clientX - touchX;
      if (Math.abs(dx) > 50) show(index + (dx < 0 ? 1 : -1));
    });
    document.addEventListener("keydown", (e) => {
      if (!lb.open) return;
      if (e.key === "ArrowLeft") show(index - 1);
      if (e.key === "ArrowRight") show(index + 1);
    });
  }
})();
