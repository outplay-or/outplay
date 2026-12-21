// usage: node tools/gate/site.js <repo>
// Site -> platform, locally: quiz with part scores and track -> signup link -> account -> intake on the student card;
// coach display name follows an admin rename in sessions already made (public sessions API); the zadok name fix at start;
// manual punch-card loading in the admin center; the trial line on the join page.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process");
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opsite-")), PORT = 8183, SECRET = "s3cret", SS = "site-secret";
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ zadok: { user: "zadok", name: "zadok", roomCode: "ZDKRM", expires: 0, created: 1 }, coachx: { user: "coachx", name: "coachx", roomCode: "CXRM1", expires: 0, created: 1 }, nezer: { user: "nezer", name: "nezer", roomCode: "NZRM1", expires: 0, created: 1, salt: "x", hash: "keep" }, ben: { user: "ben", name: "Ben", roomCode: "BNRM1", expires: 0, created: 1 }, rami: { user: "rami", name: "rami", roomCode: "RMRM1", expires: 0, created: 1 } }));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const admin = `op_admin=${encodeURIComponent(sign(`admin|1|${Date.now() + 86400000}`))}`;
const srv = cp.spawn("node", ["./server.js"], { cwd: process.argv[2], env: Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", BOOK_TEST: "1", SITE_SECRET: SS }), stdio: ["ignore", "pipe", "pipe"] });
let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
const B = `http://127.0.0.1:${PORT}`;
async function req(m, u, c, body, h = {}) { const r = await fetch(B + u, { method: m, redirect: "manual", headers: Object.assign({ "Content-Type": "application/json", Cookie: c || "" }, h), body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j, h: r.headers }; }
const quiz = (o) => { const raw = JSON.stringify(Object.assign({ ts: Date.now(), name: "תלמיד בדיקה", email: "e2e@x.com" }, o)); return req("POST", "/api/site/quiz", "", raw, { "X-Outplay-Signature": "sha256=" + crypto.createHmac("sha256", SS).update(raw).digest("hex") }); };
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
(async () => {
  for (let i = 0; i < 40; i++) { try { await fetch(B + "/api/health"); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  // 1. quiz from the site: 32/34 with 6/8 in hand reading = advanced
  let r = await quiz({ level: "advanced", score: "32/34", parts: { a: 4, b: 22, c: 6 }, track: "full" });
  ok(r.j && r.j.ok && r.j.level === "advanced" && r.j.byRules, "quiz 4/22/6 -> advanced by the rules");
  const signup = r.j && r.j.signup; ok(/\/join\/advanced\?q=/.test(signup || ""), "signup link returned");
  // 2. open the signup link: join cookie
  r = await req("GET", new URL(signup).pathname + new URL(signup).search, "");
  const jc = (r.h.getSetCookie ? r.h.getSetCookie() : []).map((c) => c.split(";")[0]).join("; ");
  ok(r.s >= 200 && r.s < 400 && jc.length > 0, "join link sets a cookie (" + r.s + ")");
  // 3. register with the join cookie
  r = await req("POST", "/api/player/register", jc, { user: "e2estudent", password: "secret12", name: "תלמיד בדיקה" });
  ok(r.j && r.j.ok, "student account opened " + JSON.stringify(r.j).slice(0, 120));
  // 4. the card in admin keeps the quiz parts and track
  r = await req("GET", "/api/admin/players", admin);
  const pl = r.j && (r.j.list || []).find((x) => x.user === "e2estudent");
  ok(pl && pl.quiz && pl.quiz.parts && pl.quiz.parts.c === 6 && pl.quiz.track === "full", "student card: parts 4/22/6 and track full " + JSON.stringify(pl && pl.quiz));
  ok(pl && +pl.tier === 2, "student level advanced (tier " + (pl && pl.tier) + ")");
  // 5. basic track
  r = await quiz({ email: "b2@x.com", name: "תלמיד בסיס", level: "basic", score: "8/34", parts: { a: 3, b: 5 }, track: "basic" });
  ok(r.j && r.j.level === "basic" && r.j.basicTrack, "basic track -> basic");
  // 6. coach name: zadok gets his full name at start; a session under coachx follows an admin rename
  r = await req("POST", "/api/coach/sessions", admin, { coach: "zadok", date: "2026-12-30", time: "20:00", level: 2, dur: 90, weeks: 1 });
  ok(r.j && r.j.ok, "admin creates a session for zadok");
  r = await req("POST", "/api/coach/sessions", admin, { coach: "coachx", date: "2026-12-31", time: "20:00", level: 2, dur: 90, weeks: 1 });
  ok(r.j && r.j.ok, "admin creates a session for coachx");
  const coaches = async () => { const x = await req("GET", "/api/public/sessions?level=advanced", "", null, { Origin: "https://outplaylab.co.il" }); return (x.j && x.j.sessions || []).map((s) => s.coach); };
  let cs = await coaches();
  ok(cs.includes("דניאל צדוק") && !cs.includes("zadok"), "students see 'דניאל צדוק', not 'zadok' " + JSON.stringify(cs));
  ok(cs.includes("coachx"), "before rename the site sees 'coachx'");
  r = await req("POST", "/api/admin/rename", admin, { user: "coachx", name: "מאמן בדיקה" }); ok(r.j && r.j.ok, "admin renames the coach");
  cs = await coaches(); ok(cs.includes("מאמן בדיקה") && !cs.includes("coachx"), "after rename the site sees the new name " + JSON.stringify(cs));
  r = await req("POST", "/api/admin/rename", admin, { user: "zadok", name: "ד. צדוק" }); cs = await coaches();
  ok(cs.includes("ד. צדוק"), "an admin rename of zadok is not undone by the start-up fix");
  r = await req("GET", "/api/admin/list", admin); const nz = r.j && (r.j.list || []).find((x) => x.user === "nezer");
  ok(nz && nz.name === "אור נצר", "nezer shows as 'אור נצר' " + JSON.stringify(nz && nz.name));
  const nm = (u) => ((r.j.list || []).find((x) => x.user === u) || {}).name;
  ok(nm("ben") === "בן חג׳ג׳" && nm("rami") === "רמי בכר", "ben and rami show full names " + JSON.stringify([nm("ben"), nm("rami")]));
  const acc = JSON.parse(fs.readFileSync(path.join(RUN, "acc.json"), "utf8")).nezer || {};
  ok(acc.user === "nezer" && acc.hash === "keep" && acc.salt === "x" && acc.roomCode === "NZRM1", "only the display name changed (login, password, room code kept)");
  // 7. punch card by hand in the admin center
  r = await req("POST", "/api/book/admin/credit", "", { email: "pc@x.com", level: 2, n: 5 }); ok(r.s === 403, "punch card: not admin -> 403");
  r = await req("POST", "/api/book/admin/credit", admin, { email: "nope", level: 2, n: 5 }); ok(r.s === 400, "punch card: bad e-mail -> 400");
  r = await req("POST", "/api/book/admin/credit", admin, { email: "PC@x.com", level: 2, n: 5, note: "העברה" }); ok(r.j && r.j.ok && r.j.card[2] === 5, "punch card: 5 advanced sessions loaded " + JSON.stringify(r.j));
  r = await req("POST", "/api/book/admin/credit", admin, { email: "pc@x.com", level: 2, n: -2 }); ok(r.j && r.j.ok && r.j.card[2] === 3, "punch card: 2 taken back, 3 left");
  r = await req("GET", "/api/admin/overview", admin); const row = r.j && (r.j.cards || []).find((c) => c.email === "pc@x.com");
  ok(row && row.c[2] === 3, "admin overview shows the balance " + JSON.stringify(row));
  // 8. join page: the trial line names what opens
  r = await fetch(B + "/join/advanced"); const jt = await r.text();
  ok(!/בחדר הכושר ובספרייה/.test(jt) && /המעבדה והמשחק מול הבוטים/.test(jt), "join page trial line updated");
  console.log(fails ? fails + " FAILED" : "ALL OK");
  if (fails) console.log(log.split("\n").filter((l) => /error|Error/.test(l)).slice(0, 8).join("\n"));
  srv.kill(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("ERR", e); srv.kill(); process.exit(1); });
