// usage: node tools/gate/smtpmime.js <repo> [port] [smtpPort]
// A mail through SMTP, the way the live site sends through Gmail: a fake SMTP server takes the admin's sample summary and
// the admin's test mail, and the test reads them back as a mail app would: the parts (the page, the two hand pictures
// inside it with their ids, the two videos attached), every picture and video byte for byte against samples/, the
// page's own links to the pictures, lines no longer than SMTP allows, the subject and the sender decoded.
// Made-up addresses only; nothing leaves this machine.
const cp = require("child_process"), fs = require("fs"), path = require("path"), crypto = require("crypto"), net = require("net"), os = require("os");
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8085), SPORT = +(process.argv[4] || 2527), SECRET = "s3cret-mime", B = "http://127.0.0.1:" + PORT;
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const admin = "op_admin=" + encodeURIComponent(sign(`admin|1|${Date.now() + 86400000}`));
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

// ---------- the fake SMTP server: greets, takes a login, keeps each message as it came ----------
const got = [];
const smtp = net.createServer((c) => {
  let buf = "", mode = "cmd", from = "", to = [];
  const say = (l) => c.write(l + "\r\n");
  say("220 fake ESMTP ready");
  c.on("data", (d) => {
    buf += d.toString("latin1");
    for (;;) {
      if (mode === "data") {
        const end = buf.indexOf("\r\n.\r\n"); if (end < 0) return;
        got.push({ from, to: to.slice(), data: buf.slice(0, end) }); buf = buf.slice(end + 5); mode = "cmd"; to = []; say("250 2.0.0 queued"); continue;
      }
      const i = buf.indexOf("\r\n"); if (i < 0) return;
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (mode === "user") { mode = "pass"; say("334 UGFzc3dvcmQ6"); continue; }
      if (mode === "pass") { mode = "cmd"; say("235 2.7.0 accepted"); continue; }
      if (/^(EHLO|HELO)/i.test(line)) c.write("250-fake\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n");
      else if (/^AUTH LOGIN/i.test(line)) { mode = "user"; say("334 VXNlcm5hbWU6"); }
      else if (/^MAIL FROM:/i.test(line)) { from = line.slice(10).trim(); say("250 2.1.0 ok"); }
      else if (/^RCPT TO:/i.test(line)) { to.push(line.slice(8).trim()); say("250 2.1.5 ok"); }
      else if (/^DATA/i.test(line)) { mode = "data"; say("354 go ahead"); }
      else if (/^QUIT/i.test(line)) { say("221 bye"); c.end(); }
      else say("250 ok");
    }
  });
  c.on("error", () => {});
});

// ---------- reading a message the way a mail app does ----------
function parse(raw) {
  const k = raw.indexOf("\r\n\r\n"), head = k < 0 ? raw : raw.slice(0, k), body = k < 0 ? "" : raw.slice(k + 4), H = {};
  head.replace(/\r\n[ \t]+/g, " ").split("\r\n").forEach((l) => { const j = l.indexOf(":"); if (j > 0) H[l.slice(0, j).toLowerCase()] = l.slice(j + 1).trim(); });
  return { H, body, type: String(H["content-type"] || "").split(";")[0].trim().toLowerCase() };
}
function kids(m) {
  const b = /boundary="?([^";]+)"?/i.exec(m.H["content-type"] || ""); if (!b) return [];
  const segs = m.body.split("--" + b[1]);
  return segs.slice(1).filter((s) => !s.startsWith("--")).map((s) => parse(s.replace(/^\r\n/, "").replace(/\r\n$/, "")));
}
const bytes = (m) => Buffer.from(m.body.replace(/\r\n/g, ""), "base64");
const words = (v) => String(v || "").replace(/\?=\s+=\?/g, "?==?").replace(/=\?UTF-8\?B\?([^?]*)\?=/gi, (x, b) => Buffer.from(b, "base64").toString("utf8"));
const lineProblems = (raw) => raw.split("\r\n").map((l, i) => (l.length > 998 ? "line " + i + " is " + l.length + " long" : l.startsWith(".") ? "line " + i + " starts with a dot" : "")).filter(Boolean);
const encWordsOk = (v) => (String(v || "").match(/=\?[^?]+\?B\?[^?]*\?=/gi) || []).every((w) => w.length <= 75);

(async () => {
  await new Promise((r) => smtp.listen(SPORT, "127.0.0.1", r));
  const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "op-mime-"));
  fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
  const env = Object.assign({}, process.env, { PORT: String(PORT), SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", PUBLIC_URL: B,
    SMTP_HOST: "127.0.0.1", SMTP_PORT: String(SPORT), SMTP_USER: "lab@example.com", SMTP_PASS: "not-a-real-password", MAIL_FROM: "OUTPLAY <lab@example.com>", OUTPLAY_INBOX: "inbox@example.com" });
  delete env.RESEND_API_KEY;
  let log = "";
  const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env });
  srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
  process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
  let up = false; for (let i = 0; i < 80 && !up; i++) { try { up = (await fetch(B + "/api/config")).ok; } catch { await sleep(250); } }
  ok(up, "server up");

  // the sample summary: the page, the two hand pictures inside it, the two videos attached
  const r = await fetch(B + "/api/admin/mail/sample", { method: "POST", headers: { "Content-Type": "application/json", Cookie: admin }, body: JSON.stringify({ to: "sample-test@example.com" }) });
  const j = await r.json().catch(() => ({}));
  ok(r.status === 200 && j.ok, "the sample summary went out through SMTP " + JSON.stringify(j).slice(0, 120));
  for (let i = 0; i < 40 && !got.length; i++) await sleep(100);
  const g = got[0] || { data: "", to: [] }, m = parse(g.data);
  ok(g.from === "<lab@example.com>" && g.to.join() === "<sample-test@example.com>", "from OUTPLAY's address to the address typed " + g.from + " " + g.to.join());
  ok(words(m.H.subject) === "דוגמה: הסיכום שלך מהאימון - OUTPLAY POKER LAB" && encWordsOk(m.H.subject) && /^OUTPLAY <lab@example\.com>$/.test(words(m.H.from)), "the subject and the sender's name read right, in short encoded words " + JSON.stringify([words(m.H.subject), words(m.H.from)]));
  ok(m.H["mime-version"] === "1.0" && m.type === "multipart/mixed", "a mail with attachments " + m.type);
  const top = kids(m), rel = top[0] || parse(""), vids = top.slice(1), inner = kids(rel), page = inner[0] || parse(""), pics = inner.slice(1);
  ok(top.length === 3 && rel.type === "multipart/related" && inner.length === 3 && page.type === "text/html", "the parts: the page with its pictures, then the videos " + JSON.stringify(top.map((x) => x.type)) + " " + JSON.stringify(inner.map((x) => x.type)));
  const html = bytes(page).toString("utf8"), sf = (f) => sha(fs.readFileSync(path.join(DIR, "samples", f)));
  ok(/charset=utf-8/i.test(page.H["content-type"] || "") && page.H["content-transfer-encoding"] === "base64" && html.includes("<html") && html.includes("תלמיד לדוגמה") && html.includes("התשובות לשיעורי הבית"), "the page reads back whole, in Hebrew");
  ok(pics.length === 2 && pics.every((p, i) => p.type === "image/gif" && p.H["content-id"] === "<hand" + (i + 1) + "@outplay>" && /^inline/.test(p.H["content-disposition"] || "") && sha(bytes(p)) === sf("sample-hand-" + (i + 1) + ".gif"))
    && html.includes('src="cid:hand1@outplay"') && html.includes('src="cid:hand2@outplay"'), "both hand pictures sit inside the page, byte for byte, and the page shows them by their ids");
  ok(vids.length === 2 && vids.every((p, i) => p.type === "video/mp4" && /^attachment; filename="OUTPLAY-hand-[12]\.mp4"$/.test(p.H["content-disposition"] || "") && (p.H["content-disposition"] || "").includes("hand-" + (i + 1)) && sha(bytes(p)) === sf("sample-hand-" + (i + 1) + ".mp4")), "both videos are attached, byte for byte, with their names " + vids.map((p) => (p.H["content-disposition"] || "") + " " + bytes(p).length).join(" | "));
  const lp = lineProblems(g.data);
  ok(!lp.length, "every line fits SMTP and none starts with a dot " + lp.slice(0, 3).join(", "));
  ok(g.data.length < 25 * 1024 * 1024, "the whole mail is under Gmail's 25MB (" + Math.round(g.data.length / 1024) + "KB)");

  // the admin's test mail: a plain page, no parts
  const n0 = got.length;
  const t = await fetch(B + "/admin/mail", { method: "POST", headers: { Cookie: admin } });
  ok(t.status === 200, "the admin's test mail page answers");
  for (let i = 0; i < 40 && got.length === n0; i++) await sleep(100);
  const g2 = got[n0] || { data: "", to: [] }, m2 = parse(g2.data);
  ok(g2.to.join() === "<inbox@example.com>" && m2.type === "text/html" && bytes(m2).toString("utf8").includes("מייל בדיקה") && words(m2.H.subject) === "בדיקת מייל - OUTPLAY POKER LAB" && encWordsOk(m2.H.subject) && !lineProblems(g2.data).length, "the admin's test mail is one plain page that reads back " + m2.type);
  ok(!/TypeError|ReferenceError|mail failed/.test(log), "server log clean " + (log.match(/.*(TypeError|ReferenceError|mail failed).*/) || [""])[0].slice(0, 160));
  try { srv.kill("SIGKILL"); } catch {}
  smtp.close();
  console.log(fails ? `${fails} FAILED` : "ALL OK");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("ERR", e.stack || e); process.exit(1); });
