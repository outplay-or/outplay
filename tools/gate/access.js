// usage: node tools/gate/access.js <repo>
// What a purchase opens, and the admin center's settings (no change on the server's env needed):
// - in the first month a purchase opens a trial of the bots and the hand report only (not the lab), once per account;
// - from the card date a 4-pack opens them for 30 days and an 8-pack for 60 (added to what is left); a single opens nothing;
// - the group link: the first students get one practice session as a gift (no trial), kept by the quiz's finish time;
// - a purchase the admin takes back whole closes what it opened (the trial, the card's days), and a part of it closes nothing;
// - the locked boxes, the welcome mail and the lab column in the admin center say only what is true for this student;
// - the settings screen, the action log, one card per student, notes, the minimum and the validity, the price list.
// Google sign-in and the mail service are mocked (mock-net.js); synthetic students only.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process");
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opacc-")), PORT = 8207, SECRET = "s3cret-acc", SS = "site-secret", PAY = "pay-secret";
const MAILS = path.join(RUN, "mails.jsonl"); fs.writeFileSync(MAILS, "");
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ zadok: { user: "zadok", name: "צדוק", roomCode: "ZDKRM", expires: 0, created: 1 } }));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const admin = `op_admin=${encodeURIComponent(sign(`admin|1|${Date.now() + 86400000 * 400}`))}`;
const srv = cp.spawn("node", ["-r", path.join(__dirname, "mock-net.js"), "./server.js"], { cwd: process.argv[2], env: Object.assign({}, process.env, {
  PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", BOOK_TEST: "1", SITE_SECRET: SS, PAY_SECRET: PAY, SUBS_ON: "1", MIN_PLAYERS: "", TRIAL_DAYS: "7", TRIAL_MAX: "",
  GOOGLE_CLIENT_ID: "test-client", RESEND_API_KEY: "test", MAIL_FROM: "OUTPLAY <lab@example.com>", MOCK_MAIL_LOG: MAILS, PUBLIC_URL: "https://lab.example" }), stdio: ["ignore", "pipe", "pipe"] });
let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
const B = `http://127.0.0.1:${PORT}`;
let ipN = 0; // each student signs in from an address of its own (the sign-in limit is per address)
async function req(m, u, c, body, h = {}) {
  const r = await fetch(B + u, { method: m, redirect: "manual", headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h), body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j, t, h: r.headers };
}
const cookies = (r) => (r.h.getSetCookie ? r.h.getSetCookie() : []).map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ");
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const signed = (secret) => (raw) => ({ "X-Outplay-Signature": "sha256=" + crypto.createHmac("sha256", secret).update(raw).digest("hex") });
const quiz = (o) => { const raw = JSON.stringify(Object.assign({ ts: Date.now() }, o)); return req("POST", "/api/site/quiz", "", raw, signed(SS)(raw)); };
const pay = (o) => { const raw = JSON.stringify(o); return req("POST", "/api/pay/notify", "", raw, signed(PAY)(raw)); };
const mails = () => fs.readFileSync(MAILS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const mailTo = (e, re) => mails().filter((m) => m.to === e && (!re || re.test(m.html) || re.test(m.subject)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const IL = (y, m, d, h, mi = 0) => Date.UTC(y, m - 1, d, h - 2, mi); // Israel winter time
const clock = (o) => req("POST", "/api/booktest/clock", admin, o);
const DAY = 86400000, near = (t, days) => Math.abs(t - (Date.now() + days * DAY)) < 10 * 60000;
const cfg = (c, why) => req("POST", "/api/admin/cfg", admin, { cfg: c, why: why || "" });
const card = async (q) => (await req("GET", "/api/admin/player/card?" + q, admin)).j || {};
const home = async (c) => (await req("GET", "/api/home", c)).j || {};
const plain = (h) => String(h || "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
const load = (email, level, n) => req("POST", "/api/book/admin/credit", admin, { email, level, n, note: "בדיקה" });
const opens = async (c) => (((await req("GET", "/api/content/pro", c)).j || {}).opens || "");
const userOf = async (email) => ((await req("GET", "/api/admin/players", admin)).j.list || []).find((x) => x.google === email) || {};
// one student: quiz on the site (optionally with the group mark) -> signup link -> Google sign-in -> player cookie
async function student(n, email, lv, o = {}) {
  let r = await quiz(Object.assign({ name: "תלמיד " + n, email, level: lv, phone: "05000000" + String(++ipN).padStart(2, "0") }, o.group ? { group: o.group } : {}));
  ok(r.j && r.j.ok, `${n}: quiz -> ${lv}` + (o.group ? ` (gift ${r.j && r.j.gift})` : ""));
  const qr = r.j; const su = new URL(qr.signup); r = await req("GET", su.pathname + su.search, o.ck || "");
  const jc = [cookies(r), o.ck || ""].filter(Boolean).join("; ");
  r = await req("POST", "/api/player/google", jc, { credential: `tok:${n}0001:${email}:${n}` }, { "X-Forwarded-For": "10.0.0." + ipN });
  ok(r.j && r.j.ok && r.j.isNew, `${n}: Google sign-in opens the account`);
  return { ck: cookies(r), quiz: qr };
}
const signinAgain = (n, email, ck) => req("POST", "/api/player/google", ck || "", { credential: `tok:${n}0001:${email}:${n}` }, { "X-Forwarded-For": "10.0.1." + ++ipN });
(async () => {
  for (let i = 0; i < 60; i++) { try { await fetch(B + "/api/config"); break; } catch { await wait(200); } }

  /* ---- 1. the settings screen: defaults, a bad value, a change goes to the log ---- */
  let r = await req("GET", "/api/admin/cfg", admin), c = r.j && r.j.cfg;
  ok(r.s === 200 && c.trial.on && c.trial.days === 7 && c.trial.until === "2027-01-31" && c.trial.lab === false, "settings: trial 7 days, until 31.1, without the lab " + JSON.stringify(c && c.trial));
  ok(c.card.on && c.card.from === "2027-02-01" && c.card.d4 === 30 && c.card.d8 === 60 && c.card.d1 === 0, "settings: card access 30/60 days from 1.2.2027, a single none");
  ok(c.gift.on && c.gift.max === 25, "settings: the gift for the first 25");
  ok(c.prices.pct[1] === 20 && c.prices.pct[4] === 25 && c.prices.pct[8] === 30 && c.prices.fix["2-4"] === 650 && c.prices.fix["3-4"] === 790, "settings: January discounts 20/25/30%, 650 and 790");
  ok(r.j.eff.minPlayers === 5 && r.j.eff.valid[4] === 3 && r.j.eff.valid[8] === 6 && r.j.eff.valid[1] === 0, "settings: minimum 5, a 4-pack is valid 3 months and an 8-pack 6, a single never expires");
  ok((await cfg({ trial: { days: 0 } })).s === 400, "settings: a bad value is refused");
  // a session opened before the change takes the new minimum (not checked yet)
  await clock({ set: IL(2027, 1, 10, 10) }); // Sunday 10.1.2027
  r = await req("POST", "/api/coach/sessions", admin, { coach: "zadok", date: "2027-01-20", time: "20:00", level: 2, dur: 90, weeks: 1, title: "הגנה מה-BB" });
  const sid = r.j && r.j.created && r.j.created[0].id; ok(!!sid, "a session for the tests");
  r = await cfg({ minPlayers: 4 }, "בדיקה");
  ok(r.j && r.j.ok && r.j.changed === 1 && r.j.eff.minPlayers === 4, "settings: minimum 5 -> 4 saved");
  ok((await cfg({ minPlayers: 4 })).j.changed === 0, "settings: the same value again changes nothing");
  let ov = (await req("GET", "/api/admin/overview", admin)).j; ok((ov.sessions.find((s) => s.id === sid) || {}).min === 4, "minimum: an open session takes the new minimum");
  r = await req("GET", "/api/admin/log?what=cfg", admin);
  ok(r.j.list.length === 1 && r.j.list[0].key === "minPlayers" && r.j.list[0].from === null && r.j.list[0].to === 4 && r.j.list[0].why === "בדיקה", "log: the change, from, to and the reason " + JSON.stringify(r.j.list[0]));

  /* ---- 2. January: the trial opens the bots and the report, not the lab ---- */
  const A = (await student("alon", "alon@x.com", "advanced")).ck;
  let h = await home(A); ok(h.ok && !h.lab && !h.bots && !h.report, "A: signed up from the level link, nothing bought: no lab, no bots, no report");
  r = await pay({ txn: "T-A1", email: "alon@x.com", level: "advanced", sessions: 4 }); ok(r.j && r.j.ok, "A: paid a 4-pack in January");
  h = await home(A); ok(!h.lab && h.bots && h.report && h.botsTrial && near(h.botsUntil, 7), "A: the trial opens the bots and the report for 7 days, the lab stays closed " + JSON.stringify({ lab: h.lab, bots: h.bots, until: h.botsUntil }));
  await wait(300); ok(mailTo("alon@x.com", /ימי ניסיון במשחק מול הבוטים ובדוח הניתוח/).length === 1, "A: the payment mail says what opened");
  let k = await card("email=alon@x.com"); ok(k.bots && k.bots.src === "trial" && k.trial && k.trial.what === "bots" && k.lab && !k.lab.open, "A: the student card: trial, bots and report, lab closed");
  const aUntil = k.bots.until;
  r = await pay({ txn: "T-A2", email: "alon@x.com", level: "advanced", sessions: 8 });
  k = await card("email=alon@x.com"); ok(k.bots.until === aUntil && k.trial.start && k.book.cards[2] === 12, "A: a second purchase in January opens no second trial and no card days");
  ok((await userOf("alon@x.com")).trialWhat === "bots", "A: the students list shows the trial kind");
  // the trial with the lab, when set so
  ok((await cfg({ trial: { lab: true } })).j.changed === 1, "settings: trial with the lab on");
  const E = (await student("eden", "eden@x.com", "basic")).ck;
  await pay({ txn: "T-E1", email: "eden@x.com", level: "basic", sessions: 1 });
  h = await home(E); ok(h.lab && h.bots && h.report, "E: a single in January, trial with the lab: lab, bots and report open");
  await cfg({ trial: { lab: false } });
  // the trial count limit
  ok((await cfg({ trial: { max: 2 } })).j.changed === 1, "settings: at most 2 trials");
  const F = (await student("fadi", "fadi@x.com", "basic")).ck;
  await pay({ txn: "T-F1", email: "fadi@x.com", level: "basic", sessions: 4 });
  h = await home(F); ok(!h.bots && !h.lab, "F: the 3rd trial is not opened (limit 2)");
  await cfg({ trial: { max: 0 } });
  // paid in January before the account: the trial opens at sign-in, and the welcome mail says what it opens
  await pay({ txn: "T-W1", email: "wafa@x.com", level: "advanced", sessions: 4 });
  const W = (await student("wafa", "wafa@x.com", "advanced")).ck;
  h = await home(W); ok(h.bots && h.botsTrial && !h.lab, "W: paid before the account -> the trial opens at sign-in");
  await wait(400); ok(mailTo("wafa@x.com", /ימי ניסיון במשחק מול הבוטים ובדוח הניתוח/).length >= 1, "W: the welcome mail names the bots and the report");
  ok(mailTo("wafa@x.com", /דוח ניתוח לידיים שלך/).length >= 1, "welcome mail: a line on the hand report");
  const TRY = "הם נפתחים לבד ל-7 ימי ניסיון עם הקנייה הראשונה של אימון או כרטיסייה.";
  { const m = plain((mailTo("wafa@x.com", /ברוך הבא/)[0] || {}).html);
    ok(/משחק מול בוטים שמתאימים/.test(m) && !/חדר כושר|חדר הכושר|ספריית ידיים/.test(m) && /5 ידיים לתרגול חינם במעבדה/.test(m), "W: the welcome mail lists the bots and the report, and no gym or library (the lab is closed)"); }

  /* ---- 2b. sessions loaded by hand and taken back ---- */
  const T = (await student("tami", "tami@x.com", "advanced")).ck; await wait(300);
  { const m = plain((mailTo("tami@x.com", /ברוך הבא/)[0] || {}).html);
    ok(m.includes("יש גם משחק מול בוטים ודוח ניתוח לידיים שלך. " + TRY) && !/משחק מול בוטים שמתאימים|חדר כושר/.test(m), "T: nothing bought: the welcome mail says how the bots and the report open"); }
  ok((await opens(T)) === TRY, "T: the locked box says the same " + (await opens(T)));
  r = await load("tami@x.com", 2, 1); h = await home(T); ok(r.j.ok && /7 ימי ניסיון/.test(r.j.msg) && h.bots && h.botsTrial && (await opens(T)) === "", "T: a single loaded by hand opens the trial");
  const u0 = await userOf("tami@x.com");
  const sub = await (async () => { const t = (await req("GET", "/admin", admin)).t, a = t.indexOf("function subCell"), b = t.indexOf("const pext", a); return new Function("fd", t.slice(a, b) + "; return subCell")((x) => new Date(x).toLocaleDateString("he-IL")); })();
  ok(u0.acc.locked && !u0.acc.until && /אין מנוי/.test(sub(u0)) && !/הסתיים/.test(sub(u0)), "T: a trial of the bots is not shown as a lab that ended " + sub(u0));
  ok(/הסתיים/.test(sub({ subUntil: 1000, acc: { until: 1000 } })) && /ניסיון עד/.test(sub({ subUntil: -1, trialUntil: Date.now() + DAY, acc: { trial: true } })), "the lab column: a lab that ended, and a lab trial, are still shown");
  r = await load("tami@x.com", 2, -1); h = await home(T);
  ok(r.j.ok && /הניסיון שנפתח עם הטעינה הזו נסגר/.test(r.j.msg) && !h.bots && !h.report, "T: the single is taken back: the trial it opened closes, and the admin sees it " + r.j.msg);
  ok(!(await userOf("tami@x.com")).trialWhat && (await opens(T)) === TRY, "T: the trial was not used up");
  r = await req("GET", "/api/admin/log?what=trial-off", admin); ok(r.j.list.length === 1 && r.j.list[0].email === "tami@x.com" && r.j.list[0].by === "system", "log: the trial that closed");
  await load("tami@x.com", 2, 4); ok((await home(T)).botsTrial, "T: a real purchase opens the trial again");
  r = await load("tami@x.com", 2, -3); ok(r.j.ok && !/נסגר/.test(r.j.msg) && (await home(T)).bots, "T: a part taken back closes nothing");
  await load("tami@x.com", 2, -1); ok(!(await home(T)).bots, "T: the rest taken back too: closed");
  await load("tova@x.com", 1, 1); await load("tova@x.com", 1, -1);
  ok(!(await home((await student("tova", "tova@x.com", "basic")).ck)).bots, "loaded and taken back before the account: the first sign-in opens nothing");
  ok((await opens(F)) === TRY.replace("הראשונה", "הבאה"), "F: bought before, and no trial was opened: the next purchase opens it " + (await opens(F)));

  /* ---- 3. the group link and the gift: one session, no trial ---- */
  r = await req("GET", "/api/admin/gift", admin); ok(r.j.ok && !r.j.code && r.j.used === 0 && r.j.max === 25, "gift: no link yet, 0 of 25");
  r = await req("POST", "/api/admin/gift/link", admin, {}); const code = r.j && r.j.code;
  ok(code && r.j.link === "https://lab.example/g/" + code, "gift: a link made in the admin center " + (r.j && r.j.link));
  r = await req("GET", "/g/" + code, ""); const grp = cookies(r);
  ok(r.s === 302 && /quiz\.html\?g=/.test(r.h.get("location")) && /op_grp=/.test(grp), "gift: the link marks the browser and leads to the quiz " + r.h.get("location"));
  r = await req("GET", "/g/WRONG123", ""); ok(r.s === 302 && !/op_grp=/.test(cookies(r)) && !/g=/.test(r.h.get("location")), "gift: a wrong code marks nothing");
  const G1 = await student("gal", "gal@x.com", "advanced", { group: code });
  ok(G1.quiz.gift === true, "G1: the quiz with the group mark keeps a place");
  r = await req("GET", "/api/book/me", G1.ck); ok(r.j.cards[2] === 1, "G1: one session at the quiz level on the card");
  h = await home(G1.ck); ok(h.gift && h.gift.lv === 2 && !h.bots && !h.lab, "G1: the gift opens no trial (bots and lab closed)");
  await wait(300); ok(mailTo("gal@x.com", /אימון מתנה מחכה לך/).length === 1, "G1: a mail on how to book the gift");
  const G2 = await student("gil", "gil@x.com", "basic", { ck: grp });
  r = await req("GET", "/api/book/me", G2.ck); ok(r.j.cards[1] === 1, "G2: came by the link, quiz with no mark: the browser's mark gives the gift");
  r = await req("GET", "/api/admin/gift", admin); ok(r.j.used === 2 && r.j.list.every((x) => x.st === "given") && r.j.list.map((x) => x.src).join() === "quiz,link", "gift: 2 of 25, by quiz and by link");
  ok((await cfg({ gift: { max: 2 } })).j.changed === 1, "settings: gifts limited to 2");
  const G3 = await student("gur", "gur@x.com", "basic", { group: code, ck: grp });
  ok(G3.quiz.gift === false, "G3: no place left");
  r = await req("GET", "/api/book/me", G3.ck); ok(!r.j.cards[1], "G3: no gift");
  r = await req("POST", "/api/admin/gift/add", admin, { email: "gefen@x.com", level: 1, why: "חברה בקבוצה" }); ok(r.j.ok && !r.j.given && r.j.used === 3, "gift by hand for an e-mail with no account: kept (past the limit)");
  const G4 = await student("gefen", "gefen@x.com", "basic");
  r = await req("GET", "/api/book/me", G4.ck); ok(r.j.cards[1] === 1, "G4: the gift loads at the first sign-in");
  const g3u = (await userOf("gur@x.com")).user;
  r = await req("POST", "/api/admin/gift/add", admin, { user: g3u, why: "ידני" }); ok(r.j.ok && r.j.given, "gift by hand for a student with an account: given now");
  ok((await req("POST", "/api/admin/gift/add", admin, { user: g3u })).s === 409, "gift: the same student twice is refused");
  const row3 = (await req("GET", "/api/admin/gift", admin)).j.list.find((x) => x.user === g3u);
  r = await req("POST", "/api/admin/gift/remove", admin, { id: row3.id, why: "טעות" }); ok(r.j.ok && r.j.back, "gift removed: the unused session leaves the card");
  r = await req("GET", "/api/book/me", G3.ck); ok(!r.j.cards[1], "G3: the card is back to 0");
  ok(!(await home(G3.ck)).gift, "G3: the home no longer shows a gift");
  r = await req("GET", "/api/admin/log?what=gift-out", admin); ok(r.j.list.length === 1 && r.j.list[0].why === "טעות", "log: the removal with its reason");
  await cfg({ gift: { on: false } });
  r = await req("GET", "/g/" + code, ""); ok(r.s === 302 && !/op_grp=/.test(cookies(r)), "gift off: the link marks nothing");
  r = await quiz({ name: "תלמיד גיל", email: "gay@x.com", level: "basic", group: code }); ok(r.j.ok && r.j.gift === false, "gift off: the quiz keeps no place");

  /* ---- 4. February: the card opens the bots and the report, 30 or 60 days; a single opens nothing ---- */
  await clock({ set: IL(2027, 2, 3, 10) }); // Wednesday 3.2.2027
  const Bc = (await student("bar", "bar@x.com", "advanced")).ck;
  await pay({ txn: "T-B1", email: "bar@x.com", level: "advanced", sessions: 4 });
  h = await home(Bc); ok(h.bots && h.report && !h.lab && !h.botsTrial && near(h.botsUntil, 30), "B: a 4-pack in February: bots and report for 30 days, no trial, no lab");
  await wait(300); ok(mailTo("bar@x.com", /עם הכרטיסייה פתוחים לך המשחק מול הבוטים ודוח הניתוח/).length === 1, "B: the payment mail says what the card opened");
  ok(mailTo("bar@x.com", /נטענו <b>4<\/b> אימונים לכרטיסייה של רמת מתקדמים, בתוקף עד 3\.5\.2027\./).length === 1 && h.cardExp && h.cardExp.until === "3.5.2027", "B: the mail and the home say until when the sessions are good: 3 months");
  await pay({ txn: "T-B2", email: "bar@x.com", level: "advanced", sessions: 8 });
  h = await home(Bc); ok(near(h.botsUntil, 90), "B: an 8-pack on top adds 60 days to what is left (90)");
  k = await card("email=bar@x.com"); ok(k.bots.src === "card" && !k.trial, "B: the student card: from the card, no trial");
  const Cc = (await student("chen", "chen@x.com", "basic")).ck;
  await pay({ txn: "T-C1", email: "chen@x.com", level: "basic", sessions: 1 });
  h = await home(Cc); ok(!h.bots && !h.report && !h.lab, "C: a single opens nothing");
  await wait(300); ok(!mailTo("chen@x.com", /פתוחים לך|ימי ניסיון/).length, "C: the payment mail promises nothing");
  ok(mailTo("chen@x.com", /נטען <b>אימון אחד<\/b> לכרטיסייה של רמת בסיס\./).length === 1 && h.cards === 1 && !h.cardExp, "C: a single has no end date, in the mail and at home");
  // paid before the account: counted once, at sign-in
  await pay({ txn: "T-D1", email: "dana@x.com", level: "basic", sessions: 8 });
  const D = (await student("dana", "dana@x.com", "basic")).ck;
  h = await home(D); ok(h.bots && near(h.botsUntil, 60), "D: an 8-pack before the account: 60 days from the first sign-in");
  const dUntil = h.botsUntil; r = await signinAgain("dana", "dana@x.com");
  ok(r.j && r.j.ok && (await home(D)).botsUntil === dUntil, "D: a second sign-in does not count the purchase again");
  // a load by hand counts as a purchase, and goes to the log
  r = await req("POST", "/api/book/admin/credit", admin, { email: "chen@x.com", level: 1, n: 4, note: "שולם בהעברה" });
  ok(r.j.ok && /פתוחים לתלמיד המשחק מול הבוטים ודוח הניתוח/.test(r.j.msg), "C: a 4-pack loaded by hand opens 30 days, and the admin sees it " + r.j.msg);
  r = await req("POST", "/api/book/admin/credit", admin, { email: "chen@x.com", level: 1, n: 1, note: "בדיקה" });
  ok(r.j.ok && !/פתוחים|ניסיון/.test(r.j.msg), "a load that opens nothing says nothing about access " + r.j.msg);
  h = await home(Cc); ok(h.bots && near(h.botsUntil, 30), "C: bots and report open after the load");
  r = await req("GET", "/api/admin/log?email=chen@x.com", admin);
  ok(r.j.list.some((x) => x.what === "credit" && x.to.add === 4 && x.why === "שולם בהעברה") && r.j.list.some((x) => x.what === "access" && x.by === "system"), "log: the load and what it opened");
  // validity of sessions on the card, set in the admin center (new loads only)
  ok((await cfg({ valid: { m4: 2 } })).j.changed >= 1, "settings: a 4-pack valid 2 months");
  await pay({ txn: "T-C2", email: "chen@x.com", level: "basic", sessions: 4 });
  r = await req("GET", "/api/book/me", Cc); ok(r.j.exp[1] && r.j.exp[1].until === "3.4.2027", "C: the new 4-pack is valid until 3.4.2027 " + JSON.stringify(r.j.exp));
  k = await card("email=chen@x.com"); ok(k.book.lots.filter((x) => x.exp).length === 2 && k.book.lots.some((x) => new Date(x.exp).toISOString().startsWith("2027-05-03")), "C: the 4-pack loaded before keeps its 3 months");
  r = await req("GET", "/api/admin/log?what=cfg", admin); ok(r.j.list.some((x) => x.key === "valid.m4" && x.to === 2), "log: the change of the validity");
  await cfg({ valid: null });
  ok((await req("GET", "/api/admin/cfg", admin)).j.eff.valid[4] === 3, "settings: back to 3 months");
  // a card taken back: the days it added go, the days of another card stay
  const Lc = (await student("lior", "lior@x.com", "basic")).ck; const OPEN2 = "הם נפתחים לבד עם הקנייה: 30 יום עם 4 אימונים, 60 יום עם 8 אימונים.";
  ok((await opens(Lc)) === OPEN2, "February: the locked box says what each card opens " + (await opens(Lc)));
  await load("lior@x.com", 1, 4); await load("lior@x.com", 1, 8); ok(near((await home(Lc)).botsUntil, 90), "L: a 4-pack and an 8-pack by hand: 90 days");
  r = await load("lior@x.com", 1, -8); h = await home(Lc); ok(near(h.botsUntil, 30) && /ירדו/.test(r.j.msg), "L: the 8-pack taken back: 30 days stay " + r.j.msg);
  r = await load("lior@x.com", 1, -4); h = await home(Lc); ok(!h.bots && /נסגרו/.test(r.j.msg) && (await opens(Lc)) === OPEN2, "L: the 4-pack too: closed " + r.j.msg);
  // card access off
  await cfg({ card: { on: false } });
  const Hc = (await student("hila", "hila@x.com", "basic")).ck; await pay({ txn: "T-H1", email: "hila@x.com", level: "basic", sessions: 4 });
  ok(!(await home(Hc)).bots, "card access off: a purchase opens nothing");
  await cfg({ card: { on: true } });

  /* ---- 5. the student card, notes, actions and the log ---- */
  await pay({ txn: "T-P1", email: "pending@x.com", level: "top", sessions: 4 });
  k = await card("email=bar@x.com");
  ok(k.ok && k.name === "bar" && k.phone && k.quiz && k.quiz.level === 2 && k.book.cards[2] === 12 && k.book.ledger.length >= 2 && k.log.some((x) => x.what === "access"), "student card: details, quiz, card, history and log");
  k = await card("email=pending@x.com"); ok(k.ok && !k.user && k.book.cards[3] === 4, "student card: bought with no account yet");
  r = await req("GET", "/api/admin/players", admin); ok((r.j.pending || []).some((x) => x.email === "pending@x.com") && r.j.list.every((x) => "phone" in x), "students list: who bought with no account, and phones");
  const bu = (await userOf("bar@x.com")).user;
  r = await req("POST", "/api/admin/player/note", admin, { user: bu, text: "רוצה אימון בערב" }); ok(r.j.ok, "a note on a student");
  r = await req("POST", "/api/admin/player/bots/extend", admin, { user: bu, days: 10, why: "פיצוי" }); ok(r.j && r.j.ok, "bots and report +10 days by hand");
  k = await card("user=" + bu);
  ok(k.notes[0].text === "רוצה אימון בערב" && k.bots.src === "admin", "student card: the note, and the source is now the admin");
  const ex = k.log.find((x) => x.what === "player" && x.act === "bots/extend");
  ok(ex && ex.why === "פיצוי" && ex.to.botsUntil > ex.from.botsUntil, "log: the action with the values before and after and the reason");
  r = await req("GET", "/api/admin/log?user=" + bu, admin); ok(r.j.list.length >= 3 && r.j.list.every((x) => x.user === bu || x.email === "bar@x.com"), "log: filtered by student");

  /* ---- 6. the price list for the site ---- */
  await cfg({ prices: { from: "2020-01-01", to: "2099-12-31", reg: { "2-4": 870, "1-1": 250 } } });
  r = await req("GET", "/api/public/prices", "");
  const it = (lv, n) => (r.j.items || []).find((x) => x.level === lv && x.sessions === n) || {};
  ok(r.j.ok && r.j.launch.on && it("advanced", 4).price === 650 && it("advanced", 4).off === 25 && it("top", 4).price === 790 && it("basic", 1).price === 200, "prices: launch prices (fixed 650/790, or the regular less the percent) " + JSON.stringify(r.j.items));
  await cfg({ prices: { to: "2020-12-31" } });
  r = await req("GET", "/api/public/prices", ""); ok(!r.j.launch.on && it("advanced", 4).price === 870 && !it("top", 4).price, "prices: after the launch, the regular price (and only filled prices)");
  r = await req("OPTIONS", "/api/public/prices", "", null, { Origin: "https://site.example" }); ok(r.s === 204, "prices: the site's browser may read them");

  /* ---- 7. the admin page ---- */
  r = await req("GET", "/admin", ""); ok(/tb7[^>]*>הגדרות/.test(r.t) && /\/admin\/crm\.js/.test(r.t), "admin page: the settings and log tabs");
  r = await req("GET", "/admin/crm.js", ""); ok(r.s === 200 && /CRM\.card/.test(r.t), "admin page: the CRM script is served");
  ok((await req("GET", "/api/admin/cfg", "")).s === 401, "the settings need the admin");

  srv.kill(); await wait(150);
  if (/TypeError|ReferenceError|SyntaxError/.test(log)) { fails++; console.log("FAIL server errors:\n" + log.split("\n").filter((l) => /Error/.test(l)).slice(0, 8).join("\n")); }
  console.log(fails ? `\n${fails} FAILED` : "\nALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL", e.stack); srv.kill(); process.exit(1); });
