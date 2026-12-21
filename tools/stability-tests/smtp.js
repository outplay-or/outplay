// P0-1: SMTP to a closed port / a resetting server must not kill the process. usage: node smtp.js <repo>
const cp = require("child_process"), fs = require("fs"), path = require("path"), crypto = require("crypto"), net = require("net");
const DIR = process.argv[2], PORT = 8081, SECRET = "s3";
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "op-st-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const admin = `op_admin=${encodeURIComponent(sign(`admin|1|${Date.now() + 864e5}`))}`;
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
async function one(smtpPort, label, mk) {
  const srvSock = mk ? mk() : null;
  const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtpPort), SMTP_USER: "u@x.com", SMTP_PASS: "p", MAIL_FROM: "u@x.com" }), stdio: ["ignore", "pipe", "pipe"] });
  let log = "", exited = null; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d)); srv.on("exit", (c) => (exited = c));
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  const t0 = Date.now(); let body = "";
  try { const r = await fetch(`http://127.0.0.1:${PORT}/admin/mail`, { method: "POST", headers: { cookie: admin }, signal: AbortSignal.timeout(30000) }); body = await r.text(); } catch (e) { body = "ERR " + e.message; }
  await new Promise((r) => setTimeout(r, 500));
  let alive = false; try { alive = (await fetch(`http://127.0.0.1:${PORT}/api/config`)).ok; } catch {}
  ok(alive && exited === null, `${label}: server still up after the failed mail (${Date.now() - t0} ms)${alive ? "" : " log: " + log.slice(-300)}`);
  srv.kill(); if (srvSock) srvSock.close(); await new Promise((r) => setTimeout(r, 400));
}
(async () => {
  await one(2525, "closed port 2525");
  // a server that accepts and resets at once (port 465 = TLS from the start)
  await one(4650, "plain port that resets", () => { const s = net.createServer((c) => c.destroy()); s.listen(4650); return s; });
  console.log(fails ? `${fails} FAILED` : "ALL OK"); process.exit(fails ? 1 : 0);
})();
