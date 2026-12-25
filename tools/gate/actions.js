// Every button of the new action panel, pressed by people in a real coach room, compared with what the coach's table registered.
// The coach and one player use a computer (mouse and keys), one player a phone. usage: node tools/gate/actions.js <repo> [port]
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os"), crypto = require("crypto");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8292), B = "http://127.0.0.1:" + PORT;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opta-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const sign = (x) => x + "." + crypto.createHmac("sha256", "s3cret").update(x).digest("base64url");
const P = {}; for (const u of ["dana", "yoni"]) P[u] = { user: u, name: u === "dana" ? "דנה לוי" : "יוני כהן", avV: 0, created: 1, stats: { base: {}, sessions: {} } };
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET: "s3cret", DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", COACH_CODES: "TCOACH:Test Coach" }), stdio: "ignore" });
process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); let bad = 0; const ok = (c, t) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + t); return c; };
(async () => {
  for (let i = 0; i < 80; i++) { try { await fetch(B + "/api/config"); break; } catch { await wait(150); } }
  const r = await fetch(B + "/api/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "TCOACH" }) }), ck = r.headers.getSetCookie()[0].split(";")[0].split("=");
  const br = await chromium.launch(), errs = [], SZ = { coach: [1440, 900], dana: [390, 844], yoni: [1280, 720] };
  async function page(name) {
    const [w, h] = SZ[name], touch = w <= 500, ctx = await br.newContext({ viewport: { width: w, height: h }, hasTouch: touch, isMobile: touch });
    await ctx.addCookies([name === "coach" ? { name: ck[0], value: ck.slice(1).join("="), url: B } : { name: "op_access", value: encodeURIComponent(sign(`pl|${name}|${Date.now() + 86400000}`)), url: B }]);
    const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(name + ": " + e.message)); await p.goto(B + "/"); await p.waitForTimeout(700); p.nm = name; p.touch = touch; return p;
  }
  const host = await page("coach");
  await host.evaluate(() => { switchTab("remote"); const o = $("rNum"); if (![...o.options].some((x) => +x.value === 3)) { const x = document.createElement("option"); x.textContent = 3; x.value = 3; o.appendChild(x); } o.value = "3"; $("rMode").value = "d50"; $("rClock").value = "30"; $("rTimeBankChips").value = "3"; $("rLevelMin").value = "15"; if ($("rBots")) $("rBots").value = "0"; if ($("rHostName")) $("rHostName").value = "המאמן"; return createRoom(); }); await wait(700);
  const code = await host.evaluate(() => myRoom), dana = await page("dana"), yoni = await page("yoni"), all = [host, dana, yoni];
  for (const p of [dana, yoni]) { await p.evaluate((c) => { switchTab("remote"); $("jCode").value = c; }, code); await p.evaluate((n) => { $("jName").value = n; return joinRoom(); }, P[p.nm].name); await wait(300); }
  await host.evaluate(() => hostStartRoom()); await wait(1500);
  for (const p of all) p.seat = await p.evaluate(() => mySeat);
  const H = () => host.evaluate(() => ({ hand: G.hand, st: G.street, cur: G.current, bb: G.bb, left: G.turnLeft, max: G.maxBet, tb: G.timeBankChips, pot: G.pot, p: G.p.map((q) => ({ bet: q.bet, stack: q.stack, fold: q.fold, allin: q.allin })) }));
  // (by locator: the panel may be drawn again between finding a button and pressing it)
  const press = async (p, sel) => { const e = p.locator(sel).first(); if (!(await e.count()) || !(await e.isVisible()) || !(await e.isEnabled().catch(() => false))) return false; p.touch ? await e.tap({ timeout: 2500 }) : await e.click({ timeout: 2500 }); return true; };
  // the page of whoever has to act, once their own screen shows the buttons
  async function turn() { for (let k = 0; k < 90; k++) { const h = await H(), p = all.find((x) => x.seat === h.cur); if (p && h.st !== "SHOWDOWN" && (await p.evaluate(() => { const b = document.querySelector("#actionbar .abtn.call:not(:disabled)"); return !!b && G.current === mySeat; }))) return { p, h }; if (k % 40 === 39) await host.evaluate(() => { const b = document.querySelector("#actionbar .abtn.next"); if (b) b.click(); }); await wait(100); } return null; }
  const moved = async (h) => { for (let k = 0; k < 60; k++) { const x = await H(); if (x.cur !== h.cur || x.st !== h.st || x.hand !== h.hand) return x; await wait(80); } return null; };
  const label = (p) => p.evaluate(() => { const b = document.getElementById("raiseBtn"), c = document.querySelector("#actionbar .abtn.call"); const t = (e) => (e ? e.innerText.replace(/\s+/g, " ").trim() : ""); return { raise: t(b), call: t(c), to: +$("raiseTo").value }; });
  // a bet: what the button says is what the coach's table got
  async function bet(how, name) {
    const t = await turn(); if (!t) return ok(false, name + ": nobody has the buttons"); const seat = t.h.cur, b0 = t.h.p[seat].bet;
    await how(t.p); await wait(120); const L = await label(t.p); await press(t.p, "#raiseBtn"); const x = await moved(t.h); if (!x) return ok(false, name + ": the action did not arrive"); const same = x.st === t.h.st;
    const got = same ? x.p[seat].bet : null, full = t.h.p[seat].bet + t.h.p[seat].stack; ok(got != null && Math.abs(got / t.h.bb - L.to) < 0.051, `${name} (${t.p.nm}): the button said "${L.raise}", the table got ${got == null ? "?" : got / t.h.bb}BB`);
    return { got, full, L, seat, x, b0 };
  }
  async function call(name, key) { const t = await turn(); if (!t) return ok(false, name + ": nobody has the buttons"); const L = await label(t.p), seat = t.h.cur; if (key && !t.p.touch) await t.p.keyboard.press(key); else await press(t.p, "#actionbar .abtn.call"); const x = await moved(t.h); return ok(!!x && !x.p[seat].fold, `${name} (${t.p.nm}${key && !t.p.touch ? ", key " + key : ""}): "${L.call}" arrived`) && { L, x, seat }; }
  async function fold(name, key) { const t = await turn(); if (!t) return ok(false, name); const seat = t.h.cur; if (key && !t.p.touch) await t.p.keyboard.press(key); else await press(t.p, "#actionbar .abtn.fold"); const x = await moved(t.h); return ok(!!x && (x.p[seat].fold || x.hand !== t.h.hand), `${name} (${t.p.nm}${key && !t.p.touch ? ", key " + key : ""}): arrived`); }
  const type = (v) => async (p) => { const e = p.locator("#raiseTo"); p.touch ? await e.tap() : await e.click(); await e.fill(String(v)); await e.press("Enter"); };

  // hand 1: every person uses the time bank on their own turn, then typed amounts, sizes, steps, a full all-in and a call of it
  const banked = {};
  for (let k = 0; k < 3; k++) {
    const t = await turn(); if (!t) { ok(false, "no turn"); break; } const s = t.h.cur, before = await H();
    const vis = await press(t.p, "#actionbar .tb"); await wait(900); const after = await H(); banked[t.p.nm] = 1;
    ok(vis && after.tb[s] === before.tb[s] - 1 && after.left - before.left >= 26 && after.left - before.left <= 30, `time bank (${t.p.nm}): ${before.tb[s]} chips to ${after.tb[s]}, the clock from ${before.left}s to ${after.left}s`);
    const own = await t.p.evaluate(() => { const b = document.querySelector("#actionbar .tb"); return b ? b.innerText.replace(/\s+/g, " ") : ""; }); ok(/\(2\)/.test(own), `time bank (${t.p.nm}): the button now says "${own}"`);
    if (k === 0) await bet(type(3.7), "typed amount"); else await call("call", "c");
  }
  await bet((p) => press(p, '#actionbar .presets [data-k="50"]'), "half the pot");
  await bet(async (p) => { await press(p, "#actionbar .stepbtn:last-of-type"); await press(p, "#actionbar .stepbtn:last-of-type"); }, "two steps up");
  await fold("fold", "f");
  await call("call", "c");
  await bet((p) => press(p, '#actionbar .presets [data-k="33"]'), "a third of the pot");
  await call("call", "c");
  { const t = await turn(); if (t) { await press(t.p, '#actionbar .presets [data-k="allin"]'); await wait(120); const L = await label(t.p); ok(/^R? ?All-in/.test(L.raise), `at the whole stack the button says "${L.raise}" (${t.p.nm})`); const s = t.h.cur; await press(t.p, "#raiseBtn"); const x = await moved(t.h); ok(!!x && x.p[s].allin, `all-in (${t.p.nm}) arrived`); } else ok(false, "all-in: nobody has the buttons"); }
  const ca = await call("call of an all-in", "c"); if (ca) ok(/All-in|Call/.test(ca.L.call), "its label: " + ca.L.call);
  const h1 = (await H()).hand; for (let k = 0; k < 220; k++) { const x = await H(); if (x.hand > h1 && x.st === "PREFLOP") break; await wait(100); if (k === 80) await host.evaluate(() => { const b = document.querySelector("#actionbar .abtn.next"); if (b) b.click(); }); }
  // hand 2: an action marked before the turn, keys for a raise, chips instead of BB
  // whoever lost the all-in may have a blind or less: they can only call, and the next player raises
  const canTo = (p, v) => p.evaluate((v) => { const b = sizingBounds(); return canRaise(G.current) && b.min <= v * G.bb && b.max >= v * G.bb; }, v);
  let t2 = null; for (let k = 0; k < 6 && !t2; k++) { const t = await turn(); if (!t) break; if (await canTo(t.p, 2.5)) t2 = t; else await call("a stack too short to raise", "c"); }
  if (ok(!!t2, "a second hand is dealt")) {
    const other = all.find((p) => p !== t2.p && t2.h.p[p.seat].stack > 0 && !t2.h.p[p.seat].fold && !t2.h.p[p.seat].allin), oh = other.seat;
    // the offer shows once their own screen has the new hand; a press can meet a panel that is being redrawn, so it is pressed until its box is marked
    const chip = (o) => { const b = [...document.querySelectorAll("#actionbar .preaction-chip")].find((x) => /Check\/Fold/.test(x.innerText)); return b ? (o ? b.getAttribute("aria-pressed") === "true" : true) : false; };
    let offered = false, marked = false; for (let k = 0; k < 40 && !offered; k++) { offered = await other.evaluate(chip, 0); if (!offered) await wait(100); }
    ok(offered, `an early action is offered to whoever waits (${other.nm})`);
    for (let k = 0; k < 5 && offered && !marked; k++) { try { const e = await other.$("#actionbar .preaction-chip"); if (e && !(await other.evaluate(chip, 1))) other.touch ? await e.tap({ timeout: 1500 }) : await e.click({ timeout: 1500 }); } catch {} await wait(150); marked = await other.evaluate(chip, 1); }
    ok(marked, `it stays marked once pressed (${other.nm})`);
    if (t2.p.touch) await bet(type(2.5), "raise"); else { await type(2.5)(t2.p); await t2.p.keyboard.press("r"); const x = await moved(t2.h); ok(!!x && Math.abs(x.p[t2.h.cur].bet / x.bb - 2.5) < 0.051, `raise by the key R (${t2.p.nm}): ${x ? x.p[t2.h.cur].bet / x.bb : "?"}BB`); }
    // whoever sits between the raiser and them calls, so that the turn does come
    const over = (x) => x.p[oh].fold || x.hand !== t2.h.hand || x.st !== "PREFLOP"; let x = await H(), helped = 0;
    for (let k = 0; k < 90 && !over(x); k++) { const p = all.find((q) => q.seat === x.cur); if (p && p !== other && !helped) { helped = 1; await call("call between the raise and the early action", "c"); } else await wait(100); x = await H(); }
    ok(x.p[oh].fold || x.hand !== t2.h.hand || x.st === "SHOWDOWN", `the early Check/Fold (${other.nm}) played by itself when the turn came${helped ? ", after another player" : ""}`);
  }
  if (errs.length) { bad++; console.log("page errors:", [...new Set(errs)].slice(0, 5)); }
  await br.close(); console.log(bad ? bad + " FAILED" : "ALL OK"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("ERR", e.message); process.exit(1); });
