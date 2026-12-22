// Error log: an error on the table screen and a server error both reach the admin center's list; the list is admin-only.
// usage: node tools/gate/errlog.js [repo dir] [port]   (own server, temporary data file; never the live site)
const cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os"), { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || path.join(__dirname, "..", "..")), PORT = +process.argv[3] || 8248, B = "http://127.0.0.1:" + PORT;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "operr-"));
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET: "s".repeat(32), DATA_FILE: RUN + "/a.json", ADMIN_PASSWORD: "adminpw" }), stdio: "ignore" });
const errs = []; const ok = (name, cond) => { console.log((cond ? "ok   " : "FAIL ") + name); if (!cond) errs.push(name); };
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const b = await chromium.launch();
  try {
    // nobody signed in: the list is closed
    const anon = await (await fetch(B + "/api/admin/overview")).status;
    ok("error list is closed without the admin sign-in", anon === 401 || anon === 403);
    const ctx = await b.newContext(), p = await ctx.newPage();
    await p.goto(B + "/admin");
    const lg = await p.evaluate(async () => (await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "adminpw" }) })).json());
    ok("admin signs in", lg && lg.ok);
    const ck = (await ctx.cookies()).find((c) => c.name === "op_admin");
    ok("admin sign-in kept for 30 days", ck && ck.expires * 1000 - Date.now() > 29 * 86400000);
    // a coach opens the table and the page throws
    const cr = await p.evaluate(async () => (await fetch("/api/admin/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: "errcoach", name: "Err Coach", password: "coachpw123", days: 30 }) })).json());
    ok("test coach created", cr && cr.ok);
    const c2 = await b.newContext(), t = await c2.newPage();
    await t.goto(B + "/");
    await t.evaluate(async () => fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user: "errcoach", password: "coachpw123" }) }));
    await t.goto(B + "/"); await t.waitForTimeout(800);
    const onTable = await t.evaluate(() => typeof startSession === "function");
    ok("coach reaches the table page", onTable);
    await t.evaluate(() => { setTimeout(() => { null.gateTestBoom(); }, 0); Promise.reject(new Error("gate test promise")); });
    await t.waitForTimeout(1500);
    // the same message many times is sent once
    await t.evaluate(() => { for (let i = 0; i < 8; i++) setTimeout(() => { throw new Error("gate repeat"); }, 0); });
    await t.waitForTimeout(1200);
    const big = await t.evaluate(async () => { try { return (await fetch("/api/clientlog", { method: "POST", headers: { "Content-Type": "application/json" }, body: "x".repeat(5000) })).status; } catch (e) { return 0; } });
    ok("oversized report refused (connection closed or 4xx)", big === 0 || big === 413 || big === 400);
    await p.reload(); await p.waitForTimeout(1500);
    ok("admin page opens signed in after a reload (no password form)", await p.evaluate(() => document.getElementById("main").style.display === "block" && document.getElementById("login").style.display === "none"));
    const ov = await p.evaluate(async () => (await fetch("/api/admin/overview")).json());
    const E = ov.errs || [];
    ok("screen error reached the list", E.some((x) => /gateTestBoom/.test(x.msg) && /^screen/.test(x.src)));
    ok("promise error reached the list", E.some((x) => /gate test promise/.test(x.msg)));
    ok("repeated error sent once", E.filter((x) => /gate repeat/.test(x.msg)).length === 1 && E.find((x) => /gate repeat/.test(x.msg)).n === 1);
    ok("no address or name in the list", !E.some((x) => /127\.0\.0\.1|errcoach|Err Coach/.test(JSON.stringify(x))));
    const shown = await p.evaluate(() => { const d = document.getElementById("errbox"); if (d) d.open = true; return (document.getElementById("errlist") || {}).textContent || ""; });
    ok("admin center shows the list", /gateTestBoom/.test(shown) && /שגיאות אחרונות/.test(await p.evaluate(() => document.getElementById("errsum").textContent)));
    // daily backup: admin only, a copy now, one entry per day, the download holds the accounts
    const anonBak = (await fetch(B + "/api/admin/backup")).status;
    ok("backup download closed without the admin sign-in", anonBak === 401 || anonBak === 403);
    const r1 = await p.evaluate(async () => (await fetch("/api/admin/backup/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json());
    const r2 = await p.evaluate(async () => (await fetch("/api/admin/backup/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json());
    ok("backup runs and is listed", r1.ok && r1.list && r1.list.length === 1 && r1.list[0].coaches === 1);
    ok("a second backup the same day replaces the first", r2.ok && r2.list.length === 1);
    const dl = await p.evaluate(async () => { const r = await fetch("/api/admin/backup"); return { cd: r.headers.get("content-disposition"), j: await r.json() }; });
    ok("backup download is a file with accounts, students and bookings", /attachment; filename="outplay-backup-\d{4}-\d{2}-\d{2}\.json"/.test(dl.cd || "") && dl.j.accounts && dl.j.accounts.errcoach && dl.j.players && dl.j.sessions && dl.j.sessions.sessions);
    await p.reload(); await p.waitForTimeout(1500);
    ok("admin center shows the last backup", /גיבוי יומי: אחרון/.test(await p.evaluate(() => document.getElementById("baktxt").textContent)));
    // status page: open to everyone, Hebrew, the three parts, no numbers or names
    const sp = await (await fetch(B + "/status")).text();
    ok("status page shows the three parts", /האתר והשולחנות החיים/.test(sp) && /שמירת נתונים/.test(sp) && /מיילים ותזכורות/.test(sp) && /פעיל/.test(sp));
    ok("status page has no names or counts", !/errcoach|Err Coach|תלמידים|\d+ אימונים/.test(sp));
    await p.screenshot({ path: process.argv[4] || path.join(RUN, "errlog.png"), fullPage: false });
  } catch (e) { errs.push("exception: " + e.message); console.log("FAIL exception", e.message); }
  finally { await b.close(); srv.kill(); }
  console.log(errs.length ? "ERR " + JSON.stringify(errs) : "ALL OK");
  process.exit(errs.length ? 1 : 0);
})();
