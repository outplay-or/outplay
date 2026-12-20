/* Sends a fixed HTML page with gzip and an ETag, so a repeat visit costs a 304 and a first visit a quarter
   of the bytes. The compressed copy is made once per page buffer and kept. */
const zlib = require("zlib"), crypto = require("crypto");
const cache = new WeakMap();
function packed(buf) {
  let c = cache.get(buf);
  if (!c) {
    c = { gz: zlib.gzipSync(buf, { level: 9 }), tag: '"' + crypto.createHash("sha1").update(buf).digest("base64").slice(0, 20) + '"' };
    cache.set(buf, c);
  }
  return c;
}
module.exports = function sendPage(req, res, buf, headers) {
  const c = packed(buf);
  const h = Object.assign({}, headers, { ETag: c.tag, Vary: "Accept-Encoding" });
  if (String(req.headers["if-none-match"] || "") === c.tag) { res.writeHead(304, h); res.end(); return; }
  if (/\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) {
    h["Content-Encoding"] = "gzip"; h["Content-Length"] = c.gz.length; res.writeHead(200, h); res.end(c.gz); return;
  }
  h["Content-Length"] = buf.length; res.writeHead(200, h); res.end(buf);
};
