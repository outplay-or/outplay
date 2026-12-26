"use strict";
/* OUTPLAY - booking for remote coached sessions (live sessions with a coach, joined by link).
   - No fixed code: a student signs in with Google and books with a punch card for the session's level.
   - Punch cards are credited by e-mail from the clearing company's payment notification (POST /api/pay/notify).
     Clearing is not connected yet: without PAY_SECRET the endpoint answers 503 and nothing is credited.
   - Each booking has a personal room link, tied to the account and to that session only, open only around session time.
   - 5-8 players + coach (MIN_PLAYERS), a waitlist of 2, alternatives beyond that. Cancellation until 09:00 (Israel time) on session day;
     at 09:00 a session under the minimum is cancelled and credits go back. A freed seat is offered to the waitlist (30 minutes each).
   - Reminders: the evening before (20:00) and 1 hour before, with the personal link.
   - One schedule: coaches create sessions here; GET /api/public/sessions lets Daniel's site list them.
   server.js passes its helpers in (D) and calls handle() / seatGate() / signupOk(). */
const crypto = require("crypto"), fs = require("fs"), path = require("path");
const TP = require("./topics.js"); // the coaching topics (content/homework.json): a session can have one

module.exports = function makeBooking(D) {
  const TZ = "Asia/Jerusalem", MIN = 60000, HOUR = 3600000, DAY = 86400000;
  const LV = [null, "בסיס", "מתקדמים", "טופ"], LVKEY = [null, "basic", "advanced", "top"];
  // the fewest booked players a session needs at the 09:00 check on its day, or it is cancelled and the credits go back
  // set in the admin center; MIN_PLAYERS on the server is the value until then
  const MIN_ENV = Math.max(2, Math.min(8, Math.round(+process.env.MIN_PLAYERS || 5)));
  const minPlayers = () => { const v = D.cfg ? Math.round(+D.cfg().minPlayers) : 0; return v >= 2 && v <= 8 ? v : MIN_ENV; };
  const OPEN_BEFORE = 30 * MIN, OFFER_MS = 30 * MIN, BOOK_CLOSE = 15 * MIN;
  const PAY_SECRET = String(process.env.PAY_SECRET || "").trim();
  const WA_TOKEN = String(process.env.WA_TOKEN || "").trim(), WA_PHONE_ID = String(process.env.WA_PHONE_ID || "").trim();
  const WA_LANG = String(process.env.WA_TEMPLATE_LANG || "he").trim();
  const SITE_ORIGINS = String(process.env.SITE_ORIGIN || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);
  const TEST = process.env.BOOK_TEST === "1";
  // the clearing company's payment page for a punch card of each level (PAY_URL_BASIC / PAY_URL_ADVANCED / PAY_URL_TOP).
  // We add email, session and level to it, and the clearing company sends them back in its payment notification.
  const PAY_URL = [null, "BASIC", "ADVANCED", "TOP"].map((k) => (k ? String(process.env["PAY_URL_" + k] || "").trim() : ""));
  let clockOff = 0; const now = () => Date.now() + clockOff;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ISO = (t) => `<span dir="ltr" style="unicode-bidi:isolate">${esc(t)}</span>`;
  const lowMail = (e) => String(e || "").trim().toLowerCase();

  /* ---------- time (Israel) ---------- */
  const fmtParts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
  function tzParts(ms) { const o = {}; for (const p of fmtParts.formatToParts(new Date(ms))) o[p.type] = p.value; return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, mi: +o.minute, wd: o.weekday }; }
  function tzOffset(ms) { const o = tzParts(ms); return Date.UTC(o.y, o.m - 1, o.d, o.h, o.mi) - Math.floor(ms / MIN) * MIN; }
  function localToMs(y, m, d, h, mi) { const g = Date.UTC(y, m - 1, d, h, mi); let t = g - tzOffset(g); const o2 = tzOffset(t); if (g - o2 !== t) t = g - o2; return t; }
  const WD = { Sun: "ראשון", Mon: "שני", Tue: "שלישי", Wed: "רביעי", Thu: "חמישי", Fri: "שישי", Sat: "שבת" };
  const pad = (n) => String(n).padStart(2, "0");
  const hm = (ms) => { const p = tzParts(ms); return `${pad(p.h)}:${pad(p.mi)}`; };
  const dayTxt = (ms) => { const p = tzParts(ms); return `יום ${WD[p.wd]} ${p.d}.${p.m}`; };
  const whenTxt = (ms) => `${dayTxt(ms)} בשעה ${hm(ms)}`;
  // cancellation closes at 09:00 on session day (or 2 hours before, for a session that starts earlier)
  function deadline(s) { const p = tzParts(s.start); return Math.min(localToMs(p.y, p.m, p.d, 9, 0), s.start - 2 * HOUR); }
  function eveningBefore(s) { const p = tzParts(s.start), t = new Date(Date.UTC(p.y, p.m - 1, p.d - 1)); return localToMs(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), 20, 0); }
  const endOf = (s) => s.start + (s.dur || 120) * MIN;

  /* ---------- storage: one JSON document (Upstash key, or a file next to DATA_FILE) ---------- */
  let DB = { sessions: {}, cards: {}, ledger: [], txns: {}, phones: {} }, saveT = null;
  const FILE = path.join(D.dataDir, "sessions.json"), KEY = "outplay_sessions";
  let LOADED = false; // nothing is saved before the real data is in memory
  async function load() {
    if (D.upUrl) { const v = await D.upGet(KEY); if (v) DB = JSON.parse(v); } // a failed read throws: loadUntilOk tries again
    else try { if (fs.existsSync(FILE)) DB = JSON.parse(fs.readFileSync(FILE, "utf8") || "{}"); } catch (e) { console.error("sessions load failed:", e.message); }
    DB.sessions = DB.sessions || {}; DB.cards = DB.cards || {}; DB.ledger = DB.ledger || []; DB.txns = DB.txns || {}; DB.phones = DB.phones || {};
    DB.templates = DB.templates || {}; DB.coachMail = DB.coachMail || {}; DB.coachDay = DB.coachDay || {};
    if (D.cfgReady) await D.cfgReady; // the minimum from the admin center's settings
    for (const s of Object.values(DB.sessions)) if (s && s.status === "open" && !(s.flags && s.flags.checked)) s.min = minPlayers();
    LOADED = true;
  }
  async function saveNow() {
    if (saveT) { clearTimeout(saveT); saveT = null; }
    if (!LOADED) throw new Error("sessions not loaded yet");
    const v = JSON.stringify(DB);
    if (D.upUrl) { const r = await fetch(D.upUrl, { method: "POST", signal: AbortSignal.timeout(10000), headers: { Authorization: "Bearer " + D.upTok }, body: JSON.stringify(["SET", KEY, v]) }); const d = await r.json(); if (!d || d.error) throw new Error((d && d.error) || "db write failed"); }
    else fs.writeFileSync(FILE, v);
  }
  // a flag that stops a resend is written before the mail goes out: a crash mid-send can never resend in a loop
  async function saveFirst() { try { await saveNow(); } catch (e) { console.error("sessions save failed:", e.message); } }
  function saveSoon() { if (saveT) return; saveT = setTimeout(() => { saveT = null; saveNow().catch((e) => console.error("sessions save failed:", e.message)); }, 800); }
  const READY = D.loadUntilOk ? D.loadUntilOk("sessions", load) : load();

  /* ---------- punch cards (by e-mail, so a payment can arrive before the account exists) ---------- */
  /* Each load of sessions (a payment, a load by hand) is a lot with its own expiry. A booking uses the lot that expires
     first; what is left of a lot when it expires leaves the card. Sessions from before expiry existed have no expiry.
     The period follows the size of the pack, in calendar months from the day of the purchase, as the site says it: 3 for a
     4-pack, 6 for an 8-pack (the biggest size not above n; 0 = no expiry). The admin center can change it for new loads
     (valid: m1, m4, m8). A single session is bought for one session; if it is not used there (cancelled, or the waitlist),
     the credit never expires. */
  const CARD_MONTHS = { 1: 0, 4: 3, 8: 6 };
  const cardMonths = (of) => { const v = of || (D.cfg && D.cfg().valid) || {}, o = {}; for (const k of [1, 4, 8]) { const x = v["m" + k]; o[k] = x == null ? CARD_MONTHS[k] : Math.max(0, Math.min(36, Math.round(+x) || 0)); } return o; };
  const endOfDay = (ms) => { const p = tzParts(ms), noon = Date.UTC(p.y, p.m - 1, p.d, 12), off = tzParts(noon).h - 12; return Date.UTC(p.y, p.m - 1, p.d, 23, 59, 59) - off * HOUR; };
  // the same day of the month, n months later (30.11 and 3 months: 28.2), until the end of that day in Israel
  const monthsOn = (ms, n) => { const p = tzParts(ms), k = p.m - 1 + n, y = p.y + Math.floor(k / 12), m = k % 12, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); return endOfDay(Date.UTC(y, m, Math.min(p.d, last), 12)); };
  const daysOn = (ms, n) => endOfDay(ms + n * DAY);
  // the end of a load made now, by the size of the pack (null: no expiry)
  const packEnd = (n) => { const m = cardMonths(), k = n >= 8 ? m[8] : n >= 4 ? m[4] : m[1]; return k > 0 ? monthsOn(now(), k) : null; };
  const card = (email) => { const c = (DB.cards[lowMail(email)] = DB.cards[lowMail(email)] || { 1: 0, 2: 0, 3: 0 }); if (!c.lots) c.lots = [1, 2, 3].filter((l) => c[l] > 0).map((l) => ({ lv: l, n: c[l], exp: null })); return c; };
  const lotOrder = (a, b) => (a.exp == null ? Infinity : a.exp) - (b.exp == null ? Infinity : b.exp);
  // n > 0 adds a lot (exp: the end date, null for none); n < 0 takes from the lots that expire first. Returns the expiry of what was taken.
  function credit(email, lv, n, why, ref, exp) {
    const c = card(email), t = now(); let used;
    if (n > 0) {
      const same = c.lots.find((x) => x.lv === lv && x.exp === (exp == null ? null : exp));
      if (same) same.n += n; else c.lots.push({ lv, n, exp: exp == null ? null : exp, at: t });
    } else if (n < 0) {
      let need = -n; for (const x of c.lots.filter((x) => x.lv === lv && x.n > 0 && (x.exp == null || x.exp > t)).sort(lotOrder)) { const k = Math.min(need, x.n); x.n -= k; need -= k; if (used === undefined) used = x.exp; if (!need) break; }
      c.lots = c.lots.filter((x) => x.n > 0);
    }
    c[lv] = Math.max(0, (c[lv] || 0) + n);
    DB.ledger.push({ t, email: lowMail(email), lv, n, why, ref: ref || null, exp: n > 0 && exp != null ? exp : undefined });
    if (n > 0 && (why === "pay" || why === "admin") && D.onBuy) D.onBuy(lowMail(email), { t, n, lv, why }).catch(() => {});
    if (DB.ledger.length > 5000) DB.ledger.splice(0, DB.ledger.length - 5000);
    return used === undefined ? null : used;
  }
  // a session given back (a cancellation, a session that did not happen) returns to its lot, with at least 14 days left
  const backExp = (b) => (b && b.lx != null ? Math.max(b.lx, endOfDay(now() + 14 * DAY)) : null);
  const expOf = (c, lv) => { const t = now(), x = c.lots.filter((x) => x.lv === lv && x.n > 0 && x.exp != null && x.exp > t).sort(lotOrder)[0]; return x ? { n: x.n, exp: x.exp } : null; };
  const dmy = (ms) => { const p = tzParts(ms); return `${p.d}.${p.m}.${p.y}`; };
  /* the sessions a level sits in, its own first: top players also sit in the advanced sessions, with the top card (or the gift
     loaded at top). An advanced card does not open a top session. */
  const SITS = { 1: [1], 2: [2], 3: [3, 2] };
  const sitsIn = (lv) => SITS[lv] || [];
  const openTo = (sl) => [1, 2, 3].filter((l) => sitsIn(l).includes(sl)); // the levels a session is open to: advanced -> [2, 3]
  // the card that pays for a session: "first" (the level just paid for), then the session's own level, then a level that sits in it. 0: none
  const payLv = (c, sl, first) => [first, sl, ...openTo(sl)].find((l) => l && openTo(sl).includes(l) && (c[l] || 0) > 0) || 0;
  // the level on the account: set by a signup link, a subscription or the admin, else from the quiz. 0: not known
  const levelOf = (a) => { const l = +((a && (a.tier || (a.intake && a.intake.level))) || 0); return l >= 1 && l <= 3 ? l : 0; };
  // the levels whose sessions fit a player: by the account's level, and by the cards that have sessions left
  function fitsOf(email, rec) { const c = DB.cards[email] ? card(email) : {}, L = sitsIn(levelOf(rec)).slice(); for (const l of [3, 2, 1]) if (c[l] > 0) for (const x of sitsIn(l)) if (!L.includes(x)) L.push(x); return L; }
  const inLevels = (L) => (L.length > 1 ? "ברמות " + L.slice(0, -1).map((l) => LV[l]).join(", ") + " ו" + LV[L[L.length - 1]] : "ברמת " + LV[L[0]]);
  const recOf = (b) => D.players()[b.user] || Object.values(D.players()).find((x) => lowMail(x.google) === lowMail(b.email)) || null;
  // a player who sits in a session of another level (a top player in an advanced one): their level, for the coach's lists
  const guestLv = (s, b) => { const l = levelOf(recOf(b)) || b.clv || 0; return l && l !== s.level && sitsIn(l).includes(s.level) ? LV[l] : ""; };
  const seatName = (s, b) => b.name + (guestLv(s, b) ? ` (${guestLv(s, b)})` : "");

  /* ---------- who ---------- */
  function me(req) {
    const id = D.identOf(req); if (!id || id.kind !== "player" || !id.rec.google) return null;
    return { email: lowMail(id.rec.google), user: id.user, name: id.name, rec: id.rec };
  }
  function coachOf(req) {
    const c = D.coachFromReq(req); if (!c || !c.startsWith("u:")) return null;
    const a = D.accts()[c.slice(2)]; return a ? { user: a.user, name: a.name, roomCode: a.roomCode } : null;
  }
  const live = (s) => s.bk.filter((b) => b.status === "booked");
  const waiting = (s) => s.wl.filter((w) => w.status === "waiting" || w.status === "offered");
  const seatsLeft = (s) => Math.max(0, s.max - live(s).length);
  const isOpen = (s) => s.status === "open" || s.status === "confirmed";

  /* ---------- notifications: e-mail, and WhatsApp once it is connected ---------- */
  function phoneOf(email, user) {
    const p = DB.phones[lowMail(email)] || ((D.players()[user] || {}).intake || {}).phone || "";
    let d = String(p).replace(/[^0-9]/g, ""); if (!d) return null;
    if (d.startsWith("0")) d = "972" + d.slice(1);
    return d.length >= 11 && d.length <= 13 ? d : null;
  }
  // WhatsApp Cloud API: business-initiated messages need approved templates (WA_TPL_<KIND>), each with one text parameter.
  async function wa(email, user, kind, text) {
    const tpl = String(process.env["WA_TPL_" + kind.toUpperCase()] || "").trim(), to = phoneOf(email, user);
    if (!WA_TOKEN || !WA_PHONE_ID || !tpl || !to) return false;
    try {
      const r = await fetch(`https://graph.facebook.com/v20.0/${WA_PHONE_ID}/messages`, { method: "POST", headers: { Authorization: "Bearer " + WA_TOKEN, "Content-Type": "application/json" },
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: "template", template: { name: tpl, language: { code: WA_LANG }, components: [{ type: "body", parameters: [{ type: "text", text: String(text).slice(0, 900) }] }] } }), signal: AbortSignal.timeout(10000) });
      return r.ok;
    } catch { return false; }
  }
  const OUTBOX = []; // last notifications, for the admin view and tests
  // the same mail blocks as the summary mail: backgrounds on table cells, so the dark look stays in every mail app
  function mailHTML(title, lines, btn, foot) {
    const K = D.mailKit, home = D.publicUrl || lastBase;
    const body = `<div style="font-weight:900;font-size:13px;letter-spacing:.08em;color:#22D160">OUTPLAY POKER LAB</div><h2 style="margin:10px 0 12px;font-size:20px;color:#F3F6F4">${esc(title)}</h2>
      ${lines.map((l) => `<p style="margin:0 0 10px;font-size:15px;line-height:1.6;color:#F3F6F4">${l}</p>`).join("")}
      ${btn ? K.btn(btn[1], esc(btn[0]), { m: "18px 0 4px", pad: "12px 20px" }) : ""}
      ${home ? `<p style="margin:14px 0 0;font-size:13px"><a href="${esc(home + "/")}" style="color:#22D160;font-weight:700;text-decoration:none">הבית שלך ב-OUTPLAY</a> <span style="color:#A3AFA9">· האימון הבא, הכרטיסייה ושיעורי הבית</span></p>` : ""}
      <p style="margin:16px 0 0;font-size:12px;color:#A3AFA9">${esc(foot || "ההודעה נשלחה כי נרשמת לאימון ב-OUTPLAY.")}</p>`;
    return K.doc(K.card(body, { r: 14, pad: "22px", mb: 0 }), { title, w: 520 });
  }
  /* one notice: a mail (kept, and sent once the mail works again, if it cannot leave now: mailq.js) and WhatsApp.
     o: { sid: its session, ref: what makes it one of a kind, until: later than that it is not sent, base: for the links } */
  async function notify(to, kind, subject, lines, btn, waText, foot, o) {
    OUTBOX.push(Object.assign({ t: now(), to: to.email, kind, subject }, TEST ? { wa: waText || "" } : {})); if (OUTBOX.length > 300) OUTBOX.shift();
    const out = { mail: false, wa: false, kept: false };
    try { if (D.mailOn()) { const r = await D.postMail(Object.assign({ to: to.email, user: to.user || "", kind, subject, lines, btn: btn || null, foot: foot || null, until: now() + 7 * DAY }, o || {})); out.mail = !!r.ok; out.kept = !!r.kept; } } catch {}
    if (waText) out.wa = await wa(to.email, to.user, kind, waText);
    return out;
  }
  // the mail of a notice. late: it waited for the mail to work again, so it goes only if it is still true, with the facts of now
  function mailOf(x, late) {
    const m = late ? lateMail(x) : x; if (!m) return null;
    return { to: x.to, subject: m.subject, html: mailHTML(m.subject, m.lines || [], m.btn, x.foot) };
  }
  function lateMail(x) {
    const em = lowMail(x.to), t = now(), s = x.sid ? DB.sessions[x.sid] : null;
    if (x.kind === "offer") { const w = s && isOpen(s) && s.wl.find((q) => q.email === em && q.status === "offered"); return w && w.until > t ? x : null; }
    if (x.kind === "booked" || x.kind === "day" || x.kind === "remind" || x.kind === "hour") {
      const b = s && isOpen(s) && t < s.start && live(s).find((q) => q.email === em); if (!b) return null;
      if (x.kind === "day" && t >= s.start - HOUR) return null; // the mail of the last hour says the same
      return x.kind === "booked" ? x : remMail(x.kind, s, b, x.base || "");
    }
    if (x.kind === "expiring") { const c = DB.cards[em] ? card(em) : null, l = c && c.lots.find((q) => q.n > 0 && q.lv + ":" + q.exp === x.ref && q.exp > t); return l ? expMail(l, x.base || "") : null; }
    if (x.kind === "gift") return (DB.cards[em] ? card(em)[x.lv] || 0 : 0) > 0 ? x : null; // booked with it already
    return x;
  }
  // the reminders of a session: the evening before, that morning, and an hour before
  function remMail(kind, s, b, base) {
    const at = hm(s.start), T = sessTitle(s);
    if (kind === "remind") { const dl = hm(deadline(s)), n = live(s).length;
      return { subject: "תזכורת: אימון מחר", btn: ["האימונים שלי", `${base}/my`], wa: `תזכורת: מחר ${whenTxt(s.start)} ${T}. ביטול עד ${dl}.`,
        lines: [`מחר ${esc(whenTxt(s.start))}: ${esc(T)}.`, `אפשר לבטל עד ${ISO(dl)} מחר בבוקר. אחרי זה האימון נשאר בכרטיסייה כמנוצל.`, ...(s.status === "open" && n < s.min ? [`כרגע רשומים ${n} מתוך ${s.min} שחקנים לפחות. אם עד ${ISO(dl)} לא יגיעו ל-${s.min}, האימון יבוטל ויחזור לכרטיסייה שלך.`] : [])] }; }
    const link = roomLink(base, s, b.email);
    if (kind === "day") return { subject: `תזכורת: היום ב-${at} אימון`, btn: ["הקישור האישי לאימון", link], wa: `לא לשכוח: היום ב-${at} ${T}. הקישור האישי שלך: ${link}`,
      lines: [`לא לשכוח: היום ב-${ISO(at)} ${esc(T)}.`, "האימון מאושר. הקישור האישי נפתח חצי שעה לפני, ונשלח שוב שעה לפני."] };
    return { subject: s.start - now() > 45 * MIN ? "האימון מתחיל בעוד שעה" : `האימון שלך מתחיל ב-${at}`, btn: ["כניסה לחדר", link], wa: `${T} מתחיל ב-${at}. הקישור האישי שלך: ${link}`,
      lines: [`${esc(T)} מתחיל ב-${ISO(at)}.`, "הקישור אישי: הוא נפתח רק לחשבון שלך ורק סביב שעת האימון."] };
  }
  const remind = (kind, s, b, base, until) => { const m = remMail(kind, s, b, base); return notify(b, kind, m.subject, m.lines, m.btn, m.wa, null, { sid: s.id, until, base }); };
  // sessions on the card that are about to run out
  const expMail = (x, base) => ({ subject: "אימונים בכרטיסייה שעומדים לפוג", btn: ["לאימונים הפתוחים", base + "/my"], wa: `יש לך ${x.n} אימונים ברמת ${LV[x.lv]} בתוקף עד ${dmy(x.exp)}. לשריון: ${base}/my`,
    lines: [`יש לך ${x.n === 1 ? "אימון אחד" : x.n + " אימונים"} ברמת ${LV[x.lv]} שבתוקף עד ${dmy(x.exp)}.`, x.lv === 3 ? "אפשר לשריין עכשיו אימון פתוח ברמת טופ או ברמת מתקדמים." : "אפשר לשריין עכשיו אימון פתוח באותה רמה."] });
  // the coach's current display name (renamed in admin), falling back to the name saved with the session
  const cName = (s) => { const a = D.accts && D.accts()[s.coach]; return (a && a.name) || s.coachName || ""; };
  const topicOf = (s) => (s && s.topic && TP.get(s.topic) ? TP.get(s.topic) : null);
  const topicIn = (v) => { const t = Math.round(+v) || 0; return TP.get(t) ? t : 0; };
  const sessTitle = (s) => `${s.title || "אימון " + LV[s.level]} עם ${cName(s)}${topicOf(s) ? " · נושא: " + topicOf(s).title : ""}`;

  /* ---------- personal room link ---------- */
  const b64 = (s) => Buffer.from(s).toString("base64url");
  function roomLink(base, s, email) { return `${base}/t/${encodeURIComponent(D.sign(`bk|${s.id}~${b64(lowMail(email))}|${endOf(s) + HOUR}`))}`; }

  /* ---------- core actions ---------- */
  // other sessions with a free seat, at the levels asked for (the same level when not said)
  function alternatives(s, email, lvs) {
    const L = lvs && lvs.length ? lvs : [s.level];
    return Object.values(DB.sessions).filter((x) => x.id !== s.id && L.includes(x.level) && isOpen(x) && x.start > now() + BOOK_CLOSE && seatsLeft(x) > 0 && !x.bk.some((b) => b.email === email && b.status === "booked"))
      .sort((a, b) => a.start - b.start).slice(0, 4);
  }
  const noCredit = (s, who) => ({ ok: false, nocredit: true, error: levelOf(who.rec) > s.level && openTo(s.level).includes(levelOf(who.rec)) ? "אין לך אימונים פנויים בכרטיסייה" : `אין לך אימונים פנויים בכרטיסייה של רמת ${LV[s.level]}` });
  // first: the level that was just paid for (a payment made for this session uses that card)
  function book(s, who, first) {
    if (!isOpen(s)) return { ok: false, error: "האימון הזה בוטל" };
    if (s.start - now() < BOOK_CLOSE) return { ok: false, error: "ההרשמה לאימון הזה נסגרה" };
    if (s.bk.some((b) => b.email === who.email && b.status === "booked")) return { ok: false, error: "כבר שריינת מקום באימון הזה" };
    if (seatsLeft(s) <= 0) {
      if (s.wl.some((w) => w.email === who.email && (w.status === "waiting" || w.status === "offered"))) return { ok: false, error: "אתה כבר ברשימת ההמתנה" };
      if (waiting(s).length < s.wait) { s.wl.push({ email: who.email, user: who.user, name: who.name, at: now(), status: "waiting" }); saveSoon(); return { ok: true, waitlist: true, place: waiting(s).length }; }
      return { ok: false, full: true, error: "האימון מלא וגם רשימת ההמתנה מלאה", alt: alternatives(s, who.email, fitsOf(who.email, who.rec)).map(pub) };
    }
    const c = card(who.email); sweepCard(who.email, c);
    const lv = payLv(c, s.level, first); if (!lv) return noCredit(s, who);
    const lx = credit(who.email, lv, -1, "book", s.id);
    s.bk.push(Object.assign({ email: who.email, user: who.user, name: who.name, at: now(), status: "booked", lx }, lv !== s.level ? { clv: lv } : {})); // clv: the card that paid, when it is not the session's level
    s.wl = s.wl.filter((w) => w.email !== who.email || w.status === "accepted");
    saveSoon(); return { ok: true, booked: true, clv: lv };
  }
  async function cancel(s, who, base) {
    const b = s.bk.find((x) => x.email === who.email && x.status === "booked");
    if (!b) { const w = s.wl.find((x) => x.email === who.email && (x.status === "waiting" || x.status === "offered")); if (w) { w.status = "left"; saveSoon(); await offerNext(s, base); return { ok: true, left: true }; } return { ok: false, error: "לא נמצא שריון שלך באימון הזה" }; }
    if (now() >= deadline(s)) return { ok: false, error: `אפשר לבטל עד ${hm(deadline(s))} ביום האימון. אחרי זה האימון נשאר בכרטיסייה כמנוצל. אפשר לפנות למאמן.` };
    b.status = "cancelled"; b.cancelledAt = now(); credit(who.email, b.clv || s.level, +1, "cancel", s.id, backExp(b));
    saveSoon(); await offerNext(s, base); return { ok: true, refunded: true };
  }
  // a free seat goes to the first one waiting: 30 minutes to accept, then the next
  async function offerNext(s, base) {
    if (!isOpen(s) || seatsLeft(s) <= 0 || waiting(s).some((w) => w.status === "offered")) return;
    const limit = s.start - BOOK_CLOSE; if (now() >= limit) return;
    const w = s.wl.find((x) => x.status === "waiting"); if (!w) return;
    w.status = "offered"; w.until = Math.min(now() + OFFER_MS, limit); saveSoon();
    const url = `${base}/book/${s.id}`;
    await notify(w, "offer", "התפנה לך מקום באימון", [`התפנה מקום ב<b>${esc(sessTitle(s))}</b>, ${esc(whenTxt(s.start))}.`, `המקום שמור לך עד ${ISO(hm(w.until))}. אחרי זה הוא עובר לבא בתור. האישור מוריד אימון אחד מהכרטיסייה.`], ["לאישור המקום", url],
      `התפנה לך מקום ב${sessTitle(s)}, ${whenTxt(s.start)}. שמור לך עד ${hm(w.until)}: ${url}`, null, { sid: s.id, until: w.until });
  }
  function accept(s, who) {
    const w = s.wl.find((x) => x.email === who.email && x.status === "offered");
    if (!w) return { ok: false, error: "אין לך הצעה פתוחה באימון הזה" };
    if (now() > w.until) return { ok: false, error: "זמן ההצעה עבר" };
    const c = card(who.email); sweepCard(who.email, c);
    const lv = payLv(c, s.level); if (!lv) return noCredit(s, who);
    const lx = credit(who.email, lv, -1, "book", s.id);
    w.status = "accepted"; s.bk.push(Object.assign({ email: who.email, user: who.user, name: who.name, at: now(), status: "booked", fromWait: true, lx }, lv !== s.level ? { clv: lv } : {}));
    saveSoon(); return { ok: true, booked: true, clv: lv };
  }
  async function cancelSession(s, why, base) {
    s.status = "cancelled"; s.cancelReason = why; saveSoon();
    for (const b of live(s)) {
      b.status = "refunded"; const lv = b.clv || s.level; credit(b.email, lv, +1, why === "min" ? "min" : "coach", s.id, backExp(b));
      const alt = alternatives(s, b.email, sitsIn(lv)), mix = sitsIn(lv).length > 1, url = `${base}/`; // the sessions the card that got it back can pay for
      await notify(b, "cancel", "האימון בוטל, האימון חזר לכרטיסייה", [
        `${esc(sessTitle(s))}, ${esc(whenTxt(s.start))}, בוטל${why === "min" ? ` כי עד 09:00 נרשמו פחות מ-${s.min} שחקנים` : " על ידי המאמן"}.`,
        "האימון חזר לכרטיסייה שלך.",
        alt.length ? (mix ? `אימונים אחרים שאפשר לשריין עם הכרטיסייה שלך: ${alt.map((x) => `${esc(whenTxt(x.start))} (${LV[x.level]})`).join(", ")}.` : `אימונים עם מקום פנוי באותה רמה: ${alt.map((x) => esc(whenTxt(x.start))).join(", ")}.`)
          : mix ? "כרגע אין אימון אחר שאפשר לשריין עם הכרטיסייה שלך. נעדכן כשייפתח." : "כרגע אין אימון אחר פתוח באותה רמה. נעדכן כשייפתח."], ["לבחירת אימון אחר", url],
        `${sessTitle(s)} ${whenTxt(s.start)} בוטל${why === "min" ? ` (פחות מ-${s.min} שחקנים)` : ""}. האימון חזר לכרטיסייה. לבחירת אימון אחר: ${url}`, null, { sid: s.id, until: now() + 3 * DAY });
    }
    for (const w of waiting(s)) { w.status = "closed"; await notify(w, "cancel", "האימון שחיכית לו בוטל", [`${esc(sessTitle(s))}, ${esc(whenTxt(s.start))}, בוטל.`], ["לאימונים אחרים", `${base}/my`], null, null, { sid: s.id, until: now() + 3 * DAY }); }
  }

  /* ---------- the clock: deadline check, offers that ran out, reminders ---------- */
  function sweepCard(email, c) {
    const t = now(); let ch = false;
    for (const x of c.lots) if (x.exp != null && x.exp <= t && x.n > 0) { c[x.lv] = Math.max(0, (c[x.lv] || 0) - x.n); DB.ledger.push({ t, email: lowMail(email), lv: x.lv, n: -x.n, why: "expired", ref: null }); x.n = 0; ch = true; }
    if (ch) { c.lots = c.lots.filter((x) => x.n > 0); saveSoon(); }
    return ch;
  }
  async function cardTick(base) {
    const t = now();
    for (const [email, c] of Object.entries(DB.cards)) {
      if (!c || !c.lots) continue;
      sweepCard(email, c);
      for (const x of c.lots) {
        if (x.exp == null || x.warned || x.n <= 0 || x.exp - t > 7 * DAY) continue;
        x.warned = t; await saveFirst();
        const pl = Object.values(D.players()).find((q) => lowMail(q.google) === email);
        const m = expMail(x, base); await notify({ email, user: pl ? pl.user : null }, "expiring", m.subject, m.lines, m.btn, m.wa, null, { ref: x.lv + ":" + x.exp, until: x.exp, base });
      }
    }
  }
  let lastBase = "";
  async function tick(base) {
    base = base || lastBase || D.publicUrl || ""; await READY;
    try { await cardTick(base); } catch (e) { console.error("card expiry:", e.message); }
    const t = now();
    for (const s of Object.values(DB.sessions)) {
      if (!isOpen(s)) continue;
      s.flags = s.flags || {};
      for (const w of s.wl) if (w.status === "offered" && t > w.until) { w.status = "expired"; saveSoon(); }
      if (!waiting(s).some((w) => w.status === "offered")) await offerNext(s, base);
      if (!s.flags.checked && t >= deadline(s)) {
        s.flags.checked = t; saveSoon();
        if (live(s).length < s.min) { await cancelSession(s, "min", base); continue; }
        s.status = "confirmed";
      }
      // the morning of the session day (after the 09:00 check): "don't forget, today at HH:MM", with the personal link.
      // A session that starts within 75 minutes of the check gets only the 1-hour reminder.
      if (!s.flags.remDay && s.flags.checked && s.status === "confirmed" && t < s.start - 75 * MIN) {
        s.flags.remDay = t; await saveFirst();
        for (const b of live(s)) await remind("day", s, b, base, s.start);
      }
      if (!s.flags.remEve && t >= eveningBefore(s) && t < s.start - 2 * HOUR) {
        s.flags.remEve = t; await saveFirst();
        for (const b of live(s)) await remind("remind", s, b, base, endOfDay(eveningBefore(s)));
      }
      if (!s.flags.remHour && t >= s.start - HOUR && t < s.start) {
        s.flags.remHour = t; await saveFirst();
        for (const b of live(s)) await remind("hour", s, b, base, s.start);
      }
      // 30 minutes before: the platform opens the coach's room, so the booked players can sit down before the coach
      if (!s.flags.room && s.status === "confirmed" && t >= s.start - OPEN_BEFORE && t < endOf(s) && live(s).length) {
        s.flags.room = t; saveSoon();
        try { const r = D.openBookedRoom(s.coach, live(s).length + waiting(s).length + 1, cName(s)); if (r) s.room = r.already ? { code: r.code, already: true } : { code: r.code, ht: r.hostToken, host: r.host }; } catch (e) { console.error("open room", e.message); }
      }
      if (t > endOf(s) + 6 * HOUR) { s.status = "done"; saveSoon(); }
    }
    await coachMorning(base);
  }
  // each coach with an e-mail gets the day's sessions and who booked, after the 09:00 check
  async function coachMorning(base) {
    const t = now(), p = tzParts(t); if (p.h < 9) return;
    const day = `${p.y}-${pad(p.m)}-${pad(p.d)}`, dayEnd = localToMs(p.y, p.m, p.d, 23, 59);
    for (const [user, em] of Object.entries(DB.coachMail)) {
      if (DB.coachDay[user] === day) continue;
      const list = Object.values(DB.sessions).filter((s) => s.coach === user && s.start > t && s.start <= dayEnd && s.status !== "done").sort((a, b) => a.start - b.start);
      DB.coachDay[user] = day; await saveFirst(); if (!list.length) continue;
      const lines = list.map((s) => s.status === "cancelled" ? `<b>${esc(hm(s.start))}</b> ${esc(s.title || "אימון " + LV[s.level])}: בוטל (פחות מ-${s.min} שחקנים)` :
        `<b>${esc(hm(s.start))}</b> ${esc(s.title || "אימון " + LV[s.level])} · ${esc(LV[s.level])}${topicOf(s) ? " · נושא: " + esc(topicOf(s).title) : ""} · ${live(s).length}/${s.max}: ${live(s).map((b) => esc(seatName(s, b))).join(", ") || "אין רשומים"}${waiting(s).length ? ` (${waiting(s).length} בהמתנה)` : ""}`);
      await notify({ email: em, user: null }, "coachday", `האימונים שלך היום (${list.filter((s) => s.status !== "cancelled").length})`, [...lines, "החדר נפתח לבד חצי שעה לפני כל אימון, והשחקנים יכולים להיכנס גם לפניך. כשנכנסים לפלטפורמה בכניסת המאמן, החדר מחכה בלשונית משחק מרחוק."], ["לפלטפורמה", base + "/"], null, null, { ref: day, until: dayEnd });
    }
  }
  let ticking = false; // a slow mail can make one tick longer than a minute: never two at once
  setInterval(() => { if (ticking) return; ticking = true; tick().catch((e) => console.error("booking tick", e.message)).finally(() => { ticking = false; }); }, MIN).unref();

  /* ---------- the room: during a session window only booked players get a seat ---------- */
  function windowSessions(roomCode) {
    const accts = D.accts(), t = now();
    return Object.values(DB.sessions).filter((s) => isOpen(s) && (accts[s.coach] || {}).roomCode === roomCode && t >= s.start - OPEN_BEFORE && t <= endOf(s));
  }
  // null = allowed; otherwise a reason for /api/kv/claim-seat
  function seatGate(roomCode, id) {
    const ws = windowSessions(roomCode);
    if (!ws.length) return null; // outside session times the coach's room works as before
    if (!id || id.kind !== "player" || !id.rec.google) return "notbooked";
    const e = lowMail(id.rec.google);
    return ws.some((s) => live(s).some((b) => b.email === e)) ? null : "notbooked";
  }
  // a new Google account may be created from a booking page (someone who came from Daniel's site)
  function signupOk(bookId) { const s = DB.sessions[String(bookId || "")]; return !!(s && isOpen(s)); }

  /* ---------- public view ---------- */
  function pub(s) {
    const left = seatsLeft(s);
    const tp = topicOf(s);
    return { id: s.id, level: s.level, levelKey: LVKEY[s.level], levelHe: LV[s.level], openTo: openTo(s.level).map((l) => LVKEY[l]), title: s.title || "אימון " + LV[s.level], coach: cName(s),
      topic: tp ? { id: tp.id, title: tp.title, sub: tp.sub || "" } : null,
      start: new Date(s.start).toISOString(), end: new Date(endOf(s)).toISOString(), when: whenTxt(s.start), status: s.status,
      seats: { min: s.min, max: s.max, booked: live(s).length, left }, waitlistOpen: left === 0 && waiting(s).length < s.wait, url: `${D.publicUrl || lastBase}/book/${s.id}` };
  }
  // the site's address, with or without www (outplaylab.co.il and www.outplaylab.co.il are the same site)
  const bareHost = (u) => String(u || "").trim().toLowerCase().replace(/\/$/, "").replace(/^(https?:\/\/)www\./, "$1");
  function cors(req) {
    const o = String(req.headers.origin || "").replace(/\/$/, "");
    if (!SITE_ORIGINS.length) return { "Access-Control-Allow-Origin": "*" };
    return SITE_ORIGINS.some((x) => bareHost(x) === bareHost(o)) ? { "Access-Control-Allow-Origin": o, Vary: "Origin" } : { Vary: "Origin" };
  }
  function mineView(who, base) {
    const c = card(who.email), t = now();
    const my = Object.values(DB.sessions).filter((s) => s.bk.some((b) => b.email === who.email) || s.wl.some((w) => w.email === who.email)).filter((s) => endOf(s) > t - DAY).sort((a, b) => a.start - b.start)
      .map((s) => { const b = s.bk.find((x) => x.email === who.email && x.status === "booked"), w = s.wl.find((x) => x.email === who.email && (x.status === "waiting" || x.status === "offered")), from = s.start - OPEN_BEFORE, over = !!b && isOpen(s) && t >= from && D.bookedRoomOver(s.coach, from);
        return Object.assign(pub(s), { mine: b ? "booked" : w ? w.status : (s.bk.find((x) => x.email === who.email) || {}).status || "none", place: w ? waiting(s).indexOf(w) + 1 : 0, offerUntil: w && w.until ? hm(w.until) : null,
          canCancel: !!b && t < deadline(s) && isOpen(s), deadline: hm(deadline(s)), link: b && isOpen(s) ? roomLink(base, s, who.email) : null, linkOpen: b && !over && t >= from && t <= endOf(s), over }); });
    sweepCard(who.email, c);
    const lv = levelOf(who.rec), fits = lv ? fitsOf(who.email, who.rec) : []; // level not known: every level
    const open = Object.values(DB.sessions).filter((s) => isOpen(s) && s.start > t + BOOK_CLOSE && !my.some((m) => m.id === s.id && ["booked", "waiting", "offered"].includes(m.mine)) && (!lv || fits.includes(s.level))).sort((a, b) => a.start - b.start).slice(0, 30).map(pub);
    const ex = {}; for (const l of [1, 2, 3]) { const e = expOf(c, l); if (e) ex[l] = { n: e.n, until: dmy(e.exp), at: e.exp }; }
    return { ok: true, name: who.name, email: who.email, level: lv || null, fits, cards: { 1: c[1] || 0, 2: c[2] || 0, 3: c[3] || 0 }, exp: ex, mine: my, open, phone: DB.phones[who.email] || "" };
  }
  function coachView(co, all) {
    const t = now();
    return Object.values(DB.sessions).filter((s) => (all || s.coach === co.user) && endOf(s) > t - 7 * DAY).sort((a, b) => a.start - b.start).map((s) => Object.assign(pub(s), {
      coachUser: s.coach, deadline: whenTxt(deadline(s)), series: s.series || null,
      players: s.bk.map((b) => ({ name: b.name, email: b.email, status: b.status, fromWait: !!b.fromWait, lvHe: guestLv(s, b) })),
      waitlist: s.wl.map((w) => ({ name: seatName(s, w), email: w.email, status: w.status, until: w.until ? hm(w.until) : null })) }));
  }
  const cleanTitle = (t) => String(t || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60);
  // one session, unless it starts within the hour or clashes with the same coach's session
  function tryCreate(co, o) {
    if (o.start < now() + HOUR) return { past: true };
    const clash = Object.values(DB.sessions).find((x) => x.coach === co.user && isOpen(x) && o.start < endOf(x) && x.start < o.start + o.dur * MIN);
    if (clash) return { clash };
    return { s: newSession(co, o) };
  }
  function newSession(co, o) {
    const id = crypto.randomBytes(6).toString("base64url").replace(/[-_]/g, "x");
    const s = { id, coach: co.user, coachName: co.name, level: o.level, title: o.title || "", topic: topicIn(o.topic), start: o.start, dur: o.dur, min: minPlayers(), max: 8, wait: 2, status: "open", created: now(), series: o.series || null, bk: [], wl: [], flags: {} };
    DB.sessions[id] = s; return s;
  }

  /* ---------- pages ---------- */
  const HEAD = (title) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} - OUTPLAY Poker Lab</title><script>(function(){var re=/([\\u0590-\\u05FF])-(?=[A-Za-z0-9])/g,skip={SCRIPT:1,STYLE:1,TEXTAREA:1};function t(n){var v=n.nodeValue;if(v&&v.indexOf('-')>=0){re.lastIndex=0;if(re.test(v)){re.lastIndex=0;n.nodeValue=v.replace(re,'$1-\\u2060')}}}function f(r){if(!r)return;if(r.nodeType===3){if(!(r.parentNode&&skip[r.parentNode.nodeName]))t(r);return}if(r.nodeType!==1||skip[r.nodeName])return;var w=document.createTreeWalker(r,NodeFilter.SHOW_TEXT,{acceptNode:function(n){return n.parentNode&&skip[n.parentNode.nodeName]?2:1}}),n;while((n=w.nextNode()))t(n)}function go(){f(document.body);new MutationObserver(function(ms){for(var i=0;i<ms.length;i++){var m=ms[i];if(m.type==='characterData')t(m.target);else for(var j=0;j<m.addedNodes.length;j++)f(m.addedNodes[j])}}).observe(document.body,{childList:true,subtree:true,characterData:true})}if(document.body)go();else document.addEventListener('DOMContentLoaded',go)})();</script>
<link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800;900&family=Montserrat:ital,wght@1,700;1,900&display=swap" rel="stylesheet">
<style>${D.baseCss}
.wrap{max-width:640px;margin:0 auto;padding:22px 16px 60px}.top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:18px}.top .lg{height:34px;width:auto}
.card{background:#101513;border:1px solid #222C28;border-radius:16px;padding:18px;margin-bottom:14px}h1{font-size:22px;margin:0 0 6px}h2{font-size:17px;margin:0 0 10px}
.mut{color:#A3AFA9;font-size:14px}.row{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}.pill{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:800;border:1px solid #222C28;background:#0B0F0D}
.pill.g{color:#22D160;border-color:#22D16066}.pill.y{color:#F5B84A;border-color:#F5A62366}.pill.r{color:#ff6b70;border-color:#E5484D66}
.bal{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.bal div{background:#0B0F0D;border:1px solid #222C28;border-radius:12px;padding:10px;text-align:center}.bal b{display:block;font-size:22px}.bal span{font-size:12px;color:#A3AFA9}
.sess{border-top:1px solid #222C28;padding:12px 0}.sess:first-child{border-top:0}.btns{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.btns .go,.btns .ghost{width:auto;margin:0;padding:10px 16px;font-size:14px}
a{color:#22D160}.seats{font-variant-numeric:tabular-nums}.msg{margin-top:10px;font-size:14px;min-height:20px}.msg.e{color:#ff8a78}.msg.ok{color:#22D160}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px 4px;border-bottom:1px solid #222C28;text-align:right}th{color:#A3AFA9;font-weight:600}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}@media(max-width:520px){.grid2{grid-template-columns:1fr}}</style></head><body><div class="wrap"><div class="top">${D.logo}<span><a class="mut" href="/">הבית שלי</a> · <a class="mut" href="/my">האימונים שלי</a></span></div>`;
  const FOOT = `</div></body></html>`;
  const signIn = (bookId, q) => D.googleClientId ? `<div class="card"><h2>כניסה עם Google</h2><p class="mut">השריון נשמר בחשבון לפי המייל, וכך גם הכרטיסייה.</p><div id="gbtn" style="margin-top:10px"></div><div class="msg e" id="ge"></div></div>
<script>(function(){const cfg=${JSON.stringify({ c: D.googleClientId, b: bookId || "", q: q || "" }).replace(/</g, "\\u003c")};
function go(){google.accounts.id.initialize({client_id:cfg.c,callback:async r=>{const d=await fetch('/api/player/google',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential:r.credential,book:cfg.b,q:cfg.q})}).then(x=>x.json()).catch(()=>({}));if(d.ok)location.reload();else document.getElementById('ge').textContent=d.error||'הכניסה נכשלה'}});google.accounts.id.renderButton(document.getElementById('gbtn'),{theme:'filled_black',size:'large',text:'continue_with',locale:'he',shape:'pill',width:260})}
const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client?hl=he';s.async=true;s.onload=go;document.head.appendChild(s)})();</script>`
    : `<div class="card"><p class="mut">כניסה עם Google לא זמינה כרגע.</p></div>`;
  const CLIENT = `<script>
const $=(i)=>document.getElementById(i);
async function act(u,b,el){const m=el||$('m');m.className='msg';m.textContent='...';const d=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})}).then(r=>r.json()).catch(()=>({ok:false,error:'שגיאת רשת'}));
 if(d.ok){m.className='msg ok';m.textContent=d.msg||'בוצע';setTimeout(()=>location.reload(),900)}else{m.className='msg e';m.innerHTML=(d.error||'שגיאה')+(d.alt&&d.alt.length?'<br>אימונים עם מקום פנוי: '+d.alt.map(a=>'<a href="/book/'+a.id+'">'+a.when+'</a>').join(' · '):'')}return d}
</script>`;
  const statusPill = (s) => s.status === "cancelled" ? '<span class="pill r">בוטל</span>' : s.status === "confirmed" ? '<span class="pill g">מאושר</span>' : s.seats.left ? `<span class="pill g">${s.seats.left === 1 ? "מקום אחד פנוי" : s.seats.left + " מקומות פנויים"}</span>` : s.waitlistOpen ? '<span class="pill y">מלא, יש רשימת המתנה</span>' : '<span class="pill r">מלא</span>';
  // until when the sessions on the card are good, for the levels asked for
  const expLine = (v, lvs) => lvs.filter((l) => v.exp[l]).map((l) => { const e = v.exp[l], all = e.n === v.cards[l];
    return ` ${all ? (e.n === 1 ? "האימון" : "האימונים") : e.n === 1 ? "אחד מהאימונים" : e.n + " מהאימונים"} ברמת ${LV[l]} בתוקף עד ${e.until}.`; }).join("");
  function bookPage(s, who, base, q) {
    const p = pub(s);
    let h = HEAD(p.title) + `<div class="card"><div class="row"><h1>${esc(p.title)}</h1>${statusPill(p)}</div><p>${esc(p.when)} · ${esc(cName(s))} · <span style="white-space:nowrap">רמת ${esc(p.levelHe)}</span></p>${p.topic ? `<p><b style="color:#22D160">הנושא:</b> ${esc(p.topic.title)}${p.topic.sub ? `<br><span class="mut">${esc(p.topic.sub)}</span>` : ""}</p>` : ""}
      <p class="mut seats">${p.seats.booked} מתוך ${p.seats.max} שחקנים. האימון יוצא לפועל מ-${p.seats.min} שחקנים. אפשר לבטל עד ${ISO(hm(deadline(s)))} ביום האימון.</p></div>`;
    if (!who) return h + signIn(s.id, q) + FOOT;
    // c: the card that pays here (0: none). up: a player of a higher level who sits in this session too
    const v = mineView(who, base), m = v.mine.find((x) => x.id === s.id), c = payLv(v.cards, s.level), up = v.level > s.level && openTo(s.level).includes(v.level), box = c || (up ? v.level : s.level), buy = cardFor(s.level, v.level || 0);
    const upTxt = (up || c > s.level) && isOpen(s) ? `<p class="mut" style="margin-top:10px">עם הכרטיסייה של ${LV[c > s.level ? c : v.level]} נכנסים גם לאימונים של ${LV[s.level]}.</p>` : "";
    h += `<div class="card"><div class="row"><h2>הכרטיסייה שלך</h2><span class="mut">${esc(who.email)}</span></div><div class="bal">${[1, 2, 3].map((l) => `<div${l === box ? ' style="border-color:#22D16077"' : ""}><b>${v.cards[l]}</b><span>${LV[l]}</span></div>`).join("")}</div>${v.exp[box] ? `<p class="mut" style="margin-top:10px">${expLine(v, [box]).trim()}</p>` : ""}${upTxt}</div><div class="card">`;
    const none = up ? "אין לך אימונים פנויים בכרטיסייה." : `אין לך אימונים פנויים בכרטיסייה של רמת ${esc(p.levelHe)}.`, one = c > s.level ? `אימון אחד מהכרטיסייה של ${LV[c]}` : "אימון אחד מהכרטיסייה";
    if (!isOpen(s)) h += `<p>האימון הזה בוטל.</p><p><a href="/my">לאימונים אחרים</a></p>`;
    else if (m && m.mine === "booked") h += `<p><span class="pill g">המקום שלך שמור</span></p>${m.linkOpen ? `<div class="btns"><a class="go" style="text-decoration:none;text-align:center" href="${esc(m.link)}">כניסה לחדר</a></div>` : m.over ? `<p>האימון הסתיים. הסיכום שלך מחכה <a href="/">בדף הבית</a>.</p>` : `<p class="mut">קישור הכניסה לחדר נפתח ${ISO(hm(s.start - OPEN_BEFORE))} ביום האימון, ונשלח גם במייל שעה לפני.</p>`}
      ${m.canCancel ? `<div class="btns"><button class="ghost" onclick="if(confirm('לבטל את השריון? האימון יחזור לכרטיסייה'))act('/api/book/cancel',{id:'${s.id}'})">ביטול השריון</button></div>` : `<p class="mut">הביטול נסגר ב-${ISO(m.deadline)}.</p>`}`;
    else if (m && m.mine === "offered") h += `<p><span class="pill y">התפנה לך מקום</span> שמור לך עד ${ISO(m.offerUntil)}.</p><div class="btns"><button class="go" onclick="act('/api/book/accept',{id:'${s.id}'})">אישור המקום (${one})</button><button class="ghost" onclick="act('/api/book/cancel',{id:'${s.id}'})">לא תודה</button></div>`;
    else if (m && m.mine === "waiting") h += `<p><span class="pill y">ברשימת ההמתנה, מקום ${m.place}</span></p><p class="mut">אם יתפנה מקום תקבל הודעה, ויהיו לך 30 דקות לאשר.</p><div class="btns"><button class="ghost" onclick="act('/api/book/cancel',{id:'${s.id}'})">יציאה מרשימת ההמתנה</button></div>`;
    else if (p.seats.left) h += c > 0 ? `<div class="btns"><button class="go" onclick="act('/api/book',{id:'${s.id}',phone:($('ph')||{}).value})">שריון מקום (${one})</button></div>` : (PAY_URL[buy] ? `<p>${none}</p><div class="btns"><a class="go" style="text-decoration:none;text-align:center" href="${esc(payLink(s, who.email, buy))}">לתשלום ושריון המקום</a></div><p class="mut">אחרי התשלום המקום נשמר לך לבד, והכרטיסייה${buy > s.level ? " של " + LV[buy] : ""} נטענת לחשבון לפי המייל ${ISO(who.email)}.</p>`
      : `<p>${none}</p><p class="mut">אחרי רכישת כרטיסייה האימונים נכנסים לחשבון לבד, לפי המייל.</p>`);
    else if (p.waitlistOpen) h += `<p>האימון מלא. אפשר להיכנס לרשימת ההמתנה: אם יתפנה מקום תקבל הודעה ו-30 דקות לאשר.</p><div class="btns"><button class="go" onclick="act('/api/book',{id:'${s.id}',phone:($('ph')||{}).value})">כניסה לרשימת ההמתנה</button></div>`;
    else { const alt = alternatives(s, who.email, v.fits), mix = v.fits.length > 1; h += `<p>האימון מלא וגם רשימת ההמתנה מלאה.</p>${alt.length ? `<p>אימונים עם מקום פנוי${mix ? "" : " באותה רמה"}:</p>${alt.map((a) => `<p><a href="/book/${a.id}">${esc(whenTxt(a.start))} · ${esc(a.coachName)}${mix ? " · " + LV[a.level] : ""}</a></p>`).join("")}` : `<p class="mut">כרגע אין אימון אחר פתוח${mix ? "" : " באותה רמה"}.</p>`}`; }
    if (isOpen(s) && !(m && m.mine === "booked") && !v.phone) h += `<label>טלפון לעדכונים בוואטסאפ (לא חובה)</label><input id="ph" inputmode="tel" dir="ltr" placeholder="05X-XXXXXXX">`;
    return h + `<div class="msg" id="m"></div></div>` + CLIENT + FOOT;
  }
  function myPage(who, base) {
    let h = HEAD("האימונים שלי");
    if (!who) return h + `<div class="card"><h1>האימונים שלי</h1><p class="mut">כניסה עם החשבון שאיתו נרשמת.</p></div>` + signIn("") + FOOT;
    const v = mineView(who, base), sItem = (x, extra) => `<div class="sess"><div class="row"><b>${esc(x.title)}</b>${extra || statusPill(x)}</div><div class="mut">${esc(x.when)} · ${esc(x.coach)} · ${esc(x.levelHe)}${x.topic ? " · נושא: " + esc(x.topic.title) : ""}</div>`;
    h += `<div class="card"><div class="row"><h1>שלום ${esc(who.name)}</h1><span class="mut">${esc(who.email)}</span></div><div class="bal">${[1, 2, 3].map((l) => `<div><b>${v.cards[l]}</b><span>${LV[l]}</span></div>`).join("")}</div><p class="mut" style="margin-top:10px">אימונים פנויים בכרטיסייה לפי רמה.${expLine(v, [1, 2, 3])}</p></div>`;
    h += `<div class="card"><h2>השריונים שלי</h2>${v.mine.length ? v.mine.map((x) => sItem(x, x.over ? '<span class="pill">הסתיים</span>' : x.mine === "booked" ? '<span class="pill g">שמור</span>' : x.mine === "offered" ? '<span class="pill y">התפנה מקום</span>' : x.mine === "waiting" ? `<span class="pill y">המתנה ${x.place}</span>` : x.status === "cancelled" ? '<span class="pill r">בוטל</span>' : '<span class="pill">בוטל על ידך</span>')
      + `<div class="btns"><a class="ghost" style="text-decoration:none;text-align:center" href="/book/${x.id}">פרטים</a>${x.linkOpen ? `<a class="go" style="text-decoration:none;text-align:center" href="${esc(x.link)}">כניסה לחדר</a>` : ""}</div></div>`).join("") : '<p class="mut">עוד אין שריונים.</p>'}</div>`;
    h += `<div class="card"><h2>אימונים פתוחים${v.fits.length ? " " + inLevels(v.fits) : ""}</h2>${v.open.length ? v.open.map((x) => sItem(x) + `<div class="btns"><a class="ghost" style="text-decoration:none;text-align:center" href="/book/${x.id}">לשריון</a></div></div>`).join("") : '<p class="mut">כרגע אין אימונים פתוחים.</p>'}</div>`;
    return h + FOOT;
  }
  function coachPage(co, admin) {
    let h = HEAD("ניהול אימונים");
    if (!co && !admin) return h + `<div class="card"><h1>ניהול אימונים</h1><p class="mut">הדף הזה למאמנים. כניסה עם חשבון המאמן בדף הראשי, ואז חזרה לכאן.</p><p><a href="/">לדף הכניסה</a></p></div>` + FOOT;
    const coaches = admin ? Object.values(D.accts()).filter((a) => !a.disabled).map((a) => [a.user, a.name]) : [];
    if (admin && !co && coaches.length) { const a = D.accts()[coaches[0][0]]; co = { user: a.user, name: a.name, roomCode: a.roomCode }; }
    const tpl = co ? DB.templates[co.user] || [] : [], cm = co ? DB.coachMail[co.user] || "" : "", W = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
    h += `<div class="card"><div class="row"><h1 style="margin:0">ניהול אימונים${co ? " · " + esc(co.name) : ""}</h1><div style="display:flex;gap:8px;flex-wrap:wrap"><a class="ghost" style="width:auto;margin:0;padding:9px 14px;text-decoration:none" href="/lab">${admin ? "הקבוצות במעבדה" : "התלמידים שלי"}</a>${D.whatsappUrl ? `<a class="ghost" style="width:auto;margin:0;padding:9px 14px;text-decoration:none" href="${esc(D.whatsappUrl)}" target="_blank" rel="noopener">צריך עזרה?</a>` : ""}</div></div>
      <details style="margin-top:10px"><summary style="cursor:pointer;color:#22D160;font-weight:700">איך זה עובד (דקה קריאה)</summary><ol class="mut" style="line-height:1.8;padding-inline-start:20px;margin:10px 0 0">
      <li>פעם בחודש או בשבועיים פותחים את הלוח: בוחרים ימים בלוח השנה, או ממלאים מהתבנית השבועית, או מעתיקים את השבועיים האחרונים קדימה.</li>
      <li>האימונים מופיעים לבד באתר. שחקנים משריינים ומשלמים שם, ושום דבר לא צריך לעשות ידנית.</li>
      <li>ב-09:00 ביום האימון נבדק המינימום (${minPlayers()} שחקנים). פחות מזה, האימון מתבטל והשחקנים מקבלים את האימון בחזרה לכרטיסייה.</li>
      <li>חצי שעה לפני, הפלטפורמה פותחת את החדר הקבוע שלך. השחקנים נכנסים מהקישור האישי שלהם, גם לפניך.</li>
      <li>אתה נכנס בכניסת המאמן, ובלשונית "משחק מרחוק" לוחץ "כניסה לחדר המוכן". זהו.</li></ol></details></div>`;
    h += `<div class="card"><h1>אימון חדש</h1><p class="mut">${minPlayers()} עד 8 שחקנים ומאמן, רשימת המתנה של 2. ביטול עד 09:00 ביום האימון: אז נבדק המינימום. האימונים מופיעים לבד באתר.</p>
      ${admin ? `<label>מאמן</label><select id="co" onchange="location.href='?coach='+encodeURIComponent(this.value)">${coaches.map(([u, n]) => `<option value="${esc(u)}"${co && co.user === u ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>` : ""}
      <div class="row" style="margin-top:11px"><label style="margin:0">תאריך</label><label class="mut" style="margin:0;display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" id="calMulti" style="width:auto;margin:0"> בחירת כמה ימים</label></div><div class="cal" id="cal" style="margin-top:6px"></div><input id="dt" type="hidden"><div class="cal-day mut" id="calDay"></div>
      <div class="grid2"><div><label>שעה (שעון ישראל)</label><select id="tm" dir="ltr"></select></div>
      <div><label>משך</label><select id="du"><option value="60">שעה</option><option value="90">שעה וחצי</option><option value="120" selected>שעתיים</option><option value="150">שעתיים וחצי</option><option value="180">3 שעות</option></select></div><div><label>רמה</label><select id="lv"><option value="1">בסיס</option><option value="2">מתקדמים</option><option value="3">טופ</option></select></div></div>
      <label>נושא האימון (לסיכום ולשיעורי הבית)</label><select id="tp"><option value="0">בלי נושא</option>${TP.list.map((t) => `<option value="${t.id}">${t.id} - ${esc(t.title)}</option>`).join("")}</select>
      <label>שם האימון (לא חובה)</label><input id="ti" placeholder="למשל: הגנה מה-BB">
      <label>חוזר כל שבוע</label><select id="rp"><option value="1">פעם אחת</option><option value="4">4 שבועות</option><option value="8">8 שבועות</option><option value="12">12 שבועות</option></select>
      <button class="go" onclick="act('/api/coach/sessions',{coach:($('co')||{}).value,dates:$('dt').value.split(',').filter(Boolean),time:$('tm').value,level:+$('lv').value,dur:+$('du').value,title:$('ti').value,topic:+$('tp').value,weeks:+$('rp').value},$('m1'))">יצירה</button><div class="msg" id="m1"></div></div>`;
    const tmOpts = (v) => { let o = ""; for (let m = 7 * 60; m <= 23 * 60 + 30; m += 30) { const x = pad(m / 60 | 0) + ":" + pad(m % 60); o += `<option${x === v ? " selected" : ""}>${x}</option>`; } return o; };
    const tplRow = (r) => `<div class="tpl-r grid4"><select class="t-wd">${W.map((w, i) => `<option value="${i}"${r && r.wd === i ? " selected" : ""}>${w}</option>`).join("")}</select><select class="t-tm" dir="ltr">${tmOpts(r ? r.time : "12:00")}</select><select class="t-lv">${[1, 2, 3].map((l) => `<option value="${l}"${r && r.level === l ? " selected" : ""}>${LV[l]}</option>`).join("")}</select><select class="t-tp"><option value="0">בלי נושא</option>${TP.list.map((t) => `<option value="${t.id}"${r && r.topic === t.id ? " selected" : ""}>${esc(t.title)}</option>`).join("")}</select><button type="button" class="ghost" onclick="this.parentNode.remove()">הסרה</button></div>`;
    if (co) h += `<div class="card"><h2>לוח לכמה שבועות בבת אחת</h2>
      <p class="mut">תבנית שבועית: הימים, השעות והרמות שחוזרים כל שבוע. שומרים פעם אחת, ואז ממלאים את הלוח בלחיצה.</p>
      <div id="tpl">${(tpl.length ? tpl : [null]).map(tplRow).join("")}</div><template id="tplNew">${tplRow(null)}</template>
      <div class="btns"><button class="ghost" onclick="$('tpl').insertAdjacentHTML('beforeend',$('tplNew').innerHTML)">+ עוד אימון בשבוע</button><button class="ghost" onclick="act('/api/coach/template',{coach:${esc(JSON.stringify(co.user))},rows:[...document.querySelectorAll('#tpl .tpl-r')].map(r=>({wd:+r.querySelector('.t-wd').value,time:r.querySelector('.t-tm').value,level:+r.querySelector('.t-lv').value,topic:+((r.querySelector('.t-tp')||{}).value||0),dur:120}))},$('m2'))">שמירת התבנית</button></div>
      <div class="btns"><select id="fw" style="width:auto"><option value="2">לשבועיים</option><option value="4" selected>ל-4 שבועות</option><option value="8">ל-8 שבועות</option></select><button class="go" onclick="act('/api/coach/sessions/fill',{coach:${esc(JSON.stringify(co.user))},weeks:+$('fw').value},$('m2'))">מילוי הלוח מהתבנית</button></div>
      <div class="btns"><button class="ghost" onclick="act('/api/coach/sessions/copy',{coach:${esc(JSON.stringify(co.user))}},$('m2'))">העתקת השבועיים האחרונים קדימה</button></div><div class="msg" id="m2"></div></div>
      <div class="card"><h2>סיכום בוקר במייל</h2><p class="mut">בכל בוקר שיש בו אימון, אחרי בדיקת 09:00: האימונים של היום ומי רשום לכל אחד.</p>
      <input id="cm" type="email" dir="ltr" placeholder="name@example.com" value="${esc(cm)}"><div class="btns"><button class="ghost" onclick="act('/api/coach/mail',{coach:${esc(JSON.stringify(co.user))},email:$('cm').value},$('m3'))">שמירה</button></div><div class="msg" id="m3"></div></div>
      <style>.grid4{display:grid;grid-template-columns:1.2fr 1fr 1.1fr 1.6fr auto;gap:6px;margin-top:6px}@media(max-width:560px){.grid4{grid-template-columns:1fr 1fr 1fr}}.grid4 .ghost{margin:0;width:auto;padding:8px 10px;font-size:13px}.grid4 select{padding:10px 8px}</style>`;
    const list = coachView(co || { user: "" }, admin && !co);
    h += calendarScript(list, admin);
    h += `<div class="card"><h2>האימונים${admin ? " (כל המאמנים)" : ""}</h2>${list.length ? list.map((s) => `<div class="sess"><div class="row"><b>${esc(s.title)}${admin ? " · " + esc(s.coach) : ""}</b>${statusPill(s)}</div>
      ${s.status !== "cancelled" && Date.parse(s.end) > Date.now() - 7 * 86400000 ? `<div class="row" style="justify-content:flex-start;gap:8px;margin:4px 0"><span class="mut">נושא:</span><select style="width:auto;padding:6px 8px;margin:0" onchange="act('/api/coach/sessions/topic',{id:'${s.id}',topic:+this.value},$('m_${s.id}'))"><option value="0">בלי נושא</option>${TP.list.map((t) => `<option value="${t.id}"${s.topic && s.topic.id === t.id ? " selected" : ""}>${t.id} - ${esc(t.title)}</option>`).join("")}</select></div>` : s.topic ? `<div class="mut">נושא: ${esc(s.topic.title)}</div>` : ""}
      <div class="mut">${esc(s.when)} · ${esc(s.levelHe)} · ${s.seats.booked}/${s.seats.max}${s.status === "open" && s.seats.booked < s.seats.min ? ` (חסרים ${s.seats.min - s.seats.booked} לפתיחה)` : ""} · ביטול עד ${esc(s.deadline)}${s.series ? " · סדרה שבועית" : ""}</div>
      ${s.players.length ? `<table><tr><th>שחקן</th><th>מייל</th><th>מצב</th></tr>${s.players.map((p) => `<tr><td>${esc(p.name)}${p.lvHe ? ` <span class="pill">${esc(p.lvHe)}</span>` : ""}${p.fromWait ? ' <span class="pill">מהמתנה</span>' : ""}</td><td dir="ltr">${esc(p.email)}</td><td>${{ booked: "שמור", cancelled: "ביטל", refunded: "הוחזר" }[p.status] || esc(p.status)}</td></tr>`).join("")}</table>` : ""}
      ${s.waitlist.length ? `<p class="mut">המתנה: ${s.waitlist.map((w) => esc(w.name) + " (" + ({ waiting: "ממתין", offered: "קיבל הצעה עד " + (w.until || ""), expired: "לא אישר בזמן", accepted: "אישר", left: "יצא", closed: "נסגר" }[w.status] || w.status) + ")").join(", ")}</p>` : ""}
      ${!admin && s.status !== "cancelled" && s.players.some((p) => p.status === "booked") ? `<div class="btns"><a class="ghost" style="text-decoration:none;text-align:center" href="/lab?hw=${encodeURIComponent(s.id)}">שיעורי בית מהאימון</a></div>` : ""}
      ${s.status !== "cancelled" && Date.parse(s.start) > Date.now() ? `<div class="btns"><button class="ghost" onclick="if(confirm('לבטל את האימון? כל השחקנים יקבלו את האימון בחזרה לכרטיסייה והודעה'))act('/api/coach/sessions/cancel',{id:'${s.id}'},$('m_${s.id}'))">ביטול האימון</button>${s.series ? `<button class="ghost" onclick="if(confirm('לבטל את כל האימונים הבאים בסדרה?'))act('/api/coach/sessions/cancel',{id:'${s.id}',series:true},$('m_${s.id}'))">ביטול הסדרה מכאן והלאה</button>` : ""}</div><div class="msg" id="m_${s.id}"></div>` : ""}</div>`).join("") : '<p class="mut">עוד אין אימונים.</p>'}</div>`;
    return h + CLIENT + FOOT;
  }
  // the card a player buys from a session's page: a player of a higher level who sits here too buys the card of that level
  // (a top player buys the top card, which opens the advanced sessions as well); without a payment page for it, the session's own
  const cardFor = (sl, own) => (own > sl && openTo(sl).includes(own) && PAY_URL[own] ? own : sl);
  function payLink(s, email, lv) {
    const u = PAY_URL[lv], q = `email=${encodeURIComponent(email)}&session=${encodeURIComponent(s.id)}&level=${LVKEY[lv]}`;
    return u + (u.includes("?") ? "&" : "?") + q;
  }
  // the level's sessions (the site's quiz sends the player here: /sessions/advanced?q=<quiz id>)
  function levelPage(lv, who, q) {
    const t = now(), L = sitsIn(lv), mix = L.length > 1, list = Object.values(DB.sessions).filter((s) => L.includes(s.level) && isOpen(s) && s.start > t + BOOK_CLOSE).sort((a, b) => a.start - b.start).slice(0, 30).map(pub);
    const qs = q ? "?q=" + encodeURIComponent(q) : "";
    const mine = (id) => { const s = who && DB.sessions[id]; if (!s) return ""; if (live(s).some((b) => b.email === who.email)) return "booked"; return s.wl.some((w) => w.email === who.email && (w.status === "waiting" || w.status === "offered")) ? "wait" : ""; };
    let h = HEAD("אימונים ברמת " + LV[lv]) + `<div class="card"><h1>אימונים ברמת ${esc(LV[lv])}</h1><p class="mut">${minPlayers()} עד 8 שחקנים ומאמן, בחדר אונליין. בוחרים יום ושעה, משלמים, והמקום נשמר. ביום האימון מקבלים תזכורת עם קישור אישי לחדר.</p>${mix ? `<p class="mut" style="margin-top:8px">שחקני ${LV[lv]} נכנסים גם לאימונים של ${LV[L[1]]}, עם אותה כרטיסייה. ליד כל אימון כתובה הרמה שלו.</p>` : ""}</div>`;
    h += `<div class="card">${list.length ? list.map((x) => `<div class="sess"><div class="row"><b>${esc(x.when)}</b>${statusPill(x)}</div><div class="mut">${esc(x.title)} · ${esc(x.coach)}${mix ? ` · <span style="white-space:nowrap">רמת ${esc(x.levelHe)}</span>` : ""}${x.topic ? " · נושא: " + esc(x.topic.title) : ""}</div>${x.status === "open" && x.seats.booked < x.seats.min ? `<div class="mut" style="font-size:13px">האימון נפתח מ-${x.seats.min} שחקנים · נרשמו ${x.seats.booked}</div>` : ""}<div class="btns"><a class="${mine(x.id) ? "ghost" : "go"}" style="text-decoration:none;text-align:center" href="/book/${x.id}${qs}">${mine(x.id) === "booked" ? "המקום שלך שמור" : mine(x.id) === "wait" ? "ברשימת ההמתנה" : x.seats.left ? "לשריון מקום" : x.waitlistOpen ? "לרשימת ההמתנה" : "פרטים"}</a></div></div>`).join("") : '<p class="mut">כרגע אין אימונים פתוחים ברמה הזו. נעדכן כשייפתחו.</p>'}</div>`;
    return h + FOOT;
  }
  // the coach's day: sessions today and in the coming week, with who is booked (shown on the coach's screen after login)
  function coachToday(co) {
    const t = now(), p = tzParts(t), dayEnd = localToMs(p.y, p.m, p.d, 23, 59);
    return Object.values(DB.sessions).filter((s) => s.coach === co.user && isOpen(s) && endOf(s) > t && s.start < t + 7 * DAY).sort((a, b) => a.start - b.start).slice(0, 6).map((s) => ({
      id: s.id, title: s.title || "אימון " + LV[s.level], levelHe: LV[s.level], when: whenTxt(s.start), time: hm(s.start), today: s.start <= dayEnd, status: s.status,
      topic: topicOf(s) ? { id: s.topic, title: topicOf(s).title } : null,
      openNow: t >= s.start - OPEN_BEFORE, roomCode: co.roomCode || "", seats: { min: s.min, max: s.max, booked: live(s).length },
      players: live(s).map((b) => seatName(s, b)), waitlist: waiting(s).length,
      room: s.room && s.room.ht && isOpen(s) && D.bookedRoomLive(s.room.code, s.room.ht) ? { code: s.room.code, hostToken: s.room.ht, host: s.room.host } : null }));
  }
  /* the "new session" calendar: a month view (Hebrew, weeks start on Sunday), past days closed, today marked,
     a dot on each day that already has a session, and the time from a list of 30-minute slots in Israel time (24h).
     The server still checks everything (at least an hour from now, no clash). */
  function calendarScript(list, admin) {
    const t = now(), p = tzParts(t), pad2 = (n) => String(n).padStart(2, "0"), key = (q) => `${q.y}-${pad2(q.m)}-${pad2(q.d)}`;
    const days = {};
    for (const s of list) { if (s.status === "cancelled") continue; const q = tzParts(Date.parse(s.start)); (days[key(q)] = days[key(q)] || []).push({ t: `${pad2(q.h)}:${pad2(q.mi)}`, title: s.title, coach: admin ? s.coach : "", lv: s.levelHe }); }
    const cfg = { today: key(p), nowMin: p.h * 60 + p.mi, days };
    return `<style>
.cal{background:#0B0F0D;border:1px solid #222C28;border-radius:14px;padding:12px;user-select:none}
.cal-h{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}.cal-h b{font-size:16px}
.cal-h button{width:38px;height:38px;border-radius:10px;border:1px solid #222C28;background:#101513;color:#F3F6F4;font-size:18px;cursor:pointer}.cal-h button:disabled{opacity:.3;cursor:default}
.cal-g{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center}.cal-w{font-size:12px;color:#A3AFA9;padding:4px 0}
.cal-d{position:relative;height:42px;border-radius:10px;border:1px solid transparent;background:#101513;color:#F3F6F4;font-size:15px;font-weight:600;cursor:pointer;font-family:inherit}
.cal-d:hover:not(:disabled){border-color:#22D16077}.cal-d:disabled{background:transparent;color:#3a4640;cursor:default}
.cal-d.today{border-color:#22D160}.cal-d.sel{background:#22D160;color:#03140A;border-color:#22D160}
.cal-d i{position:absolute;bottom:5px;left:50%;transform:translateX(-50%);display:flex;gap:2px}.cal-d i span{width:5px;height:5px;border-radius:50%;background:#22D160}.cal-d.sel i span{background:#03140A}
.cal-e{visibility:hidden}.cal-day{margin-top:8px;font-size:13px;min-height:18px}
</style><script>
(function(){const C=${JSON.stringify(cfg).replace(/</g, "\\u003c")},$=i=>document.getElementById(i);
const MON=['ינואר','פברואר','מרץ','אפריל','מאי','יוני','יולי','אוגוסט','ספטמבר','אוקטובר','נובמבר','דצמבר'],WD=['א','ב','ג','ד','ה','ו','ש'];
const p2=n=>String(n).padStart(2,'0'),[TY,TM,TD]=C.today.split('-').map(Number),K=(y,m,d)=>y+'-'+p2(m)+'-'+p2(d);
const SLOTS=[];for(let m=7*60;m<=23*60+30;m+=30)SLOTS.push(m);
const okSlot=(k,m)=>k>C.today||(k===C.today&&m>=C.nowMin+60);
const dayOk=k=>k>C.today||(k===C.today&&SLOTS.some(m=>okSlot(k,m)));
let first=C.today;if(!dayOk(first)){const d=new Date(Date.UTC(TY,TM-1,TD+1));first=K(d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate())}
let sel=first,many=[first],vy=+first.slice(0,4),vm=+first.slice(5,7);const multi=()=>!!($('calMulti')&&$('calMulti').checked);
if($('calMulti'))$('calMulti').onchange=()=>{many=[sel];draw();times();info()};
function times(){const tm=$('tm'),cur=tm.value||'12:00',d0=multi()?many.slice().sort()[0]||sel:sel;tm.innerHTML=SLOTS.map(m=>{const v=p2(m/60|0)+':'+p2(m%60);return '<option value="'+v+'"'+(okSlot(d0,m)?'':' disabled')+'>'+v+'</option>'}).join('');
 const opts=[...tm.options].filter(o=>!o.disabled);const keep=opts.find(o=>o.value===cur)||opts.find(o=>o.value>=cur)||opts[0];if(keep)tm.value=keep.value}
function info(){if(multi()){$('calDay').textContent=many.length?'נבחרו '+many.length+' ימים: '+many.slice().sort().map(k=>(+k.slice(8,10))+'.'+(+k.slice(5,7))).join(', '):'לא נבחר יום';return}const L=C.days[sel]||[],d=new Date(Date.UTC(+sel.slice(0,4),+sel.slice(5,7)-1,+sel.slice(8,10)));
 $('calDay').textContent='יום '+['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'][d.getUTCDay()]+' '+(+sel.slice(8,10))+'.'+(+sel.slice(5,7))+(L.length?' · כבר יש ביום הזה: '+L.map(x=>x.t+' '+x.title+(x.coach?' ('+x.coach+')':'')).join(', '):'')}
function draw(){const fd=new Date(Date.UTC(vy,vm-1,1)).getUTCDay(),nd=new Date(Date.UTC(vy,vm,0)).getUTCDate(),canPrev=vy*12+vm>TY*12+TM,canNext=vy*12+vm<TY*12+TM+12;
 let h='<div class="cal-h"><button type="button" id="calP" dir="ltr" aria-label="החודש הקודם"'+(canPrev?'':' disabled')+'>›</button><b>'+MON[vm-1]+' '+vy+'</b><button type="button" id="calN" dir="ltr" aria-label="החודש הבא"'+(canNext?'':' disabled')+'>‹</button></div><div class="cal-g">'+WD.map(w=>'<div class="cal-w">'+w+'</div>').join('');
 for(let i=0;i<fd;i++)h+='<div class="cal-e"></div>';
 for(let d=1;d<=nd;d++){const k=K(vy,vm,d),n=(C.days[k]||[]).length;h+='<button type="button" class="cal-d'+(k===C.today?' today':'')+((multi()?many.includes(k):k===sel)?' sel':'')+'" data-k="'+k+'"'+(dayOk(k)?'':' disabled')+' aria-label="'+d+' '+MON[vm-1]+(n?', '+n+' אימונים':'')+'">'+d+(n?'<i>'+'<span></span>'.repeat(Math.min(3,n))+'</i>':'')+'</button>'}
 $('cal').innerHTML=h+'</div>';$('dt').value=multi()?many.slice().sort().join(','):sel;
 $('calP').onclick=()=>{if(--vm<1){vm=12;vy--}draw()};$('calN').onclick=()=>{if(++vm>12){vm=1;vy++}draw()};
 $('cal').querySelectorAll('.cal-d[data-k]').forEach(b=>b.onclick=()=>{if(b.disabled)return;const k=b.dataset.k;if(multi()){many=many.includes(k)?many.filter(x=>x!==k):many.concat(k)}sel=k;draw();times();info()})}
draw();times();info()})();
</script>`;
  }
  function linkPage(title, lines) { return HEAD(title) + `<div class="card"><h1>${esc(title)}</h1>${lines.map((l) => `<p>${l}</p>`).join("")}</div>` + FOOT; }
  const html = (res, body, status) => { res.writeHead(status || 200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "SAMEORIGIN" }); res.end(body); };

  /* ---------- HTTP ---------- */
  async function handle(req, res, p, url) {
    const isB = p.startsWith("/sessions/") || p === "/api/coach/today" || p === "/api/coach/template" || p === "/api/coach/mail" || p.startsWith("/api/book") || p.startsWith("/api/coach/sessions") || p === "/api/public/sessions" || p === "/api/pay/notify" || p === "/my" || p.startsWith("/book/") || p.startsWith("/t/") || p === "/coach/sessions" || p.startsWith("/api/booktest/");
    if (!isB) return false;
    await READY;
    const base = D.baseUrl(req); lastBase = base;
    const send = (st, o, h) => { D.sendJSON(res, st, o, h); return true; };

    // Daniel's site lists the schedule from here (public info only, no student names)
    if (p === "/api/public/sessions") {
      if (req.method === "OPTIONS") { res.writeHead(204, Object.assign({ "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" }, cors(req))); res.end(); return true; }
      const lq = String(url.searchParams.get("level") || ""), lv = +lq || Math.max(0, LVKEY.indexOf(lq)), coach = String(url.searchParams.get("coach") || "");
      const list = Object.values(DB.sessions).filter((s) => isOpen(s) && s.start > now() + BOOK_CLOSE && (!lv || sitsIn(lv).includes(s.level)) && (!coach || s.coach === coach)).sort((a, b) => a.start - b.start).slice(0, 60).map(pub);
      return send(200, { ok: true, tz: TZ, sessions: list }, Object.assign({ "Cache-Control": "public, max-age=60" }, cors(req)));
    }
    // the clearing company tells us about a payment: credit the punch card by e-mail (not connected yet)
    if (p === "/api/pay/notify" && req.method === "POST") {
      if (!PAY_SECRET) return send(503, { ok: false, error: "clearing not connected" });
      const chunks = []; let n = 0; for await (const ch of req) { n += ch.length; if (n > 20000) return send(413, { ok: false }); chunks.push(ch); }
      const raw = Buffer.concat(chunks).toString("utf8");
      const sig = String(req.headers["x-outplay-signature"] || "").replace(/^sha256=/i, "").trim().toLowerCase();
      if (!D.tokEq(sig, crypto.createHmac("sha256", PAY_SECRET).update(raw).digest("hex"))) return send(401, { ok: false, error: "bad signature" });
      let b; try { b = JSON.parse(raw); } catch { return send(400, { ok: false, error: "bad json" }); }
      const product = String(b.product || "sessions").toLowerCase();
      // a monthly product (practice lab by level, bots, or both): days, or an end date
      if (product === "lab" || product === "bots" || product === "both") {
        const txn = String(b.txn || "").slice(0, 80), email = lowMail(b.email), lv = typeof b.level === "string" ? Math.max(LVKEY.indexOf(b.level), LV.indexOf(b.level), 0) : +b.level || 0;
        const days = Math.max(0, Math.min(800, Math.round(+b.days || 0))), until = b.until ? (typeof b.until === "number" ? b.until : new Date(String(b.until).slice(0, 10) + "T23:59:59+02:00").getTime()) : 0;
        if (!txn || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || (!days && !(until > now()))) return send(400, { ok: false, error: "missing txn, email, or days / until" });
        if (product !== "bots" && !(lv >= 1 && lv <= 3)) return send(400, { ok: false, error: "level (1-3) is required for the lab" });
        if (DB.txns[txn]) return send(200, { ok: true, duplicate: true });
        const r = await D.grantProduct(email, product, product === "bots" ? 0 : lv, days, until);
        DB.txns[txn] = { t: now(), email, product, lv, days, until: until || null, amount: b.amount || null }; await saveNow();
        const what = product === "lab" ? `המנוי למעבדת התרגול (רמת ${LV[lv]})` : product === "bots" ? "המנוי למשחק מול הבוטים" : `המנוי למעבדת התרגול (רמת ${LV[lv]}) ולמשחק מול הבוטים`;
        notify({ email, user: r.user || null }, "paid", "המנוי נפתח", [`התשלום התקבל. ${what} פתוח.`, r.pending ? "הכניסה עם חשבון Google של המייל הזה, והמנוי ייכנס לחשבון לבד." : ""].filter(Boolean), ["לכניסה", base + "/"], null, null, { ref: txn }).catch(() => {});
        return send(200, { ok: true, product, pending: !!r.pending });
      }
      if (product !== "sessions") return send(400, { ok: false, error: "product: sessions, lab, bots or both" });
      const txn = String(b.txn || "").slice(0, 80), email = lowMail(b.email), lv = typeof b.level === "string" ? Math.max(LVKEY.indexOf(b.level), LV.indexOf(b.level)) : +b.level, sessions = Math.floor(+b.sessions);
      if (!txn || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !(lv >= 1 && lv <= 3) || !(sessions >= 1 && sessions <= 50)) return send(400, { ok: false, error: "missing txn, email, level (1-3) or sessions (1-50)" });
      if (DB.txns[txn]) return send(200, { ok: true, duplicate: true });
      DB.txns[txn] = { t: now(), email, lv, n: sessions, amount: b.amount || null };
      const pdays = b.days != null ? Math.max(0, Math.min(800, Math.round(+b.days || 0))) : null; // the site may set another period for one payment
      const pexp = pdays === null ? packEnd(sessions) : pdays ? daysOn(now(), pdays) : null; DB.txns[txn].exp = pexp;
      credit(email, lv, sessions, "pay", txn, pexp);
      const pl = Object.values(D.players()).find((x) => lowMail(x.google) === email);
      const who = { email, user: pl ? pl.user : null, name: pl ? pl.name : String(b.name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 30) || email.split("@")[0] };
      // paid from a session's page: book that session right away (or its waitlist); the credit stays on the card if it cannot
      let bk = null; const ps = b.session ? DB.sessions[String(b.session)] : null;
      if (ps && sitsIn(lv).includes(ps.level)) { bk = book(ps, Object.assign({ rec: pl }, who), lv); DB.txns[txn].session = ps.id; DB.txns[txn].booked = !!bk.booked; }
      if (b.phone && String(b.phone).replace(/[^0-9]/g, "").length >= 9 && !DB.phones[email]) DB.phones[email] = String(b.phone).replace(/[^0-9+]/g, "").slice(0, 16);
      await saveNow();
      // what this purchase opened: the trial, or the bots and the report with the card (credit() above calls onBuy, which sets it at once)
      const tl = pl && D.buyNote ? D.buyNote(email).map(esc) : [], one = sessions === 1;
      const loaded = `${one ? "נטען <b>אימון אחד</b>" : `נטענו <b>${sessions}</b> אימונים`} לכרטיסייה של רמת ${LV[lv]}`, till = pexp ? ` בתוקף עד ${dmy(pexp)}.` : "";
      if (bk && bk.booked) notify(who, "paid", "נרשמת לאימון", [`התשלום התקבל והמקום שלך שמור: <b>${esc(sessTitle(ps))}</b>, ${esc(whenTxt(ps.start))}.`, `${loaded}, ${one ? "והוא שימש" : "ואחד מהם שימש"} לשריון הזה.${one || !till ? "" : " שאר האימונים" + till}`, "ביום האימון תקבל תזכורת עם קישור אישי לחדר. הכניסה עם חשבון Google של המייל הזה."].concat(tl), ["האימונים שלי", `${base}/my`], null, null, { ref: txn }).catch(() => {});
      else notify(who, "paid", "הכרטיסייה נטענה", [`${loaded}${till ? "," + till : "."}`, bk && bk.waitlist ? `האימון שבחרת התמלא בינתיים, אז נכנסת לרשימת ההמתנה (מקום ${bk.place}). אם יתפנה מקום תקבל הודעה.` : bk ? "האימון שבחרת כבר לא פתוח לשריון. אפשר לבחור אימון אחר." : "אפשר לשריין מקום באימון הקרוב."].concat(tl), ["לשריון אימון", ps && !(bk && bk.waitlist) ? `${base}/sessions/${LVKEY[lv]}` : `${base}/my`], null, null, { ref: txn }).catch(() => {});
      return send(200, { ok: true, credited: sessions, level: lv, booked: !!(bk && bk.booked), waitlist: !!(bk && bk.waitlist), session: ps ? ps.id : null });
    }
    if (p === "/my") return html(res, myPage(me(req), base)), true;
    { const lm = /^\/sessions\/(basic|advanced|top)$/.exec(p); if (lm) return html(res, levelPage(LVKEY.indexOf(lm[1]), me(req), String(url.searchParams.get("q") || "").replace(/[^a-f0-9]/g, "").slice(0, 32))), true; }
    if (p === "/api/coach/today" && req.method === "GET") { const co = coachOf(req); if (!co) return send(200, { ok: true, sessions: [] }); return send(200, { ok: true, sessions: coachToday(co) }); }
    if (p.startsWith("/book/")) {
      const s = DB.sessions[p.slice(6)]; if (!s) return html(res, linkPage("האימון לא נמצא", ['<a href="/my">לאימונים הפתוחים</a>']), 404), true;
      return html(res, bookPage(s, me(req), base, String(url.searchParams.get("q") || "").replace(/[^a-f0-9]/g, "").slice(0, 32))), true;
    }
    if (p.startsWith("/t/")) {
      const v = D.verify(decodeURIComponent(p.slice(3)));
      if (!v || v.kind !== "bk") return html(res, linkPage("הקישור לא תקין או שפג תוקפו", ['<a href="/my">האימונים שלי</a>']), 403), true;
      const [sid, em64] = v.val.split("~"), s = DB.sessions[sid], email = Buffer.from(em64 || "", "base64url").toString();
      if (!s) return html(res, linkPage("האימון לא נמצא", []), 404), true;
      const who = me(req);
      if (!who) return html(res, HEAD("כניסה לאימון") + `<div class="card"><h1>${esc(sessTitle(s))}</h1><p class="mut">הקישור אישי. כניסה עם חשבון Google שאיתו שריינת.</p></div>` + signIn("") + FOOT), true;
      if (who.email !== email) return html(res, linkPage("הקישור הזה אישי", [`הוא שייך לחשבון אחר. אתה מחובר כ-${ISO(who.email)}.`, '<a href="/my">האימונים שלי</a>']), 403), true;
      if (!isOpen(s)) return html(res, linkPage("האימון בוטל", ["האימון חזר לכרטיסייה שלך.", '<a href="/my">לאימונים אחרים</a>'])), true;
      if (!live(s).some((b) => b.email === email)) return html(res, linkPage("אין לך שריון באימון הזה", ['<a href="/book/' + s.id + '">לדף האימון</a>']), 403), true;
      const t = now();
      if (t < s.start - OPEN_BEFORE) return html(res, linkPage("החדר עוד לא נפתח", [`${esc(sessTitle(s))}, ${esc(whenTxt(s.start))}.`, `הקישור נפתח ב-${ISO(hm(s.start - OPEN_BEFORE))}.`])), true;
      if (t > endOf(s)) return html(res, linkPage("האימון הסתיים", ['<a href="/my">האימונים שלי</a>'])), true;
      const code = (D.accts()[s.coach] || {}).roomCode;
      res.writeHead(302, { Location: "/?join=" + encodeURIComponent(code || ""), "Cache-Control": "no-store" }); res.end(); return true;
    }
    if (p === "/coach/sessions") { let co = coachOf(req); const ad = D.isAdmin(req);
      if (ad) { const a = D.accts()[String(url.searchParams.get("coach") || "")]; if (a) co = { user: a.user, name: a.name, roomCode: a.roomCode }; }
      return html(res, coachPage(co, ad)), true; }

    // student actions
    if (p === "/api/book/me" && req.method === "GET") { const who = me(req); return who ? send(200, mineView(who, base)) : send(401, { ok: false, error: "צריך להתחבר עם Google" }); }
    if ((p === "/api/book" || p === "/api/book/cancel" || p === "/api/book/accept") && req.method === "POST") {
      if (D.limited(req, "book", 30, 60000)) return send(429, { ok: false, error: "יותר מדי ניסיונות, נסו שוב בעוד דקה" });
      const who = me(req); if (!who) return send(401, { ok: false, error: "צריך להתחבר עם Google" });
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      const s = DB.sessions[String(b.id || "")]; if (!s) return send(404, { ok: false, error: "האימון לא נמצא" });
      if (b.phone && String(b.phone).replace(/[^0-9]/g, "").length >= 9) DB.phones[who.email] = String(b.phone).replace(/[^0-9+]/g, "").slice(0, 16);
      let r;
      if (p === "/api/book") { r = book(s, who); if (r.ok) r.msg = r.waitlist ? `נכנסת לרשימת ההמתנה (מקום ${r.place})` : "המקום שלך שמור"; }
      else if (p === "/api/book/accept") { r = accept(s, who); if (r.ok) r.msg = "המקום שלך שמור"; }
      else { r = await cancel(s, who, base); if (r.ok) r.msg = r.refunded ? "השריון בוטל והאימון חזר לכרטיסייה" : "יצאת מרשימת ההמתנה"; }
      try { await saveNow(); } catch (e) { return send(500, { ok: false, error: "שמירה נכשלה" }); }
      // a seat taken from the card (or from a waitlist offer): the same confirmation mail as a seat booked by payment
      if (r.ok && (r.booked || p === "/api/book/accept")) notify(who, "booked", "נרשמת לאימון", [`המקום שלך שמור: <b>${esc(sessTitle(s))}</b>, ${esc(whenTxt(s.start))}.`, `אימון אחד ירד מהכרטיסייה של רמת ${LV[r.clv || s.level]}. אפשר לבטל עד ${ISO(hm(deadline(s)))} ביום האימון, והאימון חוזר לכרטיסייה.`, "ביום האימון תקבל תזכורת עם קישור אישי לחדר."], ["האימונים שלי", `${base}/my`], null, null, { sid: s.id, until: s.start }).catch(() => {});
      return send(r.ok ? 200 : 409, r);
    }
    // coach actions
    if (p === "/api/coach/sessions" && req.method === "GET") { const co = coachOf(req), ad = D.isAdmin(req); if (!co && !ad) return send(403, { ok: false }); return send(200, { ok: true, sessions: coachView(co || { user: "" }, ad && !co) }); }
    // who is acting: the coach, or the admin choosing a coach
    const actor = (b) => { let co = coachOf(req); const ad = D.isAdmin(req); if (!co && !ad) return null;
      if (ad && b && b.coach) { const a = D.accts()[String(b.coach)]; if (!a) return { err: "מאמן לא קיים" }; co = { user: a.user, name: a.name, roomCode: a.roomCode }; }
      return co ? co : { err: "בחר מאמן" }; };
    if (p === "/api/coach/sessions" && req.method === "POST") {
      const b = await D.jsonBody(req, res, 8000); if (!b) return true;
      const co = actor(b); if (!co) return send(403, { ok: false, error: "למאמנים בלבד" }); if (co.err) return send(400, { ok: false, error: co.err });
      // one day (date) or several days picked on the calendar (dates)
      const dates = (Array.isArray(b.dates) ? b.dates : [b.date]).map(String).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 62), tm = /^(\d{2}):(\d{2})$/.exec(String(b.time || ""));
      if (!dates.length || !tm) return send(400, { ok: false, error: "תאריך ושעה" });
      const level = +b.level, dur = Math.round(+b.dur || 120), weeks = Math.min(12, Math.max(1, Math.round(+b.weeks || 1)));
      if (!(level >= 1 && level <= 3) || !(dur >= 30 && dur <= 300)) return send(400, { ok: false, error: "רמה או משך לא תקינים" });
      const title = cleanTitle(b.title), topic = topicIn(b.topic), one = dates.length === 1 && weeks === 1;
      const made = [], skipped = [];
      for (const ds of dates) {
        const dm = ds.split("-").map(Number), series = weeks > 1 ? crypto.randomBytes(4).toString("hex") : null;
        for (let k = 0; k < weeks; k++) {
          const dd = new Date(Date.UTC(dm[0], dm[1] - 1, dm[2] + 7 * k)), start = localToMs(dd.getUTCFullYear(), dd.getUTCMonth() + 1, dd.getUTCDate(), +tm[1], +tm[2]);
          const r = tryCreate(co, { level, start, dur, title, topic, series });
          if (r.s) made.push(r.s); else { if (one) return send(r.past ? 400 : 409, { ok: false, error: r.past ? "האימון צריך להתחיל לפחות שעה מעכשיו" : `יש כבר אימון באותה שעה: ${whenTxt(r.clash.start)}` }); skipped.push(whenTxt(start) + (r.past ? " (עבר)" : " (תפוס)")); }
        }
      }
      if (!made.length) return send(409, { ok: false, error: "לא נוצר אף אימון: " + skipped.slice(0, 5).join(", ") });
      try { await saveNow(); } catch { return send(500, { ok: false, error: "שמירה נכשלה" }); }
      return send(200, { ok: true, created: made.map(pub), skipped, msg: (made.length > 1 ? `נוצרו ${made.length} אימונים` : "האימון נוצר") + (skipped.length === 1 ? `. דילגתי על מועד אחד שתפוס או שעבר: ${skipped[0]}` : skipped.length ? `. דילגתי על ${skipped.length} מועדים תפוסים או שעברו` : "") });
    }
    // a weekly template per coach: days + times + level; "fill" creates it for the coming weeks
    if (p === "/api/coach/template" && req.method === "POST") {
      const b = await D.jsonBody(req, res, 8000); if (!b) return true;
      const co = actor(b); if (!co) return send(403, { ok: false, error: "למאמנים בלבד" }); if (co.err) return send(400, { ok: false, error: co.err });
      const rows = (Array.isArray(b.rows) ? b.rows : []).slice(0, 30).map((r) => ({ wd: Math.round(+r.wd), time: String(r.time || ""), level: Math.round(+r.level), dur: Math.round(+r.dur || 120), title: cleanTitle(r.title), topic: topicIn(r.topic) }))
        .filter((r) => r.wd >= 0 && r.wd <= 6 && /^\d{2}:\d{2}$/.test(r.time) && r.level >= 1 && r.level <= 3 && r.dur >= 30 && r.dur <= 300);
      DB.templates[co.user] = rows; try { await saveNow(); } catch { return send(500, { ok: false, error: "שמירה נכשלה" }); }
      return send(200, { ok: true, rows, msg: rows.length ? `התבנית נשמרה (${rows.length} אימונים בשבוע)` : "התבנית נמחקה" });
    }
    if (p === "/api/coach/sessions/fill" && req.method === "POST") {
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      const co = actor(b); if (!co) return send(403, { ok: false, error: "למאמנים בלבד" }); if (co.err) return send(400, { ok: false, error: co.err });
      const rows = DB.templates[co.user] || []; if (!rows.length) return send(400, { ok: false, error: "עוד אין תבנית שבועית. בונים אותה למטה ושומרים." });
      const weeks = Math.min(12, Math.max(1, Math.round(+b.weeks || 2))), p0 = tzParts(now()), made = [], skipped = [];
      for (let k = 0; k < weeks * 7; k++) {
        const dd = new Date(Date.UTC(p0.y, p0.m - 1, p0.d + k)), wd = dd.getUTCDay();
        for (const r of rows.filter((x) => x.wd === wd)) {
          const [hh, mm] = r.time.split(":").map(Number), start = localToMs(dd.getUTCFullYear(), dd.getUTCMonth() + 1, dd.getUTCDate(), hh, mm);
          if (Object.values(DB.sessions).some((x) => x.coach === co.user && x.start === start && x.status !== "cancelled")) continue; // already there from an earlier fill
          const t = tryCreate(co, { level: r.level, start, dur: r.dur, title: r.title, topic: r.topic, series: null });
          if (t.s) made.push(t.s); else if (!t.past) skipped.push(whenTxt(start));
        }
      }
      try { await saveNow(); } catch { return send(500, { ok: false, error: "שמירה נכשלה" }); }
      return send(200, { ok: true, created: made.map(pub), skipped, msg: made.length ? `נוצרו ${made.length} אימונים מהתבנית` + (skipped.length ? `, ${skipped.length} מועדים תפוסים דולגו` : "") : "הלוח כבר מלא לפי התבנית בתקופה הזו" });
    }
    // copy the coach's last 2 weeks of sessions 2 weeks forward (same days, times, levels and names)
    if (p === "/api/coach/sessions/copy" && req.method === "POST") {
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      const co = actor(b); if (!co) return send(403, { ok: false, error: "למאמנים בלבד" }); if (co.err) return send(400, { ok: false, error: co.err });
      const mine = Object.values(DB.sessions).filter((x) => x.coach === co.user && x.status !== "cancelled").sort((a, c) => a.start - c.start);
      if (!mine.length) return send(400, { ok: false, error: "עוד אין אימונים להעתיק" });
      const last = mine[mine.length - 1].start, from = last - 14 * DAY + HOUR, made = [], skipped = [];
      for (const x of mine.filter((y) => y.start >= from)) {
        const q = tzParts(x.start), dd = new Date(Date.UTC(q.y, q.m - 1, q.d + 14)), start = localToMs(dd.getUTCFullYear(), dd.getUTCMonth() + 1, dd.getUTCDate(), q.h, q.mi);
        const t = tryCreate(co, { level: x.level, start, dur: x.dur, title: x.title, topic: x.topic, series: null });
        if (t.s) made.push(t.s); else skipped.push(whenTxt(start));
      }
      try { await saveNow(); } catch { return send(500, { ok: false, error: "שמירה נכשלה" }); }
      return send(made.length ? 200 : 409, { ok: !!made.length, created: made.map(pub), error: made.length ? undefined : "השבועיים הבאים כבר תפוסים", msg: `הועתקו ${made.length} אימונים לשבועיים הבאים` + (skipped.length ? `, ${skipped.length} דולגו` : "") });
    }
    // the coach's e-mail for the morning summary of the day's sessions
    if (p === "/api/coach/mail" && req.method === "POST") {
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      const co = actor(b); if (!co) return send(403, { ok: false, error: "למאמנים בלבד" }); if (co.err) return send(400, { ok: false, error: co.err });
      const em = lowMail(b.email); if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return send(400, { ok: false, error: "מייל לא תקין" });
      if (em) DB.coachMail[co.user] = em; else delete DB.coachMail[co.user];
      try { await saveNow(); } catch { return send(500, { ok: false, error: "שמירה נכשלה" }); }
      return send(200, { ok: true, msg: em ? "נשמר. סיכום הבוקר יישלח לכתובת הזו" : "סיכום הבוקר כבוי" });
    }
    // the admin center: load (or take back) punch-card sessions by hand - a bank transfer, a gift, a correction
    if (p === "/api/book/admin/credit" && req.method === "POST") {
      if (!D.isAdmin(req)) return send(403, { ok: false });
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      const email = lowMail(b.email), lv = Math.round(+b.level), n = Math.round(+b.n);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 120) return send(400, { ok: false, error: "מייל לא תקין" });
      if (![1, 2, 3].includes(lv)) return send(400, { ok: false, error: "רמה לא תקינה" });
      if (!n || Math.abs(n) > 50) return send(400, { ok: false, error: "מספר אימונים בין 1 ל-50 (או מינוס להורדה)" });
      if (n < 0 && (card(email)[lv] || 0) < -n) return send(400, { ok: false, error: `יש רק ${card(email)[lv] || 0} אימונים ברמה הזו` });
      const adays = b.days === "" || b.days == null ? null : Math.max(0, Math.min(800, Math.round(+b.days || 0))), aexp = !(n > 0) ? null : adays === null ? packEnd(n) : adays ? daysOn(now(), adays) : null;
      const before = card(email)[lv] || 0;
      credit(email, lv, n, "admin", String(b.note || "").slice(0, 120) || null, aexp);
      if (D.log) D.log({ what: "credit", email, from: { n: before, lv }, to: { n: before + n, lv, add: n, exp: aexp || undefined }, why: String(b.note || "").slice(0, 120) });
      const opened = n > 0 ? (D.buyNote ? D.buyNote(email, true).join(" ") : "") : D.onBack ? await D.onBack(email) : ""; // what it opened, or closed
      try { await saveNow(); } catch (e) { return send(500, { ok: false, error: "השמירה נכשלה" }); }
      const c = card(email);
      return send(200, { ok: true, card: { 1: c[1] || 0, 2: c[2] || 0, 3: c[3] || 0 }, exp: aexp, msg: `${n > 0 ? "נטענו" : "הורדו"} ${Math.abs(n)} אימונים ברמת ${LV[lv]}${n > 0 ? (aexp ? `, בתוקף עד ${dmy(aexp)}` : ", בלי תאריך תפוגה") : ""}. יתרה ברמה הזו: ${c[lv] || 0}${opened ? ". " + opened : ""}` });
    }
    if (p === "/api/coach/sessions/topic" && req.method === "POST") {
      const co = coachOf(req), ad = D.isAdmin(req); if (!co && !ad) return send(403, { ok: false });
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      const s = DB.sessions[String(b.id || "")]; if (!s || (!ad && s.coach !== co.user)) return send(404, { ok: false, error: "האימון לא נמצא" });
      s.topic = topicIn(b.topic); try { await saveNow(); } catch { return send(500, { ok: false, error: "שמירה נכשלה" }); }
      const tp = topicOf(s); return send(200, { ok: true, topic: tp ? { id: tp.id, title: tp.title } : null, msg: tp ? "הנושא נשמר: " + tp.title : "האימון בלי נושא" });
    }
    if (p === "/api/coach/sessions/cancel" && req.method === "POST") {
      const co = coachOf(req), ad = D.isAdmin(req); if (!co && !ad) return send(403, { ok: false });
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      const s = DB.sessions[String(b.id || "")]; if (!s || (!ad && s.coach !== co.user)) return send(404, { ok: false, error: "האימון לא נמצא" });
      const list = b.series && s.series ? Object.values(DB.sessions).filter((x) => x.series === s.series && x.start >= s.start && isOpen(x)) : [s];
      for (const x of list) if (isOpen(x) && x.start > now()) await cancelSession(x, "coach", base);
      try { await saveNow(); } catch {}
      return send(200, { ok: true, msg: list.length > 1 ? `בוטלו ${list.length} אימונים` : "האימון בוטל" });
    }
    // tests only (BOOK_TEST=1 and admin): move the clock and run the scheduler
    if (TEST && p === "/api/booktest/clock" && req.method === "POST" && D.isAdmin(req)) {
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      if (b.set != null) clockOff = +b.set - Date.now(); if (b.add) clockOff += +b.add;
      await tick(base); return send(200, { ok: true, now: now(), outbox: OUTBOX.slice(-40), cards: DB.cards });
    }
    return false;
  }
  const cardsOf = (email) => { const c = DB.cards[lowMail(email)]; return c ? { 1: c[1] || 0, 2: c[2] || 0, 3: c[3] || 0 } : null; };
  /* the highest level with a valid punch card: sessions left on a lot that has not expired, or a session booked with a card of
     that level (from 7 days ago on: the week its homework is open). 0 = none. Topic homework in the lab opens by it. */
  function cardLevel(email) {
    const em = lowMail(email); if (!em) return 0;
    const t = now(), c = DB.cards[em]; let lv = 0;
    const lots = c ? (Array.isArray(c.lots) ? c.lots : [1, 2, 3].filter((l) => c[l] > 0).map((l) => ({ lv: l, n: c[l], exp: null }))) : [];
    for (const x of lots) if (x.n > 0 && (x.exp == null || x.exp > t) && x.lv > lv) lv = x.lv;
    for (const s of Object.values(DB.sessions)) if (s.status !== "cancelled" && s.start > t - 7 * DAY) for (const b of s.bk) if (b.status === "booked" && lowMail(b.email) === em) lv = Math.max(lv, b.clv || s.level);
    return lv;
  }
  // the next open session a level sits in (for the mail after a session), with its booking page
  function nextOpen(lv, base) {
    const t = now(), s = Object.values(DB.sessions).filter((x) => isOpen(x) && x.start > t + BOOK_CLOSE && (!lv || sitsIn(lv).includes(x.level)) && seatsLeft(x) > 0).sort((a, b) => a.start - b.start)[0];
    return s ? { ts: s.start, lv: s.level, title: sessTitle(s), url: `${D.publicUrl || base || lastBase}/book/${s.id}` } : null;
  }
  // the admin center: sessions ahead (and the last day), punch-card balances, payment hook state
  function adminData() {
    const t = now();
    const sessions = Object.values(DB.sessions).filter((s) => endOf(s) > t - DAY && s.start < t + 35 * DAY).sort((a, b) => a.start - b.start).map((s) => ({
      id: s.id, level: s.level, coach: cName(s), coachUser: s.coach, title: s.title || "אימון " + LV[s.level], start: s.start, when: whenTxt(s.start), status: s.status,
      booked: live(s).length, min: s.min, max: s.max, wait: waiting(s).length, players: live(s).map((b) => seatName(s, b)), waitlist: waiting(s).map((w) => seatName(s, w)), past: endOf(s) < t }));
    const names = {}; for (const x of Object.values(DB.sessions)) for (const y of x.bk.concat(x.wl)) if (y.email && y.name) names[y.email] = y.name;
    for (const pl of Object.values(D.players())) if (pl.google) names[lowMail(pl.google)] = pl.name;
    const cards = Object.entries(DB.cards).map(([email, c]) => ({ email, name: names[email] || "", c: { 1: c[1] || 0, 2: c[2] || 0, 3: c[3] || 0 } })).filter((x) => x.c[1] || x.c[2] || x.c[3]).sort((a, b) => (b.c[1] + b.c[2] + b.c[3]) - (a.c[1] + a.c[2] + a.c[3]));
    const tot = { 1: 0, 2: 0, 3: 0 }; for (const x of cards) for (const l of [1, 2, 3]) tot[l] += x.c[l];
    const txns = Object.values(DB.txns || {}); const lastPay = txns.reduce((m, x) => Math.max(m, x.t || 0), 0);
    return { sessions, cards, cardTotals: tot, pay: { on: !!PAY_SECRET, urls: [1, 2, 3].filter((l) => PAY_URL[l]).length, txns: txns.length, last: lastPay || 0 }, templates: Object.keys(DB.templates || {}).length };
  }
  // the coach home in /lab: a coach's sessions and who booked them, and a note to a student (homework)
  function coachBooked(user) { const out = []; for (const s of Object.values(DB.sessions)) if ((!user || s.coach === user) && s.status !== "cancelled") for (const b of s.bk) if (b.status === "booked" && b.user) out.push({ user: b.user, id: s.id, title: s.title || "אימון " + LV[s.level], when: whenTxt(s.start), start: s.start }); return out; }
  function coachSessions(user) {
    const t = now();
    return Object.values(DB.sessions).filter((s) => (!user || s.coach === user) && s.status !== "cancelled" && endOf(s) > t - 21 * DAY && s.start < t + 14 * DAY).sort((a, b) => b.start - a.start).slice(0, 30)
      .map((s) => ({ id: s.id, title: s.title || "אימון " + LV[s.level], level: s.level, topic: topicOf(s) ? s.topic : 0, when: whenTxt(s.start), start: s.start, past: endOf(s) < t, coach: cName(s), players: live(s).filter((b) => b.user).map((b) => ({ uid: "p:" + b.user, name: b.name })) }));
  }
  const notifyStudent = (to, subject, lines, btn, waText, o) => notify(to, "hw", subject, lines, btn, waText, "ההודעה נשלחה כי המאמן שלך ב-OUTPLAY שלח לך תרגול.", o);
  // the student home on the main screen: the same data as /my (sessions, card, open sessions at the level)
  const homeOf = (req) => { const w = me(req); return w ? mineView(w, D.baseUrl(req)) : null; };
  // bought live sessions at least once (paid through the hook or loaded by hand)
  const bought = (email) => { const em = lowMail(email), L = loadsOf(em); return !!em && (L.length ? L.some((x) => x.left > 0) : Object.values(DB.txns || {}).some((x) => x.email === em && x.n > 0)); };
  // purchases of an e-mail (paid, or loaded by hand), and how much of each is left after what the admin took back by hand:
  // a minus takes the newest loads of its level first
  function loadsOf(email) {
    const em = lowMail(email), L = [];
    if (em) for (const x of DB.ledger || []) {
      if (x.email !== em) continue;
      if (x.n > 0 && (x.why === "pay" || x.why === "admin")) L.push({ t: x.t, n: x.n, lv: x.lv, why: x.why, left: x.n });
      else if (x.n < 0 && x.why === "admin") { let k = -x.n; for (let i = L.length - 1; i >= 0 && k > 0; i--) if (L[i].lv === x.lv) { const q = Math.min(k, L[i].left); L[i].left -= q; k -= q; } }
    }
    return L;
  }
  // the purchases that stand, and those the admin took back whole: what they open and close is decided in server.js (applyBuy, undoBuys)
  const buys = (email) => loadsOf(email).filter((x) => x.left > 0).map(({ t, n, lv, why }) => ({ t, n, lv, why }));
  const buysOut = (email) => loadsOf(email).filter((x) => !x.left).map(({ t, n, lv, why }) => ({ t, n, lv, why }));
  // the gift for the first students from the group link: one practice session (it opens no trial), and a mail on how to book
  async function gift(email, user, name, lv) {
    const em = lowMail(email), exp = packEnd(1), base = D.publicUrl || lastBase || "";
    credit(em, lv, 1, "gift", null, exp); await saveNow();
    notify({ email: em, user }, "gift", "אימון מתנה מחכה לך", [`נטען לכרטיסייה שלך אימון אחד מתנה, ברמת ${LV[lv]}.${sitsIn(lv).length > 1 ? ` אפשר להשתמש בו גם באימון של ${LV[sitsIn(lv)[1]]}.` : ""}`,
      "כדי לשריין מקום נכנסים לעמוד האימונים, בוחרים מועד ולוחצים על שריון. המקום נשמר מיד, והאימון יורד מהכרטיסייה.",
      "ביום האימון תקבל תזכורת עם קישור אישי לחדר. הכניסה עם חשבון Google של המייל הזה."], ["לשריון אימון", `${base}/sessions/${LVKEY[lv]}`], null, "ההודעה נשלחה כי הצטרפת ל-OUTPLAY מהקבוצה.", { lv }).catch(() => {});
  }
  // the admin took the gift back: the session leaves the card if it was not used yet
  function giftUndo(email, lv) { const c = DB.cards[lowMail(email)]; if (!c || (card(email)[lv] || 0) < 1) return false; credit(email, lv, -1, "gift-undo"); saveSoon(); return true; }
  // one student's card for the admin center: balance, open lots and their expiry, history, sessions
  function cardView(email) {
    const em = lowMail(email), c = DB.cards[em] ? card(em) : null, t = now();
    const lots = c ? c.lots.filter((x) => x.n > 0 && (x.exp == null || x.exp > t)).sort(lotOrder).map((x) => ({ lv: x.lv, n: x.n, exp: x.exp })) : [];
    const ledger = (DB.ledger || []).filter((x) => x.email === em).slice(-80).reverse().map((x) => ({ t: x.t, lv: x.lv, n: x.n, why: x.why, ref: x.ref || null, exp: x.exp || null }));
    const sessions = []; let name = "";
    for (const s of Object.values(DB.sessions)) {
      const b = s.bk.find((x) => x.email === em) || null, w = s.wl.find((x) => x.email === em) || null; if (!b && !w) continue;
      if (!name) name = (b || w).name || "";
      sessions.push({ id: s.id, title: s.title || "אימון " + LV[s.level], coach: cName(s), level: s.level, when: whenTxt(s.start), start: s.start, status: s.status, mine: b ? b.status : "wl-" + w.status });
    }
    sessions.sort((x, y) => y.start - x.start);
    return { cards: c ? { 1: c[1] || 0, 2: c[2] || 0, 3: c[3] || 0 } : { 1: 0, 2: 0, 3: 0 }, lots, ledger, sessions: sessions.slice(0, 40), phone: DB.phones[em] || "", name };
  }
  // the minimum changed in the admin center: open sessions that were not checked yet take it
  function applyMin() { const m = minPlayers(); let ch = 0; for (const s of Object.values(DB.sessions)) if (s && s.status === "open" && !(s.flags && s.flags.checked) && s.min !== m) { s.min = m; ch++; } if (ch) saveSoon(); return ch; }
  return { ready: READY, now, mailOf, bought, buys, buysOut, gift, giftUndo, cardView, applyMin, cardMonths, minPlayers, phone: (e) => DB.phones[lowMail(e)] || "", handle, homeOf, cors, siteOrigins: () => SITE_ORIGINS.slice(), seatGate, signupOk, tick, cardsOf, cardLevel, sitsIn, inLevels, nextOpen, adminData, coachBooked, coachSessions, notifyStudent, _db: () => DB };
};
