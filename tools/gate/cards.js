// usage: node tools/gate/cards.js <repo>
// Punch-card validity: every load of sessions has its own expiry (by pack size, or set by hand), a booking uses the
// sessions that expire first, a cancelled booking goes back with at least 14 days left, a week's notice by mail,
// then what is left leaves the card. Sessions from before expiry existed never expire. Uses the test clock.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process");
const DIR = path.resolve(process.argv[2] || "."), RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opcard-")), PORT = 8189, SECRET = "s3cret-test", PAY = "pay-secret", B = "http://127.0.0.1:" + PORT;
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "BKRMA", expires: 0, created: 1 } }));
const P = {}; for (let i = 1; i <= 3; i++) P["g" + i] = { user: "g" + i, name: "שחקן" + i, google: `p${i}@x.com`, avV: 0, created: 1, stats: { base: {}, sessions: {} } };
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
// a card from before expiry existed: 2 sessions at level 2, no lots
fs.writeFileSync(path.join(RUN, "sessions.json"), JSON.stringify({ sessions: {}, cards: { "p3@x.com": { 1: 0, 2: 2, 3: 0 } }, ledger: [], txns: {}, phones: {} }));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const ck = (kind, val, name = "op_access") => `${name}=${encodeURIComponent(sign(`${kind}|${val}|${Date.now() + 86400000 * 400}`))}`;
const pl = (i) => ck("pl", "g" + i), coach = (u) => ck("coach", "u:" + u), admin = ck("admin", "1", "op_admin");
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", BOOK_TEST: "1", PAY_SECRET: PAY, GOOGLE_CLIENT_ID: "test.apps", PUBLIC_URL: "https://lab.test" }), stdio: ["ignore", "pipe", "pipe"] });
let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
async function req(m, u, c, body, h = {}) { const r = await fetch(B + u, { method: m, headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h), body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j, t }; }
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const pay = (email, level, sessions, txn, days) => { const raw = JSON.stringify(Object.assign({ txn, email, level, sessions }, days != null ? { days } : {})); return req("POST", "/api/pay/notify", "", raw, { "X-Outplay-Signature": "sha256=" + crypto.createHmac("sha256", PAY).update(raw).digest("hex") }); };
const clock = (o) => req("POST", "/api/booktest/clock", admin, o);
const IL = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h - 2, mi), DAY = 86400000;
const me = async (i) => (await req("GET", "/api/book/me", pl(i))).j;
(async () => {
  for (let i = 0; i < 60; i++) { try { await fetch(B + "/api/config"); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  await clock({ set: IL(2027, 1, 3, 10) }); // Sunday 3.1.2027
  ok((await pay("p1@x.com", 2, 4, "c1")).j.credited === 4, "4-pack paid");
  let v = await me(1); ok(v.cards[2] === 4 && v.exp[2] && v.exp[2].n === 4 && v.exp[2].until === "3.4.2027", "4-pack: valid 90 days, until 3.4.2027 " + JSON.stringify(v.exp));
  ok((await pay("p1@x.com", 2, 8, "c2")).j.credited === 8, "8-pack paid on top");
  v = await me(1); ok(v.cards[2] === 12 && v.exp[2].until === "3.4.2027" && v.exp[2].n === 4, "balance 12; the nearest expiry shown is the 4-pack's");
  ok((await pay("p2@x.com", 2, 1, "c3")).j.credited === 1, "single session paid");
  ok(!(await me(2)).exp[2] && (await me(2)).cards[2] === 1, "single: a credit with no expiry");
  ok((await pay("p2@x.com", 1, 2, "c4", 0)).j.credited === 2 && !(await me(2)).exp[1], "days: 0 from the site = no expiry");
  ok(!(await me(3)).exp[2] && (await me(3)).cards[2] === 2, "a card from before: 2 sessions, no expiry");
  // the page shows it
  const pg = await req("GET", "/my", pl(1)); ok(/בתוקף עד 3\.4\.2027/.test(pg.t), "/my shows the expiry");
  // booking uses the lot that expires first; cancelling gives it back to the same lot
  let r = await req("POST", "/api/coach/sessions", coach("coach1"), { date: "2027-01-05", time: "12:00", level: 2, dur: 120, title: "אימון", weeks: 1 });
  const s1 = r.j.created[0];
  ok((await req("POST", "/api/book", pl(1), { id: s1.id })).j.booked, "booked");
  v = await me(1); ok(v.cards[2] === 11 && v.exp[2].n === 3, "the booking came from the 4-pack (3 left in it)");
  ok((await req("POST", "/api/book/cancel", pl(1), { id: s1.id })).j.refunded, "cancelled in time");
  v = await me(1); ok(v.cards[2] === 12 && v.exp[2].n === 4 && v.exp[2].until === "3.4.2027", "back to the 4-pack, same expiry");
  // admin load: by size, by days, no expiry; taking back more than there is is refused
  r = await req("POST", "/api/book/admin/credit", admin, { email: "p3@x.com", level: 3, n: 4, days: "" }); ok(r.j.ok && /בתוקף עד 3\.4\.2027/.test(r.j.msg), "admin load of 4: 90 days by default " + r.j.msg);
  r = await req("POST", "/api/book/admin/credit", admin, { email: "p3@x.com", level: 1, n: 2, days: 10 }); ok(r.j.ok && /13\.1\.2027/.test(r.j.msg), "admin load with 10 days");
  r = await req("POST", "/api/book/admin/credit", admin, { email: "p3@x.com", level: 2, n: 1, days: 0 }); ok(r.j.ok && /בלי תאריך תפוגה/.test(r.j.msg), "admin load with 0 = no expiry");
  ok((await req("POST", "/api/book/admin/credit", admin, { email: "p3@x.com", level: 2, n: -9 })).s === 400, "taking back more than the balance is refused");
  // a week before: one mail; then the lot leaves the card
  r = await clock({ set: IL(2027, 1, 7, 10) });
  ok(r.j.outbox.filter((m) => m.kind === "expiring" && m.to === "p3@x.com").length === 1, "a week before expiry: one mail (the 10-day load)");
  r = await clock({ add: 3600000 }); ok(r.j.outbox.filter((m) => m.kind === "expiring" && m.to === "p3@x.com").length === 1, "the mail is not sent twice");
  r = await clock({ set: IL(2027, 1, 14, 1) }); v = await me(3);
  ok(v.cards[1] === 0 && v.cards[2] === 3 && v.cards[3] === 4, "after 13.1 the 2 sessions at level 1 expired; the rest stays " + JSON.stringify(v.cards));
  // a single session that was not used (the coach cancels it): the credit stays, with no expiry
  await clock({ set: IL(2027, 3, 1, 10) });
  r = await req("POST", "/api/coach/sessions", coach("coach1"), { date: "2027-03-02", time: "12:00", level: 2, dur: 120, title: "אימון", weeks: 1 });
  ok((await req("POST", "/api/book", pl(2), { id: r.j.created[0].id })).j.booked, "single-session player booked");
  await clock({ set: IL(2027, 3, 1, 23, 30) });
  let cs = await req("POST", "/api/coach/sessions/cancel", coach("coach1"), { id: r.j.created[0].id }); ok(cs.j && cs.j.ok, "coach cancels the session");
  v = await me(2); ok(v.cards[2] === 1 && !v.exp[2], "the single is back on the card as a credit with no expiry " + JSON.stringify(v.exp));
  // a cancellation after the lot's end: the session comes back with 14 days (a lot with 1 day, set by hand)
  await clock({ set: IL(2027, 3, 1, 10) });
  ok((await pay("p1@x.com", 3, 1, "c9", 1)).j.credited === 1, "a level-3 session with 1 day of validity");
  r = await req("POST", "/api/coach/sessions", coach("coach1"), { date: "2027-03-02", time: "13:00", level: 3, dur: 120, title: "אימון", weeks: 1 });
  ok((await req("POST", "/api/book", pl(1), { id: r.j.created[0].id })).j.booked, "booked on the 1-day lot");
  await clock({ set: IL(2027, 3, 1, 23, 30) });
  cs = await req("POST", "/api/coach/sessions/cancel", coach("coach1"), { id: r.j.created[0].id }); ok(cs.j && cs.j.ok, "coach cancels it");
  v = await me(1); ok(v.cards[3] === 1 && v.exp[3] && v.exp[3].until === "15.3.2027", "back on the card with 14 days " + JSON.stringify(v.exp));
  await clock({ set: IL(2027, 3, 16, 10) }); v = await me(1); ok(v.cards[3] === 0, "after 15.3 it is gone");
  v = await me(2); ok(v.cards[2] === 1 && v.cards[1] === 2, "months later the single credit and the no-expiry sessions stay");
  ok(!/TypeError|ReferenceError|card expiry:/.test(log), "server log clean");
  srv.kill(); console.log(fails ? `CARDS FAIL ${fails}` : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e.stack); console.log(log.slice(-1500)); srv.kill(); process.exit(1); });
