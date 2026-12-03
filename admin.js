/* =====================================================================
   admin.js — Yönetim paneli
   Tüm yazma işlemleri DB katmanında ayrıca admin yetkisi doğrulanarak yapılır.
   ===================================================================== */
TK.ready.then(function () {
  "use strict";
  const {
    DB, COURTS, DAYS, DAYS_SHORT, STATUS, REQ_STATUS, hourLabel, hourRange, formatDayDate, formatWeekRange, formatDateTime,
    renderCourtTable, computeStats, effectiveStatus, slotKey, hoursList, istanbulNow, computeCurrentWeekId, escapeHtml
  } = TK;

  const me = TKAuth.guardPage("admin");
  if (!me) return;
  const actor = () => TKAuth.currentUser() || me;

  UI.hydrateIcons();
  UI.setupSidebar();
  document.getElementById("logout-btn").addEventListener("click", TKAuth.logout);
  document.getElementById("pw-btn").addEventListener("click", TKAuth.openChangePassword);

  const VIEWS = {
    dashboard: { title: "Genel Bakış", render: renderDashboard },
    courts: { title: "Kort Yönetimi", render: renderCourts },
    requests: { title: "Rezervasyon Talepleri", render: renderRequests },
    lessons: { title: "Ders Programı", render: renderLessons },
    members: { title: "Üye Yönetimi", render: renderMembers },
    history: { title: "Geçmiş Haftalar", render: renderHistory },
    settings: { title: "Ayarlar", render: renderSettings }
  };
  let view = "dashboard";
  let adminCourt = 1;
  let brush = "edit";

  const act = (fn, okMsg) => {
    try { const r = fn(); if (okMsg) UI.toast(okMsg); return r; }
    catch (err) { UI.toast(UI.errorMessage(err), "error"); return undefined; }
  };

  /* ============================ ÇERÇEVE ============================ */
  function renderChrome() {
    const s = DB.getSettings();
    const u = actor();
    const weekId = DB.currentWeekId();
    document.querySelectorAll("[data-club-name]").forEach(el => el.textContent = s.clubName);
    const pn = DB.pendingCount();
    document.title = (pn ? `(${pn}) ` : "") + VIEWS[view].title + " · " + s.clubName;
    [["nav-req-count", pn], ["bell-count", pn]].forEach(([id, n]) => { const el = document.getElementById(id); el.textContent = n; el.hidden = !n; });
    document.getElementById("bell").classList.toggle("has-alert", pn > 0);
    document.getElementById("u-name").textContent = u.displayName || u.email;
    document.getElementById("u-avatar").textContent = UI.initials(u.displayName || u.email);
    document.getElementById("sb-week").textContent = formatWeekRange(weekId);
    document.getElementById("view-title").textContent = VIEWS[view].title;
    document.getElementById("view-sub").textContent = "Hafta: " + formatWeekRange(weekId);
    document.getElementById("nav-member-count").textContent = DB.getUsers().filter(x => x.role === "member").length;
  }

  function go(name) {
    if (!VIEWS[name]) name = "dashboard";
    view = name;
    document.querySelectorAll(".view").forEach(v => v.hidden = v.dataset.view !== name);
    document.querySelectorAll("[data-nav]").forEach(a => a.classList.toggle("is-active", a.dataset.nav === name));
    renderChrome();
    VIEWS[name].render();
    window.scrollTo({ top: 0 });
  }
  window.addEventListener("hashchange", () => go(location.hash.slice(1)));

  function refresh() {
    renderChrome();
    VIEWS[view].render();
  }

  /* ============================ GENEL BAKIŞ ============================ */
  function renderDashboard() {
    const settings = DB.getSettings();
    const lessons = DB.getLessons();
    const weekId = DB.currentWeekId();
    const week = DB.getWeek(weekId);
    const st = computeStats(settings, week.slots, lessons);
    const users = DB.getUsers();
    const memberCount = users.filter(u => u.role === "member").length;
    const activeCount = users.filter(u => u.role === "member" && !u.disabled).length;
    const tot = k => st[1][k] + st[2][k];

    const pend = DB.getRequests().filter(r => r.status === "pending");
    const banner = document.getElementById("req-banner");
    banner.hidden = !pend.length;
    if (pend.length) {
      const last = pend.slice().sort((a, b) => b.createdAt - a.createdAt)[0];
      banner.innerHTML = `<span class="rb-ico">${UI.icon("mail", 22)}</span>
        <span class="rb-text"><strong>${pend.length} rezervasyon talebi onayınızı bekliyor</strong>
        <small>Son talep: ${escapeHtml(last.userName)} · Kort ${last.court} · ${DAYS[last.day]} ${hourLabel(last.hour)}</small></span>
        <span class="rb-go">İncele →</span>`;
    }

    const card = (ic, label, value, sub, cls) => `
      <div class="stat-card ${cls || ""}">
        <div class="stat-ico">${UI.icon(ic, 22)}</div>
        <div><span class="stat-label">${label}</span><strong class="stat-value">${value}</strong><small class="muted">${sub}</small></div>
      </div>`;

    document.getElementById("stat-grid").innerHTML =
      card("users", "Toplam üye", memberCount, `${activeCount} aktif hesap`) +
      card("court", "Kort 1 doluluk", "%" + st[1].occupancy, `${st[1].dolu + st[1].ders} / ${st[1].total} saat`, "is-green") +
      card("court", "Kort 2 doluluk", "%" + st[2].occupancy, `${st[2].dolu + st[2].ders} / ${st[2].total} saat`, "is-green") +
      card("lesson", "Bu haftaki ders saatleri", tot("ders"), "iki kort toplamı", "is-orange") +
      card("ban", "Bu haftaki dolu saatler", tot("dolu"), "iki kort toplamı", "is-red") +
      card("check", "Boş saat", tot("bos"), "rezervasyona açık", "is-mint");

    document.getElementById("occ-card").innerHTML = `
      <div class="card-head"><h2>Haftalık doluluk</h2><a href="#courts" class="link">Kortları yönet →</a></div>
      ${COURTS.map(c => `
        <div class="occ-row">
          <div class="occ-top"><span class="court-badge">Kort ${c}</span><strong>%${st[c].occupancy}</strong></div>
          <div class="stack-bar lg">
            <span class="st-dolu" style="width:${pct(st[c].dolu, st[c].total)}%"></span>
            <span class="st-ders" style="width:${pct(st[c].ders, st[c].total)}%"></span>
          </div>
          <div class="occ-legend"><span><i class="dot st-dolu"></i>${st[c].dolu} dolu</span><span><i class="dot st-ders"></i>${st[c].ders} ders</span><span><i class="dot st-bos"></i>${st[c].bos} boş</span></div>
        </div>`).join("")}`;

    // Bugün
    const now = istanbulNow();
    const isThisWeek = weekId === computeCurrentWeekId();
    const d = isThisWeek ? now.weekdayIndex : 0;
    const hours = hoursList(settings);
    document.getElementById("today-card").innerHTML = `
      <div class="card-head"><h2>${isThisWeek ? "Bugün" : DAYS[d]} · ${DAYS[d]} ${formatDayDate(weekId, d)}</h2></div>
      <div class="today-grid">
        <div class="today-h"></div>${COURTS.map(c => `<div class="today-h">Kort ${c}</div>`).join("")}
        ${hours.map(h => `<div class="today-time ${isThisWeek && h === now.hour ? "is-now" : ""}">${hourLabel(h)}</div>` + COURTS.map(c => {
          const e = effectiveStatus(c, d, h, week.slots, lessons);
          const note = (week.notes || {})[slotKey(c, d, h)] || (e.source === "lesson" && e.lesson ? e.lesson.title : "");
          return `<button class="today-cell ${STATUS[e.status].cls}" data-court="${c}" data-day="${d}" data-hour="${h}"><b>${STATUS[e.status].label}</b>${note ? `<small>${escapeHtml(note)}</small>` : ""}</button>`;
        }).join("")).join("")}
      </div>`;

    // Günlük dağılım
    const maxH = hours.length || 1;
    document.getElementById("daily-card").innerHTML = `
      <div class="card-head"><h2>Günlere göre dağılım</h2><ul class="legend"><li><span class="dot st-dolu"></span>Dolu</li><li><span class="dot st-ders"></span>Ders</li><li><span class="dot st-bos"></span>Boş</li></ul></div>
      <div class="daily-chart">
        ${DAYS.map((_, i) => `
          <div class="day-col">
            <div class="bars">
              ${COURTS.map(c => {
                const p = st[c].perDay[i];
                return `<div class="vbar" title="Kort ${c}: ${p.dolu} dolu, ${p.ders} ders, ${p.bos} boş">
                  <span class="st-bos" style="height:${pct(p.bos, maxH)}%"></span>
                  <span class="st-ders" style="height:${pct(p.ders, maxH)}%"></span>
                  <span class="st-dolu" style="height:${pct(p.dolu, maxH)}%"></span>
                  <em>K${c}</em>
                </div>`;
              }).join("")}
            </div>
            <span class="day-name">${DAYS_SHORT[i]}</span>
          </div>`).join("")}
      </div>`;
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);

  document.getElementById("today-card").addEventListener("click", e => {
    const b = e.target.closest(".today-cell");
    if (b) openSlotModal(+b.dataset.court, +b.dataset.day, +b.dataset.hour);
  });

  /* ============================ KORT YÖNETİMİ ============================ */
  function renderCourts() {
    const settings = DB.getSettings();
    const weekId = DB.currentWeekId();
    const week = DB.getWeek(weekId);
    const holder = document.getElementById("admin-court-table");
    const sc = holder.querySelector(".table-scroll");
    const scroll = sc ? [sc.scrollLeft, sc.scrollTop] : null;
    holder.innerHTML = renderCourtTable({
      court: adminCourt, weekId, settings, slots: week.slots, lessons: DB.getLessons(), editable: true, notes: week.notes || {},
      pending: DB.pendingMap(weekId)
    });
    const nsc = holder.querySelector(".table-scroll");
    if (scroll && nsc) { nsc.scrollLeft = scroll[0]; nsc.scrollTop = scroll[1]; }
    holder.classList.toggle("brush-active", brush !== "edit");
  }

  document.querySelectorAll("[data-admin-court]").forEach(b => b.addEventListener("click", () => {
    adminCourt = +b.dataset.adminCourt;
    document.querySelectorAll("[data-admin-court]").forEach(x => x.classList.toggle("is-active", x === b));
    renderCourts();
  }));

  document.querySelectorAll("[data-brush]").forEach(b => b.addEventListener("click", () => {
    brush = b.dataset.brush;
    document.querySelectorAll("[data-brush]").forEach(x => x.classList.toggle("is-active", x === b));
    document.getElementById("brush-hint").textContent = brush === "edit"
      ? "Bir saate tıklayarak durumunu değiştirin. Hızlı mod için yukarıdan BOŞ / DOLU / DERS seçip hücrelere dokunun."
      : brush === "reset"
        ? "Hızlı mod: dokunduğunuz hücreler ders programına göre varsayılan durumuna döner."
        : `Hızlı mod: dokunduğunuz hücreler anında ${STATUS[brush].label} olarak kaydedilir.`;
    renderCourts();
  }));

  const tableHolder = document.getElementById("admin-court-table");
  tableHolder.addEventListener("click", e => {
    const td = e.target.closest("td.cell");
    if (!td) return;
    const c = +td.dataset.court, d = +td.dataset.day, h = +td.dataset.hour;
    if (brush === "edit" || td.classList.contains("st-bekle")) return openSlotModal(c, d, h);
    applyStatus(c, d, h, brush === "reset" ? null : brush, undefined, true);
  });
  tableHolder.addEventListener("keydown", e => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("td.cell")) { e.preventDefault(); e.target.click(); }
  });

  /** status: "bos" | "dolu" | "ders" | null (varsayılana dön) */
  function applyStatus(court, day, hour, status, note, quiet) {
    const weekId = DB.currentWeekId();
    const key = slotKey(court, day, hour);
    const week = DB.getWeek(weekId);
    const lesson = TK.lessonAt(DB.getLessons(), court, day, hour);
    // Seçilen durum ders programının zaten ürettiği durumla aynıysa elle kayıt tutma
    let s = status;
    if (s === "ders" && lesson) s = null;
    if (s === "bos" && !lesson) s = null;
    // Not, durum BOŞ olduğunda anlamsızdır
    const effective = s === null ? (lesson ? "ders" : "bos") : s;
    if (note !== undefined && effective === "bos") note = "";
    if (note === undefined && effective === "bos" && (week.notes || {})[key]) note = "";
    const ok = act(() => { DB.setSlot(weekId, key, s, note, actor()); return true; });
    if (ok && !quiet) UI.toast(`Kort ${court} · ${DAYS[day]} ${hourLabel(hour)} → ${STATUS[effective].label}`);
  }

  function openSlotModal(court, day, hour) {
    const weekId = DB.currentWeekId();
    const week = DB.getWeek(weekId);
    const key = slotKey(court, day, hour);
    const e = effectiveStatus(court, day, hour, week.slots, DB.getLessons());
    const note = (week.notes || {})[key] || "";
    let chosen = e.status;
    const pend = e.status === "bos" ? (DB.pendingMap(weekId)[key] || []) : [];
    const pendHtml = pend.length ? `
        <div class="slot-requests">
          <h4>${UI.icon("mail", 17)} Onay bekleyen talep${pend.length > 1 ? "ler" : ""}</h4>
          ${pend.map(r => `
            <div class="sr-item">
              <div><strong>${escapeHtml(r.userName)}</strong><small>${escapeHtml(r.phone || r.email)}${r.note ? " · “" + escapeHtml(r.note) + "”" : ""}</small></div>
              <div class="sr-actions">
                <button class="btn btn-sm btn-approve" data-approve="${r.id}">${UI.icon("check", 16)} Onayla</button>
                <button class="btn btn-sm btn-ghost" data-reject="${r.id}">Reddet</button>
              </div>
            </div>`).join("")}
        </div>` : "";
    const srcText = e.source === "manual"
      ? (e.lesson ? `Bu hafta için elle değiştirildi (programdaki ders: “${escapeHtml(e.lesson.title)}”).` : "Bu hafta için elle girildi.")
      : e.source === "lesson" ? `Ders programından geliyor: “${escapeHtml(e.lesson.title)}”${e.lesson.coach ? " · " + escapeHtml(e.lesson.coach) : ""}.` : "Varsayılan (boş).";

    const m = UI.openModal({
      title: `Kort ${court} · ${DAYS[day]} ${formatDayDate(weekId, day)}`,
      size: "sm",
      body: `
        <div class="slot-time">${UI.icon("clock", 18)} ${hourRange(hour)}</div>
        ${pendHtml}
        <div class="status-picker" role="radiogroup" aria-label="Durum">
          ${["bos", "dolu", "ders"].map(s => `<button type="button" class="sp-btn ${STATUS[s].cls} ${s === chosen ? "is-active" : ""}" data-s="${s}" role="radio" aria-checked="${s === chosen}">${STATUS[s].label}</button>`).join("")}
        </div>
        <label class="field" id="note-field"><span>Not <small class="muted">(yalnızca yönetim görür — ör. üye adı)</small></span><input type="text" id="slot-note" maxlength="60" value="${escapeHtml(note)}" placeholder="Örn. Ahmet Y. – 0532…" /></label>
        <p class="src-info muted">${UI.icon("info", 16)} ${srcText}</p>`,
      footer: `
        ${e.source === "manual" ? `<button class="btn btn-ghost" id="slot-reset" title="Elle girilen kaydı kaldır">Varsayılana dön</button>` : ""}
        <span class="spacer"></span>
        <button class="btn btn-ghost" data-close>Vazgeç</button>
        <button class="btn btn-primary" id="slot-save">Kaydet</button>`
    });
    const noteField = m.querySelector("#note-field");
    const syncNote = () => { noteField.hidden = chosen === "bos"; };
    syncNote();
    m.querySelectorAll(".sp-btn").forEach(b => b.addEventListener("click", () => {
      chosen = b.dataset.s;
      m.querySelectorAll(".sp-btn").forEach(x => { x.classList.toggle("is-active", x === b); x.setAttribute("aria-checked", x === b); });
      syncNote();
    }));
    m.querySelector("#slot-save").addEventListener("click", () => {
      applyStatus(court, day, hour, chosen, chosen === "bos" ? "" : m.querySelector("#slot-note").value);
      UI.closeModal();
    });
    m.querySelector("#slot-note").addEventListener("keydown", ev => { if (ev.key === "Enter") m.querySelector("#slot-save").click(); });
    m.querySelectorAll("[data-approve]").forEach(b => b.addEventListener("click", () => approve(b.dataset.approve)));
    m.querySelectorAll("[data-reject]").forEach(b => b.addEventListener("click", () => openRejectModal(b.dataset.reject)));
    const r = m.querySelector("#slot-reset");
    if (r) r.addEventListener("click", () => { applyStatus(court, day, hour, null, ""); UI.closeModal(); });
  }

  /* ============================ REZERVASYON TALEPLERİ ============================ */
  let rqFilter = "pending";

  function renderRequests() {
    const all = DB.getRequests();
    const pendingN = all.filter(r => r.status === "pending").length;
    document.getElementById("rq-pending-n").textContent = pendingN;
    let list = all.slice();
    if (rqFilter === "pending") list = list.filter(r => r.status === "pending").sort((a, b) => a.createdAt - b.createdAt);
    else {
      if (rqFilter === "done") list = list.filter(r => r.status !== "pending");
      list.sort((a, b) => (b.decidedAt || b.createdAt) - (a.decidedAt || a.createdAt));
    }
    const el = document.getElementById("request-list");
    if (!list.length) {
      el.innerHTML = rqFilter === "pending"
        ? empty("check", "Bekleyen talep yok", "Üyeler boş bir saate “Rezerve Et” dediğinde talepler burada görünür ve onayınızı bekler.")
        : empty("mail", "Kayıt yok", "Henüz sonuçlanmış bir talep bulunmuyor.");
      DB.markRequestsSeen("admin");
      return;
    }
    const weekId = DB.currentWeekId();
    const week = DB.getWeek(weekId);
    const lessons = DB.getLessons();
    el.innerHTML = `<div class="rq-grid">${list.map(r => {
      const stillFree = r.status === "pending" && effectiveStatus(r.court, r.day, r.hour, week.slots, lessons).status === "bos";
      const sameSlot = r.status === "pending" ? all.filter(x => x.status === "pending" && x.slotKey === r.slotKey && x.weekId === r.weekId).length : 0;
      return `
      <div class="rq-card ${REQ_STATUS[r.status].cls}${r.seenByAdmin === false ? " is-new" : ""}">
        <div class="rq-top">
          <div class="rq-slot"><span class="court-badge">Kort ${r.court}</span><strong>${DAYS[r.day]} ${formatDayDate(r.weekId, r.day)}</strong><span class="rq-hour">${hourRange(r.hour)}</span></div>
          <span class="tag ${REQ_STATUS[r.status].cls}">${REQ_STATUS[r.status].label}</span>
        </div>
        <div class="person">
          <div class="avatar sm">${escapeHtml(UI.initials(r.userName))}</div>
          <div><strong>${escapeHtml(r.userName)}</strong><small class="muted">${r.phone ? `<a href="tel:${escapeHtml(r.phone.replace(/[^\d+]/g, ""))}">${escapeHtml(r.phone)}</a> · ` : ""}${escapeHtml(r.email)}</small></div>
        </div>
        ${r.note ? `<p class="rq-note-text">“${escapeHtml(r.note)}”</p>` : ""}
        ${r.adminNote ? `<p class="muted small">Yönetim notu: ${escapeHtml(r.adminNote)}</p>` : ""}
        ${r.status === "pending" && !stillFree ? `<p class="rq-warn">${UI.icon("alert", 16)} Bu saat artık boş değil; talep onaylanamaz.</p>` : ""}
        ${sameSlot > 1 ? `<p class="rq-warn">${UI.icon("info", 16)} Bu saat için ${sameSlot} talep var. Onayladığınız dışındakiler otomatik reddedilir.</p>` : ""}
        <div class="rq-foot">
          <small class="muted">Talep: ${formatDateTime(r.createdAt)}${r.decidedAt && r.status !== "pending" ? " · Sonuç: " + formatDateTime(r.decidedAt) : ""}</small>
          ${r.status === "pending" ? `<div class="rq-actions">
            <button class="btn btn-sm btn-ghost" data-reject="${r.id}">Reddet</button>
            <button class="btn btn-sm btn-approve" data-approve="${r.id}" ${stillFree ? "" : "disabled"}>${UI.icon("check", 16)} Onayla</button>
          </div>` : ""}
        </div>
      </div>`;
    }).join("")}</div>`;
    setTimeout(() => { if (view === "requests") DB.markRequestsSeen("admin"); }, 2500);
  }

  document.querySelectorAll("[data-rq-filter]").forEach(b => b.addEventListener("click", () => {
    rqFilter = b.dataset.rqFilter;
    document.querySelectorAll("[data-rq-filter]").forEach(x => x.classList.toggle("is-active", x === b));
    renderRequests();
  }));
  document.getElementById("request-list").addEventListener("click", e => {
    const a = e.target.closest("[data-approve]");
    const r = e.target.closest("[data-reject]");
    if (a) approve(a.dataset.approve);
    if (r) openRejectModal(r.dataset.reject);
  });

  function approve(id) {
    const r = DB.getRequests().find(x => x.id === id);
    if (!r) return;
    const ok = act(() => { DB.approveRequest(id, actor()); return true; });
    if (ok) { UI.closeModal(); UI.toast(`Onaylandı: ${r.userName} · Kort ${r.court} ${DAYS[r.day]} ${hourLabel(r.hour)} → DOLU`); }
  }

  function openRejectModal(id) {
    const r = DB.getRequests().find(x => x.id === id);
    if (!r) return;
    const m = UI.openModal({
      title: "Talebi reddet", size: "sm",
      body: `
        <p class="muted">${escapeHtml(r.userName)} · Kort ${r.court} · ${DAYS[r.day]} ${hourRange(r.hour)}</p>
        <label class="field" style="margin-top:12px"><span>Üyeye iletilecek not <small class="muted">(isteğe bağlı)</small></span>
          <input type="text" id="rj-reason" maxlength="140" placeholder="Örn. Kort bakımda, 19:00 uygun" /></label>`,
      footer: `<button class="btn btn-ghost" data-close>Vazgeç</button><button class="btn btn-danger" id="rj-ok">Reddet</button>`
    });
    const go = () => {
      const ok = act(() => { DB.rejectRequest(id, m.querySelector("#rj-reason").value, actor()); return true; });
      if (ok) { UI.closeModal(); UI.toast("Talep reddedildi; üye bilgilendirilecek.", "info"); }
    };
    m.querySelector("#rj-ok").addEventListener("click", go);
    m.querySelector("#rj-reason").addEventListener("keydown", ev => { if (ev.key === "Enter") go(); });
  }

  /* ---- Yeni talep bildirimi (uygulama içi + isteğe bağlı masaüstü bildirimi) ---- */
  let knownPending = new Set(DB.getRequests().filter(r => r.status === "pending").map(r => r.id));
  function checkNewRequests() {
    const pend = DB.getRequests().filter(r => r.status === "pending");
    const fresh = pend.filter(r => !knownPending.has(r.id));
    knownPending = new Set(pend.map(r => r.id));
    fresh.forEach(r => {
      const text = `${r.userName} · Kort ${r.court} · ${DAYS[r.day]} ${hourLabel(r.hour)}`;
      UI.toast("Yeni rezervasyon talebi: " + text, "info", 7000);
      try {
        if ("Notification" in window && Notification.permission === "granted") {
          const n = new Notification("Yeni rezervasyon talebi", { body: text, tag: r.id });
          n.onclick = () => { window.focus(); location.hash = "requests"; n.close(); };
        }
      } catch (_) {}
    });
  }

  const notifBtn = document.getElementById("notif-btn");
  function syncNotifBtn() {
    if (!("Notification" in window)) { notifBtn.hidden = true; return; }
    const p = Notification.permission;
    notifBtn.disabled = p !== "default";
    notifBtn.lastChild.textContent = p === "granted" ? "Masaüstü bildirimleri açık" : p === "denied" ? "Bildirimler tarayıcıda engelli" : "Masaüstü bildirimlerini aç";
  }
  notifBtn.addEventListener("click", async () => {
    try { await Notification.requestPermission(); } catch (_) {}
    syncNotifBtn();
    if (Notification.permission === "granted") UI.toast("Yeni talepler masaüstü bildirimi olarak da gelecek.");
  });
  syncNotifBtn();

  /* ============================ DERS PROGRAMI ============================ */
  function renderLessons() {
    const lessons = DB.getLessons().slice().sort((a, b) => a.day - b.day || a.startHour - b.startHour || a.court - b.court);
    const el = document.getElementById("lesson-list");
    if (!lessons.length) {
      el.innerHTML = empty("lesson", "Henüz ders programı yok", "“Ders Ekle” ile her hafta tekrar eden ders saatlerini tanımlayın. Örn. her pazartesi 10:00–12:00 Kort 1.");
      return;
    }
    el.innerHTML = `<div class="lesson-days">${DAYS.map((dn, d) => {
      const items = lessons.filter(l => l.day === d);
      if (!items.length) return "";
      return `<div class="lesson-day"><h3>${dn}</h3>${items.map(l => `
        <div class="lesson-item ${l.active === false ? "is-off" : ""}">
          <div class="lesson-time">${hourLabel(l.startHour)}<span>–</span>${hourLabel(l.endHour)}</div>
          <div class="lesson-info">
            <strong>${escapeHtml(l.title)}</strong>
            <small><span class="court-badge sm">Kort ${l.court}</span>${l.coach ? " · " + escapeHtml(l.coach) : ""} · ${l.endHour - l.startHour} saat${l.active === false ? ' · <em>Pasif</em>' : ""}</small>
          </div>
          <div class="row-actions">
            <label class="switch" title="${l.active === false ? "Etkinleştir" : "Pasifleştir"}"><input type="checkbox" data-lesson-toggle="${l.id}" ${l.active === false ? "" : "checked"} /><span></span></label>
            <button class="icon-btn" data-lesson-edit="${l.id}" title="Düzenle" aria-label="Düzenle">${UI.icon("edit", 18)}</button>
            <button class="icon-btn danger" data-lesson-del="${l.id}" title="Sil" aria-label="Sil">${UI.icon("trash", 18)}</button>
          </div>
        </div>`).join("")}</div>`;
    }).join("")}</div>`;
  }

  document.getElementById("add-lesson-btn").addEventListener("click", () => openLessonModal());
  document.getElementById("lesson-list").addEventListener("click", async e => {
    const ed = e.target.closest("[data-lesson-edit]");
    const del = e.target.closest("[data-lesson-del]");
    if (ed) openLessonModal(DB.getLessons().find(l => l.id === ed.dataset.lessonEdit));
    if (del) {
      const l = DB.getLessons().find(x => x.id === del.dataset.lessonDel);
      if (!l) return;
      const ok = await UI.confirmDialog({ title: "Dersi sil", message: `${DAYS[l.day]} ${hourLabel(l.startHour)}–${hourLabel(l.endHour)} Kort ${l.court} “${l.title}” dersi programdan kaldırılacak. Bu saatler bundan sonra boş görünecek.`, confirmText: "Sil", danger: true });
      if (ok) act(() => DB.deleteLesson(l.id, actor()), "Ders programdan kaldırıldı.");
    }
  });
  document.getElementById("lesson-list").addEventListener("change", e => {
    const t = e.target.closest("[data-lesson-toggle]");
    if (!t) return;
    const l = DB.getLessons().find(x => x.id === t.dataset.lessonToggle);
    if (!l) return;
    const r = act(() => DB.saveLesson(Object.assign({}, l, { active: t.checked }), actor()), t.checked ? "Ders etkinleştirildi." : "Ders pasifleştirildi.");
    if (r === undefined) t.checked = !t.checked;
  });

  function hourOptions(from, to, sel) {
    let o = "";
    for (let h = from; h <= to; h++) o += `<option value="${h}" ${h === sel ? "selected" : ""}>${hourLabel(h)}</option>`;
    return o;
  }

  function openLessonModal(lesson) {
    const s = DB.getSettings();
    const l = lesson || { court: 1, day: 0, startHour: Math.max(s.startHour, 10), endHour: Math.min(s.endHour, Math.max(s.startHour, 10) + 2), title: "", coach: "", active: true };
    const m = UI.openModal({
      title: lesson ? "Dersi düzenle" : "Yeni ders saati",
      body: `
        <div class="alert alert-error" id="lesson-err" hidden></div>
        <div class="grid-2">
          <label class="field"><span>Kort</span><select id="ls-court">${COURTS.map(c => `<option value="${c}" ${c === l.court ? "selected" : ""}>Kort ${c}</option>`).join("")}</select></label>
          <label class="field"><span>Gün (her hafta)</span><select id="ls-day">${DAYS.map((d, i) => `<option value="${i}" ${i === l.day ? "selected" : ""}>${d}</option>`).join("")}</select></label>
        </div>
        <div class="grid-2">
          <label class="field"><span>Başlangıç</span><select id="ls-start">${hourOptions(0, 23, l.startHour)}</select></label>
          <label class="field"><span>Bitiş</span><select id="ls-end">${hourOptions(1, 24, l.endHour)}</select></label>
        </div>
        <label class="field"><span>Ders adı</span><input type="text" id="ls-title" maxlength="50" value="${escapeHtml(l.title)}" placeholder="Örn. Çocuk Grubu, Özel Ders" /></label>
        <label class="field"><span>Antrenör <small class="muted">(isteğe bağlı)</small></span><input type="text" id="ls-coach" maxlength="50" value="${escapeHtml(l.coach || "")}" /></label>
        <p class="muted small" id="ls-warn"></p>`,
      footer: `<button class="btn btn-ghost" data-close>Vazgeç</button><button class="btn btn-primary" id="ls-save">${lesson ? "Güncelle" : "Ekle"}</button>`
    });
    const warn = () => {
      const st = +m.querySelector("#ls-start").value, en = +m.querySelector("#ls-end").value;
      m.querySelector("#ls-warn").textContent = (st < s.startHour || en > s.endHour)
        ? `Uyarı: Kulüp çalışma saatleri ${hourLabel(s.startHour)}–${hourLabel(s.endHour)}. Bu aralığın dışında kalan kısım takvimde görünmez.` : "";
    };
    m.querySelector("#ls-start").addEventListener("change", warn);
    m.querySelector("#ls-end").addEventListener("change", warn);
    warn();
    m.querySelector("#ls-save").addEventListener("click", () => {
      try {
        DB.saveLesson({
          id: lesson && lesson.id,
          court: m.querySelector("#ls-court").value, day: m.querySelector("#ls-day").value,
          startHour: m.querySelector("#ls-start").value, endHour: m.querySelector("#ls-end").value,
          title: m.querySelector("#ls-title").value, coach: m.querySelector("#ls-coach").value,
          active: lesson ? lesson.active !== false : true
        }, actor());
        UI.closeModal();
        UI.toast(lesson ? "Ders güncellendi." : "Ders programa eklendi. Her hafta otomatik uygulanacak.");
      } catch (err) {
        const box = m.querySelector("#lesson-err");
        box.textContent = UI.errorMessage(err); box.hidden = false;
      }
    });
  }

  /* ============================ ÜYELER ============================ */
  function renderMembers() {
    const q = document.getElementById("member-search").value.trim().toLocaleLowerCase("tr-TR");
    const f = document.getElementById("member-filter").value;
    let users = DB.getUsers().map(DB.publicUser).sort((a, b) => (b.role === "admin") - (a.role === "admin") || (a.displayName || a.email).localeCompare(b.displayName || b.email, "tr"));
    if (f === "active") users = users.filter(u => !u.disabled);
    if (f === "disabled") users = users.filter(u => u.disabled);
    if (f === "admin") users = users.filter(u => u.role === "admin");
    if (q) users = users.filter(u => [u.displayName, u.email, u.phone].some(v => String(v || "").toLocaleLowerCase("tr-TR").includes(q)));
    const el = document.getElementById("member-table");
    if (!users.length) {
      el.innerHTML = empty("users", q || f !== "all" ? "Sonuç bulunamadı" : "Henüz üye yok", q || f !== "all" ? "Arama veya filtreyi değiştirin." : "“Yeni Üye” ile e-posta ve şifre belirleyerek üye hesabı oluşturun.");
      return;
    }
    const meId = actor().uid;
    el.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Üye</th><th>Telefon</th><th>Rol</th><th>Durum</th><th>Son giriş</th><th class="ta-r">İşlemler</th></tr></thead>
          <tbody>${users.map(u => `
            <tr class="${u.disabled ? "is-disabled" : ""}">
              <td data-label="Üye"><div class="person"><div class="avatar sm">${escapeHtml(UI.initials(u.displayName || u.email))}</div><div><strong>${escapeHtml(u.displayName || "—")}${u.uid === meId ? ' <span class="muted">(siz)</span>' : ""}</strong><small class="muted">${escapeHtml(u.email)}</small></div></div></td>
              <td data-label="Telefon">${u.phone ? `<a href="tel:${escapeHtml(u.phone.replace(/[^\d+]/g, ""))}">${escapeHtml(u.phone)}</a>` : '<span class="muted">—</span>'}</td>
              <td data-label="Rol"><span class="tag ${u.role === "admin" ? "tag-dark" : "tag-light"}">${u.role === "admin" ? "Admin" : "Üye"}</span></td>
              <td data-label="Durum"><span class="tag ${u.disabled ? "tag-red" : "tag-green"}">${u.disabled ? "Devre dışı" : "Aktif"}</span></td>
              <td data-label="Son giriş"><small>${formatDateTime(u.lastLoginAt)}</small></td>
              <td class="ta-r"><div class="row-actions">
                <button class="icon-btn" data-u="view" data-id="${u.uid}" title="Görüntüle" aria-label="Görüntüle">${UI.icon("eye", 18)}</button>
                <button class="icon-btn" data-u="edit" data-id="${u.uid}" title="Düzenle" aria-label="Düzenle">${UI.icon("edit", 18)}</button>
                ${u.uid === meId ? `<button class="icon-btn" data-u="ownpass" title="Şifremi değiştir" aria-label="Şifremi değiştir">${UI.icon("key", 18)}</button>` : `<button class="icon-btn" data-u="pass" data-id="${u.uid}" title="Şifre sıfırlama e-postası gönder" aria-label="Şifre sıfırlama e-postası gönder">${UI.icon("key", 18)}</button>`}
                ${u.uid === meId ? "" : `
                <button class="icon-btn ${u.disabled ? "ok" : "warn"}" data-u="toggle" data-id="${u.uid}" title="${u.disabled ? "Etkinleştir" : "Devre dışı bırak"}" aria-label="${u.disabled ? "Etkinleştir" : "Devre dışı bırak"}">${UI.icon(u.disabled ? "check" : "ban", 18)}</button>
                <button class="icon-btn danger" data-u="delete" data-id="${u.uid}" title="Sil" aria-label="Sil">${UI.icon("trash", 18)}</button>`}
              </div></td>
            </tr>`).join("")}</tbody>
        </table>
      </div>
      <p class="muted small table-foot">${users.length} kayıt gösteriliyor</p>`;
  }

  document.getElementById("member-search").addEventListener("input", renderMembers);
  document.getElementById("member-filter").addEventListener("change", renderMembers);
  document.getElementById("add-member-btn").addEventListener("click", () => openMemberModal());

  document.getElementById("member-table").addEventListener("click", async e => {
    const b = e.target.closest("[data-u]");
    if (!b) return;
    if (b.dataset.u === "ownpass") return TKAuth.openChangePassword();
    const u = DB.publicUser(DB.getUser(b.dataset.id));
    if (!u) return;
    const name = u.displayName || u.email;
    switch (b.dataset.u) {
      case "view": return openMemberView(u);
      case "edit": return openMemberModal(u);
      case "pass": return openPasswordModal(u);
      case "toggle": {
        const ok = await UI.confirmDialog(u.disabled
          ? { title: "Hesabı etkinleştir", message: `${name} tekrar giriş yapabilecek.`, confirmText: "Etkinleştir" }
          : { title: "Hesabı devre dışı bırak", message: `${name} artık giriş yapamayacak; açık oturumu varsa hemen sonlandırılacak. Kayıt silinmez, daha sonra tekrar etkinleştirebilirsiniz.`, confirmText: "Devre dışı bırak", danger: true });
        if (!ok) return;
        try { await DB.updateUser(u.uid, { disabled: !u.disabled }, actor()); UI.toast(u.disabled ? "Hesap etkinleştirildi." : "Hesap devre dışı bırakıldı."); }
        catch (err) { UI.toast(UI.errorMessage(err), "error"); }
        return;
      }
      case "delete": {
        const ok = await UI.confirmDialog({ title: "Hesabı sil", message: `${name} (${u.email}) kalıcı olarak silinecek. Bu işlem geri alınamaz.`, confirmText: "Kalıcı olarak sil", danger: true });
        if (ok) act(() => DB.deleteUser(u.uid, actor()), "Hesap silindi.");
      }
    }
  });

  function openMemberView(u) {
    const row = (k, v) => `<div><span>${k}</span><strong>${v}</strong></div>`;
    const by = u.createdBy && u.createdBy !== "kurulum" ? (DB.getUser(u.createdBy) || {}).email || "—" : "İlk kurulum";
    const m = UI.openModal({
      title: "Üye bilgileri", size: "sm",
      body: `
        <div class="profile-head"><div class="avatar lg">${escapeHtml(UI.initials(u.displayName || u.email))}</div>
          <div><h4>${escapeHtml(u.displayName || "—")}</h4><span class="tag ${u.role === "admin" ? "tag-dark" : "tag-light"}">${u.role === "admin" ? "Admin" : "Üye"}</span> <span class="tag ${u.disabled ? "tag-red" : "tag-green"}">${u.disabled ? "Devre dışı" : "Aktif"}</span></div></div>
        <div class="kv">
          ${row("E-posta", escapeHtml(u.email))}
          ${row("Telefon", escapeHtml(u.phone || "—"))}
          ${row("Kayıt tarihi", formatDateTime(u.createdAt))}
          ${row("Oluşturan", escapeHtml(by))}
          ${row("Son giriş", formatDateTime(u.lastLoginAt))}
          ${row("Son şifre değişikliği", formatDateTime(u.passwordChangedAt))}
        </div>`,
      footer: `<button class="btn btn-ghost" data-close>Kapat</button><button class="btn btn-primary" id="mv-edit">Düzenle</button>`
    });
    m.querySelector("#mv-edit").addEventListener("click", () => openMemberModal(u));
  }

  function openMemberModal(u) {
    const isNew = !u;
    const isSelf = u && u.uid === actor().uid;
    const m = UI.openModal({
      title: isNew ? "Yeni üye oluştur" : "Üyeyi düzenle",
      body: `
        <div class="alert alert-error" id="mm-err" hidden></div>
        <label class="field"><span>Ad Soyad</span><input type="text" id="mm-name" maxlength="80" value="${escapeHtml(u ? u.displayName : "")}" required /></label>
        <label class="field"><span>E-posta ${isNew ? "" : '<small class="muted">(değiştirilemez)</small>'}</span><input type="email" id="mm-email" value="${escapeHtml(u ? u.email : "")}" ${isNew ? "" : "disabled"} autocomplete="off" required /></label>
        <label class="field"><span>Telefon</span><input type="tel" id="mm-phone" maxlength="30" value="${escapeHtml(u ? u.phone : "")}" placeholder="05xx xxx xx xx" /></label>
        ${isNew ? `
        <div class="grid-2">
          <label class="field"><span>Şifre</span><input type="text" id="mm-pass" minlength="6" autocomplete="new-password" placeholder="En az 6 karakter" required /></label>
          <label class="field"><span>&nbsp;</span><button type="button" class="btn btn-ghost btn-block" id="mm-gen">${UI.icon("key", 18)} Şifre üret</button></label>
        </div>` : ""}
        <label class="field"><span>Rol</span>
          <select id="mm-role" ${isSelf ? "disabled" : ""}>
            <option value="member" ${!u || u.role === "member" ? "selected" : ""}>Üye — yalnızca takvimi görüntüler</option>
            <option value="admin" ${u && u.role === "admin" ? "selected" : ""}>Admin — tam yönetim yetkisi</option>
          </select>
        </label>`,
      footer: `<button class="btn btn-ghost" data-close>Vazgeç</button><button class="btn btn-primary" id="mm-save" data-busy="Kaydediliyor…">${isNew ? "Üyeyi Oluştur" : "Kaydet"}</button>`
    });
    const gen = m.querySelector("#mm-gen");
    if (gen) gen.addEventListener("click", () => { m.querySelector("#mm-pass").value = genPassword(); });
    const save = m.querySelector("#mm-save");
    save.addEventListener("click", () => UI.withBusy(save, async () => {
      const err = m.querySelector("#mm-err");
      try {
        const name = m.querySelector("#mm-name").value.trim();
        if (!name) throw new Error("Ad Soyad zorunludur.");
        if (isNew) {
          const pass = m.querySelector("#mm-pass").value;
          const created = await DB.createUser({ email: m.querySelector("#mm-email").value, password: pass, displayName: name, phone: m.querySelector("#mm-phone").value, role: m.querySelector("#mm-role").value }, actor());
          UI.closeModal();
          showCredentials(created, pass);
        } else {
          const patch = { displayName: name, phone: m.querySelector("#mm-phone").value };
          if (!isSelf) patch.role = m.querySelector("#mm-role").value;
          await DB.updateUser(u.uid, patch, actor());
          UI.closeModal();
          UI.toast("Üye bilgileri güncellendi.");
        }
      } catch (e) { err.textContent = UI.errorMessage(e); err.hidden = false; }
    }));
  }

  function showCredentials(user, pass) {
    const s = DB.getSettings();
    const text = `${s.clubName} kort müsaitlik sistemi\nE-posta: ${user.email}\nŞifre: ${pass}`;
    const m = UI.openModal({
      title: "Üye oluşturuldu", size: "sm",
      body: `
        <div class="confirm-box">${UI.icon("check", 26)}<p><strong>${escapeHtml(user.displayName || user.email)}</strong> için hesap oluşturuldu. Giriş bilgilerini üyeyle paylaşın — şifre güvenlik nedeniyle tekrar gösterilmez.</p></div>
        <pre class="cred-box">${escapeHtml(text)}</pre>`,
      footer: `<button class="btn btn-ghost" id="cr-copy">${UI.icon("edit", 18)} Kopyala</button><button class="btn btn-primary" data-close>Tamam</button>`
    });
    m.querySelector("#cr-copy").addEventListener("click", () => copyText(text));
  }

  function openPasswordModal(u) {
    const m = UI.openModal({
      title: "Şifre sıfırlama", size: "sm",
      body: `
        <p class="muted">${escapeHtml(u.displayName || u.email)} adlı kullanıcının <strong>${escapeHtml(u.email)}</strong> adresine bir şifre sıfırlama bağlantısı gönderilecek. Kullanıcı bağlantıya tıklayıp yeni şifresini kendisi belirler.</p>
        <div class="alert alert-error" id="pw-err" hidden></div>
        <p class="muted small" style="margin-top:10px">E-posta birkaç dakika içinde gelmezse kullanıcı spam klasörüne bakmalı.</p>`,
      footer: `<button class="btn btn-ghost" data-close>Vazgeç</button><button class="btn btn-primary" id="pw-save" data-busy="Gönderiliyor…">Bağlantıyı gönder</button>`
    });
    const save = m.querySelector("#pw-save");
    save.addEventListener("click", () => UI.withBusy(save, async () => {
      try {
        await DB.sendPasswordReset(u.email);
        UI.closeModal();
        UI.toast("Şifre sıfırlama bağlantısı gönderildi.");
      } catch (e) { const el = m.querySelector("#pw-err"); el.textContent = UI.errorMessage(e); el.hidden = false; }
    }));
  }

  function genPassword() {
    const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const a = new Uint32Array(10);
    crypto.getRandomValues(a);
    return Array.from(a, n => chars[n % chars.length]).join("");
  }

  function copyText(text) {
    const done = () => UI.toast("Panoya kopyalandı.");
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
    function fallback() {
      const t = document.createElement("textarea");
      t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select();
      try { document.execCommand("copy"); done(); } catch (_) { UI.toast("Kopyalanamadı; metni elle seçin.", "error"); }
      t.remove();
    }
  }

  /* ============================ GEÇMİŞ ============================ */
  function renderHistory() {
    const list = DB.getArchivedWeeks();
    const el = document.getElementById("history-list");
    if (!list.length) {
      el.innerHTML = empty("history", "Henüz arşiv yok", "İlk haftalık sıfırlamadan (pazar 23:59) sonra biten haftalar burada listelenir.");
      return;
    }
    el.innerHTML = `<div class="history-grid">${list.map(w => {
      const s = w.summary || { court1: {}, court2: {} };
      return `
      <button class="history-item" data-week="${escapeHtml(w.key)}">
        <div class="hi-top"><strong>${formatWeekRange(w.weekId)}</strong>${w.manualReset ? '<span class="tag tag-light">Elle temizlendi</span>' : ""}</div>
        <div class="hi-courts">
          ${[1, 2].map(c => { const x = s["court" + c] || {}; return `<div><span class="court-badge sm">Kort ${c}</span><b>%${x.occupancy || 0}</b><small>${x.dolu || 0} dolu · ${x.ders || 0} ders</small></div>`; }).join("")}
        </div>
        <small class="muted">Arşiv: ${formatDateTime(w.archivedAt)}</small>
      </button>`;
    }).join("")}</div>`;
  }

  document.getElementById("history-list").addEventListener("click", e => {
    const b = e.target.closest("[data-week]");
    if (!b) return;
    const w = DB.getWeeks()[b.dataset.week];
    if (!w) return;
    let c = 1;
    const settings = Object.assign({}, DB.getSettings(), w.hoursSnapshot || {});
    const draw = m => {
      m.querySelector("#hist-table").innerHTML = renderCourtTable({ court: c, weekId: w.weekId, settings, slots: w.slots, lessons: w.lessonsSnapshot || [], editable: true, notes: w.notes || {}, highlightNow: false });
    };
    const m = UI.openModal({
      title: "Arşiv · " + formatWeekRange(w.weekId), size: "xl",
      body: `
        <div class="seg seg-sm" id="hist-seg"><button class="seg-btn is-active" data-c="1">Kort 1</button><button class="seg-btn" data-c="2">Kort 2</button></div>
        <div id="hist-table" class="readonly-table"></div>`,
      footer: `<button class="btn btn-primary" data-close>Kapat</button>`
    });
    draw(m);
    m.querySelectorAll("#hist-seg .seg-btn").forEach(x => x.addEventListener("click", () => {
      c = +x.dataset.c;
      m.querySelectorAll("#hist-seg .seg-btn").forEach(y => y.classList.toggle("is-active", y === x));
      draw(m);
    }));
  });

  /* ============================ AYARLAR ============================ */
  function renderSettings() {
    const s = DB.getSettings();
    const state = DB.getState();
    const form = document.getElementById("settings-form");
    if (!form.contains(document.activeElement)) {
      document.getElementById("st-name").value = s.clubName;
      document.getElementById("st-phone").value = s.clubPhone;
      document.getElementById("st-start").innerHTML = hourOptions(0, 23, s.startHour);
      document.getElementById("st-end").innerHTML = hourOptions(1, 24, s.endHour);
      document.getElementById("st-history").value = s.historyWeeks;
    }
    document.getElementById("st-week").textContent = formatWeekRange(DB.currentWeekId());
    document.getElementById("st-last-reset").textContent = state.lastResetAt
      ? `${formatDateTime(state.lastResetAt)} (${state.lastResetReason || "otomatik"})` : "Henüz yapılmadı";
  }

  document.getElementById("settings-form").addEventListener("submit", e => {
    e.preventDefault();
    const btn = document.getElementById("settings-save");
    UI.withBusy(btn, async () => {
      act(() => DB.saveSettings({
        clubName: document.getElementById("st-name").value,
        clubPhone: document.getElementById("st-phone").value,
        startHour: +document.getElementById("st-start").value,
        endHour: +document.getElementById("st-end").value,
        historyWeeks: parseInt(document.getElementById("st-history").value, 10)
      }), "Ayarlar kaydedildi.");
      document.activeElement && document.activeElement.blur();
      renderSettings();
    });
  });

  document.getElementById("reset-week-btn").addEventListener("click", async () => {
    const ok = await UI.confirmDialog({
      title: "Bu haftayı temizle",
      message: "Bu haftaya ait tüm elle girilmiş kayıtlar (DOLU, notlar, ders iptalleri) geçmişe arşivlenip temizlenecek. Tekrarlayan ders programı korunur.",
      confirmText: "Temizle", danger: true
    });
    if (ok) act(() => DB.resetCurrentWeek(actor()), "Hafta temizlendi ve arşivlendi.");
  });

  document.getElementById("export-btn").addEventListener("click", () => {
    const data = DB.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `kort-yedek-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    UI.toast("Yedek dosyası indirildi.");
  });

  document.getElementById("import-file").addEventListener("change", async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); }
    catch (_) { return UI.toast("Dosya okunamadı. Geçerli bir yedek (.json) seçin.", "error"); }
    const ok = await UI.confirmDialog({ title: "Yedeği yükle", message: "Ayarlar, ders programı ve takvim yedekteki verilerle değiştirilecek. Üye hesapları yedekten oluşturulamaz; üyeleri Üyeler ekranından yeniden ekleyin. Devam edilsin mi?", confirmText: "Yükle ve değiştir", danger: true });
    if (!ok) return;
    try { await DB.importAll(data, actor()); UI.toast("Yedek yüklendi."); }
    catch (err) { UI.toast(UI.errorMessage(err), "error"); }
  });

  /* ============================ ORTAK ============================ */
  function empty(ic, title, text) {
    return `<div class="empty">${UI.icon(ic, 34)}<h3>${title}</h3><p class="muted">${text}</p></div>`;
  }

  // Veri değişince (bu sekme ya da başka sekme) aktif görünümü yenile
  let t;
  DB.subscribe(key => {
    if (key === DB.KEYS.requests) checkNewRequests();
    clearTimeout(t); t = setTimeout(refresh, 40);
  });
  setInterval(() => { if (view === "dashboard" || view === "courts") refresh(); }, 60 * 1000);

  // Bağlantı göstergesi
  const chip = document.getElementById("fb-chip");
  const setNet = () => { const on = navigator.onLine; chip.classList.toggle("is-off", !on); chip.lastChild.textContent = on ? "Firebase bağlı" : "Bağlantı yok"; };
  window.addEventListener("online", setNet); window.addEventListener("offline", setNet); setNet();

  go(location.hash.slice(1) || "dashboard");
  UI.hideLoader();
});
