// test-only preload (node -r): answers Google sign-in and the mail service locally, so the funnel test needs no network.
// Google: a credential "tok:<sub>:<email>:<name>" is accepted for GOOGLE_CLIENT_ID. Mail: each mail is appended to MOCK_MAIL_LOG
// (or refused with 500 while <MOCK_MAIL_LOG>.fail exists).
const fs = require("fs");
const real = globalThis.fetch;
globalThis.fetch = async (u, o = {}) => {
  const s = String(u);
  if (s.startsWith("https://oauth2.googleapis.com/tokeninfo")) {
    const t = decodeURIComponent(s.split("id_token=")[1] || "").split(":");
    const body = t[0] === "tok" ? { aud: process.env.GOOGLE_CLIENT_ID, sub: t[1], email: t[2], email_verified: "true", given_name: t[3] || "", name: t[3] || "" } : { error: "invalid" };
    return new Response(JSON.stringify(body), { status: t[0] === "tok" ? 200 : 400, headers: { "Content-Type": "application/json" } });
  }
  if (s.startsWith("https://api.resend.com/")) {
    // while the file "<MOCK_MAIL_LOG>.fail" exists, the mail service refuses (a test turns it on and off)
    if (fs.existsSync(process.env.MOCK_MAIL_LOG + ".fail")) return new Response("busy", { status: 500 });
    try {
      const b = JSON.parse(o.body);
      // attachments: name, type, inline id, size in bytes (and the bytes' sha256, so a test can match a file)
      const att = (b.attachments || []).map((a) => { const buf = Buffer.from(String(a.content || ""), "base64"); return { f: a.filename, t: a.content_type, cid: a.content_id || null, n: buf.length, sha: require("crypto").createHash("sha256").update(buf).digest("hex") }; });
      fs.appendFileSync(process.env.MOCK_MAIL_LOG, JSON.stringify({ to: b.to[0], subject: b.subject, html: b.html, att }) + "\n");
    } catch {}
    return new Response(JSON.stringify({ id: "m" + Date.now() }), { status: 200, headers: { "Content-Type": "application/json" } });
  }
  if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(s)) return real(u, o);
  return new Response("blocked in test", { status: 503 });
};
