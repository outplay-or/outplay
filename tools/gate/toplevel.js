// usage: node tools/gate/toplevel.js <repo> [port] [screenshot dir]
// Top players get what the advanced level has: a top card (or the gift at top) pays for an advanced session and gets it back when the
// seat or the session is cancelled, also from the waitlist and from a payment made on the session's page; the lists (the site's,
// the level page, /my, the student's home, the mails) show both levels, the coach and the admin see who is a top player; an
// advanced card never opens a top session. In the topic homework a top student also practises the advanced questions.
// And the level of an account: it follows the quiz (or what was bought) when nothing set it, with the older accounts put right
// at the start of the server. Synthetic players only.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8300), OUT = process.argv[4] && path.resolve(process.argv[4]), B = "http://127.0.0.1:" + PORT;
const SECRET = "s3cret-top", PAY = "pay-secret", SITE = "site-secret", DAY = 86400000;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "optop-")), MAILS = path.join(RUN, "mails.jsonl"), DATA = path.join(RUN, "acc.json"); fs.writeFileSync(MAILS, "");
const HW = JSON.parse(fs.readFileSync(path.join(DIR, "content/homework.json"), "utf8")), spotsOf = (t, lv) => HW.spots.filter((x) => x.topic === t && x.lv === lv);
let fails = 0; const T0 = Date.now(), ok = (c, m) => { if (!c) fails++; console.log(c ? "ok  " : "FAIL", ((Date.now() - T0) / 1000).toFixed(0).padStart(3) + "s", m); return c; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url"), ck = (k, v, n = "op_access") => `${n}=${encodeURIComponent(sign(`${k}|${v}|${Date.now() + DAY * 400}`))}`;
const pl = (u) => ck("pl", u), coach = ck("coach", "u:coach1"), admin = ck("admin", "1", "op_admin");
const ilDate = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(new Date(ms)), D = (n) => ilDate(Date.now() + n * DAY);
// ---- the players, as they are saved before this version starts ----
const P = {}, mk = (u, name, o) => (P[u] = Object.assign({ user: u, name, google: u + "@x.com", avV: 0, created: Date.now() - 9 * DAY, stats: { base: {}, sessions: {} } }, o));
const was = { tier: 1, trialStart: Date.now() - DAY, trialUntil: Date.now() + 6 * DAY, subUntil: -1, botsUntil: -1 }; // what the first purchase used to write
mk("gali", "גלי", { tier: 3, subUntil: -1, botsUntil: -1, viaLink: "top", intake: { level: 3 } }); // top, came by the level link
mk("bar", "בר", { tier: 2, subUntil: -1, botsUntil: -1, viaLink: "advanced", intake: { level: 2 } }); // advanced, with a card of 4
mk("gil", "גיל", { tier: 3, subUntil: -1, botsUntil: -1, viaLink: "top", intake: { level: 3 } }); // top, with a top card and one advanced session
mk("hadas", "הדס", { tier: 1, subUntil: -1, botsUntil: -1, viaLink: "basic", intake: { level: 1 } }); // basics
mk("rotem", "רותם", { tier: 3, subUntil: -1, botsUntil: -1, viaLink: "top", intake: { level: 3 } }); // top, waits for a seat
mk("noa", "נועה", { tier: 3, subUntil: -1, botsUntil: -1, intake: { level: 1 } }); // the admin moved this one from basics to top
mk("fix1", "מיכל", Object.assign({}, was, { intake: { level: 3 } })); // the quiz said top, the purchase wrote basics
mk("fix2", "עידן", Object.assign({}, was, {})); // no quiz, bought advanced sessions
mk("fix3", "אביב", Object.assign({}, was, { viaLink: "lab", intake: { level: 2 } })); // came from a drill link in the lab, the quiz said advanced
mk("keep1", "שחר", Object.assign({}, was, { intake: { level: 3 } })); // the admin set basics by hand
mk("keep2", "אורן", Object.assign({}, was, { viaLink: "basic", intake: { level: 2 } })); // the level link set it
mk("keep3", "ליאור", Object.assign({}, was, { subUntil: Date.now() + 20 * DAY, intake: { level: 2 } })); // a lab subscription at basics
mk("keep4", "טליה", Object.assign({}, was, { intake: { level: 1 } })); // basics by the quiz too
for (let i = 1; i <= 8; i++) mk("full" + i, "מלא" + i, { tier: 2, subUntil: -1, botsUntil: -1, intake: { level: 2 } });
fs.writeFileSync(DATA, JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "TOPRM", expires: 0, created: 1 } }));
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
const start9 = Date.now() + 9 * DAY - (Date.now() % 3600000);
fs.writeFileSync(path.join(RUN, "sessions.json"), JSON.stringify({ sessions: { FULLADV1: { id: "FULLADV1", coach: "coach1", level: 2, start: start9, dur: 90, title: "", min: 5, max: 8, wait: 2, flags: {}, status: "open", topic: 0, wl: [],
  bk: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ email: `full${i}@x.com`, user: "full" + i, name: "מלא" + i, at: 1, status: "booked" })) } },
  cards: { "bar@x.com": { 1: 0, 2: 4, 3: 0 }, "gil@x.com": { 1: 0, 2: 1, 3: 4 }, "hadas@x.com": { 1: 2, 2: 0, 3: 0 }, "rotem@x.com": { 1: 0, 2: 0, 3: 1 }, "noa@x.com": { 1: 0, 2: 0, 3: 1 }, "fix1@x.com": { 1: 0, 2: 0, 3: 4 }, "fix2@x.com": { 1: 0, 2: 4, 3: 0 } },
  ledger: [{ t: Date.now() - DAY, email: "fix2@x.com", lv: 2, n: 4, why: "pay", ref: "old1" }], txns: { old1: { t: Date.now() - DAY, email: "fix2@x.com", lv: 2, n: 4 } }, phones: {} }));
fs.mkdirSync(path.join(RUN, "archive"));
fs.writeFileSync(path.join(RUN, "archive", "outplay_adminlog.json"), JSON.stringify([{ t: Date.now() - DAY / 2, by: "admin", what: "player", act: "tier", user: "keep1", name: "שחר", email: "keep1@x.com", from: { tier: 3 }, to: { tier: 1 }, why: "ביקש" }]));

const env = Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: DATA, ADMIN_PASSWORD: "adminpw", BOOK_TEST: "1", LAB_TEST: "1", SUBS_ON: "1", PAY_SECRET: PAY, SITE_SECRET: SITE, GOOGLE_CLIENT_ID: "test-client", RESEND_API_KEY: "test", MAIL_FROM: "OUTPLAY <lab@example.com>", MOCK_MAIL_LOG: MAILS,
  PUBLIC_URL: B, SITE_URL: "https://site.test", PAY_URL_ADVANCED: "https://pay.test/adv", PAY_URL_TOP: "https://pay.test/top", SUM_PICK_SEC: "0", MAIL_RETRY_MIN: "0.1", TRIAL_DAYS: "7", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" });
let log = ""; const procs = []; process.on("exit", () => { for (const x of procs) try { x.kill("SIGKILL"); } catch {} });
const boot = () => { const s = cp.spawn("node", ["-r", path.join(__dirname, "mock-net.js"), "server.js"], { cwd: DIR, env }); s.stdout.on("data", (d) => (log += d)); s.stderr.on("data", (d) => (log += d)); procs.push(s); return s; };
const up = async () => { for (let i = 0; i < 100; i++) { try { if ((await fetch(B + "/api/config")).ok) return true; } catch {} await wait(150); } return false; };
async function req(m, u, c, body, h = {}) { const r = await fetch(B + u, { method: m, redirect: "manual", headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h), body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j, t, ck: (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map((x) => x.split(";")[0]).filter((x) => !/=$/.test(x)).join("; ") }; }
const signed = (k, raw) => ({ "X-Outplay-Signature": "sha256=" + crypto.createHmac("sha256", k).update(raw).digest("hex") });
const pay = (o) => { const raw = JSON.stringify(o); return req("POST", "/api/pay/notify", "", raw, signed(PAY, raw)); };
const mails = (to, re) => fs.readFileSync(MAILS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((m) => m.to === to && (!re || re.test(m.subject) || re.test(m.html)));
const mailOf = async (to, re, ms = 9000) => { const t = Date.now(); while (Date.now() - t < ms) { const m = mails(to, re); if (m.length) return m[m.length - 1]; await wait(200); } return null; };
const plain = (h) => String(h || "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ").replace(/[\u2066-\u2069\u200e\u200f\u2060]/g, "").replace(/\s+/g, " ").replace(/ ([.,:])/g, "$1");
const me = async (u) => (await req("GET", "/api/book/me", pl(u))).j, home = async (c) => (await req("GET", "/api/home", c)).j || {}, card = async (u) => Object.values((await me(u)).cards).join("/");
const make = async (n, time, level, title) => (((await req("POST", "/api/coach/sessions", coach, { date: D(n), time, level, dur: 90, title: title || "", weeks: 1 })).j || {}).created || [{}])[0].id;
const book = (u, id) => req("POST", "/api/book", pl(u), { id }), cancel = (u, id) => req("POST", "/api/book/cancel", pl(u), { id });
const ids = (r) => ((r.j && r.j.sessions) || []).map((s) => s.id);

(async () => {
  let srv = boot(); ok(await up(), "server up");

  // ---- 1. accounts that an older version marked as basics are put right at the start, and only those ----
  let list = (await req("GET", "/api/admin/players", admin)).j.list, tier = (u) => (list.find((x) => x.user === u) || {}).tier;
  ok(tier("fix1") === 3 && tier("fix2") === 2 && tier("fix3") === 2, "marked basics by the first purchase: now top or advanced by the quiz, and advanced by the card " + [tier("fix1"), tier("fix2"), tier("fix3")]);
  ok(["keep1", "keep2", "keep3", "keep4"].every((u) => tier(u) === 1), "set by the admin, by the level link, by a lab subscription, or basics by the quiz: not touched");
  const lg = (await req("GET", "/api/admin/log?what=player", admin)).j.list.filter((e) => e.by === "system" && e.act === "tier");
  ok(lg.length === 3 && lg.every((e) => e.from.tier === 1 && e.why), "each one is in the action log, with the reason " + lg.map((e) => `${e.user}:${e.to.tier} ${e.why}`).join(", "));
  ok((await home(pl("fix1"))).level === 3, "their home shows the top level");

  // ---- 2. the calendar: one session of each level, and what the site and the level pages list ----
  const S1 = await make(2, "17:00", 1), A1 = await make(2, "19:30", 2, "הגנה מה-BB"), T1 = await make(3, "20:00", 3), A2 = await make(4, "18:00", 2);
  ok(S1 && A1 && T1 && A2, "four sessions on the calendar");
  const LS = {}; for (const l of ["basic", "advanced", "top", "3", ""]) LS[l] = await req("GET", "/api/public/sessions" + (l ? "?level=" + l : ""), "");
  ok(ids(LS.top).join() === [A1, T1, A2, "FULLADV1"].join() && ids(LS["3"]).join() === ids(LS.top).join(), "the site's list for top: the top session and the advanced ones, by date");
  ok(ids(LS.advanced).join() === [A1, A2, "FULLADV1"].join() && ids(LS.basic).join() === S1 && ids(LS[""]).length === 5, "advanced and basics: only their own; no level: all of them");
  const oT = Object.fromEntries(LS[""].j.sessions.map((s) => [s.id, s.openTo.join("+")])); ok(oT[S1] === "basic" && oT[A1] === "advanced+top" && oT[T1] === "top", "each session says which levels may book it " + JSON.stringify([oT[S1], oT[A1], oT[T1]]));
  let pg = plain((await req("GET", "/sessions/top", "")).t); ok(/שחקני טופ נכנסים גם לאימונים של מתקדמים, עם אותה כרטיסייה/.test(pg) && (pg.match(/רמת מתקדמים/g) || []).length === 3 && (pg.match(/· רמת טופ/g) || []).length === 1, "the level page for top: both levels, each session with its own");
  pg = plain((await req("GET", "/sessions/advanced", "")).t); ok(!/טופ/.test(pg) && /הגנה מה-BB/.test(pg), "the level page for advanced has no top session");

  // ---- 3. a gift at top: booked into an advanced session, cancelled, booked again ----
  let r = await req("POST", "/api/admin/gift/add", admin, { user: "gali", why: "בדיקה" }); ok(r.j && r.j.ok && r.j.given && (await card("gali")) === "0/0/1", "the gift is loaded on the top card");
  let m = await mailOf("gali@x.com", /אימון מתנה/); ok(m && /ברמת טופ\. אפשר להשתמש בו גם באימון של מתקדמים\./.test(plain(m.html)), "the gift mail says it is good for an advanced session too");
  let h = await home(pl("gali"));
  ok(h.level === 3 && h.cards === 1 && h.openMix === true && h.openTxt === "ברמות טופ ומתקדמים" && h.open.map((s) => s.id).join() === [A1, T1, A2, "FULLADV1"].join(), "the student's home: the gift, and sessions of both levels to book " + JSON.stringify([h.cards, h.openTxt, h.open.length]));
  pg = plain((await req("GET", "/book/" + A1, pl("gali"))).t);
  ok(/עם הכרטיסייה של טופ נכנסים גם לאימונים של מתקדמים\./.test(pg) && /שריון מקום \(אימון אחד מהכרטיסייה של טופ\)/.test(pg), "the page of an advanced session: the top card opens it");
  r = await book("gali", A1); ok(r.j && r.j.ok && r.j.booked && (await card("gali")) === "0/0/0", "booked, from the top card");
  m = await mailOf("gali@x.com", /נרשמת לאימון/); ok(m && /אימון אחד ירד מהכרטיסייה של רמת טופ\./.test(plain(m.html)), "the confirmation mail names the card that paid");
  r = await req("GET", "/api/lab/topics", pl("gali")); ok(r.j.mode === "card" && r.j.lv === 3, "the seat keeps the topic homework open at the top depth (the card is empty)");
  // who sees that this is a top player: the coach's list of today, the sessions board, the admin center
  r = await req("GET", "/api/coach/today", coach); ok(r.j.sessions.find((s) => s.id === A1).players.join() === "גלי (טופ)", "the coach's list: " + r.j.sessions.find((s) => s.id === A1).players);
  pg = (await req("GET", "/coach/sessions", coach)).t; ok(/גלי <span class="pill">טופ<\/span>/.test(pg), "the sessions board marks the top player");
  r = await req("GET", "/api/admin/overview", admin); ok(r.j.sessions.find((s) => s.id === A1).players.join() === "גלי (טופ)", "the admin center too");
  r = await cancel("gali", A1); ok(r.j && r.j.refunded && (await card("gali")) === "0/0/1", "cancelled in time: back on the top card, not on the advanced one");
  ok((await home(pl("gali"))).open.some((s) => s.id === A1), "and the session is offered again on the home");
  ok((await book("gali", A1)).j.booked, "booked again");

  // ---- 4. an advanced card stays in its level; the session's own card is used first ----
  r = await book("bar", T1); ok(r.s === 409 && r.j.nocredit && /בכרטיסייה של רמת טופ/.test(r.j.error) && (await card("bar")) === "0/4/0", "an advanced card does not open a top session");
  h = await home(pl("bar")); ok(!h.openMix && h.openTxt === "ברמת מתקדמים" && h.open.length === 3 && h.open.every((s) => s.levelHe === "מתקדמים"), "an advanced student's home: advanced sessions only");
  pg = plain((await req("GET", "/book/" + A1, pl("bar"))).t); ok(!/נכנסים גם לאימונים/.test(pg) && /שריון מקום \(אימון אחד מהכרטיסייה\)/.test(pg), "an advanced student sees the page as before");
  ok((await book("hadas", A1)).j.nocredit, "a basic card does not open an advanced session");
  ok((await book("gil", A1)).j.booked && (await card("gil")) === "0/0/4", "top and advanced sessions on the card: the advanced one goes first");
  ok((await book("gil", A2)).j.booked && (await card("gil")) === "0/0/3", "and then the top card");
  h = await home(pl("noa")); ok(h.level === 3 && h.cards === 1 && h.openMix, "moved to top by the admin after a basics quiz: the home follows the admin");
  pg = plain((await req("GET", "/my", pl("noa"))).t); ok(/אימונים פתוחים ברמות טופ ומתקדמים/.test(pg), "and so does /my");

  // ---- 5. the coach cancels: every card gets its own back, and the mail offers what this card opens ----
  r = await req("POST", "/api/coach/sessions/cancel", coach, { id: A1 }); ok(r.j && r.j.ok, "the coach cancels the advanced session");
  ok((await card("gali")) === "0/0/1" && (await card("gil")) === "0/1/3", "the gift is back at top, the other player's at advanced " + [await card("gali"), await card("gil")]);
  m = await mailOf("gali@x.com", /האימון בוטל/); const mt = plain(m && m.html); ok(/אימונים אחרים שאפשר לשריין עם הכרטיסייה שלך:/.test(mt) && /\(טופ\)/.test(mt) && /\(מתקדמים\)/.test(mt), "the mail lists sessions of both levels");
  m = await mailOf("gil@x.com", /האימון בוטל/); ok(/פתוח באותה רמה\./.test(plain(m && m.html)), "for the advanced session on the card: the same level, as before (this player already has a seat in the only other one)");

  // ---- 6. a full advanced session: the waitlist, and the seat that opens ----
  r = await book("rotem", "FULLADV1"); ok(r.j && r.j.waitlist && r.j.place === 1 && (await card("rotem")) === "0/0/1", "full: a top player joins the waitlist, nothing is taken from the card");
  ok((await cancel("full3", "FULLADV1")).j.ok, "a seat opens");
  r = await req("POST", "/api/book/accept", pl("rotem"), { id: "FULLADV1" }); ok(r.j && r.j.ok && (await card("rotem")) === "0/0/0", "the seat is taken with the top card");
  ok((await cancel("full4", "FULLADV1")).j.ok && /מקום אחד פנוי/.test(plain((await req("GET", "/book/FULLADV1", pl("gali"))).t)), "one place left is written in words");

  // ---- 7. from the quiz straight to a session's page, and a payment there ----
  const quiz = async (n, parts) => { const raw = JSON.stringify({ ts: Date.now(), name: n, email: n + "@x.com", level: "basic", parts, track: "full" }); return (await req("POST", "/api/site/quiz", "", raw, signed(SITE, raw))).j; };
  let ip = 0; const join = async (n, id, q) => (await req("POST", "/api/player/google", "", { credential: `tok:${n}0001:${n}@x.com:${n}`, book: id, q }, { "X-Forwarded-For": "10.0.0." + ++ip })).ck;
  let q = await quiz("sivan", { a: 4, b: 22, c: 8 }); ok(q.level === "top" && /\/sessions\/top/.test(q.sessions), "the quiz says top, and sends to the top sessions");
  let C = await join("sivan", A2, q.id); h = await home(C); ok(h.level === 3 && h.cards === 0 && h.open.some((s) => s.id === A2), "signed in from an advanced session's page: the level is top");
  pg = (await req("GET", "/book/" + A2, C)).t; ok(/אין לך אימונים פנויים בכרטיסייה\./.test(plain(pg)) && pg.includes(`href="https://pay.test/top?email=sivan%40x.com&amp;session=${A2}&amp;level=top"`) && /והכרטיסייה של טופ נטענת לחשבון/.test(plain(pg)), "an empty card: a top player pays for the top card, also from an advanced session's page");
  r = await pay({ txn: "top1", email: "sivan@x.com", level: "top", sessions: 4, session: A2 }); ok(r.j && r.j.credited === 4 && r.j.booked, "a top card bought from an advanced session's page: the seat is booked");
  h = await home(C); ok(h.level === 3 && h.cards === 3 && h.next[0] && h.next[0].id === A2, "3 left on the top card, the session is next");
  m = await mailOf("sivan@x.com", /נרשמת לאימון/); ok(m && /לכרטיסייה של רמת טופ, ואחד מהם שימש לשריון הזה\./.test(plain(m.html)), "the payment mail");
  q = await quiz("yarden", { a: 4, b: 20, c: 6 }); C = await join("yarden", A2, q.id);
  pg = (await req("GET", "/book/" + A2, C)).t; ok(pg.includes(`href="https://pay.test/adv?email=yarden%40x.com&amp;session=${A2}&amp;level=advanced"`) && !/הכרטיסייה של טופ/.test(plain(pg)), "an advanced player pays for the advanced card, as before");
  r = await pay({ txn: "adv1", email: "yarden@x.com", level: "advanced", sessions: 4, session: T1 });
  ok(q.level === "advanced" && r.j && r.j.credited === 4 && !r.j.booked, "an advanced card with a top session in the payment: loaded, not booked");
  await join("nadav", A2, ""); r = await pay({ txn: "adv2", email: "nadav@x.com", level: "advanced", sessions: 1, session: A2 }); ok(r.j && r.j.booked, "no quiz: an advanced session bought and booked");
  list = (await req("GET", "/api/admin/players", admin)).j.list; const byMail = (e) => (list.find((x) => x.google === e + "@x.com") || {}).tier;
  ok(byMail("sivan") === 3 && byMail("yarden") === 2 && byMail("nadav") === 2, "the level on the account: top and advanced by the quiz, advanced by what was bought " + [byMail("sivan"), byMail("yarden"), byMail("nadav")]);

  // ---- 8. the topic homework: a top student also has the advanced questions ----
  r = await req("GET", "/api/lab/topics", pl("gali")); const tp = Object.fromEntries(r.j.topics.map((t) => [t.id, t]));
  ok([1, 2, 3, 4, 5, 6].every((t) => tp[t].lv === 3 && tp[t].more.length === 1 && tp[t].more[0].lv === 2 && tp[t].more[0].n === spotsOf(t, 2).length) && !tp[7].more.length && !tp[8].more.length, "topics 1-6 have the advanced questions too; 7 and 8 are top only");
  r = await req("GET", "/api/lab/topic/1", pl("gali")); ok(r.j.lv === 3 && r.j.lvs.join() === "3,2" && r.j.spots.length === spotsOf(1, 3).length, "a topic opens at the student's own depth");
  r = await req("GET", "/api/lab/topic/1?lv=2", pl("gali")); ok(r.j.lv === 2 && r.j.spots.length === spotsOf(1, 2).length, "and at the advanced depth when asked");
  r = await req("GET", "/api/lab/topic/1?lv=1", pl("gali")); ok(r.j.lv === 3, "the basics depth is not open to them");
  r = await req("GET", "/api/lab/topic/1?lv=3", pl("bar")); ok(r.j.lv === 2 && r.j.lvs.join() === "2", "an advanced student has one depth");
  const ans = (u, sp, right) => req("POST", "/api/lab/answer", pl(u), { mod: "tq" + sp.topic, spot: { t: sp.topic, id: sp.id }, choice: right ? sp.ans : (sp.ans + 1) % sp.opts.length });
  const a2 = spotsOf(1, 2); r = await ans("gali", a2[0], true); ok(r.j && r.j.right === true, "an advanced question is graded for a top student");
  r = await ans("gali", a2[1], false); ok(r.j && r.j.right === false && r.j.ans === a2[1].ans, "a wrong one too");
  ok((await ans("gali", spotsOf(1, 1)[0], true)).s === 403 && (await ans("bar", spotsOf(1, 3)[0], true)).s === 403, "a basics question for a top student, and a top one for an advanced student: refused");
  r = await req("GET", "/api/lab/topics", pl("gali")); const t1 = r.j.topics.find((t) => t.id === 1); ok(t1.more[0].done === 2 && t1.more[0].right === 1 && t1.prog.done === 0, "the progress is counted for each depth " + JSON.stringify([t1.prog, t1.more[0]]));

  // ---- 9. the mail after a session: the next session this level sits in ----
  r = await req("POST", "/api/coach/sessions/cancel", coach, { id: T1 });
  const HT = crypto.randomBytes(16).toString("hex"); await req("POST", "/api/kv/set", coach, { key: "room_TOPRM_meta", value: JSON.stringify({ n: 6, modeKey: "d20", seats: ["דני", "גלי", "בר", null, null, null], started: true, ended: false }) }, { "x-host-token": HT });
  r = await req("POST", "/api/session/summary", coach, { room: "TOPRM", sid: "TOPS1", hands: 40, durationMin: 60, uids: { "גלי": "p:gali", "בר": "p:bar" }, stats: { "גלי": { hands: 40, vpip: 22, pfr: 18 }, "בר": { hands: 40, vpip: 25, pfr: 19 } }, net: { "גלי": 5, "בר": -2 }, topic: 1 }, { "x-host-token": HT });
  ok(r.j && r.j.ok && r.j.players === 2, "a session with both levels at the table is saved");
  r = await req("GET", "/api/lab/topic/1", pl("gali")); ok(r.j.hw && r.j.lv === 3 && r.j.hw.n === spotsOf(1, 3).length, "its homework comes at the student's own depth: top"); const hwId = r.j.hw.id;
  r = await req("GET", "/api/lab/topic/1?lv=2", pl("gali")); ok(r.j.lv === 2 && !r.j.hw, "the advanced questions next to it are for practice, not part of the homework");
  await req("POST", "/api/session/email", coach, { sid: "TOPS1", users: ["gali", "bar"] });
  m = await mailOf("gali@x.com", /הסיכום שלך מהאימון/, 20000); let t = plain(m && m.html); ok(/הסשן הבא ברמת מתקדמים/.test(t) && /האימון פתוח גם לשחקני טופ, עם אותה כרטיסייה\./.test(t), "a top player's mail offers the next advanced session, and says why");
  m = await mailOf("bar@x.com", /הסיכום שלך מהאימון/, 20000); t = plain(m && m.html); ok(/הסשן הבא ברמת מתקדמים/.test(t) && !/פתוח גם לשחקני/.test(t), "an advanced player's mail is as before");

  // ---- 10. a restart keeps it: the card that paid is remembered ----
  ok((await book("gali", A2)).j.booked && (await card("gali")) === "0/0/0", "a top player books another advanced session"); await wait(700);
  srv.kill("SIGTERM"); await new Promise((res) => { srv.on("exit", res); setTimeout(res, 9000); }); srv = boot(); ok(await up(), "server up again");
  r = await cancel("gali", A2); ok(r.j && r.j.refunded && (await card("gali")) === "0/0/1", "cancelled after the restart: back on the top card");
  list = (await req("GET", "/api/admin/players", admin)).j.list; ok(tier("fix1") === 3 && (await req("GET", "/api/admin/log?what=player", admin)).j.list.filter((e) => e.by === "system" && e.act === "tier").length === 3, "the levels that were put right stay, and are not written twice");

  // no payment page for the top card yet: the button leads to the card of the session itself
  { srv.kill("SIGTERM"); await new Promise((res) => { srv.on("exit", res); setTimeout(res, 9000); }); const t0 = env.PAY_URL_TOP; env.PAY_URL_TOP = ""; srv = boot(); ok(await up(), "server up without a payment page for the top card");
    q = await quiz("ofek", { a: 4, b: 22, c: 8 }); C = await join("ofek", A2, q.id); pg = (await req("GET", "/book/" + A2, C)).t; ok(q.level === "top" && /href="https:\/\/pay\.test\/adv\?[^"]*level=advanced/.test(pg), "then a top player is led to the advanced session's own card");
    env.PAY_URL_TOP = t0; }

  // ---- 11. the pages, on a phone and on a computer ----
  const { chromium } = require("playwright"), br = await chromium.launch(); if (OUT) fs.mkdirSync(OUT, { recursive: true });
  const views = [["phone", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: OUT ? 2 : 1 }], ["computer", { viewport: { width: 1280, height: 860 } }]];
  await Promise.all(views.map(async ([nm, o]) => {
    const ctx = await br.newContext(Object.assign({ locale: "he-IL", timezoneId: "Asia/Jerusalem" }, o)); await ctx.addCookies([{ name: "op_access", value: decodeURIComponent(pl("gali").split("=")[1]).replace(/\|/g, "%7C"), url: B }]);
    await ctx.route((u) => u.hostname !== "127.0.0.1", (x) => x.abort());
    const p = await ctx.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
    const fit = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), txt = () => p.evaluate(() => document.body.innerText.replace(/[\u2066-\u2069\u2060]/g, "")), shot = async (n) => { if (OUT) await p.screenshot({ path: path.join(OUT, n + "-" + nm + ".png"), fullPage: true }); };
    await p.goto(B + "/"); await p.waitForFunction(() => /אימונים לשריון/.test(document.body.innerText), null, { timeout: 15000 }).catch(() => {});
    let v = await txt(); ok(/אימונים לשריון ברמות טופ ומתקדמים/.test(v) && /· מתקדמים/.test(v) && (await fit()), nm + ": the home lists the sessions with their level"); await shot("home");
    // the name and the gear stand in the top bar: no text, link or button of the page goes under them while scrolling
    const over = await p.evaluate(async () => { const o = new Set(), H = document.documentElement.scrollHeight - innerHeight, el = ["#profBtn", "#opsBtn"].map((q) => document.querySelector(q)).filter(Boolean);
      const T = [...document.querySelectorAll("a,button,h1,h2,h3,b,span,p,input,label,svg")].filter((x) => !el.some((e) => e.contains(x) || x.contains(e)) && x.getClientRects().length && (/^(INPUT|svg)$/.test(x.tagName) || [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())));
      for (let y = 0; y <= H + 1; y += 60) { scrollTo(0, y); await new Promise((q) => requestAnimationFrame(q)); for (const e of el) { const a = e.getBoundingClientRect(); if (a.width && a.bottom > 0) for (const x of T) for (const b of x.getClientRects()) if (b.width && b.right > a.left + 1 && b.left < a.right - 1 && b.bottom > a.top + 1 && b.top < a.bottom - 1) o.add(e.id + " on " + (x.textContent || x.tagName).trim().slice(0, 24)); } }
      scrollTo(0, H); await new Promise((q) => requestAnimationFrame(q)); if (H > 200 && document.querySelector(".top").getBoundingClientRect().bottom > 0) o.add("an empty bar stays on the screen"); scrollTo(0, 0); return [el.length, ...o]; });
    ok(over[0] === 2 && over.length === 1, nm + ": the name and the gear cover nothing on the first screen " + over.slice(1, 5).join(" ; "));
    // every open session: the date on one line, the details whole (next to it on a computer, under it on a phone), nothing broken in the middle
    const rows = await p.evaluate(() => [...document.querySelectorAll("#stuHome .sh-sub")].map((e) => { const box = (x) => { const r = document.createRange(); r.selectNodeContents(x); const c = [...r.getClientRects()].filter((q) => q.width > 0); return { top: Math.min(...c.map((q) => q.top)), h: Math.max(...c.map((q) => q.bottom)) - Math.min(...c.map((q) => q.top)) }; }, d = box(e.parentElement.firstChild), s = box(e); return { t: e.textContent, date: Math.round(d.h), sub: Math.round(s.h), under: s.top > d.top + 8 }; }));
    const whole = rows.length > 1 && rows.every((x) => x.sub < 26 && x.date < 26 && x.under === (nm === "phone")); ok(whole, nm + ": each open session reads in whole lines" + (whole ? "" : " " + JSON.stringify(rows)));
    ok(rows.some((x) => / מקום אחד$/.test(x.t)) && !rows.some((x) => /(^|\D)1 מקומות/.test(x.t)), nm + ": one place left is written in words" + (rows.some((x) => /מקום אחד$/.test(x.t)) ? "" : " " + rows.map((x) => x.t).join(" | ")));
    await p.goto(B + "/book/" + A2); v = await txt(); ok(/עם הכרטיסייה של טופ נכנסים גם לאימונים של מתקדמים\./.test(v) && (await fit()), nm + ": the session's page"); await shot("book");
    await p.goto(B + "/my"); v = await txt(); ok(/אימונים פתוחים ברמות טופ ומתקדמים/.test(v) && (await fit()), nm + ": my sessions"); await shot("my");
    await p.goto(B + "/sessions/top"); ok(/ליד כל אימון כתובה הרמה שלו/.test(await txt()) && (await fit()), nm + ": the top level page"); await shot("sessions");
    await p.goto(B + "/lab"); await p.waitForSelector("#topics .tqc", { timeout: 15000 }); v = await txt(); ok(/שאלות של מתקדמים/.test(v) && (await fit()), nm + ": the lab home says there are advanced questions"); await shot("lab");
    await p.goto(B + "/lab/hw/1"); await p.waitForSelector("#tqGo", { timeout: 15000 }); ok((await p.$$eval(".chip[data-lv]", (e) => e.map((x) => x.textContent + (x.classList.contains("on") ? "*" : "")))).join() === "שאלות טופ*,שאלות מתקדמים" && (await fit()), nm + ": a topic offers both depths, the student's own first"); await shot("topic");
    await p.click('.chip[data-lv="2"]'); await p.waitForFunction(() => { const c = document.querySelector('.chip[data-lv="2"]'); return c && c.classList.contains("on"); }, null, { timeout: 8000 }); await p.click("#tqGo"); await p.waitForSelector(".tqq", { timeout: 8000 });
    const qt = (await p.$eval(".tqq", (e) => e.textContent)).replace(/\u2060/g, ""); ok(spotsOf(1, 2).some((s) => s.q === qt), nm + ": the advanced questions open"); await shot("question");
    ok(!errs.length, nm + ": no page errors " + errs.join(" | ").slice(0, 200)); await ctx.close();
  }));
  await br.close();

  // ---- 12. a week before a top card ends ----
  r = await req("POST", "/api/book/admin/credit", admin, { email: "gali@x.com", level: 3, n: 1, days: 20 }); ok(r.j && r.j.ok, "a top session with 20 days");
  await req("POST", "/api/booktest/clock", admin, { add: 14 * DAY }); m = await mailOf("gali@x.com", /שבתוקף עד/); ok(m && /אפשר לשריין עכשיו אימון פתוח ברמת טופ או ברמת מתקדמים\./.test(plain(m.html)), "the notice before the end names both levels");
  ok(!/TypeError|ReferenceError/.test(log), "server log clean " + log.split("\n").filter((l) => /TypeError|ReferenceError/.test(l)).slice(0, 2).join(" | "));
  srv.kill("SIGKILL"); console.log(fails ? `${fails} FAILED` : "top players in the advanced level: all checks passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL", "crashed", e.stack); console.log(log.slice(-1500)); process.exit(1); });
