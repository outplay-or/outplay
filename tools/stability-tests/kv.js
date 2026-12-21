// P0-2: KV takes only room keys + the tiny connection test; per-room budget. usage: node kv.js <repo>
const cp = require("child_process"), fs = require("fs"), path = require("path");
const DIR = process.argv[2], PORT = 8082;
const RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "op-st-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "acc.json") }), stdio: "ignore" });
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const B = `http://127.0.0.1:${PORT}`, HT = "h".repeat(24);
const set = (key, value, h = {}) => fetch(B + "/api/kv/set", { method: "POST", headers: Object.assign({ "content-type": "application/json" }, h), body: JSON.stringify({ key, value }) }).then(async (r) => ({ s: r.status, j: await r.json().catch(() => ({})) }));
(async () => {
  for (let i = 0; i < 50; i++) { try { await fetch(B + "/api/config"); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  ok((await set("junk_" + Date.now(), "x".repeat(1000))).s === 400, "unknown key refused");
  ok((await set("room_ABCD_whatever", "x")).s === 400, "unknown room suffix refused");
  const k = "diag_" + Date.now(); ok((await set(k, "ping")).s === 200, "connection test key works");
  ok((await fetch(B + "/api/kv/get?key=" + k).then((r) => r.json())).value === "ping", "connection test reads back");
  ok((await set("diag_" + Date.now(), "x".repeat(1000))).s === 400, "connection test value is tiny only");
  // open a room (no license locally) and fill it
  const meta = JSON.stringify({ n: 6, seats: ["Host", null, null, null, null, null] });
  ok((await set("room_ABCD_meta", meta, { "x-host-token": HT })).s === 200, "room opened");
  let last = 0, n = 0; const big = "y".repeat(2_400_000);
  for (let i = 0; i < 9; i++) { const r = await set(`room_ABCD_hist_s${i}`, big, { "x-host-token": HT }); last = r.s; if (r.s === 200) n++; else break; }
  ok(last === 507 && n >= 5 && n <= 7, `per-room budget stops the fill (${n} x 2.4M stored, then ${last})`);
  ok((await set("room_ABCD_state", "{}", { "x-host-token": HT })).s === 200, "small writes still go through");
  srv.kill(); console.log(fails ? `${fails} FAILED` : "ALL OK"); process.exit(fails ? 1 : 0);
})();
