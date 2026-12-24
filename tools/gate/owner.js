// usage: node tools/gate/owner.js <repo> [port]
// The admin center from the owner's coach login (Or, 24.12): only the coach account "nezer" (or the usernames in
// OWNER_USER) sees the button and gets the admin session, checked on the server. Another coach with the same display
// name gets nothing, and neither does a renamed coach, a visitor, an admin-only session, a cross-site request or a
// blocked account. Each use goes into the action log. The admin password still works, with spaces around it too.
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const REPO = process.argv[2] || ".", PORT = +(process.argv[3] || 8283);
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opowner-")), DATA = path.join(RUN, "acc.json");
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function start(port, env) {
  const srv = cp.spawn("node", ["./server.js"], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"],
    env: Object.assign({}, process.env, { PORT: String(port), SECRET: "s3cret", DATA_FILE: DATA, ADMIN_PASSWORD: "adminpw", OWNER_USER: "" }, env || {}) });
  let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
  return { srv, B: `http://127.0.0.1:${port}`, log: () => log };
}
async function up(S) { for (let i = 0; i < 60; i++) { try { const r = await fetch(S.B + "/api/health"); if (r.ok) return true; } catch {} await wait(250); } return false; }
async function req(S, m, u, cookie, body, h) {
  const r = await fetch(S.B + u, { method: m, redirect: "manual", headers: Object.assign({ "Content-Type": "application/json", Cookie: cookie || "" }, h || {}), body: body == null ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
  const sc = (r.headers.getSetCookie ? r.headers.getSetCookie() : []).map((c) => c.split(";")[0]);
  return { s: r.status, j, t, sc };
}
const jar = (r) => r.sc.join("; ");
const hasAdmin = (r) => r.sc.some((c) => /^op_admin=./.test(c));
(async () => {
  let S = start(PORT);
  try {
    ok(await up(S), "server up");
    // the admin creates two coaches with the same display name, "nezer" and "coachb"
    let r = await req(S, "POST", "/api/admin/login", "", { password: "adminpw" }); const AC = jar(r);
    ok(r.j && r.j.ok && hasAdmin(r), "admin password login");
    for (const user of ["nezer", "coachb"]) {
      r = await req(S, "POST", "/api/admin/create", AC, { user, name: "אור נצר", password: "secret12", days: 0 });
      ok(r.j && r.j.ok, "admin creates coach " + user + " " + JSON.stringify(r.j));
    }
    r = await req(S, "POST", "/api/login", "", { user: "nezer", password: "secret12" }); const NZ = jar(r);
    ok(r.j && r.j.ok && /op_access=/.test(NZ) && !hasAdmin(r), "nezer signs in as a coach (no admin session yet)");
    r = await req(S, "POST", "/api/login", "", { user: "coachb", password: "secret12" }); const CB = jar(r);
    ok(r.j && r.j.ok && /op_access=/.test(CB), "coachb signs in as a coach");
    // who sees the button: /api/config says owner only for nezer, and says nothing at all to the others
    const cfg = async (c) => (await req(S, "GET", "/api/config", c)).j || {};
    let c = await cfg(NZ); ok(c.owner === true && c.isCoach === true, "nezer: owner in the config");
    c = await cfg(CB); ok(c.isCoach === true && !("owner" in c), "coachb (same display name): no owner field");
    c = await cfg(""); ok(!("owner" in c), "visitor: no owner field");
    c = await cfg(AC); ok(!("owner" in c), "admin session alone: no owner field");
    // the switch
    r = await req(S, "POST", "/api/owner/admin", CB); ok(r.s === 403 && !hasAdmin(r), "coachb: refused, no admin session (" + r.s + ")");
    r = await req(S, "POST", "/api/owner/admin", ""); ok(r.s === 403 && !hasAdmin(r), "visitor: refused (" + r.s + ")");
    r = await req(S, "POST", "/api/owner/admin", AC); ok(r.s === 403 && !hasAdmin(r), "admin session without a coach login: refused (" + r.s + ")");
    r = await req(S, "POST", "/api/owner/admin", NZ, null, { "Sec-Fetch-Site": "cross-site" }); ok(r.s === 403 && !hasAdmin(r), "nezer from another site: refused (" + r.s + ")");
    r = await req(S, "POST", "/api/owner/admin", NZ, null, { "Sec-Fetch-Site": "same-site" }); ok(r.s === 403 && !hasAdmin(r), "nezer from a sibling site: refused (" + r.s + ")");
    r = await req(S, "GET", "/api/owner/admin", NZ); ok(!(r.j && r.j.ok) && !hasAdmin(r), "a plain GET does nothing (" + r.s + ")");
    r = await req(S, "POST", "/api/owner/admin", NZ, null, { "Sec-Fetch-Site": "same-origin" });
    ok(r.s === 200 && r.j && r.j.ok && hasAdmin(r), "nezer: admin session on this device");
    const OA = jar(r);
    r = await req(S, "GET", "/api/admin/overview", OA); ok(r.j && r.j.ok, "that session opens the admin center data");
    r = await req(S, "GET", "/api/admin/list", OA); ok(r.j && r.j.ok && (r.j.list || []).length === 2, "and the coach list");
    // a display name never makes an owner, and a rename never takes it away
    r = await req(S, "POST", "/api/me/profile", CB, { name: "אור נצר" }); r = await req(S, "POST", "/api/owner/admin", CB); ok(r.s === 403, "coachb after setting his own name: still refused");
    r = await req(S, "POST", "/api/me/profile", NZ, { name: "מאמן אחר" }); c = await cfg(NZ); ok(c.owner === true, "nezer after a rename: still the owner");
    // a blocked account: no button, no switch; back on after unblocking
    r = await req(S, "POST", "/api/admin/toggle", AC, { user: "nezer" }); ok(r.j && r.j.ok, "admin blocks nezer");
    c = await cfg(NZ); ok(!("owner" in c), "blocked nezer: no owner field");
    r = await req(S, "POST", "/api/owner/admin", NZ); ok(r.s === 403 && !hasAdmin(r), "blocked nezer: refused (" + r.s + ")");
    r = await req(S, "POST", "/api/admin/toggle", AC, { user: "nezer" }); c = await cfg(NZ); ok(c.owner === true, "unblocked nezer: owner again");
    // the action log
    r = await req(S, "GET", "/api/admin/log", AC); const lg = ((r.j && r.j.list) || []).filter((x) => x.what === "owner-admin");
    ok(lg.length === 1, "one entry in the action log for the one switch (" + lg.length + ")");
    // the admin password: spaces around it are fine, a wrong one is refused
    r = await req(S, "POST", "/api/admin/login", "", { password: "  adminpw " }); ok(r.j && r.j.ok && hasAdmin(r), "admin password with spaces around it");
    r = await req(S, "POST", "/api/admin/login", "", { password: "adminpw2" }); ok(r.s === 403 && !hasAdmin(r), "wrong admin password refused");
    // the page: the button is drawn only from the owner field, and it posts to the switch
    r = await req(S, "GET", "/", NZ); ok(/d\.owner\?`<button type="button" class="ch-admin" onclick="ownerAdmin\(this\)">/.test(r.t) && /fetch\('\/api\/owner\/admin',\{method:'POST'/.test(r.t), "the coach home draws the button only for the owner");
    ok(/admin: opened from the owner's coach login/.test(S.log()), "the switch is in the server log");
    S.srv.kill(); await wait(600);
    // OWNER_USER names another account: then it is that one, and not nezer
    S = start(PORT, { OWNER_USER: "coachb" }); ok(await up(S), "server up with OWNER_USER=coachb");
    c = await cfg(CB); ok(c.owner === true, "OWNER_USER=coachb: coachb is the owner");
    c = await cfg(NZ); ok(!("owner" in c), "OWNER_USER=coachb: nezer is not");
    r = await req(S, "POST", "/api/owner/admin", NZ); ok(r.s === 403 && !hasAdmin(r), "OWNER_USER=coachb: nezer refused");
    r = await req(S, "POST", "/api/owner/admin", CB); ok(r.j && r.j.ok && hasAdmin(r), "OWNER_USER=coachb: coachb gets the admin session");
  } catch (e) { fails++; console.log("FAIL", e && e.stack || e); }
  S.srv.kill();
  console.log(fails ? "FAIL " + fails : "ALL OK");
  process.exit(fails ? 1 : 0);
})();
