// usage: node tools/gate/eye.js <repo> [port]
// The coach's own buttons on the top line, in real browsers, by real clicks (they once stayed only in a side rail that is not shown):
// the eye shows every live hand to the coach alone, a second click hides them, a recording keeps them hidden, and a player has
// no button and never holds a hand that is not the player's own; the star marks the hand for the summary. With the cameras on,
// every button stays inside the screen on six screen sizes. And a game against bots never opens the "pass the device" cover.
const cp = require("child_process"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8290), B = "http://127.0.0.1:" + PORT;
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opteye-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const sign = (x) => x + "." + crypto.createHmac("sha256", "s3cret").update(x).digest("base64url");
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify({ dana: { user: "dana", name: "dana", avV: 0, created: 1, stats: { base: {}, sessions: {} } } }));
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET: "s3cret", DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", COACH_CODES: "TCOACH:Test Coach" }), stdio: "ignore" });
process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log((c ? "ok   " : "FAIL ") + m); return c; };
(async () => {
  for (let i = 0; i < 80; i++) { try { await fetch(B + "/api/config"); break; } catch { await wait(150); } }
  const r = await fetch(B + "/api/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "TCOACH" }) });
  const ck = r.headers.getSetCookie()[0].split(";")[0], e = ck.indexOf("="), br = await chromium.launch(), errs = [];
  async function page(name, coach, w, h) {
    const ctx = await br.newContext({ viewport: { width: w, height: h } }); await ctx.addCookies([coach ? { name: ck.slice(0, e), value: ck.slice(e + 1), url: B } : { name: "op_access", value: encodeURIComponent(sign(`pl|${name}|${Date.now() + 86400000}`)), url: B }]);
    const p = await ctx.newPage(); p.on("pageerror", (x) => errs.push(name + ": " + x.message)); await p.goto(B + "/"); await p.waitForTimeout(700); return p;
  }
  // a button as a person finds it: on the top line, or inside the "more" menu
  async function find(p, id) {
    const vis = async (s) => { const b = await p.$(s); return b && (await b.isVisible()) ? b : null; };
    let b = await vis(id); if (!b) { const m = await vis("#btnMore"); if (m) { await m.click(); await wait(150); b = await vis(id); if (!b) await m.click(); } } return b;
  }
  const eye = (p) => find(p, "#btnPeek");
  const look = (p) => p.evaluate(() => {
    const open = [...document.querySelectorAll("#table .seat")].filter((x) => x.querySelectorAll(".card:not(.back):not(.ghostc)").length === 2);
    return { others: open.filter((x) => !x.classList.contains("me")).length, live: G.p.filter((q, i) => i !== mySeat && !q.fold && q.hole.length === 2).length, on: $("btnPeek").classList.contains("on"),
      // on a player's screen a hidden hand is not only covered, it is not there
      known: G.p.filter((q, i) => i !== mySeat && q.hole.length === 2 && q.hole.every((c) => /^[2-9TJQKA][shdc]$/.test(String(c)))).length, hand: G.hand, street: G.street };
  });
  const host = await page("coach", true, 1440, 900);
  await host.evaluate(() => { switchTab("remote"); const o = $("rNum"); if (![...o.options].some((x) => +x.value === 3)) { const x = document.createElement("option"); x.textContent = 3; x.value = 3; o.appendChild(x); } o.value = "3"; $("rMode").value = "d50"; $("rClock").value = "60"; if ($("rBots")) $("rBots").value = "1"; window.botThinkMs = botThinkMs = () => 1e9; return createRoom(); });
  await wait(600); const code = await host.evaluate(() => myRoom), pl = await page("dana", false, 390, 844);
  await pl.evaluate((c) => { switchTab("remote"); $("jCode").value = c; }, code); await pl.evaluate(() => { $("jName").value = "dana"; return joinRoom(); }); await wait(300);
  await host.evaluate(() => hostStartRoom());
  for (let k = 0; k < 60; k++) { await wait(150); const a = await pl.evaluate(() => !!(G && G.street === "PREFLOP" && mySeat != null && G.p[mySeat].hole.length === 2)); if (a) break; }
  const a = await look(host); ok(a.street === "PREFLOP" && a.live === 2 && a.others === 0, `a hand is dealt: ${a.live} other hands, ${a.others} of them open on the coach's screen`);
  let b = await eye(host); if (ok(!!b, "the coach has the button on a computer")) { await b.click(); await wait(250); const x = await look(host); ok(x.others === x.live && x.live === 2 && x.on, `after a click the coach sees ${x.others} of ${x.live} hands, and the button is marked`); }
  await wait(900); const y = await look(pl); ok(y.others === 0 && y.known === 0 && y.live === 2, `the player's screen: ${y.others} other hands open, ${y.known} known to the page`);
  ok(!(await eye(pl)), "the player has no such button");
  // a phone held upright: the coach can reach the button there too, and the top line stays inside the screen
  await host.setViewportSize({ width: 390, height: 844 }); await wait(400); await host.evaluate(() => render()); await wait(200);
  b = await eye(host); if (ok(!!b, "the coach has the button on a phone")) { const box = await b.boundingBox(), sx = await host.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(box.x >= 0 && box.x + box.width <= 390.5 && sx <= 1, `it is inside the screen (${Math.round(box.x)}-${Math.round(box.x + box.width)} of 390, sideways scroll ${Math.max(0, sx)})`); await b.click(); await wait(250); const x = await look(host); ok(x.others === 0 && !x.on, "a second click hides the hands"); }
  await host.setViewportSize({ width: 1440, height: 900 }); await wait(300);
  // during a recording the hands stay hidden, so they never get into the video
  await host.evaluate(() => { screenRec.rec = true; }); b = await eye(host); if (b) { await b.click(); await wait(200); const x = await look(host); ok(x.others === 0 && !x.on, "while the screen is recorded the button does not open the hands"); } else ok(false, "no button"); await host.evaluate(() => { screenRec.rec = null; });
  // the star: this hand is marked, the next one is not, and the mark is kept with the hand
  const star = await find(host, "#btnStar");
  if (ok(!!star, "the coach has the star")) {
    await star.click(); await wait(150); const on = await host.evaluate(() => [$("btnStar").classList.contains("on"), G.mark, G.hand]); ok(on[0] && on[1], "after a click the hand is marked");
    ok(!(await find(pl, "#btnStar")), "the player has no star");
    await host.evaluate(() => { for (let k = 0; k < 6 && G.street !== "SHOWDOWN"; k++) { revealSeat = G.current; act("fold"); } }); await wait(200);
    const e1 = await host.evaluate(() => ({ st: G.street, mark: history.length && history[history.length - 1].mark, hand: history.length && history[history.length - 1].hand, on: $("btnStar").classList.contains("on") })); ok(e1.st === "SHOWDOWN" && e1.mark && e1.hand === on[2] && e1.on, "the finished hand kept its mark");
    await host.evaluate(() => { newHand(); }); await wait(200); const e2 = await host.evaluate(() => ({ mark: !!G.mark, on: $("btnStar").classList.contains("on"), first: history[0].mark })); ok(!e2.mark && !e2.on && e2.first, "the next hand starts without a mark, the first one stays marked");
  }
  // every button inside the screen, also with the camera buttons
  for (const [w, h] of [[360, 640], [390, 844], [768, 1024], [1024, 768], [1366, 650], [1440, 900]]) {
    await host.setViewportSize({ width: w, height: h }); await wait(150);
    for (const cams of [0, 1]) {
    const out = await host.evaluate((cams) => { CFG.video = !!cams; render(); ["btnVid", "btnMic", "btnCam"].forEach((i) => ($(i).style.display = cams ? "" : "none")); const W = innerWidth, l = [...document.querySelectorAll("#topTools button")].filter((b) => b.offsetWidth), r = l.map((b) => [b.id, b.getBoundingClientRect()]); return { n: l.length, off: r.filter(([, q]) => q.left < -0.5 || q.right > W + 0.5).map(([i]) => i), sx: document.documentElement.scrollWidth - W, top: Math.round(document.querySelector(".top").getBoundingClientRect().height) }; }, cams);
    ok(!out.off.length && out.sx <= 1, `${w}x${h}: ${out.n} buttons${cams ? " with the cameras on" : ""}, all inside the screen (top line ${out.top}px)` + (out.off.length ? " OUT: " + out.off.join(",") : ""));
    }
  }
  // the first hand of a game against bots: no "pass the device" cover, also when the player acts first (it once stayed open)
  const solo = await page("solo", true, 1366, 768);
  const cov = await solo.evaluate(() => { maybeBotAct = window.maybeBotAct = () => {}; const r = { games: 0, first: 0, cover: 0, shut: 0 }; for (const n of ["2", "6"]) for (let k = 0; k < 40; k++) { $("num").value = n; $("soloBots").value = "1"; renderPlayers(); sel = "d50"; startSession(); clearInterval(timer); clearInterval(levelTimer); r.games++; const me = G.current === heroSeat(); if (me) { r.first++; if (revealSeat !== G.current) r.shut++; } if ($("privacy").classList.contains("open")) r.cover++; } return r; });
  ok(cov.games === 80 && cov.first > 5 && !cov.cover && !cov.shut, `${cov.games} games against bots, the player acts first in ${cov.first} of them: the cover stayed open in ${cov.cover}`);
  // a star while the screen is recorded also goes into the highlights, and the players' pages are not told which hand was marked
  const hl = await host.evaluate(() => { const b = $("btnStar"); if (G.mark) b.click(); screenRec.rec = true; b.click(); const r = [OPRO.rec.stars.has(G.hand), !!G.mark, "mark" in stateForSeat(1)]; screenRec.rec = null; screenRec.cur = null; OPRO.rec.stars.clear(); b.click(); return r.concat(!!G.mark); });
  ok(hl[0] && hl[1] && !hl[2] && !hl[3], "a star during a recording goes into the highlights too, and stays on the coach's side");
  ok(!errs.length, "no page errors" + (errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""));
  await br.close(); console.log(fails ? fails + " FAILED" : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((x) => { console.log("ERR", x.message); process.exit(1); });
