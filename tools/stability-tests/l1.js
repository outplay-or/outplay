// L1: logged-out booking pages render the Google button (gsi stubbed). usage: node l1.js <repo>
const { chromium } = require("playwright"), cp = require("child_process"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const DIR = process.argv[2], PORT = 8079, SECRET = "s3";
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "op-st-"));
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "BKRMA", expires: 0, created: 1 } }));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const coach = `op_access=${encodeURIComponent(sign(`coach|u:coach1|${Date.now() + 864e5}`))}`;
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com", BOOK_TEST: "1", ADMIN_PASSWORD: "adminpw" }), stdio: "ignore" });
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const STUB = `window.google={accounts:{id:{initialize:(o)=>{window.__gi=o},renderButton:(el,o)=>{el.innerHTML='<div class="gstub">Google</div>';window.__gr=o}}}};`;
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    const r = await fetch(`http://127.0.0.1:${PORT}/api/coach/sessions`, { method: "POST", headers: { "content-type": "application/json", cookie: coach }, body: JSON.stringify({ date: "2027-05-04", time: "20:00", level: 2, dur: 120, weeks: 1 }) });
    const j = await r.json(); const id = j.created && j.created[0] && j.created[0].id; ok(!!id, "session created " + (id || JSON.stringify(j)));
    const b = await chromium.launch(), p = await b.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    await p.route(/accounts\.google\.com\/gsi\/client/, (x) => x.fulfill({ contentType: "text/javascript", body: STUB }));
    for (const u of ["/book/" + id + "?q=a\"b</script>", "/my"]) {
      await p.goto(`http://127.0.0.1:${PORT}${u}`); await p.waitForTimeout(800);
      const st = await p.evaluate(() => ({ btn: !!document.querySelector("#gbtn .gstub"), cid: window.__gi && window.__gi.client_id, card: document.body.innerText.includes("כניסה עם Google") }));
      if (u === "/my" && !st.card) { console.log("skip /my (no sign-in card there)"); continue; }
      ok(st.btn && st.cid === "test-client.apps.googleusercontent.com", `${u.slice(0, 20)}: Google button rendered ${JSON.stringify(st)}`);
    }
    ok(errs.length === 0, "no page errors " + JSON.stringify(errs));
    await b.close();
  } catch (e) { fails++; console.log("ERR", e.message); }
  srv.kill(); console.log(fails ? `${fails} FAILED` : "ALL OK"); process.exit(fails ? 1 : 0);
})();
