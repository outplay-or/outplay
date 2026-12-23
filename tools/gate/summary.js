// usage: node tools/gate/summary.js <repo> [port]
// The end of a coached session, over HTTP: the summary for each student, the summary page, the mail with the
// two key hands once their videos are in, the coach's mail status, a mail that failed is tried again,
// and a mail that was waiting when the server stopped still goes out after the restart, once.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8201), SECRET = "s3cret-sum", B = "http://127.0.0.1:" + PORT;
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const ck = (kind, val, name = "op_access") => `${name}=${encodeURIComponent(sign(`${kind}|${val}|${Date.now() + 86400000 * 400}`))}`;
const coach = ck("coach", "u:coach1");
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opsum-")), DATA = path.join(RUN, "acc.json"), MAILS = path.join(RUN, "mails.jsonl");
fs.writeFileSync(MAILS, "");
fs.writeFileSync(DATA, JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "SUMRM", expires: 0, created: 1 } }));
const P = {}; for (let i = 1; i <= 3; i++) P["g" + i] = { user: "g" + i, name: "שחקן" + i, google: `p${i}@x.com`, avV: 0, created: 1, stats: { base: {}, sessions: {} } };
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
const env = Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: DATA, ADMIN_PASSWORD: "adminpw", GOOGLE_CLIENT_ID: "test-client", RESEND_API_KEY: "test", MAIL_FROM: "OUTPLAY <lab@example.com>", MOCK_MAIL_LOG: MAILS, PUBLIC_URL: B, MAIL_RETRY_MIN: "0.1", SUM_PICK_SEC: "0", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" });
let log = "";
const procs = []; process.on("exit", () => { for (const x of procs) try { x.kill("SIGKILL"); } catch {} }); // never leave a server behind
function start() { const s = cp.spawn("node", ["-r", path.join(__dirname, "mock-net.js"), "server.js"], { cwd: DIR, env }); s.stdout.on("data", (d) => (log += d)); s.stderr.on("data", (d) => (log += d)); procs.push(s); return s; }
async function waitUp(ms) { const t = Date.now(); while (Date.now() - t < ms) { try { const r = await fetch(B + "/api/config", { signal: AbortSignal.timeout(1500) }); if (r.ok) return true; } catch {} await sleep(250); } return false; }
async function req(m, u, c, body, h) { const r = await fetch(B + u, { method: m, headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h || {}), body: body == null ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j, t }; }
const mails = () => fs.readFileSync(MAILS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const mailsTo = (a) => mails().filter((m) => m.to === a);
async function waitMail(a, ms) { const t = Date.now(); while (Date.now() - t < ms) { if (mailsTo(a).length) return true; await sleep(300); } return false; }
const vid = (tok, n) => req("POST", "/api/session/video", coach, { tok, n, i: 0, cnt: 1, data: Buffer.from("video-" + n).toString("base64"), type: "video/mp4", size: 7 });
const status = async (toks) => { const r = await req("POST", "/api/session/mailstatus", coach, { toks }); const o = {}; for (const x of (r.j && r.j.list) || []) o[x.tok] = x; return o; };

(async () => {
  let srv = start();
  ok(await waitUp(30000), "server up");
  const HT = crypto.randomBytes(16).toString("hex");
  const meta = { n: 6, modeKey: "d20", seats: ["דני", "שחקן1", "שחקן2", "שחקן3", null, null], started: true, ended: false };
  const mk = await req("POST", "/api/kv/set", coach, { key: "room_SUMRM_meta", value: JSON.stringify(meta) }, { "x-host-token": HT });
  ok(mk.j && mk.j.ok, "the coach opens the room " + mk.t.slice(0, 80));
  const names = ["שחקן1", "שחקן2", "שחקן3"], uids = {}, stats = {}, net = {}, keyHands = {};
  names.forEach((nm, i) => { uids[nm] = "p:g" + (i + 1); stats[nm] = { hands: 40, vpip: 9 + i, pfr: 7 + i }; net[nm] = 10 - i * 7; keyHands[nm] = [{ h: 12 + i, net: 5 }, { h: 30 + i, net: -3 }]; });
  const sum = await req("POST", "/api/session/summary", coach, { room: "SUMRM", sid: "S1", hands: 40, durationMin: 60, uids, stats, net, keyHands, lesson: 1 }, { "x-host-token": HT });
  ok(sum.j && sum.j.ok && sum.j.players === 3, "summary saved for the 3 students " + sum.t.slice(0, 100));
  const list = (sum.j && sum.j.list) || [], tokOf = (u) => { const x = list.find((y) => y.user === u); return x ? x.url.split("/s/")[1] : ""; };
  const [t1, t2, t3] = ["g1", "g2", "g3"].map(tokOf), all = [t1, t2, t3];
  ok(all.every((t) => /^[a-f0-9]{24}$/.test(t)), "each student has a personal summary link");
  const pg = await req("GET", "/s/" + t1, "");
  ok(pg.s === 200 && pg.t.includes("שחקן1") && !pg.t.includes("שחקן2"), "the summary page opens with the student's own name only");
  const again = await req("POST", "/api/session/summary", coach, { room: "SUMRM", sid: "S1", hands: 40, durationMin: 60, uids, stats, net, keyHands, lesson: 1 }, { "x-host-token": HT });
  ok(again.j && again.j.dup, "the same summary sent twice is kept once");
  const st0 = await status(all);
  ok(all.every((t) => st0[t] && st0[t].state === "waiting"), "mail status: all 3 wait for their videos " + all.map((t) => st0[t] && st0[t].state).join(","));
  ok(mails().length === 0, "no mail before the videos are in");

  // 1. both videos of student 1 in: the mail goes out a few seconds later, with the page and both videos
  await vid(t1, 0); await vid(t1, 1);
  ok(await waitMail("p1@x.com", 15000), "student 1 got the summary mail after the videos");
  const m1 = mailsTo("p1@x.com")[0] || { html: "", subject: "" };
  ok(/הסיכום שלך מהאימון/.test(m1.subject) && m1.html.includes("/s/" + t1) && m1.html.includes("/v/" + t1 + "/0") && m1.html.includes("/v/" + t1 + "/1"), "the mail has the summary link and both key-hand videos");
  ok((await status([t1]))[t1].state === "sent", "mail status: student 1 sent");

  // 2. the mail service refuses student 2's mail: the coach sees it failed and that it will be tried again; then it goes out
  fs.writeFileSync(MAILS + ".fail", "1");
  await vid(t2, 0); await vid(t2, 1);
  let s2 = null; for (let i = 0; i < 40; i++) { s2 = (await status([t2]))[t2]; if (s2 && s2.state === "failed") break; await sleep(300); }
  ok(s2 && s2.state === "failed" && /Resend 500/.test(s2.error || ""), "mail status: student 2 failed, with the reason " + JSON.stringify(s2));
  ok(s2 && /ננסה שוב/.test(s2.error || ""), "the coach sees it will be tried again");
  fs.unlinkSync(MAILS + ".fail");
  ok(await waitMail("p2@x.com", 20000), "student 2's mail went out on the next try");
  ok((await status([t2]))[t2].state === "sent", "mail status: student 2 sent");

  // 3. student 3's videos are in and the server stops before the mail leaves: after the restart it goes out once
  await vid(t3, 0); await vid(t3, 1);
  srv.kill("SIGKILL"); await sleep(500);
  ok(mailsTo("p3@x.com").length === 0, "student 3's mail had not left when the server stopped");
  srv = start();
  ok(await waitUp(30000), "server up again");
  ok(await waitMail("p3@x.com", 90000), "student 3's mail went out after the restart");
  await sleep(1500);
  ok(mailsTo("p1@x.com").length === 1 && mailsTo("p2@x.com").length === 1 && mailsTo("p3@x.com").length === 1, "each student got exactly one mail (" + mails().map((m) => m.to.slice(0, 2)).join(",") + ")");
  ok((await status([t3]))[t3].state === "sent", "mail status: student 3 sent");
  const q = path.join(RUN, "archive"); const left = fs.readdirSync(q).filter((f) => /mailq/.test(f)).map((f) => fs.readFileSync(path.join(q, f), "utf8"));
  ok(left.every((v) => v === "{}"), "nothing left waiting " + left.join(" "));
  ok(!/TypeError|ReferenceError|unhandledRejection/.test(log), "server log clean");
  srv.kill(); await sleep(300);
  console.log(fails ? `SUMMARY FAIL ${fails}` : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e.stack, "\n" + log.slice(-1500)); process.exit(1); });
