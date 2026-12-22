// usage: node tools/gate/signin.js <repo> <png>  - the sign-in page before /api/config answers (held back), Google-only server: no username/password fields
const cp = require("child_process"), fs = require("fs"), path = require("path"), { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2]), OUT = process.argv[3], RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opflash-")), PORT = 8243;
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: RUN + "/a.json", ACCOUNTS: "1", GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com", ADMIN_PASSWORD: "adminpw" }), stdio: "ignore" });
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 390, height: 760 } });
  await p.route("**/api/config", () => {}); // never answers
  await p.route("https://accounts.google.com/**", (r) => r.abort());
  let res = 0;
  // the app only at "/", the real pages as before, a branded 404 for anything else
  const want = { "/": 200, "/?join=ABCDE": 200, "/index.html": 200, "/my": 200, "/lab": 200, "/admin": 200, "/sessions/basic": 200, "/nope": 404, "/my/x": 404, "/book/zzz": 404 };
  for (const [u, st] of Object.entries(want)) {
    const r = await fetch("http://127.0.0.1:" + PORT + u, { redirect: "manual" }), t = await r.text();
    if (r.status !== st) { console.log("FAIL " + u + " " + r.status); res = 1; }
    if (u === "/nope" && !/הדף הזה לא נמצא/.test(t)) { console.log("FAIL 404 page text"); res = 1; }
  }
  try {
    const r = await p.goto("http://127.0.0.1:" + PORT + "/", { waitUntil: "domcontentloaded" }); await p.waitForTimeout(700);
    const vis = await p.evaluate(() => ["su", "sp", "sgo"].map((id) => { const e = document.getElementById(id); return id + ":" + (e && e.offsetParent !== null); }).join(" ") + " | sub=" + document.getElementById("sub").innerText + " | " + document.body.className);
    console.log(r.status(), vis); await p.screenshot({ path: OUT });
    if (!(/su:false sp:false sgo:false/.test(vis) && /Google/.test(vis))) res = 1;
  } finally { await b.close(); srv.kill(); }
  console.log(res ? "FAIL" : "ALL OK"); process.exit(res);
})();
