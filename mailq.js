"use strict";
/* OUTPLAY - mails that could not leave.
   A mail that fails is not lost: it is kept (in memory and in the store) and goes out by itself once the mail works again.
   - A failure of the service itself (the login is refused, a sending limit, no connection) stops every mail: they wait, one try is
     made from time to time, and the first success sends everything that waited, one after the other.
   - An address the service refuses is not tried again. It is listed in the admin center.
   - A notice is sent late only while it is still true (build() returns null when it is not), and never after its "until".
   Used by server.js (welcome mail, internal notices) and booking.js (sessions, card, gift, homework). The summary mails keep their
   own list in server.js, because they are built from the summary at the last moment, and wait on the same stop (open(), waitMs()).
   No address is ever written to the log. */
const crypto = require("crypto");

module.exports = function makeMailQ(D) {
  /* D: on()            the mail is configured
        send(msg)       one real try of { to, subject, html, att } -> { ok, error, why }  (server.js sendMail: it calls after())
        check()         the login alone -> { ok, error }, or null when there is nothing to check
        build(x, late)  the mail of a kept notice, or null when it is not true any more
        sent(x)         a kept notice left
        free()          the mail works again (the summary mails go out)
        now()           the clock the notices use
        get(key), set(key, value), loadUntilOk(name, fn), retryMs */
  const KEY = "outplay_outq", RETRY = D.retryMs, DAY = 86400000, GAP = 250, MAX = 500;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ALL = new Set(["login", "limit", "net"]); // reasons that stop every mail
  let chk = null; const check = () => (D.check ? chk || (chk = D.check().finally(() => { chk = null; })) : Promise.resolve(null)); // several failures at once share one check

  // why a mail did not leave, from the service's own answer
  function whyOf(error) {
    const e = String(error || ""), c = (/\bSMTP (\d{3})/.exec(e) || [])[1] || "", r = +((/^Resend (\d{3})/.exec(e) || [])[1] || 0);
    if (r) return r === 401 || r === 403 ? "login" : r === 429 ? "limit" : r >= 500 ? "net" : "to";
    if (/^53[0458]$/.test(c) || /username and password|badcredentials/i.test(e)) return "login";
    if (c === "421" || c === "454" || /\b5\.4\.5\b|daily (user )?sending|too many/i.test(e)) return "limit";
    if (c[0] === "4") return "once"; // this mail, later
    if (c[0] === "5") return "to"; // this address (or this mail) is refused
    return "net"; // no answer: refused, closed, timed out
  }
  const WHY = {
    login: "שירות המייל לא מקבל את הסיסמה של תיבת השליחה",
    limit: "שירות המייל הגביל את השליחה לזמן מה",
    net: "אין כרגע חיבור לשירות המייל",
    to: "שירות המייל סירב לשלוח לכתובת הזו",
    once: "שירות המייל דחה את המייל לזמן מה",
    late: "עבר הזמן שלו לפני שהמיילים חזרו לעבוד",
  };
  // what to do about it, for the admin center
  const FIX = { login: "צריך ליצור סיסמת אפליקציה חדשה בחשבון Gmail של OUTPLAY ולעדכן אותה ב-⁠Render בשדה SMTP_PASS. אחרי העדכון הכל יוצא לבד.", limit: "אין מה לעשות. ננסה שוב לבד.", net: "אין מה לעשות. ננסה שוב לבד." };

  const ST = { since: 0, why: "", probe: 0, ok: 0 }; // since: when the mails stopped (0 = they work), probe: the next try, ok: the last mail that left
  let Q = [], DEAD = [], own = false, T = null, busy = null, chain = Promise.resolve();
  const mine = new Set(); // kept by this server (not read from the store)

  const open = () => !ST.since || Date.now() >= ST.probe; // a mail may be tried now
  const stopped = () => !!ST.since;
  const waitMs = () => Math.max(1000, ST.probe - Date.now()) + 500 + Math.floor(Math.random() * 1500);

  /* ---------- the store. In a deploy the server from before still runs for a while with the same list: until it is surely gone
     this server only adds what it kept itself, and sends nothing from the list. Then it takes the list over. ---------- */
  async function read() { const v = await D.get(KEY); let s = null; try { s = v ? JSON.parse(v) : null; } catch {} s = s && typeof s === "object" ? s : {}; return { q: Array.isArray(s.q) ? s.q.filter((x) => x && x.id && x.to) : [], dead: Array.isArray(s.dead) ? s.dead : [], st: s.st || {} }; }
  async function write() {
    let q = Q, dead = DEAD;
    if (!own) { const s = await read(), has = new Set(s.q.map((x) => x.id)); q = s.q.concat(Q.filter((x) => mine.has(x.id) && !has.has(x.id))); dead = s.dead.concat(DEAD.filter((x) => !s.dead.some((y) => y.id === x.id))).slice(-60); }
    await D.set(KEY, JSON.stringify({ v: 1, q, dead, st: { since: ST.since, why: ST.why } }));
  }
  function save() { chain = chain.then(write).catch((e) => console.error("mail queue save failed:", e.message)); return chain; }

  /* ---------- does the mail work ---------- */
  function stop(why) {
    const t = Date.now(), first = !ST.since;
    if (first) ST.since = t;
    ST.why = why; ST.probe = t + (why === "net" ? Math.max(1000, RETRY / 5) : RETRY * 3); // a new password always comes with a new start, so a refused login is not tried often
    if (first) console.error("mail: stopped (" + why + "). Mails are kept and go out once it works again");
    save(); arm();
  }
  function free() {
    if (!ST.since) return;
    ST.since = 0; ST.why = ""; ST.probe = 0; for (const x of Q) x.next = 0;
    console.log("mail: working again, " + Q.length + " kept notices go out");
    save(); try { D.free(); } catch (e) { console.error("mail queue", e.message); }
    if (own) setTimeout(() => run(), 50); // not while the caller's own mail is still being counted
  }
  // every real try reports here. A lost connection stops all the mails only if the login does not work either: one big mail that
  // timed out does not hold the others
  async function after(r) {
    if (r.ok) { ST.ok = Date.now(); free(); return r; }
    let why = whyOf(r.error);
    if (why === "net") { const c = await check(); if (c && c.ok) { why = "once"; free(); } else if (c) { const w = whyOf(c.error); if (ALL.has(w)) why = w; } }
    if (ALL.has(why)) stop(why); else free(); // the service answered about this mail only: it works
    return Object.assign({}, r, { why });
  }

  /* ---------- notices ---------- */
  const keyOf = (x) => [x.kind, x.sid || "", x.ref || "", String(x.to).toLowerCase()].join("|");
  const slim = (x, why) => ({ id: x.id, to: x.to, user: x.user || "", kind: x.kind, subject: x.subject || "", at: x.at, end: Date.now(), why });
  function dead(x, why) { if (!DEAD.some((y) => y.id === x.id)) DEAD.push(slim(x, why)); const from = Date.now() - 30 * DAY; DEAD = DEAD.filter((y) => y.end > from).slice(-60); }
  function keep(x, tries) {
    const k = keyOf(x), was = Q.find((y) => keyOf(y) === k); // the same notice waits already: the new one takes its place
    const y = Object.assign({}, x, { id: crypto.randomBytes(6).toString("hex"), at: (was && was.at) || Date.now(), tries: tries || 0, next: Date.now() + (tries ? RETRY : 0) });
    if (was) Q = Q.filter((z) => z !== was);
    Q.push(y); mine.add(y.id); if (Q.length > MAX) dead(Q.shift(), "late");
    save(); arm(); return y;
  }
  // a notice: now, or kept until the mail works. x: { to, user, kind, subject, until, sid (a session), ref (what makes it one of a kind), and what build() needs }
  async function post(x) {
    if (!D.on() || !x || !x.to) return { ok: false };
    let tries = 0;
    if (open()) {
      const m = D.build(x, false); if (!m) return { ok: false };
      const r = await D.send(m); tries = 1;
      if (r.ok) { try { D.sent(x); } catch (e) { console.error("mail queue", e.message); } return { ok: true }; }
      if (r.why === "to") { dead(Object.assign({ id: crypto.randomBytes(6).toString("hex"), at: Date.now() }, x), "to"); save(); return { ok: false, why: "to" }; }
    }
    keep(x, tries); return { ok: false, kept: true, why: ST.why || "once" };
  }
  // what waited too long is not sent any more (a reminder of a session that began)
  function prune() {
    const t = D.now(), old = Q.filter((x) => x.until && t > x.until); if (!old.length) return;
    Q = Q.filter((x) => !old.includes(x)); for (const x of old) dead(x, "late"); save();
  }
  function drop(fn) { const n = Q.length; Q = Q.filter((x) => !fn(x)); if (Q.length !== n) save(); return n - Q.length; }

  async function one(x) {
    const m = D.build(x, true);
    if (!m) { drop((y) => y === x); return; }
    const r = await D.send(m);
    if (r.ok) { Q = Q.filter((y) => y !== x); try { D.sent(x); } catch (e) { console.error("mail queue", e.message); } save(); return; }
    x.tries = (x.tries || 0) + 1; x.next = Date.now() + RETRY;
    if (r.why === "to" || (r.why === "once" && x.tries >= 5)) { Q = Q.filter((y) => y !== x); dead(x, r.why); }
    save();
  }
  function arm() {
    if (T) { clearTimeout(T); T = null; }
    if (!own || !D.on() || (!Q.length && !ST.since)) return;
    let at = Infinity; for (const x of Q) at = Math.min(at, x.next || 0);
    if (ST.since) at = ST.probe || Math.max(at, Date.now() + RETRY); // no probe set: the next mail that comes is the test
    if (at === Infinity) return;
    T = setTimeout(() => { T = null; run(); }, Math.max(200, Math.min(at - Date.now(), 6 * 3600000))); if (T.unref) T.unref();
  }
  // the waiting notices, one after the other. While the mails are stopped: first a check that they work. asked: the admin's button
  function run(asked) {
    if (busy) return asked ? busy.then(() => run(true)) : busy;
    busy = (async () => {
      prune();
      if (ST.since) {
        if (!asked && Date.now() < ST.probe) return;
        const c = ST.why !== "limit" ? ((ST.probe = Date.now() + 60000), await check()) : null; // closed while the login is checked
        if (c && !c.ok) { const w = whyOf(c.error); stop(ALL.has(w) ? w : "net"); return; }
        if (c) free(); else ST.probe = 0; // nothing to check alone: the next mail is the test
      }
      if (asked) for (const x of Q) x.next = 0;
      for (let n = 0; n < MAX && own && open(); n++) {
        prune(); const t = Date.now(), x = Q.find((y) => !(y.next > t)); if (!x) break;
        await one(x); await sleep(GAP);
      }
    })().catch((e) => console.error("mail queue:", e.message)).finally(() => { busy = null; arm(); });
    return busy;
  }

  // at the start: the login is checked at once (a wrong password shows in the admin center before the first mail), the list is read
  // for the admin center, and taken over a little later
  async function start(ready) {
    if (!D.on()) return;
    const first = (async () => { const c = await check(); if (c && !c.ok) { const w = whyOf(c.error); stop(ALL.has(w) ? w : "net"); } else if (c) console.log("mail: the login works"); })().catch(() => {});
    await D.loadUntilOk("mail queue", async () => { const s = await read(); for (const x of s.q) if (!Q.some((y) => y.id === x.id)) Q.push(x); for (const x of s.dead) if (!DEAD.some((y) => y.id === x.id)) DEAD.push(x); if (Q.length) console.log("mail queue: " + Q.length + " notices waiting"); await first; if (ST.since && s.st.since > 0 && s.st.since < ST.since) ST.since = s.st.since; });
    await sleep(Math.min(150000, RETRY / 2));
    await D.loadUntilOk("mail queue", async () => {
      const s = await read(), has = new Set(s.q.map((x) => x.id));
      Q = Q.filter((x) => mine.has(x.id) || has.has(x.id)); for (const x of s.q) if (!Q.some((y) => y.id === x.id)) Q.push(x); // sent by the server from before = not in its list any more
      const last = new Map(); for (const x of Q) { const k = keyOf(x), y = last.get(k); if (!y || mine.has(x.id)) last.set(k, x); } // one of each kind: the one this server kept
      Q = [...last.values()].sort((a, b) => (a.at || 0) - (b.at || 0)); own = true;
    });
    save(); try { if (ready) await ready(); } catch (e) { console.error("mail queue", e.message); }
    arm(); run();
  }
  // the admin's button: try now. Answers once the login is known and the notices had their try
  async function retry() { if (!D.on()) return view(); await Promise.race([run(true), sleep(25000)]); return view(); }

  function view() {
    const out = (x) => ({ id: x.id, to: x.to, user: x.user || "", kind: x.kind, subject: x.subject || "", at: x.at || 0, end: x.end || 0, why: x.why ? WHY[x.why] || "" : "" });
    return { on: !!D.on(), stopped: stopped(), since: ST.since, why: ST.why, whyHe: WHY[ST.why] || "", fix: (FIX[ST.why] || "") + (ST.why === "login" && D.hint ? " " + D.hint : ""), next: ST.since ? ST.probe : 0, lastOk: ST.ok, soon: !own, wait: Q.map(out), dead: DEAD.slice().reverse().map(out) };
  }
  // a mail kept elsewhere (a summary) that is given up: listed in the admin center like the others
  function lost(x, why) { dead(Object.assign({ id: crypto.randomBytes(6).toString("hex"), at: Date.now() }, x), why); save(); }
  return { start, post, after, lost, open, stopped, waitMs, retry, drop, view, flush: () => chain, whyHe: (w) => WHY[w || ST.why] || WHY.once, isAll: (w) => ALL.has(w), whyOf };
};
