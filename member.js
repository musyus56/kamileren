/* =====================================================================
   member.js — Üye paneli
   Üye takvimi görüntüler ve boş saatler için rezervasyon TALEBİ gönderir.
   Talep yönetime düşer; saat ancak admin onayladığında DOLU olur.
   ===================================================================== */
TK.ready.then(function () {
  "use strict";
  const {
    DB, COURTS, DAYS, STATUS, REQ_STATUS, hourRange, hourLabel, formatDayDate, formatWeekRange, formatDateTime,
    renderCourtTable, computeStats, effectiveStatus, slotKey, escapeHtml
  } = TK;

  const me = TKAuth.guardPage("member");
  if (!me) return;

  UI.hydrateIcons();
  document.getElementById("logout-btn").addEventListener("click", TKAuth.logout);
  document.getElementById("pw-btn").addEventListener("click", TKAuth.openChangePassword);

  let courtFilter = "all";
  let showAllRequests = false;

  function telHref(phone) { return "tel:" + String(phone || "").replace(/[^\d+]/g, ""); }
  const myRequests = () => DB.getRequests().filter(r => r.uid === me.uid).sort((a, b) => b.createdAt - a.createdAt);

  function render() {
    const settings = DB.getSettings();
    const lessons = DB.getLessons();
    const weekId = DB.currentWeekId();
    const week = DB.getWeek(weekId);
    const user = TKAuth.currentUser() || me;
    const pending = DB.pendingMap(weekId);

    document.querySelectorAll("[data-club-name]").forEach(el => el.textContent = settings.clubName);
    document.title = "Kort Müsaitlik · " + settings.clubName;
    document.getElementById("u-name").textContent = user.displayName || user.email;
    document.getElementById("u-avatar").textContent = UI.initials(user.displayName || user.email);
    document.getElementById("week-range").textContent = formatWeekRange(weekId);

    const call = document.getElementById("call-card");
    document.getElementById("club-phone").textContent = settings.clubPhone || "Numara tanımlanmamış";
    if (settings.clubPhone) { call.href = telHref(settings.clubPhone); call.classList.remove("is-disabled"); }
    else { call.removeAttribute("href"); call.classList.add("is-disabled"); }

    renderMyRequests();

    const stats = computeStats(settings, week.slots, lessons);
    document.getElementById("summary-strip").innerHTML = COURTS.map(c => `
      <div class="sum-card">
        <div class="sum-head"><span class="court-badge">Kort ${c}</span><span class="sum-free"><b>${stats[c].bos}</b> boş saat</span></div>
        <div class="stack-bar" title="Doluluk %${stats[c].occupancy}">
          <span class="st-dolu" style="width:${(stats[c].dolu / stats[c].total) * 100}%"></span>
          <span class="st-ders" style="width:${(stats[c].ders / stats[c].total) * 100}%"></span>
        </div>
        <small class="muted">Haftalık doluluk %${stats[c].occupancy}</small>
      </div>`).join("");

    const courts = courtFilter === "all" ? COURTS : [+courtFilter];
    document.getElementById("courts").innerHTML = courts.map(c => `
      <section class="card court-card">
        <div class="card-head">
          <h2><span class="court-badge lg">Kort ${c}</span> Haftalık Müsaitlik</h2>
          <small class="muted">Boş saate dokunarak rezervasyon talebi gönderin</small>
        </div>
        ${renderCourtTable({ court: c, weekId, settings, slots: week.slots, lessons, pending, mineUid: me.uid })}
      </section>`).join("");
  }

  /* ---------------- Taleplerim ---------------- */
  function renderMyRequests() {
    const box = document.getElementById("my-requests");
    const list = myRequests();
    if (!list.length) { box.hidden = true; return; }
    box.hidden = false;
    const pendingN = list.filter(r => r.status === "pending").length;
    const shown = showAllRequests ? list.slice(0, 30) : list.slice(0, 4);
    box.innerHTML = `
      <div class="card-head">
        <h2>${UI.icon("calendar", 20)} Rezervasyon taleplerim</h2>
        ${pendingN ? `<span class="tag rq-pending">${pendingN} onay bekliyor</span>` : ""}
      </div>
      <div class="req-list">${shown.map(r => `
        <div class="req-item ${REQ_STATUS[r.status].cls}${r.seenByMember === false ? " is-new" : ""}">
          <div class="req-when">
            <strong>Kort ${r.court} · ${DAYS[r.day]} ${formatDayDate(r.weekId, r.day)}</strong>
            <small>${hourRange(r.hour)}${r.note ? " · “" + escapeHtml(r.note) + "”" : ""}</small>
            ${r.adminNote ? `<small class="req-admin-note">Yönetim notu: ${escapeHtml(r.adminNote)}</small>` : ""}
          </div>
          <div class="req-side">
            <span class="tag ${REQ_STATUS[r.status].cls}">${REQ_STATUS[r.status].label}</span>
            ${r.status === "pending" ? `<button class="btn-text" data-cancel="${r.id}">İptal et</button>` : ""}
          </div>
        </div>`).join("")}</div>
      ${list.length > 4 ? `<button class="btn-text more" id="req-more">${showAllRequests ? "Daha az göster" : `Tümünü göster (${list.length})`}</button>` : ""}`;
  }

  document.getElementById("my-requests").addEventListener("click", async e => {
    if (e.target.closest("#req-more")) { showAllRequests = !showAllRequests; renderMyRequests(); return; }
    const c = e.target.closest("[data-cancel]");
    if (!c) return;
    const ok = await UI.confirmDialog({ title: "Talebi iptal et", message: "Bu rezervasyon talebi geri çekilecek ve saat tekrar boş görünecek.", confirmText: "İptal et", danger: true });
    if (!ok) return;
    try { DB.cancelRequest(c.dataset.cancel, me); UI.toast("Talebiniz iptal edildi."); }
    catch (err) { UI.toast(UI.errorMessage(err), "error"); }
  });

  /* ---------------- Hücre: ayrıntı + rezervasyon talebi ---------------- */
  document.getElementById("courts").addEventListener("click", e => {
    const td = e.target.closest("td.cell");
    if (td) openSlot(+td.dataset.court, +td.dataset.day, +td.dataset.hour, td.classList.contains("is-past"));
  });
  document.getElementById("courts").addEventListener("keydown", e => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("td.cell")) { e.preventDefault(); e.target.click(); }
  });

  function openSlot(court, day, hour, past) {
    const settings = DB.getSettings();
    const weekId = DB.currentWeekId();
    const st = effectiveStatus(court, day, hour, DB.getWeek(weekId).slots, DB.getLessons()).status;
    const pend = st === "bos" ? (DB.pendingMap(weekId)[slotKey(court, day, hour)] || []) : [];
    const mine = pend.find(r => r.uid === me.uid);
    const title = `Kort ${court} · ${DAYS[day]}`;
    const time = `<div class="slot-time">${UI.icon("clock", 18)} ${formatDayDate(weekId, day)} · ${hourRange(hour)}</div>`;
    const callBtn = settings.clubPhone ? `<a class="btn btn-ghost" href="${telHref(settings.clubPhone)}">${UI.icon("phone", 18)} Ara</a>` : "";

    // Rezerve edilebilir saat
    if (st === "bos" && !past && !pend.length) {
      const m = UI.openModal({
        title, size: "sm",
        body: `
          <div class="slot-detail">${time}<span class="pill-lg st-bos">BOŞ</span></div>
          <div class="alert alert-error" id="rq-err" hidden></div>
          <label class="field rq-note"><span>Not <small class="muted">(isteğe bağlı — ör. kiminle oynayacağınız)</small></span>
            <textarea id="rq-note" maxlength="140" rows="2" placeholder="Örn. Tekli maç, 2 kişi"></textarea></label>
          <p class="muted small rq-info">${UI.icon("info", 16)} Talebiniz yönetime iletilir. Onaylanana kadar saat “BEKLEMEDE” görünür; onaylanınca DOLU olur.</p>`,
        footer: `${callBtn}<span class="spacer"></span><button class="btn btn-ghost" data-close>Vazgeç</button><button class="btn btn-primary" id="rq-send" data-busy="Gönderiliyor…">${UI.icon("check", 18)} Rezerve Et</button>`
      });
      const send = m.querySelector("#rq-send");
      send.addEventListener("click", () => UI.withBusy(send, async () => {
        try {
          DB.createRequest({ court, day, hour, note: m.querySelector("#rq-note").value }, me);
          UI.closeModal();
          UI.toast("Talebiniz yönetime iletildi. Onay bekleniyor.");
        } catch (err) {
          const el = m.querySelector("#rq-err"); el.textContent = UI.errorMessage(err); el.hidden = false;
        }
      }));
      return;
    }

    let pill = `<span class="pill-lg ${STATUS[st].cls}">${STATUS[st].label}</span>`;
    let msg, footer = `<button class="btn btn-primary" data-close>Tamam</button>`;
    if (mine) {
      pill = `<span class="pill-lg st-bekle">BEKLEMEDE</span>`;
      msg = "Bu saat için talebiniz yönetimin onayını bekliyor. Onaylandığında size bildirim gösterilir.";
      footer = `<button class="btn btn-outline-danger" id="rq-cancel">Talebi iptal et</button><button class="btn btn-primary" data-close>Tamam</button>`;
    } else if (pend.length) {
      pill = `<span class="pill-lg st-bekle">BEKLEMEDE</span>`;
      msg = "Bu saat için başka bir üyenin onay bekleyen talebi var. Talep reddedilirse saat tekrar boşa çıkar.";
    } else if (st === "bos") msg = "Bu saat geçmişte kaldı.";
    else if (st === "dolu") msg = "Bu saat dolu. Başka bir boş saat seçebilirsiniz.";
    else msg = "Bu saat kulüp dersleri için ayrılmıştır.";

    const m = UI.openModal({ title, size: "sm", body: `<div class="slot-detail">${time}${pill}<p>${escapeHtml(msg)}</p></div>`, footer });
    const cb = m.querySelector("#rq-cancel");
    if (cb) cb.addEventListener("click", () => {
      try { DB.cancelRequest(mine.id, me); UI.closeModal(); UI.toast("Talebiniz iptal edildi."); }
      catch (err) { UI.toast(UI.errorMessage(err), "error"); }
    });
  }

  document.querySelectorAll(".seg-btn[data-court]").forEach(b => b.addEventListener("click", () => {
    courtFilter = b.dataset.court;
    document.querySelectorAll(".seg-btn[data-court]").forEach(x => x.classList.toggle("is-active", x === b));
    render();
  }));

  /* ---------------- Talep sonucu bildirimleri ---------------- */
  const announced = new Set();
  function announceDecisions() {
    const unseen = myRequests().filter(r => r.seenByMember === false && !announced.has(r.id + r.status));
    unseen.forEach(r => announced.add(r.id + r.status));
    if (!unseen.length) return;
    unseen.slice(0, 3).forEach(r => {
      const when = `Kort ${r.court} · ${DAYS[r.day]} ${hourLabel(r.hour)}`;
      if (r.status === "approved") UI.toast(`Talebiniz onaylandı: ${when}`, "success", 6000);
      else if (r.status === "rejected") UI.toast(`Talebiniz reddedildi: ${when}${r.adminNote ? " — " + r.adminNote : ""}`, "error", 7000);
      else if (r.status === "expired") UI.toast(`Talebinizin süresi doldu: ${when}`, "info", 6000);
      else if (r.status === "cancelled") UI.toast(`Talebiniz iptal edildi: ${when}`, "info", 6000);
    });
    render();                       // "yeni" vurgusu bir kez görünsün
    setTimeout(() => DB.markRequestsSeen("member", me.uid), 4000);
  }

  // Admin başka sekmede değişiklik yaptığında ekran anında yenilenir
  let t;
  DB.subscribe(key => {
    clearTimeout(t);
    t = setTimeout(() => { render(); if (key === DB.KEYS.requests) announceDecisions(); }, 60);
  });
  setInterval(render, 60 * 1000);

  render();
  announceDecisions();
  UI.hideLoader();
});
