/* =====================================================================
   auth.js — Oturum yönetimi, rol kontrolü ve ortak arayüz yardımcıları
   config.js'ten SONRA yüklenmelidir.
   ===================================================================== */
(function () {
  "use strict";
  const { DB, escapeHtml } = window.TK;

  /* ============================ OTURUM ============================ */

  /** Aktif oturumdaki kullanıcıyı döndürür (devre dışı/silinmişse null) */
  function currentUser() {
    const s = DB.getSession();
    if (!s) return null;
    const u = DB.getUser(s.uid);
    if (!u || u.disabled) return null;
    return DB.publicUser(u);
  }

  const LOGIN_PAGE = { member: "uye-giris.html", admin: "admin-giris.html" };

  /**
   * Giriş: her giriş sayfası yalnızca kendi rolünü kabul eder.
   * expectedRole: "member" (uye-giris.html) | "admin" (admin-giris.html)
   */
  async function login(email, password, expectedRole) {
    const user = await DB.authenticate(email, password);
    if (expectedRole && user.role !== expectedRole) {
      const e = new Error(expectedRole === "admin"
        ? "Bu hesabın yönetici yetkisi yok. Üye girişi için ana giriş sayfasını kullanın."
        : "Bu bir yönetici hesabı. Lütfen yönetici giriş sayfasını kullanın.");
      e.userMessage = e.message;
      e.wrongPortal = true;
      throw e;
    }
    DB.setSession(user);
    return user;
  }

  let leaving = false;

  let pageRole = "member";

  async function logout() {
    leaving = true;
    await DB.clearSession();
    location.replace(LOGIN_PAGE[pageRole] || "uye-giris.html");
  }

  function redirectByRole(user) {
    location.replace(user.role === "admin" ? "kort-yonetim.html" : "member.html");
  }

  /**
   * Sayfa koruması. requiredRole: "admin" | "member"
   * - Oturum yoksa giriş sayfasına
   * - Rol uyuşmuyorsa kendi paneline yönlendirir
   * - Oturum süresince hesap silinir/devre dışı kalır/rolü değişirse anında çıkış ya da yönlendirme yapar
   */
  function guardPage(requiredRole) {
    pageRole = requiredRole;
    const loginPage = LOGIN_PAGE[requiredRole];
    DB.ensureCurrentWeek();
    const user = currentUser();
    if (!user) {
      const had = DB.getSession() || DB._disabledAtLoad;
      DB.clearSession().finally(() => location.replace(loginPage + (had ? "?e=disabled" : "")));
      return null;
    }
    if (user.role !== requiredRole) { redirectByRole(user); return null; }

    DB.subscribe(key => {
      if (leaving || (key !== DB.KEYS.users && key !== DB.KEYS.session)) return;
      const u = currentUser();
      if (!u) {
        leaving = true;
        DB.clearSession().finally(() => location.replace(loginPage + "?e=disabled"));
      } else if (u.role !== requiredRole) { leaving = true; redirectByRole(u); }
    });
    // Pazar 23:59 kontrolü: sayfa açık kaldığı sürece dakikada bir
    setInterval(() => DB.ensureCurrentWeek(), 30 * 1000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) DB.ensureCurrentWeek(); });
    return user;
  }

  /* ============================ ARAYÜZ ============================ */
  const ICONS = {
    logout: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/>',
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    court: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16M3 12h18M7 8v8M17 8v8"/>',
    lesson: '<path d="M4 19.5V6a2 2 0 0 1 2-2h12v15.5"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H18"/><path d="M8 8h6M8 12h4"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17.5" cy="9" r="2.5"/><path d="M16 14.2a5 5 0 0 1 5.5 4.8"/>',
    settings: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    close: '<path d="M18 6L6 18M6 6l12 12"/>',
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>',
    eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L21 2M16 7l3 3M18.5 4.5l2 2"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    refresh: '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
    ball: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6c3.5 3.5 3.5 9.3 0 12.8M18.4 5.6c-3.5 3.5-3.5 9.3 0 12.8"/>',
    brush: '<path d="M9.06 11.9l8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/>',
    alert: '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 7l-10 6L2 7"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5M12 3v12"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'
  };

  function icon(name, size) {
    size = size || 20;
    return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
  }

  function hydrateIcons(root) {
    (root || document).querySelectorAll("[data-icon]").forEach(el => {
      if (el.dataset.iconDone) return;
      el.insertAdjacentHTML("afterbegin", icon(el.dataset.icon, +(el.dataset.iconSize || 20)));
      el.dataset.iconDone = "1";
    });
  }

  /* ---------- Bildirim (toast) ---------- */
  function toast(message, type, ms) {
    type = type || "success";
    let host = document.getElementById("toast-host");
    if (!host) { host = document.createElement("div"); host.id = "toast-host"; host.setAttribute("aria-live", "polite"); document.body.appendChild(host); }
    const t = document.createElement("div");
    t.className = `toast toast-${type}`;
    t.innerHTML = `${icon(type === "success" ? "check" : type === "error" ? "alert" : "info", 18)}<span>${escapeHtml(message)}</span>`;
    host.appendChild(t);
    requestAnimationFrame(() => t.classList.add("show"));
    setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, ms || 3600);
  }

  function hideLoader() {
    const l = document.getElementById("page-loader");
    if (l) { l.classList.add("hide"); setTimeout(() => l.remove(), 450); }
  }

  /** Buton "yükleniyor" durumu (kısa bir animasyon gösterip işlemi çalıştırır) */
  async function withBusy(btn, fn) {
    if (!btn) return fn();
    if (btn.disabled) return;
    const old = btn.innerHTML;
    btn.disabled = true;
    btn.classList.add("is-busy");
    btn.innerHTML = `<span class="spinner"></span><span>${btn.dataset.busy || "İşleniyor…"}</span>`;
    try {
      await new Promise(r => setTimeout(r, 250));
      return await fn();
    } finally {
      if (document.body.contains(btn)) { btn.disabled = false; btn.classList.remove("is-busy"); btn.innerHTML = old; }
    }
  }

  /* ---------- Modal ---------- */
  function openModal(o) {
    closeModal();
    const wrap = document.createElement("div");
    wrap.className = "modal-backdrop";
    wrap.id = "modal";
    wrap.innerHTML = `
      <div class="modal modal-${o.size || "md"}" role="dialog" aria-modal="true" aria-label="${escapeHtml(o.title)}">
        <div class="modal-head"><h3>${escapeHtml(o.title)}</h3><button class="icon-btn" data-close aria-label="Kapat">${icon("close")}</button></div>
        <div class="modal-body">${o.body}</div>
        ${o.footer ? `<div class="modal-foot">${o.footer}</div>` : ""}
      </div>`;
    document.body.appendChild(wrap);
    document.body.classList.add("no-scroll");
    requestAnimationFrame(() => wrap.classList.add("show"));
    wrap.addEventListener("mousedown", e => { if (e.target === wrap) closeModal(); });
    wrap.addEventListener("click", e => { if (e.target.closest("[data-close]")) closeModal(); });
    wrap._esc = e => { if (e.key === "Escape") closeModal(); };
    document.addEventListener("keydown", wrap._esc);
    hydrateIcons(wrap);
    if (o.onOpen) o.onOpen(wrap);
    const f = wrap.querySelector("input:not([type=hidden]),select,textarea");
    if (f && window.matchMedia("(min-width: 760px)").matches) f.focus({ preventScroll: true });
    return wrap;
  }
  function closeModal() {
    const m = document.getElementById("modal");
    if (!m) return;
    document.removeEventListener("keydown", m._esc);
    if (m._onClose) m._onClose();
    m.remove();
    document.body.classList.remove("no-scroll");
  }

  function confirmDialog(o) {
    return new Promise(resolve => {
      let done = false;
      const m = openModal({
        title: o.title || "Emin misiniz?", size: "sm",
        body: `<div class="confirm-box ${o.danger ? "is-danger" : ""}">${icon(o.danger ? "alert" : "info", 26)}<p>${escapeHtml(o.message)}</p></div>`,
        footer: `<button class="btn btn-ghost" data-close>Vazgeç</button><button class="btn ${o.danger ? "btn-danger" : "btn-primary"}" id="confirm-ok">${escapeHtml(o.confirmText || "Onayla")}</button>`
      });
      m._onClose = () => { if (!done) resolve(false); };
      m.querySelector("#confirm-ok").addEventListener("click", () => { done = true; closeModal(); resolve(true); });
    });
  }

  function errorMessage(err) {
    return (err && (err.userMessage || err.message)) || "Beklenmeyen bir hata oluştu.";
  }

  function initials(s) {
    s = String(s || "").trim();
    if (!s) return "?";
    const parts = s.includes("@") ? [s[0]] : s.split(/\s+/).slice(0, 2).map(p => p[0]);
    return parts.join("").toLocaleUpperCase("tr-TR");
  }

  /** Mobil yan menü aç/kapa */
  function setupSidebar() {
    const sb = document.getElementById("sidebar");
    const open = document.getElementById("menu-open");
    const scrim = document.getElementById("sidebar-scrim");
    if (!sb || !open) return;
    const set = v => { document.body.classList.toggle("sidebar-open", v); open.setAttribute("aria-expanded", v); };
    open.addEventListener("click", () => set(!document.body.classList.contains("sidebar-open")));
    if (scrim) scrim.addEventListener("click", () => set(false));
    sb.addEventListener("click", e => { if (e.target.closest("[data-nav]")) set(false); });
    document.addEventListener("keydown", e => { if (e.key === "Escape") set(false); });
  }

  /* ---------- Kendi şifresini değiştirme (üye ve admin) ---------- */
  function openChangePassword() {
    const me = currentUser();
    if (!me) return;
    const pw = (id, label, ac) => `
      <label class="field"><span>${label}</span>
        <div class="input-ico"><i data-icon="lock" data-icon-size="18"></i>
          <input type="password" id="${id}" autocomplete="${ac}" minlength="6" />
          <button type="button" class="pw-toggle" data-toggle="${id}" aria-label="Şifreyi göster" data-icon="eye" data-icon-size="18"></button>
        </div></label>`;
    const m = openModal({
      title: "Şifremi değiştir", size: "sm",
      body: `
        <p class="muted small" style="margin-bottom:14px">${escapeHtml(me.email)} hesabının şifresini değiştiriyorsunuz.</p>
        <div class="alert alert-error" id="cp-err" hidden></div>
        ${pw("cp-current", "Mevcut şifre", "current-password")}
        ${pw("cp-new", "Yeni şifre <small class=\"muted\">(en az 6 karakter)</small>", "new-password")}
        ${pw("cp-new2", "Yeni şifre (tekrar)", "new-password")}
        <div class="pw-meter"><span id="cp-meter"></span></div>`,
      footer: `<button class="btn btn-ghost" data-close>Vazgeç</button><button class="btn btn-primary" id="cp-save" data-busy="Kaydediliyor…">Şifreyi Değiştir</button>`
    });
    m.querySelectorAll("[data-toggle]").forEach(b => b.addEventListener("click", () => {
      const i = m.querySelector("#" + b.dataset.toggle);
      i.type = i.type === "password" ? "text" : "password";
      b.classList.toggle("is-on", i.type === "text");
    }));
    m.querySelector("#cp-new").addEventListener("input", e => {
      const v = e.target.value;
      const score = (v.length >= 6) + (v.length >= 10) + (/[A-ZÇĞİÖŞÜ]/.test(v) && /[a-zçğıöşü]/.test(v)) + /\d/.test(v) + /[^\w\s]/.test(v);
      const bar = m.querySelector("#cp-meter");
      bar.style.width = Math.min(100, score * 20) + "%";
      bar.className = score <= 1 ? "weak" : score <= 3 ? "mid" : "strong";
    });
    const save = m.querySelector("#cp-save");
    const err = m.querySelector("#cp-err");
    const go = () => withBusy(save, async () => {
      try {
        const cur = m.querySelector("#cp-current").value;
        const n1 = m.querySelector("#cp-new").value;
        const n2 = m.querySelector("#cp-new2").value;
        if (!cur) throw new Error("Mevcut şifrenizi girin.");
        if (n1 !== n2) throw new Error("Yeni şifreler eşleşmiyor.");
        await DB.changeOwnPassword(me.uid, cur, n1);
        closeModal();
        toast("Şifreniz değiştirildi. Bir sonraki girişte yeni şifrenizi kullanın.");
      } catch (e) { err.textContent = errorMessage(e); err.hidden = false; }
    });
    save.addEventListener("click", go);
    m.querySelector("#cp-new2").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  }

  window.TKAuth = { currentUser, login, logout, guardPage, redirectByRole, openChangePassword, LOGIN_PAGE };
  window.UI = { icon, hydrateIcons, toast, hideLoader, withBusy, openModal, closeModal, confirmDialog, errorMessage, initials, setupSidebar };
})();
