// usage: node tools/gate/restart.js <repo>
// A live remote room keeps playing through server restarts, in real browsers (coach + players) behind a small proxy
// that plays Render's part: (1) a plain restart (stop, then start); (2) a deploy the way Render does it: the new server
// starts while the old one still runs, traffic moves to the new one, and only then the old one gets SIGTERM. Between
// the new server's start and the switch, a new player sits down on the old server: they must keep the seat.
const cp = require("child_process"), fs = require("fs"), path = require("path"), http = require("http");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || "."), RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "oprst-"));
const PX = 8191, PORTS = [8192, 8193, 8194], B = "http://127.0.0.1:" + PX;
fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const crypto = require("crypto"), sign = (x) => x + "." + crypto.createHmac("sha256", "s3cret").update(x).digest("base64url");
const P = {}; for (const u of ["dana", "yoni", "noa"]) P[u] = { user: u, name: u, avV: 0, created: 1, stats: { base: {}, sessions: {} } };
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
let target = null, logs = [], ALL = [];
const px = http.createServer((req, res) => {
  const t = target; const up = http.request({ host: "127.0.0.1", port: t, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(up);
}).listen(PX);
function start(port) {
  const s = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT: port, SECRET: "s3cret", DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", COACH_CODES: "TCOACH:Test Coach" }), stdio: ["ignore", "pipe", "pipe"] });
  ALL.push(s); const i = logs.push("") - 1; s.stdout.on("data", (d) => (logs[i] += d)); s.stderr.on("data", (d) => (logs[i] += d)); s.port = port; s.li = i; return s;
}
const up = async (port) => { for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${port}/api/config`); return; } catch { await wait(150); } } throw new Error("server did not start " + port); };
const stop = (s) => new Promise((r) => { s.on("exit", r); s.kill("SIGTERM"); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
// every page plays by itself: when it is its turn, call or check (sometimes fold); never two clicks for one turn
const AUTO = () => { window.__auto = setInterval(() => { try { if (linkBad === "host") window.__away = true; if (typeof G === "undefined" || !G || G.ended || !remoteMode || G.current !== mySeat || G.street === "SHOWDOWN" || G.street === "WAITING" || actionPending) return; const k = G.hand + "|" + G.street + "|" + G.maxBet; if (window.__last === k) return; window.__last = k; submitAction(Math.random() < 0.15 ? "fold" : "call"); } catch (e) {} }, 250); };
(async () => {
  let srv = start(PORTS[0]); target = PORTS[0]; await up(PORTS[0]);
  const r = await fetch(B + "/api/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "TCOACH" }) });
  const ck = r.headers.getSetCookie()[0].split(";")[0].split("=");
  const br = await chromium.launch(), errs = [], kicked = [];
  async function page(name, coach) {
    const ctx = await br.newContext(); await ctx.addCookies([coach ? { name: ck[0], value: ck.slice(1).join("="), url: B } : { name: "op_access", value: encodeURIComponent(sign(`pl|${name}|${Date.now() + 86400000}`)), url: B }]);
    const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(name + ": " + e.message));
    p.on("console", (m) => { if (/הועברה למכשיר אחר|המארח סגר/.test(m.text())) kicked.push(name); });
    await p.goto(B + "/"); await p.waitForTimeout(800); p.nm = name; return p;
  }
  const host = await page("coach", true);
  await host.evaluate(() => { switchTab("remote"); $("rNum").value = "6"; return createRoom(); }); await host.waitForTimeout(800);
  const code = await host.evaluate(() => myRoom); ok(/^[A-Z0-9]{4,8}$/.test(code || ""), "coach opened a room " + code);
  const join = async (p) => { await p.evaluate((c) => { switchTab("remote"); $("jCode").value = c; }, code); await p.evaluate((n) => { $("jName").value = n; return joinRoom(); }, p.nm); await p.waitForTimeout(400); return p.evaluate(() => mySeat); };
  const pl = [await page("dana"), await page("yoni")];
  for (const p of pl) ok((await join(p)) > 0, p.nm + " sat down");
  await host.evaluate(() => hostStartRoom()); await host.waitForTimeout(1500);
  for (const p of [host, ...pl]) await p.evaluate(AUTO);
  const hand = () => host.evaluate(() => G && G.hand);
  const chips = () => host.evaluate(() => G.p.reduce((a, q) => a + q.stack, 0) + (G.pot || 0));
  const seated = (p) => p.evaluate(() => ({ room: myRoom, seat: mySeat, hand: G && G.hand }));
  const until = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await wait(300); } return false; };
  ok(await until(async () => (await hand()) >= 3, 60000), "hands are being played (hand " + (await hand()) + ")");
  const total = await chips();
  // 1. plain restart
  let h0 = await hand(); await stop(srv); srv = start(PORTS[1]); await up(PORTS[1]); target = PORTS[1];
  ok(/restored 1 live room/.test(logs[srv.li]), "after a restart the room is restored");
  ok(await until(async () => (await hand()) >= h0 + 3, 60000), `play goes on after a restart (hand ${h0} -> ${await hand()})`);
  for (const p of pl) { const s = await seated(p); ok(s.room === code && s.seat > 0 && s.hand >= h0 + 2, p.nm + " still at the table and getting the hands " + JSON.stringify(s)); }
  // 2. deploy with overlap: new server up, a player sits down on the old one, switch, then SIGTERM to the old one
  h0 = await hand(); await wait(1000);
  const nsrv = start(PORTS[2]); await up(PORTS[2]);
  const late = await page("noa"); ok((await join(late)) > 0, "noa sat down on the old server after the new one started");
  await late.evaluate(AUTO); await wait(2500);
  target = PORTS[2]; await wait(500); await stop(srv); srv = nsrv;
  ok(await until(() => /deploy handover: merged 1 room/.test(logs[srv.li]), 10000), "new server took the old server's final copy of the room");
  const goes = await until(async () => (await hand()) >= h0 + 4, 90000);
  ok(goes, `play goes on after the deploy (hand ${h0} -> ${await hand()})`);

  for (const p of [...pl, late]) { const s = await seated(p); ok(s.room === code && s.seat > 0 && s.hand >= (await hand()) - 1, p.nm + " still at the table " + JSON.stringify(s)); }
  ok(await until(async () => (await host.evaluate(() => G.p.filter((q) => q.name === "noa" && !q.busted).length)) === 1 && (await late.evaluate(() => G && G.p[mySeat] && G.p[mySeat].hole && G.p[mySeat].hole.length === 2)), 30000), "noa was dealt in on the new server");
  ok(!kicked.length, "nobody was sent out of the room " + JSON.stringify(kicked));
  for (const p of [...pl, late]) ok(!(await p.evaluate(() => window.__away)), p.nm + " was never told that the coach is away");
  const nowTotal = await chips(), noaIn = await host.evaluate(() => G.p.some((q) => q.name === "noa"));
  ok(nowTotal === total + (noaIn ? total / 3 : 0), "no chips lost or made through two restarts (" + total + " -> " + nowTotal + ", noa added " + (noaIn ? total / 3 : 0) + ")");
  ok(!errs.length, "no page errors " + JSON.stringify(errs.slice(0, 4)));
  ok(!/TypeError|ReferenceError|uncaught/i.test(logs.join("\n")), "server logs clean");
  if (fails) { const diag = async () => { console.log("host:", JSON.stringify(await host.evaluate(() => ({ cur: G.current, st: G.street, hand: G.hand, wait: G.waitReentry, p: G.p.map((q) => [q.name, q.stack, q.fold, q.busted, q.sitOut, q.late]), log: G.log.slice(-6) })))); console.log("meta seats:", JSON.stringify(await host.evaluate(async () => { _metaAt = 0; const m = await getRoomMeta(); return m && m.seats; }))); for (const p of [...pl, late]) console.log(p.nm, JSON.stringify(await p.evaluate(() => ({ status: lastStatus, ver: clientVer, p403: poll403, seat: mySeat, cur: G && G.current, hand: G && G.hand, st: G && G.street, pend: actionPending, last: window.__last })))); }; await diag(); }
  await br.close(); await stop(srv); px.close();
  console.log(fails ? `RESTART FAIL ${fails}` : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch(async (e) => { console.log("CRASH", e.stack); for (const s of ALL) try { s.kill(); } catch {} console.log(logs.map((l) => l.slice(-800)).join("\n----\n")); process.exit(1); });
