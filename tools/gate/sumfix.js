// usage: node tools/gate/sumfix.js <repo> [port]
// The 2 key hands of a summary and the videos: the default puts the hands the coach starred first, then a clear mistake,
// then the biggest pots; each hand says why it is there (only known reasons); the coach swaps a hand (the old video is
// dropped, a stale video is refused, the mail waits for the new one); the mail waits a few minutes after the session so a
// swap still makes it; a coach's send does not mail twice unless asked; the admin's sample summary mail and page.
// A hand in words reads in the right order (order.js): no amount and position that swapped places in a Hebrew line.
// Everything inside the mail: each hand's animated picture inline (the coach's page sends it; bad ones are refused),
// the videos attached, the hand step by step, the topic's homework questions with the answers at the end.
// In the browser: the picker in the summary window, a hidden tab pauses the videos, a closed tab is warned and can resume.
// The student's home lists the past coached sessions with the summary page and how many videos are ready; after a swap
// the same video address gives the new video (no stale copy in memory, and the links carry the upload time).
// Synthetic hands and made-up names only.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8211), SECRET = "s3cret-sumfix", B = "http://127.0.0.1:" + PORT;
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const exp = Date.now() + 86400000 * 400;
const coachVal = encodeURIComponent(sign(`coach|u:coach1|${exp}`)), coach = "op_access=" + coachVal, coach2 = "op_access=" + encodeURIComponent(sign(`coach|u:coach2|${exp}`));
const admin = "op_admin=" + encodeURIComponent(sign(`admin|1|${exp}`));
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opsumfix-")), MAILS = path.join(RUN, "mails.jsonl");
fs.writeFileSync(MAILS, "");
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "SUMRM", expires: 0, created: 1 }, coach2: { user: "coach2", name: "רון", roomCode: "OTHRM", expires: 0, created: 1 } }));
const P = {}; for (let i = 1; i <= 3; i++) P["g" + i] = { user: "g" + i, name: "שחקן" + i, google: `p${i}@x.com`, avV: 0, created: 1, stats: { base: {}, sessions: {} } };
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
const env = Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", GOOGLE_CLIENT_ID: "test-client", RESEND_API_KEY: "test", MAIL_FROM: "OUTPLAY <lab@example.com>", MOCK_MAIL_LOG: MAILS, PUBLIC_URL: B, SUM_PICK_SEC: "10", OUTPLAY_INBOX: "inbox@example.com" });
let log = "";
const srv = cp.spawn("node", ["-r", path.join(__dirname, "mock-net.js"), "server.js"], { cwd: DIR, env });
srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
async function waitUp(ms) { const t = Date.now(); while (Date.now() - t < ms) { try { const r = await fetch(B + "/api/config", { signal: AbortSignal.timeout(1500) }); if (r.ok) return true; } catch {} await sleep(250); } return false; }
async function req(m, u, c, body, h) { const r = await fetch(B + u, { method: m, headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h || {}), body: body == null ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, t, j }; }
const mails = () => fs.readFileSync(MAILS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const mailsTo = (a) => mails().filter((m) => m.to === a);
const mailProblems = require("./mailsafe.js");
// a key hand's header in the mail: "יד 1 #44" (the number in its own left-to-right span)
const keyH = (html, h) => new RegExp("יד \\d <span[^>]*>#" + h + "</span>").test(html);
const plain = (h) => h.replace(/<[^>]+>|\u200f/g, "").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const TP = require(path.join(DIR, "topics.js"));
async function waitMail(a, n, ms) { const t = Date.now(); while (Date.now() - t < ms) { if (mailsTo(a).length >= n) return true; await sleep(300); } return false; }
const F = { b: [], pot: 1.5, s: [[29.5, 0.5, 0, 0, 0], [29, 1, 0, 0, 0]], c: "פתיחת היד", d: 0 };
const hand = (h, net, why) => ({ h, net, head: "הגעה לשואודאון", names: ["שחקן", "בוט"], pos: ["SB", "BB"], btn: 0, hero: 0, ho: [["Ah", "Kd"], null], sh: [0, 0], fr: [F], why });
const vid = (tok, n, h, c) => req("POST", "/api/session/video", c || coach, { tok, n, i: 0, cnt: 1, data: Buffer.from("video-" + n).toString("base64"), type: "video/mp4", size: 7, h });
const pageKey = async (tok) => { const pg = await req("GET", "/s/" + tok, ""); const m = /const KEY=(\[[\s\S]*?\]);const WHY=/.exec(pg.t); let k = null; try { k = JSON.parse(m[1]); } catch {} const v = /const VID=(\[[^\]]*\])/.exec(pg.t); return { s: pg.s, t: pg.t, key: k, vid: v ? JSON.parse(v[1]) : null }; };
async function room(code) {
  const HT = crypto.randomBytes(16).toString("hex");
  const meta = { n: 6, modeKey: "d20", seats: ["דני", "שחקן1", "שחקן2", "שחקן3", null, null], started: true, ended: false };
  const mk = await req("POST", "/api/kv/set", coach, { key: `room_${code}_meta`, value: JSON.stringify(meta) }, { "x-host-token": HT });
  return mk.j && mk.j.ok ? HT : null;
}

(async () => {
  ok(await waitUp(30000), "server up");
  // ---------- A. over HTTP ----------
  const HT = await room("SUMRM"); ok(!!HT, "the coach opens the room");
  const names = ["שחקן1", "שחקן2", "שחקן3"], uids = {}, stats = {}, net = {};
  names.forEach((nm, i) => { uids[nm] = "p:g" + (i + 1); stats[nm] = { hands: 40, vpip: 9 + i, pfr: 7 + i }; net[nm] = 10 - i * 7; });
  // student 3 plays in the way that brings every line with "3-bet", "4-bet" and "c-bet" into the page and the mail
  Object.assign(stats["שחקן3"], { opp3: 20, b3: 0, oppF3: 5, f3: 5, oppCb: 5, cb: 1, sawFlop: 12, wtsd: 6, wsd: 1, oppAts: 8, ats: 1 });
  const ext = { "שחקן3": { g: { score: 58, n: 12, good: 6, inacc: 3, mist: 3, carr: 0, est: 0, loss: 3.1, pre: [8, 5], post: [4, 1], top: [{ h: 15, st: "PREFLOP", hole: ["Ah", "Kd"], pos: "CO", lab: "פולד מול 3-bet", best: "4-bet", loss: 2.4, txt: "AKo מ-CO מול 3-bet: היד חזקה מדי לפולד. 4-bet או אול-אין." }] } } };
  const keyHands = { "שחקן1": [hand(12, 5, "star"), hand(30, -3, "constructor")], "שחקן2": [hand(14, 2, "mistake"), hand(31, -4, "swing")], "שחקן3": [hand(15, 1, "inacc"), hand(32, 6, "swing")] };
  const t0 = Date.now();
  const sum = await req("POST", "/api/session/summary", coach, { room: "SUMRM", sid: "S1", hands: 40, durationMin: 60, uids, stats, net, keyHands, ext, lesson: 1 }, { "x-host-token": HT });
  ok(sum.j && sum.j.ok && sum.j.players === 3, "summary saved for the 3 students");
  const list = (sum.j && sum.j.list) || [], tokOf = (u) => { const x = list.find((y) => y.user === u); return x ? x.url.split("/s/")[1] : ""; };
  const [t1, t2, t3] = ["g1", "g2", "g3"].map(tokOf);
  const k1 = await pageKey(t1);
  ok(k1.s === 200 && k1.key && k1.key[0].why === "star" && k1.key[1].why === undefined, "a known reason is kept, an unknown one is dropped " + JSON.stringify(k1.key && k1.key.map((x) => x.why)));
  ok(k1.t.includes("הידיים שהכי כדאי ללמוד מהן מהאימון") && !k1.t.includes("התנודה הגדולה") && !k1.t.includes("נוצר אוטומטית"), "the page says the hands are the ones to learn from, and no 'made automatically' line");
  ok(k1.t.includes("המאמן סימן את היד הזו לדיון") && /function why\(h\)/.test(k1.t), "the page shows each hand's reason");
  // the page gets only the student's cards and the cards shown at showdown
  const priv = Object.assign(hand(16, 1), { ho: [["Ah", "Kd"], ["7c", "2d"]], sh: [0, 0] }), shown = Object.assign(hand(17, 2), { ho: [["Qh", "Qd"], ["9c", "9d"]], sh: [1, 1] });
  ok(((await req("POST", "/api/session/keyhand", coach, { tok: t3, n: 0, hand: priv })).j || {}).ok && ((await req("POST", "/api/session/keyhand", coach, { tok: t3, n: 1, hand: shown })).j || {}).ok, "the coach swaps in a folded hand and a showdown hand");
  const k3 = await pageKey(t3), raw3 = k3.t.slice(k3.t.indexOf("const KEY="), k3.t.indexOf("const WHY="));
  ok(k3.key && JSON.stringify(k3.key[0].ho) === JSON.stringify([["Ah", "Kd"], [null, null]]) && JSON.stringify(k3.key[1].ho) === JSON.stringify([["Qh", "Qd"], ["9c", "9d"]]) && !raw3.includes("7c") && !raw3.includes("2d"),
    "the page has the student's cards and the cards shown at showdown, and not a folded player's cards " + JSON.stringify(k3.key && k3.key.map((x) => x.ho)));
  ok(((await req("POST", "/api/session/keyhand", coach, { tok: t3, n: 0, hand: hand(15, 1, "inacc") })).j || {}).ok && ((await req("POST", "/api/session/keyhand", coach, { tok: t3, n: 1, hand: hand(32, 6, "swing") })).j || {}).ok, "student 3's hands are back as they were");

  // the pick window: both videos are in, and still no mail for a few seconds after the session
  ok((await vid(t1, 0, 12)).j.ok && (await vid(t1, 1, 30)).j.ok, "student 1's two videos are in");
  await sleep(Math.max(0, t0 + 6000 - Date.now()));
  ok(mailsTo("p1@x.com").length === 0, "no mail before the pick window ends (" + Math.round((Date.now() - t0) / 1000) + "s after the session)");
  ok(await waitMail("p1@x.com", 1, 25000), "the mail leaves after the pick window");
  const m1 = mailsTo("p1@x.com")[0] || { html: "" };
  ok(m1.html.includes("המאמן סימן את היד הזו לדיון") && !/constructor|function/.test(m1.html), "the mail shows the hand's reason, and nothing from an unknown code");
  ok(m1.html.includes("הידיים שהכי כדאי ללמוד מהן מהאימון") && !m1.html.includes("נוצר אוטומטית") && m1.html.includes("אפשר להשיב למייל הזה עם שאלות למאמן"), "mail: the new line under the hands, no 'made automatically', the reply line stays");

  // the coach swaps student 2's second hand before the mail
  const sw = await req("POST", "/api/session/keyhand", coach, { tok: t2, n: 1, hand: hand(44, 7, "star") });
  ok(sw.j && sw.j.ok && sw.j.mailed === false, "swap before the mail " + sw.t.slice(0, 80));
  const k2 = await pageKey(t2);
  ok(k2.key && k2.key[1].h === 44 && k2.key[1].why === "coach" && k2.key[0].h === 14, "the page shows the coach's hand, marked as the coach's pick");
  ok((await req("POST", "/api/session/keyhand", coach2, { tok: t2, n: 1, hand: hand(45, 1) })).s === 403, "another coach cannot swap it");
  const nc = await req("POST", "/api/session/keyhand", "", { tok: t2, n: 1, hand: hand(45, 1) });
  ok(nc.s === 401 || nc.s === 403, "no coach, no swap (" + nc.s + ")");
  const bad = [{ tok: t2, n: 2, hand: hand(45, 1) }, { tok: t2, n: 0, hand: { h: 45 } }, { tok: "zz", n: 0, hand: hand(45, 1) }, { tok: t2, n: 0, hand: [1] }];
  const bs = []; for (const x of bad) bs.push((await req("POST", "/api/session/keyhand", coach, x)).s);
  ok(bs.every((s) => s === 400), "bad swaps are refused " + bs.join(","));
  ok((await req("POST", "/api/session/keyhand", coach, { tok: "ab".repeat(12), n: 0, hand: hand(45, 1) })).s === 404, "a summary that does not exist: 404");
  const stale = await vid(t2, 1, 31);
  ok(stale.s === 409, "a video of the hand that was swapped out is refused (" + stale.s + ")");
  ok((await vid(t2, 1, 44)).j.ok && (await vid(t2, 0, 14)).j.ok, "the videos of the hands in the summary are taken");
  ok(await waitMail("p2@x.com", 1, 25000), "student 2's mail left once the new video was in");
  const m2 = mailsTo("p2@x.com")[0] || { html: "" };
  ok(keyH(m2.html, 44) && !keyH(m2.html, 31) && m2.html.includes("המאמן בחר את היד הזו בשבילך") && m2.html.includes("יד עם החלטה שכדאי לתקן"), "the mail has the coach's hand and both reasons");

  // after the mail: the swap still updates the page and says the mail already left
  const sw2 = await req("POST", "/api/session/keyhand", coach, { tok: t1, n: 0, hand: hand(20, 3) });
  ok(sw2.j && sw2.j.ok && sw2.j.mailed === true, "a swap after the mail says the mail already left");
  const k1b = await pageKey(t1);
  ok(k1b.key[0].h === 20 && k1b.vid && k1b.vid[0] === null && k1b.vid[1], "the page has the new hand and drops only its old video " + JSON.stringify(k1b.vid));
  const e1 = await req("POST", "/api/session/email", coach, { sid: "S1", users: ["g1"] });
  ok(e1.j && e1.j.ok && e1.j.results[0].skipped && mailsTo("p1@x.com").length === 1, "the coach's send skips a student who already got the summary");
  const e2 = await req("POST", "/api/session/email", coach, { sid: "S1", users: ["g1"], force: true });
  ok(e2.j && e2.j.ok && e2.j.results[0].ok && !e2.j.results[0].skipped, "send again on purpose");
  ok(await waitMail("p1@x.com", 2, 5000), "student 1 got the summary again");
  const m1b = mailsTo("p1@x.com")[1] || { html: "" };
  ok(keyH(m1b.html, 20) && m1b.html.includes("המאמן בחר את היד הזו בשבילך") && m1b.html.includes("הסשן הבא ברמת"), "the second mail has the new hand and the next session block");

  // ---------- the admin's sample summary ----------
  ok((await req("POST", "/api/admin/mail/sample", "", { to: "sample-test@example.com" })).s === 401, "sample mail: admin only");
  ok((await req("POST", "/api/admin/mail/sample", admin, { to: "not-an-address" })).s === 400, "sample mail: a bad address is refused");
  const sm = await req("POST", "/api/admin/mail/sample", admin, { to: "sample-test@example.com" });
  ok(sm.j && sm.j.ok && /\/s\/[a-f0-9]{24}$/.test(sm.j.url || ""), "sample mail sent " + sm.t.slice(0, 120));
  ok(await waitMail("sample-test@example.com", 1, 5000), "the sample mail arrived");
  const ms = mailsTo("sample-test@example.com")[0] || { html: "", subject: "" };
  ok(/דוגמה/.test(ms.subject) && ms.html.includes("תלמיד לדוגמה") && keyH(ms.html, 17) && keyH(ms.html, 23) && ms.html.includes("המאמן סימן את היד הזו לדיון") && ms.html.includes("יד עם החלטה שכדאי לתקן"), "the sample mail looks like a student's mail, with the two hands and their reasons");
  ok(ms.html.includes("A2o") && ms.html.includes("אול-אין") && !ms.html.includes("נוצר אוטומטית"), "the sample mistake is the computed push/fold one");
  const smp = mailProblems(ms.html).concat(mailProblems(m1b.html));
  ok(!smp.length, "the summary mails keep their look in every mail app: a dark document, colors only on table cells " + smp.slice(0, 3).join(" | "));
  ok(ms.html.includes("ציון ההחלטות שלך") && ms.html.includes("שיעורי הבית שלך") && ms.html.includes("לסיכום המלא וגרף הסשן"), "the sample mail keeps all its parts");
  const SA = ms.att || [], sf = (f) => sha(fs.readFileSync(path.join(DIR, "samples", f)));
  ok(SA.length === 4 && SA.filter((a) => a.t === "image/gif").map((a) => a.cid + ":" + a.sha).join() === ["hand1@outplay:" + sf("sample-hand-1.gif"), "hand2@outplay:" + sf("sample-hand-2.gif")].join()
    && SA.filter((a) => a.t === "video/mp4").map((a) => a.f + ":" + a.sha).join() === ["OUTPLAY-hand-1.mp4:" + sf("sample-hand-1.mp4"), "OUTPLAY-hand-2.mp4:" + sf("sample-hand-2.mp4")].join()
    && ms.html.includes('src="cid:hand1@outplay"') && ms.html.includes('src="cid:hand2@outplay"'), "the sample mail has both hands' pictures inside it and both videos attached " + JSON.stringify(SA.map((a) => [a.f, a.cid, a.n])));
  const MS = plain(ms.html);
  ok(MS.includes("BTN זוכה ב-16.1 BB") && MS.includes("BB: מקבל בחזרה 0.5 BB") && MS.includes("BB זוכה ב-1 BB") && MS.includes("היד שלך: A♥Q♦ ב-BTN · ערימה 30 BB"), "the sample hands step by step: the pot, the bet that came back, who won");
  ok(MS.includes("כדאי לענות לבד קודם") && MS.indexOf("כדאי לענות לבד קודם") < MS.indexOf("לסיכום המלא וגרף הסשן") && MS.indexOf("לסיכום המלא וגרף הסשן") < MS.indexOf("התשובות לשיעורי הבית"), "the sample mail has the homework questions, and the answers only at the end");
  ok(Buffer.byteLength(ms.html) < 95000, "the sample mail stays under the size where Gmail cuts a mail (" + Buffer.byteLength(ms.html) + " bytes)");
  const spath = sm.j ? sm.j.url.replace(B, "") : "/s/x";
  const sp = await req("GET", spath, "");
  ok(sp.s === 200 && sp.t.includes("תלמיד לדוגמה") && sp.t.includes("פתיחת היד") && sp.t.includes("A2o"), "the sample page opens with the hands step by step");
  const sm2 = await req("POST", "/api/admin/mail/sample", admin, {});
  ok(sm2.j && sm2.j.ok && sm2.j.to === "inbox@example.com", "no address: the sample goes to the OUTPLAY inbox");
  ok((await req("GET", spath, "")).s === 404 && (await req("GET", sm2.j.url.replace(B, ""), "")).s === 200, "a new sample replaces the old sample page");
  const lg = await req("GET", "/api/admin/log", admin);
  ok(((lg.j && lg.j.list) || []).some((x) => x.what === "sample"), "the sample mail is in the action log");
  // ---------- the student's home: past coached sessions, the summary page and the videos ----------
  const plc = (u) => "op_access=" + encodeURIComponent(sign(`pl|${u}|${exp}`));
  const hm = async (u) => (await req("GET", "/api/home", plc(u))).j || {};
  const h1 = await hm("g1"), h2 = await hm("g2"), h3 = await hm("g3");
  const p1 = (h1.past || [])[0] || {}, p2 = (h2.past || [])[0] || {}, p3 = (h3.past || [])[0] || {};
  ok(h1.ok && h1.pastN === 1 && p1.url === "/s/" + t1 && p1.coach === "דני" && p1.hands === 40 && p1.net === 10, "home: the last session links to its summary " + JSON.stringify(p1));
  ok(p1.need === 2 && p1.vids === 1 && p2.vids === 2 && p3.vids === 0 && p3.need === 2, "home: how many videos are ready, a swapped-out hand's video not counted " + [p1.vids, p2.vids, p3.vids].join(","));
  const ms1 = await req("GET", "/api/me/summaries", plc("g1"));
  ok(ms1.j && ms1.j.ok && ms1.j.list.length === 1 && ms1.j.list[0].tok === t1, "the full list of the student's summaries");
  ok((await req("GET", "/api/home", "")).s === 401, "no student, no home");
  const vget = async (u) => { const r = await fetch(B + u); return r.status === 200 ? Buffer.from(await r.arrayBuffer()).toString() : "status " + r.status; };
  const kv = await pageKey(t2), u21 = (kv.vid && kv.vid[1]) || "";
  ok(/^\/v\/[a-f0-9]+\/1\.mp4\?t=\d+$/.test(u21), "the video link carries the upload time " + u21);
  ok((await vget(u21)) === "video-1", "the student watches the video");
  ok(((await req("POST", "/api/session/keyhand", coach, { tok: t2, n: 1, hand: hand(46, 2) })).j || {}).ok, "the coach swaps that hand after it was watched");
  ok((((await hm("g2")).past || [])[0] || {}).vids === 1, "home: the new hand's video is not ready yet");
  const nv = await req("POST", "/api/session/video", coach, { tok: t2, n: 1, i: 0, cnt: 1, data: Buffer.from("video-new").toString("base64"), type: "video/mp4", size: 9, h: 46 });
  ok(nv.j && nv.j.ok, "the new hand's video is in");
  const kv2 = await pageKey(t2), u21b = (kv2.vid && kv2.vid[1]) || "";
  const g1v = await vget(u21b), g0v = await vget(u21);
  ok(u21b && u21b !== u21 && g1v === "video-new" && g0v === "video-new", "the new video plays, also from the old link: no stale copy " + JSON.stringify([g1v, g0v]));
  ok((((await hm("g2")).past || [])[0] || {}).vids === 2, "home: both videos ready again");
  // ---------- everything inside the mail: student 3's hand pictures and videos, the homework written in ----------
  const GIF1 = Buffer.from("47494638396101000100800000ffffff0000002c00000000010001000002024401003b", "hex"), GIF2 = Buffer.from(GIF1);
  GIF2[13] = 0x22; GIF2[14] = 0xd1; GIF2[15] = 0x60; // the same 1x1 picture in another color
  const gif = (tok, n, h, data, c) => req("POST", "/api/session/gif", c == null ? coach : c, { tok, n, h, data: (data || GIF1).toString("base64") });
  const gbad = [Buffer.from("GIF87a" + "x".repeat(40) + ";"), Buffer.concat([GIF1.subarray(0, GIF1.length - 1), Buffer.from([0])]), Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(600001 - 7), Buffer.from([0x3b])])];
  const gbs = []; for (const x of gbad) gbs.push((await gif(t3, 0, 15, x)).s);
  ok(gbs.every((x) => x === 400), "a picture that is not a GIF, is cut short or is too big is refused " + gbs.join(","));
  ok((await gif(t3, 1, 99)).s === 409, "a picture of a hand that is not in the summary is refused");
  const gc2 = await gif(t3, 0, 15, null, coach2), gc0 = await gif(t3, 0, 15, null, "");
  ok(gc2.s === 403 && (gc0.s === 401 || gc0.s === 403), "no picture from another coach or from no coach " + [gc2.s, gc0.s].join(","));
  ok(((await gif(t3, 0, 15)).j || {}).ok && ((await gif(t3, 1, 32, GIF2)).j || {}).ok, "the coach's page sends both hand pictures");
  ok(mailsTo("p3@x.com").length === 0, "student 3's mail still waits for the videos");
  ok((await vid(t3, 0, 15)).j.ok && (await vid(t3, 1, 32)).j.ok, "student 3's videos are in");
  ok(await waitMail("p3@x.com", 1, 25000), "student 3's mail left");
  const m3 = mailsTo("p3@x.com")[0] || { html: "", att: [] }, A3 = m3.att || [], g3 = A3.filter((a) => a.t === "image/gif"), v3 = A3.filter((a) => a.t === "video/mp4");
  ok(g3.length === 2 && g3[0].cid === "hand1@outplay" && g3[1].cid === "hand2@outplay" && g3[0].sha === sha(GIF1) && g3[1].sha === sha(GIF2) && m3.html.includes('src="cid:hand1@outplay"') && m3.html.includes('src="cid:hand2@outplay"'), "each hand's picture is inside the mail, the same bytes the page sent " + JSON.stringify(g3.map((a) => [a.f, a.cid, a.n])));
  ok(v3.length === 2 && v3.map((a) => a.f).join() === "OUTPLAY-hand-1.mp4,OUTPLAY-hand-2.mp4" && v3.every((a) => a.n === 7 && !a.cid) && (m3.html.match(/מצורף למייל הזה/g) || []).length === 2, "both videos are attached, and each hand says so " + JSON.stringify(v3.map((a) => [a.f, a.n])));
  ok(/\/v\/[a-f0-9]+\/0\.mp4\?t=\d+/.test(m3.html) && /\/v\/[a-f0-9]+\/1\.mp4\?t=\d+/.test(m3.html) && /לצפייה בדפדפן<\/a>, בלי התחברות/.test(m3.html), "an attached video also opens from a link, with no sign-in");
  const M3 = plain(m3.html), lv3 = [1, 2, 3].find((lv) => { const sp = TP.spotsOf(1, lv).slice(0, 8).map(TP.spotOut); return sp.length > 0 && sp.every((q) => M3.includes(q.q) && M3.includes(q.why) && q.opts.every((o) => M3.includes(o))); });
  ok(!!lv3, "the topic's homework is written in the mail: every question, option and explanation (level " + lv3 + ")");
  const qn = lv3 ? Math.min(8, TP.spotsOf(1, lv3).length) : -1, ia = M3.indexOf("התשובות לשיעורי הבית");
  ok(M3.includes(qn + " שאלות על ") && M3.indexOf("כדאי לענות לבד קודם") < M3.indexOf("לסיכום המלא וגרף הסשן") && M3.indexOf("לסיכום המלא וגרף הסשן") < ia && ia > 0
    && TP.spotsOf(1, lv3).slice(0, 8).map(TP.spotOut).every((q) => M3.indexOf(q.why) > ia), "the questions come first and every explanation only after them, at the end of the mail");
  ok(m3.html.includes(B + "/lab/hw/1") && M3.includes("רוצה שהמאמן יראה את התשובות שלך? אפשר לענות גם במעבדה") && !m3.html.includes("לשיעורי הבית של הנושא</a>"), "the lab is an option under the questions, not a button the student needs");
  const p3m = mailProblems(m3.html);
  ok(!p3m.length && Buffer.byteLength(m3.html) < 95000, "student 3's mail keeps its look in every mail app and its size (" + Buffer.byteLength(m3.html) + " bytes) " + p3m.slice(0, 2).join(" | "));
  const mailsBefore = mails().length;

  // ---------- B. in the browser: the picker, a hidden tab, the warning on close, resume ----------
  const br = await chromium.launch(); const errs = [];
  // a line of actions gives each action to the right player: an amount and the position after it must not swap places
  // ("BTN raises to 2.2 BB, SB folds" was read as "BTN raises to SB")
  { const op = await br.newPage({ viewport: { width: 390, height: 844 } }), look = "(" + require("./order.js").toString() + ")()";
    for (const [nm, html] of [["sample", ms.html], ["student's", m1b.html], ["third student's", m3.html]]) { await op.setContent(html, { waitUntil: "domcontentloaded" }); const w = await op.evaluate(look); ok(!w.length, `the ${nm} mail reads in the right order from right to left ` + JSON.stringify(w.slice(0, 3))); }
    { await op.goto(B + "/s/" + t3); await op.waitForTimeout(400); const w = await op.evaluate(look), tx = await op.evaluate(() => document.body.innerText); ok(!w.length && /מול .?3-bet: קל לנצל/.test(tx) && /או .?4-bet\), ויעד/.test(tx) && /היד חזקה מדי לפולד/.test(tx), "the summary page reads in the right order too, with the lines about a 3-bet in it " + JSON.stringify(w.slice(0, 3))); }
    ok(/או .?4-bet\), ויעד/.test(M3) && /היד חזקה מדי לפולד/.test(M3), "and the third student's mail holds the same lines");
    await op.setContent('<div dir="rtl">מקפלים יותר מדי מול 3-bet.</div>'); ok((await op.evaluate(look)).length === 1, "the check itself sees a 3-bet that is shown as bet-3");
    await op.setContent('<div dir="rtl">רייז ל-<span dir="ltr" style="unicode-bidi:embed">2.2 BB</span> · <span dir="ltr" style="unicode-bidi:embed">SB</span>: פולד</div>'); ok((await op.evaluate(look)).length === 1, "the check itself sees two words that swapped");
    await op.setContent('<div dir="rtl">עם אנטה <span dir="ltr">1BB.</span> פתחת</div>'); ok((await op.evaluate(look)).length === 1, "and a period on the wrong side of a number");
    await op.close(); }
  try {
    const ctx = await br.newContext(); await ctx.addCookies([{ name: "op_access", value: coachVal, url: B }]);
    const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(B + "/"); await p.waitForTimeout(1200);
    const G1 = await p.evaluate(() => {
      $("soloBots").value = "5"; const S = $("num"); S.value = "6"; renderPlayers(); sel = "d20"; $("ante").value = "0";
      startSession(); clearInterval(timer); clearTimeout(nextTimer); G.auto = false; G.botLevel = "pro"; G.botSeats = G.p.map((x, i) => i);
      G.p[2].name = "שחקן1";
      // the coach stars a small hand the student played; the coach's grading found a clear mistake in another small hand
      const me = "שחקן1", played = (k) => { const H = normalizeHand(history[k]), hi = H.names.indexOf(me); return H.acts.some((x) => x.i === hi && !(x.st === "PREFLOP" && x.t === "fold")); };
      // 45 hands, and more while the student has played fewer than 2 small hands (the deal is random)
      let rk0 = [], small = [];
      for (let h = 0; h < 150; h++) {
        G.p.forEach((q) => { if (q.stack <= 0) { q.stack = 20 * G.bb; q.busted = false; } });
        G.street = "SHOWDOWN"; G.ended = false; G.button = nextSeat(G.button); newHand();
        let g = 0; while (G.current != null && G.street !== "SHOWDOWN" && g++ < 120) { const i = G.current, d = botDecide(i); revealSeat = i; act(d.type, d.amount); }
        if (h >= 44) { rk0 = keyHandRank(history, me); small = rk0.slice(2).filter((x) => played(x.k)); if (small.length >= 2) break; }
      }
      clearInterval(timer); clearTimeout(nextTimer);
      if (small.length < 2) return { err: "few hands " + rk0.length };
      const star = small[small.length - 1], mis = small[small.length - 2];
      history[star.k].mark = true; OPRO.handNotes = () => ({ [mis.hand]: { m: 1, i: 0, loss: 2 } });
      const rk = keyHandRank(history, me), ks = keyHandIdx(history, me);
      const frames = ks.map((k) => { const f = handFrames(history[k], me); f.why = rk.find((x) => x.k === k).why; return f; });
      return { hands: history.length, top: rk.slice(0, 3).map((x) => [x.k, x.why]), star: star.k, mis: mis.k, ks, frames, other: rk.filter((x) => !ks.includes(x.k)).map((x) => x.k), hset: ks.map((k) => history[k].hand) };
    });
    ok(!G1.err && G1.hands >= 30, "the browser played " + G1.hands + " bot hands " + (G1.err || ""));
    ok(G1.top && G1.top[0][0] === G1.star && G1.top[0][1] === "star" && G1.top[1][0] === G1.mis && G1.top[1][1] === "mistake", "default: the starred hand first, then the mistake, then the pots " + JSON.stringify(G1.top));
    ok(G1.ks && G1.ks.length === 2 && G1.ks.includes(G1.star) && G1.ks.includes(G1.mis) && G1.ks[0] < G1.ks[1], "the summary takes those 2, in hand order");
    // the hand picture of the mail: made in the page from a real hand, then decoded back by the browser itself
    const GF = await p.evaluate(async (k) => {
      const me = "שחקן1", H = normalizeHand(history[k]), steps = vidSteps(H), t0 = performance.now(), g = await makeHandGif(H, me), ms = Math.round(performance.now() - t0);
      if (!g) return { err: "no picture", steps: steps.length };
      const dec = new ImageDecoder({ data: g, type: "image/gif" }); await dec.tracks.ready; await dec.completed;
      const tr = dec.tracks.selectedTrack || dec.tracks[0]; if (!tr) return { err: "the browser found no frames", size: g.length };
      const n = tr.frameCount, cv = document.createElement("canvas"); cv.width = 540; cv.height = 960;
      const cx = cv.getContext("2d", { willReadFrequently: true }), last = await dec.decode({ frameIndex: n - 1 }), w = last.image.displayWidth, h = last.image.displayHeight;
      cx.drawImage(last.image, 0, 0); last.image.close(); const a = cx.getImageData(0, 0, 540, 960).data;
      const big = document.createElement("canvas"); big.width = VID_W; big.height = VID_H; const st = steps[steps.length - 1];
      drawVideoFrame(big.getContext("2d"), H, st, st.hold, { hero: me, all: false, bb: true, noFoot: true, flat: true });
      cx.clearRect(0, 0, 540, 960); cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = "high"; cx.drawImage(big, 0, 0, 540, 960); const b = cx.getImageData(0, 0, 540, 960).data;
      let sum = 0, max = 0, far = 0; for (let i = 0; i < a.length; i += 4) { let m = 0; for (let c = 0; c < 3; c++) { const d = Math.abs(a[i + c] - b[i + c]); sum += d; if (d > m) m = d; } if (m > max) max = m; if (m > 48) far++; }
      return { size: g.length, head: String.fromCharCode(...g.subarray(0, 6)), end: g[g.length - 1], n, steps: steps.length, w, h, ms, mean: Math.round((sum / (a.length / 4 * 3)) * 100) / 100, max, far };
    }, G1.ks[0]);
    ok(!GF.err && GF.head === "GIF89a" && GF.end === 0x3b && GF.size <= 600000 && GF.w === 540 && GF.h === 960 && GF.n >= 2 && GF.n <= GF.steps && GF.mean < 3 && GF.far < 540 * 960 * 0.002,
      "the hand's picture for the mail: made from the real hand, under the size limit, and decoded back to the same drawing " + JSON.stringify(GF));
    const HT2 = await room("SUMB");
    const sb = await req("POST", "/api/session/summary", coach, { room: "SUMB", sid: "SB1", hands: G1.hands, durationMin: 30, uids: { "שחקן1": "p:g1" }, stats: { "שחקן1": { hands: 40, vpip: 10, pfr: 8 } }, net: { "שחקן1": 2 }, keyHands: { "שחקן1": G1.frames }, lesson: 0 }, { "x-host-token": HT2 });
    const tb = sb.j && sb.j.list && sb.j.list[0] ? sb.j.list[0].url.split("/s/")[1] : "";
    ok(!!tb, "the browser's summary is saved");
    const kb = await pageKey(tb);
    const hidden = G1.frames.reduce((n, f) => n + (f.ho || []).filter((c, i) => c && i !== f.hero && !(f.sh || [])[i]).length, 0);
    ok(hidden > 0 && kb.key && kb.key.length === 2 && kb.key.every((h) => (h.ho || []).every((c, i) => !c || i === h.hero || (h.sh || [])[i] || c.every((x) => x === null))),
      "real hands: the coach's page sent the cards of " + hidden + " players who did not show, and the student's page has none of them");
    // the page still draws every seat's cards at the start of each hand: the student's own, and backs for the others
    // (in a separate window: the coach's page keeps making the videos and pictures)
    const vc = await br.newContext(), vp = await vc.newPage(); vp.on("pageerror", (e) => errs.push("summary page: " + e.message));
    await vp.goto(B + "/s/" + tb); await vp.waitForTimeout(600);
    const SC = await vp.evaluate(() => [...document.querySelectorAll(".rp")].map((rp) => { const st = [...rp.querySelectorAll(".st")]; return [st.length, st.filter((e) => e.querySelectorAll(".hc > *").length === 2).length, rp.querySelectorAll(".st.me .hc > *").length]; }));
    ok(SC.length === 2 && SC.every((x) => x[0] >= 2 && x[1] === x[0] && x[2] === 2), "the student's page draws 2 cards for every seat at the start of each hand (the student's own, backs for the others) " + JSON.stringify(SC));
    await vc.close();
    ok(kb.key && kb.key.map((x) => x.why).join(",") === G1.ks.map((k) => (k === G1.star ? "star" : "mistake")).join(","), "the summary keeps each hand's reason " + JSON.stringify(kb.key && kb.key.map((x) => x.why)));

    // the summary window: 2 pickers, each with the student's hands
    const D1 = await p.evaluate(({ tb, B, ks }) => {
      window._sumHist = history.slice();
      window._lastSum = { sid: "SB1", lesson: 0, list: [{ user: "g1", name: "שחקן1", email: true, url: B + "/s/" + tb }], mail: true, ts: Date.now(), keys: { "שחקן1": ks.slice() } };
      window.__made = []; vidMime = () => "video/webm";
      makeHandVideo = async (H, hero) => { window.__made.push(H.hand); await new Promise((r) => setTimeout(r, 150)); return { blob: new Blob(["v" + H.hand]), type: "video/webm" }; };
      showEmailSummary();
      const sels = [...document.querySelectorAll("#dlgBox select[data-kh]")];
      return { n: sels.length, opts: sels.map((s) => s.options.length), vals: sels.map((s) => +s.value), txt: sels[0] ? sels[0].options[0].textContent : "" };
    }, { tb, B, ks: G1.ks });
    ok(D1.n === 2 && D1.opts.every((x) => x >= 3) && D1.vals.join() === G1.ks.join(), "the summary window shows 2 hand pickers on the current hands " + JSON.stringify(D1));
    ok(/^#\d+ · .+ · [+-]?[\d.]+ BB/.test(D1.txt) && /★/.test(D1.txt), "each choice shows the hand number, cards, result and the star " + D1.txt);

    // swap hand 2: the server takes it, the video of the new hand is made and kept
    const newK = G1.other[0];
    await p.evaluate((k) => { const s = document.querySelectorAll("#dlgBox select[data-kh]")[1]; s.value = String(k); s.dispatchEvent(new Event("change")); }, newK);
    let kb2 = null; for (let i = 0; i < 40; i++) { kb2 = await pageKey(tb); if (kb2.key && kb2.key[1] && kb2.key[1].why === "coach" && kb2.vid && kb2.vid[1]) break; await sleep(250); }
    const newHand = await p.evaluate((k) => history[k].hand, newK);
    ok(kb2.key[1].h === newHand && kb2.key[1].why === "coach" && kb2.vid && kb2.vid[1], "the swap reached the summary and the new hand's video is in " + JSON.stringify({ h: kb2.key[1].h, want: newHand, vid: kb2.vid }));
    const made1 = await p.evaluate(() => window.__made.slice());
    ok(made1.length === 1 && made1[0] === newHand, "only the new hand's video was made " + JSON.stringify(made1));

    // a hidden tab: the video waits, the tab title says so, and it goes on when the tab is back
    await p.evaluate(() => { window.__hid = true; Object.defineProperty(document, "hidden", { configurable: true, get: () => window.__hid === true }); });
    const k0 = G1.other[1];
    await p.evaluate((k) => { const s = document.querySelectorAll("#dlgBox select[data-kh]")[0]; s.value = String(k); s.dispatchEvent(new Event("change")); }, k0);
    await sleep(1500);
    const H1 = await p.evaluate(() => ({ title: document.title, made: window.__made.length, chip: ($("vidChip") || {}).textContent || "", busy: vidGenBusy }));
    ok(H1.busy && /^⏸/.test(H1.title) && H1.made === 1 && /בהמתנה/.test(H1.chip), "hidden tab: nothing is recorded, the tab title and the chip say it waits " + JSON.stringify(H1));
    const unload = await p.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    ok(unload, "closing the tab while a video waits asks first");
    await p.evaluate(() => { window.__hid = false; document.dispatchEvent(new Event("visibilitychange")); });
    let kb3 = null; for (let i = 0; i < 40; i++) { kb3 = await pageKey(tb); if (kb3.vid && kb3.vid[0]) break; await sleep(250); }
    const H2 = await p.evaluate(() => ({ title: document.title, made: window.__made.length, busy: vidGenBusy, q: localStorage.getItem("op_vidq") }));
    ok(kb3.vid && kb3.vid[0] && H2.made === 2 && !/^⏸/.test(H2.title) && !H2.busy && H2.q === null, "back on the tab: the video is made and kept, the title is back, nothing left to do " + JSON.stringify(H2));
    const unload2 = await p.evaluate(() => { const e = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; });
    ok(!unload2, "with nothing to make, closing the tab does not ask");

    // the coach's own send button: the list says how each mail went, and the mail has the hand pictures inside
    await p.evaluate(() => { document.querySelector('#dlgBox [data-u="g1"]').checked = true; document.querySelector("#dlgBox .btn.gold").click(); });
    let cell = ""; for (let i = 0; i < 100; i++) { cell = await p.evaluate(() => (document.querySelector('#dlgBox [data-r="g1"]') || {}).textContent || ""); if (/[✓✗]|עוד לא יצא/.test(cell)) break; await sleep(200); }
    const mb = mailsTo("p1@x.com").filter((m) => m.html.includes("/s/" + tb)), gb = mb.length ? (mb[0].att || []).filter((a) => a.t === "image/gif").length : -1;
    ok(/✓ (כבר )?נשלח/.test(cell) && mb.length === 1 && gb === 2, "the coach's send button: one mail, with both hand pictures in it, and the list says it was sent " + JSON.stringify([cell, mb.length, gb]));

    // the same hand in both pickers is refused
    const dup = await p.evaluate(() => { const s = document.querySelectorAll("#dlgBox select[data-kh]"); const v1 = s[1].value; s[0].value = v1; s[0].dispatchEvent(new Event("change")); return { a: s[0].value, b: v1 }; });
    ok(dup.a !== dup.b, "the same hand cannot be in the summary twice");

    // a tab closed in the middle: the videos left are kept in the browser and offered after a reload
    const cur = await pageKey(tb);
    await p.evaluate(({ tb, h }) => { const k = history.findIndex((x) => x.hand === h); localStorage.setItem("op_vidq", JSON.stringify({ ts: Date.now(), jobs: [{ tok: tb, n: 1, name: "שחקן1", raw: history[k] }] })); }, { tb, h: cur.key[1].h });
    await p.reload(); await p.waitForTimeout(4500);
    const R1 = await p.evaluate(() => ({ box: !!$("vidResume"), txt: ($("vidResume") || {}).textContent || "" }));
    ok(R1.box && /1 סרטוני ידיים מהאימון האחרון עוד לא הופקו/.test(R1.txt), "after a reload the coach is offered to finish the videos " + R1.txt.slice(0, 80));
    const before = (await pageKey(tb)).vid[1];
    await p.evaluate(() => { window.__made = []; vidMime = () => "video/webm"; makeHandVideo = async (H) => { window.__made.push(H.hand); return { blob: new Blob(["r" + H.hand]), type: "video/webm" }; }; $("vidResGo").click(); });
    let R2 = null; for (let i = 0; i < 30; i++) { R2 = await p.evaluate(() => ({ made: window.__made.slice(), busy: vidGenBusy, q: localStorage.getItem("op_vidq") })); if (R2.made.length && !R2.busy) break; await sleep(250); }
    const after = (await pageKey(tb)).vid[1];
    ok(R2.made.length === 1 && R2.made[0] === cur.key[1].h && !R2.busy && R2.q === null && after && after !== null, "the video left over is made from the kept hand and stored " + JSON.stringify({ R2, before, after }));
    await p.evaluate(() => { localStorage.setItem("op_vidq", JSON.stringify({ ts: Date.now() - 13 * 3600000, jobs: [{ tok: "x", n: 0, name: "x", raw: {} }] })); });
    await p.reload(); await p.waitForTimeout(4500);
    const R3 = await p.evaluate(() => ({ box: !!$("vidResume"), q: localStorage.getItem("op_vidq") }));
    ok(!R3.box && R3.q === null, "videos left from over 12 hours ago are not offered");
    await ctx.close();
    // the admin's settings: the sample card works from the page
    const ac = await br.newContext(); await ac.addCookies([{ name: "op_admin", value: admin.split("=")[1], url: B }]);
    const ap = await ac.newPage(); ap.on("pageerror", (e) => errs.push("admin: " + e.message));
    await ap.goto(B + "/admin"); await ap.waitForTimeout(800);
    await ap.evaluate(() => { const t = document.getElementById("tb7"); if (t) t.click(); });
    await ap.waitForSelector("#sm_to", { timeout: 15000 });
    await ap.fill("#sm_to", "sample-page@example.com"); await ap.evaluate(() => CRM.sample());
    let amsg = ""; for (let i = 0; i < 30 && !/נשלח/.test(amsg); i++) { await sleep(200); amsg = await ap.evaluate(() => (document.getElementById("sm_ok") || {}).textContent || ""); }
    ok(/נשלח ל-sample-page@example.com/.test(amsg) && await ap.$("#sm_ok a"), "admin settings: the sample card sends and links to the sample page (" + amsg + ")");
    ok(await waitMail("sample-page@example.com", 1, 5000), "the sample from the admin page arrived");
    await ac.close();
    // the student's home in the browser: the card with the session, the videos and the link to the summary
    const sc = await br.newContext({ viewport: { width: 390, height: 844 } }); await sc.addCookies([{ name: "op_access", value: plc("g2").split("=")[1], url: B }]);
    const sp2 = await sc.newPage(); sp2.on("pageerror", (e) => errs.push("student: " + e.message));
    await sp2.goto(B + "/"); await sp2.waitForSelector("#shPast", { timeout: 8000 }).catch(() => {});
    const SH = await sp2.evaluate(() => { const b = document.getElementById("shPast"); const a = b && b.querySelector("a"); return { txt: b ? b.innerText : "", href: a ? a.getAttribute("href") : "" }; });
    ok(/האימונים והסרטונים שלי/.test(SH.txt) && /דני/.test(SH.txt) && /40 ידיים/.test(SH.txt) && /\+3BB/.test(SH.txt) && /2 סרטונים/.test(SH.txt) && SH.href === "/s/" + t2, "student home: the card shows the session, the result, the videos and links to the summary " + JSON.stringify(SH));
    await sp2.evaluate(() => stuPastAll()); await sp2.waitForTimeout(500);
    const SA = await sp2.evaluate(() => document.querySelectorAll("#shPast .sh-row a").length);
    ok(SA === 1, "the full list opens in the card (" + SA + ")");
    await sp2.click("#shPast a"); await sp2.waitForTimeout(600);
    ok(/\/s\/[a-f0-9]+$/.test(sp2.url()) && /הידיים שהכי כדאי ללמוד מהן/.test(await sp2.content()), "the link opens the summary page");
    await sc.close();
    ok(errs.length === 0, "no page errors " + JSON.stringify(errs.slice(0, 3)));
  } catch (e) { fails++; console.log("ERR", e.stack || e.message); }
  await br.close();
  ok(!/TypeError|ReferenceError|unhandledRejection/.test(log), "server log clean");
  // the pictures the coach's page made and sent on its own (with the videos) are inside the student's mail
  const mB = mails().slice(mailsBefore).filter((m) => m.to === "p1@x.com"), mBl = mB[mB.length - 1] || { html: "", att: [] }, gB = (mBl.att || []).filter((a) => a.t === "image/gif");
  ok(mB.length >= 1 && gB.length === 2 && gB.every((a) => a.n > 2000 && a.n <= 600000) && mBl.html.includes('src="cid:hand1@outplay"') && mBl.html.includes('src="cid:hand2@outplay"'),
    "the browser session's mail shows the two hand pictures the page made " + JSON.stringify({ mails: mB.length, gif: gB.map((a) => [a.cid, a.n]) }));
  void mailsBefore;
  console.log(fails ? `${fails} FAILED` : "ALL OK");
  try { srv.kill("SIGKILL"); } catch {}
  process.exit(fails ? 1 : 0);
})();
