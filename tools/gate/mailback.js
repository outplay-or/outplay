// usage: node tools/gate/mailback.js <repo> [port] [smtpPort]
// Mails that could not leave are never lost. A fake SMTP server refuses the old password (as Gmail does), and:
//  1. every mail waits: welcome, gift, a booked seat, a reminder, a session's summary; the admin center and the status page say so,
//     the coach sees that it will be tried again, and the login is not tried again and again;
//  2. the server starts with the new password: each mail arrives once, the summary with everything inside; a reminder whose
//     session began is not sent; an address the service refuses is tried once and listed, one with a full mailbox is tried again;
//     a summary too big for its mailbox goes without the attachments; welcome mails that were lost by an older version go out;
//  3. the coach's own send carries the pictures, the videos and the homework, and never doubles the automatic mail;
//  4. the connection drops, or the login is refused in the middle: mails wait and go out by themselves, or with the admin's button.
// Made-up people and addresses only; nothing leaves this machine.
const cp = require("child_process"), fs = require("fs"), path = require("path"), crypto = require("crypto"), net = require("net"), os = require("os");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8231), SPORT = +(process.argv[4] || 2531), SECRET = "s3cret-back", SS = "site-secret", B = "http://127.0.0.1:" + PORT;
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), DAY = 86400000;
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const ck = (kind, val, name = "op_access") => `${name}=${encodeURIComponent(sign(`${kind}|${val}|${Date.now() + 400 * DAY}`))}`;
const admin = ck("admin", "1", "op_admin"), coach = ck("coach", "u:coach1");

/* ---------- the fake mail server ---------- */
// the new password as the mail service knows it, and as it is copied from Google's page: in four groups
const NEW = "abcdefghijklmnop", PASTED = "abcd\u00a0efgh ijkl\u00a0mnop ";
let PASS = NEW, DOWN = false; const got = [], S = { conn: 0, login: 0, bad: 0, big: 0, rcpt: {} };
const smtp = net.createServer((c) => {
  c.on("error", () => {}); S.conn++; if (DOWN) return c.destroy();
  let buf = "", mode = "cmd", to = ""; const say = (l) => c.write(l + "\r\n");
  say("220 fake ESMTP ready");
  c.on("data", (d) => {
    buf += d.toString("latin1");
    for (;;) {
      if (mode === "data") { const end = buf.indexOf("\r\n.\r\n"); if (end < 0) return; const raw = buf.slice(0, end); buf = buf.slice(end + 5); mode = "cmd";
        if (/^g4@/.test(to) && /Content-Type: (image|video)\//i.test(raw)) { S.big++; say("552 5.3.4 Your message exceeded the size limits. fake"); continue; }
        got.push(read(to, raw)); say("250 2.0.0 queued"); continue; }
      const i = buf.indexOf("\r\n"); if (i < 0) return;
      const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (mode === "user") { mode = "pass"; say("334 UGFzc3dvcmQ6"); continue; }
      if (mode === "pass") { mode = "cmd"; S.login++; if (Buffer.from(l, "base64").toString() === PASS) say("235 2.7.0 accepted"); else { S.bad++; c.write("535-5.7.8 Username and Password not accepted. For more information, go to\r\n535 5.7.8  https://support.google.com/mail/?p=BadCredentials fake\r\n"); } continue; }
      if (/^EHLO/i.test(l)) c.write("250-fake\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n");
      else if (/^AUTH LOGIN/i.test(l)) { mode = "user"; say("334 VXNlcm5hbWU6"); }
      else if (/^RCPT TO:/i.test(l)) { to = l.slice(8).replace(/[<>]/g, "").trim(); S.rcpt[to] = (S.rcpt[to] || 0) + 1; say(/^refused@/.test(to) ? "550-5.1.1 The email account <" + to + "> that you tried to reach does not exist.\r\n550 5.1.1 fake" : /^full@/.test(to) && S.rcpt[to] === 1 ? "452 4.2.2 The email account is over quota. fake" : "250 2.1.5 ok"); }
      else if (/^DATA/i.test(l)) { mode = "data"; say("354 go ahead"); }
      else if (/^QUIT/i.test(l)) { say("221 bye"); c.end(); }
      else say("250 ok");
    }
  });
});
const words = (v) => String(v || "").replace(/\?=\s+=\?/g, "?==?").replace(/=\?UTF-8\?B\?([^?]*)\?=/gi, (x, b) => Buffer.from(b, "base64").toString("utf8"));
function parse(raw) { const k = raw.indexOf("\r\n\r\n"), H = {}; raw.slice(0, k).replace(/\r\n[ \t]+/g, " ").split("\r\n").forEach((l) => { const j = l.indexOf(":"); if (j > 0) H[l.slice(0, j).toLowerCase()] = l.slice(j + 1).trim(); }); return { H, body: raw.slice(k + 4), type: String(H["content-type"] || "").split(";")[0].trim().toLowerCase() }; }
const kids = (m) => { const b = /boundary="?([^";]+)"?/i.exec(m.H["content-type"] || ""); return b ? m.body.split("--" + b[1]).slice(1).filter((s) => !s.startsWith("--")).map((s) => parse(s.replace(/^\r\n/, "").replace(/\r\n$/, ""))) : []; };
const flat = (m) => { const k = kids(m); return k.length ? k.flatMap(flat) : [m]; };
function read(to, raw) { const m = parse(raw), P = flat(m), h = P.find((x) => x.type === "text/html"), b = (x) => Buffer.from(x.body.replace(/\r\n/g, ""), "base64");
  return { t: Date.now(), to, subject: words(m.H.subject), html: h ? b(h).toString("utf8") : "", gifs: P.filter((x) => x.type === "image/gif").length, vids: P.filter((x) => x.type === "video/mp4").map((x) => b(x).toString()) }; }
const to = (a, re) => got.filter((m) => m.to === a && (!re || re.test(m.subject)));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(150); } return !!(await fn()); };

/* ---------- the server ---------- */
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opback-"));
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "SUMRM", expires: 0, created: 1 } }));
const pl = (u, name, o) => ({ user: u, name, google: u + "@x.com", avV: 0, created: 1, welcomed: 1, stats: { base: {}, sessions: {} }, ...o });
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify({ g1: pl("g1", "שחקן1"), g2: pl("g2", "שחקן2"), g3: pl("g3", "שחקן3"), g4: pl("g4", "שחקן4"),
  lost: pl("lost", "אבוד", { created: Date.now() - DAY, welcomed: undefined }), old: pl("old", "ותיק", { created: Date.now() - 9 * DAY, welcomed: undefined }) }));
let log = "", srv = null; const procs = []; process.on("exit", () => { for (const x of procs) try { x.kill("SIGKILL"); } catch {} });
async function start(pass) {
  const env = Object.assign({}, process.env, { PORT: String(PORT), SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", PUBLIC_URL: B, GOOGLE_CLIENT_ID: "test-client", SUBS_ON: "1", BOOK_TEST: "1", SITE_SECRET: SS, MIN_PLAYERS: "2",
    SMTP_HOST: "127.0.0.1", SMTP_PORT: String(SPORT), SMTP_USER: pass === PASTED ? " lab@example.com" : "other@example.com", SMTP_PASS: pass, MAIL_FROM: "OUTPLAY <lab@example.com>", MAIL_RETRY_MIN: "0.1", SUM_PICK_SEC: "0", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" });
  delete env.RESEND_API_KEY; delete env.OUTPLAY_INBOX;
  srv = cp.spawn("node", ["-r", path.join(__dirname, "mock-net.js"), "server.js"], { cwd: DIR, env }); procs.push(srv);
  srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
  return until(async () => { try { return (await fetch(B + "/api/config", { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } }, 30000);
}
async function req(m, u, c, body, h) { const r = await fetch(B + u, { method: m, redirect: "manual", headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h || {}), body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j: j || {}, t, h: r.headers }; }
const cookies = (r) => (r.h.getSetCookie ? r.h.getSetCookie() : []).map((c) => c.split(";")[0]).filter((c) => !/=$/.test(c)).join("; ");
const mailState = async () => (await req("GET", "/api/admin/overview", admin)).j.mail || {};
const has = (list, email, kind) => (list || []).filter((x) => x.to === email && (!kind || x.kind === kind)).length;
let ipN = 0;
async function student(n, email, o = {}) { // the quiz on the site, the sign-up link, the Google sign-in
  const raw = JSON.stringify(Object.assign({ ts: Date.now(), name: n, email, level: "advanced", phone: "0500000001" }, o.group ? { group: o.group } : {}));
  const q = (await req("POST", "/api/site/quiz", "", raw, { "X-Outplay-Signature": "sha256=" + crypto.createHmac("sha256", SS).update(raw).digest("hex") })).j, su = new URL(q.signup);
  const jc = cookies(await req("GET", su.pathname + su.search, ""));
  const r = await req("POST", "/api/player/google", jc, { credential: `tok:${email}:${email}:${n}` }, { "X-Forwarded-For": "10.0.0." + ++ipN }); return { ok: r.j.ok, ck: cookies(r) };
}
const F = { b: [], pot: 1.5, s: [[29.5, 0.5, 0, 0, 0], [29, 1, 0, 0, 0]], c: "פתיחת היד", d: 0 };
const hand = (h, net) => ({ h, net, head: "הגעה לשואודאון", names: ["שחקן", "בוט"], pos: ["SB", "BB"], btn: 0, hero: 0, ho: [["Ah", "Kd"], null], sh: [0, 0], fr: [F], why: "star" });
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.from([28, 2, 192, 3, 0, 0, 0]), crypto.randomBytes(400), Buffer.from([0x3b])]);
const media = async (tok, k) => { for (const n of [0, 1]) { await req("POST", "/api/session/gif", coach, { tok, n, h: k + n, data: GIF.toString("base64") }); await req("POST", "/api/session/video", coach, { tok, n, i: 0, cnt: 1, data: Buffer.from("video-" + k + n).toString("base64"), type: "video/mp4", size: 9 }); } };
const status = async (t) => (((await req("POST", "/api/session/mailstatus", coach, { toks: [t] })).j.list || [])[0] || {});
const whole = (m, k) => !!m && m.gifs === 2 && m.vids.join() === "video-" + k + "0,video-" + k + "1" && m.html.includes("שיעורי הבית של הנושא") && m.html.includes("התשובות לשיעורי הבית");

(async () => {
  await new Promise((r) => smtp.listen(SPORT, "127.0.0.1", r));
  /* ---- 1. the old password: nothing leaves, nothing is lost, and the admin knows ---- */
  ok(await start("old-password"), "server up, with a password the mail service refuses");
  await until(async () => (await mailState()).stopped, 6000);
  let M = await mailState();
  ok(M.stopped && M.why === "login" && M.since > 0 && /סיסמה/.test(M.whyHe) && /SMTP_PASS/.test(M.fix), "the admin center says at the start that the mails do not leave, and why " + JSON.stringify([M.whyHe]));
  ok(/SMTP_USER/.test(M.fix) && M.fix.includes("lab@example.com") && !M.fix.includes("other@"), "and that the login's address is not the one the mails leave from");
  ok((await req("GET", "/status", "")).t.includes("יש תקלה בחלק מהמערכת"), "the status page does not say that everything works");
  const code = (await req("POST", "/api/admin/gift/link", admin, {})).j.code;
  const A = await student("גל", "gal@x.com", { group: code }); ok(A.ok, "a new student signs up, with a gift session");
  await student("דחוי", "refused@x.com"); await student("מלא", "full@x.com"); await sleep(400);
  M = await mailState();
  ok(has(M.wait, "gal@x.com", "welcome") === 1 && has(M.wait, "gal@x.com", "gift") === 1 && has(M.wait, "refused@x.com", "welcome") === 1 && M.wait.every((x) => x.name), "the welcome mail and the gift mail wait, and the admin sees whose they are " + JSON.stringify(M.wait.map((x) => [x.name, x.kind])));
  const kc = (await req("GET", "/api/admin/player/card?email=gal@x.com", admin)).j; ok(kc.mail && !kc.mail.welcomed && kc.mail.list.wait.length === 2, "the student's card in the admin center shows them too");
  // a booked seat, and a reminder that will be too late
  const now = new Date(), d2 = new Date(Date.now() + 2 * DAY), ymd = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(d);
  const mk = async (date, time) => ((await req("POST", "/api/coach/sessions", admin, { coach: "coach1", date, time, level: 2, dur: 90, weeks: 1, title: "הגנה מה-BB" })).j.created || [{}])[0].id;
  const s1 = await mk(ymd(d2), "20:00"), s2 = await mk(ymd(new Date(Date.now() + 9 * DAY)), "20:00");
  await req("POST", "/api/book/admin/credit", admin, { email: "gal@x.com", level: 2, n: 4 });
  await req("POST", "/api/book/admin/credit", admin, { email: "g1@x.com", level: 2, n: 1 });
  const b1 = await req("POST", "/api/book", A.ck, { id: s1 }), b2 = await req("POST", "/api/book", A.ck, { id: s2 }), b3 = await req("POST", "/api/book", ck("pl", "g1"), { id: s1 });
  ok(b1.j.ok && b2.j.ok && b3.j.ok, "seats booked " + [b1.t, b2.t, b3.t].map((x) => x.slice(0, 60)).join(" | "));
  const IL = (d, h) => { const p = ymd(d).split("-").map(Number); return Date.UTC(p[0], p[1] - 1, p[2], h - 2, 0); };
  await req("POST", "/api/booktest/clock", admin, { set: IL(d2, 9) + 5 * 60000 }); // the morning of the first session: the reminder of the day
  M = await mailState(); ok(has(M.wait, "gal@x.com", "booked") === 2 && has(M.wait, "gal@x.com", "day") === 1, "the booking mails and the reminder wait " + JSON.stringify(M.wait.filter((x) => x.to === "gal@x.com").map((x) => x.kind)));
  // a session's summary: the videos are in, the mail cannot leave
  const HT = crypto.randomBytes(16).toString("hex");
  await req("POST", "/api/kv/set", coach, { key: "room_SUMRM_meta", value: JSON.stringify({ n: 6, modeKey: "d20", seats: ["דני", "שחקן1", "שחקן2", "שחקן3", "שחקן4", null], started: true, ended: false }) }, { "x-host-token": HT });
  const names = ["שחקן1", "שחקן2", "שחקן3", "שחקן4"], uids = {}, stats = {}, nets = {}, keyHands = {}; names.forEach((nm, i) => { uids[nm] = "p:g" + (i + 1); stats[nm] = { hands: 40, vpip: 20, pfr: 15 }; nets[nm] = 10 - i * 7; keyHands[nm] = [hand(10 * (i + 1), 5), hand(10 * (i + 1) + 1, -3)]; });
  const sum = (await req("POST", "/api/session/summary", coach, { room: "SUMRM", sid: "S1", hands: 40, durationMin: 60, uids, stats, net: nets, keyHands, topic: 1, lesson: 1 }, { "x-host-token": HT })).j;
  const tokOf = (u) => ((sum.list || []).find((x) => x.user === u) || { url: "/s/" }).url.split("/s/")[1], [t1, t2, t3, t4] = ["g1", "g2", "g3", "g4"].map(tokOf); ok(t1 && t2 && t3 && t4, "the session's summary is saved for 4 students");
  await media(t1, 10); await until(async () => (await status(t1)).state === "retry", 9000);
  let st = await status(t1); ok(st.state === "retry" && /סיסמה/.test(st.error || ""), "the coach sees that the summary mail did not leave yet and will be tried again " + JSON.stringify(st));
  await media(t2, 20); const cs = (await req("POST", "/api/session/email", coach, { sid: "S1", users: ["g2"] })).j.results || [];
  ok(cs[0] && !cs[0].ok && cs[0].kept && !/SMTP|535/.test(JSON.stringify(cs)), "the coach's own send: kept, with the reason in words " + JSON.stringify(cs));
  const sm = (await req("POST", "/api/admin/mail/sample", admin, { to: "sample@x.com" })).j; ok(!sm.ok && /סיסמה/.test(sm.error) && /SMTP_PASS/.test(sm.error), "the sample tells the admin what to do " + sm.error);
  ok(got.length === 0 && S.bad <= 4, "nothing left, and the login was tried only " + S.bad + " times");

  /* ---- 2. the new password: everything that waited goes out, once ---- */
  srv.kill("SIGTERM"); await sleep(900); const off = IL(d2, 20) + 10 * 60000 - Date.now();
  ok(await start(PASTED), "the server starts again with the new password, pasted with the spaces that Google shows");
  await req("POST", "/api/booktest/clock", admin, { set: Date.now() + off }); // 10 minutes into the first session
  await until(async () => to("g1@x.com", /הסיכום/).length && to("g2@x.com", /הסיכום/).length && to("gal@x.com", /ברוך הבא/).length && to("lost@x.com").length && !(await mailState()).wait.length, 90000);
  await sleep(1500);
  ok(to("gal@x.com", /ברוך הבא/).length === 1 && to("gal@x.com", /אימון מתנה/).length === 1, "the welcome mail and the gift mail arrived, once each");
  ok(to("gal@x.com", /נרשמת לאימון/).length === 1 && !to("gal@x.com", /תזכורת/).length, "the booking mail of the session to come arrived; the mail and the reminder of the session that began were not sent " + JSON.stringify(to("gal@x.com").map((m) => m.subject)));
  ok(to("lost@x.com", /ברוך הבא/).length === 1 && !to("old@x.com").length, "a welcome mail that an older version lost goes out (3 days back, not more)");
  ok(to("g1@x.com", /הסיכום/).length === 1 && whole(to("g1@x.com", /הסיכום/)[0], 10), "the summary arrived once, with the pictures, the videos and the homework " + JSON.stringify(to("g1@x.com").map((m) => [m.subject, m.gifs, m.vids])));
  ok(to("g2@x.com", /הסיכום/).length === 1 && whole(to("g2@x.com", /הסיכום/)[0], 20), "the one the coach sent arrived once too, with everything inside");
  M = await mailState();
  ok(!M.stopped && !M.wait.length && has(M.dead, "refused@x.com", "welcome") === 1 && S.rcpt["refused@x.com"] === 1, "an address the service refuses is tried once and listed for the admin " + JSON.stringify(M.dead.map((x) => [x.kind, x.why])));
  ok(M.dead.some((x) => x.to === "gal@x.com" && x.kind === "day" && /עבר הזמן/.test(x.why)), "the reminder that was too late is listed too");
  ok((await req("GET", "/status", "")).t.includes("הכל עובד"), "the status page: everything works"); ok((await status(t1)).state === "sent", "the coach sees the summary was sent");

  ok(to("full@x.com", /ברוך הבא/).length === 1 && S.rcpt["full@x.com"] === 2, "a full mailbox: tried again a little later, and it arrived");
  await media(t4, 40); await until(() => to("g4@x.com").length > 0, 9000); const m4 = to("g4@x.com");
  ok(m4.length === 1 && S.big === 1 && !m4[0].gifs && !m4[0].vids.length && m4[0].html.includes("/v/" + t4 + "/0") && m4[0].html.includes("שיעורי הבית של הנושא") && !m4[0].html.includes("cid:"), "a mailbox that refuses the big mail gets the summary without the attachments, with links to the videos");

  /* ---- 3. the coach's button and the automatic mail together ---- */
  await Promise.all([media(t3, 30), sleep(300)]); const two = await Promise.all([0, 1, 2].map(() => req("POST", "/api/session/email", coach, { sid: "S1", users: ["g3"] })));
  await sleep(7500); ok(to("g3@x.com", /הסיכום/).length === 1 && whole(to("g3@x.com", /הסיכום/)[0], 30) && two.every((r) => r.j.results[0].ok), "the coach pressed three times while the automatic mail was due: one mail, with everything inside");
  const again = (await req("POST", "/api/session/email", coach, { sid: "S1", users: ["g3"], force: true })).j.results[0]; ok(again.ok && to("g3@x.com", /הסיכום/).length === 2 && whole(to("g3@x.com", /הסיכום/)[1], 30), "sent again on purpose: the same full mail");

  /* ---- 4. a dropped connection, and a login refused in the middle ---- */
  DOWN = true; const C = await student("חן", "chen@x.com"); await until(async () => (await mailState()).stopped, 5000); M = await mailState();
  ok(C.ok && M.stopped && M.why === "net" && has(M.wait, "chen@x.com") === 1, "no connection: the mail waits " + JSON.stringify([M.whyHe, M.wait.length]));
  DOWN = false; ok(await until(() => to("chen@x.com").length === 1, 15000), "the connection is back: it went out by itself");
  PASS = "other"; await student("טל", "tal@x.com"); await until(async () => (await mailState()).stopped, 5000); const n0 = S.login; await student("רון", "ron@x.com"); await sleep(500);
  M = await mailState(); ok(M.stopped && M.why === "login" && !/SMTP_USER/.test(M.fix) && M.wait.length === 2 && S.login === n0, "refused again: two mails wait, and the second one did not try the login");
  const r0 = (await req("POST", "/api/admin/mail/retry", admin, {})).j.mail; ok(r0.stopped && r0.wait.length === 2, "the admin's button while it is still refused: they stay");
  PASS = NEW; const r1 = (await req("POST", "/api/admin/mail/retry", admin, {})).j.mail;
  ok(!r1.stopped && await until(() => to("tal@x.com").length === 1 && to("ron@x.com").length === 1, 4000), "the admin's button once it works: both went out");
  const w = (await req("GET", "/api/admin/players", admin)).j.list.find((x) => x.google === "old@x.com"), w1 = (await req("POST", "/api/admin/mail/welcome", admin, { user: w.user })).j; ok(w1.ok && to("old@x.com", /ברוך הבא/).length === 1, "the admin can send a student the welcome mail");
  ok(!/@x\.com/.test(log), "no address in the server's log"); ok(!/TypeError|ReferenceError|unhandledRejection/.test(log), "server log clean");
  srv.kill(); smtp.close(); await sleep(200); console.log(fails ? `MAILBACK FAIL ${fails}` : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e.stack, "\n" + log.slice(-2500)); process.exit(1); });
