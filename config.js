/* =====================================================================
   config.js — Firebase veri katmanı + ortak alan yardımcıları
   ---------------------------------------------------------------------
   Veriler Firestore'da, hesaplar Firebase Authentication'da tutulur.
   Firebase ayarları sitenin kök klasöründeki firebase-config.js
   dosyasından okunur (sayfalar onu bu dosyadan ÖNCE yükler).
   Tüm okuma/yazma işlemleri aşağıdaki "DB" nesnesi üzerinden yapılır.
   Sayfalar TK.ready tamamlandıktan sonra çalışır.
   ===================================================================== */
(function () {
  "use strict";

  const PREFIX = "tk_";
  const KEYS = {
    users: PREFIX + "users",
    settings: PREFIX + "settings",
    lessons: PREFIX + "lessons",
    weeks: PREFIX + "weeks",
    state: PREFIX + "state",
    session: PREFIX + "session",
    requests: PREFIX + "requests"
  };
  const MAX_PENDING_PER_MEMBER = 5;
  const REQ_STATUS = {
    pending:   { label: "Onay bekliyor", cls: "rq-pending" },
    approved:  { label: "Onaylandı",     cls: "rq-approved" },
    rejected:  { label: "Reddedildi",    cls: "rq-rejected" },
    cancelled: { label: "İptal edildi",  cls: "rq-cancelled" },
    expired:   { label: "Süresi doldu",  cls: "rq-cancelled" }
  };

  /* ------------------------- Sabitler ------------------------- */
  const COURTS = [1, 2];
  const DAYS = ["Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi", "Pazar"];
  const DAYS_SHORT = ["Pzt", "Sal", "Çar", "Per", "Cum", "Cmt", "Paz"];
  const MONTHS_SHORT = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
  const TZ = "Europe/Istanbul";

  const STATUS = {
    bos:  { label: "BOŞ",  cls: "st-bos"  },
    dolu: { label: "DOLU", cls: "st-dolu" },
    ders: { label: "DERS", cls: "st-ders" }
  };

  const DEFAULT_SETTINGS = {
    clubName: "Tenis Kulübü",
    clubPhone: "",
    startHour: 8,
    endHour: 22,
    historyWeeks: 26
  };

  /* --------------------- Tarih / hafta yardımcıları --------------------- */
  const pad = n => String(n).padStart(2, "0");

  /** Verilen an için İstanbul saat dilimindeki tarih parçaları */
  function istanbulParts(date) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false, weekday: "short"
    }).formatToParts(date || new Date());
    const get = t => (parts.find(p => p.type === t) || {}).value;
    const wd = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[get("weekday")];
    return {
      year: +get("year"), month: +get("month"), day: +get("day"),
      hour: +get("hour") % 24, minute: +get("minute"), weekdayIndex: wd
    };
  }
  const istanbulNow = () => istanbulParts(new Date());

  function parseWeekId(weekId) {
    const [y, m, d] = weekId.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d));
  }
  function toWeekId(date) {
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  }
  function weekIdOf(date) {
    const n = istanbulParts(date);
    const d = new Date(Date.UTC(n.year, n.month - 1, n.day));
    d.setUTCDate(d.getUTCDate() - n.weekdayIndex);
    return toWeekId(d);
  }
  /** Takvimde gösterilen haftanın kimliği (pazartesi tarihi, İstanbul saatine göre) */
  const computeCurrentWeekId = () => weekIdOf(new Date());

  /**
   * Sıfırlamanın hedeflediği hafta: Pazar 23:59 (İstanbul) itibarıyla yeni hafta başlar.
   * Bunun için "1 dakika sonrası"nın haftasına bakılır.
   */
  const computeResetTargetWeekId = () => weekIdOf(new Date(Date.now() + 60 * 1000));

  function dayDate(weekId, dayIndex) {
    const d = parseWeekId(weekId);
    d.setUTCDate(d.getUTCDate() + dayIndex);
    return d;
  }
  function formatDayDate(weekId, dayIndex) {
    const d = dayDate(weekId, dayIndex);
    return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}`;
  }
  function formatWeekRange(weekId) {
    if (!weekId) return "—";
    const a = dayDate(weekId, 0), b = dayDate(weekId, 6);
    const left = a.getUTCMonth() === b.getUTCMonth() ? `${a.getUTCDate()}` : `${a.getUTCDate()} ${MONTHS_SHORT[a.getUTCMonth()]}`;
    return `${left} – ${b.getUTCDate()} ${MONTHS_SHORT[b.getUTCMonth()]} ${b.getUTCFullYear()}`;
  }
  function formatDateTime(ts) {
    if (!ts) return "—";
    return new Intl.DateTimeFormat("tr-TR", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" }).format(new Date(ts));
  }
  const hourLabel = h => `${pad(h)}:00`;
  const hourRange = h => `${pad(h)}:00 – ${pad((h + 1) % 24)}:00`;

  /* ------------------------- Kort durum mantığı ------------------------- */
  const slotKey = (court, day, hour) => `c${court}_d${day}_h${pad(hour)}`;

  function lessonAt(lessons, court, day, hour) {
    return lessons.find(l => l.active !== false && l.court === court && l.day === day && hour >= l.startHour && hour < l.endHour) || null;
  }

  /**
   * Hücrenin gerçek durumu:
   *  1) Bu haftaya ait elle girilmiş kayıt varsa o geçerlidir (ör. dersi bu hafta iptal → BOŞ)
   *  2) Yoksa haftalık tekrar eden ders programı → DERS
   *  3) Hiçbiri yoksa → BOŞ
   */
  function effectiveStatus(court, day, hour, slots, lessons) {
    const manual = slots && slots[slotKey(court, day, hour)];
    const lesson = lessonAt(lessons, court, day, hour);
    if (manual && STATUS[manual.status]) return { status: manual.status, source: "manual", lesson, manual };
    if (lesson) return { status: "ders", source: "lesson", lesson };
    return { status: "bos", source: "default", lesson: null };
  }

  function hoursList(settings) {
    const s = Number.isInteger(settings && settings.startHour) ? settings.startHour : DEFAULT_SETTINGS.startHour;
    const e = Number.isInteger(settings && settings.endHour) ? settings.endHour : DEFAULT_SETTINGS.endHour;
    const out = [];
    for (let h = s; h < e; h++) out.push(h);
    return out;
  }

  function computeStats(settings, slots, lessons) {
    const hours = hoursList(settings);
    const res = {};
    for (const c of COURTS) {
      const r = { bos: 0, dolu: 0, ders: 0, total: 0, perDay: DAYS.map(() => ({ bos: 0, dolu: 0, ders: 0 })) };
      for (let d = 0; d < 7; d++) for (const h of hours) {
        const st = effectiveStatus(c, d, h, slots, lessons).status;
        r[st]++; r.total++; r.perDay[d][st]++;
      }
      r.occupancy = r.total ? Math.round(((r.dolu + r.ders) / r.total) * 100) : 0;
      res[c] = r;
    }
    return res;
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /** Haftalık kort tablosu (üye ve admin ekranları aynı bileşeni kullanır) */
  function renderCourtTable(o) {
    const { court, weekId, settings, slots, lessons } = o;
    const editable = !!o.editable;
    const notes = o.notes || {};
    const pending = o.pending || {};   // slotKey → bekleyen talep listesi
    const mineUid = o.mineUid || null;
    const hours = hoursList(settings);
    const now = istanbulNow();
    const isThisWeek = o.highlightNow !== false && weekId === computeCurrentWeekId();
    let html = `<div class="table-scroll"><table class="court-table" data-court="${court}"><thead><tr><th class="th-hour">Saat</th>`;
    DAYS.forEach((d, i) => {
      const today = isThisWeek && i === now.weekdayIndex;
      html += `<th class="${today ? "is-today" : ""}"><span class="d-full">${d}</span><span class="d-short">${DAYS_SHORT[i]}</span><small>${formatDayDate(weekId, i)}</small></th>`;
    });
    html += `</tr></thead><tbody>`;
    for (const h of hours) {
      const nowRow = isThisWeek && h === now.hour;
      html += `<tr class="${nowRow ? "is-now-row" : ""}"><th class="th-hour">${hourLabel(h)}</th>`;
      for (let d = 0; d < 7; d++) {
        const e = effectiveStatus(court, d, h, slots, lessons);
        const past = isThisWeek && (d < now.weekdayIndex || (d === now.weekdayIndex && h < now.hour));
        const key = slotKey(court, d, h);
        let sub = "";
        if (editable) {
          if (notes[key]) sub = notes[key];
          else if (e.status === "ders" && e.lesson && e.source === "lesson") sub = e.lesson.title || "Ders";
        }
        const flag = editable && e.source === "manual" && e.lesson ? `<i class="flag" title="Ders programının üzerine yazıldı"></i>` : "";
        const pend = e.status === "bos" ? (pending[key] || []) : [];
        let cls = STATUS[e.status].cls, label = STATUS[e.status].label;
        if (pend.length) {
          cls = "st-bekle";
          label = editable ? `TALEP${pend.length > 1 ? " ×" + pend.length : ""}` : "BEKLEMEDE";
          if (editable) sub = pend.map(r => r.userName).join(", ");
          else if (mineUid && pend.some(r => r.uid === mineUid)) sub = "Sizin talebiniz";
        }
        html += `<td class="cell ${cls}${past ? " is-past" : ""}${editable ? " is-editable" : ""}" data-court="${court}" data-day="${d}" data-hour="${h}" data-key="${key}" tabindex="0" role="button" aria-label="Kort ${court} ${DAYS[d]} ${hourLabel(h)} ${label}"><span class="pill">${label}</span>${sub ? `<span class="cell-sub">${escapeHtml(sub)}</span>` : ""}${flag}</td>`;
      }
      html += `</tr>`;
    }
    html += `</tbody></table></div>`;
    return html;
  }

  /* =====================================================================
     DB — Firebase veri katmanı (Firestore + Firebase Authentication)
     ---------------------------------------------------------------------
     Firestore koleksiyonları (hepsi "kort_" ön ekli, site içeriğiyle karışmaz):
       kort_config/settings   kulüp ayarları (herkes okuyabilir)
       kort_config/state      aktif hafta bilgisi
       kort_config/setup      ilk kurulum kilidi (ilk admin oluşunca yazılır)
       kort_users/{uid}       kullanıcı profili (uid = Firebase Auth uid)
       kort_lessons/{id}      tekrar eden dersler
       kort_weeks/{haftaId}   haftalık BOŞ/DOLU/DERS kayıtları ve arşivler
       kort_notes/{haftaId}   yalnızca yönetimin gördüğü hücre notları
       kort_requests/{id}     rezervasyon talepleri (üye yalnızca kendisininkini görür)
       kort_locks/{hafta__saat} bekleyen talep kilidi (aynı saate ikinci talep engellenir)
     Okumalar bellekteki önbellekten senkron yapılır; önbellek onSnapshot ile canlı tutulur.
     Yazmalar önce önbelleğe uygulanır, sonra Firestore'a gönderilir.
     ===================================================================== */
  const SDK = "https://www.gstatic.com/firebasejs/10.12.2/";
  const listeners = new Set();
  const notify = key => listeners.forEach(fn => { try { fn(key); } catch (e) { console.error(e); } });

  const C = {
    settings: {}, state: {}, setup: false,
    lessons: [], weeks: {}, notes: {}, requests: [], locks: {}, users: [], me: null
  };
  let F, A, app, auth, db, pendingWrites = new Set();

  const uid = () => "u_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const lid = () => "l_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const rid = () => "r_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const lockId = (weekId, key) => weekId + "__" + key;
  const normEmail = e => String(e || "").trim().toLocaleLowerCase("tr-TR");
  const isEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
  const clone = o => JSON.parse(JSON.stringify(o));
  function fail(msg) { const e = new Error(msg); e.userMessage = msg; throw e; }
  const isAdmin = () => !!(C.me && C.me.role === "admin" && !C.me.disabled);

  const ref = (col, id) => F.doc(db, col, id);

  function writeError(e, fallbackMsg) {
    console.error(e);
    const code = (e && e.code) || "";
    const msg = code === "permission-denied" ? (fallbackMsg || "Bu işlem için yetkiniz yok.")
      : code === "unavailable" ? "Sunucuya ulaşılamıyor. İnternet bağlantınızı kontrol edin."
      : (fallbackMsg || "Değişiklik kaydedilemedi. Sayfayı yenileyip tekrar deneyin.");
    if (window.UI) UI.toast(msg, "error", 5000); else alert(msg);
  }
  /** Firestore'a yazar; hata olursa kullanıcıya bildirir, onError ile önbelleği geri alır */
  function persist(promise, onError, msg) {
    const p = Promise.resolve(promise).catch(e => { if (onError) try { onError(); } catch (_) {} writeError(e, msg); throw e; });
    pendingWrites.add(p);
    p.catch(() => {}).finally(() => pendingWrites.delete(p));
    return p;
  }
  /** Çok sayıda işlemi 400'lük gruplar halinde batch ile yazar */
  async function runOps(ops) {
    for (let i = 0; i < ops.length; i += 400) {
      const b = F.writeBatch(db);
      ops.slice(i, i + 400).forEach(op => {
        if (op[0] === "set") b.set(op[1], op[2], op[3] || {});
        else if (op[0] === "update") b.update(op[1], op[2]);
        else if (op[0] === "delete") b.delete(op[1]);
      });
      await b.commit();
    }
  }

  function authErrorMessage(e) {
    const c = (e && e.code) || "";
    if (/invalid-credential|wrong-password|user-not-found|invalid-email|invalid-login/.test(c)) return "E-posta veya şifre hatalı.";
    if (/too-many-requests/.test(c)) return "Çok fazla hatalı deneme yapıldı. Birkaç dakika sonra tekrar deneyin.";
    if (/email-already-in-use/.test(c)) return "Bu e-posta adresiyle kayıtlı bir hesap zaten var. Daha önce silinmiş bir hesapsa, Firebase konsolundaki Authentication listesinden de silin.";
    if (/weak-password/.test(c)) return "Şifre en az 6 karakter olmalı.";
    if (/network-request-failed/.test(c)) return "Sunucuya ulaşılamıyor. İnternet bağlantınızı kontrol edin.";
    if (/operation-not-allowed/.test(c)) return "Firebase'de E-posta/Şifre girişi açık değil (Authentication → Sign-in method).";
    if (/unauthorized-domain/.test(c)) return "Bu alan adı Firebase'de yetkili değil (Authentication → Settings → Authorized domains).";
    if (/requires-recent-login/.test(c)) return "Güvenlik nedeniyle tekrar giriş yapmanız gerekiyor.";
    return (e && e.message) || "Beklenmeyen bir hata oluştu.";
  }
  function authFail(e) { fail(authErrorMessage(e)); }

  /* ---------------- Canlı abonelikler ---------------- */
  function subscribeAll(role, myUid) {
    const waits = [];
    const live = (target, onData, key) => {
      let first = true;
      waits.push(new Promise((resolve, reject) => {
        const handler = snap => { onData(snap); if (first) { first = false; resolve(); } else notify(key); };
        const err = e => { console.error(e); if (first) { first = false; reject(e); } };
        F.onSnapshot(target, handler, err);
      }));
    };
    const docs = snap => { const o = {}; snap.forEach(d => o[d.id] = d.data()); return o; };

    live(ref("kort_config", "settings"), s => { C.settings = s.exists() ? s.data() : {}; }, KEYS.settings);
    live(ref("kort_config", "state"), s => { C.state = s.exists() ? s.data() : {}; }, KEYS.state);
    live(F.collection(db, "kort_lessons"), s => { C.lessons = s.docs.map(d => Object.assign({ id: d.id }, d.data())); }, KEYS.lessons);
    live(F.collection(db, "kort_weeks"), s => { C.weeks = docs(s); }, KEYS.weeks);
    live(F.collection(db, "kort_locks"), s => { C.locks = docs(s); }, KEYS.requests);

    if (role === "admin") {
      live(F.collection(db, "kort_users"), s => {
        C.users = s.docs.map(d => Object.assign({}, d.data(), { uid: d.id }));
        C.me = C.users.find(u => u.uid === myUid) || null;
      }, KEYS.users);
      live(F.collection(db, "kort_notes"), s => { const o = {}; s.forEach(d => o[d.id] = (d.data() || {}).notes || {}); C.notes = o; }, KEYS.weeks);
      live(F.collection(db, "kort_requests"), s => { C.requests = s.docs.map(d => Object.assign({}, d.data(), { id: d.id })); }, KEYS.requests);
    } else {
      live(ref("kort_users", myUid), s => {
        C.me = s.exists() ? Object.assign({}, s.data(), { uid: myUid }) : null;
        C.users = C.me ? [C.me] : [];
      }, KEYS.users);
      live(F.query(F.collection(db, "kort_requests"), F.where("uid", "==", myUid)), s => {
        C.requests = s.docs.map(d => Object.assign({}, d.data(), { id: d.id }));
      }, KEYS.requests);
    }
    return Promise.all(waits);
  }

  /* ---------------- Başlatma ---------------- */
  const ready = (async () => {
    const cfg = window.KE_FIREBASE || {};
    if (!cfg.apiKey || !cfg.projectId || /^BURAYA/.test(cfg.apiKey)) {
      const e = new Error("firebase-config.js dosyasında Firebase ayarları yok."); e.setup = true; throw e;
    }
    const [appM, authM, fsM] = await Promise.all([
      import(SDK + "firebase-app.js"), import(SDK + "firebase-auth.js"), import(SDK + "firebase-firestore.js")
    ]);
    F = fsM; A = authM;
    app = appM.getApps().find(a => a.name === "[DEFAULT]") || appM.initializeApp(cfg);
    auth = A.getAuth(app);
    db = F.getFirestore(app);
    DB._secondaryFactory = () => {
      const sec = appM.getApps().find(a => a.name === "kort-ikincil") || appM.initializeApp(cfg, "kort-ikincil");
      return A.getAuth(sec);
    };

    const user = await new Promise(res => { const un = A.onAuthStateChanged(auth, u => { un(); res(u); }); });
    try { const s = await F.getDoc(ref("kort_config", "setup")); C.setup = s.exists(); } catch (e) { C.setup = true; }

    if (user) {
      let prof = null;
      try { const p = await F.getDoc(ref("kort_users", user.uid)); prof = p.exists() ? Object.assign({}, p.data(), { uid: user.uid }) : null; } catch (e) { prof = null; }
      if (prof && !prof.disabled) {
        C.me = prof; C.users = [prof];
        await subscribeAll(prof.role, user.uid);
        return;
      }
      // Kort sisteminde kaydı olmayan ya da devre dışı hesap: oturumu kapat
      if (prof && prof.disabled) DB._disabledAtLoad = true;
      await A.signOut(auth).catch(() => {});
    }
    try { const s = await F.getDoc(ref("kort_config", "settings")); C.settings = s.exists() ? s.data() : {}; } catch (_) {}
  })();

  // Bağlantı kurulamazsa sayfayı anlaşılır bir mesajla değiştir
  ready.catch(err => {
    console.error(err);
    const show = () => {
      const l = document.getElementById("page-loader"); if (l) l.remove();
      document.body.innerHTML = `<div style="min-height:100vh;display:grid;place-items:center;padding:24px;font-family:system-ui,sans-serif;text-align:center;background:#f4f6f5;color:#14233a">
        <div style="max-width:420px"><h1 style="font-size:1.4rem;margin-bottom:10px">Sisteme bağlanılamadı</h1>
        <p style="color:#4a5a6e;line-height:1.5">${err && err.setup ? "Firebase ayarları eksik. firebase-config.js dosyasını kontrol edin." : "İnternet bağlantınızı kontrol edip sayfayı yenileyin."}</p>
        <button onclick="location.reload()" style="margin-top:18px;padding:10px 22px;border:0;border-radius:999px;background:#14233a;color:#fff;font:inherit;cursor:pointer">Yeniden dene</button></div></div>`;
    };
    if (document.body) show(); else document.addEventListener("DOMContentLoaded", show);
  });

  /* ---------------- Yardımcı: hafta nesneleri ---------------- */
  function weekWithNotes(k) {
    const w = C.weeks[k] ? clone(C.weeks[k]) : null;
    if (!w) return null;
    w.slots = w.slots || {};
    w.notes = Object.assign({}, C.notes[k] || {});
    return w;
  }
  function summaryOf(slots, settings, lessons) {
    const stats = computeStats(settings, slots || {}, lessons);
    return {
      court1: { dolu: stats[1].dolu, ders: stats[1].ders, bos: stats[1].bos, occupancy: stats[1].occupancy },
      court2: { dolu: stats[2].dolu, ders: stats[2].ders, bos: stats[2].bos, occupancy: stats[2].occupancy }
    };
  }

  const DB = {
    KEYS,
    ready,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Bekleyen bütün yazmaların bitmesini bekler (sayfadan ayrılmadan önce) */
    flush() { return Promise.allSettled([...pendingWrites]); },
    isConnected() { return !!db; },

    /* ---------- Ayarlar ---------- */
    getSettings() { return Object.assign({}, DEFAULT_SETTINGS, C.settings || {}); },
    saveSettings(patch) {
      const s = Object.assign(this.getSettings(), patch);
      if (!Number.isInteger(s.startHour) || !Number.isInteger(s.endHour) || s.startHour < 0 || s.endHour > 24 || s.endHour <= s.startHour) {
        fail("Çalışma saatleri geçersiz. Bitiş saati başlangıçtan büyük olmalı.");
      }
      if (!Number.isInteger(s.historyWeeks) || s.historyWeeks < 0 || s.historyWeeks > 520) fail("Geçmiş hafta sayısı 0–520 arasında olmalı.");
      s.clubName = String(s.clubName || "").trim().slice(0, 60) || DEFAULT_SETTINGS.clubName;
      s.clubPhone = String(s.clubPhone || "").trim().slice(0, 30);
      const prev = C.settings;
      C.settings = s; notify(KEYS.settings);
      persist(F.setDoc(ref("kort_config", "settings"), s), () => { C.settings = prev; notify(KEYS.settings); });
      return s;
    },

    /* ---------- Kullanıcılar ---------- */
    getUsers() { return C.users.slice(); },
    getUser(id) { return C.users.find(u => u.uid === id) || null; },
    hasAdmin() { return C.setup; },
    publicUser(u) { if (!u) return null; const { passHash, salt, ...rest } = u; return rest; },

    async createUser({ email, password, displayName, phone, role }, actor) {
      email = normEmail(email);
      if (!isEmail(email)) fail("Geçerli bir e-posta adresi girin.");
      if (!password || password.length < 6) fail("Şifre en az 6 karakter olmalı.");
      role = role === "admin" ? "admin" : "member";
      const profile = {
        email, role,
        displayName: String(displayName || "").trim().slice(0, 80),
        phone: String(phone || "").trim().slice(0, 30),
        disabled: false, createdAt: Date.now(), createdBy: actor ? actor.uid : "kurulum", lastLoginAt: null
      };

      // İlk kurulum: kendi hesabını oluşturur ve kurulum kilidini aynı anda yazar
      if (!actor) {
        if (C.setup) fail("Bu sistemde zaten bir yönetici hesabı var. Sayfayı yenileyin.");
        profile.role = "admin";
        let cred;
        try { cred = await A.createUserWithEmailAndPassword(auth, email, password); } catch (e) { authFail(e); }
        const u = cred.user.uid;
        try {
          const b = F.writeBatch(db);
          b.set(ref("kort_users", u), profile);
          b.set(ref("kort_config", "setup"), { adminUid: u, createdAt: Date.now() });
          await b.commit();
        } catch (e) {
          await cred.user.delete().catch(() => {});
          fail(e && e.code === "permission-denied" ? "Kurulum yapılamadı: sistemde zaten bir yönetici var ya da Firestore kuralları yüklenmemiş." : "Kurulum kaydedilemedi. İnternet bağlantınızı kontrol edin.");
        }
        C.setup = true;
        C.me = Object.assign({ uid: u }, profile); C.users = [C.me];
        return this.publicUser(C.me);
      }

      if (!isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      if (C.users.some(x => x.email === email)) fail("Bu e-posta adresiyle kayıtlı bir hesap zaten var.");
      // Admin'in oturumunu bozmamak için hesap ikinci bir Firebase oturumunda açılır
      const secAuth = this._secondaryFactory();
      let cred;
      try { cred = await A.createUserWithEmailAndPassword(secAuth, email, password); } catch (e) { authFail(e); }
      const newUid = cred.user.uid;
      await A.signOut(secAuth).catch(() => {});
      try { await F.setDoc(ref("kort_users", newUid), profile); }
      catch (e) { fail("Hesap açıldı ama profil kaydedilemedi. Firestore kurallarını kontrol edin."); }
      const u = Object.assign({ uid: newUid }, profile);
      if (!C.users.some(x => x.uid === newUid)) C.users.push(u);
      notify(KEYS.users);
      return this.publicUser(u);
    },

    async updateUser(id, patch, actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      const u = C.users.find(x => x.uid === id);
      if (!u) fail("Kullanıcı bulunamadı.");
      const activeAdmins = C.users.filter(x => x.role === "admin" && !x.disabled).length;
      if (id === actor.uid && (patch.disabled === true || patch.role === "member")) fail("Kendi hesabınızı devre dışı bırakamaz veya yetkinizi düşüremezsiniz.");
      if (patch.role === "member" && u.role === "admin" && activeAdmins <= 1) fail("Sistemde en az bir aktif admin kalmalı.");
      if (patch.disabled === true && u.role === "admin" && activeAdmins <= 1) fail("Sistemde en az bir aktif admin kalmalı.");
      if (patch.password) fail("Başka bir kullanıcının şifresi buradan değiştirilemez. Şifre sıfırlama e-postası gönderin.");
      const up = {};
      if ("displayName" in patch) up.displayName = String(patch.displayName || "").trim().slice(0, 80);
      if ("phone" in patch) up.phone = String(patch.phone || "").trim().slice(0, 30);
      if ("disabled" in patch) up.disabled = !!patch.disabled;
      if ("role" in patch) up.role = patch.role === "admin" ? "admin" : "member";
      up.updatedAt = Date.now();
      try { await F.updateDoc(ref("kort_users", id), up); } catch (e) { writeError(e); throw Object.assign(new Error(""), { userMessage: "Kaydedilemedi." }); }
      Object.assign(u, up); notify(KEYS.users);
      return this.publicUser(u);
    },

    /** Şifre sıfırlama bağlantısını kullanıcının e-postasına gönderir */
    async sendPasswordReset(email) {
      try { await A.sendPasswordResetEmail(auth, normEmail(email)); } catch (e) { authFail(e); }
    },

    /** Kullanıcının kendi şifresini değiştirmesi (mevcut şifre doğrulanır) */
    async changeOwnPassword(id, currentPassword, newPassword) {
      const cu = auth.currentUser;
      if (!cu || cu.uid !== id || !C.me || C.me.disabled) fail("Hesabınız aktif değil.");
      if (!newPassword || newPassword.length < 6) fail("Yeni şifre en az 6 karakter olmalı.");
      if (newPassword === currentPassword) fail("Yeni şifre mevcut şifreden farklı olmalı.");
      try { await A.reauthenticateWithCredential(cu, A.EmailAuthProvider.credential(cu.email, currentPassword)); }
      catch (e) { if (/invalid-credential|wrong-password/.test(e.code || "")) fail("Mevcut şifreniz hatalı."); authFail(e); }
      try { await A.updatePassword(cu, newPassword); } catch (e) { authFail(e); }
      const now = Date.now();
      persist(F.updateDoc(ref("kort_users", id), { passwordChangedAt: now, updatedAt: now }));
    },

    deleteUser(id, actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      if (id === actor.uid) fail("Kendi hesabınızı silemezsiniz.");
      const u = C.users.find(x => x.uid === id);
      if (!u) fail("Kullanıcı bulunamadı.");
      if (u.role === "admin" && C.users.filter(x => x.role === "admin" && !x.disabled).length <= 1) fail("Sistemde en az bir aktif admin kalmalı.");
      const ops = [["delete", ref("kort_users", id)]];
      C.requests.filter(r => r.uid === id && r.status === "pending").forEach(r => {
        ops.push(["update", ref("kort_requests", r.id), { status: "cancelled", decidedAt: Date.now(), adminNote: "Üye hesabı silindi." }]);
        ops.push(["delete", ref("kort_locks", lockId(r.weekId, r.slotKey))]);
      });
      C.users = C.users.filter(x => x.uid !== id); notify(KEYS.users);
      persist(runOps(ops));
    },

    async authenticate(email, password) {
      email = normEmail(email);
      if (!email || !password) fail("E-posta veya şifre hatalı.");
      let cred;
      try { cred = await A.signInWithEmailAndPassword(auth, email, password); } catch (e) { authFail(e); }
      let p;
      try { p = await F.getDoc(ref("kort_users", cred.user.uid)); }
      catch (e) { await A.signOut(auth).catch(() => {}); fail("Hesap bilgileri okunamadı. Firestore kurallarının yüklendiğinden emin olun."); }
      if (!p.exists()) { await A.signOut(auth).catch(() => {}); fail("Bu hesap kort sisteminde kayıtlı değil. Kulüp yönetimiyle iletişime geçin."); }
      const prof = Object.assign({}, p.data(), { uid: cred.user.uid });
      if (prof.disabled) { await A.signOut(auth).catch(() => {}); fail("Bu hesap devre dışı bırakılmış. Lütfen kulüple iletişime geçin."); }
      prof.lastLoginAt = Date.now();
      await F.updateDoc(ref("kort_users", prof.uid), { lastLoginAt: prof.lastLoginAt }).catch(() => {});
      C.me = prof; C.users = [prof];
      return this.publicUser(prof);
    },

    /* ---------- Oturum (Firebase Authentication yönetir) ---------- */
    getSession() { return C.me ? { uid: C.me.uid } : null; },
    setSession() { /* Firebase oturumu kendisi saklar */ },
    async clearSession() {
      await this.flush();
      C.me = null;
      try { await A.signOut(auth); } catch (_) {}
    },

    /* ---------- Ders programı ---------- */
    getLessons() { return C.lessons.slice(); },
    saveLesson(data, actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      const l = {
        id: data.id || lid(),
        court: +data.court, day: +data.day,
        startHour: +data.startHour, endHour: +data.endHour,
        title: String(data.title || "").trim().slice(0, 50) || "Ders",
        coach: String(data.coach || "").trim().slice(0, 50),
        active: data.active !== false
      };
      if (!COURTS.includes(l.court)) fail("Geçersiz kort.");
      if (!(l.day >= 0 && l.day <= 6)) fail("Geçersiz gün.");
      if (!(l.startHour >= 0 && l.endHour <= 24 && l.endHour > l.startHour)) fail("Bitiş saati başlangıç saatinden sonra olmalı.");
      const lessons = C.lessons;
      const clash = lessons.find(x => x.id !== l.id && x.active !== false && l.active && x.court === l.court && x.day === l.day && l.startHour < x.endHour && x.startHour < l.endHour);
      if (clash) fail(`Bu saat aralığı "${clash.title}" (${hourLabel(clash.startHour)}–${hourLabel(clash.endHour)}) ile çakışıyor.`);
      const idx = lessons.findIndex(x => x.id === l.id);
      const now = Date.now();
      const prev = clone(lessons);
      const full = idx >= 0 ? Object.assign({}, lessons[idx], l, { updatedAt: now }) : Object.assign(l, { createdAt: now });
      if (idx >= 0) lessons[idx] = full; else lessons.push(full);
      notify(KEYS.lessons);
      persist(F.setDoc(ref("kort_lessons", full.id), full), () => { C.lessons = prev; notify(KEYS.lessons); });
      return full;
    },
    deleteLesson(id, actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      const prev = C.lessons;
      C.lessons = C.lessons.filter(l => l.id !== id); notify(KEYS.lessons);
      persist(F.deleteDoc(ref("kort_lessons", id)), () => { C.lessons = prev; notify(KEYS.lessons); });
    },

    /* ---------- Haftalar ---------- */
    getState() { return Object.assign({}, C.state); },
    getWeeks() { const o = {}; Object.keys(C.weeks).forEach(k => o[k] = weekWithNotes(k)); return o; },
    getWeek(weekId) { return weekWithNotes(weekId) || { weekId, slots: {}, notes: Object.assign({}, C.notes[weekId] || {}) }; },
    /** Gösterilen hafta: sıfırlama Pazar 23:59'da (İstanbul) olur; admin hiç açılmasa da hafta doğru ilerler */
    currentWeekId() {
      const s = C.state.currentWeekId, t = computeResetTargetWeekId();
      return !s || s < t ? t : s;
    },

    setSlot(weekId, key, status, note, actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      const now = Date.now();
      const w = C.weeks[weekId] || (C.weeks[weekId] = { weekId, slots: {}, createdAt: now });
      w.slots = w.slots || {};
      const ops = [];
      if (status === null) { delete w.slots[key]; ops.push(["set", ref("kort_weeks", weekId), { weekId, slots: { [key]: F.deleteField() }, updatedAt: now }, { merge: true }]); }
      else if (STATUS[status]) {
        const v = { status, updatedAt: now, updatedBy: actor.uid };
        w.slots[key] = v;
        ops.push(["set", ref("kort_weeks", weekId), { weekId, slots: { [key]: v }, updatedAt: now }, { merge: true }]);
      }
      if (note !== undefined) {
        const n = String(note || "").trim().slice(0, 60);
        const notes = C.notes[weekId] || (C.notes[weekId] = {});
        if (n) notes[key] = n; else delete notes[key];
        ops.push(["set", ref("kort_notes", weekId), { notes: { [key]: n ? n : F.deleteField() } }, { merge: true }]);
      }
      w.updatedAt = now;
      notify(KEYS.weeks);
      return persist(runOps(ops));
    },

    /** Haftalık sıfırlama (yalnızca admin oturumu yapar) */
    rollWeek(targetWeekId, reason) {
      if (!isAdmin()) return false;
      const prevId = C.state.currentWeekId;
      if (prevId === targetWeekId) return false;
      const settings = this.getSettings();
      const lessons = this.getLessons();
      const now = Date.now();
      const ops = [];
      if (prevId) {
        const pw = C.weeks[prevId] || { weekId: prevId, slots: {} };
        const arch = {
          weekId: prevId, archived: true, archivedAt: now, lessonsSnapshot: lessons,
          hoursSnapshot: { startHour: settings.startHour, endHour: settings.endHour },
          summary: summaryOf(pw.slots, settings, lessons)
        };
        Object.assign(pw, arch); C.weeks[prevId] = pw;
        ops.push(["set", ref("kort_weeks", prevId), arch, { merge: true }]);
      }
      if (!C.weeks[targetWeekId] || C.weeks[targetWeekId].archived) {
        C.weeks[targetWeekId] = { weekId: targetWeekId, slots: {}, createdAt: now };
        ops.push(["set", ref("kort_weeks", targetWeekId), C.weeks[targetWeekId]]);
        ops.push(["delete", ref("kort_notes", targetWeekId)]);
      }
      if (settings.historyWeeks > 0) {
        const archived = Object.keys(C.weeks).filter(k => C.weeks[k].archived).sort().reverse();
        archived.slice(settings.historyWeeks).forEach(k => {
          delete C.weeks[k]; delete C.notes[k];
          ops.push(["delete", ref("kort_weeks", k)]); ops.push(["delete", ref("kort_notes", k)]);
        });
      }
      C.state = Object.assign({}, C.state, { currentWeekId: targetWeekId, lastResetAt: now, lastResetReason: reason || "otomatik" });
      ops.push(["set", ref("kort_config", "state"), C.state]);
      // Biten haftanın bekleyen talepleri kapanır, 90 günden eski kapanmış talepler silinir
      const cutoff = now - 90 * 24 * 3600 * 1000;
      C.requests.forEach(r => {
        if (r.status === "pending" && r.weekId < targetWeekId) {
          Object.assign(r, { status: "expired", decidedAt: now, seenByMember: false });
          ops.push(["update", ref("kort_requests", r.id), { status: "expired", decidedAt: now, seenByMember: false }]);
          ops.push(["delete", ref("kort_locks", lockId(r.weekId, r.slotKey))]);
        } else if (r.status !== "pending" && (r.decidedAt || r.createdAt) < cutoff) {
          ops.push(["delete", ref("kort_requests", r.id)]);
        }
      });
      Object.keys(C.locks).forEach(k => { if (C.locks[k].weekId < targetWeekId) ops.push(["delete", ref("kort_locks", k)]); });
      notify(KEYS.weeks); notify(KEYS.state); notify(KEYS.requests);
      persist(runOps(ops));
      return true;
    },

    /** Uygulama açıldığında ve düzenli aralıklarla çağrılır */
    ensureCurrentWeek() {
      if (!isAdmin()) return false;
      const target = computeResetTargetWeekId();
      if (!C.state.currentWeekId) {
        C.state = Object.assign({}, C.state, { currentWeekId: computeCurrentWeekId(), createdAt: Date.now() });
        persist(F.setDoc(ref("kort_config", "state"), C.state));
        return false;
      }
      if (C.state.currentWeekId < target) return this.rollWeek(target, "otomatik");
      return false;
    },

    /** Admin elle "yeni hafta": mevcut haftanın kayıtlarını arşivleyip temizler */
    resetCurrentWeek(actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      const id = this.currentWeekId();
      const w = this.getWeek(id);
      const settings = this.getSettings();
      const lessons = this.getLessons();
      const now = Date.now();
      const archiveId = id + "#" + now.toString(36);
      const arch = {
        weekId: id, slots: w.slots || {}, archived: true, archivedAt: now, manualReset: true,
        lessonsSnapshot: lessons, hoursSnapshot: { startHour: settings.startHour, endHour: settings.endHour },
        summary: summaryOf(w.slots, settings, lessons)
      };
      C.weeks[archiveId] = arch; C.notes[archiveId] = w.notes || {};
      C.weeks[id] = { weekId: id, slots: {}, createdAt: now }; delete C.notes[id];
      C.state = Object.assign({}, C.state, { lastResetAt: now, lastResetReason: "elle" });
      notify(KEYS.weeks); notify(KEYS.state);
      persist(runOps([
        ["set", ref("kort_weeks", archiveId), arch],
        ["set", ref("kort_notes", archiveId), { notes: w.notes || {} }],
        ["set", ref("kort_weeks", id), C.weeks[id]],
        ["delete", ref("kort_notes", id)],
        ["set", ref("kort_config", "state"), C.state]
      ]));
    },

    getArchivedWeeks() {
      const weeks = this.getWeeks();
      return Object.keys(weeks).filter(k => weeks[k].archived).sort().reverse().map(k => Object.assign({ key: k }, weeks[k]));
    },

    /* ---------- Rezervasyon talepleri ---------- */
    getRequests() { return C.requests.slice(); },
    pendingCount() { return C.requests.filter(r => r.status === "pending").length; },

    /** Bu haftanın bekleyen talepleri: slotKey → [talep]. Üyeler başkalarının talep ayrıntısını görmez, yalnızca kilidi görür. */
    pendingMap(weekId) {
      const map = {};
      if (isAdmin()) {
        C.requests.forEach(r => { if (r.status === "pending" && r.weekId === weekId) (map[r.slotKey] = map[r.slotKey] || []).push(r); });
      } else {
        Object.values(C.locks).forEach(l => {
          if (l.weekId === weekId) (map[l.slotKey] = map[l.slotKey] || []).push({ id: l.requestId, uid: l.uid, userName: "", slotKey: l.slotKey, weekId: l.weekId });
        });
      }
      return map;
    },

    /** Üye talebi: yalnızca bu haftanın, geçmemiş, BOŞ ve beklemede olmayan saatleri için */
    createRequest({ court, day, hour, note }, actor) {
      if (!actor || actor.role !== "member") fail("Rezervasyon talebini yalnızca üyeler oluşturabilir.");
      const u = C.me;
      if (!u || u.disabled || u.uid !== actor.uid) fail("Hesabınız aktif değil.");
      court = +court; day = +day; hour = +hour;
      const weekId = this.currentWeekId();
      const key = slotKey(court, day, hour);
      if (!COURTS.includes(court) || !(day >= 0 && day <= 6) || !hoursList(this.getSettings()).includes(hour)) fail("Geçersiz saat seçimi.");
      if (weekId === computeCurrentWeekId()) {
        const now = istanbulNow();
        if (day < now.weekdayIndex || (day === now.weekdayIndex && hour <= now.hour)) fail("Geçmiş veya başlamış bir saat için talep oluşturulamaz.");
      }
      const st = effectiveStatus(court, day, hour, this.getWeek(weekId).slots, this.getLessons()).status;
      if (st !== "bos") fail("Bu saat artık boş değil.");
      const lk = lockId(weekId, key);
      if (C.locks[lk]) fail("Bu saat için zaten onay bekleyen bir talep var.");
      if (C.requests.filter(r => r.status === "pending" && r.uid === u.uid).length >= MAX_PENDING_PER_MEMBER) fail(`Aynı anda en fazla ${MAX_PENDING_PER_MEMBER} bekleyen talebiniz olabilir.`);
      const r = {
        id: rid(),
        uid: u.uid, userName: u.displayName || u.email, email: u.email, phone: u.phone || "",
        court, day, hour, weekId, slotKey: key,
        note: String(note || "").trim().slice(0, 140),
        status: "pending", createdAt: Date.now(), seenByAdmin: false, seenByMember: true
      };
      const lock = { weekId, slotKey: key, uid: u.uid, requestId: r.id, createdAt: r.createdAt };
      C.requests.push(r); C.locks[lk] = lock; notify(KEYS.requests);
      const { id, ...data } = r;
      persist(runOps([["set", ref("kort_requests", r.id), data], ["set", ref("kort_locks", lk), lock]]),
        () => { C.requests = C.requests.filter(x => x.id !== r.id); delete C.locks[lk]; notify(KEYS.requests); },
        "Talep gönderilemedi. Bu saat için az önce başka bir talep gelmiş olabilir.");
      return r;
    },

    cancelRequest(id, actor) {
      const r = C.requests.find(x => x.id === id);
      if (!r) fail("Talep bulunamadı.");
      if (!actor || (actor.uid !== r.uid && actor.role !== "admin")) fail("Bu talebi iptal etme yetkiniz yok.");
      if (r.status !== "pending") fail("Yalnızca bekleyen talepler iptal edilebilir.");
      const now = Date.now();
      Object.assign(r, { status: "cancelled", decidedAt: now });
      const lk = lockId(r.weekId, r.slotKey);
      delete C.locks[lk]; notify(KEYS.requests);
      persist(runOps([["update", ref("kort_requests", id), { status: "cancelled", decidedAt: now }], ["delete", ref("kort_locks", lk)]]));
    },

    /** Onay: saat DOLU olur, aynı saatteki diğer bekleyen talepler otomatik reddedilir */
    approveRequest(id, actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      const r = C.requests.find(x => x.id === id);
      if (!r) fail("Talep bulunamadı.");
      if (r.status !== "pending") fail("Bu talep zaten sonuçlandırılmış.");
      if (r.weekId !== this.currentWeekId()) fail("Bu talep geçmiş bir haftaya ait.");
      const member = this.getUser(r.uid);
      if (!member || member.disabled) fail("Talebi oluşturan üye artık aktif değil. Talebi reddedin.");
      const st = effectiveStatus(r.court, r.day, r.hour, this.getWeek(r.weekId).slots, this.getLessons()).status;
      if (st !== "bos") fail("Bu saat artık boş değil. Talebi reddedebilirsiniz.");
      this.setSlot(r.weekId, r.slotKey, "dolu", r.userName + (r.phone ? " · " + r.phone : ""), actor);
      const now = Date.now(), ops = [];
      C.requests.forEach(x => {
        let up = null;
        if (x.id === r.id) up = { status: "approved", decidedAt: now, decidedBy: actor.uid, seenByMember: false, seenByAdmin: true };
        else if (x.status === "pending" && x.weekId === r.weekId && x.slotKey === r.slotKey) up = { status: "rejected", decidedAt: now, decidedBy: actor.uid, adminNote: "Saat başka bir üyeye verildi.", seenByMember: false, seenByAdmin: true };
        if (up) { Object.assign(x, up); ops.push(["update", ref("kort_requests", x.id), up]); }
      });
      const lk = lockId(r.weekId, r.slotKey);
      delete C.locks[lk]; ops.push(["delete", ref("kort_locks", lk)]);
      notify(KEYS.requests); notify(KEYS.weeks);
      persist(runOps(ops));
    },

    rejectRequest(id, reason, actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      const r = C.requests.find(x => x.id === id);
      if (!r) fail("Talep bulunamadı.");
      if (r.status !== "pending") fail("Bu talep zaten sonuçlandırılmış.");
      const up = { status: "rejected", decidedAt: Date.now(), decidedBy: actor.uid, adminNote: String(reason || "").trim().slice(0, 140), seenByMember: false, seenByAdmin: true };
      Object.assign(r, up);
      const lk = lockId(r.weekId, r.slotKey);
      delete C.locks[lk]; notify(KEYS.requests);
      persist(runOps([["update", ref("kort_requests", id), up], ["delete", ref("kort_locks", lk)]]));
    },

    markRequestsSeen(by, uidFilter) {
      const ops = [];
      C.requests.forEach(r => {
        if (by === "admin" && isAdmin() && !r.seenByAdmin) { r.seenByAdmin = true; ops.push(["update", ref("kort_requests", r.id), { seenByAdmin: true }]); }
        if (by === "member" && r.uid === uidFilter && !r.seenByMember) { r.seenByMember = true; ops.push(["update", ref("kort_requests", r.id), { seenByMember: true }]); }
      });
      if (ops.length) { notify(KEYS.requests); runOps(ops).catch(e => console.warn(e)); }
    },

    /* ---------- Yedekleme ---------- */
    exportAll() {
      return {
        app: "tenis-kort-yonetimi", version: 2, source: "firebase", exportedAt: new Date().toISOString(),
        users: this.getUsers().map(this.publicUser), settings: this.getSettings(), lessons: this.getLessons(),
        weeks: this.getWeeks(), state: this.getState(), requests: this.getRequests()
      };
    },
    /** Yedekten ayarlar, ders programı ve haftalar geri yüklenir. Hesaplar (Firebase Authentication) yedekten oluşturulamaz. */
    async importAll(data, actor) {
      if (!actor || !isAdmin()) fail("Bu işlem için admin yetkisi gerekir.");
      if (!data || data.app !== "tenis-kort-yonetimi") fail("Geçersiz yedek dosyası.");
      const ops = [];
      C.lessons.forEach(l => ops.push(["delete", ref("kort_lessons", l.id)]));
      Object.keys(C.weeks).forEach(k => ops.push(["delete", ref("kort_weeks", k)]));
      Object.keys(C.notes).forEach(k => ops.push(["delete", ref("kort_notes", k)]));
      const s = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
      ops.push(["set", ref("kort_config", "settings"), s]);
      (data.lessons || []).forEach(l => { const x = Object.assign({}, l, { id: l.id || lid() }); ops.push(["set", ref("kort_lessons", x.id), x]); });
      Object.entries(data.weeks || {}).forEach(([k, w]) => {
        const { notes, key, ...rest } = w || {};
        ops.push(["set", ref("kort_weeks", k), Object.assign({ weekId: k.split("#")[0], slots: {} }, rest)]);
        if (notes && Object.keys(notes).length) ops.push(["set", ref("kort_notes", k), { notes }]);
      });
      if (data.state && data.state.currentWeekId) ops.push(["set", ref("kort_config", "state"), Object.assign({}, C.state, { currentWeekId: data.state.currentWeekId })]);
      try { await runOps(ops); } catch (e) { writeError(e); fail("Yedek yüklenemedi."); }
    }
  };

  window.TK = {
    DB, COURTS, DAYS, DAYS_SHORT, MONTHS_SHORT, TZ, STATUS, REQ_STATUS, DEFAULT_SETTINGS,
    istanbulNow, computeCurrentWeekId, parseWeekId, dayDate, formatDayDate, formatWeekRange, formatDateTime,
    hourLabel, hourRange, slotKey, lessonAt, effectiveStatus, hoursList, computeStats, renderCourtTable, escapeHtml,
    ready
  };
})();
