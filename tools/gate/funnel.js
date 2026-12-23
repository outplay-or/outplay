// usage: node tools/gate/funnel.js <repo>
// The whole student funnel, locally, with no real payment: quiz on the site -> level and signup link -> Google sign-in
// (mocked) -> account with the level -> welcome mail -> the site's session list -> booking page -> payment notification
// (signed, as the clearing company sends it) -> seat booked -> mails: payment, booking, evening-before, day, 1 hour.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process");
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opfun-")), PORT = 8187, SECRET = "s3cret", SS = "site-secret", PAY = "pay-secret";
const MAILS = path.join(RUN, "mails.jsonl"); fs.writeFileSync(MAILS, "");
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ zadok: { user: "zadok", name: "zadok", roomCode: "ZDKRM", expires: 0, created: 1 } }));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const admin = `op_admin=${encodeURIComponent(sign(`admin|1|${Date.now() + 86400000 * 400}`))}`;
const srv = cp.spawn("node", ["-r", path.join(__dirname, "mock-net.js"), "./server.js"], { cwd: process.argv[2], env: Object.assign({}, process.env, {
  PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", BOOK_TEST: "1", SITE_SECRET: SS, PAY_SECRET: PAY, MIN_PLAYERS: "2",
  GOOGLE_CLIENT_ID: "test-client", PAY_URL_ADVANCED: "https://pay.example/adv", RESEND_API_KEY: "test", MAIL_FROM: "OUTPLAY <lab@example.com>", MOCK_MAIL_LOG: MAILS, PUBLIC_URL: "https://lab.example" }), stdio: ["ignore", "pipe", "pipe"] });
let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
const B = `http://127.0.0.1:${PORT}`;
async function req(m, u, c, body, h = {}) { const r = await fetch(B + u, { method: m, redirect: "manual", headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h), body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j, t, h: r.headers }; }
const cookies = (r) => (r.h.getSetCookie ? r.h.getSetCookie() : []).map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ");
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const signed = (secret) => (raw) => ({ "X-Outplay-Signature": "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex") });
const quiz = (o) => { const raw = JSON.stringify(Object.assign({ ts: Date.now() }, o)); return req("POST", "/api/site/quiz", "", raw, signed(SS)(raw)); };
const pay = (o) => { const raw = JSON.stringify(o); return req("POST", "/api/pay/notify", "", raw, signed(PAY)(raw)); };
const mails = () => fs.readFileSync(MAILS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const mailsTo = (e) => mails().filter((m) => m.to === e).map((m) => m.subject);
const mailProblems = require("./mailsafe.js");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const IL = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h - 2, mi); // Israel winter time
const clock = (o) => req("POST", "/api/booktest/clock", admin, o);
// one student: quiz -> signup link -> Google sign-in -> player cookie
async function student(n, email, lv) {
  let r = await quiz({ name: "תלמיד " + n, email, level: lv, score: lv === "advanced" ? "30/34" : "10/34", parts: lv === "advanced" ? { a: 4, b: 20, c: 6 } : { a: 3, b: 7 }, track: lv === "advanced" ? "full" : "basic", phone: "0500000000" });
  ok(r.j && r.j.ok && r.j.level === lv, `${n}: quiz -> ${lv}`);
  const su = new URL(r.j.signup); r = await req("GET", su.pathname + su.search, "");
  const jc = cookies(r); ok(r.s >= 200 && r.s < 400 && jc, `${n}: signup link opens and keeps the level (${r.s})`);
  r = await req("POST", "/api/player/google", jc, { credential: `tok:${n}0001:${email}:${n}` });
  ok(r.j && r.j.ok && r.j.isNew, `${n}: Google sign-in opens the account ` + JSON.stringify(r.j).slice(0, 120));
  return cookies(r);
}
(async () => {
  for (let i = 0; i < 60; i++) { try { await fetch(B + "/api/config"); break; } catch { await wait(200); } }
  await clock({ set: IL(2027, 1, 3, 10) }); // Sunday 3.1.2027 10:00
  let r = await req("POST", "/api/coach/sessions", admin, { coach: "zadok", date: "2027-01-06", time: "20:00", level: 2, dur: 90, weeks: 1, title: "הגנה מה-BB" });
  ok(r.j && r.j.ok, "admin opens an advanced session for Wednesday 20:00"); const sid = r.j.created[0].id;
  // an unsigned quiz or payment is refused
  ok((await req("POST", "/api/site/quiz", "", JSON.stringify({ name: "x", email: "x@x.com", level: "basic" }))).s === 401, "quiz without the site's signature -> 401");
  ok((await req("POST", "/api/pay/notify", "", JSON.stringify({ txn: "z", email: "x@x.com", level: 2, sessions: 1 }))).s === 401, "payment without the clearing signature -> 401");
  // student A: quiz -> account
  const A = await student("alon", "alon@x.com", "advanced");
  r = await req("GET", "/api/admin/players", admin); const pa = (r.j.list || []).find((x) => x.google === "alon@x.com");
  ok(pa && +pa.tier === 2 && pa.quiz && pa.quiz.level === 2 && pa.quiz.phone, "A: level advanced and the quiz on the student card " + JSON.stringify(pa && { tier: pa.tier, quiz: pa.quiz }));
  ok(pa && !(pa.trialUntil > 0), "A: quiz and sign-up alone open no trial (5 free hands only)");
  await wait(400); ok(mailsTo("alon@x.com").some((s) => /ברוך הבא/.test(s)), "A: welcome mail " + JSON.stringify(mailsTo("alon@x.com")));
  // the site lists the session with its booking link (coach's full name, no e-mails)
  r = await req("GET", "/api/public/sessions?level=advanced", "", null, { Origin: "https://outplaylab.co.il" });
  const ps = r.j && r.j.sessions.find((s) => s.id === sid);
  ok(ps && ps.coach === "דניאל צדוק" && /\/book\//.test(ps.url) && !/@/.test(r.t), "site: session listed, coach 'דניאל צדוק', booking link, no e-mails");
  // home page of the student shows the level's open session
  r = await req("GET", "/api/book/me", A); ok(r.j && r.j.level === 2 && r.j.open.some((s) => s.id === sid) && r.j.cards[2] === 0, "A: my sessions: level 2, the session is open, card empty");
  // booking page without credit -> payment link with e-mail, session and level
  r = await req("GET", "/book/" + sid, A);
  const link = (r.t.match(/href="(https:\/\/pay\.example\/adv[^"]+)"/) || [])[1] || "";
  const lu = link ? new URL(link.replace(/&amp;/g, "&")) : null;
  ok(lu && lu.searchParams.get("email") === "alon@x.com" && lu.searchParams.get("session") === sid && lu.searchParams.get("level") === "advanced", "A: booking page sends to payment with e-mail, session and level " + link);
  // the clearing company's notification books the seat
  r = await pay({ txn: "T-A1", email: "alon@x.com", level: "advanced", sessions: 4, session: sid, amount: 1 });
  ok(r.j && r.j.ok && r.j.booked, "A: payment notification -> seat booked " + JSON.stringify(r.j));
  ok((await pay({ txn: "T-A1", email: "alon@x.com", level: "advanced", sessions: 4, session: sid })).j.duplicate, "A: the same payment twice is not loaded twice");
  r = await req("GET", "/api/book/me", A); ok(r.j.cards[2] === 3 && r.j.mine.some((s) => s.id === sid), "A: 3 sessions left on the card, the session is in 'mine'");
  await wait(300); ok(mailsTo("alon@x.com").some((s) => s === "נרשמת לאימון"), "A: mail 'נרשמת לאימון'");
  const trialOf = async (em) => ((await req("GET", "/api/admin/players", admin)).j.list || []).find((x) => x.google === em) || {};
  ok((await trialOf("alon@x.com")).trialUntil > Date.now(), "A: buying the sessions opened the trial");
  ok(mails().some((m) => m.to === "alon@x.com" && /ימי ניסיון במשחק מול הבוטים ובדוח הניתוח/.test(m.html)), "A: the payment mail says the trial opened (bots and the hand report)");
  // student B: pays for a card first (on the site, before signing in), then books from the card
  r = await pay({ txn: "T-B1", email: "bar@x.com", level: 2, sessions: 1 }); ok(r.j && r.j.ok && !r.j.booked, "B: card paid before the account exists");
  const Bc = await student("bar", "bar@x.com", "advanced");
  r = await req("GET", "/api/book/me", Bc); ok(r.j.cards[2] === 1, "B: the card waits for the account (1 session)");
  ok((await trialOf("bar@x.com")).trialUntil > Date.now(), "B: paid before the account -> trial opens at sign-in");
  r = await req("POST", "/api/book", Bc, { id: sid }); ok(r.j && r.j.ok && r.j.booked, "B: books from the card " + JSON.stringify(r.j));
  await wait(300); ok(mailsTo("bar@x.com").some((s) => /נרשמת לאימון|המקום שלך שמור/.test(s)), "B: booking confirmation mail " + JSON.stringify(mailsTo("bar@x.com")));
  // a basic student does not see advanced sessions, and cannot book one with no card
  const Cc = await student("chen", "chen@x.com", "basic");
  ok(!((await trialOf("chen@x.com")).trialUntil > 0), "C: quiz only, nothing bought -> no trial");
  r = await req("GET", "/api/book/me", Cc); ok(r.j.level === 1 && !r.j.open.some((s) => s.id === sid), "C: basic student does not get the advanced session in 'open'");
  r = await req("POST", "/api/book", Cc, { id: sid }); ok(r.j && !r.j.ok && r.j.nocredit, "C: no advanced card -> not booked");
  // reminders: evening before, the morning check, one hour before (with the room link)
  await clock({ set: IL(2027, 1, 5, 20, 1) }); await clock({ set: IL(2027, 1, 6, 9, 1) }); r = await clock({ set: IL(2027, 1, 6, 19, 1) });
  const kinds = (e) => r.j.outbox.filter((o) => o.to === e).map((o) => o.kind);
  ok(["remind", "day", "hour"].every((k) => kinds("alon@x.com").includes(k) && kinds("bar@x.com").includes(k)), "reminders: evening before, the day, 1 hour " + JSON.stringify(kinds("alon@x.com")));
  ok(!kinds("chen@x.com").length, "no reminders to a student who did not book");
  const hour = mails().filter((m) => m.to === "alon@x.com" && /בעוד שעה/.test(m.subject)).pop();
  ok(hour && /https:\/\/lab\.example\/t\//.test(hour.html), "1-hour mail has the personal room link");
  ok(mails().every((m) => !/undefined|null|NaN/.test(m.subject + m.html.replace(/<[^>]+>/g, ""))), "no 'undefined' / 'null' in any mail (" + mails().length + " mails)");
  const mp = mails().flatMap((m) => mailProblems(m.html).map((x) => m.subject + ": " + x));
  ok(!mp.length, "every mail keeps its look in every mail app (" + mails().length + " mails) " + mp.slice(0, 3).join(" | "));
  ok(!/Error|TypeError/.test(log), "server log clean");
  srv.kill(); console.log(fails ? `FUNNEL FAIL ${fails}` : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e); console.log(log.slice(-2000)); srv.kill(); process.exit(1); });
