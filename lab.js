"use strict";
/* OUTPLAY - the new practice lab (plan v2, step 1): /lab
   - Sign-in with Google only, on its own route (/api/lab/google). The /admin/drive code is not touched.
   - Drill links: a coach (or the admin) makes a link to one drill. Whoever opens it signs in with Google and lands on that
     drill. A new account made from a link gets "link only" access: that drill, and the rest locked with a short note.
   - Progress on the server: a score per product, a streak of days, the weakness of the week and a review queue of mistakes.
   - The questions and their answers are computed in the page from the existing engines (Nash, re-steal, BB defence,
     equity), built into lab.html by tools/build-index.js.
   server.js passes its helpers in (D) and calls handle(). */
const crypto = require("crypto"), fs = require("fs"), path = require("path"), sendPage = require("./static-send");
const TP = require("./topics"); // the coaching topics and their homework spots (content/homework.json)

module.exports = function makeLab(D) {
  const DAY = 86400000, TZ = "Asia/Jerusalem";
  const TEST = process.env.LAB_TEST === "1";
  let HTML = null;
  const page = () => { if (!HTML || TEST) { try { HTML = fs.readFileSync(path.join(__dirname, "lab.html")); } catch (e) { HTML = Buffer.from("<!doctype html><meta charset=utf-8><body dir=rtl>lab.html is missing: run node tools/build-index.js"); } } return HTML; };

  /* products and who gets them (by level: 1 basics, 2 advanced, 3 top) */
  const PRODUCTS = {
    spot: { he: "אתגר ספוט", lv: [1, 2, 3] },
    icm: { he: "מאמן ICM וערימות קצרות", lv: [2, 3] },
    // "play like a pro" is not offered: its answer was what the player did in the hand, and players' hands are data, not answers
    hand: { he: "יד אחרי יד", lv: [1, 3] },
    odds: { he: "מחיר קופה ואקוויטי", lv: [1, 2, 3] },
    ranges: { he: "בניית טווחים בפריפלופ", lv: [1, 2, 3] },
  };
  // drill -> product (the page knows how to build each drill)
  const DRILLS = { push: "icm", call: "icm", resteal: "icm", ftcall: "icm", bbdef: "ranges", open: "ranges", odds: "odds", eqrange: "odds", combos: "odds", paint: "ranges", vs3bet: "ranges", cashopen: "ranges", cashvs: "ranges", prohand: "pro", hq: "hand" };
  // topic homework: one drill per topic, "tq" and its number. It is not a lab product: who opens it is in topicFor (below)
  for (const t of TP.list) DRILLS["tq" + t.id] = "topics";
  const TQ = (m) => { const x = /^tq(\d{1,2})$/.exec(String(m || "")); return x && TP.get(+x[1]) ? +x[1] : 0; };
  /* hand content for "play like a pro" (content/pro-hands.json, levels 2-3) and "hand by hand"
     (level 1 from the HQ_HANDS list in index.html, levels 2-3 from content/hq-hands.json): sent by the account's tier */
  const HANDS = { pro: [], hq: [] };
  try { HANDS.pro = JSON.parse(fs.readFileSync(path.join(__dirname, "content", "pro-hands.json"), "utf8")).filter((h) => h && h.lv >= 1 && h.lv <= 3).map((h, i) => Object.assign({ id: "p" + i }, h)); } catch (e) { console.error("lab: pro hands not loaded", e.message); }
  try {
    const s = fs.readFileSync(path.join(__dirname, "index.html"), "utf8"), a = s.indexOf("const HQ_HANDS=["), b = s.indexOf("\n];", a);
    const lv1 = a > 0 && b > a ? JSON.parse("[" + s.slice(s.indexOf("\n", a) + 1, b) + "]").filter((h) => h && h.lvl === 1) : [];
    const more = JSON.parse(fs.readFileSync(path.join(__dirname, "content", "hq-hands.json"), "utf8")).filter((h) => h && h.id && h.lvl >= 2 && h.lvl <= 3);
    HANDS.hq = lv1.concat(more);
  } catch (e) { console.error("lab: hand-by-hand hands not loaded", e.message); }
  // the weekly challenge: the same 5 spots for everyone, from the week's seed (the page builds the spots)
  const WEEK_MODS = ["push", "call", "odds", "open", "resteal", "bbdef"];
  function weekly() {
    const t = Date.now(), wk = Math.floor((t + 3 * 86400000) / (7 * 86400000)); // weeks start on Sunday
    const id = crypto.createHash("sha256").update("outplay-week-" + wk).digest("hex").slice(0, 12);
    if (!DB.ch[id]) {
      const seed = parseInt(id.slice(0, 8), 16);
      DB.ch[id] = { id, by: "", byName: "OUTPLAY", title: "האתגר השבועי", mod: WEEK_MODS[wk % WEEK_MODS.length], spots: [], weekly: { seed, n: 5, wk }, ts: t, res: {} };
      for (const k in DB.ch) if (DB.ch[k].weekly && DB.ch[k].weekly.wk < wk - 8) delete DB.ch[k];
      save();
    }
    return DB.ch[id];
  }
  const PTS = { best: 100, good: 90, inacc: 65, mistake: 30, blunder: 0 };
  // drills that open from a level (as in the page), and how hard each drill is for the league (1-3)
  const DTIER = { eqrange: 2, combos: 3, cashvs: 2, vs3bet: 2 };
  const DIFF = (m) => DTIER[m] || (["resteal", "ftcall", "paint"].includes(m) ? 2 : 1);
  /* the daily drill: 5 questions picked by the server for each student, the same all day.
     The weakness of the week first (if it is open), else a rotation of the drills open at the student's level. */
  const DAILY_N = 5, DAILY_SKIP = new Set(["prohand", "hq"]);
  function dailyOf(id) {
    const pr = progOf(id.uid), dk = dayKey(Date.now()), acc = access(id);
    if (pr.daily && pr.daily.dk === dk) return pr.daily;
    const open = Object.keys(DRILLS).filter((m) => acc.products[DRILLS[m]] && !DAILY_SKIP.has(m) && (!DTIER[m] || DTIER[m] <= (acc.tier || 1)));
    if (!open.length) return null;
    const wk = summary(id).weak, h = crypto.createHash("sha256").update(id.uid + "|" + dk).digest();
    const dayN = Math.floor(Date.parse(dk + "T12:00:00Z") / DAY);
    const mod = wk && open.includes(wk.m) ? wk.m : open[(dayN + h[0]) % open.length];
    pr.daily = { dk, mod, seed: h.readUInt32BE(1), n: DAILY_N, k: 0, pts: 0, fin: false, why: wk && wk.m === mod ? "weak" : "rotate" };
    save(); return pr.daily;
  }
  function dailyOut(id) {
    const x = dailyOf(id); if (!x) return null;
    const pr = progOf(id.uid), dd = pr.dd || {};
    let n = 0, t = Date.now(); if (!dd[dayKey(t)]) t -= DAY; while (dd[dayKey(t)]) { n++; t -= DAY; }
    return { mod: x.mod, n: x.n, seed: x.seed, k: x.k, fin: x.fin, score: x.k ? Math.round(x.pts / x.k) : null, why: x.why, dk: x.dk, streak: n };
  }

  /* ---------- storage: one JSON document (Upstash key, or a file next to DATA_FILE) ---------- */
  let DB = { prog: {}, links: {}, ch: {}, hw: {} }, saveT = null, loaded = null;
  const FILE = path.join(D.dataDir, "lab.json"), KEY = "outplay_lab";
  let LOADED = false; // nothing is saved before the real data is in memory
  async function load() {
    if (D.upUrl) { const v = D.upGet ? await D.upGet(KEY) : null; if (v) DB = JSON.parse(v); } // a failed read throws: the next request tries again
    else try { if (fs.existsSync(FILE)) DB = JSON.parse(fs.readFileSync(FILE, "utf8") || "{}"); } catch (e) { console.error("lab load failed:", e.message); }
    DB.prog = DB.prog || {}; DB.links = DB.links || {}; DB.ch = DB.ch || {}; DB.hw = DB.hw || {};
    LOADED = true;
  }
  const ready = () => loaded || (loaded = load().catch((e) => { loaded = null; console.error("lab load failed:", e.message); throw e; }));
  async function saveNow() {
    if (saveT) { clearTimeout(saveT); saveT = null; }
    if (!LOADED) throw new Error("lab not loaded yet");
    const v = JSON.stringify(DB);
    if (D.upUrl) { const r = await fetch(D.upUrl, { method: "POST", headers: { Authorization: "Bearer " + D.upTok }, body: JSON.stringify(["SET", KEY, v]) }); const d = await r.json(); if (!d || d.error) throw new Error((d && d.error) || "save failed"); }
    else { const tmp = FILE + ".tmp"; fs.writeFileSync(tmp, v); fs.renameSync(tmp, FILE); }
  }
  const save = () => { if (!saveT) saveT = setTimeout(() => { saveT = null; saveNow().catch((e) => console.error("lab save", e.message)); }, 1500); };

  /* ---------- helpers ---------- */
  const dayKey = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  const progOf = (uid) => (DB.prog[uid] = DB.prog[uid] || { days: {}, prod: {}, topics: {}, recent: [], review: [], links: [] });
  // a signed-in student with no paid lab subscription (trial included) gets FREE_N hands once per account, then the lab locks
  const FREE_N = 5;
  const isFree = (id, acc) => !!(id && id.kind === "player" && acc.subs && !acc.sub && !acc.trial && !acc.noEnd);
  function access(id) {
    const acc = D.accessOf(id), out = {};
    const pr = id && DB.prog[id.uid];
    if (isFree(id, acc)) {
      const used = Math.min(FREE_N, (pr && pr.freeN) || 0), left = FREE_N - used, lv = acc.level || acc.tier || 1;
      for (const k in PRODUCTS) out[k] = left > 0 && PRODUCTS[k].lv.includes(lv);
      return { products: out, linkOnly: false, free: { n: FREE_N, used, left }, tier: lv, links: pr ? pr.links.slice(-20) : [], hw: hwFor(id.uid), ch: [] };
    }
    // an account made from a drill link stays "link only" until it has an open lab subscription
    const linkOnly = !!(id && id.kind === "player" && ((id.rec.labLinkOnly && (!acc.subs || acc.locked)) || (acc.subs && acc.locked)));
    for (const k in PRODUCTS) out[k] = !!id && !linkOnly && (!acc.subs || (!acc.locked && PRODUCTS[k].lv.includes(acc.tier)));
    return { products: out, linkOnly, tier: acc.subs ? acc.tier : 3, links: pr ? pr.links.slice(-20) : [], hw: id ? hwFor(id.uid) : [], ch: pr && pr.ch ? pr.ch.slice(-10).reverse().map((c) => DB.ch[c]).filter(Boolean).map((C) => ({ id: C.id, title: C.title, mod: C.mod, n: C.spots.length, by: C.byName || "", done: !!(id && C.res[id.uid] && Object.keys(C.res[id.uid].a).length >= C.spots.length) })) : [] };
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
  // the homework a student has: open first (by due date), then the last done ones
  function hwFor(uid) {
    const t = Date.now();
    return Object.values(DB.hw).filter((h) => h.to.includes(uid) && !h.off && (!h.done[uid] || !h.done[uid].fin || t - h.done[uid].t < 7 * DAY))
      .sort((a, b) => (!!(a.done[uid] || {}).fin - !!(b.done[uid] || {}).fin) || a.due - b.due).slice(0, 12)
      .map((h) => { const d = h.done[uid] || null; return { id: h.id, title: h.title, mod: h.mod, n: h.n, seed: h.seed, due: h.due, by: h.byName || "", note: h.note || "", k: d ? d.k : 0, fin: !!(d && d.fin), score: d && d.k ? Math.round(d.pts / d.k) : null }; });
  }
  /* ---------- topic homework: who opens which topic, at which depth ----------
     - a valid punch card at level X (sessions left on it, or a session booked with it from 7 days ago on):
       every topic taught at X, at depth X. Cards at more than one level: the highest. At top, the advanced questions of
       each topic are open too, next to the top ones (the homework itself stays at the student's own depth).
     - homework from a coach or from a live session: that topic, at the depth it was sent at, card or not
     - signed up with the quiz only: one topic to try (the teaser), at the quiz level; the rest locked, with the way to buy
     - with the locks off (no subscriptions on the server): the student's level, like the rest of the lab
     - a coach or the admin: every topic at every depth
     Topic answers never count in the 5 free hands, and the trial days have nothing to do with them.
     A topic hidden in the admin center is closed to students; the coach still sees it, marked. */
  const tqHidden = (tid) => { const c = D.cfg ? D.cfg() : null; return !!(c && c.topics && c.topics.hide && c.topics.hide[tid]); };
  const tqHwOf = (uid, tid) => { const t = Date.now(); return Object.values(DB.hw).filter((H) => !H.off && H.mod === "tq" + tid && H.to.includes(uid) && H.due > t - DAY).sort((a, b) => b.ts - a.ts)[0] || null; };
  function topicAcc(id) {
    const rec = id.rec || {}, acc = D.accessOf(id), lvP = Math.max(1, Math.min(3, (D.levelOf ? D.levelOf(rec) : 1) || 1));
    if (!acc.subs) return { mode: "open", lv: lvP, open: TP.forLevel(lvP) };
    const cl = D.cardLevel ? D.cardLevel(rec) : 0;
    if (cl) return { mode: "card", lv: cl, open: TP.forLevel(cl) };
    return { mode: "teaser", lv: lvP, open: [TP.teaserOf(lvP)].filter(Boolean) };
  }
  // one topic for one student: the depth it opens at (lv 0 = closed, and why), and every depth that is open to them (lvs)
  function topicFor(id, tid, A) {
    const T = TP.get(tid); if (!T || tqHidden(tid)) return { lv: 0, lvs: [], why: "hidden" };
    const a = A || topicAcc(id), own = !a.open.includes(tid) ? [] : a.mode === "teaser" ? [TP.depth(tid, a.lv)] : TP.depths(tid, a.lv);
    const H = tqHwOf(id.uid, tid); if (H) { const l = H.lv || TP.depth(tid, a.lv); return { lv: l, lvs: [l].concat(own.filter((x) => x !== l)), hw: H }; }
    if (own.length) return { lv: own[0], lvs: own };
    return { lv: 0, lvs: [], why: a.mode !== "teaser" && !T.levels.includes(a.lv) ? "level" : "buy" };
  }
  const lvOfUid = (u) => { const rec = D.players()[String(u).slice(2)]; return rec ? topicAcc({ uid: u, kind: "player", user: rec.user, rec }).lv : 1; };
  function tqProg(uid, tid, lv) {
    const pr = DB.prog[uid], m = (pr && pr.tq) || {}, S = TP.spotsOf(tid, lv); let done = 0, right = 0;
    for (const s of S) { const x = m[s.id]; if (x) { done++; if (x[0]) right++; } }
    return { n: S.length, done, right };
  }
  const tqHwOut = (H, uid) => { const d = H.done[uid] || null; return { id: H.id, due: H.due, n: H.n, k: d ? d.k : 0, fin: !!(d && d.fin), ids: d && d.ids ? d.ids.slice() : [], by: H.byName || "" }; };
  function topicsOut(id) {
    const A = topicAcc(id);
    return { mode: A.mode, lv: A.lv, buy: D.siteUrl || "", topics: TP.list.filter((t) => !tqHidden(t.id)).map((t) => {
      const f = topicFor(id, t.id, A), lv = f.lv || TP.depth(t.id, A.lv);
      return Object.assign(TP.topicOut(t), { open: !!f.lv, why: f.lv ? null : f.why, lv, more: f.lvs.slice(1).map((l) => Object.assign({ lv: l }, tqProg(id.uid, t.id, l))), prog: f.lv ? tqProg(id.uid, t.id, lv) : { n: TP.count(t.id, lv), done: 0, right: 0 }, hw: f.hw ? tqHwOut(f.hw, id.uid) : null });
    }) };
  }
  const topicsCoach = () => TP.list.map((t) => Object.assign(TP.topicOut(t), { hidden: tqHidden(t.id), n: { 1: TP.count(t.id, 1), 2: TP.count(t.id, 2), 3: TP.count(t.id, 3) } }));
  // topic homework for a group: one homework per depth, so each student gets the spots of their own level.
  // From a session (o.src): the same session's homework is updated, new players are added, and one the coach removed stays removed.
  function tqMake(o) {
    const T = TP.get(o.tid), groups = new Map(), out = []; if (!T) return out;
    for (const x of o.to) { const dl = TP.depth(o.tid, x.lv || 1); if (!groups.has(dl)) groups.set(dl, []); groups.get(dl).push(x.uid); }
    for (const [dl, us] of groups) {
      const n = TP.count(o.tid, dl); if (!n) continue;
      let H = o.src ? Object.values(DB.hw).find((h) => h.src === o.src && h.mod === "tq" + o.tid && h.lv === dl) : null;
      if (H) {
        if (H.off) { if (H.offWhy !== "topic") continue; H.off = false; delete H.offWhy; }
        for (const u of us) if (!H.to.includes(u) && H.to.length < 60) H.to.push(u);
        out.push(H); continue;
      }
      H = { id: crypto.randomBytes(5).toString("hex"), by: o.by || "", byName: o.byName || "", title: T.title, note: o.note || "", mod: "tq" + o.tid, lv: dl, n, seed: 0,
        due: o.due, to: us.slice(0, 60), ts: Date.now(), done: {}, sess: o.sess ? o.sess.id : null, sessTitle: o.sess ? o.sess.title + " · " + o.sess.when : o.sessTitle || "", src: o.src || null };
      DB.hw[H.id] = H; out.push(H);
    }
    return out;
  }
  /* after a live session: the topic's homework to everyone who sat in it, 7 days to submit, no mail of its own (the summary
     mail carries it). Called again for the same session (the final summary, or the coach changing the topic in the summary
     editor): homework of another topic that no one started yet goes away, and the new topic's homework is made or updated. */
  function sessionHw(o) {
    const src = "s:" + String(o.sid || "").slice(0, 60), tid = TP.get(o.topic) ? +o.topic : 0;
    for (const H of Object.values(DB.hw)) if (H.src === src && H.mod !== "tq" + tid && !H.off && !Object.keys(H.done).length) { H.off = true; H.offWhy = "topic"; }
    const out = tid && !tqHidden(tid) && o.players && o.players.length ? tqMake({ by: o.by, byName: o.byName, tid, to: o.players.map((u) => ({ uid: u, lv: lvOfUid(u) })), due: Date.now() + 7 * DAY, src, sessTitle: o.title || "" }) : [];
    save(); return out.map((H) => ({ id: H.id, mod: H.mod, lv: H.lv, n: H.n, to: H.to.length }));
  }
  // one answer to a topic spot: graded here (the server has the answer), no free hands, no league points
  function answerTopic(res, id, b, tid) {
    const S = TP.spot(b.spot && b.spot.id); if (!S || S.topic !== tid) return D.sendJSON(res, 400, { ok: false });
    const hwx = /^[a-f0-9]{8,16}$/.test(String(b.hw || "")) ? DB.hw[b.hw] : null, viaHw = !!(hwx && !hwx.off && hwx.mod === "tq" + tid && hwx.to.includes(id.uid) && (hwx.lv || S.lv) === S.lv);
    if (!viaHw && !topicFor(id, tid).lvs.includes(S.lv)) return D.sendJSON(res, 403, { ok: false, error: "הנושא הזה לא פתוח בחשבון שלך" });
    const right = Math.round(+b.choice) === S.ans, g = right ? "best" : "mistake", m = "tq" + tid;
    const pr = progOf(id.uid), now = Date.now(), dk = dayKey(now);
    pr.days[dk] = (pr.days[dk] || 0) + 1;
    const keys = Object.keys(pr.days).sort(); while (keys.length > 120) delete pr.days[keys.shift()];
    const x = (pr.prod.topics = pr.prod.topics || { n: 0, last: [] }); x.n++; x.last.push(PTS[g]); if (x.last.length > 50) x.last.shift();
    const tp = (pr.topics[m] = pr.topics[m] || { n: 0, bad: 0, loss: 0 }); tp.n++; if (!right) tp.bad++;
    pr.recent.push({ t: now, m, g, l: 0, k: S.id }); if (pr.recent.length > 300) pr.recent.shift();
    (pr.tq = pr.tq || {})[S.id] = [right ? 1 : 0, now];
    if (viaHw && id.kind === "player") { const y = (hwx.done[id.uid] = hwx.done[id.uid] || { k: 0, pts: 0, ids: [] }); if (!y.ids) y.ids = []; if (!y.fin && !y.ids.includes(S.id)) { y.ids.push(S.id); y.k++; y.pts += right ? 100 : 0; y.t = now; if (y.k >= hwx.n) y.fin = true; } }
    // the review queue, as for every drill: a wrong answer comes back in 10 minutes, then after 1, 3 and 7 days of right answers
    const STEPS = [10 * 60000, DAY, 3 * DAY, 7 * DAY], rid = String(b.rid || "");
    const r = pr.review.find((q) => (rid && q.id === rid) || (q.m === m && q.p && q.p.id === S.id));
    if (r) { if (right) { r.step++; if (r.step >= STEPS.length) pr.review = pr.review.filter((q) => q !== r); else r.due = now + STEPS[r.step]; } else { r.step = 0; r.due = now + STEPS[0]; } }
    else if (!right) { pr.review.push({ id: crypto.randomBytes(4).toString("hex"), m, p: { t: tid, id: S.id }, due: now + STEPS[0], step: 0, t: now }); if (pr.review.length > 60) pr.review.shift(); }
    save();
    return D.sendJSON(res, 200, { ok: true, right, ans: S.ans, hw: viaHw ? tqHwOut(hwx, id.uid) : null, progress: summary(id), daily: id.kind === "player" ? dailyOut(id) : null });
  }
  const meOut = (id, req) => (id ? { daily: id.kind === "player" ? dailyOut(id) : null, signedIn: true, coach: id.kind === "coach" || (req && D.isAdmin(req)), admin: !!(req && D.isAdmin(req)), name: id.name, kind: id.kind, av: id.rec && id.rec.avV ? id.uid + "." + id.rec.avV : null, access: access(id), progress: summary(id) } : { signedIn: false });
  const linkOut = (L) => (L ? { id: L.id, mod: L.mod, n: L.n, seed: L.seed, title: L.title, by: L.byName || "", lv: L.lv || 0 } : null);
  function grantLink(id, L) {
    const pr = progOf(id.uid);
    if (!pr.links.includes(L.id)) { pr.links.push(L.id); if (pr.links.length > 50) pr.links.shift(); L.uses = (L.uses || 0) + 1; save(); }
  }
  async function googleInfo(cred) {
    try { const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(String(cred || ""))); return await r.json(); } catch { return null; }
  }
  // sign in (or sign up from a drill link) an account from verified Google details
  async function signIn(req, res, info, linkId, chId) {
    const user = "g" + String(info.sub).replace(/[^0-9a-z]/gi, "").slice(0, 28).toLowerCase();
    const P = D.players(), L = linkId ? DB.links[linkId] : null, C = chId ? DB.ch[chId] : null;
    let a = P[user], isNew = false;
    if (!a) {
      if (!L && !C) return D.sendJSON(res, 403, { ok: false, noAccount: true, quiz: D.quizUrl || D.siteUrl, error: "עוד אין לך חשבון. החשבון נפתח אחרי שאלון הרמות באתר. אם כבר יש לך מנוי, היכנס עם אותו חשבון Google." });
      isNew = true;
      a = P[user] = { user, name: D.cleanName(info.given_name || info.name || "Player").slice(0, 30) || "Player", google: info.email || "", avV: 0, created: Date.now(), stats: { base: {}, sessions: {} },
        subUntil: -1, botsUntil: -1, labLinkOnly: true, viaLink: C ? "challenge" : "lab" };
    }
    if (a.disabled) return D.sendJSON(res, 403, { ok: false, error: "החשבון הושהה" });
    a.last = Date.now();
    try { await D.playersSaveNow(); } catch (e) { return D.sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
    const id = { uid: "p:" + a.user, name: a.name, user: a.user, kind: "player", rec: a };
    if (L) grantLink(id, L);
    if (C) { const pr = progOf(id.uid); if (!pr.ch) pr.ch = []; if (!pr.ch.includes(C.id)) { pr.ch.push(C.id); save(); } }
    return D.sendJSON(res, 200, Object.assign({ ok: true, isNew }, meOut(id, req)), D.plCookie(a));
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

  /* ---------- the coach home: his students, the group, spot challenges, homework ----------
     A coach sees the students who booked his sessions, played in his rooms, or came in by his links and challenges.
     The admin sees everyone, or one coach's group. */
  const ckName = (ck) => (ck ? D.coachName(ck) || "" : "");
  function studentsOf(ck) {
    const M = new Map(), P = D.players();
    const add = (uid, src, x) => { if (!/^p:/.test(uid) || !P[uid.slice(2)] || P[uid.slice(2)].disabled) return; const e = M.get(uid) || { uid, src: new Set(), sess: [], rooms: [] }; e.src.add(src); if (x && x.sess) e.sess.push(x.sess); if (x && x.room) e.rooms.push(x.room); M.set(uid, e); };
    for (const b of D.coachBooked(ck)) add("p:" + b.user, "book", { sess: b });
    for (const r of D.coachRooms(ck)) add("p:" + r.user, "room", { room: r });
    const myLinks = new Set(Object.values(DB.links).filter((L) => !ck || L.by === ck).map((L) => L.id));
    for (const uid in DB.prog) if ((DB.prog[uid].links || []).some((l) => myLinks.has(l))) add(uid, "link");
    for (const C of Object.values(DB.ch)) if (!ck || C.by === ck) for (const uid in C.res) add(uid, "ch");
    for (const H of Object.values(DB.hw)) if (!ck || H.by === ck) for (const uid of H.to) add(uid, "hw");
    return M;
  }
  const lvOfRec = (rec) => { const acc = D.accessOf({ kind: "player", rec }); if (acc.subs) return acc.level || acc.tier || 1; const l = String(rec.level || (rec.intake && rec.intake.level) || ""); return /^(3|top)$/.test(l) ? 3 : /^(2|adv)/.test(l) ? 2 : /^(1|basic)/.test(l) ? 1 : 0; };
  // mistakes that keep coming back: the same drill and spot answered below "good" at least twice
  function repeats(pr, since) {
    const R = {};
    for (const r of pr.recent) if (r.t >= since && PTS[r.g] <= 65) { const key = r.m + "|" + (r.k || ""); const x = (R[key] = R[key] || { m: r.m, k: r.k || "", n: 0 }); x.n++; }
    return Object.values(R).filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 3);
  }
  // the league this month and today's daily drill, for the coach's list
  async function leagueRows() { try { return await D.lgRows(); } catch { return {}; } }
  function lgOf(rows, uid) {
    const r = rows[uid.slice(2)], pr = DB.prog[uid], dl = pr && pr.daily && pr.daily.dk === dayKey(Date.now()) ? pr.daily : null;
    return { league: r ? { pts: r.pts || 0, div: r.div, n: r.n || 0, acc: r.n ? Math.round((100 * (r.ok || 0)) / r.n) : null } : null, daily: dl ? { k: dl.k, n: dl.n, fin: dl.fin } : null };
  }
  function studentRow(e, ck) {
    const P = D.players(), rec = P[e.uid.slice(2)], pr = DB.prog[e.uid], t = Date.now();
    const sm = pr ? summary({ uid: e.uid }) : { prod: {}, streak: 0, today: 0, weak: null, review: { due: 0, total: 0 }, total: 0 };
    const last = pr && pr.recent.length ? pr.recent[pr.recent.length - 1].t : 0, week = pr ? pr.recent.filter((r) => t - r.t < 7 * DAY).length : 0;
    const hws = Object.values(DB.hw).filter((h) => !h.off && (!ck || h.by === ck) && h.to.includes(e.uid));
    const lastRoom = e.rooms.sort((a, b) => b.ts - a.ts)[0] || null;
    return { uid: e.uid, name: rec.name, lv: lvOfRec(rec), src: [...e.src], last: Math.max(last, rec.last || 0, lastRoom ? lastRoom.ts : 0), played: last, week, streak: sm.streak, total: sm.total, prod: sm.prod, weak: sm.weak,
      repeat: pr ? repeats(pr, t - 14 * DAY) : [], hw: { open: hws.filter((h) => !(h.done[e.uid] || {}).fin).length, done: hws.filter((h) => (h.done[e.uid] || {}).fin).length },
      sessions: e.sess.length, nextSess: e.sess.filter((x) => x.start > t).sort((a, b) => a.start - b.start)[0] || null, rooms: e.rooms.length };
  }
  // the group this week: what it gets wrong most, by drill and by spot
  function groupView(uids) {
    const t = Date.now(), byM = {}, byS = {};
    for (const uid of uids) { const pr = DB.prog[uid]; if (!pr) continue;
      for (const r of pr.recent) { if (t - r.t >= 7 * DAY) continue;
        const a = (byM[r.m] = byM[r.m] || { m: r.m, n: 0, pts: 0, bad: 0, who: new Set() }); a.n++; a.pts += PTS[r.g]; if (PTS[r.g] <= 65) a.bad++; a.who.add(uid);
        if (r.k) { const key = r.m + "|" + r.k, b = (byS[key] = byS[key] || { m: r.m, k: r.k, n: 0, bad: 0, who: new Set() }); b.n++; if (PTS[r.g] <= 65) { b.bad++; b.who.add(uid); } } } }
    const drills = Object.values(byM).map((a) => ({ m: a.m, n: a.n, score: Math.round(a.pts / a.n), bad: a.bad, players: a.who.size })).sort((a, b) => a.score - b.score);
    const spots = Object.values(byS).filter((b) => b.bad >= 2).map((b) => ({ m: b.m, k: b.k, n: b.n, bad: b.bad, players: b.who.size, rate: Math.round((100 * b.bad) / b.n) })).sort((a, b) => b.players - a.players || b.bad - a.bad).slice(0, 8);
    let n = 0, act = 0; for (const uid of uids) { const pr = DB.prog[uid]; const w = pr ? pr.recent.filter((r) => t - r.t < 7 * DAY).length : 0; n += w; if (w) act++; }
    return { drills, spots, answers: n, active: act, size: uids.length };
  }
  function chOut(C, uid) {
    const rows = Object.entries(C.res).map(([u, x]) => { const v = Object.values(x.a); return { me: u === uid, name: x.name, k: v.length, score: v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : 0, t: x.t || 0 }; })
      .filter((r) => r.k).sort((a, b) => b.score - a.score || b.k - a.k || a.t - b.t);
    const mine = uid && C.res[uid] ? Object.keys(C.res[uid].a).map(Number) : [];
    return { id: C.id, title: C.title, mod: C.mod, spots: C.spots, weekly: C.weekly || null, by: C.byName || "", ts: C.ts, board: rows.slice(0, 30).map((r, i) => Object.assign(r, { pos: i + 1 })), players: rows.length, mine };
  }
  function hwOut(H) {
    const P = D.players();
    return { id: H.id, title: H.title, mod: H.mod, n: H.n, lv: H.lv || 0, auto: !!H.src, due: H.due, ts: H.ts, note: H.note || "", sess: H.sess || null, sessTitle: H.sessTitle || "", by: H.byName || "",
      to: H.to.map((u) => { const d = H.done[u] || null, r = P[u.slice(2)]; return { uid: u, name: r ? r.name : "", k: d ? d.k : 0, fin: !!(d && d.fin), score: d && d.k ? Math.round(d.pts / d.k) : null }; }) };
  }
  function linkRes(L) { return Object.values(L.res || {}).map((x) => ({ name: x.name, k: x.k, score: x.k ? Math.round(x.pts / x.k) : 0, t: x.t || 0 })).sort((a, b) => b.t - a.t).slice(0, 30); }
  async function coachApi(req, res, p, url, id) {
    const own = D.coachFromReq(req), admin = D.isAdmin(req);
    if (!own && !admin) return D.sendJSON(res, 403, { ok: false, error: "רק למאמנים" }), true;
    const qc = url.searchParams.get("coach");
    const ck = own || (admin && qc ? qc : null); // the admin sees all, or one coach
    if (p === "/api/lab/coach/home" && req.method === "GET") {
      const M = studentsOf(ck), lg = await leagueRows(), rows = [...M.values()].map((e) => Object.assign(studentRow(e, ck), lgOf(lg, e.uid))).sort((a, b) => b.last - a.last);
      const base = D.baseUrl(req);
      const links = Object.values(DB.links).filter((L) => !ck || L.by === ck).sort((a, b) => b.ts - a.ts).slice(0, 30).map((L) => Object.assign(linkOut(L), { ts: L.ts, uses: L.uses || 0, url: base + "/lab/x/" + L.id, res: linkRes(L), coach: ck ? undefined : ckName(L.by) }));
      const chs = Object.values(DB.ch).filter((C) => !ck || C.by === ck).sort((a, b) => b.ts - a.ts).slice(0, 30).map((C) => Object.assign(chOut(C, null), { url: base + "/lab/c/" + C.id, coach: ck ? undefined : ckName(C.by) }));
      const hws = Object.values(DB.hw).filter((H) => !H.off && (!ck || H.by === ck)).sort((a, b) => b.ts - a.ts).slice(0, 40).map((H) => Object.assign(hwOut(H), { coach: ck ? undefined : ckName(H.by) }));
      return D.sendJSON(res, 200, { ok: true, admin, coach: ck, coachName: ck ? ckName(ck) : "", coaches: admin ? D.coachList() : null, students: rows, group: groupView(rows.map((r) => r.uid)), links, challenges: chs, homework: hws, sessions: D.coachSessions(ck), topics: topicsCoach() }), true;
    }
    if (p === "/api/lab/coach/student" && req.method === "GET") {
      const uid = String(url.searchParams.get("uid") || ""), M = studentsOf(ck), e = M.get(uid);
      if (!e) return D.sendJSON(res, 404, { ok: false, error: "השחקן לא נמצא בקבוצה שלך" }), true;
      const row = Object.assign(studentRow(e, ck), lgOf(await leagueRows(), uid)), pr = DB.prog[uid] || { recent: [], topics: {} }, t = Date.now();
      const days = []; for (let k = 13; k >= 0; k--) { const dk = dayKey(t - k * DAY); days.push({ d: dk.slice(8, 10) + "." + dk.slice(5, 7), n: (pr.days || {})[dk] || 0 }); }
      const topics = Object.entries(pr.topics || {}).map(([m, x]) => ({ m, n: x.n, bad: x.bad, rate: x.n ? Math.round((100 * x.bad) / x.n) : 0 })).sort((a, b) => b.rate - a.rate);
      const recent = pr.recent.slice(-25).reverse().map((r) => ({ t: r.t, m: r.m, g: r.g, k: r.k || "" }));
      const hws = Object.values(DB.hw).filter((H) => !H.off && (!ck || H.by === ck) && H.to.includes(uid)).sort((a, b) => b.ts - a.ts).map((H) => { const d = H.done[uid] || null; return { id: H.id, title: H.title, mod: H.mod, n: H.n, due: H.due, k: d ? d.k : 0, fin: !!(d && d.fin), score: d && d.k ? Math.round(d.pts / d.k) : null }; });
      const rooms = e.rooms.sort((a, b) => b.ts - a.ts).slice(0, 8).map((r) => ({ ts: r.ts, url: D.baseUrl(req) + "/s/" + r.tok, score: r.score == null ? null : r.score, hands: r.hands || 0 }));
      const sess = e.sess.sort((a, b) => b.start - a.start).slice(0, 8);
      return D.sendJSON(res, 200, { ok: true, st: row, days, topics, recent, hw: hws, rooms, sess }), true;
    }
    // a spot challenge: the coach picks the spots (1-5 of one drill), everyone plays the same ones, and a leaderboard
    if (p === "/api/lab/challenge" && req.method === "POST") {
      if (!own) return D.sendJSON(res, 403, { ok: false, error: "אתגר נשלח בשם מאמן" }), true;
      const b = await D.jsonBody(req, res, 6000); if (!b) return true;
      const mod = String(b.mod || ""); if (!DRILLS[mod] || TQ(mod)) return D.sendJSON(res, 400, { ok: false, error: "תרגיל לא מוכר" }), true;
      const spots = (Array.isArray(b.spots) ? b.spots : []).slice(0, 5).map(cleanSpot).filter(Boolean);
      if (!spots.length) return D.sendJSON(res, 400, { ok: false, error: "צריך לבחור לפחות ספוט אחד" }), true;
      const C = { id: crypto.randomBytes(5).toString("hex"), by: own, byName: id ? id.name : ckName(own), title: clean(b.title, 60), mod, spots, ts: Date.now(), res: {} };
      DB.ch[C.id] = C; await saveNow();
      return D.sendJSON(res, 200, { ok: true, id: C.id, url: D.baseUrl(req) + "/lab/c/" + C.id, ch: chOut(C, null) }), true;
    }
    // homework: a drill (and how many questions) for students or a level group, with a due date; optionally from a session
    if (p === "/api/lab/hw" && req.method === "POST") {
      if (!own) return D.sendJSON(res, 403, { ok: false, error: "שיעורי בית נשלחים בשם מאמן" }), true;
      const b = await D.jsonBody(req, res, 8000); if (!b) return true;
      const mod = String(b.mod || ""); if (!DRILLS[mod]) return D.sendJSON(res, 400, { ok: false, error: "תרגיל לא מוכר" }), true;
      const M = studentsOf(own), to = [...new Set((Array.isArray(b.to) ? b.to : []).map(String))].filter((u) => M.has(u)).slice(0, 60);
      if (!to.length) return D.sendJSON(res, 400, { ok: false, error: "צריך לבחור לפחות שחקן אחד" }), true;
      const due = +b.due; if (!(due > Date.now() - DAY && due < Date.now() + 60 * DAY)) return D.sendJSON(res, 400, { ok: false, error: "תאריך הגשה לא תקין" }), true;
      const ss = b.sess ? D.coachSessions(own).find((x) => x.id === String(b.sess)) : null;
      if (TQ(mod)) {
        const tid = TQ(mod); if (tqHidden(tid)) return D.sendJSON(res, 400, { ok: false, error: "הנושא הזה מוסתר מהתלמידים במרכז הניהול" }), true;
        const made = tqMake({ by: own, byName: id ? id.name : ckName(own), tid, to: to.map((u) => ({ uid: u, lv: lvOfUid(u) })), due, note: clean(b.note, 200), sess: ss });
        if (!made.length) return D.sendJSON(res, 400, { ok: false, error: "אין שאלות בנושא הזה לרמה של התלמידים שנבחרו" }), true;
        await saveNow();
        let mailed = 0; for (const H of made) mailed += await D.hwNotify(H, H.to.map((u) => u.slice(2)), D.baseUrl(req)).catch(() => 0);
        return D.sendJSON(res, 200, { ok: true, hw: hwOut(made[0]), hws: made.map(hwOut), mailed }), true;
      }
      const H = { id: crypto.randomBytes(5).toString("hex"), by: own, byName: id ? id.name : ckName(own), title: clean(b.title, 60) || "", note: clean(b.note, 200), mod, n: Math.max(3, Math.min(30, Math.round(+b.n || 10))), seed: crypto.randomBytes(4).readUInt32BE(0),
        due, to, ts: Date.now(), done: {}, sess: ss ? ss.id : null, sessTitle: ss ? ss.title + " · " + ss.when : "" };
      DB.hw[H.id] = H; await saveNow();
      const mailed = await D.hwNotify(H, to.map((u) => u.slice(2)), D.baseUrl(req)).catch(() => 0);
      return D.sendJSON(res, 200, { ok: true, hw: hwOut(H), mailed }), true;
    }
    if (p === "/api/lab/hw/off" && req.method === "POST") {
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      const H = DB.hw[String(b.id || "")]; if (!H || (!admin && H.by !== own)) return D.sendJSON(res, 404, { ok: false }), true;
      H.off = true; await saveNow(); return D.sendJSON(res, 200, { ok: true }), true;
    }
    return false;
  }

  /* ---------- routes ---------- */
  async function handle(req, res, url) {
    const p = url.pathname;
    if (!(p === "/lab" || p.startsWith("/lab/") || p.startsWith("/api/lab/"))) return false;
    await ready();
    if (req.method === "GET" && (p === "/lab" || p === "/lab/" || /^\/lab\/[xc]\/[a-f0-9]{8,16}$/.test(p) || /^\/lab\/hw\/\d{1,2}$/.test(p) || p === "/lab/review")) {
      sendPage(req, res, page(), { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin" }); return true;
    }
    const id = D.identOf(req);
    if (p === "/api/lab/me" && req.method === "GET") {
      const base = { ok: true, google: D.googleClientId || null, test: TEST, products: PRODUCTS, site: D.siteUrl, whatsapp: D.whatsappUrl || null, topics: TP.list.map((t) => ({ id: t.id, title: t.title, levels: t.levels.slice() })) };
      // a coach who came in with a coach code, or the admin: the coach home only (no account to save practice to)
      if (!id || id.kind !== "player") { const ck = D.coachFromReq(req), ad = D.isAdmin(req); if (!id && (ck || ad)) return D.sendJSON(res, 200, Object.assign(base, { signedIn: true, coach: true, admin: ad, noPlay: true, kind: ck ? "coach" : "admin", name: ck ? D.coachName(ck) || "" : "OUTPLAY", access: { products: {}, links: [], hw: [], ch: [] }, progress: {} })), true; }
      return D.sendJSON(res, 200, Object.assign(base, meOut(id, req))), true;
    }
    if (p === "/api/lab/google" && req.method === "POST") {
      if (!D.googleClientId) return D.sendJSON(res, 404, { ok: false, error: "כניסה עם Google לא הוגדרה בשרת" }), true;
      if (D.limited(req, "labgoogle", 12, 60000)) return D.sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות" }), true;
      const b = await D.jsonBody(req, res, 8000); if (!b) return true;
      const info = await googleInfo(b.credential);
      if (!info || info.aud !== D.googleClientId || !info.sub || (info.email_verified !== "true" && info.email_verified !== true)) return D.sendJSON(res, 403, { ok: false, error: "האימות מול Google נכשל" }), true;
      await signIn(req, res, info, /^[a-f0-9]{8,16}$/.test(String(b.link || "")) ? b.link : null, /^[a-f0-9]{8,16}$/.test(String(b.ch || "")) ? b.ch : null); return true;
    }
    // test servers only (LAB_TEST=1): sign in as a made-up Google account
    if (p === "/api/lab/testlogin" && req.method === "POST" && TEST) {
      const b = await D.jsonBody(req, res, 2000); if (!b) return true;
      await signIn(req, res, { sub: String(b.sub || "1"), email: String(b.email || "t@test.local"), given_name: String(b.name || "בודק"), email_verified: true }, /^[a-f0-9]{8,16}$/.test(String(b.link || "")) ? b.link : null, /^[a-f0-9]{8,16}$/.test(String(b.ch || "")) ? b.ch : null); return true;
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
      const mod = String(b.mod || ""); if (!DRILLS[mod] || TQ(mod)) return D.sendJSON(res, 400, { ok: false, error: "תרגיל לא מוכר" }), true;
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
    if (p.startsWith("/api/lab/coach/") || p === "/api/lab/challenge" || p === "/api/lab/hw" || p === "/api/lab/hw/off") { const r = await coachApi(req, res, p, url, id); if (r) return true; }
    let cm;
    if ((cm = p.match(/^\/api\/lab\/c\/([a-f0-9]{8,16})$/)) && req.method === "GET") {
      const C = DB.ch[cm[1]]; if (!C) return D.sendJSON(res, 404, { ok: false, error: "האתגר לא נמצא" }), true;
      return D.sendJSON(res, 200, { ok: true, ch: chOut(C, id ? id.uid : null) }), true;
    }
    // topic homework: the list, and one topic's spots. A coach (or the admin) sees every topic at every depth.
    const isCo = !!(D.coachFromReq(req) || D.isAdmin(req) || (id && id.kind === "coach")), asCo = isCo && (!id || id.kind !== "player" || url.searchParams.get("all") === "1");
    if (p === "/api/lab/topics" && req.method === "GET") {
      if (asCo) return D.sendJSON(res, 200, { ok: true, coach: true, topics: topicsCoach() }), true;
      if (!id) return D.sendJSON(res, 401, { ok: false, error: "צריך להיכנס עם Google" }), true;
      return D.sendJSON(res, 200, Object.assign({ ok: true }, topicsOut(id))), true;
    }
    let tm;
    if ((tm = p.match(/^\/api\/lab\/topic\/(\d{1,2})$/)) && req.method === "GET") {
      const tid = +tm[1], T = TP.get(tid); if (!T) return D.sendJSON(res, 404, { ok: false, error: "הנושא לא נמצא" }), true;
      if (asCo) { const lv = TP.depth(tid, +url.searchParams.get("lv") || T.levels[0]); return D.sendJSON(res, 200, { ok: true, coach: true, topic: TP.topicOut(T), hidden: tqHidden(tid), lv, spots: TP.spotsOf(tid, lv).map(TP.spotOut) }), true; }
      if (!id) return D.sendJSON(res, 401, { ok: false, error: "צריך להיכנס עם Google" }), true;
      const f = topicFor(id, tid), lv = f.lvs.includes(+url.searchParams.get("lv")) ? +url.searchParams.get("lv") : f.lv; // ?lv=: another depth that is open to them
      if (!f.lv) return D.sendJSON(res, 403, { ok: false, locked: f.why, topic: f.why === "hidden" ? null : TP.topicOut(T), buy: D.siteUrl || "",
        error: f.why === "hidden" ? "הנושא הזה לא זמין כרגע" : f.why === "level" ? "הנושא הזה נלמד ברמה אחרת" : "הנושא הזה נפתח עם כרטיסיית אימונים" }), true;
      const pr = DB.prog[id.uid], S = TP.spotsOf(tid, lv), mine = {}; for (const s of S) { const x = pr && pr.tq && pr.tq[s.id]; if (x) mine[s.id] = x[0]; }
      return D.sendJSON(res, 200, { ok: true, topic: TP.topicOut(T), lv, lvs: f.lvs, spots: S.map(TP.spotOut), mine, hw: f.hw && lv === f.lv ? tqHwOut(f.hw, id.uid) : null }), true;
    }
    if (!id) return D.sendJSON(res, 401, { ok: false, error: "צריך להיכנס עם Google" }), true;
    // one answered question: progress, streak, the review queue
    if (p === "/api/lab/answer" && req.method === "POST") {
      if (D.limited(req, "labans:" + id.uid, 240, 60000)) return D.sendJSON(res, 429, { ok: false }), true;
      const b = await D.jsonBody(req, res, 4000); if (!b) return true;
      if (TQ(b.mod)) return answerTopic(res, id, b, TQ(b.mod)), true;
      const m = String(b.mod || ""), g = String(b.grade || ""), prod = DRILLS[m];
      if (!prod || !(g in PTS)) return D.sendJSON(res, 400, { ok: false }), true;
      const acc = access(id), link = /^[a-f0-9]{8,16}$/.test(String(b.link || "")) ? DB.links[b.link] : null;
      const viaLink = link && link.mod === m && acc.links.includes(link.id);
      // a challenge link and homework from the coach open their drill, like a drill link
      const chx = /^[a-f0-9]{8,16}$/.test(String(b.ch || "")) ? DB.ch[b.ch] : null, hwx = /^[a-f0-9]{8,16}$/.test(String(b.hw || "")) ? DB.hw[b.hw] : null;
      const viaOther = (chx && chx.mod === m) || (hwx && hwx.mod === m && hwx.to.includes(id.uid));
      // free hands: every answer counts (drill links and challenges too); homework from the coach stays open and does not count
      const viaHw = !!(hwx && hwx.mod === m && hwx.to.includes(id.uid));
      if (acc.free && !viaHw) {
        if (acc.free.left <= 0) return D.sendJSON(res, 403, { ok: false, freeDone: true, error: "סיימת את 5 הידיים החינמיות" }), true;
        const fp = progOf(id.uid); fp.freeN = (fp.freeN || 0) + 1;
      } else
      if (!acc.products[prod] && !viaLink && !viaOther) return D.sendJSON(res, 403, { ok: false, error: "התרגיל הזה לא פתוח בחשבון שלך" }), true;
      // a drill that opens from a higher level (e.g. combinatorics at top) needs that level, unless the coach sent it
      if (!acc.free && DTIER[m] && DTIER[m] > (acc.tier || 1) && !viaLink && !viaOther) return D.sendJSON(res, 403, { ok: false, error: "התרגיל הזה נפתח ברמה גבוהה יותר" }), true;
      const pr = progOf(id.uid), now = Date.now(), dk = dayKey(now);
      pr.days[dk] = (pr.days[dk] || 0) + 1;
      const keys = Object.keys(pr.days).sort(); while (keys.length > 120) delete pr.days[keys.shift()];
      const x = (pr.prod[prod] = pr.prod[prod] || { n: 0, last: [] }); x.n++; x.last.push(PTS[g]); if (x.last.length > 50) x.last.shift();
      const tp = (pr.topics[m] = pr.topics[m] || { n: 0, bad: 0, loss: 0 }); tp.n++; if (PTS[g] <= 65) tp.bad++; tp.loss += Math.max(0, Math.min(20, +b.loss || 0));
      const sk = clean(b.sk, 24);
      pr.recent.push({ t: now, m, g, l: Math.round(Math.max(0, Math.min(20, +b.loss || 0)) * 100) / 100, k: sk || undefined }); if (pr.recent.length > 300) pr.recent.shift();
      // a coach practising is not a student: his answers count for his own progress only
      if (id.kind === "player") {
        if (viaLink) { const R = (link.res = link.res || {}), x = (R[id.uid] = R[id.uid] || { name: id.name, k: 0, pts: 0 }); x.k++; x.pts += PTS[g]; x.t = now; x.name = id.name; }
        const hw = /^[a-f0-9]{8,16}$/.test(String(b.hw || "")) ? DB.hw[b.hw] : null;
        if (hw && hw.to.includes(id.uid) && hw.mod === m) { const x = (hw.done[id.uid] = hw.done[id.uid] || { k: 0, pts: 0 }); if (!x.fin) { x.k++; x.pts += PTS[g]; x.t = now; if (x.k >= hw.n) x.fin = true; } }
        const ch = /^[a-f0-9]{8,16}$/.test(String(b.ch || "")) ? DB.ch[b.ch] : null;
        if (ch && ch.mod === m) {
          const j = Math.round(+b.chi), x = (ch.res[id.uid] = ch.res[id.uid] || { name: id.name, a: {} });
          if (j >= 0 && j < (ch.weekly ? ch.weekly.n : ch.spots.length) && !(j in x.a)) { x.a[j] = PTS[g]; x.t = now; x.name = id.name; }
          if (!pr.ch) pr.ch = []; if (!pr.ch.includes(ch.id)) { pr.ch.push(ch.id); if (pr.ch.length > 30) pr.ch.shift(); }
        }
      }
      // the daily drill (counted once per question, up to its 5)
      let league = null;
      if (id.kind === "player") {
        const dl = pr.daily;
        if (dl && b.daily === dl.dk && dl.dk === dk && dl.mod === m && !dl.fin) { dl.k++; dl.pts += PTS[g]; if (dl.k >= dl.n) { dl.fin = true; const dd = (pr.dd = pr.dd || {}); dd[dk] = 1; const ks = Object.keys(dd).sort(); while (ks.length > 120) delete dd[ks.shift()]; } }
        // the monthly league: a right answer scores by the drill's difficulty; a spot already counted this month gives nothing
        try { league = await D.lgAdd(id.rec, [{ k: "lab:" + m + ":" + (sk || crypto.randomBytes(4).toString("hex")), d: DIFF(m), ok: PTS[g] >= 90 }]); } catch (e) { console.error("lab league", e.message); }
      }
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
      const af = acc.free ? access(id).free : null;
      return D.sendJSON(res, 200, { ok: true, free: af, progress: summary(id), daily: id.kind === "player" ? dailyOut(id) : null, league: league ? { got: league.got, cap: league.cap } : null }), true;
    }
    // the hands of "play like a pro" and "hand by hand", by what the account has open
    if (p === "/api/lab/content" && req.method === "GET") {
      const acc = access(id), tier = acc.tier, cap = acc.free ? acc.free.left : Infinity;
      return D.sendJSON(res, 200, { ok: true, pro: acc.products.pro ? HANDS.pro.filter((h) => h.lv <= tier).slice(0, cap) : [], hq: acc.products.hand ? HANDS.hq.filter((h) => h.lvl <= tier).slice(0, cap) : [] }), true;
    }
    if (p === "/api/lab/league" && req.method === "GET") {
      if (id.kind !== "player") return D.sendJSON(res, 200, { ok: true, none: true }), true;
      return D.sendJSON(res, 200, Object.assign({ ok: true }, await D.lgMe(id.rec))), true;
    }
    if (p === "/api/lab/weekly" && req.method === "GET") {
      const C = weekly(); return D.sendJSON(res, 200, { ok: true, ch: chOut(C, id.uid), url: D.baseUrl(req) + "/lab/c/" + C.id }), true;
    }
    if (p === "/api/lab/review" && req.method === "GET") {
      const pr = progOf(id.uid), now = Date.now(), acc = access(id);
      const tqOk = (r) => { const tid = TQ(r.m), S = tid && r.p ? TP.spot(r.p.id) : null; return !!S && topicFor(id, tid).lvs.includes(S.lv); };
      const list = pr.review.filter((r) => r.due <= now && (TQ(r.m) ? tqOk(r) : acc.products[DRILLS[r.m]])).sort((a, b) => a.due - b.due).slice(0, 15)
        .map((r) => Object.assign({ id: r.id, mod: r.m, p: r.p }, TQ(r.m) ? { x: TP.spotOut(TP.spot(r.p.id)) } : {}));
      return D.sendJSON(res, 200, { ok: true, list }), true;
    }
    return D.sendJSON(res, 404, { ok: false }), true;
  }
  // open homework from a coach, for the session summary page (/s/)
  function hwOpen(user, ck) { const uid = "p:" + user, t = Date.now(); return Object.values(DB.hw).filter((h) => !h.off && h.to.includes(uid) && (!ck || h.by === ck) && !(h.done[uid] || {}).fin && h.due > t - DAY).map((h) => ({ id: h.id, title: h.title, mod: h.mod, n: h.n, due: h.due, lv: h.lv || 0 })); }
  return { ready, handle, hwOpen, hwFor, sessionHw, topicsOut, _db: () => DB, PRODUCTS, DRILLS };
};
