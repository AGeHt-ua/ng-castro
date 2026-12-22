/* Каса кабінету: кнопки «Поповнити» / «Вивести» під рахунком і черга заявок у «Керівництво → Каса».
   Поповнення зараховується після підтвердження керівництвом; вивід списується одразу й повертається, якщо відхилили (Worker: src/cash.js). */
const API = "https://auth.family-castro.com";
const isDemo = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get("demo");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => `$${Number(n || 0).toLocaleString("en-US")}`;
const when = (ms) => new Date(ms).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const ERR = {
  network: "Немає звʼязку з сервером.", unauthorized: "Сесія закінчилась — увійди знову.", forbidden: "Це доступно лише керівництву.",
  bad_amount: "Вкажи суму від $1 до $10,000,000.", shot_required: "Додай скріншот поповнення казни.", bad_type: "Потрібне зображення: JPG, PNG або WEBP.",
  too_big: "Скріншот завеликий.", insufficient: "На рахунку недостатньо грошей.", too_many_pending: "У тебе вже 3 заявки на розгляді — дочекайся рішення.",
  own_request: "Власну заявку має підтвердити інший керівник.", already_reviewed: "Цю заявку вже розглянули.", not_found: "Заявку не знайдено.",
};
const errText = (c) => ERR[c] || "Помилка: " + c;
const KIND = { deposit: "Поповнення", withdraw: "Вивід" };
const STATUS = { pending: "на розгляді", accepted: "підтверджено", rejected: "відхилено" };

function toast(text, ok = true) {
  const t = document.createElement("div");
  t.className = "ct-toast" + (ok ? "" : " is-err"); t.textContent = text;
  document.body.appendChild(t); setTimeout(() => t.remove(), 3600);
}

const api = isDemo ? demoApi() : async (method, path, body) => {
  let r;
  try { r = await fetch(API + path, { method, credentials: "include", cache: "no-store", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error("network"); }
  const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
  if (!d.ok) throw new Error(d.error || "server_error");
  return d;
};
// Скріншот — тим самим шляхом, що й у звітах: стискаємо в браузері (до 1600 px, JPEG) і кладемо в /contracts/shot.
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error("bad_type"); });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return await new Promise((res) => c.toBlob(res, "image/jpeg", 0.82));
}
const upload = isDemo
  ? (blob) => new Promise((res) => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(blob); })
  : async (blob) => {
    let r; try { r = await fetch(API + "/contracts/shot", { method: "POST", credentials: "include", headers: { "Content-Type": blob.type }, body: blob }); }
    catch { throw new Error("network"); }
    const d = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
    if (!d.ok) throw new Error(d.error || "server_error");
    return d.id;
  };
const shotSrc = (id) => (isDemo ? id : `${API}/contracts/shot/${id}`);

// ---------- модальне вікно заявки ----------
function openForm(kind) {
  const dep = kind === "deposit";
  const m = document.createElement("div");
  m.className = "ct-modal";
  m.innerHTML = `<form class="ct-modal__box cash-box">
    <h3>${dep ? "Поповнити рахунок" : "Вивести гроші"}</h3>
    <p class="cash-hint">${dep
      ? "Закинь суму в казну сімʼї на сервері, зроби скріншот поповнення й прикріпи його сюди. Гроші зʼявляться на рахунку, щойно керівництво підтвердить заявку."
      : "Вкажи, скільки хочеш вивести. Суму спишемо з рахунку одразу, а керівництво видасть гроші в грі. Якщо заявку відхилять — гроші повернуться на рахунок."}</p>
    ${dep ? `<div class="cash-shot"><label class="cx-drop"><input type="file" name="shot" accept="image/*" required><b>＋</b><span>Додати скріншот</span><small>JPG, PNG, WEBP</small></label></div>` : ""}
    <label>${dep ? "На скільки поповнив, $" : "Сума виводу, $"}<input name="amount" type="number" inputmode="numeric" min="1" max="10000000" step="1" required placeholder="0"></label>
    <div class="ct-actions ct-actions--end"><button type="button" class="ct-btn ct-btn--ghost" data-close>Скасувати</button><button class="ct-btn">Надіслати на підтвердження</button></div>
    <div class="cash-mine" data-mine></div>
  </form>`;
  const close = () => { m.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  m.addEventListener("click", (e) => { if (e.target === m || e.target.closest("[data-close]")) close(); });
  m.addEventListener("change", (e) => {
    if (e.target.name !== "shot" || !e.target.files[0]) return;
    const drop = e.target.closest(".cx-drop");
    drop.style.backgroundImage = `url("${URL.createObjectURL(e.target.files[0])}")`;
    drop.classList.add("has-file");
    drop.querySelector("span").textContent = "Замінити скріншот";
  });
  m.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector("button:not([type])");
    const amount = Math.trunc(Number(f.amount.value));
    if (!(amount > 0)) return toast(ERR.bad_amount, false);
    btn.disabled = true;
    try {
      const shot = dep ? await upload(await shrink(f.shot.files[0])) : undefined;
      await api("POST", "/contracts/cash/request", { kind, amount, shot });
      toast("Заявку надіслано керівництву на підтвердження");
      window.dispatchEvent(new Event("castro:wallet"));
      close();
    } catch (err) { toast(errText(err.message), false); btn.disabled = false; }
  });
  document.body.appendChild(m);
  m.querySelector("[name=amount]").focus();
  // останні заявки — щоб було видно, що вже на розгляді
  api("GET", "/contracts/cash/state").then((d) => {
    const box = m.querySelector("[data-mine]");
    if (box && d.mine.length) box.innerHTML = `<h4>Твої заявки</h4><ul>${d.mine.slice(0, 5).map((r) =>
      `<li><span>${KIND[r.kind]} · ${when(r.ts)}</span><b>${money(r.amount)}</b><em class="is-${r.status}">${STATUS[r.status] || esc(r.status)}</em></li>`).join("")}</ul>`;
  }).catch(() => {});
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-cash]"); if (b) openForm(b.dataset.cash); });

// ---------- черга заявок у панелі керівництва (staff.js → вкладка «Каса») ----------
export async function mountQueue(el, onChange) {
  if (!el) return;
  const draw = async () => {
    let d;
    try { d = await api("GET", "/contracts/cash/state"); }
    catch (e) { el.innerHTML = `<div class="ct-empty">${esc(errText(e.message))}</div>`; return; }
    el.innerHTML = d.queue.length ? `<div class="cash-queue">${d.queue.map((r) => `
      <article class="cb-card cash-req">
        ${r.shot ? `<a class="cash-req__shot" href="${esc(shotSrc(r.shot))}" target="_blank" rel="noopener"><img src="${esc(shotSrc(r.shot))}" alt="Скріншот поповнення казни" loading="lazy"></a>` : ""}
        <div class="cash-req__body">
          <span class="ct-issuer">${KIND[r.kind]} · ${when(r.ts)}</span>
          <b class="cash-req__sum">${r.kind === "deposit" ? "+" : "−"}${money(r.amount)}</b>
          <span class="cash-req__who">${esc(r.userName)} · на рахунку ${money(r.balance)}</span>
          <p class="sf-note">${r.kind === "deposit" ? "Звір скріншот: чи надійшла ця сума в казну сімʼї." : r.amount > r.balance ? "На рахунку вже бракує грошей — підтвердити не вийде." : "Видай гроші в грі й підтвердь. Суму вже списано з рахунку; відхилиш — вона повернеться."}</p>
          <div class="ct-actions"><button class="ct-btn" data-cash-ok="${esc(r.id)}">✓ Підтвердити</button><button class="ct-btn ct-btn--ghost" data-cash-no="${esc(r.id)}">Відхилити</button></div>
        </div>
      </article>`).join("")}</div>` : `<div class="ct-empty">Заявок на поповнення чи вивід немає.</div>`;
  };
  el.onclick = async (e) => {
    const b = e.target.closest("[data-cash-ok],[data-cash-no]");
    if (!b || b.disabled) return;
    const accept = b.dataset.cashOk !== undefined;
    el.querySelectorAll("button").forEach((x) => { x.disabled = true; });
    try {
      await api("POST", "/contracts/cash/review", { id: accept ? b.dataset.cashOk : b.dataset.cashNo, accept });
      toast(accept ? "Підтверджено — рахунок оновлено" : "Заявку відхилено");
      window.dispatchEvent(new Event("castro:wallet"));
    } catch (err) { toast(errText(err.message), false); }
    await draw();
    onChange?.();
  };
  await draw();
}

// ---------- демо (localhost ?demo=1): заявки й рахунок у localStorage, без перевірки залишку ----------
function demoApi() {
  const KEY = "castro.cash.demo.v1", me = { id: "916397417421738034", name: "Dominic Castro" };
  let st; try { st = JSON.parse(localStorage.getItem(KEY)); } catch {}
  st ||= { reqs: [], ledger: [] };
  return async (method, path, body) => {
    if (path.endsWith("/state")) return { ok: true, mine: st.reqs.slice().reverse(), queue: st.reqs.filter((r) => r.status === "pending").map((r) => ({ ...r, balance: 0 })) };
    if (path.endsWith("/request")) st.reqs.push({ id: String(Date.now()), userId: me.id, userName: me.name, kind: body.kind, amount: body.amount, shot: body.shot || "", status: "pending", ts: Date.now() });
    else {
      const r = st.reqs.find((x) => x.id === body.id && x.status === "pending");
      if (!r) throw new Error("already_reviewed");
      r.status = body.accept ? "accepted" : "rejected";
      if (body.accept) st.ledger.push({ userId: r.userId, userName: r.userName, amount: r.kind === "deposit" ? r.amount : -r.amount, kind: "cash", ref: "cash:" + r.id });
    }
    try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {}
    return { ok: true };
  };
}
