// usage: node tools/gate/upstash.js <repo> [port]
// The data in Upstash survives a bad start. A fake Upstash that fails reads (dropped connection, an Upstash error reply,
// HTTP 500) must never make the server start with empty data and then save it over the real data:
//   A. a few failed reads at boot: the server tries again, starts with the real coaches, students and punch cards,
//      and writes after that keep everything that was there.
//   B. Upstash out for a while: the server does not answer until the data is loaded (a deploy keeps the old one running).
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process"), http = require("http"), os = require("os");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8193), UPORT = PORT + 1, SECRET = "s3cret-up", B = "http://127.0.0.1:" + PORT;
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const ck = (kind, val, name = "op_access") => `${name}=${encodeURIComponent(sign(`${kind}|${val}|${Date.now() + 86400000 * 400}`))}`;
const admin = ck("admin", "1", "op_admin"), pl = (i) => ck("pl", "g" + i);

function initial() {
  const P = {}; for (let i = 1; i <= 2; i++) P["g" + i] = { user: "g" + i, name: "שחקן" + i, google: `p${i}@x.com`, avV: 0, created: 1, stats: { base: {}, sessions: {} } };
  return {
    outplay_accounts: JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "UPRMA", expires: 0, created: 1 } }),
    outplay_players: JSON.stringify(P),
    outplay_sessions: JSON.stringify({ sessions: {}, cards: { "p1@x.com": { 1: 0, 2: 3, 3: 0 } }, ledger: [], txns: {}, phones: {} }),
  };
}
// a small Upstash REST stand-in: GET / SET / DEL / PING. plan: what the next GETs do ("drop", "err", "500"); down: every GET fails
function fakeUp() {
  const S = new Map(Object.entries(initial())), st = { gets: 0, plan: [], down: false, sets: [] };
  const srv = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c));
    req.on("end", () => {
      let cmd = null; try { cmd = JSON.parse(body); } catch {}
      const out = (o, code = 200) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
      if (!Array.isArray(cmd)) return out({ error: "ERR bad command" }, 400);
      const op = String(cmd[0]).toUpperCase(), key = String(cmd[1] || "");
      if (op === "GET") {
        st.gets++; const mode = st.down ? "drop" : st.plan.shift();
        if (mode === "drop") return req.socket.destroy();
        if (mode === "err") return out({ error: "ERR max requests limit exceeded" });
        if (mode === "500") { res.writeHead(500); return res.end("internal error"); }
        return out({ result: S.has(key) ? S.get(key) : null });
      }
      if (op === "SET") { S.set(key, String(cmd[2])); st.sets.push(key); return out({ result: "OK" }); }
      if (op === "DEL") { const had = S.delete(key); return out({ result: had ? 1 : 0 }); }
      if (op === "PING") return out({ result: "PONG" });
      return out({ result: null });
    });
  });
  return { srv, S, st };
}
function startServer() {
  const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opup-"));
  const env = Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", UPSTASH_REDIS_REST_URL: "http://127.0.0.1:" + UPORT, UPSTASH_REDIS_REST_TOKEN: "tok", GOOGLE_CLIENT_ID: "test.apps", PUBLIC_URL: "http://127.0.0.1:" + PORT });
  const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env });
  srv.log = ""; srv.stdout.on("data", (d) => (srv.log += d)); srv.stderr.on("data", (d) => (srv.log += d));
  return srv;
}
async function up() { try { const r = await fetch(B + "/api/config", { signal: AbortSignal.timeout(1500) }); return r.ok; } catch { return false; } }
async function waitUp(ms) { const t = Date.now(); while (Date.now() - t < ms) { if (await up()) return true; await sleep(300); } return false; }
async function req(m, u, c, body) { const r = await fetch(B + u, { method: m, headers: { "Content-Type": "application/json", Cookie: c || "" }, body: body == null ? undefined : JSON.stringify(body) }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; }
const parsed = (U, k) => { try { return JSON.parse(U.S.get(k) || "null"); } catch { return null; } };

(async () => {
  // A. five failed reads at boot
  let U = fakeUp(); U.st.plan = ["drop", "err", "500", "drop", "err"];
  await new Promise((r) => U.srv.listen(UPORT, r));
  let srv = startServer();
  ok(await waitUp(60000), "A: the server starts after failed reads");
  const pls = await req("GET", "/api/admin/players", admin);
  ok(pls.j && pls.j.list && pls.j.list.length === 2, "A: both students are there (" + (pls.j && pls.j.list ? pls.j.list.length : "?") + ")");
  const meA = await req("GET", "/api/book/me", pl(1));
  ok(meA.j && meA.j.cards && meA.j.cards[2] === 3, "A: the punch card kept its 3 sessions " + JSON.stringify(meA.j && meA.j.cards));
  const cr = await req("POST", "/api/admin/create", admin, { user: "coach2", password: "coachpw12", name: "מאמן ב" });
  ok(cr.j && cr.j.ok, "A: a new coach is created");
  const pw = await req("POST", "/api/admin/player/password", admin, { user: "g2", password: "newpass12" });
  ok(pw.j && pw.j.ok, "A: a student's password is changed (students are saved)");
  const cd = await req("POST", "/api/book/admin/credit", admin, { email: "p2@x.com", level: 2, n: 1 });
  ok(cd.j && cd.j.ok, "A: a session is loaded on another card (the sessions are saved)");
  await sleep(3500);
  const acc = parsed(U, "outplay_accounts") || {}, ps = parsed(U, "outplay_players") || {}, bk = parsed(U, "outplay_sessions") || {};
  ok(acc.coach1 && acc.coach2, "A: stored coaches: the old one and the new one (" + Object.keys(acc).join(",") + ")");
  ok(ps.g1 && ps.g2, "A: stored students: both still there (" + Object.keys(ps).join(",") + ")");
  ok(bk.cards && bk.cards["p1@x.com"] && bk.cards["p1@x.com"][2] === 3 && bk.cards["p2@x.com"] && bk.cards["p2@x.com"][2] === 1, "A: stored cards: the old one kept, the new one added");
  ok(!/TypeError|ReferenceError/.test(srv.log), "A: server log clean");
  srv.kill(); await sleep(400); U.srv.close();

  // B. Upstash out for 8 seconds at boot
  U = fakeUp(); U.st.down = true;
  await new Promise((r) => U.srv.listen(UPORT, r));
  srv = startServer();
  await sleep(6000);
  ok(!(await up()), "B: no answer while the data cannot be read");
  ok(U.st.sets.every((k) => !/^outplay_(accounts|players|sessions|lab)$/.test(k)), "B: nothing written over the data meanwhile (" + U.st.sets.join(",") + ")");
  await sleep(2000); U.st.down = false;
  ok(await waitUp(60000), "B: the server starts once Upstash answers");
  const pB = await req("GET", "/api/admin/players", admin);
  ok(pB.j && pB.j.list && pB.j.list.length === 2, "B: both students are there");
  const meB = await req("GET", "/api/book/me", pl(1));
  ok(meB.j && meB.j.cards && meB.j.cards[2] === 3, "B: the punch card kept its 3 sessions");
  ok(/load failed \(try/.test(srv.log), "B: the failed tries are in the log");
  srv.kill(); await sleep(300); U.srv.close();
  console.log(fails ? `UPSTASH FAIL ${fails}` : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e.stack); process.exit(1); });
