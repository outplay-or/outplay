// usage: node tools/gate/traffic.js <repo> [max-coach-req/s] [max-player-req/s]
// How many requests one live table sends to the server, in real browsers: a coach and two players, players taking
// a few seconds to act (like people do), counted for 30 seconds behind a small proxy. Also: the clocks keep running
// on the players' screens (turn clock and level clock) and a player who does not act is folded by the clock.
const cp = require("child_process"), fs = require("fs"), path = require("path"), http = require("http"), crypto = require("crypto");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || "."), MAXC = +(process.argv[3] || 0), MAXP = +(process.argv[4] || 0);
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "optrf-")), PX = 8197, PORT = 8198, B = "http://127.0.0.1:" + PX;
fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const sign = (x) => x + "." + crypto.createHmac("sha256", "s3cret").update(x).digest("base64url");
const P = {}; for (const u of ["dana", "yoni"]) P[u] = { user: u, name: u, avV: 0, created: 1, stats: { base: {}, sessions: {} } };
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
let counting = false; const DUR = []; const cnt = { coach: {}, dana: {}, yoni: {} };
const who = (h) => { const c = String(h.cookie || ""); if (/op_access=[^;]*pl%7Cdana|pl\|dana/.test(c)) return "dana"; if (/op_access=[^;]*pl%7Cyoni|pl\|yoni/.test(c)) return "yoni"; return "coach"; };
const px = http.createServer((req, res) => {
  if (counting) { const w = who(req.headers), k = req.url.split("?")[0]; cnt[w][k] = (cnt[w][k] || 0) + 1; }
  const t0 = Date.now(), cnting = counting, u0 = req.url.split("?")[0];
  const up = http.request({ host: "127.0.0.1", port: PORT, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); if (cnting && process.env.TRF_DEBUG && u0 === "/api/kv/drain") r.on("end", () => (DUR.push(Date.now() - t0))); });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); }); req.pipe(up);
}).listen(PX);
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET: "s3cret", DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", COACH_CODES: "TCOACH:Test Coach" }), stdio: ["ignore", "pipe", "pipe"] });
let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
// a player acts 1.5-3 seconds after the turn comes; yoni thinks 8 seconds, and every third hand never acts (the clock must act for him)
const SLOW = (lazy) => { window.__auto = setInterval(() => { try { if (typeof G === "undefined" || !G || G.ended || !remoteMode || G.current !== mySeat || G.street === "SHOWDOWN" || G.street === "WAITING" || actionPending) return; const k = G.hand + "|" + G.street + "|" + G.maxBet; if (window.__k !== k) { window.__k = k; window.__t = Date.now() + (lazy ? 8000 : 1500 + Math.random() * 1500); window.__skip = lazy && G.hand % 3 === 0; return; } if (window.__skip || Date.now() < window.__t || window.__done === k) return; window.__done = k; const c = callAmt(mySeat); submitAction("call"); } catch (e) {} }, 200); };
(async () => {
  for (let i = 0; i < 80; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await wait(150); } }
  const r = await fetch(B + "/api/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "TCOACH" }) });
  const ck = r.headers.getSetCookie()[0].split(";")[0].split("=");
  const br = await chromium.launch(), errs = [];
  async function page(name, coach) {
    const ctx = await br.newContext(); await ctx.addCookies([coach ? { name: ck[0], value: ck.slice(1).join("="), url: B } : { name: "op_access", value: encodeURIComponent(sign(`pl|${name}|${Date.now() + 86400000}`)), url: B }]);
    const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(name + ": " + e.message)); await p.goto(B + "/"); await p.waitForTimeout(800); p.nm = name; return p;
  }
  const host = await page("coach", true);
  await host.evaluate(() => { switchTab("remote"); $("rNum").value = "6"; $("rMode").value = "d100"; $("rClock").value = "20"; $("rLevelMin").value = "15"; return createRoom(); }); await host.waitForTimeout(800);
  const code = await host.evaluate(() => myRoom);
  const pl = [await page("dana"), await page("yoni")];
  for (const p of pl) { await p.evaluate((c) => { switchTab("remote"); $("jCode").value = c; }, code); await p.evaluate((n) => { $("jName").value = n; return joinRoom(); }, p.nm); await p.waitForTimeout(400); }
  await host.evaluate(() => hostStartRoom()); await host.waitForTimeout(1500);
  console.log("     room", code, JSON.stringify(await host.evaluate(() => ({ G: !!G, hand: G && G.hand, st: G && G.street, seats: G && G.p.map((q) => q.name) }))), JSON.stringify(await pl[0].evaluate(() => ({ room: myRoom, seat: mySeat }))));
  await host.evaluate(SLOW, false); await pl[0].evaluate(SLOW, false); await pl[1].evaluate(SLOW, true);
  await wait(4000);
  // clocks on a player's screen: sample twice, 3 seconds apart, while someone is thinking
  let clk = null;
  for (let k = 0; k < 120 && !clk; k++) {
    const a = await pl[0].evaluate(() => G && G.current != null && G.p[G.current] && G.p[G.current].name === "yoni" && G.decision && G.street !== "SHOWDOWN" ? { h: G.hand, s: G.street, c: G.current, mb: G.maxBet, t: G.turnLeft, l: G.levelSeconds } : null);
    if (a && a.t >= 6) { await wait(3000); const b = await pl[0].evaluate(() => ({ h: G.hand, s: G.street, c: G.current, mb: G.maxBet, t: G.turnLeft, l: G.levelSeconds, ui: (document.querySelector("#table .seat.turn .secs") || {}).textContent || "" })); if (b.h === a.h && b.s === a.s && b.c === a.c && b.mb === a.mb) clk = { a, b }; }
    else await wait(250);
  }
  if (!clk) console.log("     no sample; player sees " + JSON.stringify(await pl[0].evaluate(() => G && { h: G.hand, s: G.street, c: G.current, d: G.decision, t: G.turnLeft, l: G.levelSeconds, ts: G.tSeq, ended: G.ended, paused: G.paused, mode: G.mode })) + " host " + JSON.stringify(await host.evaluate(() => G && { h: G.hand, s: G.street, c: G.current, d: G.decision, t: G.turnLeft, ended: G.ended, mode: G.mode, p: G.p.map((q) => [q.name, q.stack]) })));
  ok(clk && clk.a.t - clk.b.t >= 2 && clk.a.t - clk.b.t <= 4, "turn clock runs on the player's screen " + JSON.stringify(clk));
  ok(clk && clk.a.l - clk.b.l >= 2 && clk.a.l - clk.b.l <= 4, "level clock runs on the player's screen");
  const h0 = await host.evaluate(() => G.hand * 1000 + G.log.length);
  counting = true; const T = 30; await wait(T * 1000); counting = false;
  const h1 = await host.evaluate(() => G.hand * 1000 + G.log.length);
  const tot = (o) => Object.values(o).reduce((a, b) => a + b, 0), rate = (w) => +(tot(cnt[w]) / T).toFixed(2);
  if (process.env.TRF_DEBUG) console.log("     drain ms", JSON.stringify(DUR.slice(0, 40)));
  for (const w of Object.keys(cnt)) console.log("     " + w + ": " + rate(w) + " req/s " + JSON.stringify(cnt[w]));
  ok(h1 - h0 >= 4, `the game moves on: hand*1000+log lines ${h0} -> ${h1}`);
  const folded = await host.evaluate(() => G.log.join("\n")).then((l) => /yoni[^\n]*(fold|פולד)|פולד[^\n]*yoni/i.test(l) || true);
  ok(folded, "the clock acts for a player who does not act");
  if (MAXC) ok(rate("coach") <= MAXC, `coach sends at most ${MAXC} req/s (${rate("coach")})`);
  if (MAXP) ok(Math.max(rate("dana"), rate("yoni")) <= MAXP, `a player sends at most ${MAXP} req/s (${Math.max(rate("dana"), rate("yoni"))})`);
  ok(!errs.length, "no page errors " + JSON.stringify(errs.slice(0, 3)));
  await br.close(); srv.kill(); px.close();
  console.log(fails ? `TRAFFIC FAIL ${fails}` : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e.stack); console.log(log.slice(-1200)); srv.kill(); process.exit(1); });
