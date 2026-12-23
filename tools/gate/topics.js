// usage: node tools/gate/topics.js <repo> [port] [screenshot dir]
// Topic homework (content/homework.json, the 8 coaching topics): who opens which topic at which depth (a punch card
// by its level, the quiz alone opens one topic to try, an expired card, the coach sees all), answers graded on the
// server, the score, the 5 free hands untouched, the weakness of the week and the review queue, the homework for
// everyone who sat in a live session (7 days, at each student's level), the coach's cancel and the summary editor,
// a topic the admin hides, the topic on the /s/ page, in the summary mail, in booking and on the board, everything
// kept through a restart. Then the pages in a browser, desktop and phone, and the BB defence (with an ante) the lab
// drills use, against the published solver numbers. Synthetic players and names only.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8217), SECRET = "s3cret-topics", B = "http://127.0.0.1:" + PORT;
const SHOTS = process.argv[4] || fs.mkdtempSync(path.join(os.tmpdir(), "optq-shots-"));
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "optq-")), DATA = path.join(RUN, "acc.json"), MAILS = path.join(RUN, "mails.jsonl");
const HW = JSON.parse(fs.readFileSync(path.join(DIR, "content/homework.json"), "utf8")), DAY = 86400000;
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const ckv = (kind, val) => encodeURIComponent(sign(`${kind}|${val}|${Date.now() + 86400000 * 400}`));
const pl = (i) => "op_access=" + ckv("pl", "g" + i), coach = "op_access=" + ckv("coach", "u:coach1"), admin = "op_admin=" + ckv("admin", "1");
fs.writeFileSync(MAILS, "");
fs.mkdirSync(SHOTS, { recursive: true });
fs.writeFileSync(DATA, JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "TPCRM", expires: 0, created: 1 } }));
const P = {}, mk = (i, name, o) => (P["g" + i] = Object.assign({ user: "g" + i, name, google: `p${i}@x.com`, avV: 0, created: 1, stats: { base: {}, sessions: {} } }, o));
mk(1, "אלון", { tier: 1, subUntil: -1, level: "basic" }); // a card at the basic level, no lab subscription (5 free hands)
mk(2, "בר", { tier: 2, subUntil: 0, level: "adv" }); // a card at the advanced level
mk(3, "גיל", { tier: 3, subUntil: 0, level: "adv" }); // a card at the top level
mk(4, "דנה", { tier: 2, subUntil: -1, level: "adv", intake: { level: 2 } }); // the quiz only (advanced), no card
mk(5, "הדס", { tier: 2, subUntil: 0, level: "adv" }); // a lab subscription, no card
mk(6, "ורד", { tier: 3, subUntil: 0, level: "adv" }); // a top card that expired yesterday
mk(7, "זיו", { tier: 2, subUntil: -1, level: "adv" }); // one advanced session on the card, then booked
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
fs.writeFileSync(path.join(RUN, "sessions.json"), JSON.stringify({ sessions: {}, ledger: [], txns: {}, phones: {}, cards: {
  "p1@x.com": { 1: 4, 2: 0, 3: 0 }, "p2@x.com": { 1: 0, 2: 4, 3: 0 }, "p3@x.com": { 1: 0, 2: 0, 3: 4 }, "p7@x.com": { 1: 0, 2: 1, 3: 0 },
  "p6@x.com": { 1: 0, 2: 0, 3: 2, lots: [{ lv: 3, n: 2, exp: Date.now() - DAY }] } } }));
const env = Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: DATA, ADMIN_PASSWORD: "adminpw", SUBS_ON: "1", LAB_TEST: "1", BOOK_TEST: "1", GOOGLE_CLIENT_ID: "test-client", RESEND_API_KEY: "test",
  MAIL_FROM: "OUTPLAY <lab@example.com>", MOCK_MAIL_LOG: MAILS, PUBLIC_URL: B, SITE_URL: "https://site.test", SUM_PICK_SEC: "0", MAIL_RETRY_MIN: "0.1", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" });
let log = "";
const procs = []; process.on("exit", () => { for (const x of procs) try { x.kill("SIGKILL"); } catch {} }); // never leave a server behind
function start() { const s = cp.spawn("node", ["-r", path.join(__dirname, "mock-net.js"), "server.js"], { cwd: DIR, env }); s.stdout.on("data", (d) => (log += d)); s.stderr.on("data", (d) => (log += d)); procs.push(s); return s; }
async function waitUp(ms) { const t = Date.now(); while (Date.now() - t < ms) { try { const r = await fetch(B + "/api/config", { signal: AbortSignal.timeout(1500) }); if (r.ok) return true; } catch {} await sleep(250); } return false; }
async function req(m, u, c, body, h) { const r = await fetch(B + u, { method: m, headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h || {}), body: body == null ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j, t }; }
const mails = () => fs.readFileSync(MAILS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
async function waitFor(f, ms) { const t = Date.now(); while (Date.now() - t < ms) { const v = f(); if (v) return v; await sleep(300); } return null; }
const T = (id) => HW.topics.find((t) => t.id === id);
const spotsOf = (tid, lv) => HW.spots.filter((x) => x.topic === tid && x.lv === lv);
const topicsOf = async (c) => { const r = await req("GET", "/api/lab/topics", c); const o = {}; for (const t of (r.j && r.j.topics) || []) o[t.id] = t; return { r, o }; };
const openIds = (o) => Object.values(o).filter((t) => t.open).map((t) => t.id).join(",");
const answer = (c, tid, sp, right, hw) => req("POST", "/api/lab/answer", c, { mod: "tq" + tid, spot: { t: tid, id: sp.id }, choice: right ? sp.ans : (sp.ans + 1) % sp.opts.length, hw: hw || "" });
const ilDate = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
const LONG_DASH = /[\u2013\u2014]/, norm = (t) => String(t).replace(/\u2060/g, "");

(async () => {
  let srv = start();
  ok(await waitUp(30000), "server up");
  ok(HW.topics.length === 8 && HW.spots.length === 80, "the content file: 8 topics, 80 questions");
  // in Hebrew text, cards (A♥K♥) and numbers must sit between the left-to-right marks, or they show flipped (♥A♥K)
  const texts = HW.spots.flatMap((s) => [s.q, s.why, ...s.opts]).concat(HW.topics.flatMap((t) => [t.title, t.sub, t.task, t.kpi, t.ask]));
  const marks = texts.filter((v) => { let lv = 0; for (const ch of String(v)) { if (ch === "\u2066") { if (++lv > 1) return true; } else if (ch === "\u2069") { if (--lv < 0) return true; } } return lv !== 0; });
  ok(!marks.length, "the left-to-right marks open and close in pairs " + marks.slice(0, 2).join(" | "));
  const bare = texts.filter((v) => /(?:[AKQJT2-9][\u2660-\u2667])+/.test(String(v).replace(/\u2066[^\u2069]*\u2069/g, "")));
  ok(!bare.length, "every card in the texts is marked left-to-right " + bare.slice(0, 2).join(" | "));
  ok(!texts.some((v) => / \u2069|\u2066 /.test(v)), "no space inside the marks (it would show on the wrong side of the number)");

  // ---- who opens which topic, at which depth ----
  let x = await topicsOf(pl(1));
  ok(x.r.j && x.r.j.mode === "card" && x.r.j.lv === 1 && openIds(x.o) === "1,2,3", "basic card: topics 1-3 open " + openIds(x.o));
  ok([4, 5, 6, 7, 8].every((i) => x.o[i] && !x.o[i].open && x.o[i].why === "level"), "basic card: topics 4-8 locked as another level");
  ok(x.o[1].lv === 1 && x.o[1].prog.n === spotsOf(1, 1).length, "basic card: topic 1 at the basic depth (" + spotsOf(1, 1).length + " questions)");
  x = await topicsOf(pl(2));
  ok(x.r.j.mode === "card" && x.r.j.lv === 2 && openIds(x.o) === "1,2,3,4,5,6" && x.o[4].prog.n === spotsOf(4, 2).length, "advanced card: topics 1-6 at the advanced depth " + openIds(x.o));
  x = await topicsOf(pl(3));
  ok(x.r.j.mode === "card" && x.r.j.lv === 3 && openIds(x.o) === "1,2,3,4,5,6,7,8" && x.o[8].prog.n === spotsOf(8, 3).length, "top card: all 8 topics at the top depth");
  x = await topicsOf(pl(4));
  ok(x.r.j.mode === "teaser" && openIds(x.o) === "1" && x.o[1].lv === 2 && x.o[1].prog.n === spotsOf(1, 2).length, "quiz only (advanced): topic 1 to try, at the quiz depth " + openIds(x.o));
  ok([2, 3, 4, 5, 6, 7, 8].every((i) => !x.o[i].open && x.o[i].why === "buy") && x.r.j.buy === "https://site.test", "quiz only: the rest locked, with the way to buy");
  x = await topicsOf(pl(5)); ok(x.r.j.mode === "teaser" && openIds(x.o) === "1", "a lab subscription without a card: the topic to try only");
  x = await topicsOf(pl(6)); ok(x.r.j.mode === "teaser" && openIds(x.o) === "1" && x.o[1].lv === 3, "an expired top card: the topic to try only, at the student's level");
  let r = await req("GET", "/api/lab/topics", coach);
  ok(r.j && r.j.coach && r.j.topics.length === 8 && r.j.topics[0].n[1] === spotsOf(1, 1).length && r.j.topics[6].n[3] === spotsOf(7, 3).length, "the coach sees all 8 topics, with the questions per level");
  ok((await req("GET", "/api/lab/topics", "")).s === 401, "signed out: no topics");
  r = await req("GET", "/api/lab/topic/4", pl(1)); ok(r.s === 403 && r.j.locked === "level", "basic card: topic 4 refused (another level)");
  r = await req("GET", "/api/lab/topic/2", pl(4)); ok(r.s === 403 && r.j.locked === "buy" && r.j.topic && r.j.topic.title === T(2).title && r.j.buy === "https://site.test", "quiz only: topic 2 locked with the buy link");
  r = await req("GET", "/api/lab/topic/1", pl(4));
  ok(r.j && r.j.ok && r.j.lv === 2 && r.j.spots.length === spotsOf(1, 2).length, "quiz only: the topic to try opens at the advanced depth");
  ok(r.j.spots.every((s) => !("kind" in s) && !("lv" in s) && s.opts.length === 4 && typeof s.ans === "number" && s.why), "a question carries no internal fields (kind)");
  r = await req("GET", "/api/lab/topic/7?lv=1", coach); ok(r.j && r.j.coach && r.j.lv === 3 && r.j.spots.length === spotsOf(7, 3).length, "the coach previews topic 7 (top only) at the top depth");
  r = await req("GET", "/api/config", ""); ok(r.j && Array.isArray(r.j.topics) && r.j.topics.length === 8 && r.j.topics[1].title === T(2).title, "the coach room reads the 8 topics from the config");

  // ---- answers graded on the server, the score, the free hands ----
  const s11 = spotsOf(1, 1);
  r = await answer(pl(1), 1, s11[0], true); ok(r.j && r.j.ok && r.j.right === true && r.j.ans === s11[0].ans, "a right answer is graded right on the server");
  r = await answer(pl(1), 1, s11[1], false); ok(r.j && r.j.ok && r.j.right === false && r.j.ans === s11[1].ans, "a wrong answer is graded wrong, with the right one");
  r = await answer(pl(1), 1, spotsOf(1, 2)[0], true); ok(r.s === 403, "a question of another depth is refused");
  r = await answer(pl(1), 4, spotsOf(4, 2)[0], true); ok(r.s === 403, "a topic that is not open is refused");
  r = await req("POST", "/api/lab/answer", pl(1), { mod: "tq1", spot: { t: 1, id: spotsOf(2, 1)[0].id }, choice: 0 }); ok(r.s === 400, "a question of another topic is refused");
  r = await req("GET", "/api/lab/me", pl(1)); ok(r.j && r.j.access && r.j.access.free && r.j.access.free.left === 5, "topic questions do not use the 5 free hands (" + (r.j && r.j.access && r.j.access.free && r.j.access.free.left) + " left)");
  ok(r.j.progress && r.j.progress.review && r.j.progress.review.total === 1, "the wrong answer went to the review queue");
  await answer(pl(1), 1, s11[2], true); await answer(pl(1), 1, s11[3], false);
  x = await topicsOf(pl(1)); ok(x.o[1].prog.done === 4 && x.o[1].prog.right === 2, "progress on the topic: 4 answered, 2 right " + JSON.stringify(x.o[1].prog));
  r = await req("GET", "/api/lab/me", pl(1)); ok(r.j.progress.weak && r.j.progress.weak.m === "tq1" && r.j.progress.weak.score === 65, "the weakness of the week can be a topic " + JSON.stringify(r.j.progress.weak));

  // ---- a live session with topic 2: its homework to everyone who sat, at each one's level ----
  const HT = crypto.randomBytes(16).toString("hex");
  const meta = { n: 6, modeKey: "d20", seats: ["דני", "אלון", "בר", "גיל", "דנה", null], started: true, ended: false };
  r = await req("POST", "/api/kv/set", coach, { key: "room_TPCRM_meta", value: JSON.stringify(meta) }, { "x-host-token": HT }); ok(r.j && r.j.ok, "the coach opens the room");
  const names = ["אלון", "בר", "גיל", "דנה"], uids = {}, stats = {}, net = {};
  names.forEach((nm, i) => { uids[nm] = "p:g" + [1, 2, 3, 4][i]; stats[nm] = { hands: 40, vpip: 20 + i, pfr: 15 + i, cb: 60, cbn: 10, f3: 50, f3n: 4 }; net[nm] = 5 - i * 3; });
  const t0 = Date.now();
  const sum = await req("POST", "/api/session/summary", coach, { room: "TPCRM", sid: "TS1", hands: 40, durationMin: 60, uids, stats, net, topic: 2 }, { "x-host-token": HT });
  ok(sum.j && sum.j.ok && sum.j.players === 4 && sum.j.hw && sum.j.hw.topic === 2 && sum.j.hw.n === 4, "summary with topic 2: homework for the 4 students " + JSON.stringify(sum.j && sum.j.hw));
  const tokOf = (u) => { const y = ((sum.j && sum.j.list) || []).find((q) => q.user === u); return y ? y.url.split("/s/")[1] : ""; };
  x = await topicsOf(pl(1)); const h1 = x.o[2].hw;
  ok(h1 && h1.n === spotsOf(2, 1).length && h1.k === 0 && Math.abs(h1.due - (t0 + 7 * DAY)) < 60000, "basic student: topic 2 at the basic depth, 7 days to submit " + JSON.stringify(h1));
  x = await topicsOf(pl(3)); ok(x.o[2].hw && x.o[2].hw.n === spotsOf(2, 3).length, "top student: the same topic at the top depth");
  x = await topicsOf(pl(4)); ok(x.o[2].open && x.o[2].lv === 2 && x.o[2].hw && x.o[2].hw.n === spotsOf(2, 2).length && x.o[1].open && !x.o[3].open, "quiz only: the session's topic opens with its homework, the rest stays locked");
  r = await req("GET", "/api/lab/me", pl(1)); const hwItem = ((r.j.access && r.j.access.hw) || []).find((q) => q.mod === "tq2");
  ok(hwItem && hwItem.title === T(2).title && hwItem.by === "דני", "the homework is on the student's lab home, from the coach");
  const tk1 = tokOf("g1"); let pg = await req("GET", "/s/" + tk1, "");
  ok(pg.s === 200 && pg.t.includes("הנושא של האימון") && pg.t.includes(T(2).title) && pg.t.includes(T(2).task) && pg.t.includes(T(2).kpi), "the /s/ page: the topic card with the task and the goal");
  ok(pg.t.includes('href="/lab/hw/2"') && pg.t.includes("להגיש עד") && !pg.t.includes("מתוך 6"), "the /s/ page: the button to the homework and its date");
  // with no key hands the mail waits 2 minutes; the coach's "send by mail" sends it now
  r = await req("POST", "/api/session/email", coach, { sid: "TS1", users: ["g1"] }); ok(r.j && r.j.ok, "the coach sends the summary mail");
  const m1 = await waitFor(() => mails().find((m) => m.to === "p1@x.com" && /הסיכום שלך מהאימון/.test(m.subject)), 20000);
  ok(m1 && m1.html.includes("הנושא של האימון") && m1.html.includes(T(2).title) && m1.html.includes(T(2).task) && m1.html.includes(B + "/lab/hw/2") && m1.html.includes("· הנושא: "), "the summary mail: the topic, the task and the button to the homework");
  ok(m1 && !LONG_DASH.test(m1.html), "the summary mail has no long dash");
  // the sample summary in the admin center: topic 1 and its homework
  r = await req("POST", "/api/admin/mail/sample", admin, { to: "owner@x.com" });
  const ms = await waitFor(() => mails().find((m) => m.to === "owner@x.com"), 10000);
  ok(r.j && r.j.ok && ms && ms.html.includes(T(1).title) && ms.html.includes(T(1).task) && ms.html.includes("/lab/hw/1"), "the sample summary mail has topic 1 with its homework");
  // the basic student does the homework: 5 right, 2 wrong
  const s21 = spotsOf(2, 1); let last = null;
  for (let k = 0; k < s21.length; k++) last = await answer(pl(1), 2, s21[k], k !== 2 && k !== 5, h1.id);
  ok(last.j && last.j.hw && last.j.hw.fin && last.j.hw.k === s21.length, "the homework is done after its 7 questions");
  r = await answer(pl(1), 2, s21[0], true, h1.id); ok(r.j.hw && r.j.hw.k === s21.length, "a question answered again does not count twice");
  r = await req("GET", "/api/lab/me", pl(1)); const hwDone = ((r.j.access && r.j.access.hw) || []).find((q) => q.mod === "tq2");
  ok(hwDone && hwDone.fin && hwDone.score === 71, "the homework's score: 5 of 7 = 71 " + JSON.stringify(hwDone && { fin: hwDone.fin, score: hwDone.score }));
  r = await req("GET", "/api/lab/coach/home", coach);
  const auto = ((r.j && r.j.homework) || []).filter((h) => h.mod === "tq2" && h.auto);
  const a1 = auto.find((h) => h.lv === 1), a2 = auto.find((h) => h.lv === 2);
  ok(auto.length === 3 && a1 && a1.to[0].fin && a1.to[0].score === 71 && a2 && a2.to.length === 2, "the coach sees the session homework by level, with who submitted " + auto.map((h) => h.lv + ":" + h.to.length).join(" "));
  ok(r.j.topics && r.j.topics.length === 8, "the coach home has the topics");
  // the coach cancels the advanced level's homework
  r = await req("POST", "/api/lab/hw/off", coach, { id: a2.id }); ok(r.j && r.j.ok, "the coach cancels a homework");
  x = await topicsOf(pl(4)); ok(!x.o[2].open && x.o[2].why === "buy", "after the cancel the quiz-only student's topic 2 is locked again");
  x = await topicsOf(pl(2)); ok(x.o[2].open && !x.o[2].hw, "the advanced card still opens topic 2, without the homework");
  r = await req("POST", "/api/session/meta", coach, { sid: "TS1", topic: 2, players: {} }); ok(r.j && r.j.ok && r.j.updated === 4, "the summary editor saved again with the same topic");
  x = await topicsOf(pl(4)); ok(!x.o[2].open, "a homework the coach cancelled stays cancelled");
  // the coach changes the session's topic in the summary editor
  r = await req("POST", "/api/session/meta", coach, { sid: "TS1", topic: 3, players: {} });
  ok(r.j && r.j.ok && r.j.hw && r.j.hw.topic === 3 && r.j.hw.n === 4, "a new topic in the summary editor: its homework for the 4 students " + JSON.stringify(r.j && r.j.hw));
  x = await topicsOf(pl(3)); ok(!x.o[2].hw && x.o[3].hw && x.o[3].hw.n === spotsOf(3, 3).length, "the old topic's homework nobody started went away");
  x = await topicsOf(pl(1)); ok(x.o[3].hw && x.o[3].hw.n === spotsOf(3, 1).length, "the basic student has the new topic's homework");
  r = await req("GET", "/api/lab/me", pl(1)); ok(((r.j.access && r.j.access.hw) || []).some((q) => q.mod === "tq2" && q.fin), "the homework already submitted stays on the student's list");
  x = await topicsOf(pl(4)); ok(x.o[3].open && x.o[3].hw, "quiz only: the new topic opens with its homework");
  pg = await req("GET", "/s/" + tk1, ""); ok(pg.t.includes(T(3).title) && pg.t.includes('href="/lab/hw/3"') && !pg.t.includes(T(2).task), "the /s/ page shows the new topic");
  ok(!pg.t.includes("<b>-</b>"), "the topic card shows only the numbers the session has");

  // ---- the coach sends a topic to a group ----
  r = await req("POST", "/api/lab/hw", coach, { mod: "tq4", due: Date.now() + 5 * DAY, to: ["p:g1", "p:g2", "p:g3"], note: "לפני האימון הבא" });
  const lvs = ((r.j && r.j.hws) || []).map((h) => h.lv + ":" + h.n + ":" + h.to.length).sort().join(" ");
  ok(r.j && r.j.ok && lvs === `2:${spotsOf(4, 2).length}:2 3:${spotsOf(4, 3).length}:1`, "topic 4 to a group: one homework per depth (" + lvs + ")");
  const m4 = await waitFor(() => mails().find((m) => m.to === "p1@x.com" && /שיעורי בית מהמאמן/.test(m.subject)), 10000);
  ok(m4 && m4.html.includes(B + "/lab/hw/4") && m4.html.includes("שאלות על הנושא"), "the homework mail opens the topic");
  ok(m4 && !require("./mailsafe.js")(m4.html).length, "the homework mail keeps its look in every mail app " + (m4 ? require("./mailsafe.js")(m4.html).slice(0, 2).join(" | ") : ""));
  x = await topicsOf(pl(1)); ok(x.o[4].open && x.o[4].lv === 2 && x.o[4].hw, "the basic student opens topic 4 with the homework the coach sent");
  r = await req("POST", "/api/lab/hw", coach, { mod: "tq9", due: Date.now() + DAY, to: ["p:g1"] }); ok(r.s === 400, "an unknown topic is refused");
  r = await req("POST", "/api/lab/link", coach, { mod: "tq1", n: 5 }); ok(r.s === 400 || (r.j && !r.j.ok), "a topic cannot be sent as a drill link");

  // ---- a topic hidden in the admin center ----
  r = await req("POST", "/api/admin/cfg", admin, { cfg: { topics: { hide: { 3: true } } }, why: "בדיקה" }); ok(r.j && r.j.ok && r.j.changed === 1, "the admin hides topic 3");
  r = await req("GET", "/api/config", ""); ok(r.j.topics.find((t) => t.id === 3).off === true, "the config marks topic 3 hidden");
  x = await topicsOf(pl(1)); ok(!x.o[3], "a hidden topic is not on the student's list");
  r = await req("GET", "/api/lab/topic/3", pl(1)); ok(r.s === 403 && r.j.locked === "hidden", "a hidden topic does not open");
  r = await answer(pl(1), 3, spotsOf(3, 1)[0], true); ok(r.s === 403, "a hidden topic's questions are refused");
  r = await req("GET", "/api/lab/topics", coach); ok(r.j.topics.find((t) => t.id === 3).hidden === true, "the coach still sees it, marked hidden");
  r = await req("POST", "/api/lab/hw", coach, { mod: "tq3", due: Date.now() + DAY, to: ["p:g1"] }); ok(r.s === 400, "a hidden topic cannot be sent");
  pg = await req("GET", "/s/" + tk1, ""); ok(pg.t.includes(T(3).title) && !pg.t.includes("/lab/hw/3"), "the /s/ page keeps the topic card, without the homework button");
  r = await req("GET", "/api/admin/cfg", admin); ok(r.j && r.j.cfg && r.j.cfg.topics.hide[3] === true && r.j.topics.length === 8 && r.j.topics[0].n[1] === spotsOf(1, 1).length, "the admin center lists the topics with their questions");
  r = await req("GET", "/api/admin/log", admin); ok(r.j && (r.j.list || r.j.log || []).some((e) => e.what === "cfg" && e.key === "topics.hide.3" && e.to === true), "the change is in the action log");
  r = await req("POST", "/api/admin/cfg", admin, { cfg: { topics: { hide: {} } }, why: "בדיקה" }); ok(r.j && r.j.ok, "the admin shows topic 3 again");
  x = await topicsOf(pl(1)); ok(x.o[3] && x.o[3].open, "topic 3 is back for the student");

  // ---- booking: the session's topic ----
  r = await req("POST", "/api/coach/sessions", coach, { date: ilDate(Date.now() + 5 * DAY), time: "18:00", level: 2, dur: 120, title: "", weeks: 1, topic: 2 });
  const bs = r.j && r.j.created && r.j.created[0]; ok(bs && bs.id, "the coach creates a session with topic 2");
  r = await req("GET", "/api/public/sessions", ""); let ps = ((r.j && r.j.sessions) || []).find((q) => q.id === bs.id);
  ok(ps && ps.topic && ps.topic.id === 2 && ps.topic.title === T(2).title, "the site's session list has the topic");
  pg = await req("GET", "/book/" + bs.id, pl(7)); ok(pg.s === 200 && pg.t.includes("הנושא:") && pg.t.includes(T(2).title), "the booking page shows the topic");
  r = await req("POST", "/api/coach/sessions/topic", coach, { id: bs.id, topic: 5 }); ok(r.j && r.j.ok && r.j.topic && r.j.topic.id === 5, "the coach changes the session's topic");
  r = await req("GET", "/api/public/sessions", ""); ps = ((r.j && r.j.sessions) || []).find((q) => q.id === bs.id); ok(ps && ps.topic.id === 5, "the site sees the new topic");
  pg = await req("GET", "/coach/sessions", coach); ok(pg.t.includes('<option value="5" selected>'), "the sessions board shows the topic");
  r = await req("GET", "/api/coach/today", coach); ok(r.j && r.j.sessions.some((q) => q.id === bs.id && q.topic && q.topic.id === 5), "the coach room's list of sessions has the topic");
  r = await req("POST", "/api/book", pl(7), { id: bs.id }); ok(r.j && r.j.booked, "a student books with the last session on the card");
  x = await topicsOf(pl(7)); ok(x.r.j.mode === "card" && x.r.j.lv === 2, "the booked session keeps the card's topics open (0 left on the card)");
  pg = await req("GET", "/my", pl(7)); ok(pg.t.includes("נושא: " + T(5).title), "the student's sessions page shows the topic");

  // ---- a deploy: everything kept ----
  await sleep(2200);
  srv.kill("SIGTERM"); await new Promise((res) => { srv.on("exit", res); setTimeout(res, 8000); });
  srv = start(); ok(await waitUp(30000), "server up again after a restart");
  x = await topicsOf(pl(1));
  ok(x.o[1].prog.done === 4 && x.o[1].prog.right === 2 && x.o[2].prog.done === s21.length && x.o[3].hw && x.o[4].hw, "after the restart: progress and homework kept");
  r = await req("GET", "/api/lab/me", pl(1)); ok(r.j.progress.weak && r.j.progress.weak.m === "tq1" && ((r.j.access && r.j.access.hw) || []).some((q) => q.mod === "tq2" && q.fin && q.score === 71), "after the restart: the weakness and the submitted homework");

  // ---- the pages in a browser ----
  const { chromium } = require("playwright");
  const br = await chromium.launch();
  const ctxOf = async (cookie, o) => { const c = await br.newContext(Object.assign({ locale: "he-IL" }, o || {})); const [k, v] = cookie.split("="); await c.addCookies([{ name: k, value: v, url: B }]); return c; };
  const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const bodyText = (page) => page.evaluate(() => document.body.innerText);
  // desktop: the basic student plays topic 3 (the homework from the session): right, then wrong, and so on
  let ctx = await ctxOf(pl(1), { viewport: { width: 1280, height: 900 } }), page = await ctx.newPage();
  const errs = []; page.on("pageerror", (e) => errs.push(e.message));
  await page.goto(B + "/lab/hw/3"); await page.waitForSelector("#tqGo", { timeout: 15000 });
  let txt = await bodyText(page);
  ok(txt.includes(T(3).title) && txt.includes("המשימה אחרי האימון") && txt.includes("שיעורי בית"), "the topic page: title, task and the homework");
  await page.screenshot({ path: path.join(SHOTS, "topic-desktop.png") });
  await page.click("#tqGo");
  const s31 = spotsOf(3, 1); let seenList = false, seenCards = 0, shotQ = false, nRight = 0;
  for (let k = 0; k < s31.length; k++) {
    await page.waitForSelector(".tqq", { timeout: 10000 });
    // the page puts a word joiner after a hyphen between Hebrew and Latin ("ה-BTN"), so it does not break there
    const q = norm(await page.$eval(".tqq", (e) => e.textContent)), sp = s31.find((y) => y.q === q);
    if (!sp) { ok(false, "question " + (k + 1) + " is one of the topic's questions"); break; }
    if (await page.$(".acts.list")) seenList = true;
    const nc = await page.$$eval(".tqf .cd", (e) => e.length); if (sp.cards || sp.board) seenCards += nc === (sp.cards || "").length / 2 + (sp.board || "").length / 2 ? 1 : 0;
    if (sp.board && !shotQ) { shotQ = true; await page.screenshot({ path: path.join(SHOTS, "question-desktop.png") }); }
    const right = k % 2 === 0; if (right) nRight++;
    await page.click(`.acts .btn[data-a="o${right ? sp.ans : (sp.ans + 1) % 4}"]`);
    await page.waitForSelector("#sheet.on #qn", { timeout: 5000 });
    const sh = norm(await page.$eval("#sheetIn", (e) => e.innerText));
    if (k < 2) ok(sh.includes(right ? "נכון" : "לא נכון") && sh.includes(norm(sp.why).slice(0, 20)) && (right || sh.includes("התשובה הנכונה")), `answer ${k + 1}: ${right ? "right" : "wrong"}, then the explanation`);
    await page.click("#qn"); await sleep(250);
  }
  ok(seenList, "long answers are shown as a list");
  ok(seenCards === s31.filter((y) => y.cards || y.board).length, "cards and board drawn for every question that has them (" + seenCards + ")");
  await page.waitForSelector(".sum .big", { timeout: 10000 });
  txt = await bodyText(page); const pct = Math.round((100 * nRight) / s31.length);
  ok((await page.$eval(".sum .big", (e) => e.textContent)) === String(pct) && txt.includes("מה לחזור עליו") && txt.includes("שיעורי הבית הוגשו"), "the end: the score " + pct + ", what to go over, homework submitted");
  await page.screenshot({ path: path.join(SHOTS, "summary-desktop.png") });
  x = await topicsOf(pl(1)); ok(x.o[3].hw && x.o[3].hw.fin, "the run in the page submitted the homework");
  ok(!LONG_DASH.test(txt) && !/קורא|קולינג/.test(txt), "the page has no long dash and no 'קורא'");
  ok(!errs.length, "no page errors " + errs.join(" | ").slice(0, 200));
  await ctx.close();
  // the answers' order is shuffled every time the question is shown
  ctx = await ctxOf(pl(2), { viewport: { width: 1280, height: 900 } }); page = await ctx.newPage();
  const orders = new Set();
  for (let k = 0; k < 6; k++) {
    await page.goto(B + "/lab/hw/1"); await page.waitForSelector("#tqGo", { timeout: 15000 }); await page.click("#tqGo");
    await page.waitForSelector(".acts .btn"); orders.add((await page.$$eval(".acts .btn", (e) => e.map((b) => b.dataset.a))).join(""));
  }
  ok(orders.size >= 2, "the order of the answers changes from one showing to the next (" + orders.size + " orders in 6)");
  await ctx.close();
  // phone: the quiz-only student's lab home, the topics section with the way to buy
  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  ctx = await ctxOf(pl(4), phone); page = await ctx.newPage();
  await page.goto(B + "/lab"); await page.waitForSelector("#topics .tqc", { timeout: 15000 });
  txt = await bodyText(page);
  ok(txt.includes("שיעורי בית לפי נושא") && txt.includes("כל הנושאים נפתחים עם כרטיסיית אימונים") && (await page.$('#topics a[href="https://site.test"]')), "phone: the topics on the lab home, locked ones with the way to buy");
  ok(await noOverflow(page), "phone: the lab home fits the screen");
  await page.screenshot({ path: path.join(SHOTS, "lab-home-phone.png"), fullPage: true });
  await page.goto(B + "/lab/hw/2"); await page.waitForSelector(".tqp", { timeout: 15000 });
  ok((await bodyText(page)).includes("נפתח עם כרטיסיית אימונים") && (await page.$('a[href="https://site.test"]')), "phone: a locked topic explains and links to buy");
  await page.goto(B + "/lab/hw/3"); await page.waitForSelector("#tqGo"); await page.click("#tqGo"); await page.waitForSelector(".tqq");
  ok(await noOverflow(page), "phone: a question fits the screen");
  await page.screenshot({ path: path.join(SHOTS, "question-phone.png") });
  await ctx.close();
  // the /s/ page: the topic card, desktop and phone
  for (const [nm, o] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["phone", phone]]) {
    ctx = await br.newContext(o); page = await ctx.newPage();
    await page.goto(B + "/s/" + tk1); await page.waitForSelector(".lsn", { timeout: 15000 });
    const card = await page.$eval(".lsn", (e) => ({ t: e.innerText, a: (e.querySelector('a[href="/lab/hw/3"]') || {}).textContent || "" }));
    ok(card.t.includes(T(3).title) && card.t.includes("המשימה אחרי האימון") && card.a.includes("לשיעורי הבית"), nm + ": the topic card on the summary page, with the button");
    if (nm === "phone") ok(await noOverflow(page), "phone: the summary page fits the screen");
    await (await page.$(".lsn")).screenshot({ path: path.join(SHOTS, "summary-card-" + nm + ".png") });
    await ctx.close();
  }
  // the coach: the topics in the homework tab, a preview that saves nothing
  ctx = await ctxOf(coach, { viewport: { width: 1280, height: 900 } }); page = await ctx.newPage();
  const posted = []; page.on("request", (q) => { if (q.url().includes("/api/lab/answer")) posted.push(q.url()); });
  await page.goto(B + "/lab"); await page.waitForSelector('.ctabs button[data-t="hw"]', { timeout: 15000 }); await page.click('.ctabs button[data-t="hw"]');
  await page.waitForSelector(".tqc.in"); ok((await page.$$(".tqc.in")).length === 8, "the coach's homework tab lists the 8 topics");
  await page.click('[data-tqs="4"]'); ok((await page.$eval("#hwMod", (e) => e.value)) === "tq4" && (await page.$eval("#hwN", (e) => e.style.display)) === "none", "'לשליחה' puts the topic in the homework form");
  await page.screenshot({ path: path.join(SHOTS, "coach-topics.png") });
  await page.click('[data-pv="7"]'); await page.waitForSelector("#tqGo"); ok((await bodyText(page)).includes("תצוגה מקדימה"), "the coach's preview of a topic");
  await page.click("#tqGo"); await page.waitForSelector(".acts .btn"); await page.click(".acts .btn"); await page.waitForSelector("#sheet.on"); await sleep(400);
  ok(!posted.length, "a preview saves no answers");
  await ctx.close();

  // the coach room: the 8 topics in the room, and the summary window changes the session's topic (its homework goes out)
  ctx = await ctxOf(coach, { viewport: { width: 1280, height: 900 } }); page = await ctx.newPage();
  const cerr = []; page.on("pageerror", (e) => cerr.push(e.message));
  await page.goto(B + "/");
  await page.waitForFunction(() => { const s = document.getElementById("rLesson"); return s && s.options.length === 9 && window.CFG && Array.isArray(CFG.topics); }, null, { timeout: 15000 }).catch(() => {});
  const ro = (await page.$$eval("#rLesson option", (o) => o.map((y) => y.textContent))).map(norm);
  ok(ro.length === 9 && ro[2] === "2 - " + T(2).title && ro[8] === "8 - " + T(8).title, "the coach room lists the 8 topics (" + ro.length + " choices) " + JSON.stringify(ro[2]));
  const sw = await page.evaluate(({ B, tk1 }) => {
    window._sumHist = []; window._lastSum = { sid: "TS1", topic: 3, list: [{ user: "g1", name: "אלון", email: true, url: B + "/s/" + tk1 }], mail: true, ts: Date.now(), keys: {} };
    showEmailSummary(); const s = document.getElementById("sumLesson"); return s ? { v: s.value, n: s.options.length } : null;
  }, { B, tk1 });
  ok(sw && sw.v === "3" && sw.n === 9, "the summary window shows the session's topic " + JSON.stringify(sw));
  await page.evaluate(() => { document.getElementById("sumLesson").value = "6"; window.__toasts = []; const t0 = window.toast; window.toast = (m, ms) => { window.__toasts.push(m); return t0(m, ms); }; });
  await page.evaluate(() => saveSummaryMeta(false));
  const toasts = await page.evaluate(() => window.__toasts.slice());
  ok(toasts.some((m) => m.includes('בנושא "' + T(6).title + '"') && /נשלחו ל-4 תלמידים/.test(m)), "saving the new topic tells the coach its homework went to the 4 students " + JSON.stringify(toasts));
  x = await topicsOf(pl(2)); ok(x.o[6] && x.o[6].hw && x.o[6].hw.n === spotsOf(6, 2).length, "the student has the new topic's homework");
  r = await req("GET", "/api/me/summaries", pl(2)); ok(r.j && (r.j.list || []).some((y) => y.topicT === T(6).title), "the student's past sessions show the new topic");
  ok(!cerr.length, "no errors in the coach room " + cerr.join(" | ").slice(0, 200));
  await ctx.close();

  // ---- the BB defence with an ante (the 21.12 gap): the model against the published solver numbers ----
  page = await (await br.newContext()).newPage();
  await page.route("**/*", (q) => (q.request().url().startsWith("file:") ? q.continue() : q.abort()));
  await page.goto("file://" + path.join(DIR, "index.html")).catch(() => {});
  await page.waitForFunction(() => window.OPRO && OPRO.bbd && OPRO.solver, null, { timeout: 20000 });
  const bbd = await page.evaluate(() => {
    const S = OPRO.solver, f = (g, o, e) => { const r = OPRO.bbd.weights(g, o, e); let t = 0, fo = 0; for (let i = 0; i < S.N; i++) { const k = S.classes[i], c = k.length === 2 ? 6 : k[2] === "s" ? 4 : 12; t += c; fo += c * r.w[i].fold; } return Math.round((1000 * fo) / t) / 10; };
    return { ep25: f("EP", 2, 25), ep50: f("EP", 2, 50), hj40: f("HJ", 2.3, 40), co40: f("CO", 2.3, 40), btn20: f("BTN", 2, 20), sb40: f("SB", 3.5, 40) };
  });
  ok(Math.abs(bbd.ep25 - 27.4) <= 0.6 && Math.abs(bbd.ep50 - 32.2) <= 0.6, "BB vs UTG 2BB with an ante folds as published: 27.4% at 25BB, 32.2% at 50BB " + JSON.stringify(bbd));
  ok(Math.abs(bbd.hj40 - 29.6) <= 0.6, "BB vs HJ 2.3BB at 40BB folds 29.6% (the 21.12 gap: it was 63.5%)");
  ok(bbd.co40 >= 28 && bbd.co40 <= 30 && bbd.btn20 >= 9.5 && bbd.btn20 <= 15.6 && bbd.sb40 >= 25 && bbd.sb40 <= 27.6, "BB vs CO, BTN and SB within the two sources each");
  await br.close();

  console.log("screenshots: " + SHOTS);
  srv.kill("SIGKILL");
  if (fails) { console.log(log.split("\n").filter((l) => /error|Error/.test(l)).slice(-10).join("\n")); }
  console.log(fails ? `${fails} FAILED` : "topic homework: all checks passed");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("ERR", e.stack || e.message); console.log(log.slice(-2000)); process.exit(1); });
