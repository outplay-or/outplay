// usage: node tools/gate/site.js <repo>
// Site -> platform, locally: quiz with part scores and track -> signup link -> account -> intake on the student card;
// coach display name follows an admin rename in sessions already made (public sessions API).
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process");
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opsite-")), PORT = 8183, SECRET = "s3cret", SS = "site-secret";
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ zadok: { user: "zadok", name: "zadok", roomCode: "ZDKRM", expires: 0, created: 1 } }));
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
  // 6. coach name: session made under "zadok", rename in admin, the site API shows the new name
  r = await req("POST", "/api/coach/sessions", admin, { coach: "zadok", date: "2026-12-30", time: "20:00", level: 2, dur: 90, weeks: 1 });
  ok(r.j && r.j.ok, "admin creates a session for zadok");
  r = await req("GET", "/api/public/sessions?level=advanced", "", null, { Origin: "https://outplaylab.co.il" });
  ok(r.j && r.j.sessions.some((s) => s.coach === "zadok"), "before rename the site sees 'zadok'");
  r = await req("POST", "/api/admin/rename", admin, { user: "zadok", name: "דניאל צדוק" }); ok(r.j && r.j.ok, "admin renames the coach");
  r = await req("GET", "/api/public/sessions?level=advanced", "", null, { Origin: "https://outplaylab.co.il" });
  ok(r.j && r.j.sessions.length && r.j.sessions.every((s) => s.coach === "דניאל צדוק"), "after rename the site sees 'דניאל צדוק' " + JSON.stringify(r.j && r.j.sessions.map((s) => s.coach)));
  console.log(fails ? fails + " FAILED" : "ALL OK");
  if (fails) console.log(log.split("\n").filter((l) => /error|Error/.test(l)).slice(0, 8).join("\n"));
  srv.kill(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("ERR", e); srv.kill(); process.exit(1); });
