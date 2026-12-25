// One whole coached session, by real clicks only: the coach signs in and opens a session on the calendar, two students book a place
// with their card, the room opens half an hour before, they play some hands, the coach uses the buttons on the table, a student
// refreshes in the middle of a hand, the coach ends the session, and each student gets the summary.
// usage: node tools/gate/session.js <repo> [port] [shots dir]   (about a minute and a half)
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os"), crypto = require("crypto");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8297), OUT = process.argv[4] && path.resolve(process.argv[4]), B = "http://127.0.0.1:" + PORT;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opses-")), MAILS = path.join(RUN, "mails.jsonl"), CLK = path.join(RUN, "clock"); fs.writeFileSync(MAILS, ""); fs.writeFileSync(CLK, "0"); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const SECRET = "s3cret", sign = (x) => x + "." + crypto.createHmac("sha256", SECRET).update(x).digest("base64url");
const P = {}; for (const [u, n] of [["dana", "דנה"], ["yoni", "יוני"]]) P[u] = { user: u, name: n, google: u + "@x.com", avV: 0, created: 1, stats: { base: {}, sessions: {} } };
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
const srv = cp.spawn("node", ["-r", path.join(__dirname, "clock.js"), "-r", path.join(DIR, "tools/gate/mock-net.js"), "server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", GOOGLE_CLIENT_ID: "test-client", RESEND_API_KEY: "test", MAIL_FROM: "OUTPLAY <lab@example.com>", MOCK_MAIL_LOG: MAILS, PUBLIC_URL: B, CLOCK_FILE: CLK, MIN_PLAYERS: "2", MAIL_RETRY_MIN: "0.1" }), stdio: ["ignore", "pipe", "pipe"] });
let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d)); process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); let fails = 0, n = 0; const errs = []; const T0 = Date.now();
const ok = (c, m) => { if (!c) fails++; console.log(c ? "ok  " : "FAIL", ((Date.now() - T0) / 1000).toFixed(0).padStart(3) + "s", m); return c; };
if (OUT) fs.mkdirSync(OUT, { recursive: true }); const shot = async (p, name) => { if (OUT) try { await p.screenshot({ path: path.join(OUT, String(++n).padStart(2, "0") + "-" + p.nm + "-" + name + ".png") }); } catch {} };
const mails = () => fs.readFileSync(MAILS, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
// a click as a person makes it: the button must be visible and nothing may cover it
const click = async (p, what, name, ms = 6000) => { const l = typeof what === "string" ? p.locator(what).first() : what; try { await l.click({ timeout: ms }); return true; } catch (e) { await shot(p, "stuck"); ok(false, p.nm + ": cannot click " + (name || what) + " - " + String(e.message).split("\n").slice(0, 1) + (/intercepts/.test(e.message) ? " (covered by " + (e.message.match(/<[^>]{0,80}>[^\n]{0,40}intercepts/) || [""])[0] + ")" : "")); return false; } };
const tool = async (p, id, name) => { if (!(await p.locator(id).isVisible().catch(() => false)) && (await p.locator("#btnMore").isVisible().catch(() => false))) { await p.locator("#btnMore").click(); await wait(150); } return click(p, id, name); };
const btn = (p, t) => p.locator("button:visible, a:visible", { hasText: t }).first();
const PG = []; const must = async (c, m) => { if (!ok(c, m)) { for (const p of PG) { await shot(p, "stopped"); console.log("     " + p.nm + ": " + (await p.evaluate(() => JSON.stringify({ url: location.href, ingame: document.body.className, seats: document.querySelectorAll("#table .seat").length, G: typeof G !== "undefined" && G && { h: G.hand, st: G.street, cur: G.current, n: G.n }, dlg: ($("dlgBox") || {}).innerText && $("dlgModal").classList.contains("open") ? $("dlgBox").innerText.slice(0, 200) : "" })).catch((e) => e.message)) + " dialogs: " + JSON.stringify(p.dlg)); } console.log("     page errors: " + errs.slice(0, 5).join(" | ")); console.log("stopped here"); process.exit(1); } };
const table = async (p, ms = 9000) => { try { await p.waitForFunction(() => document.body.classList.contains("ingame") && document.querySelectorAll("#table .seat").length > 1 && typeof G !== "undefined" && G && G.hand > 0, null, { timeout: ms, polling: 100 }); return true; } catch { return false; } };
const seen = async (p, sel, ms = 8000) => { try { await p.locator(sel).first().waitFor({ state: "visible", timeout: ms }); return true; } catch { return false; } };
(async () => {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(B + "/api/config")).ok) break; } catch {} await wait(150); }
  const post = async (u, body, ck) => { const r = await fetch(B + u, { method: "POST", headers: { "Content-Type": "application/json", Cookie: ck || "" }, body: JSON.stringify(body) }); return { j: await r.json().catch(() => null), ck: (r.headers.getSetCookie() || []).map((c) => c.split(";")[0]).join("; ") }; };
  const adm = (await post("/api/admin/login", { password: "adminpw" })).ck;
  ok(((await post("/api/admin/create", { user: "coach1", name: "המאמן שלי", password: "secret12", days: 0 }, adm)).j || {}).ok, "the admin made a coach account");
  for (const u of ["dana", "yoni"]) ok(((await post("/api/book/admin/credit", { email: u + "@x.com", level: 1, n: 4 }, adm)).j || {}).ok, u + " got a card of 4");
  const br = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = async (nm, o, cookie) => { const ctx = await br.newContext(Object.assign({ locale: "he-IL", timezoneId: "Asia/Jerusalem" }, o)); if (cookie) await ctx.addCookies([{ name: "op_access", value: encodeURIComponent(sign(`pl|${cookie}|${Date.now() + 4e9}`)), url: B }]); await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: B }).catch(() => {}); await ctx.route((u) => !/^(127\.0\.0\.1|localhost)$/.test(u.hostname), (r) => r.abort()); ctx.setDefaultTimeout(8000); const p = await ctx.newPage(); p.nm = nm; p.dlg = []; PG.push(p); p.on("pageerror", (e) => errs.push(nm + ": " + e.message)); p.on("dialog", (d) => { p.dlg.push(d.message()); d.accept(); }); return p; };
  const coach = await page("coach", { viewport: { width: 1366, height: 768 } }), dana = await page("dana", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, "dana"), yoni = await page("yoni", { viewport: { width: 1280, height: 720 } }, "yoni");

  // 1. the coach signs in
  await coach.goto(B + "/"); await wait(500);
  if (!(await coach.locator("#su").isVisible().catch(() => false))) { await shot(coach, "signin"); await click(coach, "#l2", "the coaches' sign-in"); await wait(200); }
  const su = (await coach.locator("#su").isVisible().catch(() => false)) ? ["#su", "#sp"] : ["#u", "#pw"];
  await coach.fill(su[0], "coach1"); await coach.fill(su[1], "secret12"); await shot(coach, "signin"); await click(coach, su[0] === "#u" ? "#p2 button.go" : "#sgo", "the sign-in button");
  await must(await seen(coach, "#coachHome h2"), "the coach is in: " + (await coach.locator("#coachHome h2").first().innerText().catch(() => ""))); await shot(coach, "home");
  // 2. a session on the calendar, tomorrow at 18:00
  await click(coach, coach.locator("#coachHome a", { hasText: "לוח האימונים" }), "the calendar"); await seen(coach, "#cal .cal-d");
  const days = coach.locator("#cal .cal-d:not([disabled])"), tm = new Date(Date.now() + 864e5), key = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(tm);
  const day = coach.locator(`#cal .cal-d[data-k="${key}"]`); if (await day.count()) await click(coach, day, "tomorrow on the calendar"); else { await click(coach, "#calN", "next month"); await click(coach, coach.locator(`#cal .cal-d[data-k="${key}"]`), "tomorrow on the calendar"); }
  await coach.selectOption("#tm", "18:00"); await coach.selectOption("#lv", "1"); await coach.selectOption("#tp", { index: 1 }); await shot(coach, "calendar");
  await click(coach, coach.locator("button.go", { hasText: "יצירה" }), "the create button"); await coach.getByText("נוצר").first().waitFor({ timeout: 9000 }).catch(() => {}); ok(/נוצר/.test(await coach.locator("body").innerText()), "the session is on the calendar"); await shot(coach, "calendar-made");
  // 3. the students book a place with the card
  for (const s of [dana, yoni]) {
    await s.goto(B + "/"); await wait(700); await shot(s, "home"); await s.goto(B + "/my"); await wait(300);
    if (await click(s, btn(s, "לשריון"), "book")) { await wait(500); await click(s, btn(s, "שריון מקום"), "book a place"); await s.getByText("המקום שלך שמור").first().waitFor({ timeout: 9000 }).catch(() => {}); ok(/המקום שלך שמור/.test(await s.locator("body").innerText()), s.nm + " has a place"); await shot(s, "booked"); }
  }
  // 4. tomorrow, 17:40: the room is open
  const target = new Date(`${key}T17:40:00+02:00`).getTime(); fs.writeFileSync(CLK, String(target - Date.now())); await wait(400);
  for (let i = 0; i < 40; i++) { const h = await (await fetch(B + "/api/home", { headers: { Cookie: "op_access=" + encodeURIComponent(sign(`pl|dana|${Date.now() + 4e9}`)) } })).json().catch(() => null); if (h && h.next && h.next[0] && h.next[0].roomOpen && h.next[0].room) break; if (i === 39) ok(false, "the room did not open: " + JSON.stringify(h && h.next)); await wait(500); }
  await wait(1800); await coach.goto(B + "/"); await wait(900); await shot(coach, "home-ready"); await click(coach, coach.locator("#coachHome button", { hasText: "חדר" }), "the room button on the coach's home"); await wait(400);
  if (await coach.locator("#bkToday button:visible", { hasText: "כניסה לחדר המוכן" }).count()) { await coach.selectOption("#rBots", "1").catch(() => {}); await click(coach, coach.locator("#bkToday button", { hasText: "כניסה לחדר המוכן" }), "into the prepared room"); } else { ok(false, "no button into the prepared room"); await shot(coach, "no-room"); await click(coach, coach.locator("#remoteCreatePane .startbar button"), "create a room"); }
  await must(await seen(coach, "#remoteWaitingRoom"), "the coach is in the waiting room"); await shot(coach, "waiting");
  for (const s of [dana, yoni]) {
    await s.goto(B + "/"); await wait(900); await shot(s, "home-open"); if (!(await click(s, btn(s, "כניסה לחדר"), "into the room"))) continue; await wait(900);
    const jb = s.locator("#remoteJoinPane button:visible", { hasText: "הצטרפות" }).first(); if (await jb.count()) { await shot(s, "join"); await click(s, jb, "join the table"); }
    ok(await seen(s, "#remoteWaitingRoom"), s.nm + " is in the waiting room"); await shot(s, "waiting");
  }
  await wait(1800); ok(/דנה/.test(await coach.locator("#waitSeats").innerText()) && /יוני/.test(await coach.locator("#waitSeats").innerText()), "the coach sees both students: " + (await coach.locator("#waitSeats").innerText()).replace(/\s+/g, " ").slice(0, 120));
  await click(coach, "#waitStartBtn", "start the game"); await must(await table(coach), "the table is open for the coach"); for (const s of [dana, yoni]) ok(await table(s), "the table is open for " + s.nm);
  { let q = null; for (let k = 0; k < 40 && !q; k++) { await wait(100); q = await coach.evaluate(() => { const b = (id) => { const e = document.getElementById(id); return e && e.getBoundingClientRect().width ? e.getBoundingClientRect() : null; }, w = document.getElementById("opChatW"); if (!w || !b("opCoach")) return null; w.remove(); document.body.classList.remove("chaton"); OPRO.toggleChat(); OPRO.toggleChat(); const a = b("opCoach"), c = b("opChatW"), x = Math.min(a.right, c.right) - Math.max(a.left, c.left), y = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top); return { over: x > 1 && y > 1 ? Math.round(x) + "x" + Math.round(y) : "" }; }).catch(() => null); }
    ok(q && !q.over, "the coach button and the chat button stand beside each other from the first hand" + (q ? (q.over ? ": they meet on " + q.over : "") : ": one of them is not on the screen")); }
  // 5. hands, by the buttons on the screen. The line that ends a hand ("דנה +16.0 BB") is read on every screen: the name, the sign, the amount
  for (const p of [coach, dana, yoni]) await p.evaluate("window.__win={n:0,bad:[]};(()=>{const f=" + require("./order.js").toString() + ";setInterval(()=>document.querySelectorAll('.resultbar,.winfloat').forEach((e)=>{__win.n++;f(e).forEach((x)=>{const k=x.join(' | ');if(!__win.bad.includes(k))__win.bad.push(k)})}),300)})()").catch(() => {});
  const all = [coach, dana, yoni], st = (p) => p.evaluate(() => (typeof G === "undefined" || !G ? null : { h: G.hand, st: G.street, cur: G.current, me: mySeat, hist: history.length }));
  let acts = { coach: 0, dana: 0, yoni: 0 };
  async function turn(p) { // one action of the player whose buttons are open
    const o = p.locator(".abtn:not([disabled]):visible, .dock .acts button:not([disabled]):visible"); const c = await o.count(); if (!c) return false;
    const names = (await o.allInnerTexts()).map((x) => x.replace(/\s+/g, " ").trim()), r = Math.random(); let k = names.findIndex((x) => /^(Check|Call)/.test(x)); if (r > 0.75) { const j = names.findIndex((x) => /^(Raise|Bet)/.test(x)); if (j >= 0) k = j; } else if (r > 0.6) { const j = names.findIndex((x) => /^Fold/.test(x)); if (j >= 0) k = j; }
    if (k < 0) k = 0; try { await o.nth(k).click({ timeout: 2500 }); acts[p.nm]++; return true; } catch { return false; }
  }
  async function play(until, ms) { const t = Date.now(); while (Date.now() - t < ms) { if (await until()) return true; for (const p of all) await turn(p); await wait(120); } return false; }
  ok(await play(async () => ((await st(coach)) || {}).hist >= 1, 30000), "the first hand was played to its end"); await shot(coach, "hand"); await shot(dana, "hand");
  // 6. the coach's buttons
  if (await tool(coach, "#btnStar", "the star")) ok(await coach.evaluate(() => $("btnStar").classList.contains("on")), "the hand is starred");
  await tool(coach, "#btnPeek", "the eye"); await wait(300); ok((await coach.evaluate(() => document.querySelectorAll("#table .seat.peek").length)) > 0 || (await coach.evaluate(() => G.street === "SHOWDOWN")), "the eye shows the hands"); await shot(coach, "eye"); await tool(coach, "#btnPeek", "the eye again");
  await tool(coach, "#btnPause", "pause"); await wait(700); ok(await dana.evaluate(() => !!G.paused).catch(() => false) || (await wait(900), await dana.evaluate(() => !!G.paused)), "the students see the pause"); await shot(dana, "paused"); await tool(coach, "#btnPause", "continue"); await wait(300);
  await tool(coach, "#btnRoom", "the room panel"); await wait(300); await shot(coach, "room-panel"); ok(await coach.locator("#dlgBox button.red:visible", { hasText: "סיום האימון" }).count(), "the room panel has the button that ends the session"); await click(coach, coach.locator("#dlgBox .iconbtn").first(), "close the panel");
  await tool(coach, "#btnHist", "the hands"); await wait(400); await shot(coach, "history"); const cl = coach.locator(".modal.open .mhead button.iconbtn:visible").first(); if (await cl.count()) await click(coach, cl, "close the hands"); else await coach.keyboard.press("Escape");
  await wait(200); ok(!(await coach.locator(".modal.open:visible").count()), "the hands window is closed");
  { const w = await Promise.all([coach, dana, yoni].map((p) => p.evaluate(() => window.__win || { n: 0, bad: [] }).catch(() => ({ n: 0, bad: [] })))); ok(w[0].n > 0 && w.reduce((a, x) => a + x.n, 0) > 5 && w.every((x) => !x.bad.length), "the line that ends a hand reads in order on every screen " + JSON.stringify(w.map((x) => [x.n, x.bad.slice(0, 2)]))); }
  // 7. a student refreshes in the middle of a hand
  await play(async () => { const s = await st(coach); return s && s.st !== "SHOWDOWN" && s.h >= 2; }, 15000); const h0 = await st(dana); await dana.reload(); ok(await table(dana, 12000), "after a refresh the student is back at the table"); const h1 = await st(dana); ok(h1 && h1.me === h0.me, "in the same seat " + JSON.stringify([h0, h1])); await shot(dana, "refreshed");
  ok(await play(async () => ((await st(coach)) || {}).hist >= 4, 60000), "four hands were played " + JSON.stringify(acts)); await shot(yoni, "table");
  // 8. the end: the coach leaves the table, picks the topic and sends the summaries
  await tool(coach, "#exitBtn", "the exit button"); await wait(300); await shot(coach, "exit"); const xw = (await coach.locator("#dlgBox").innerText()).replace(/\s+/g, " "); ok(/סיום האימון/.test(xw) && /החדר ייסגר לכל השחקנים/.test(xw) && /נושא/.test(xw), "the exit window says what happens: " + xw); await click(coach, coach.locator("#dlgBox button.red:visible").first(), "end");
  ok(await seen(coach, "#sumLesson", 15000), "the summary window is open"); await wait(400); await shot(coach, "summary"); console.log("     summary window: " + (await coach.locator("#dlgBox").innerText()).replace(/\s+/g, " ").slice(0, 420));
  await coach.evaluate(() => { const o = vidSteps; vidSteps = (H) => o(H).map((s) => Object.assign({}, s, { hold: s.hold * 0.2 })); });
  // the students are told, and the button brings them to their own home, where the summary waits
  for (const s of [dana, yoni]) { const w = await seen(s, "#dlgBox h2:has-text('האימון הסתיים')", 9000), tx = w ? (await s.locator("#dlgBox").innerText()).replace(/\s+/g, " ") : ""; ok(w && /הסיכום שלך נשמר/.test(tx), s.nm + " is told that the session is over: " + tx); await shot(s, "over"); }
  await click(coach, coach.locator("#dlgBox button.gold:visible", { hasText: "שליחה" }).first(), "save and send"); const tSend = Date.now(); await wait(1500); await shot(coach, "summary-sent");
  if (await click(dana, dana.locator("#dlgBox button:visible", { hasText: "לדף הבית" }).first(), "to the home page")) { await wait(1500); await shot(dana, "home-now"); ok(await dana.locator("a:visible", { hasText: "לסיכום" }).count(), "the session is on the student's home right after it ended (" + dana.url() + ")"); ok(!(await dana.locator("a:visible", { hasText: "כניסה לחדר" }).count()), "and the home does not offer the closed room"); await dana.goto(B + "/my"); await wait(400); ok(/הסתיים/.test(await dana.locator("body").innerText()), "the student's list says that the session is over"); await shot(dana, "my-over"); }
  const until = Date.now() + 75000; while (Date.now() < until && !["dana", "yoni"].every((u) => mails().some((m) => m.to === u + "@x.com" && /סיכום/.test(m.subject)))) await wait(700);
  console.log("     the summary mails left " + ((Date.now() - tSend) / 1000).toFixed(0) + "s after the button; coach sees: " + (await coach.locator("#dlgBox").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 300)); await shot(coach, "sent");
  const all2 = mails(); for (const u of ["dana", "yoni"]) { const m = all2.filter((x) => x.to === u + "@x.com"); console.log("     mails to " + u + ": " + m.map((x) => x.subject + (x.att && x.att.length ? " [" + x.att.map((a) => a.f + " " + Math.round(a.n / 1024) + "K").join(", ") + "]" : "")).join(" | ")); ok(m.some((x) => /סיכום/.test(x.subject)), u + " got the summary mail"); }
  await dana.goto(B + "/"); await wait(900); await shot(dana, "home-after"); const sm = dana.locator("a:visible", { hasText: "לסיכום" }).first(); if (ok(await sm.count(), "the session is on the student's home")) { await click(dana, sm, "to the summary"); await wait(900); ok(/\/s\//.test(dana.url()), "the summary page opens"); await shot(dana, "summary-page"); }
  ok(!errs.length, "no page errors" + (errs.length ? ": " + errs.slice(0, 4).join(" | ") : "")); console.log("     dialogs: " + JSON.stringify(all.map((p) => p.dlg)));
  const bad = log.split("\n").filter((l) => /error|exception|unhandled/i.test(l)).slice(0, 5); if (bad.length) console.log("     server log: " + bad.join(" | "));
  await br.close(); console.log(fails ? fails + " FAILED" : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("ERR", e.message); process.exit(1); });
