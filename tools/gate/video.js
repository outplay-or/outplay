// usage: node tools/gate/video.js <repo>  - table video (LiveKit): off without keys; with keys, a token only for someone in the room
const cp = require("child_process"), path = require("path"), fs = require("fs"), crypto = require("crypto");
const REPO = path.resolve(process.argv[2]), RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opvid-"));
let bad = 0; const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
function start(port, env) {
  const s = cp.spawn("node", ["server.js"], { cwd: REPO, env: Object.assign({}, process.env, { PORT: port, DATA_FILE: RUN + "/" + port + ".json", LICENSED: "", COACH_CODES: "" }, env), stdio: "ignore" });
  return new Promise((r) => setTimeout(() => r(s), 1500));
}
const post = (port, p, body, h) => fetch(`http://127.0.0.1:${port}${p}`, { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, h || {}), body: JSON.stringify(body) }).then(async (r) => ({ st: r.status, j: await r.json().catch(() => ({})) }));
(async () => {
  const HT = "h".repeat(24), CODE = "VIDT1";
  let s = await start(8231, {});
  try {
    const cfg = await fetch("http://127.0.0.1:8231/api/config").then((r) => r.json()).catch(() => ({}));
    ok(cfg.video === false, "config says video off without keys");
    const r = await post(8231, "/api/room/video", { code: CODE });
    ok(r.st === 503 && r.j.off, "video endpoint off without keys (" + r.st + ")");
    const lib = await fetch("http://127.0.0.1:8231/vendor/livekit-client.js"); ok(lib.status === 200, "client library served (" + lib.status + ")");
  } finally { s.kill(); }
  s = await start(8232, { LIVEKIT_URL: "wss://example.invalid", LIVEKIT_API_KEY: "k1", LIVEKIT_API_SECRET: "sekret" });
  try {
    const meta = { n: 3, seats: ["COACH", null, null] };
    const set = await post(8232, "/api/kv/set", { key: `room_${CODE}_meta`, value: JSON.stringify(meta) }, { "x-host-token": HT });
    ok(set.st === 200, "room created (" + set.st + " " + JSON.stringify(set.j).slice(0, 80) + ")");
    const no = await post(8232, "/api/room/video", { code: CODE });
    ok(no.st === 403, "no token for someone not in the room (" + no.st + ")");
    const fake = await post(8232, "/api/room/video", { code: CODE }, { "x-host-token": "x".repeat(24) });
    ok(fake.st === 403, "no token with a wrong host token (" + fake.st + ")");
    const yes = await post(8232, "/api/room/video", { code: CODE }, { "x-host-token": HT });
    ok(yes.st === 200 && yes.j.token && yes.j.seat === 0, "host gets a token for seat 0");
    if (yes.j.token) {
      const [h, b, sg] = yes.j.token.split(".");
      const want = crypto.createHmac("sha256", "sekret").update(h + "." + b).digest("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
      const body = JSON.parse(Buffer.from(b, "base64url").toString());
      ok(sg === want, "token signed with the secret");
      ok(body.video.room === "op_" + CODE && body.sub === "s0" && body.exp - body.nbf <= 4 * 3600 + 20, "token only for this room, seat s0, a few hours");
    }
    const none = await post(8232, "/api/room/video", { code: "NOPE1" }, { "x-host-token": HT });
    ok(none.st === 404, "unknown room (" + none.st + ")");
  } finally { s.kill(); }
  console.log(bad ? bad + " FAILED" : "ALL OK");
  process.exit(bad ? 1 : 0);
})();
