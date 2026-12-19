"use strict";
/* OUTPLAY - the new practice lab (plan v2, step 1): /lab
   - Sign-in with Google only, on its own route (/api/lab/google). The /admin/drive code is not touched.
   - Drill links: a coach (or the admin) makes a link to one drill. Whoever opens it signs in with Google and lands on that
     drill. A new account made from a link gets "link only" access: that drill, and the rest locked with a short note.
   - Progress on the server: a score per product, a streak of days, the weakness of the week and a review queue of mistakes.
   - The questions and their answers are computed in the page from the existing engines (Nash, re-steal, BB defence,
     equity), built into lab.html by tools/build-index.js.
   server.js passes its helpers in (D) and calls handle(). */
const crypto = require("crypto"), fs = require("fs"), path = require("path");

module.exports = function makeLab(D) {
  const DAY = 86400000, TZ = "Asia/Jerusalem";
  const TEST = process.env.LAB_TEST === "1";
  let HTML = null;
  const page = () => { if (!HTML || TEST) { try { HTML = fs.readFileSync(path.join(__dirname, "lab.html")); } catch (e) { HTML = Buffer.from("<!doctype html><meta charset=utf-8><body dir=rtl>lab.html is missing: run node tools/build-index.js"); } } return HTML; };

  /* products and who gets them (by level: 1 basics, 2 advanced, 3 top) */
  const PRODUCTS = {
    spot: { he: "אתגר ספוט", lv: [1, 2, 3] },
    icm: { he: "מאמן ICM וסטאקים קצרים", lv: [2, 3] },
    pro: { he: "משחק כמו מקצוען", lv: [2, 3] },
    hand: { he: "יד אחרי יד", lv: [1, 3] },
    odds: { he: "מחיר קופה ואקוויטי", lv: [1, 2, 3] },
    ranges: { he: "בניית טווחים בפריפלופ", lv: [1, 2, 3] },
  };
  // drill -> product (the page knows how to build each drill)
  const DRILLS = { push: "icm", call: "icm", resteal: "icm", bbdef: "ranges", open: "ranges", odds: "odds" };
  const PTS = { best: 100, good: 90, inacc: 65, mistake: 30, blunder: 0 };

  /* ---------- storage: one JSON document (Upstash key, or a file next to DATA_FILE) ---------- */
  let DB = { prog: {}, links: {} }, saveT = null, loaded = null;
  const FILE = path.join(D.dataDir, "lab.json"), KEY = "outplay_lab";
  async function load() {
    try {
      if (D.upUrl) { const r = await fetch(D.upUrl, { method: "POST", headers: { Authorization: "Bearer " + D.upTok }, body: JSON.stringify(["GET", KEY]) }); const d = await r.json(); if (d && d.result) DB = JSON.parse(d.result); }
      else if (fs.existsSync(FILE)) DB = JSON.parse(fs.readFileSync(FILE, "utf8") || "{}");
    } catch (e) { console.error("lab load failed:", e.message); }
    DB.prog = DB.prog || {}; DB.links = DB.links || {};
  }
  const ready = () => loaded || (loaded = load());
  async function saveNow() {
    if (saveT) { clearTimeout(saveT); saveT = null; }
    const v = JSON.stringify(DB);
    if (D.upUrl) { const r = await fetch(D.upUrl, { method: "POST", headers: { Authorization: "Bearer " + D.upTok }, body: JSON.stringify(["SET", KEY, v]) }); const d = await r.json(); if (!d || d.error) throw new Error((d && d.error) || "save failed"); }
    else { const tmp = FILE + ".tmp"; fs.writeFileSync(tmp, v); fs.renameSync(tmp, FILE); }
  }
  const save = () => { if (!saveT) saveT = setTimeout(() => { saveT = null; saveNow().catch((e) => console.error("lab save", e.message)); }, 1500); };

  /* ---------- helpers ---------- */
  const dayKey = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  const progOf = (uid) => (DB.prog[uid] = DB.prog[uid] || { days: {}, prod: {}, topics: {}, recent: [], review: [], links: [] });
  function access(id) {
    const acc = D.accessOf(id), out = {};
    const pr = id && DB.prog[id.uid];
    // an account made from a drill link stays "link only" until it has an open lab subscription
    const linkOnly = !!(id && id.kind === "player" && ((id.rec.labLinkOnly && (!acc.subs || acc.locked)) || (acc.subs && acc.locked)));
    for (const k in PRODUCTS) out[k] = !!id && !linkOnly && (!acc.subs || (!acc.locked && PRODUCTS[k].lv.includes(acc.tier)));
    return { products: out, linkOnly, tier: acc.subs ? acc.tier : 3, links: pr ? pr.links.slice(-20) : [] };
  }
  function streak(days) {
    let n = 0, t = Date.now();
    if (!days[dayKey(t)]) t -= DAY; // today not played yet: the streak still counts until tonight
    while (days[dayKey(t)]) { n++; t -= DAY; }
    return n;
  }
  function summary(id) {
    const pr = DB.prog[id.uid] || progOf(id.uid), now = Date.now();
    const prod = {};
    for (const k in pr.prod) { const x = pr.prod[k]; prod[k] = { n: x.n, score: x.last.length ? Math.round(x.last.reduce((a, b) => a + b, 0) / x.last.length) : null }; }
    // the weakness of the week: the drill that cost the most in the last 7 days (at least 4 answers)
    const wk = {};
    for (const r of pr.recent) if (now - r.t < 7 * DAY) { const w = (wk[r.m] = wk[r.m] || { n: 0, pts: 0, bad: 0 }); w.n++; w.pts += PTS[r.g] || 0; if (PTS[r.g] < 65 + 1) w.bad++; }
    let weak = null;
    for (const m in wk) { const w = wk[m]; if (w.n < 4) continue; const sc = w.pts / w.n; if (sc < 90 && (!weak || sc < weak.score)) weak = { m, score: Math.round(sc), n: w.n, bad: w.bad }; }
    const due = pr.review.filter((r) => r.due <= now).length;
    const today = pr.days[dayKey(now)] || 0;
    return { prod, streak: streak(pr.days), today, weak, review: { due, total: pr.review.length }, total: pr.recent.length };
  }
  const meOut = (id) => (id ? { signedIn: true, name: id.name, kind: id.kind, av: id.rec && id.rec.avV ? id.uid + "." + id.rec.avV : null, access: access(id), progress: summary(id) } : { signedIn: false });
  const linkOut = (L) => (L ? { id: L.id, mod: L.mod, n: L.n, seed: L.seed, title: L.title, by: L.byName || "", lv: L.lv || 0 } : null);
  function grantLink(id, L) {
    const pr = progOf(id.uid);
    if (!pr.links.includes(L.id)) { pr.links.push(L.id); if (pr.links.length > 50) pr.links.shift(); L.uses = (L.uses || 0) + 1; save(); }
  }
  async function googleInfo(cred) {
    try { const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(String(cred || ""))); return await r.json(); } catch { return null; }
  }
  // sign in (or sign up from a drill link) an account from verified Google details
  async function signIn(req, res, info, linkId) {
    const user = "g" + String(info.sub).replace(/[^0-9a-z]/gi, "").slice(0, 28).toLowerCase();
    const P = D.players(), L = linkId ? DB.links[linkId] : null;
    let a = P[user], isNew = false;
    if (!a) {
      if (!L) return D.sendJSON(res, 403, { ok: false, error: "ההרשמה למעבדה היא דרך קישור לתרגיל, או דרך האתר. אם כבר יש לך מנוי, היכנס עם אותו חשבון Google." });
      isNew = true;
      a = P[user] = { user, name: D.cleanName(info.given_name || info.name || "Player").slice(0, 30) || "Player", google: info.email || "", avV: 0, created: Date.now(), stats: { base: {}, sessions: {} },
        subUntil: -1, botsUntil: -1, labLinkOnly: true, viaLink: "lab" };
    }
    if (a.disabled) return D.sendJSON(res, 403, { ok: false, error: "החשבון הושהה" });
    a.last = Date.now();
    try { await D.playersSaveNow(); } catch (e) { return D.sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
    const id = { uid: "p:" + a.user, name: a.name, user: a.user, kind: "player", rec: a };
    if (L) grantLink(id, L);
    return D.sendJSON(res, 200, Object.assign({ ok: true, isNew }, meOut(id)), D.plCookie(a));
  }
  const clean = (x, n) => String(x == null ? "" : x).replace(/[<>&"'`\\\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, n);
  // a spot's parameters as the page sent them: small JSON of numbers and short strings only
  function cleanSpot(p) {
    if (!p || typeof p !== "object") return null;
    let s; try { s = JSON.stringify(p); } catch { return null; }
    if (s.length > 600) return null;
    const ok = (v) => v == null || typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= 16 && /^[\w.+-]*$/.test(v)) || (Array.isArray(v) && v.length <= 12 && v.every(ok));
    for (const k in p) if (!/^\w{1,12}$/.test(k) || !ok(p[k])) return null;
    return JSON.parse(s);
  }

  /* ---------- routes ---------- */
  async function handle(req, res, url) {
    const p = url.pathname;
    if (!(p === "/lab" || p.startsWith("/lab/") || p.startsWith("/api/lab/"))) return false;
    await ready();
    if (req.method === "GET" && (p === "/lab" || p === "/lab/" || /^\/lab\/x\/[a-f0-9]{8,16}$/.test(p) || p === "/lab/review")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" });
      res.end(page()); return true;
    }
    const id = D.identOf(req);
    if (p === "/api/lab/me" && req.method === "GET") {
      return D.sendJSON(res, 200, Object.assign({ ok: true, google: D.googleClientId || null, test: TEST, products: PRODUCTS, site: D.siteUrl, whatsapp: D.whatsappUrl || null }, meOut(id))), true;
    }
    if (p === "/api/lab/google" && req.method === "POST") {
      if (!D.googleClientId) return D.sendJSON(res, 404, { ok: false, error: "כניסה עם Google לא הוגדרה בשרת" }), true;
      if (D.limited(req, "labgoogle", 12, 60000)) return D.sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות" }), true;
      const b = await D.jsonBody(req, res, 8000); if (!b) return true;
      const info = await googleInfo(b.credential);
      if (!info || info.aud !== D.googleClientId || !info.sub || (info.email_verified !== "true" && info.email_verified !== true)) return D.sendJSON(res, 403, { ok: false, error: "האימות מול Google נכשל" }), true;
      await signIn(req, res, info, /^[a-f0-9]{8,16}$/.test(String(b.link || "")) ? b.link : null); return true;
    }
    // test servers only (LAB_TEST=1): sign in as a made-up Google account
    if (p === "/api/lab/testlogin" && req.method === "POST" && TEST) {
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      await signIn(req, res, { sub: String(b.sub || "1"), email: String(b.email || "t@test.local"), given_name: String(b.name || "בודק"), email_verified: true }, /^[a-f0-9]{8,16}$/.test(String(b.link || "")) ? b.link : null); return true;
    }
    if (p === "/api/lab/logout" && req.method === "POST") {
      return D.sendJSON(res, 200, { ok: true }, { "Set-Cookie": "op_access=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" }), true;
    }
    let lm;
    if ((lm = p.match(/^\/api\/lab\/link\/([a-f0-9]{8,16})$/)) && req.method === "GET") {
      const L = DB.links[lm[1]]; if (!L) return D.sendJSON(res, 404, { ok: false, error: "הקישור לא נמצא" }), true;
      if (id) grantLink(id, L);
      return D.sendJSON(res, 200, { ok: true, link: linkOut(L) }), true;
    }
    // a coach (or the admin) makes a link to one drill
    if (p === "/api/lab/link" && req.method === "POST") {
      const coach = D.coachFromReq(req), admin = D.isAdmin(req);
      if (!coach && !admin) return D.sendJSON(res, 403, { ok: false, error: "רק מאמן יכול ליצור קישור לתרגיל" }), true;
      const b = await D.jsonBody(req, res, 4000); if (!b) return true;
      const mod = String(b.mod || ""); if (!DRILLS[mod]) return D.sendJSON(res, 400, { ok: false, error: "תרגיל לא מוכר" }), true;
      const n = Math.max(3, Math.min(30, Math.round(+b.n || 10)));
      const L = { id: crypto.randomBytes(5).toString("hex"), mod, n, seed: crypto.randomBytes(4).readUInt32BE(0), title: clean(b.title, 60) || "", lv: Math.max(0, Math.min(3, Math.round(+b.lv || 0))), by: coach || "admin", byName: id ? id.name : coach ? "" : "OUTPLAY", ts: Date.now(), uses: 0 };
      DB.links[L.id] = L; await saveNow();
      return D.sendJSON(res, 200, { ok: true, id: L.id, url: D.baseUrl(req) + "/lab/x/" + L.id, link: linkOut(L) }), true;
    }
    if (p === "/api/lab/links" && req.method === "GET") {
      const coach = D.coachFromReq(req), admin = D.isAdmin(req);
      if (!coach && !admin) return D.sendJSON(res, 403, { ok: false }), true;
      const list = Object.values(DB.links).filter((L) => admin || L.by === coach).sort((a, b) => b.ts - a.ts).slice(0, 100).map((L) => Object.assign(linkOut(L), { uses: L.uses || 0, ts: L.ts, url: D.baseUrl(req) + "/lab/x/" + L.id }));
      return D.sendJSON(res, 200, { ok: true, list }), true;
    }
    if (!id) return D.sendJSON(res, 401, { ok: false, error: "צריך להיכנס עם Google" }), true;
    // one answered question: progress, streak, the review queue
    if (p === "/api/lab/answer" && req.method === "POST") {
      if (D.limited(req, "labans:" + id.uid, 240, 60000)) return D.sendJSON(res, 429, { ok: false }), true;
      const b = await D.jsonBody(req, res, 4000); if (!b) return true;
      const m = String(b.mod || ""), g = String(b.grade || ""), prod = DRILLS[m];
      if (!prod || !(g in PTS)) return D.sendJSON(res, 400, { ok: false }), true;
      const acc = access(id), link = /^[a-f0-9]{8,16}$/.test(String(b.link || "")) ? DB.links[b.link] : null;
      const viaLink = link && link.mod === m && acc.links.includes(link.id);
      if (!acc.products[prod] && !viaLink) return D.sendJSON(res, 403, { ok: false, error: "התרגיל הזה לא פתוח בחשבון שלך" }), true;
      const pr = progOf(id.uid), now = Date.now(), dk = dayKey(now);
      pr.days[dk] = (pr.days[dk] || 0) + 1;
      const keys = Object.keys(pr.days).sort(); while (keys.length > 120) delete pr.days[keys.shift()];
      const x = (pr.prod[prod] = pr.prod[prod] || { n: 0, last: [] }); x.n++; x.last.push(PTS[g]); if (x.last.length > 50) x.last.shift();
      const tp = (pr.topics[m] = pr.topics[m] || { n: 0, bad: 0, loss: 0 }); tp.n++; if (PTS[g] <= 65) tp.bad++; tp.loss += Math.max(0, Math.min(20, +b.loss || 0));
      pr.recent.push({ t: now, m, g, l: Math.round(Math.max(0, Math.min(20, +b.loss || 0)) * 100) / 100 }); if (pr.recent.length > 300) pr.recent.shift();
      // the review queue: a mistake comes back in 10 minutes, then after 1, 3 and 7 days of right answers
      const spot = cleanSpot(b.spot), rid = String(b.rid || "");
      const STEPS = [10 * 60000, DAY, 3 * DAY, 7 * DAY];
      const r = rid ? pr.review.find((q) => q.id === rid) : null;
      if (r) {
        if (PTS[g] >= 90) { r.step++; if (r.step >= STEPS.length) pr.review = pr.review.filter((q) => q !== r); else r.due = now + STEPS[r.step]; }
        else { r.step = 0; r.due = now + STEPS[0]; }
      } else if (spot && PTS[g] <= 65) {
        pr.review.push({ id: crypto.randomBytes(4).toString("hex"), m, p: spot, due: now + STEPS[0], step: 0, t: now });
        if (pr.review.length > 60) pr.review.shift();
      }
      save();
      return D.sendJSON(res, 200, { ok: true, progress: summary(id) }), true;
    }
    if (p === "/api/lab/review" && req.method === "GET") {
      const pr = progOf(id.uid), now = Date.now(), acc = access(id);
      const list = pr.review.filter((r) => r.due <= now && (acc.products[DRILLS[r.m]])).sort((a, b) => a.due - b.due).slice(0, 15).map((r) => ({ id: r.id, mod: r.m, p: r.p }));
      return D.sendJSON(res, 200, { ok: true, list }), true;
    }
    return D.sendJSON(res, 404, { ok: false }), true;
  }
  return { handle, _db: () => DB, PRODUCTS, DRILLS };
};
