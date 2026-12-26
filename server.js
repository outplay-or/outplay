"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

/* =====================================================================
   OUTPLAY server
   - tiny in-memory KV used by the rooms (host browser = game engine)
   - per-room access control: host token, per-seat tokens (no impersonation,
     joiners cannot read other players' cards or write the table state)
   - rejoin flow (coach approval for a seat taken from a new device)
   - optional coach licensing: set env COACH_CODES="CODE1:Coach Name,CODE2:Other"
     When set, only holders of a code can open the app / create rooms. Players
     join with a room code (cookie issued after the room is verified).
   ===================================================================== */

const PORT = process.env.PORT || 8080;
const SECRET = process.env.SECRET || crypto.randomBytes(32).toString("hex");
const COACHES = new Map(); // code -> name
String(process.env.COACH_CODES || "").split(",").map((s) => s.trim()).filter(Boolean).forEach((x) => {
  const i = x.indexOf(":");
  const code = (i < 0 ? x : x.slice(0, i)).trim().toUpperCase();
  COACHES.set(code, i < 0 ? code : x.slice(i + 1).trim());
});
const LICENSED = COACHES.size > 0 || !!process.env.ADMIN_PASSWORD;
const MAX_ROOMS_PER_COACH = +process.env.MAX_ROOMS_PER_COACH || 5;

/* ---------- coach accounts (username + password, created only by the admin) ----------
   Storage: Upstash Redis (UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) so accounts survive
   restarts on free hosting; falls back to a local JSON file (DATA_FILE) otherwise.
   Admin: set ADMIN_PASSWORD; open /admin. */
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || "").trim().replace(/^["']+|["']+$/g, "");
const cleanEnv = (v) => String(v || "").trim().replace(/^["']+|["']+$/g, "").trim();
const UP_URL = cleanEnv(process.env.UPSTASH_REDIS_REST_URL).replace(/\/$/, ""), UP_TOK = cleanEnv(process.env.UPSTASH_REDIS_REST_TOKEN);
// one value from Upstash: null only when the key is not there. A network or Upstash error is tried 3 times and then thrown,
// so a failed read is never taken for "no data" (the next save would then write the empty data over the real data).
async function upGet(key) {
  let err = null;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(UP_URL, { method: "POST", signal: AbortSignal.timeout(8000), headers: { Authorization: "Bearer " + UP_TOK }, body: JSON.stringify(["GET", key]) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || j.error) throw new Error((j && j.error) || "upstash HTTP " + r.status);
      return j.result == null ? null : j.result;
    } catch (e) { err = e; if (i < 2) await new Promise((ok) => setTimeout(ok, 500 * (i + 1) * (i + 1))); }
  }
  throw err;
}
// a load the server cannot start without: tried again until it works. Nothing is served meanwhile (the server listens only after it),
// so during a deploy the old server keeps running, and nothing can be saved over the real data.
async function loadUntilOk(name, fn) {
  for (let i = 0; ; i++) {
    try { await fn(); if (i) console.log(name + " loaded after " + (i + 1) + " tries"); return; }
    catch (e) { console.error(name + " load failed (try " + (i + 1) + "), trying again:", e.message); await new Promise((ok) => setTimeout(ok, Math.min(30000, 2000 * (i + 1)))); }
  }
}
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "accounts.json");
const ACCOUNTS_ON = !!ADMIN_PASSWORD;
// coach accounts made before the display name was asked for: the full name students see (only while the name is still the username)
const NAME_FIX = { zadok: "דניאל צדוק", nezer: "אור נצר", ben: "בן חג׳ג׳", rami: "רמי בכר" };
let ACCTS = {}; // username -> { user, name, salt, hash, expires(ms, 0 = none), maxRooms, disabled, created }
async function dbLoad() {
  // Upstash: a failed read throws (loadUntilOk tries again), never an empty list of coaches
  if (UP_URL) { const v = await upGet("outplay_accounts"); ACCTS = v ? JSON.parse(v) : {}; return; }
  try { if (fs.existsSync(DATA_FILE)) ACCTS = JSON.parse(fs.readFileSync(DATA_FILE, "utf8") || "{}"); } catch (e) { console.error("accounts load failed:", e.message); }
}
async function dbSave() {
  const v = JSON.stringify(ACCTS);
  if (UP_URL) {
    const r = await fetch(UP_URL, { method: "POST", headers: { Authorization: "Bearer " + UP_TOK }, body: JSON.stringify(["SET", "outplay_accounts", v]) });
    const d = await r.json(); if (!d || d.error) throw new Error((d && d.error) || "db write failed");
  } else fs.writeFileSync(DATA_FILE, v);
}
// started on the next tick: the loaders use PLAYERS and other state declared further down this file
const READY = ACCOUNTS_ON ? Promise.resolve().then(() => Promise.all([loadUntilOk("accounts", dbLoad), loadUntilOk("players", playersLoad)])).then(async () => { let ch = false; for (const a of Object.values(ACCTS)) if (ensureRoomCode(a)) ch = true; for (const a of Object.values(ACCTS)) { const n = NAME_FIX[String(a.user || "").toLowerCase()]; if (n && (!a.name || String(a.name).trim().toLowerCase() === String(a.user).toLowerCase())) { a.name = n; ch = true; } } if (ch) { try { await dbSave(); } catch {} } }) : Promise.resolve();
// async, so many logins at once do not freeze the server (audit P1-2)
function hashPw(pw, salt) { return new Promise((ok, no) => crypto.scrypt(String(pw), salt, 32, (e, k) => (e ? no(e) : ok(k.toString("base64url"))))); }
function normUser(u) { return String(u || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 32); }
function acctActive(a) { return !!a && !a.disabled && (!a.expires || a.expires > Date.now()); }
function acctStatus(a) { return a.disabled ? "נעצר" : (a.expires && a.expires <= Date.now() ? "פג תוקף" : "פעיל"); }

/* ---------- students (username/password or Google) ---------- */
function playersFile() { return path.join(path.dirname(DATA_FILE), "players.json"); }
let PLAYERS = {}; // user -> { user, name, salt, hash, google, avV, created, last, disabled, stats:{base,sessions} }
let playersTimer = null;
async function playersLoad() {
  // Upstash: a failed read throws (loadUntilOk tries again), never an empty list of students
  if (UP_URL) { const v = await upGet("outplay_players"); PLAYERS = v ? JSON.parse(v) : {}; return; }
  try { if (fs.existsSync(playersFile())) PLAYERS = JSON.parse(fs.readFileSync(playersFile(), "utf8") || "{}"); } catch (e) { console.error("players load failed:", e.message); }
}
function playersSaveSoon() {
  if (playersTimer) return;
  playersTimer = setTimeout(async () => {
    playersTimer = null; const v = JSON.stringify(PLAYERS);
    try { if (UP_URL) await fetch(UP_URL, { method: "POST", headers: { Authorization: "Bearer " + UP_TOK }, body: JSON.stringify(["SET", "outplay_players", v]) }); else fs.writeFileSync(playersFile(), v); }
    catch (e) { console.error("players save failed:", e.message); }
  }, 1500);
}
async function playersSaveNow() { if (playersTimer) { clearTimeout(playersTimer); playersTimer = null; } const v = JSON.stringify(PLAYERS); if (UP_URL) { const r = await fetch(UP_URL, { method: "POST", headers: { Authorization: "Bearer " + UP_TOK }, body: JSON.stringify(["SET", "outplay_players", v]) }); const d = await r.json(); if (!d || d.error) throw new Error((d && d.error) || "db write failed"); } else fs.writeFileSync(playersFile(), v); }
const SUMMARY_WEBHOOK_URL = String(process.env.SUMMARY_WEBHOOK_URL || "").trim();
const SUMMARY_WEBHOOK_SECRET = String(process.env.SUMMARY_WEBHOOK_SECRET || "").trim();
const EXPORT_TOKEN = String(process.env.EXPORT_TOKEN || "").trim();
async function postWebhook(payload) {
  if (!SUMMARY_WEBHOOK_URL) return false;
  const body = JSON.stringify(payload), sig = crypto.createHmac("sha256", SUMMARY_WEBHOOK_SECRET || "none").update(body).digest("hex");
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(SUMMARY_WEBHOOK_URL, { method: "POST", headers: { "Content-Type": "application/json", "X-Outplay-Signature": "sha256=" + sig, "X-Outplay-Event": payload.event }, body, signal: AbortSignal.timeout(8000) });
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  return false;
}
const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || "").trim();
const GOOGLE_ONLY = !!GOOGLE_CLIENT_ID && process.env.GOOGLE_ONLY !== "0"; // students must sign in with Google so the data and the e-mail summary are tied to a real address
const ROOM_ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function genRoomCode() { let c = ""; for (let i = 0; i < 5; i++) c += ROOM_ALPHA[crypto.randomInt(ROOM_ALPHA.length)]; return c; }
function usedRoomCode(c) { return rooms.has(c) || Object.values(ACCTS).some((a) => a.roomCode === c); }
function ensureRoomCode(a) { if (!a.roomCode) { let c; do c = genRoomCode(); while (usedRoomCode(c)); a.roomCode = c; return true; } return false; }
const normCode = (c) => String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);


function statsPersonal(pl, excludeSid) {
  const out = {}; const st = pl.stats || {};
  statAdd(out, st.base || {});
  for (const [sid, sv] of Object.entries(st.sessions || {})) if (sid !== excludeSid) statAdd(out, sv.stats || {});
  return out;
}
/* ---------- cumulative player stats (per coach account, by player name) ---------- */
const STATS = new Map(); // owner -> { base:{}, sessions:{sid:{stats,ts}} }
const STATS_FILE = (o) => path.join(path.dirname(DATA_FILE), "stats_" + o.replace(/[^a-z0-9_-]/gi, "_") + ".json");
async function statsLoad(owner) {
  if (STATS.has(owner)) return STATS.get(owner);
  let d = null;
  // Upstash: a failed read throws (the request fails, and nothing is kept or saved); only a missing key starts empty
  if (UP_URL) { const v = await upGet("outplay_stats:" + owner); try { d = v ? JSON.parse(v) : null; } catch (e) { console.error("stats load failed:", e.message); throw e; } }
  else try { if (fs.existsSync(STATS_FILE(owner))) d = JSON.parse(fs.readFileSync(STATS_FILE(owner), "utf8")); } catch (e) { console.error("stats load failed:", e.message); }
  if (!d || typeof d !== "object") d = { base: {}, sessions: {} };
  d.base = d.base || {}; d.sessions = d.sessions || {};
  STATS.set(owner, d); return d;
}
const statsTimers = new Map();
function statsSaveSoon(owner) {
  if (statsTimers.has(owner)) return;
  statsTimers.set(owner, setTimeout(async () => {
    statsTimers.delete(owner);
    const v = JSON.stringify(STATS.get(owner));
    try {
      if (UP_URL) await fetch(UP_URL, { method: "POST", headers: { Authorization: "Bearer " + UP_TOK }, body: JSON.stringify(["SET", "outplay_stats:" + owner, v]) });
      else fs.writeFileSync(STATS_FILE(owner), v);
    } catch (e) { console.error("stats save failed:", e.message); }
  }, 3000));
}
function statAdd(into, st) { for (const k of Object.keys(st || {})) { if (typeof st[k] === "number") into[k] = (into[k] || 0) + st[k]; } }
function statsMerge(d, excludeSid) {
  const out = {};
  const put = (m) => { for (const [nm, st] of Object.entries(m || {})) { const key = String(nm).trim().toLowerCase(); if (!key) continue; out[key] = out[key] || {}; statAdd(out[key], st); } };
  put(d.base);
  for (const [sid, s] of Object.entries(d.sessions)) if (sid !== excludeSid) put(s.stats);
  return out;
}
function statsFold(d) {
  const ids = Object.keys(d.sessions).sort((a, b) => d.sessions[a].ts - d.sessions[b].ts);
  while (ids.length > 25) {
    const id = ids.shift(), m = d.sessions[id].stats || {};
    for (const [nm, st] of Object.entries(m)) { const key = String(nm).trim().toLowerCase(); if (!key) continue; d.base[key] = d.base[key] || {}; statAdd(d.base[key], st); }
    delete d.sessions[id];
  }
}


/* ---------- practice archive (per coach account): sessions + hand histories, kept across days ---------- */
const ARCH_DIR = path.join(path.dirname(DATA_FILE), "archive");
const safeKey = (k) => String(k).replace(/[^a-zA-Z0-9_:.-]/g, "_");
async function rGet(key) {
  try {
    if (UP_URL) return (await upGet(key)) || null;
    const f = path.join(ARCH_DIR, safeKey(key) + ".json"); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
  } catch (e) { console.error("archive get failed:", e.message); return null; }
}
// for a read that is followed by a write: a failed read throws instead of looking like "nothing saved yet"
async function rGetStrict(key) {
  if (UP_URL) return (await upGet(key)) || null;
  const f = path.join(ARCH_DIR, safeKey(key) + ".json"); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
}
async function rSet(key, val) {
  if (UP_URL) { const r = await fetch(UP_URL, { method: "POST", headers: { Authorization: "Bearer " + UP_TOK }, body: JSON.stringify(["SET", key, val]) }); const j = await r.json(); if (!j || j.error) throw new Error((j && j.error) || "write failed"); return; }
  fs.mkdirSync(ARCH_DIR, { recursive: true }); fs.writeFileSync(path.join(ARCH_DIR, safeKey(key) + ".json"), val);
}
async function rDel(key) {
  try { if (UP_URL) await fetch(UP_URL, { method: "POST", headers: { Authorization: "Bearer " + UP_TOK }, body: JSON.stringify(["DEL", key]) }); else { const f = path.join(ARCH_DIR, safeKey(key) + ".json"); if (fs.existsSync(f)) fs.unlinkSync(f); } } catch (e) {}
}
/* ---------- games against the bots: a short summary of each game per player (numbers and leak names, never the hands) ---------- */
const BG_MAX = 30, BG_ST = ["vpip", "pfr", "tb", "f3", "st", "bbs", "cb", "fcb", "lp"], BG_POS = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "MP", "CO", "BTN", "SB", "BB"];
function bgClean(b) {
  const int = (v, lo, hi) => { v = Math.round(+v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : lo; };
  const bb1 = (v) => Math.round(Math.max(0, Math.min(1e6, +v || 0)) * 10) / 10;
  const sid = String((b && b.sid) || "").replace(/[^\w:-]/g, "").slice(0, 40), hands = int(b && b.hands, 0, 5000);
  if (!sid || hands < 1) return null;
  const n = int(b.n, 0, 50000);
  const g = { sid, ts: Date.now(), hands, n, sc: b.sc == null || b.sc === "" ? null : int(b.sc, 0, 100), mis: Math.min(n, int(b.mis, 0, 50000)), bb: bb1(b.bb), lv: b.lv === "std" ? "std" : "pro", cash: b.cash ? 1 : 0 };
  g.lk = (Array.isArray(b.lk) ? b.lk : []).slice(0, 10).map((l) => ({ k: String((l && l.k) || "").replace(/[^\w]/g, "").slice(0, 30), he: String((l && l.he) || "").replace(/[<>"'`\\]/g, "").slice(0, 60), bad: int(l && l.bad, 0, 50000), n: int(l && l.n, 0, 50000) })).filter((l) => l.k).slice(0, 3);
  g.st = {}; for (const k of BG_ST) { const v = b.st && b.st[k]; if (Array.isArray(v)) { const den = int(v[1], 0, 5000); g.st[k] = [Math.min(den, int(v[0], 0, 5000)), den]; } }
  if (b.wp && BG_POS.includes(b.wp.pos)) g.wp = { pos: b.wp.pos, bb: bb1(b.wp.bb) };
  return g;
}
async function bgList(user) { let a = []; try { const v = await rGet("outplay_bg:" + user); a = v ? JSON.parse(v) : []; } catch {} return Array.isArray(a) ? a : []; }
// one game is saved again as it goes (by its id); a failed read never writes a shorter list over the saved one
function bgAdd(user, g) {
  return archLock("bg:" + user, async () => {
    const v = await rGetStrict("outplay_bg:" + user); let a = []; try { a = v ? JSON.parse(v) : []; } catch {} if (!Array.isArray(a)) a = [];
    a = [g].concat(a.filter((x) => x && x.sid !== g.sid)).sort((x, y) => y.ts - x.ts).slice(0, BG_MAX);
    await rSet("outplay_bg:" + user, JSON.stringify(a)); return a.length;
  });
}
const archQueue = new Map(); // serialize writes per owner
function archLock(owner, fn) { const prev = archQueue.get(owner) || Promise.resolve(); const next = prev.then(fn, fn); archQueue.set(owner, next.catch(() => {})); return next; }
// strict (before a write): a failed read throws, so the index is never written over with a shorter one
async function archIndex(owner, strict) { let v = null; if (strict) v = await rGetStrict("outplay_arch_idx:" + owner); else v = await rGet("outplay_arch_idx:" + owner); let a = []; try { a = v ? JSON.parse(v) : []; } catch {} return Array.isArray(a) ? a : []; }

const store = new Map();
const createdAt = new Map();
const rooms = new Map(); // code -> { hostToken, coach, seatTokens:[], reqs:{}, created }
const VIDC = new Map(); // video route: the last 3 joined videos, 10 minutes
setInterval(() => { for (const [k, v] of VIDC) if (Date.now() - v.t > 600000) VIDC.delete(k); }, 60000).unref();

setInterval(() => {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  for (const [k, t] of createdAt) if (t < cutoff && !rooms.has((/^room_([A-Z0-9]{4,8})_/.exec(k) || [])[1])) { store.delete(k); createdAt.delete(k); kvVer.delete(k); }
  for (const [c, r] of rooms) { const idle = Date.now() - (r.touched || r.created); let ended = false; try { ended = !!JSON.parse(store.get(`room_${c}_meta`) || "{}").ended; } catch {} if (idle > 24 * 3600 * 1000 || (ended && idle > 2 * 3600 * 1000)) { rooms.delete(c); snapDirty.add(c); dropRoomKeys(c); } }
}, 5 * 60 * 1000);
function dropRoomKeys(c) { const pre = "room_" + c + "_"; for (const k of [...store.keys()]) if (k.startsWith(pre)) { store.delete(k); createdAt.delete(k); kvVer.delete(k); } }
// memory budget for the shared store (chars; Hebrew can take 2 bytes each): the whole store and one room
const STORE_MAX = 120_000_000, ROOM_MAX = 15_000_000;
function storeChars(pre) { let n = 0; for (const [k, v] of store) if (!pre || k.startsWith(pre)) n += k.length + (typeof v === "string" ? v.length : 0); return n; }
function overBudget(key, newLen) {
  const old = store.has(key) ? String(store.get(key)).length : 0, add = newLen - old; if (add <= 0) return false;
  const rm = /^(room_[A-Z0-9]{4,8}_)/.exec(key);
  return storeChars() + add > STORE_MAX || (rm && storeChars(rm[1]) + add > ROOM_MAX);
}


/* ---------- live rooms survive a restart: per-room snapshot to the archive store (Upstash or file) ---------- */
const snapDirty = new Set();
function snapMark(key) { const m = /^room_([A-Z0-9]{4,8})_/.exec(String(key)); if (m) snapDirty.add(m[1]); }
// the summary that waits for a coach who vanished: sent 20 idle minutes after the last checkpoint (re-armed after a restart)
function armPending(code, room) {
  if (room.pendT) clearTimeout(room.pendT);
  if (!room.pending || !room.pendMail) { room.pendT = null; return; }
  const due = Math.max(1000, (room.pendMail.at || Date.now()) + 20 * 60 * 1000 - Date.now());
  room.pendT = setTimeout(() => { const pl = room.pending, pm = room.pendMail || {}; room.pending = null; room.pendT = null; room.pendMail = null; if (pl) { postWebhook(pl).then((ok) => { if (!ok) console.log("webhook failed for", code); }); for (const t of pm.toks || []) scheduleMail("sum:" + t, [t], pm.base || "", 1000); }
    if (room.pendHw) { const hs = room.pendHw; room.pendHw = null; try { lab.sessionHw(hs); } catch (e) { console.error("session homework", e.message); } } }, due);
  if (room.pendT.unref) room.pendT.unref();
}
const roomJSON = (r) => JSON.parse(JSON.stringify(r, (k, v) => (k === "pendT" || k === "hostAt" ? undefined : v)));
function roomSnap(code) {
  const r = rooms.get(code); if (!r) return null;
  const pre = `room_${code}_`, kv = {};
  for (const [k, v] of store) if (k.startsWith(pre) && !/_hist_s\d+$/.test(k)) kv[k] = [v, createdAt.get(k) || Date.now()];
  return JSON.stringify({ v: 1, ts: Date.now(), room: roomJSON(r), kv });
}
async function snapFlush() {
  if (!snapDirty.size) return;
  const codes = [...snapDirty]; snapDirty.clear();
  for (const c of codes) {
    await new Promise((r) => setImmediate(r)); // let waiting requests run between rooms
    try { const v = roomSnap(c); if (v) await rSet("outplay_room_snap:" + c, v); else await rDel("outplay_room_snap:" + c); }
    catch (e) { snapDirty.add(c); console.error("room snapshot failed:", e.message); }
  }
  try { await rSet("outplay_room_snap_idx", JSON.stringify([...rooms.keys()])); } catch (e) { console.error("room snapshot index failed:", e.message); }
}
// error log: the last 200 errors from the server and from the table screens, kept for the admin center (no names, no cards)
const ERRLOG = [], ERRLOG_KEY = "outplay_errlog";
let errSaveT = null;
function logErr(src, msg, where) {
  const m = String(msg || "").replace(/\s+/g, " ").slice(0, 300); if (!m) return;
  const w = String(where || "").replace(/\s+/g, " ").slice(0, 160), last = ERRLOG[ERRLOG.length - 1], t = Date.now();
  if (last && last.src === src && last.msg === m && last.where === w && t - last.ts < 600000) { last.n++; last.ts = t; }
  else { ERRLOG.push({ ts: t, src, msg: m, where: w, n: 1 }); if (ERRLOG.length > 200) ERRLOG.splice(0, ERRLOG.length - 200); }
  if (!errSaveT) errSaveT = setTimeout(() => { errSaveT = null; try { rSet(ERRLOG_KEY, JSON.stringify(ERRLOG)).catch(() => {}); } catch {} }, 5000);
}
// last resort: log the cause where Render shows it and save the live rooms before the restart
process.on("unhandledRejection", (e) => { console.error("unhandledRejection", e); try { logErr("server", (e && e.message) || e, (e && e.stack || "").split("\n")[1] || ""); } catch {} });
process.on("uncaughtException", (e) => {
  console.error("uncaughtException", e);
  try { logErr("server", "crash: " + ((e && e.message) || e), (e && e.stack || "").split("\n")[1] || ""); if (errSaveT) { clearTimeout(errSaveT); errSaveT = null; } rSet(ERRLOG_KEY, JSON.stringify(ERRLOG)).catch(() => {}); } catch {}
  try { for (const c of rooms.keys()) snapDirty.add(c); } catch {}
  setTimeout(() => process.exit(1), 5000).unref();
  snapFlush().catch(() => {}).finally(() => process.exit(1));
});
async function snapRestore() {
  try {
    const idx = JSON.parse((await rGet("outplay_room_snap_idx")) || "[]"); let n = 0;
    for (const c of Array.isArray(idx) ? idx : []) {
      if (!/^[A-Z0-9]{4,8}$/.test(c) || rooms.has(c)) continue;
      const raw = await rGet("outplay_room_snap:" + c); if (!raw) continue;
      let d; try { d = JSON.parse(raw); } catch { continue; }
      if (!d || !d.room || Date.now() - (d.ts || 0) > 24 * 3600 * 1000) continue;
      rooms.set(c, d.room); restoredTok.set(c, tokSig(d.room)); armPending(c, d.room);
      for (const [k, [v, t]] of Object.entries(d.kv || {})) if (!store.has(k)) { store.set(k, v); createdAt.set(k, t); kvVer.set(k, VER_BASE); }
      n++;
    }
    if (n) console.log("restored " + n + " live room(s) after restart");
  } catch (e) { console.error("room restore failed:", e.message); }
}
setInterval(() => { snapFlush().catch(() => {}); }, 30 * 1000);
/* Deploy handover. Render starts the new server, moves the traffic to it, and only then stops the old one. So the new
   server restores snapshots that can be up to 30 s old, and the old one may still take a seat or an action meanwhile.
   On SIGTERM the old server writes a final copy of every live room; for 5 minutes after start the new server looks
   for it and merges what it has not changed itself: keys it did not write, seat tokens it did not issue, queued
   actions it has not seen, rooms it does not have. */
const BOOT = crypto.randomBytes(6).toString("hex"), BOOT_TS = Date.now(), VER_BASE = Math.floor(BOOT_TS / 1000) % 1e9;
const restoredTok = new Map(); // code -> token signature at restore
const seatFreed = new Set(); // "code:seat" freed by the host on this server (not to be refilled from the old server)
function tokSig(r) { return JSON.stringify([r.hostToken || null, r.seatTokens || []]); }
async function snapFinal() {
  const codes = [...rooms.keys()];
  for (const c of codes) { try { const v = roomSnap(c); if (v) await rSet("outplay_room_final:" + c, v); } catch (e) { console.error("final snapshot failed:", e.message); } }
  await rSet("outplay_room_snap_final", JSON.stringify({ boot: BOOT, ts: Date.now(), codes }));
}
function mergeFinal(c, d) {
  const mine = rooms.get(c);
  if (!mine) { rooms.set(c, d.room); armPending(c, d.room); for (const [k, [v, t]] of Object.entries(d.kv || {})) { store.set(k, v); createdAt.set(k, t); kvVer.set(k, VER_BASE); snapMark(k); } return "added"; }
  // seat tokens: take the old server's where this server has not issued a new one
  const was = JSON.parse(restoredTok.get(c) || tokSig({})), r = d.room;
  if (r.hostToken && mine.hostToken === was[0]) mine.hostToken = r.hostToken;
  mine.seatTokens = mine.seatTokens || [];
  (r.seatTokens || []).forEach((t, i) => { if (t && (mine.seatTokens[i] || null) === (was[1][i] || null)) mine.seatTokens[i] = t; });
  mine.reqs = Object.assign({}, r.reqs || {}, mine.reqs || {});
  if (r.pending && r.pendMail && !mine.pending && !mine.summarized) { mine.pending = r.pending; mine.pendMail = r.pendMail; armPending(c, mine); }
  for (const [k, [v, t]] of Object.entries(d.kv || {})) {
    if (/_queue$/.test(k)) { // actions sent to the old server that its host did not drain
      let a = [], b = []; try { a = JSON.parse(store.get(k) || "[]"); b = JSON.parse(v || "[]"); } catch {}
      const add = (Array.isArray(b) ? b : []).filter((it) => it && it.id != null && !qSeen.has(String(it.id)) && !a.some((x) => x && x.id === it.id));
      if (add.length) { add.forEach(seenId); store.set(k, JSON.stringify(a.concat(add))); kvBump(k); }
      continue;
    }
    if (/_meta$/.test(k) && kvLocal.has(k)) { // both servers changed the room: keep this one's, add the seats taken on the old one
      let a = null, b = null; try { a = JSON.parse(store.get(k)); b = JSON.parse(v); } catch {}
      if (!a || !b || !Array.isArray(a.seats) || !Array.isArray(b.seats)) continue;
      let ch = false;
      b.seats.forEach((nm, i) => { if (i > 0 && nm && !a.seats[i] && !seatFreed.has(c + ":" + i) && !a.seats.some((x) => x && x.toLowerCase() === String(nm).toLowerCase())) { a.seats[i] = nm; a.uids = a.uids || []; a.avs = a.avs || []; a.uids[i] = (b.uids || [])[i] || null; a.avs[i] = (b.avs || [])[i] || null; ch = true; } });
      if (b.ended && !a.ended) { a.ended = true; ch = true; }
      if (ch) { store.set(k, JSON.stringify(a)); kvBump(k); }
      continue;
    }
    if (kvLocal.has(k) || store.get(k) === v) continue;
    store.set(k, v); createdAt.set(k, t); kvBump(k); kvLocal.delete(k);
  }
  snapDirty.add(c); return "merged";
}
async function handoverCheck() {
  let f = null; try { f = JSON.parse((await rGet("outplay_room_snap_final")) || "null"); } catch {}
  if (!f || f.boot === BOOT || !(f.ts > BOOT_TS)) return false;
  let n = 0;
  for (const c of Array.isArray(f.codes) ? f.codes : []) {
    if (!/^[A-Z0-9]{4,8}$/.test(c)) continue;
    let d = null; try { d = JSON.parse((await rGet("outplay_room_final:" + c)) || "null"); } catch {}
    if (d && d.room && d.ts >= f.ts - 60000) { mergeFinal(c, d); n++; }
  }
  console.log("deploy handover: merged " + n + " room(s) from the previous server");
  return true;
}
{ const until = BOOT_TS + 5 * 60 * 1000; const tick = () => { if (Date.now() > until) return; handoverCheck().then((done) => { if (!done) setTimeout(tick, 1000).unref(); }).catch(() => setTimeout(tick, 1000).unref()); }; setTimeout(tick, 1000).unref(); }
let snapExiting = false;
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { if (snapExiting) return; snapExiting = true; for (const c of rooms.keys()) snapDirty.add(c); const t = setTimeout(() => process.exit(0), 8000); Promise.all([snapFlush().then(() => snapFinal()).catch((e) => console.error("final snapshot failed:", e.message)), MQ.flush()]).finally(() => { clearTimeout(t); process.exit(0); }); });

const INDEX_HTML = fs.readFileSync(path.join(__dirname, "index.html"));
const ADMIN_CRM_JS = (() => { try { return fs.readFileSync(path.join(__dirname, "admin-crm.js"), "utf8"); } catch (e) { console.error("admin-crm.js not loaded:", e.message); return ""; } })();
const sendPage = require("./static-send");
const TP = require("./topics.js"); // the coaching topics and their homework spots (content/homework.json)
/* ---------- table video (LiveKit): on only when the three settings exist ---------- */
const LIVEKIT_URL = process.env.LIVEKIT_URL || "", LIVEKIT_KEY = process.env.LIVEKIT_API_KEY || "", LIVEKIT_SECRET = process.env.LIVEKIT_API_SECRET || "";
const VIDEO_ON = !!(LIVEKIT_URL && LIVEKIT_KEY && LIVEKIT_SECRET);
let LK_JS = null; try { LK_JS = fs.readFileSync(path.join(__dirname, "vendor", "livekit-client.umd.js")); } catch (e) {}
const b64u = (b) => Buffer.from(b).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
// a LiveKit access token (JWT, HS256): this person may join this room's video only, for a few hours
function lkToken(identity, name, roomName) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(JSON.stringify({ iss: LIVEKIT_KEY, sub: identity, name, nbf: now - 10, exp: now + 4 * 3600, video: { room: roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false } }));
  const sig = b64u(crypto.createHmac("sha256", LIVEKIT_SECRET).update(head + "." + body).digest());
  return head + "." + body + "." + sig;
}

/* ---------- helpers ---------- */
function sendJSON(res, status, obj, extra) {
  res.writeHead(status, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  }, extra || {}));
  res.end(JSON.stringify(obj));
}
function readBody(req, max) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > (max || 3_000_000)) { req.destroy(); reject(new Error("body too large")); return; } chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
async function jsonBody(req, res, max) {
  let body;
  try { body = JSON.parse(await readBody(req, max)); } catch { sendJSON(res, 400, { ok: false, error: "bad json" }); return null; }
  return body || {};
}
const tokEq = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && a.length > 0 && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const newToken = () => crypto.randomBytes(18).toString("base64url");
const clientIp = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();

// naive rate limit for guesses: max N per window per ip+bucket

/* long-poll support: per-key version counter + waiters */
const kvVer = new Map(), kvWait = new Map();
const kvLocal = new Set(), qSeen = new Set(); // keys written and queue items seen by THIS server since it started (deploy handover)
const seenId = (it) => { if (it && it.id != null) { qSeen.add(String(it.id)); if (qSeen.size > 20000) qSeen.delete(qSeen.values().next().value); } };
function kvBump(key) { snapMark(key); kvLocal.add(key); kvVer.set(key, (kvVer.get(key) || 0) + 1); const w = kvWait.get(key); if (w) { kvWait.delete(key); for (const f of w) f(); } }
function kvWaitFor(key, ms) {
  return new Promise((resolve) => {
    let t; const f = () => { clearTimeout(t); const w = kvWait.get(key); if (w) w.delete(f); resolve(); };
    t = setTimeout(f, ms);
    let w = kvWait.get(key); if (!w) kvWait.set(key, (w = new Set())); w.add(f);
  });
}
// what a student's table is told with its state: the room was closed (and whether this student has a summary, and gets it by mail), or the coach's page stopped answering
const HOST_AWAY_MS = 12000;
function roomEnd(code, seat) {
  let m = null; try { m = JSON.parse(store.get(`room_${code}_meta`) || "null"); } catch {}
  if (!m || !m.ended) return null;
  const r = rooms.get(code), u = /^p:(.+)$/.exec(String((m.uids || [])[seat] || "")), s = r && r.sumRes && u ? (r.sumRes.list || []).find((x) => x.user === u[1]) : null;
  return { sum: !!s, mail: !!(s && s.email && r.sumRes.mail) };
}
const hostAway = (r) => !!r && Date.now() - (r.hostAt || (r.hostAt = Date.now())) > HOST_AWAY_MS;
// the coach's page is heard. If the students were told that it is away, every table gets an answer now, also one that is just between two requests
function hostSeen(code, r) {
  const back = hostAway(r); r.hostAt = Date.now(); if (!back) return;
  for (let i = 0; i < 10; i++) { const k = `room_${code}_state_s${i}`, mine = kvLocal.has(k); if (store.has(k) || kvWait.has(k)) { kvBump(k); if (!mine) kvLocal.delete(k); } } // nothing was written here
}
const hits = new Map();
function limited(req, bucket, max, windowMs) {
  const k = bucket + "|" + clientIp(req), now = Date.now();
  const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
  arr.push(now); hits.set(k, arr);
  return arr.length > max;
}
setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.some((t) => now - t < 120000)) hits.delete(k); }, 60000);
// failed logins: counted per account and per IP for 15 minutes; a correct password clears the account's count
const FAIL_MS = 15 * 60000, FAIL_ACCT = 5, FAIL_IP = 15, fails = new Map();
const failN = (k) => { const now = Date.now(), a = (fails.get(k) || []).filter((t) => now - t < FAIL_MS); if (a.length) fails.set(k, a); else fails.delete(k); return a.length; };
const failAdd = (k) => { failN(k); const a = fails.get(k) || []; a.push(Date.now()); fails.set(k, a); };
function loginBlocked(req, kind, user) { return failN(kind + "|ip|" + clientIp(req)) >= FAIL_IP || (user && failN(kind + "|u|" + user) >= FAIL_ACCT); }
function loginFailed(req, kind, user) { failAdd(kind + "|ip|" + clientIp(req)); if (user) failAdd(kind + "|u|" + user); }
function loginOk(kind, user) { fails.delete(kind + "|u|" + user); }
const LOCK_MSG = "יותר מדי ניסיונות כניסה שגויים. נסו שוב בעוד 15 דקות.";
setInterval(() => { for (const k of [...fails.keys()]) failN(k); }, 5 * 60000);

/* ---------- signed access cookie (only used when licensing is on) ---------- */
function sign(payload) { return payload + "." + crypto.createHmac("sha256", SECRET).update(payload).digest("base64url"); }
function verify(tok) {
  if (!tok || typeof tok !== "string") return null;
  const i = tok.lastIndexOf("."); if (i < 0) return null;
  const p = tok.slice(0, i); if (!tokEq(sign(p), tok)) return null;
  const [kind, val, exp] = p.split("|"); if (+exp < Date.now()) return null;
  return { kind, val };
}
function cookieOf(req, name) {
  const m = String(req.headers.cookie || "").split(/;\s*/).map((c) => c.split("=")).find((c) => c[0] === name);
  return m ? decodeURIComponent(m.slice(1).join("=")) : null;
}
function setAccess(kind, val, days) {
  const tok = sign(`${kind}|${val}|${Date.now() + days * 86400000}`);
  return { "Set-Cookie": `op_access=${encodeURIComponent(tok)}; Path=/; Max-Age=${days * 86400}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" || process.env.RENDER ? "; Secure" : ""}` };
}
function joinCodeValid(code) {
  code = normCode(code); if (!code) return false;
  if (rooms.has(code) && store.has(`room_${code}_meta`)) return true;
  return !!Object.values(ACCTS).find((a) => a.roomCode === code && acctActive(a));
}
function hasAccess(req) {
  if (!LICENSED) return true;
  const c = verify(cookieOf(req, "op_access"));
  if (!c) return false;
  if (c.kind === "coach" && c.val.startsWith("u:")) return acctActive(ACCTS[c.val.slice(2)]);
  if (c.kind === "pl") { const a = PLAYERS[c.val]; return !!a && !a.disabled; }
  return true;
}
// who is calling: a coach account (c:user), a student account (p:user) or nobody
function identOf(req) {
  const c = verify(cookieOf(req, "op_access")); if (!c) return null;
  if (c.kind === "coach" && c.val.startsWith("u:")) { const a = ACCTS[c.val.slice(2)]; return acctActive(a) ? { uid: "c:" + a.user, name: a.name, user: a.user, kind: "coach", rec: a } : null; }
  if (c.kind === "pl") { const a = PLAYERS[c.val]; return a && !a.disabled ? { uid: "p:" + a.user, name: a.name, user: a.user, kind: "player", rec: a } : null; }
  return null;
}
const avatarId = (id) => (id && id.rec && id.rec.avV ? id.uid + "." + id.rec.avV : null);
const isAdmin = (req) => { const c = verify(cookieOf(req, "op_admin")); return !!(c && c.kind === "admin" && ACCOUNTS_ON); };
const ADMIN_DAYS = 30; // the admin stays signed in on this device for 30 days (log out ends it at once)
const adminCookie = () => ({ "Set-Cookie": `op_admin=${encodeURIComponent(sign(`admin|1|${Date.now() + ADMIN_DAYS * 86400000}`))}; Path=/; Max-Age=${ADMIN_DAYS * 86400}; HttpOnly; SameSite=Strict${process.env.NODE_ENV === "production" || process.env.RENDER ? "; Secure" : ""}` });
const coachName = (c) => c.startsWith("u:") ? ((ACCTS[c.slice(2)] || {}).name || c.slice(2)) : COACHES.get(c);
const coachMaxRooms = (c) => { if (!c.startsWith("u:")) return MAX_ROOMS_PER_COACH; const a = ACCTS[c.slice(2)] || {}; return a.maxRooms === 0 ? Infinity : (a.maxRooms || MAX_ROOMS_PER_COACH); };
function coachFromReq(req) {
  const c = verify(cookieOf(req, "op_access"));
  if (c && c.kind === "coach" && COACHES.has(c.val)) return c.val;
  if (c && c.kind === "coach" && c.val.startsWith("u:") && acctActive(ACCTS[c.val.slice(2)])) return c.val;
  const hdr = String(req.headers["x-coach-code"] || "").trim().toUpperCase();
  return COACHES.has(hdr) ? hdr : null;
}
// the owner opens the admin center from his own coach login, without typing the admin password (Or, 24.12). His account
// only, checked here on the server at every use: the coach username in OWNER_USER (comma-separated), else "nezer".
// A coach can change his display name but never his username, so the name is never used for this.
const OWNER_USERS = String(process.env.OWNER_USER || "nezer").split(",").map(normUser).filter(Boolean);
const isOwnerCoach = (c) => !!(c && ACCOUNTS_ON && c.startsWith("u:") && OWNER_USERS.includes(c.slice(2)) && acctActive(ACCTS[c.slice(2)]));

/* ---------- per-room authorization ---------- */
function who(req, room) {
  if (!room) return { role: null };
  if (tokEq(String(req.headers["x-host-token"] || ""), room.hostToken)) return { role: "host" };
  const seat = parseInt(req.headers["x-seat"], 10);
  if (Number.isInteger(seat) && seat >= 0 && tokEq(String(req.headers["x-seat-token"] || ""), room.seatTokens[seat])) return { role: "seat", seat };
  return { role: null };
}
// returns null if allowed, otherwise [status, error]
function keyPolicy(method, key, req, itemSeat) {
  const m = /^room_([A-Z0-9]{4,8})_(.+)$/.exec(key);
  if (!m) return /^diag_\d{10,16}$/.test(key) ? null : [400, "bad key"]; // only the connection test (tiny value) outside rooms
  if (!/^(meta|queue|chat|state|state_s\d{1,2}|hist_full|hist_s\d{1,2})$/.test(m[2])) return [400, "bad key"];
  const room = rooms.get(m[1]), suf = m[2], me = who(req, room);
  if (suf === "meta") {
    if (method === "GET") return null;
    if (!room) return null; // creation is handled in the set handler
    return me.role === "host" ? null : [403, "host only"];
  }
  if (!room) return [404, "room not found"];
  if (suf === "queue") {
    if (method === "APPEND") return (me.role === "host" || (me.role === "seat" && me.seat === itemSeat)) ? null : [403, "bad seat token"];
    return me.role === "host" ? null : [403, "host only"];
  }
  if (suf === "chat") { // table chat: everyone seated may read, writes go through /api/room/chat
    if (method === "GET") return (me.role === "host" || me.role === "seat") ? null : [403, "not in room"];
    return [403, "use /api/room/chat"];
  }
  const sm = /^(state|hist)_s(\d+)$/.exec(suf);
  if (sm && method === "GET") return (me.role === "host" || (me.role === "seat" && me.seat === +sm[2])) ? null : [403, "not your seat"];
  return me.role === "host" ? null : [403, "host only"];
}

/* ---------- HTTP ---------- */
const BASE_CSS = `*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(900px 520px at 50% -10%,#0f1a14,#060807 70%);color:#F3F6F4;font-family:Heebo,system-ui,Arial,sans-serif}
input,select{width:100%;padding:12px 13px;border-radius:10px;border:1px solid #222C28;background:#0B0F0D;color:#F3F6F4;font-size:16px;font-family:inherit}input:focus,select:focus{outline:2px solid #22D160;outline-offset:1px}
button{font-family:inherit;cursor:pointer}.go{width:100%;margin-top:14px;padding:13px;border:0;border-radius:12px;background:#22D160;color:#03140A;font-weight:800;font-size:16px}.go:hover{background:#3EDC7A}
.ghost{width:100%;margin-top:10px;padding:12px;border-radius:12px;border:1px solid #2D3A35;background:#101513;color:#F3F6F4;font-weight:600;font-size:15px}.ghost:hover{border-color:#22D160}
label{display:block;font-size:13px;color:#A3AFA9;margin:11px 0 5px}.e{color:#ff8a78;min-height:22px;font-size:14px;margin-top:10px;text-align:center}.ok{color:#22D160}`;
const LOGO_SVG = `<svg class="lg" viewBox="0 0 370 100" xmlns="http://www.w3.org/2000/svg" style="direction:ltr"><g><circle cx="50" cy="50" r="48" fill="#17B84C"/><circle cx="50" cy="50" r="41" fill="none" stroke="#FFFFFF" stroke-width="14" stroke-dasharray="16.1 16.1" transform="rotate(-11 50 50)"/><circle cx="50" cy="50" r="41" fill="none" stroke="#0A0D0C" stroke-width="14" stroke-dasharray="3 29.2" stroke-dashoffset="-6.5" transform="rotate(-11 50 50)" opacity=".85"/><circle cx="50" cy="50" r="31" fill="#0A0D0C" stroke="#FFFFFF" stroke-width="3"/><path fill="#FFFFFF" d="M50 30C50 30 34 44 34 54c0 6 4.5 10 9.5 10 2.5 0 4.5-1 5.5-2.5-.4 4-2.5 7.5-6 9.5h14c-3.5-2-5.6-5.5-6-9.5 1 1.5 3 2.5 5.5 2.5C61.5 64 66 60 66 54 66 44 50 30 50 30Z"/></g><text direction="ltr" x="104" y="68" font-family="Montserrat,Heebo,sans-serif" font-weight="900" font-style="italic" font-size="62" letter-spacing="-1.2" fill="#F3F6F4">UT<tspan fill="#22D160">PLAY</tspan></text><text direction="ltr" x="108" y="94" font-family="Montserrat,Heebo,sans-serif" font-weight="700" font-size="14" letter-spacing="6" fill="#A3AFA9">POKER LAB</text></svg>`;
const GATE = (msg, jn) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OUTPLAY Poker Lab</title>
<link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800;900&family=Montserrat:ital,wght@1,700;1,900&display=swap" rel="stylesheet">
<style>${BASE_CSS}body{display:flex;align-items:center;justify-content:center;padding:18px}.b{width:min(430px,100%);background:#101513;border:1px solid #222C28;border-radius:22px;padding:26px 24px;box-shadow:0 30px 80px rgba(0,0,0,.6)}
.lgw{text-align:center;margin-bottom:6px}.lg{width:250px;max-width:80%;height:auto}p.s{color:#A3AFA9;font-size:14px;line-height:1.5;text-align:center;margin:0 0 16px}
.gl{display:flex;justify-content:center;gap:10px;margin-top:18px;font-size:13px}.gl a{color:#A3AFA9;text-decoration:none}.gl a:hover{color:#22D160}.gl span{color:#3a4640}
.tabs{display:flex;gap:5px;background:#0B0F0D;border-radius:12px;padding:4px;margin-bottom:14px;border:1px solid #222C28}.tabs button{flex:1;background:none;border:0;color:#A3AFA9;padding:9px 4px;border-radius:9px;font-weight:700;font-size:14px}.tabs button.on{background:#22D160;color:#03140A}
.pane{display:none}.pane.on{display:block}.code{text-align:center;letter-spacing:.22em;text-transform:uppercase;font-size:22px}.sub{display:flex;gap:6px;margin-bottom:6px}.sub button{flex:1;background:none;border:0;border-bottom:2px solid #222C28;color:#A3AFA9;padding:8px;font-weight:700}.sub button.on{color:#22D160;border-color:#22D160}
.or{display:flex;align-items:center;gap:10px;color:#6F7C76;font-size:12px;margin:14px 0 4px}.or:before,.or:after{content:"";flex:1;height:1px;background:#222C28}#gbtn{display:flex;justify-content:center;margin-top:10px}
.go-only #p1 label,.go-only #p1 input,.go-only #p1 .sub,.go-only #sgo,.go-only #guest,.go-only #l3,.go-only #gl span{display:none!important}.go-only #gbtn{margin-top:18px}.go-only #p1:after{content:'הכניסה עם Google שומרת את הסטטיסטיקות והסיכומים שלך';display:block;text-align:center;color:#6F7C76;font-size:12px;margin-top:12px}
.ns{text-align:center}.ns h1{font-size:21px;margin:8px 0 10px}.ns p{color:#A3AFA9;font-size:14.5px;line-height:1.6;margin:0 0 6px}.ns a.go{display:block;text-decoration:none;text-align:center}.ns .nsm{font-size:13px;margin-top:14px}.ns .nsb{display:inline-block;margin-top:10px;color:#A3AFA9;font-size:13px}.ns .nsb:hover{color:#22D160}
.wait{background:#0B0F0D;border:1px dashed #2D3A35;border-radius:14px;padding:16px;text-align:center;color:#A3AFA9;margin-top:12px;display:none}.wait b{color:#22D160}.spin{display:inline-block;width:14px;height:14px;border:2px solid #2D3A35;border-top-color:#22D160;border-radius:50%;animation:sp 1s linear infinite;vertical-align:-2px;margin-inline-end:6px}@keyframes sp{to{transform:rotate(360deg)}}.go-only #gwrap .or{display:none}#gbtn{min-height:44px}</style></head><body${GOOGLE_ONLY ? ' class="go-only"' : ""}><div class="b">
<div class="lgw">${LOGO_SVG}</div><p class="s" id="sub">${GOOGLE_ONLY ? "כניסה לתלמידים עם חשבון Google" : "מעבדת אימון פוקר"}</p>
<div class="tabs" style="display:none"><button id="t1" class="on"></button><button id="t3"></button><button id="t2"></button></div>
<div class="pane on" id="p1"><div class="sub"><button id="s1" class="on" onclick="sub(1)">כניסה</button><button id="s2" onclick="sub(2)">הרשמה</button></div>
<div id="regname" style="display:none"><label for="rn">שם להצגה בשולחן</label><input id="rn" maxlength="30" autocomplete="nickname"></div>
<label for="su">שם משתמש</label><input id="su" autocomplete="username" dir="ltr" autocapitalize="none"><label for="sp">סיסמה</label><input id="sp" type="password" autocomplete="current-password" dir="ltr">
<button class="go" id="sgo" onclick="pgo()">כניסה</button><div id="gwrap"${GOOGLE_CLIENT_ID ? "" : ' style="display:none"'}><div class="or">או</div><div id="gbtn"></div></div>
<button class="ghost" id="guest" onclick="tab(3)" style="display:none">המשך כאורח עם קוד חדר (ללא שמירת נתונים)</button></div>
<div class="pane" id="p3"><label for="c">קוד חדר</label><input id="c" class="code" placeholder="ABCDE" autocomplete="off" maxlength="8"><button class="go" onclick="go()">הצטרפות</button></div>
<div class="pane" id="p2"><label for="u">שם משתמש</label><input id="u" autocomplete="username" dir="ltr"><label for="pw">סיסמה</label><input id="pw" type="password" autocomplete="current-password" dir="ltr"><button class="go" onclick="login()">כניסת מאמן</button></div>
<div class="gl" id="gl"${GOOGLE_ONLY ? ' style="display:flex"' : ' style="display:none"'}><a href="#" id="l3" onclick="tab(3);return false">יש לי קוד חדר</a><span>·</span><a href="#" id="l2" onclick="tab(2);return false">כניסת מאמנים</a><a href="#" id="l1" onclick="tab(1);return false" style="display:none">חזרה לכניסת תלמידים</a></div>
<div class="wait" id="wait"><span class="spin"></span><span id="waitt"></span></div>
<div class="e" id="e">${msg || ""}</div></div>
<script>
const $=id=>document.getElementById(id),Q=new URLSearchParams(location.search).get('join'),J=${jn ? JSON.stringify(LEVEL_HE[jn.lv]) : "''"};let mode=1,waitT=null;if(!Q&&!J){const rb=document.getElementById('s2');if(rb)rb.style.display='none';const sb=document.querySelector('.sub');if(sb)sb.style.display='none'}if(/[?&](c|code)=1/.test(location.search))setTimeout(()=>{$('gl').style.display='flex'},0);
function tab(n){[1,2,3].forEach(i=>{$('t'+i).classList.toggle('on',i===n);$('p'+i).classList.toggle('on',i===n)});$('e').textContent='';$('l1').style.display=n===1?'none':'';$('l2').style.display=$('l3').style.display=n===1?'':'none';document.querySelector('#gl span').style.display=n===1?'':'none';const f={1:'su',2:'u',3:'c'}[n];try{$(f).focus()}catch(e){}}
function sub(n){mode=n;$('s1').classList.toggle('on',n===1);$('s2').classList.toggle('on',n===2);$('regname').style.display=n===2?'block':'none';$('sgo').textContent=n===1?'כניסה':'פתיחת חשבון';$('sp').autocomplete=n===1?'current-password':'new-password'}
async function post(url,body){const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});return r.json().catch(()=>({}))}
function newStudent(d){const b=document.querySelector('.b'),q=String(d.quiz||'');if(!b||!(q.indexOf('https://')===0||q.indexOf('http://')===0))return void($('e').textContent=d.error||'');b.innerHTML='<div class="lgw">'+document.querySelector('.lgw').innerHTML+'</div><div class="ns"><h1>'+(d.name?'היי '+d.name.replace(/[<>&"]/g,'')+', ':'')+'עוד אין לך חשבון</h1><p>החשבון ב-OUTPLAY נפתח אחרי שאלון הרמות באתר. כמה שאלות קצרות, ובסוף מקבלים קישור הרשמה לקבוצה שמתאימה לך: בסיס, מתקדמים או טופ.</p><a class="go" id="nsq" href="'+q.replace(/"/g,'%22')+'">לשאלון הרמות</a><p class="nsm">כבר קנית אימון באתר? היכנס מהקישור לאימון שקיבלת, ושם החשבון נפתח.</p><a class="nsb" href="/">חזרה לכניסה</a></div>'}
const after=()=>{location.href=Q?('/?join='+encodeURIComponent(Q)):'/'};
async function pgo(){const user=$('su').value.trim(),password=$('sp').value;if(!user||!password){$('e').textContent='נא למלא שם משתמש וסיסמה';return}
 let d=mode===1?await post('/api/player/login',{user,password}):await post('/api/player/register',{user,password,name:$('rn').value.trim(),code:Q||''});
 if(mode===1&&!d.ok){const c=await post('/api/login',{user,password});if(c&&c.ok)d=c}
 if(d.ok)after();else $('e').textContent=d.error||'הכניסה נכשלה'}
async function login(){const user=$('u').value.trim(),password=$('pw').value;if(!user||!password){$('e').textContent='נא למלא שם משתמש וסיסמה';return}
 const d=await post('/api/login',{user,password});if(d.ok)location.href=Q?('/?join='+encodeURIComponent(Q)):'/';else $('e').textContent=d.error||'הכניסה נכשלה'}
async function go(){const code=$('c').value.trim();if(!code)return;const d=await post('/api/access',{code});
 if(d.ok)location.href='/?join='+d.room;else if(d.waiting)waitFor(code,d.coach);else $('e').textContent=d.error||'קוד לא תקין'}
function waitFor(code,coach){clearInterval(waitT);$('wait').style.display='block';$('waitt').innerHTML='המאמן <b>'+(coach||'')+'</b> עדיין לא פתח את החדר.<br>אפשר להשאיר את העמוד פתוח, תיכנסו אוטומטית כשהחדר ייפתח.';
 waitT=setInterval(async()=>{const d=await post('/api/access',{code});if(d.ok){clearInterval(waitT);location.href='/?join='+d.room}},4000)}
$('c').addEventListener('keydown',e=>{if(e.key==='Enter')go()});$('sp').addEventListener('keydown',e=>{if(e.key==='Enter')pgo()});$('pw').addEventListener('keydown',e=>{if(e.key==='Enter')login()});$('u').addEventListener('keydown',e=>{if(e.key==='Enter')$('pw').focus()});
fetch('/api/config').then(r=>r.json()).then(c=>{if(c&&c.googleOnly){document.body.classList.add('go-only');$('gl').style.display='flex';$('sub').innerHTML=(Q||J)?$('sub').innerHTML:'כניסה לתלמידים עם חשבון Google';const o=document.querySelector('#gwrap .or');if(o)o.style.display='none'}if(c&&c.google){$('gwrap').style.display='block';const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client?hl=he';s.async=true;s.onload=()=>{google.accounts.id.initialize({client_id:c.google,callback:async r=>{const d=await post('/api/player/google',{credential:r.credential,code:Q||''});if(d.ok)after();else if(d.noAccount)newStudent(d);else $('e').textContent=d.error||'כניסה עם Google נכשלה'}});google.accounts.id.renderButton($('gbtn'),{theme:'filled_black',size:'large',text:'continue_with',locale:'he',shape:'pill',width:Math.max(200,Math.min(320,($('gbtn').clientWidth||300)-8))})};document.head.appendChild(s)}}).catch(()=>{});
if(J&&!Q){$('sub').innerHTML='הרשמה לקבוצת <b style="color:#22D160">'+J+'</b>'+'<br><span style="font-size:13px">5 ידיים ראשונות במעבדה חינם</span>';sub(2)}
if(Q){$('sub').innerHTML='הוזמנתם לחדר <b style="color:#22D160;letter-spacing:.15em">'+Q.replace(/[^A-Za-z0-9]/g,'').toUpperCase()+'</b>';$('guest').style.display='block';$('guest').onclick=()=>{tab(3);$('c').value=Q;go()};fetch('/api/access',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:Q})}).then(r=>r.json()).then(d=>{if(d.waiting){waitFor(Q,d.coach)}}).catch(()=>{})}
</script></body></html>`;

const NOT_FOUND = () => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>הדף לא נמצא - OUTPLAY Poker Lab</title>
<link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800;900&family=Montserrat:ital,wght@1,700;1,900&display=swap" rel="stylesheet">
<style>${BASE_CSS}body{display:flex;align-items:center;justify-content:center;padding:18px}.b{width:min(430px,100%);background:#101513;border:1px solid #222C28;border-radius:22px;padding:30px 24px;text-align:center;box-shadow:0 30px 80px rgba(0,0,0,.6)}
.lg{width:210px;max-width:80%;height:auto;margin:0 auto 18px;display:block}.n{font-size:54px;font-weight:900;color:#22D160;line-height:1;margin:6px 0 10px;letter-spacing:.04em}h1{font-size:21px;margin:0 0 8px}p{color:#A3AFA9;font-size:14.5px;line-height:1.6;margin:0 0 20px}
a.go{display:block;background:#22D160;color:#03140A;font-weight:800;text-decoration:none;border-radius:12px;padding:13px;font-size:16px}a.go2{display:block;color:#A3AFA9;text-decoration:none;margin-top:12px;font-size:14px}a.go2:hover{color:#22D160}</style></head>
<body><div class="b">${LOGO_SVG}<div class="n">404</div><h1>הדף הזה לא נמצא</h1><p>יכול להיות שהקישור ישן או שנפלה בו טעות.</p><a class="go" href="/">לדף הבית</a><a class="go2" href="/lab">למעבדת התרגול</a></div></body></html>`;
// how long sessions stay on the card, in words: "4 אימונים: 3 חודשים, 8 אימונים: 6 חודשים, אימון בודד: בלי תפוגה"
const validTxt = () => { const m = booking.cardMonths(), t = (n) => (!n ? "בלי תפוגה" : n === 1 ? "חודש" : n === 2 ? "חודשיים" : n + " חודשים"); return `4 אימונים: ${t(m[4])}, 8 אימונים: ${t(m[8])}, אימון בודד: ${t(m[1])}`; };
const ADMIN_PAGE = (on) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>OUTPLAY · ניהול</title>
<link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;600;700;800;900&family=Montserrat:ital,wght@1,700;1,900&display=swap" rel="stylesheet">
<style>${BASE_CSS}body{padding:22px 14px}.w{max-width:1120px;margin:0 auto}.top{display:flex;align-items:center;gap:14px;margin-bottom:6px}.lg{height:44px;width:auto}
.card{background:#101513;border:1px solid #222C28;border-radius:16px;padding:16px;margin-top:12px;overflow-x:auto}h2{font-size:17px;margin:0 0 10px}
.tabs{display:flex;gap:6px;margin-top:16px;flex-wrap:wrap}.tabs button{background:#101513;border:1px solid #222C28;color:#A3AFA9;padding:9px 16px;border-radius:10px;font-weight:700}.tabs button.on{background:#22D160;color:#03140A;border-color:#22D160}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:end}.f{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#A3AFA9;min-width:120px;flex:1}.f input,.f select{padding:9px 11px;font-size:14px}
table{width:100%;border-collapse:collapse;min-width:760px}th{font-size:12px;color:#A3AFA9;text-align:start;padding:8px 6px;font-weight:600}td{padding:9px 6px;border-top:1px solid #222C28;vertical-align:middle;font-size:14px}
.b{padding:6px 10px;border-radius:8px;border:1px solid #2D3A35;background:#151C19;color:#F3F6F4;font-weight:600;font-size:12.5px;margin:2px}.b:hover{border-color:#22D160}.b.r{border-color:#6a2f2a;color:#ffb3a6}.b.g{background:#22D160;color:#03140A;border-color:#22D160}
.st{padding:2px 10px;border-radius:99px;font-size:12px;font-weight:700}.st.a{background:#0f3a21;color:#4be584}.st.t{background:#2a2410;color:#f3d27a}.st.x{background:#40201c;color:#ff9a88}.warn.mstop{background:#2b1512;border-color:#6a2f2a;color:#ffb3a6;line-height:1.6}.note{color:#A3AFA9;font-size:13px;margin-top:6px}.warn{background:#2a2410;border:1px solid #6b5420;color:#f3d27a;padding:10px 14px;border-radius:12px;margin-top:12px;font-size:14px}
.code{font-family:Montserrat,monospace;font-weight:900;letter-spacing:.12em;color:#22D160;cursor:pointer}.perm{display:inline-flex;gap:3px;align-items:center;font-size:12px;margin:0 4px;color:#A3AFA9}.perm input{width:auto}
#login{margin:12vh auto 0!important}
.top{padding:6px 2px 16px;border-bottom:1px solid #222C28;margin-bottom:4px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-top:14px}.stat{background:#101513;border:1px solid #222C28;border-radius:14px;padding:14px 16px}.stat b{display:block;font-size:28px;font-weight:900;color:#22D160;line-height:1.1}.stat span{font-size:12.5px;color:#A3AFA9}
.cg{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:12px;margin-top:12px}
.cc{background:#101513;border:1px solid #222C28;border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px}.cc.off{opacity:.62}
.cc .h{display:flex;align-items:center;gap:10px}.cc .av{width:42px;height:42px;border-radius:50%;background:#22D160;color:#03140A;display:grid;place-items:center;font-weight:900;font-size:18px;flex:none}
.cc .nm{font-weight:800;font-size:16px;line-height:1.2}.cc .un{font-size:12.5px;color:#A3AFA9;direction:ltr;text-align:right}
.kv{display:grid;grid-template-columns:1fr 1fr;gap:8px}.kv div{background:#0B0F0D;border:1px solid #1b2420;border-radius:10px;padding:8px 10px;font-size:12px;color:#6F7C76}.kv div b{display:block;font-size:14px;color:#F3F6F4;margin-top:2px;font-weight:700}
.chips{display:flex;flex-wrap:wrap;gap:6px}.pill{display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:99px;border:1px solid #2D3A35;background:#0B0F0D;color:#A3AFA9;font-size:12.5px;cursor:pointer;user-select:none;margin:0}.pill input{display:none}.pill.on{background:#0f3a21;border-color:#22D160;color:#4be584}
.act{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.act details{position:relative}.act summary{list-style:none;cursor:pointer}.act summary::-webkit-details-marker{display:none}
.menu{position:absolute;inset-inline-end:0;top:calc(100% + 4px);z-index:20;min-width:170px;background:#151C19;border:1px solid #2D3A35;border-radius:12px;padding:6px;box-shadow:0 12px 30px #000a}.menu button{display:block;width:100%;text-align:start;background:none;border:0;color:#F3F6F4;padding:8px 10px;border-radius:8px;font-size:13.5px}.menu button:hover{background:#1f2a25}.menu button.r{color:#ff9a88}
table{min-width:640px}tbody tr:hover{background:#131a17}
.g2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:12px}.g2 .card{margin-top:12px}.ln{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-top:1px solid #1b2420;font-size:14px}.pill.bad{border-color:#6a2f2a;color:#ff9a88;cursor:default}.pill.wait{border-color:#6b5420;color:#f3d27a;cursor:default}#sys .pill{cursor:default}.pane{display:none}.pane.on{display:block}.sm{font-size:12px;color:#6F7C76}.ex{background:#0B0F0D;border:1px solid #222C28;border-radius:10px;padding:8px 10px;font-size:13px;direction:ltr;text-align:left;word-break:break-all;margin-top:6px}
</style></head><body><div class="w"><div class="top">${LOGO_SVG}<div><div style="font-weight:800;font-size:20px">מרכז ניהול</div></div></div>
<div id="login" class="card" style="display:none;max-width:380px"><label>סיסמת מנהל</label><input id="ap" type="password" dir="ltr"><button class="go" onclick="alogin()">כניסה</button><div class="e" id="le">${on ? "" : "הכניסה לניהול עוד לא הוגדרה."}</div></div>
<div id="main" style="display:none"><div id="warn"></div>
<div class="stats"><div class="stat"><b id="o1">-</b><span>אימונים ב-7 הימים הקרובים</span></div><div class="stat"><b id="o2">-</b><span>שריונים ב-7 הימים הקרובים</span></div><div class="stat"><b id="o3">-</b><span>מנויי מעבדה פעילים</span></div><div class="stat"><b id="o4">-</b><span>מנויי בוטים פעילים</span></div><div class="stat"><b id="o5">-</b><span>שאלונים מהאתר (30 יום)</span></div><div class="stat"><b id="s2">-</b><span>תלמידים רשומים</span></div></div>
<div class="tabs"><button id="tb0" class="on" onclick="tab(0)">סקירה</button><button id="tb6" onclick="tab(6)">אימונים</button><button id="tb2" onclick="tab(2)">תלמידים</button><button id="tb1" onclick="tab(1)">מאמנים</button><button id="tb3" onclick="tab(3)">חדרים פעילים</button><button id="tb5" onclick="tab(5)">ליגה</button><button id="tb7" onclick="tab(7)">הגדרות</button><button id="tb8" onclick="tab(8)">יומן פעולות</button></div>
<div class="pane on" id="pn0"><div class="card"><h2>מערכות</h2><div class="chips" id="sys"></div><div id="mailbox"></div><div id="bakbox" class="sm" style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span id="baktxt"></span><button class="b" type="button" onclick="bakRun()">גיבוי עכשיו</button><a class="b" href="/api/admin/backup" download style="text-decoration:none;display:inline-block">הורדת גיבוי</a></div><details id="errbox" style="margin-top:12px"><summary class="sm" id="errsum" style="cursor:pointer">שגיאות אחרונות</summary><div id="errlist" class="sm" style="margin-top:8px;max-height:320px;overflow:auto"></div></details></div><div class="g2"><div class="card"><h2>מנויים</h2><div id="subsbox"></div></div><div class="card"><h2>כרטיסיות אימונים</h2><div id="cardsbox"></div><div class="sm" style="margin-top:12px">טעינה ידנית (תשלום בהעברה, מתנה, תיקון). מספר שלילי מוריד אימונים.</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px"><input id="pcMail" type="email" placeholder="המייל של התלמיד (Google)" style="flex:2;min-width:180px"><select id="pcLv"><option value="1">בסיס</option><option value="2">מתקדמים</option><option value="3">טופ</option></select><input id="pcN" type="number" value="5" min="-50" max="50" style="width:70px"><input id="pcDays" type="number" min="0" max="800" placeholder="תוקף בימים" title="ריק: לפי גודל הכרטיסייה (${validTxt()}). 0: בלי תפוגה" style="width:110px"><input id="pcNote" placeholder="הערה" style="flex:1;min-width:100px"><button class="b g" onclick="pcLoad()">טעינה</button></div><div class="sm" id="pcMsg" style="margin-top:6px"></div></div></div><div class="card"><h2>שאלונים מהאתר</h2><table><thead><tr><th>תאריך</th><th>שם</th><th>רמה</th><th>ציון</th><th>טלפון</th><th>חשבון</th></tr></thead><tbody id="qrow"></tbody></table></div><div class="e" id="oe"></div></div>
<div class="pane" id="pn6"><div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">אימונים קרובים</h2><div class="row" style="flex:1 1 280px;justify-content:flex-end"><div class="f" style="min-width:130px;flex:none">רמה<select id="slf" onchange="drawSess()"><option value="0">כל הרמות</option><option value="1">בסיס</option><option value="2">מתקדמים</option><option value="3">טופ</option></select></div><div class="f" style="min-width:150px;flex:none">מאמן<select id="scf" onchange="drawSess()"><option value="">כל המאמנים</option></select></div><button class="b g" style="padding:9px 14px" onclick="openCoachSched()">לוח האימונים של המאמן</button><button class="b" onclick="siteCheck()">מה האתר רואה</button><a class="b" style="text-decoration:none" href="/lab" target="_blank">בית המאמן במעבדה</a></div></div><table><thead><tr><th>מועד</th><th>רמה</th><th>מאמן</th><th>אימון</th><th>שחקנים</th><th>המתנה</th><th>סטטוס</th><th></th></tr></thead><tbody id="sesrow"></tbody></table><div id="sitechk" class="sm" style="display:none;margin-top:10px;border:1px solid #222C28;border-radius:10px;padding:10px 12px;line-height:1.7"></div><div class="e" id="sese"></div></div></div>
<div class="pane" id="pn1"><div class="card"><h2>מאמן חדש</h2><div class="row"><div class="f">שם משתמש (אנגלית)<input id="nu" dir="ltr" autocapitalize="none"></div><div class="f">שם להצגה<input id="nn"></div><div class="f">סיסמה ראשונית<input id="np" dir="ltr"></div><div class="f">מנוי בימים (0 = ללא הגבלה)<input id="nd" type="number" value="0" min="0"></div><div class="f">חדרים (0 = ללא הגבלה)<input id="nr" type="number" value="0" min="0"></div><button class="go" style="width:auto;margin:0;padding:10px 22px" onclick="create()">יצירה</button></div><div class="e" id="ce"></div>
</div>
<div class="cg" id="rows"></div><div class="e" id="te"></div></div>
<div class="pane" id="pn2"><div class="card" id="plinks"></div><div class="card" id="qrc"><h2>שיבוץ לרמות לפי השאלון</h2><div class="sm">אותם כללים בפלטפורמה ובאתר. השאלון: 34 נקודות, חלק א' רקע (4), חלק ב' מושגים והחלטות (22), חלק ג' קריאת יד (8).</div><div class="row" style="margin-top:8px"><div class="f">מתקדמים מ-<input id="qadv" type="number" min="1" step="1"></div><div class="f">"קרוב למתקדמים" מ-<input id="qnear" type="number" min="0" step="1"></div><div class="f">טופ: ב'+ג' לפחות<input id="qtbc" type="number" min="1" step="1"></div><div class="f">טופ: קריאת יד לפחות<input id="qtc" type="number" min="0" step="1"></div><button class="go" style="width:auto;margin:0;padding:10px 22px" onclick="saveQR()">שמירה</button></div><div class="sm" id="qrnow" style="margin-top:8px"></div><div class="e" id="qre"></div></div><div class="card"><h2>תלמידים רשומים <span class="sm" id="pcount"></span></h2><table><thead><tr><th>שם</th><th>משתמש</th><th>רמה</th><th>מעבדה</th><th>בוטים</th><th>כרטיסייה</th><th>נרשם</th><th>כניסה אחרונה</th><th>סטטוס</th><th></th></tr></thead><tbody id="prow"></tbody></table><div class="e" id="pe"></div></div></div>
<div class="pane" id="pn5"><div class="card"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">ליגה חודשית</h2><div class="f" style="max-width:180px;flex:none">חודש<select id="lgm" onchange="loadLeague()"></select></div></div>
</div><div id="lgbox"></div><div class="e" id="lge"></div></div>
<div class="pane" id="pn7"><div id="cfgbox"><div class="card sm">טוען...</div></div></div>
<div class="pane" id="pn8"><div id="logbox"><div class="card sm">טוען...</div></div></div>
<div class="pane" id="pn3"><div class="card"><h2>חדרים פעילים</h2><table><thead><tr><th>קוד</th><th>מאמן</th><th>שחקנים</th><th>מצב</th><th>גיל / ללא פעילות</th><th></th></tr></thead><tbody id="rrow"></tbody></table><div class="e" id="re"></div></div></div>
<script>
const $=id=>document.getElementById(id);let ORIGIN=location.origin;
async function api(u,b){const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})});return r.json().catch(()=>({ok:false,error:'שגיאת רשת'}))}
async function aget(u){const r=await fetch(u);return r.json().catch(()=>({ok:false,error:'שגיאת רשת'}))}
async function bakRun(){$('baktxt').textContent='מגבה...';const d=await api('/api/admin/backup/run',{});$('baktxt').textContent=d.ok?'הגיבוי נשמר':('הגיבוי נכשל: '+(d.error||''));loadAll()}
async function alogin(){const d=await api('/api/admin/login',{password:$('ap').value});if(d.ok){$('login').style.display='none';$('main').style.display='block';loadAll()}else $('le').textContent=d.error||'שגיאה'}
$('ap').addEventListener('keydown',e=>{if(e.key==='Enter')alogin()});
function tab(n){[0,1,2,3,5,6,7,8].forEach(i=>{$('tb'+i).classList.toggle('on',i===n);$('pn'+i).classList.toggle('on',i===n)});loadAll()}
const fd=t=>t?new Date(t).toLocaleDateString('he-IL'):'-';const fdt=t=>t?new Date(t).toLocaleString('he-IL',{dateStyle:'short',timeStyle:'short'}):'-';
function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
const A=u=>esc(u).replace(/'/g,'');
async function loadAll(){await loadOverview();loadCoaches();loadPlayers();loadRooms();if(window.CRM)CRM.load();if($('pn5').classList.contains('on'))loadLeague()}
// the mails: a clear line when they do not leave (since when, why, what to do), who waits, and what was not sent in the end
function mailBox(m,msg){const el=$('mailbox');if(!el)return;if(!m||!m.on){el.innerHTML='';return}
 const n=m.wait.length,op=[...el.querySelectorAll('details')].map(x=>x.open),row=x=>'<div class="ln"><span>'+esc(x.name||x.to)+' <span class="sm">'+esc(x.subject)+(x.why?' · '+esc(x.why):'')+'</span></span><span class="sm">'+fdt(x.at)+'</span></div>';
 el.innerHTML=(m.stopped?'<div class="warn mstop"><b>המיילים לא יוצאים מאז '+fdt(m.since)+'</b><br>'+esc(m.whyHe)+'. '+esc(m.fix)+'</div>':'')
 +(m.stopped||n?'<div class="row" style="align-items:center;margin-top:10px"><span style="font-size:14px">'+(n?(n===1?'מייל אחד מחכה ויישלח לבד':n+' מיילים מחכים ויישלחו לבד')+(m.soon&&!m.stopped?' בדקות הקרובות.':'.'):'אין מיילים שמחכים.')+'</span>'+(m.soon&&!m.stopped?'':'<button class="b g" type="button" onclick="mailRetry(this)">לנסות לשלוח עכשיו</button>')+'<span class="sm" id="mailmsg">'+esc(msg||'')+'</span></div>':msg?'<div class="sm" style="margin-top:10px">'+esc(msg)+'</div>':'')
 +(n?'<details style="margin-top:8px"><summary class="sm" style="cursor:pointer">מי מחכה למייל</summary><div style="max-height:240px;overflow:auto">'+m.wait.map(row).join('')+'</div></details>':'')
 +(m.dead.length?'<details style="margin-top:8px"><summary class="sm" style="cursor:pointer">מיילים שלא נשלחו בסוף ('+m.dead.length+')</summary><div style="max-height:240px;overflow:auto">'+m.dead.map(row).join('')+'</div></details>':'');
 [...el.querySelectorAll('details')].forEach((x,i)=>{if(op[i])x.open=true})}
async function mailRetry(b){b.disabled=true;$('mailmsg').textContent='מנסה...';const d=await api('/api/admin/mail/retry',{});if(!d.ok){b.disabled=false;$('mailmsg').textContent=d.error||'שגיאה';return}
 await loadOverview();mailBox(d.mail,d.mail.stopped?'עדיין לא. '+d.mail.whyHe+'.':d.mail.soon?'המיילים עובדים שוב.':d.mail.wait.length?'המיילים יוצאים שוב, אחד אחרי השני.':'המיילים יוצאים.')}
let OV=null;const SL=(on,t)=>'<span class="pill '+(on?'on':'bad')+'">'+(on?'✓ ':'✕ ')+t+'</span>';
async function loadOverview(){const d=await aget('/api/admin/overview');if(!d.ok){$('oe').textContent=d.error||'שגיאה';return}OV=d;const t=Date.now(),wk=d.sessions.filter(s=>!s.past&&s.status!=='cancelled'&&s.start-t<7*864e5);
 $('o1').textContent=wk.length;$('o2').textContent=wk.reduce((m,s)=>m+s.booked,0);$('o3').textContent=d.subs.lab[1]+d.subs.lab[2]+d.subs.lab[3];$('o4').textContent=d.subs.bots;$('o5').textContent=d.quiz.filter(q=>t-q.ts<30*864e5).length;$('s2').textContent=d.players;
 const y=d.sys;$('sys').innerHTML=SL(y.persistent,'שמירת נתונים קבועה')+SL(y.subs,'אכיפת מנויים')+SL(y.google,'כניסה עם Google')+SL(y.mail&&!(d.mail&&d.mail.stopped),y.mail&&d.mail&&d.mail.stopped?'מיילים לתלמידים: לא יוצאים':'מיילים לתלמידים')+SL(y.site,'קליטת שאלונים מהאתר')+(y.pay?SL(1,'סליקה מחוברת'):'<span class="pill wait">סליקה: סגורה עד החיבור</span>')+SL(y.drive,'Google Drive להקלטות')+SL(y.wa,'קבוצת ואטסאפ');
 mailBox(d.mail);
 {const K=d.baks||[],k0=K[0];$('baktxt').innerHTML=d.bakErr?'<span class="pill bad">הגיבוי האחרון נכשל</span> '+esc(d.bakErr):k0?('גיבוי יומי: אחרון '+esc(new Date(k0.ts).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))+' · '+k0.students+' תלמידים, '+k0.bookings+' אימונים · נשמרים '+(K.length===1?'יום אחד':K.length+' ימים')):'גיבוי יומי: עוד לא נעשה'}
 {const E=d.errs||[],day=E.filter(x=>Date.now()-x.ts<864e5).reduce((m,x)=>m+(x.n||1),0);$('errsum').textContent=E.length?('שגיאות אחרונות · '+day+' ב-24 השעות האחרונות'):'שגיאות אחרונות · אין';
  $('errlist').innerHTML=E.length?E.map(x=>'<div style="padding:6px 0;border-bottom:1px solid #222C28"><b>'+esc(new Date(x.ts).toLocaleString('he-IL',{timeZone:'Asia/Jerusalem',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}))+'</b> · '+esc(String(x.src).replace(/^server$/,'שרת').replace(/^screen table$/,'מסך השולחן').replace(/^screen /,'מסך '))+(x.n>1?' · '+x.n+' פעמים':'')+'<div dir="ltr" style="text-align:left;color:#F3F6F4">'+esc(x.msg)+'</div>'+(x.where?'<div dir="ltr" style="text-align:left">'+esc(x.where)+'</div>':'')+'</div>').join(''):'אין שגיאות שנשמרו.'}
 const S=d.subs;$('subsbox').innerHTML='<div class="kv" style="grid-template-columns:repeat(3,1fr)">'+[1,2,3].map(l=>'<div>מעבדה - '+LV[l]+'<b>'+S.lab[l]+'</b></div>').join('')+'</div><div class="kv" style="grid-template-columns:repeat(3,1fr);margin-top:8px"><div>בוטים<b>'+S.bots+'</b></div><div>ניסיון מעבדה<b>'+S.trial+'</b></div><div>ניסיון בוטים<b>'+S.botsTrial+'</b></div></div>'
  +(S.ending.length?'<div style="margin-top:12px"><b style="font-size:13.5px">מסתיימים השבוע</b>'+S.ending.map(e=>'<div class="ln"><span>'+esc(e.name)+' <span class="sm">'+e.what+'</span></span><span class="st t">'+fd(e.until)+'</span></div>').join('')+'</div>':'');
 const T=d.cardTotals;$('cardsbox').innerHTML='<div class="kv" style="grid-template-columns:repeat(3,1fr)">'+[1,2,3].map(l=>'<div>'+LV[l]+'<b>'+T[l]+' אימונים</b></div>').join('')+'</div>'+(d.cards.length?'<div style="margin-top:10px;max-height:240px;overflow:auto">'+d.cards.map(c=>'<div class="ln"><span>'+esc(c.name||c.email)+'</span><span>'+[1,2,3].filter(l=>c.c[l]).map(l=>'<span class="st a">'+LV[l]+': '+c.c[l]+'</span>').join(' ')+'</span></div>').join('')+'</div>':'<div class="sm" style="margin-top:10px">אין יתרות פתוחות</div>')
  +'<div class="sm" style="margin-top:10px">'+(d.pay.txns?'תשלומים שהתקבלו: '+d.pay.txns+(d.pay.last?' · אחרון '+fdt(d.pay.last):''):'עוד לא התקבלו תשלומים')+'</div>';
 $('qrow').innerHTML=d.quiz.map(q=>'<tr><td>'+fdt(q.ts)+'</td><td>'+esc(q.name||'-')+'</td><td>'+(LV[q.level]||'-')+(q.sent&&q.sent!==q.level?' <span class="sm">(האתר שלח '+(LV[q.sent]||'-')+')</span>':'')+(q.near?' <span class="sm">(קרוב למתקדמים)</span>':'')+(q.topPending?' <span class="sm">(מאמן מאשר בשיחה)</span>':'')+(q.track==='basic'?' <span class="sm">(מסלול בסיס)</span>':'')+'</td><td>'+esc(q.score||'-')+(q.parts?' <span class="sm" dir="ltr">('+q.parts.a+'/'+q.parts.b+'/'+q.parts.c+')</span>':'')+'</td><td dir="ltr">'+esc(q.phone||'-')+'</td><td>'+(q.by?'<span class="st a">'+esc(q.by)+'</span>':'<span class="st t">עוד לא נכנס</span>')+'</td></tr>').join('')||'<tr><td colspan="6" class="sm">אין שאלונים ב-45 הימים האחרונים</td></tr>';
 const cf=$('scf'),cv=cf.value;cf.innerHTML='<option value="">כל המאמנים</option>'+d.coaches.map(c=>'<option value="'+esc(c.user)+'">'+esc(c.name)+'</option>').join('');cf.value=cv;drawSess()}
const SST={open:'<span class="st t">פתוח</span>',confirmed:'<span class="st a">מאושר</span>',cancelled:'<span class="st x">בוטל</span>'};
function drawSess(){if(!OV)return;const lv=+$('slf').value,co=$('scf').value,L=OV.sessions.filter(s=>(!lv||s.level===lv)&&(!co||s.coachUser===co));
 $('sesrow').innerHTML=L.map(s=>{const low=s.status!=='cancelled'&&!s.past&&s.booked<s.min;return '<tr'+(s.past?' style="opacity:.55"':'')+'><td>'+esc(s.when)+'</td><td>'+LV[s.level]+'</td><td>'+esc(s.coach)+'</td><td>'+esc(s.title)+(s.players.length?'<div class="sm">'+s.players.map(esc).join(', ')+'</div>':'')+'</td><td><b style="color:'+(low?'#f3d27a':s.booked>=s.max?'#ff9a88':'#4be584')+'">'+s.booked+'</b> <span class="sm">/ '+s.max+' · מינימום '+s.min+'</span></td><td>'+(s.wait?s.wait+(s.waitlist.length?'<div class="sm">'+s.waitlist.map(esc).join(', ')+'</div>':''):'-')+'</td><td>'+(s.past?'<span class="st">הסתיים</span>':SST[s.status]||'')+'</td><td>'+(!s.past&&s.status!=='cancelled'?'<button class="b r" onclick="scancel(\\''+A(s.id)+'\\')">ביטול</button>':'')+'</td></tr>'}).join('')||'<tr><td colspan="8" class="sm">אין אימונים בטווח הזה</td></tr>'}
function openCoachSched(){const c=$('scf').value||(OV&&OV.coaches[0]&&OV.coaches[0].user);if(c)window.open('/coach/sessions?coach='+encodeURIComponent(c));else $('sese').textContent='עוד אין מאמנים'}
function scancel(id){if(confirm('לבטל את האימון? השחקנים יקבלו הודעה והאימון יחזור לכרטיסייה שלהם.'))api('/api/coach/sessions/cancel',{id}).then(d=>{$('sese').textContent=d.ok?'':(d.error||'שגיאה');loadAll()})}
async function loadCoaches(){const d=await aget('/api/admin/list');if(!d.ok){$('te').textContent=d.error;return}
 $('warn').innerHTML=d.persistent?'':'<div class="warn">הנתונים לא נשמרים כרגע בשמירה קבועה, ועלולים להימחק כשהשרת מתחדש.</div>';
 $('rows').innerHTML=d.list.map(a=>{const P=a.perms||{},U=A(a.user),O=(OV&&OV.coaches.find(c=>c.user===a.user))||{upcoming:0,booked:0,next:''};
 const pc=(k,l)=>'<label class="pill '+(P[k]===false?'':'on')+'"><input type="checkbox" '+(P[k]===false?'':'checked')+' onchange="this.parentNode.classList.toggle(\\'on\\',this.checked);perm(\\''+U+'\\',\\''+k+'\\',this.checked)">'+l+'</label>';
 return '<div class="cc'+(a.disabled?' off':'')+'"><div class="h"><div class="av">'+esc((a.name||'?').charAt(0).toUpperCase())+'</div><div style="flex:1"><div class="nm">'+esc(a.name)+'</div><div class="un">'+esc(a.user)+'</div>'+(!a.name||a.name===a.user?'<button class="b" style="margin-top:4px" onclick="rn(\\''+U+'\\',\\'\\')">אין שם מלא - התלמידים רואים את שם המשתמש. להוספת שם</button>':'')+'</div><span class="st '+(a.status==='פעיל'?'a':'x')+'">'+a.status+'</span></div>'
 +'<div class="kv"><div>תוקף מנוי<b>'+(a.expires?fd(a.expires):'ללא הגבלה')+'</b></div><div>חדרים פעילים<b>'+a.rooms+' / '+(a.maxRooms?a.maxRooms:'∞')+'</b></div></div>'
 +'<div class="kv"><div>אימונים קרובים<b>'+O.upcoming+' · '+O.booked+' שריונים</b></div><div>האימון הבא<b>'+(O.next?esc(O.next):'-')+'</b></div></div>'
 +'<div class="chips">'+pc('host','אירוח')+pc('library','ספרייה')+pc('review','סקירה')+pc('export','ייצוא')+'</div>'
 +'<div class="act"><button class="b g" onclick="window.open(\\'/coach/sessions?coach=\\'+encodeURIComponent(\\''+U+'\\'))">לוח אימונים</button><button class="b" onclick="window.open(\\'/lab?coach=\\'+encodeURIComponent(\\'u:'+U+'\\'))">תלמידים</button><button class="b" onclick="ext(\\''+U+'\\',30)">+30 יום</button><button class="b" onclick="tog(\\''+U+'\\')">'+(a.disabled?'הפעל':'עצור')+'</button><details><summary class="b">עוד ▾</summary><div class="menu"><button onclick="setexp(\\''+U+'\\')">קביעת תאריך סיום</button><button onclick="pw(\\''+U+'\\')">סיסמה חדשה</button><button onclick="rooms(\\''+U+'\\','+a.maxRooms+')">מגבלת חדרים</button><button onclick="rn(\\''+U+'\\',\\''+A(a.name)+'\\')">שינוי שם</button><button class="r" onclick="del(\\''+U+'\\')">מחיקה</button></div></details></div></div>'}).join('')||'<div class="sm">עדיין אין מאמנים</div>'}
async function loadQR(){const d=await aget('/api/admin/qranges');if(!d.ok)return;const R=d.ranges||{};$('qadv').value=R.adv;$('qnear').value=R.near;$('qtbc').value=R.topBC;$('qtc').value=R.topC;$('qrnow').innerHTML=d.out.levels.map(l=>'<b>'+esc(l.he)+'</b>: '+esc(l.text)).join('<br>')+'<br><b>מסלול בסיס</b> (פחות מ-2 תשובות מלאות בשאלות 3-5): תמיד בסיס, ציון מתוך '+d.out.basicTrackMax}
async function saveQR(){$('qre').textContent='';const d=await api('/api/admin/qranges',{adv:$('qadv').value,near:$('qnear').value,topBC:$('qtbc').value,topC:$('qtc').value});if(!d.ok){$('qre').textContent=d.error||'שגיאה';return}loadQR()}
async function siteCheck(){const box=$('sitechk');box.style.display='block';box.innerHTML='בודק...';const c=await aget('/api/admin/sitecheck');const L=await aget('/api/public/sessions');if(!c.ok||!L.ok){box.textContent='הבדיקה נכשלה';return}
 const n=['basic','advanced','top'].map(v=>L.sessions.filter(s=>s.openTo.includes(v)).length),nt=L.sessions.filter(s=>s.level===3).length;box.innerHTML='<b>מה האתר רואה עכשיו</b><br>אימונים פתוחים לשריון: בסיס '+n[0]+' · מתקדמים '+n[1]+' · טופ '+n[2]+(n[2]>nt?' (מהם '+(n[2]-nt)+' של מתקדמים, שפתוחים גם לטופ)':'')+(L.sessions[0]?'<br>הקרוב: '+esc(L.sessions[0].when)+' · '+esc(L.sessions[0].levelHe):'')
 +'<br>כתובות האתר שמורשות לקרוא את הרשימה: '+(c.origins.length?c.origins.map(esc).join(', ')+' (עם www ובלי)':'כל כתובת')+'<br><span class="sm">אימון שמתחיל בעוד פחות מ-15 דקות, מבוטל או מלא בלי רשימת המתנה לא יוצג כפתוח לשריון. שינוי מופיע באתר תוך דקה.</span>'}
async function loadPlayers(){loadQR();const d=await aget('/api/admin/players');if(!d.ok)return;$('pcount').textContent='('+d.list.length+')';$('s2').textContent=d.list.length;
 $('plinks').innerHTML='<h2>קישורי הרשמה לפי רמה</h2>'+(d.links.length?d.links.map(l=>'<div class="ln"><b>'+esc(l.he)+'</b><span class="ex" style="flex:1;margin:0 10px">'+esc(l.url)+'</span><button class="b" onclick="cp(\\''+A(l.url)+'\\')">העתקה</button></div>').join(''):'<div class="sm">ההרשמה דרך קישורי רמה סגורה</div>')
  +'<div class="sm" style="margin-top:8px">ימי ניסיון למי שקנה אימון: '+(d.trial.days?d.trial.days+(d.trial.max?' · נוצלו '+d.trial.used+' מתוך '+d.trial.max:''):'אין')+'</div>';
 $('prow').innerHTML=d.list.map(a=>{const U=A(a.user),q=a.quiz;return '<tr><td>'+esc(a.name)+(a.google?' <span class="sm">Google</span>':'')+(q?' <span class="st t" title="'+esc((q.topics||[]).join(' · ')+(q.phone?' · '+q.phone:''))+'">שאלון'+(q.score?' '+esc(q.score):'')+(q.parts?' <span dir="ltr">('+q.parts.a+'/'+q.parts.b+'/'+q.parts.c+')</span>':'')+'</span>'+(q.track==='basic'?' <span class="sm">מסלול בסיס</span>':'')+(q.near?' <span class="sm">קרוב למתקדמים</span>':'')+(q.topPending?' <span class="sm">טופ - מאמן מאשר בשיחה</span>':''):'')+'</td><td dir="ltr">'+esc(a.user)+'</td><td>'+(LV[+a.tier]||'-')+(a.via?' <span class="sm">מהקישור</span>':'')+'</td><td>'+subCell(a)+'</td><td>'+botsCell(a)+'</td><td>'+cardsCell(a)+'</td><td>'+fd(a.created)+'</td><td>'+fdt(a.last)+'</td><td><span class="st '+(a.disabled?'x':'a')+'">'+(a.disabled?'חסום':'פעיל')+'</span></td><td><button class="b g" onclick="pext(\\''+U+'\\')">+30 יום</button><button class="b" onclick="pexp(\\''+U+'\\','+(a.subUntil>0?a.subUntil:0)+')">תאריך סיום</button><button class="b" onclick="ptier(\\''+U+'\\','+(+a.tier||1)+')">רמה</button><details style="display:inline-block;position:relative"><summary class="b">עוד ▾</summary><div class="menu"><button onclick="bext(\\''+U+'\\')">בוטים +30 יום</button><button onclick="bexp(\\''+U+'\\','+(a.botsUntil>0?a.botsUntil:0)+')">בוטים: תאריך סיום</button><button onclick="ptog(\\''+U+'\\')">'+(a.disabled?'שחרור':'חסימה')+'</button><button onclick="pmail(\\''+U+'\\')">תצוגת המיילים</button><button onclick="ppw(\\''+U+'\\')">סיסמה</button><button onclick="prn(\\''+U+'\\',\\''+A(a.name)+'\\')">שינוי שם</button><button onclick="ppromo(\\''+U+'\\')">הפוך למאמן</button><button class="r" onclick="pdel(\\''+U+'\\')">מחיקה</button></div></details></td></tr>'}).join('')||'<tr><td colspan="10" class="sm">עדיין אין תלמידים רשומים</td></tr>'}
const LV=['','בסיס','מתקדמים','טופ'];
function subCell(a){const c=a.acc||{};if(a.subUntil===null)return '<span class="sm">ללא תאריך סיום</span>';
 if(c.sub)return '<span class="st a">'+(a.subUntil===0?'ללא תאריך סיום':'עד '+fd(a.subUntil))+'</span>';
 if(c.trial)return '<span class="st t">ניסיון עד '+fd(a.trialUntil)+'</span>';
 return '<span class="st x">'+(c.until>0&&c.until<=Date.now()?'הסתיים '+fd(c.until):'אין מנוי')+'</span>'}
const pext=u=>run('/api/admin/player/extend',{user:u,days:30},'pe');
// bots: its own subscription. "כמו המעבדה" = an account from before the split, whose bots still follow its lab subscription
function botsCell(a){const b=a.bots||{};const tag=a.botsUntil===null?' <span class="sm">כמו המעבדה</span>':'';
 if(b.open&&b.noEnd)return '<span class="st a">ללא תאריך סיום</span>'+tag;if(b.open&&b.sub)return '<span class="st a">עד '+fd(b.until)+'</span>'+tag;
 if(b.open&&b.trial)return '<span class="st t">ניסיון עד '+fd(b.until)+'</span>'+tag;return '<span class="st x">'+(b.until?'הסתיים '+fd(b.until):'אין מנוי')+'</span>'+tag}
function cardsCell(a){const c=a.cards;if(!c||!(c[1]||c[2]||c[3]))return '<span class="sm">-</span>';return [1,2,3].filter(l=>c[l]).map(l=>'<span class="st t">'+LV[l]+': '+c[l]+'</span>').join(' ')}
const bext=u=>run('/api/admin/player/bots/extend',{user:u,days:30},'pe');
function bexp(u,t){const v=prompt('תאריך סיום מנוי הבוטים ל-'+u+' (YYYY-MM-DD)\\n0 = ללא תאריך סיום, ריק = סגירת המנוי',t?new Date(t).toISOString().slice(0,10):'');if(v!==null)run('/api/admin/player/bots/setexpiry',{user:u,date:v},'pe')}
const pmail=u=>window.open('/api/admin/preview?user='+encodeURIComponent(u));
function pexp(u,t){const v=prompt('תאריך סיום מנוי ל-'+u+' (YYYY-MM-DD)\\n0 = ללא תאריך סיום, ריק = סגירת המנוי',t?new Date(t).toISOString().slice(0,10):'');if(v!==null)run('/api/admin/player/setexpiry',{user:u,date:v},'pe')}
const MV={up:'<span class="st a">עולה ↑</span>',down:'<span class="st x">יורד ↓</span>'};
async function loadLeague(){const sel=$('lgm'),m=sel.value||'';const d=await aget('/api/admin/league'+(m?'?month='+encodeURIComponent(m):''));if(!d.ok){$('lge').textContent=d.error||'שגיאה';return}
 if(!sel.options.length)sel.innerHTML=d.months.map(x=>'<option value="'+x+'">'+x+(x===d.cur?' (החודש)':'')+'</option>').join('');
 $('lgbox').innerHTML=d.levels.map(L=>'<div class="card"><h2>ליגת '+esc(L.he)+'</h2>'+(L.improve?'<div class="note">השיפור הגדול של החודש: <b>'+esc(L.improve.name)+'</b> (+'+L.improve.delta+'% דיוק לעומת החודש הקודם)</div>':'')
  +L.divs.map(D=>'<div style="margin-top:10px"><b>מחלקת '+esc(D.he)+'</b> <span class="sm">('+D.rows.length+')</span>'+(D.rows.length?'<table><thead><tr><th>#</th><th>שם</th><th>נקודות</th><th>דיוק</th><th>תשובות</th><th>ימים פעילים</th><th>'+(d.closed?'תוצאה':'כרגע')+'</th><th>פרס</th></tr></thead><tbody>'
   +D.rows.map(r=>'<tr><td>'+r.rank+'</td><td>'+esc(r.name)+(r.rec?' <span class="st t">מומלץ לבדיקה לקבוצה גבוהה</span>':'')+'</td><td><b>'+r.pts+'</b></td><td>'+r.acc+'%</td><td>'+r.n+'</td><td>'+r.days+'</td><td>'+(MV[r.move]||'')+'</td><td>'+(r.prize?'<span class="st a">'+esc(r.prize)+'</span> ':'')+'<button class="b" onclick="lgPrize(\\''+A(d.month)+'\\',\\''+A(r.user)+'\\',\\''+A(r.prize)+'\\')">'+(r.prize?'שינוי':'סימון פרס')+'</button></td></tr>').join('')+'</tbody></table>':'<div class="sm">אין עדיין נקודות במחלקה הזו</div>')+'</div>').join('')+'</div>').join('')}
function lgPrize(m,u,t){const v=prompt('פרס ל-'+u+' (למשל: חודש חינם, סקירת ידיים אישית). ריק = הסרה',t||'');if(v!==null)api('/api/admin/league/prize',{month:m,user:u,text:v}).then(d=>{$('lge').textContent=d.ok?'':(d.error||'שגיאה');loadLeague()})}
async function loadRooms(){const d=await aget('/api/admin/rooms');if(!d.ok)return;
 $('rrow').innerHTML=d.list.map(r=>'<tr><td><span class="code">'+esc(r.code)+'</span></td><td>'+esc(r.coach)+'</td><td>'+r.players+' / '+r.n+'</td><td>'+(r.ended?'נסגר':r.started?'משחקים':'ממתין')+'</td><td>'+r.ageMin+' / '+r.idleMin+' דק׳</td><td><button class="b r" onclick="closeRoom(\\''+A(r.code)+'\\')">סגירה</button></td></tr>').join('')||'<tr><td colspan="6" class="sm">אין חדרים פעילים כרגע</td></tr>'}
async function run(u,b,box){const d=await api(u,b);$(box||'te').textContent=d.ok?'':(d.error||'שגיאה');loadAll();return d}
async function create(){const d=await api('/api/admin/create',{user:$('nu').value,name:$('nn').value,password:$('np').value,days:$('nd').value,maxRooms:$('nr').value});$('ce').textContent=d.ok?'':(d.error||'שגיאה');if(d.ok){$('nu').value=$('nn').value=$('np').value='';loadAll()}}
const ext=(u,days)=>run('/api/admin/extend',{user:u,days}),tog=u=>run('/api/admin/toggle',{user:u});
function pw(u){const p=prompt('סיסמה חדשה ל-'+u+' (לפחות 6 תווים)');if(p)run('/api/admin/password',{user:u,password:p})}
function rooms(u,n){const p=prompt('כמה חדרים פעילים מותר? (0 = ללא הגבלה)',n);if(p!==null)run('/api/admin/rooms-limit',{user:u,maxRooms:p})}
function rc(u,c){const p=prompt('קוד חדר קבוע (4-8 אותיות/ספרות באנגלית)',c);if(p)run('/api/admin/roomcode',{user:u,code:p})}
async function pcLoad(){const d=await api('/api/book/admin/credit',{email:$('pcMail').value,level:$('pcLv').value,n:$('pcN').value,days:$('pcDays').value,note:$('pcNote').value});$('pcMsg').textContent=d.ok?d.msg:(d.error||'שגיאה');if(d.ok){$('pcMail').value='';$('pcNote').value='';loadAll()}}
function rn(u,n){const p=prompt('שם להצגה',n);if(p)run('/api/admin/rename',{user:u,name:p})}
function setexp(u){const p=prompt('תאריך סיום מנוי (YYYY-MM-DD), ריק = ללא הגבלה','');if(p!==null)run('/api/admin/setexpiry',{user:u,date:p})}
function perm(u,k,v){api('/api/admin/perms',{user:u,[k]:v}).then(d=>{if(!d.ok)$('te').textContent=d.error||'שגיאה'})}
function del(u){if(confirm('למחוק את '+u+' לצמיתות?'))run('/api/admin/delete',{user:u})}
const ptog=u=>run('/api/admin/player/toggle',{user:u},'pe');
function ppw(u){const p=prompt('סיסמה חדשה ל-'+u+' (לפחות 6 תווים)');if(p)run('/api/admin/player/password',{user:u,password:p},'pe')}
function ptier(u,t){const v=prompt('רמה ל-'+u+': 1 בסיס, 2 מתקדמים, 3 טופ',t||1);if(v)run('/api/admin/player/tier',{user:u,tier:+v},'pe')}
function prn(u,n){const p=prompt('שם להצגה',n);if(p)run('/api/admin/player/rename',{user:u,name:p},'pe')}
function ppromo(u){if(confirm('להפוך את '+u+' למאמן (ללא הגבלת חדרים)?'))run('/api/admin/player/promote',{user:u,days:0},'pe')}
function pdel(u){if(confirm('למחוק את התלמיד '+u+' ואת הנתונים שלו?'))run('/api/admin/player/delete',{user:u},'pe')}
function closeRoom(c){if(confirm('לסגור את החדר '+c+'? כל השחקנים יצאו.'))run('/api/admin/closeroom',{code:c},'re')}
function cp(t){navigator.clipboard&&navigator.clipboard.writeText(t).then(()=>alert('הקישור הועתק:\\n'+t))}
setInterval(()=>{if($('main').style.display==='block'&&$('pn3').classList.contains('on'))loadRooms()},8000);
</script><script src="/admin/crm.js"></script><script>
;(async()=>{let d=null;try{const r=await fetch('/api/admin/overview',{credentials:'same-origin'});if(r.ok)d=await r.json()}catch(e){}if(d&&d.ok){$('login').style.display='none';$('main').style.display='block';loadAll()}else $('login').style.display='block'})();</script></div></body></html>`;

/* ---------- personal practice summary page (/s/TOKEN) + e-mail ---------- */
const tlsMod = require("tls"), netMod = require("net");
const PUBLIC_URL = String(process.env.PUBLIC_URL || "").replace(/\/$/, "");
const baseUrl = (req) => PUBLIC_URL || (String(req.headers["x-forwarded-proto"] || "https").split(",")[0] + "://" + req.headers.host);
const MAIL_FROM = String(process.env.MAIL_FROM || process.env.SMTP_USER || "").trim();
// the mail service's login, as it was pasted: Google shows an app password (16 letters) in four groups, and the spaces between
// them come along when it is copied. They are not part of it, and with them Gmail can refuse the login
const SMTP_LOGIN = (() => {
  const gaps = /[\s\u200b-\u200f\u2060\ufeff]+/g, raw = String(process.env.SMTP_PASS || ""), bare = raw.replace(gaps, "");
  return { host: String(process.env.SMTP_HOST || "").trim(), user: String(process.env.SMTP_USER || "").replace(gaps, ""), pass: /^[a-z]{16}$/i.test(bare) ? bare : raw.trim() };
})();
const OUTPLAY_INBOX = String(process.env.OUTPLAY_INBOX || "").trim();
// every mail leaves from the OUTPLAY address (MAIL_FROM) under the name "OUTPLAY Poker Lab"; replies go to OUTPLAY (MAIL_REPLY_TO, else OUTPLAY_INBOX, else MAIL_FROM)
const MAIL_ADDR = (MAIL_FROM.match(/<([^>]+)>/) || [null, MAIL_FROM])[1].trim();
const MAIL_NAME = String(process.env.MAIL_FROM_NAME || (MAIL_FROM.includes("<") ? MAIL_FROM.split("<")[0].replace(/"/g, "").trim() : "") || "OUTPLAY Poker Lab");
const MAIL_REPLY = String(process.env.MAIL_REPLY_TO || OUTPLAY_INBOX || MAIL_ADDR).trim();

/* ---------- v60: OUTPLAY Google Drive. Session recordings and the auto-edited highlight video land in the OUTPLAY account's Drive ----------
   Setup (once): env GOOGLE_CLIENT_SECRET (same OAuth client as GOOGLE_CLIENT_ID), add <site>/admin/drive/callback to the client's
   "Authorized redirect URIs", enable the Google Drive API, then open /admin/drive while signed in to /admin and approve with the OUTPLAY Google account.
   Scope drive.file: the app can only see files it created itself (the folder "OUTPLAY Sessions" and what goes in it). */
const GOOGLE_CLIENT_SECRET = String(process.env.GOOGLE_CLIENT_SECRET || "").trim();
const G_AUTH = String(process.env.G_AUTH_BASE || "https://accounts.google.com").replace(/\/$/, ""), G_TOKEN = String(process.env.G_TOKEN_URL || "https://oauth2.googleapis.com/token"), G_API = String(process.env.G_API_BASE || "https://www.googleapis.com").replace(/\/$/, "");
const DRIVE_CAN = !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET);
let driveCfg = null, driveTok = { t: null, exp: 0 };
async function driveCfgGet() { if (driveCfg) return driveCfg; try { const r = await rGet("outplay_drive_cfg"); driveCfg = r ? JSON.parse(r) : {}; } catch { driveCfg = {}; } return driveCfg; }
async function driveCfgSave() { await rSet("outplay_drive_cfg", JSON.stringify(driveCfg || {})); }
const driveConnected = () => !!(driveCfg && driveCfg.refresh);
async function driveAccess() {
  const c = await driveCfgGet(); if (!c.refresh) throw new Error("drive not connected");
  if (driveTok.t && Date.now() < driveTok.exp) return driveTok.t;
  const r = await fetch(G_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, refresh_token: c.refresh, grant_type: "refresh_token" }) });
  const j = await r.json().catch(() => null); if (!j || !j.access_token) throw new Error("token refresh failed" + (j && j.error ? ": " + j.error : ""));
  driveTok = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 - 90000 }; return driveTok.t;
}
async function driveFolderId(force) {
  const c = await driveCfgGet(); if (c.folder && !force) return c.folder;
  const t = await driveAccess();
  const r = await fetch(G_API + "/drive/v3/files?fields=id", { method: "POST", headers: { Authorization: "Bearer " + t, "Content-Type": "application/json" }, body: JSON.stringify({ name: "OUTPLAY Sessions", mimeType: "application/vnd.google-apps.folder" }) });
  const j = await r.json().catch(() => null); if (!j || !j.id) throw new Error("folder create failed");
  c.folder = j.id; await driveCfgSave(); return j.id;
}
async function driveStartUpload(name, type, origin) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const t = await driveAccess(), folder = await driveFolderId(attempt > 0);
    const h = { Authorization: "Bearer " + t, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type };
    if (origin) h.Origin = origin; // the upload session then accepts the browser's cross-origin PUTs
    const r = await fetch(G_API + "/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink", { method: "POST", headers: h, body: JSON.stringify({ name, mimeType: type, parents: [folder] }) });
    const loc = r.headers.get("location");
    if (r.status === 200 && loc) return loc;
    if (r.status === 404 && attempt === 0) continue; // the folder was deleted: make a new one
    throw new Error("drive init " + r.status);
  }
}

/* ---------- v60: auto-edited highlights video (biggest hands of the session) -> OUTPLAY Drive ----------
   Needs ffmpeg: env FFMPEG_PATH, or the npm package ffmpeg-static, or one on PATH, or (last resort) a static build downloaded once to the temp dir. */
const cp = require("child_process"), osMod = require("os"), zlibMod = require("zlib"), { pipeline } = require("stream/promises");
const jobState = {}; let ffmpegBin = null, jobBusy = false; const jobQ = [];
const FFMPEG_URL = process.env.FFMPEG_URL || "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.0/ffmpeg-linux-x64.gz";
const runP = (bin, args, opt) => new Promise((ok, no) => { const c = cp.spawn(bin, args, Object.assign({ stdio: ["ignore", "ignore", "pipe"] }, opt || {})); let err = ""; c.stderr.on("data", (d) => { err = (err + d).slice(-1500); }); c.on("error", no); c.on("close", (code) => code === 0 ? ok() : no(new Error("ffmpeg exit " + code + ": " + err.slice(-300)))); });
async function getFfmpeg() {
  if (ffmpegBin) return ffmpegBin;
  const tries = [process.env.FFMPEG_PATH, (() => { try { return require("ffmpeg-static"); } catch { return null; } })(), "ffmpeg"].filter(Boolean);
  for (const b of tries) { try { await runP(b, ["-version"]); return (ffmpegBin = b); } catch {} }
  const dst = path.join(osMod.tmpdir(), "outplay-ffmpeg");
  try { await runP(dst, ["-version"]); return (ffmpegBin = dst); } catch {}
  const r = await fetch(FFMPEG_URL, { redirect: "follow" }); if (!r.ok || !r.body) throw new Error("ffmpeg download " + r.status);
  await pipeline(require("stream").Readable.fromWeb(r.body), zlibMod.createGunzip(), fs.createWriteStream(dst)); fs.chmodSync(dst, 0o755);
  await runP(dst, ["-version"]); return (ffmpegBin = dst);
}
/* pick the biggest hands: best pot first, hands may not overlap, total length capped; returns segments in time order */
function pickSegments(marks, minutes, dur) {
  const cap = (minutes || 5) * 60, PRE = 2, POST = 3, MIN = 6, MAXH = 75;
  const c = marks.map((m) => ({ s: Math.max(0, m.s - PRE), e: Math.min(dur > 0 ? dur : 1e9, m.e + POST), pot: m.pot, h: m.h, star: !!m.star })).filter((m) => m.e - m.s >= MIN).map((m) => (m.e - m.s > MAXH ? Object.assign(m, { s: m.e - MAXH }) : m));
  c.sort((a, b) => (b.star - a.star) || (b.pot - a.pot)); const out = []; let tot = 0; // hands the coach starred come first
  for (const m of c) { const l = m.e - m.s; if (tot + l > cap) continue; if (out.some((o) => m.s < o.e && m.e > o.s)) continue; out.push(m); tot += l; }
  return out.sort((a, b) => a.s - b.s);
}
async function driveDownload(fileId, dest) {
  const t = await driveAccess(); const r = await fetch(G_API + "/drive/v3/files/" + encodeURIComponent(fileId) + "?alt=media", { headers: { Authorization: "Bearer " + t } });
  if (!r.ok || !r.body) throw new Error("drive download " + r.status);
  await pipeline(require("stream").Readable.fromWeb(r.body), fs.createWriteStream(dest));
}
async function driveUploadFile(file, name, type) {
  const url = await driveStartUpload(name, type, ""); const size = fs.statSync(file).size;
  const r = await fetch(url, { method: "PUT", headers: { "Content-Length": String(size), "Content-Type": type }, body: require("stream").Readable.toWeb(fs.createReadStream(file)), duplex: "half" });
  const j = await r.json().catch(() => null); if (!r.ok || !j || !j.id) throw new Error("drive upload " + r.status); return j;
}
function queueHighlights(sid, opt) { jobState[sid] = { st: "queued", ts: Date.now() }; jobQ.push({ sid, opt: opt || {} }); runJobs(); }
async function runJobs() {
  if (jobBusy) return; jobBusy = true;
  while (jobQ.length) { const j = jobQ.shift(); try { await highlightJob(j.sid, j.opt); } catch (e) { jobState[j.sid] = { st: "error", err: String(e.message || e).slice(0, 300), ts: Date.now() }; console.error("highlights failed", j.sid, e.message);
    // no highlights: the students still get the full recording
    try { const raw = await rGet("outplay_rec:" + j.sid); const rec = raw ? JSON.parse(raw) : null; if (rec) { rec.hlFailed = true; await rSet("outplay_rec:" + j.sid, JSON.stringify(rec)); } } catch (e2) {} } }
  jobBusy = false;
}
async function highlightJob(sid, opt) {
  const raw = await rGet("outplay_rec:" + sid); if (!raw) throw new Error("no recording");
  const rec = JSON.parse(raw); if (!rec.fileId || !(rec.marks || []).length) throw new Error("no file or no hand marks");
  const dir = fs.mkdtempSync(path.join(osMod.tmpdir(), "hl-")); const ext = rec.type === "video/mp4" ? "mp4" : "webm";
  try {
    jobState[sid] = { st: "download", ts: Date.now() };
    const ff = await getFfmpeg(), src = path.join(dir, "src." + ext); await driveDownload(rec.fileId, src);
    const segs = pickSegments(rec.marks, opt.minutes || 5, rec.dur); if (!segs.length) throw new Error("no usable hands");
    jobState[sid] = { st: "cut", n: segs.length, ts: Date.now() };
    const parts = [];
    for (let i = 0; i < segs.length; i++) {
      const o = path.join(dir, "p" + i + ".mp4"), tmp = o + ".tmp.mp4";
      await runP(ff, ["-y", "-ss", String(segs[i].s.toFixed(2)), "-i", src, "-t", String((segs[i].e - segs[i].s).toFixed(2)), "-vf", "scale=-2:720:force_original_aspect_ratio=decrease,fps=30,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", tmp]);
      fs.renameSync(tmp, o); parts.push(o);
    }
    const list = path.join(dir, "list.txt"); fs.writeFileSync(list, parts.map((x) => "file '" + x.replace(/'/g, "'\\''") + "'").join("\n"));
    const out = path.join(dir, "hl.mp4"); await runP(ff, ["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out]);
    jobState[sid] = { st: "upload", ts: Date.now() };
    const base = rec.name.replace(/\.(webm|mp4)$/i, ""), f = await driveUploadFile(out, base + " - highlights.mp4", "video/mp4");
    rec.hl = { fileId: f.id, link: f.webViewLink || "", hands: segs.map((x) => x.h), secs: Math.round(segs.reduce((a, x) => a + x.e - x.s, 0)), ts: Date.now() };
    await rSet("outplay_rec:" + sid, JSON.stringify(rec)); jobState[sid] = { st: "done", ts: Date.now(), link: rec.hl.link };
    if (OUTPLAY_INBOX) { try { await MQ.post({ to: OUTPLAY_INBOX, kind: "inbox", ref: "hl:" + sid, until: booking.now() + 7 * 86400000, subject: "OUTPLAY - סרטון ההיילייטס של הסשן מוכן", html: "<div dir=\"rtl\">הסרטון: <a href=\"" + escH(rec.hl.link) + "\">" + escH(rec.hl.link) + "</a><br>ההקלטה המלאה: <a href=\"" + escH(rec.link) + "\">" + escH(rec.link) + "</a></div>" }); } catch {} }
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
}
/* ---------- automatic summary e-mail ----------
   Each student gets his own 2 key hands (videos rendered by the coach's tab). The full recording and the
   highlights (all players) go to OUTPLAY's Drive only. The mail leaves once the student's videos are in (or after a timeout). */
const AUTO_MAIL = String(process.env.AUTO_SUMMARY_MAIL || "1") !== "0";
// the mail waits at least this long after the session, so the coach can still swap a key hand (SUM_PICK_SEC, default 3 minutes)
const PICK_MS = Math.max(0, (process.env.SUM_PICK_SEC == null || process.env.SUM_PICK_SEC === "" ? 180 : +process.env.SUM_PICK_SEC || 0) * 1000);
// why a key hand is in the summary: the coach's tab sends one of these codes, and only these texts are shown
const KEY_WHY = { star: "המאמן סימן את היד הזו לדיון", coach: "המאמן בחר את היד הזו בשבילך", mistake: "יד עם החלטה שכדאי לתקן", inacc: "יד עם החלטה שאפשר לשפר", swing: "אחת הקופות הגדולות שלך באימון" };
const keyWhy = (h) => (h && typeof h.why === "string" && Object.prototype.hasOwnProperty.call(KEY_WHY, h.why) ? KEY_WHY[h.why] : "");
// a key hand as the student's page gets it: the student's own cards and the cards shown at showdown; any other seat
// keeps blank cards, so the page still draws their backs while they are in the hand
// (the coach's page sends every seat's cards; they stay on the server)
function keyForPage(key) {
  return (Array.isArray(key) ? key : []).map((h) => {
    if (!h || typeof h !== "object" || Array.isArray(h)) return h;
    const sh = Array.isArray(h.sh) ? h.sh : [];
    return Object.assign({}, h, { ho: (Array.isArray(h.ho) ? h.ho : []).map((c, i) => (!Array.isArray(c) || i === h.hero || sh[i] ? c : c.map(() => null))) });
  });
}
function keyClean(h) {
  if (!h || typeof h !== "object" || Array.isArray(h)) return null;
  const o = Object.assign({}, h); if (!keyWhy(o)) delete o.why; return o;
}
const mailTimers = {};
function playerByTok(tok) { for (const pl of Object.values(PLAYERS)) if ((pl.summaries || []).some((x) => x.tok === tok)) return pl; return null; }
// the student's list says how many of the key-hand videos are ready, without reading the summary itself
function sumVids(tok, d) {
  const pl = playerByTok(tok), r = pl && pl.summaries.find((x) => x.tok === tok); if (!r) return;
  r.need = Array.isArray(d.key) ? d.key.length : 0; r.vids = Array.isArray(d.vid) ? d.vid.filter(Boolean).length : 0; playersSaveSoon();
}
/* one summary mail, with everything inside (the hand pictures, the videos, the homework): the automatic mail and the coach's
   button both go through here, one at a time, so a student never gets the same summary twice. held: the mails are stopped for
   everyone right now, and this one waits (it is not a failure of this mail). */
let sumChain = Promise.resolve();
const SUM_SUBJ = "הסיכום שלך מהאימון - OUTPLAY POKER LAB";
function sendSummaryMails(toks, base, force) { const p = sumChain.then(() => sendSums(toks, base, force)); sumChain = p.catch(() => {}); return p; }
async function sendSums(toks, base, force) {
  const out = [], get = async (tok) => { const raw = await rGet("outplay_sum:" + tok); try { return raw ? JSON.parse(raw) : null; } catch { return null; } };
  if (!MAIL_ON) return out;
  for (const tok of toks || []) {
    const pl = playerByTok(tok); if (!pl || !pl.google) { out.push({ tok, ok: false, error: "אין מייל לחשבון" }); continue; }
    const d = await get(tok);
    if (!d) { out.push({ tok, ok: false, error: "הסיכום לא נמצא" }); continue; }
    if (d.mailed && !force) { out.push({ tok, user: pl.user, name: pl.name, ok: true, skipped: true }); continue; }
    if (!MQ.open()) { out.push({ tok, user: pl.user, name: pl.name, ok: false, held: true, error: MQ.whyHe() }); continue; }
    let nx = ""; try { nx = await nextBlock(pl); } catch (e) { console.error("next session block", e.message); }
    let P = { x: {}, att: [] }; try { P = await mailParts(tok, d, pl); } catch (e) { console.error("mail parts", e.message); }
    let r = await sendMail({ to: pl.google, subject: SUM_SUBJ, html: summaryEmail(d, base + "/s/" + tok, nx, P.x), att: P.att });
    // refused with the pictures and the videos in it: once more without them (the mail links to them on the summary page)
    if (!r.ok && r.why === "to" && P.att.length) r = await sendMail({ to: pl.google, subject: SUM_SUBJ, html: summaryEmail(d, base + "/s/" + tok, nx, { hw: P.x.hw }) });
    // the mail can take a while: only its result is written, over what the summary holds by now
    const now = (await get(tok)) || d;
    if (r.ok) { now.mailed = Date.now(); delete now.mailErr; } else { console.error("summary mail failed", pl.user, r.error); now.mailErr = { ts: Date.now(), why: r.why, error: MQ.whyHe(r.why) }; }
    try { await rSet("outplay_sum:" + tok, JSON.stringify(now)); } catch (e) { console.error("summary save failed", e.message); }
    out.push({ tok, user: pl.user, name: pl.name, ok: r.ok, why: r.why, held: !r.ok && MQ.isAll(r.why) ? true : undefined, error: r.ok ? null : MQ.whyHe(r.why) });
  }
  return out;
}
/* a student's summary mail that waits for its videos is also kept in KV (outplay_mailq: tok -> { base, due, tries, at }),
   so a restart or a deploy during the wait does not lose it. A mail that failed on the way is tried again
   (MAIL_RETRY_MIN minutes apart, 3 tries in all). While the mails are stopped for everyone (mailq.js: a refused login, a limit,
   no connection) it waits without using up its tries, for a week at most (held), and goes out as soon as they work again.
   "no address" or "no summary" is not tried again. */
const MAILQ_KEY = "outplay_mailq", MAIL_RETRY_MS = Math.max(1000, (+process.env.MAIL_RETRY_MIN || 10) * 60000);
let MAILQ = {}, mailqOn = false;
function mailqSave() { if (mailqOn) rSet(MAILQ_KEY, JSON.stringify(MAILQ)).catch((e) => console.error("mail queue save failed:", e.message)); }
const SUM_KEEP = 7 * 86400000;
function scheduleMail(key, toks, base, ms, tries = 0, held = false, at = Date.now()) {
  if (!AUTO_MAIL || !MAIL_ON || !toks || !toks.length) return;
  if (mailTimers[key]) clearTimeout(mailTimers[key]);
  const one = toks.length === 1 && key === "sum:" + toks[0] ? toks[0] : null;
  if (one) { MAILQ[one] = { base, due: Date.now() + ms, tries, at }; if (held) MAILQ[one].held = true; mailqSave(); }
  mailTimers[key] = setTimeout(() => {
    delete mailTimers[key];
    sendSummaryMails(toks, base).then((r) => {
      console.log("auto summary mail", key, r.filter((x) => x.ok && !x.skipped).length + "/" + r.length);
      if (!one) return;
      const x = r[0];
      if (x && x.held && Date.now() - at < SUM_KEEP) return scheduleMail(key, toks, base, MQ.waitMs(), tries, true, at);
      if (x && !x.ok && x.user && !x.held && x.why !== "to" && tries < 2) return scheduleMail(key, toks, base, MAIL_RETRY_MS, tries + 1, false, at);
      delete MAILQ[one]; mailqSave();
      if (x && !x.ok && x.user) { const pl = PLAYERS[x.user]; MQ.lost({ to: (pl && pl.google) || "", user: x.user, kind: "sum", subject: SUM_SUBJ }, x.held ? "late" : x.why || "once"); }
    }).catch((e) => console.error("auto mail", e.message));
  }, ms);
}
// the mails work again: the summaries that waited for that go out now, one after the other
function sumsFree() { for (const [tok, e] of Object.entries(MAILQ)) if (e.held) scheduleMail("sum:" + tok, [tok], e.base, 300, +e.tries || 0, false, +e.at || Date.now()); }
// after the start: the mails that were waiting go out again, a minute late at least
// (in a deploy the server from before may still send it first; this one then finds it sent and skips it)
function mailqRestore() {
  if (!AUTO_MAIL || !MAIL_ON) return;
  loadUntilOk("mail queue", async () => {
    const v = await rGetStrict(MAILQ_KEY); let q = {}; try { q = v ? JSON.parse(v) || {} : {}; } catch {}
    const now = Date.now();
    for (const [tok, e] of Object.entries(q)) if (/^[a-f0-9]{24}$/.test(tok) && e && e.base && !MAILQ[tok] && now - (+e.due || 0) < SUM_KEEP) MAILQ[tok] = e;
    mailqOn = true;
    let n = 0; for (const [tok, e] of Object.entries(MAILQ)) if (!mailTimers["sum:" + tok]) { n++; scheduleMail("sum:" + tok, [tok], e.base, Math.max(60000, (+e.due || 0) - now), +e.tries || 0, !!e.held, +e.at || now); }
    mailqSave(); if (n) console.log("mail queue: " + n + " summary mails waiting again");
  }).catch(() => {});
}
// subscriptions: tier 1 basic, 2 advanced, 3 top (players carry rec.tier, set by the admin)
const SUBS_ON = String(process.env.SUBS_ON || "0") === "1";
const tierOf = (id) => accessOf(id).tier;
// a coach who came in with a coach code has no account: count them as top level, like a coach account
const tierOfReq = (req) => (SUBS_ON && coachFromReq(req) ? 3 : tierOf(identOf(req)));
let PRO_HANDS = [];
try { PRO_HANDS = JSON.parse(fs.readFileSync(path.join(__dirname, "content", "pro-hands.json"), "utf8")).filter((h) => h && h.lv >= 1 && h.lv <= 3); } catch (e) { console.error("content/pro-hands.json not loaded:", e.message); }
// selected hands for levels 2-3: sent only to accounts whose tier opens them (level 1 ships inside index.html)
// practice-lab code for levels 2-3 (built from src/gym-2.js, src/gym-3.js): served only to accounts whose tier opens it
const GYM_CODE = {};
for (const lv of [2, 3]) { try { GYM_CODE[lv] = fs.readFileSync(path.join(__dirname, "content", `gym-${lv}.js`), "utf8"); } catch (e) { console.error(`content/gym-${lv}.js not loaded:`, e.message); } }
let HQ_EXTRA = [];
try { HQ_EXTRA = JSON.parse(fs.readFileSync(path.join(__dirname, "content", "hq-hands.json"), "utf8")).filter((h) => h && h.id && h.lvl >= 2 && h.lvl <= 3); } catch (e) { console.error("content/hq-hands.json not loaded:", e.message); }
/* ---------- student plans: a sign-up link per level, a subscription end date per student, a trial, and the quiz from the site ----------
   rec.tier: 1 basics, 2 advanced, 3 top. rec.subUntil: 0 = no end date, >0 = open until then, -1 = no subscription.
   rec.trialUntil: end of the trial. Accounts from before (no subUntil) keep what they had: their tier, or basics, with no end date.
   All of this only gates anything with SUBS_ON=1. */
const LEVELS = { basic: 1, basics: 1, base: 1, beginner: 1, "1": 1, advanced: 2, adv: 2, "2": 2, top: 3, pro: 3, "3": 3 };
const LEVEL_KEY = [null, "basic", "advanced", "top"], LEVEL_HE = [null, "בסיס", "מתקדמים", "טופ"];
const lvOf = (x) => LEVELS[String(x == null ? "" : x).trim().toLowerCase()] || 0;
const TRIAL_DAYS = Math.max(0, Math.min(60, +(process.env.TRIAL_DAYS == null ? 7 : process.env.TRIAL_DAYS) || 0));
const TRIAL_MAX = Math.max(0, Math.round(+process.env.TRIAL_MAX || 0)); // 0 = every new sign-up; 25 = only the first 25
const LEVEL_SIGNUP = String(process.env.LEVEL_SIGNUP || "1") !== "0";
const SITE_SECRET = String(process.env.SITE_SECRET || "").trim();
const SITE_URL = String(process.env.SITE_URL || "https://outplaylab.co.il").trim().replace(/\/$/, "");
// the level quiz on the site: a new student with no signup link is sent there (the account opens from the quiz signup link)
const QUIZ_URL = String(process.env.QUIZ_URL || "").trim() || SITE_URL + "/quiz.html";
const WHATSAPP_URL = String(process.env.WHATSAPP_URL || "").trim();
const trialsUsed = () => Object.values(PLAYERS).filter((a) => a.trialStart).length;
function accessOf(id) {
  if (!SUBS_ON) return { subs: false, locked: false, tier: 3, bots: { open: true } };
  if (!id) return { subs: true, locked: false, tier: 1, guest: true, bots: { open: true } };
  if (id.kind === "coach") return { subs: true, locked: false, tier: 3, coach: true, bots: { open: true } };
  const a = id.rec, now = Date.now(), bots = botsOf(a);
  if (a.subUntil === undefined || a.subUntil === null) { const l0 = Math.max(1, Math.min(3, +a.tier || 1)); return { subs: true, locked: false, tier: l0, level: l0, sub: true, noEnd: true, bots }; }
  const lv = levelFirst(a); // no level set on it yet (signed up from a session's page): the quiz says
  // a trial opens the lab too only when it was given that way (trialWhat "all", or a trial from before 23.12 with no trialWhat)
  const lt = a.trialWhat === "bots" ? 0 : a.trialUntil || 0;
  const sub = a.subUntil === 0 || a.subUntil > now, trial = !sub && lt > now;
  return { subs: true, locked: !(sub || trial), tier: sub || trial ? lv : 1, level: lv, sub, trial, noEnd: a.subUntil === 0,
    until: sub ? a.subUntil : trial ? lt : Math.max(a.subUntil > 0 ? a.subUntil : 0, lt), bots };
}
// the level of an account that has none set on it (it came from a session's page, not through a level link): the quiz, else the
// level of what was bought (lv), else basics
const levelFirst = (a, lv) => Math.max(1, Math.min(3, +a.tier || (a.intake && +a.intake.level) || +lv || 1));
// a new student who came through a level link: the level, no subscription yet, and the trial (while trials are left)
function startPlan(a, lv) {
  delete a.labLinkOnly; // a level link opens the full lab of that level
  // the bots stay open only if they really were (their own date, or a lab subscription they followed). A new account has
  // neither: splitBots would read that as "no end date", so the check is made before it.
  const hadBots = a.botsUntil > 0 || a.botsUntil === 0 || (a.botsUntil === undefined && (a.subUntil > 0 || a.subUntil === 0));
  splitBots(a); a.tier = lv; a.viaLink = LEVEL_KEY[lv]; a.subUntil = -1; if (!hadBots) a.botsUntil = -1;
  if (!a.level) a.level = lv === 1 ? "basic" : "adv";
}
// the trial opens only for a student who bought live coached sessions (a punch card), once per account (trialOnBuy, below).
// Signing up or doing the quiz alone gives the 5 free practice hands, not a trial.
// an account that already exists and opens a level link: only one that has no plan and no level gets one
// a student with a plan (level link, subscription or a level set in /admin) gets the training lab: gym, library and the bots.
// Students of a coach's room with no plan stay as before: join a room only.
/* products, each with its own entitlement:
   - practice lab: monthly, by level. rec.tier + rec.subUntil (as before).
   - bots: monthly. rec.botsUntil, same values as subUntil (0 = no end, >0 = until, -1 = none).
     An account from before the split has no botsUntil: its bots follow its lab subscription, as they always did,
     and the first change to either product freezes that into its own botsUntil.
   - remote sessions with a coach: a punch card per level (booking.js).
   - the hand report (the analyzer in the browser) opens with the bots.
   A trial (trialUntil) opens the bots and the hand report; the lab too only for a trial given that way (trialWhat). */
function botsOf(a) {
  if (!a) return { open: false };
  const now = Date.now(), v = a.botsUntil === undefined ? a.subUntil : a.botsUntil;
  if (v === undefined || v === null) return { open: true, sub: true, noEnd: true };
  const sub = v === 0 || v > now, trial = !sub && (a.trialUntil || 0) > now;
  return { open: sub || trial, sub, trial, noEnd: v === 0, until: sub ? v : trial ? a.trialUntil : Math.max(v > 0 ? v : 0, a.trialUntil || 0), own: a.botsUntil !== undefined };
}
// before the lab or the bots change on an account from before the split, the bots keep what they had
function splitBots(a) { if (a && a.botsUntil === undefined) a.botsUntil = a.subUntil === undefined || a.subUntil === null ? 0 : a.subUntil; }
// a subscription paid for one product: days added to what is left, or an end date (ms). level only for the lab.
function grantSub(a, product, lv, days, untilIn) {
  const now = Date.now(), set = (cur) => (untilIn > now ? untilIn : Math.max(cur > 0 ? cur : 0, now) + days * 86400000);
  splitBots(a);
  if (product === "lab" || product === "both") { a.tier = lv || levelFirst(a); a.subUntil = set(a.subUntil); delete a.labLinkOnly; }
  if (product === "bots" || product === "both") a.botsUntil = set(a.botsUntil);
  a.disabled = false;
}
/* ---------- first-month settings, set in the admin center (no change on Render needed). Every change goes to the action log.
   trial: what a purchase opens for a few days, once per account: the bots and the hand report (the lab too only with lab on),
          for purchases up to a date. A gift session opens nothing.
   gift:  the first students who come through the group link get one practice session, nothing more.
   card:  from a date, a punch card opens the bots and the hand report for d4 / d8 days from the purchase (d1 for one session).
   valid: how long a load of sessions stays on the card, in months: m1, m4, m8 (null = 3 for a 4-pack, 6 for an 8-pack, a
          single never expires; days saved here before 25.12.2026 are not read). It has nothing to do with card (d4, d8) above.
   minPlayers: null = MIN_PLAYERS.
   prices: the price list for the site, with launch prices between two dates. ---------- */
const CFG_KEY = "outplay_cfg", ALOG_KEY = "outplay_adminlog", GIFT_KEY = "outplay_gift", NOTES_KEY = "outplay_pnotes";
const CFG_DEF = () => ({
  trial: { on: TRIAL_DAYS > 0, days: TRIAL_DAYS || 7, until: "2027-01-31", lab: false, max: TRIAL_MAX },
  gift: { on: true, max: 25 },
  card: { on: true, from: "2027-02-01", d1: 0, d4: 30, d8: 60 },
  valid: null, minPlayers: null,
  topics: { hide: {} }, // topic homework hidden from students: { "3": true }
  prices: { from: "", to: "2027-01-31", pct: { 1: 20, 4: 25, 8: 30 }, reg: {}, fix: { "2-4": 650, "3-4": 790 } },
});
let CFG = CFG_DEF(), ALOG = [], GIFT = { code: "", at: 0, list: [] }, NOTES = {};
function cfgMerge(x) {
  const d = CFG_DEF(); if (!x || typeof x !== "object") return d;
  for (const k of Object.keys(d)) if (x[k] !== undefined) d[k] = d[k] && typeof d[k] === "object" && x[k] && typeof x[k] === "object" ? Object.assign(d[k], x[k]) : x[k];
  return d;
}
const CFG_READY = loadUntilOk("settings", async () => {
  const [c, l, g, n] = await Promise.all([rGetStrict(CFG_KEY), rGetStrict(ALOG_KEY), rGetStrict(GIFT_KEY), rGetStrict(NOTES_KEY)]);
  CFG = cfgMerge(c ? JSON.parse(c) : null);
  const L = l ? JSON.parse(l) : []; ALOG = Array.isArray(L) ? L : [];
  const G = g ? JSON.parse(g) : null; if (G && Array.isArray(G.list)) GIFT = G;
  const N = n ? JSON.parse(n) : null; if (N && typeof N === "object") NOTES = N;
});
const cfgSave = () => rSet(CFG_KEY, JSON.stringify(CFG));
const giftSave = () => rSet(GIFT_KEY, JSON.stringify(GIFT));
// the action log: who did what and when, with the value before and after, and the reason the admin gave
let alogT = null;
function alog(e) {
  ALOG.push(Object.assign({ t: Date.now(), by: "admin" }, e)); if (ALOG.length > 4000) ALOG.splice(0, ALOG.length - 4000);
  if (!alogT) alogT = setTimeout(() => { alogT = null; rSet(ALOG_KEY, JSON.stringify(ALOG)).catch((er) => console.error("admin log save failed:", er.message)); }, 500);
}
const ymdOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const dayStart = (s) => (ymdOk(s) ? new Date(s + "T00:00:00+02:00").getTime() : 0);
const dayEnd = (s) => (ymdOk(s) ? new Date(s + "T23:59:59+02:00").getTime() : 0);
const heDay = (t) => new Date(t).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });
const playerByMail = (email) => { const em = String(email || "").trim().toLowerCase(); return em ? Object.values(PLAYERS).find((x) => String(x.google || "").toLowerCase() === em) || null : null; };

// a purchase (paid, or loaded by hand in the admin center): the trial once, and from the card date the bots and the report.
// Runs before any await, so the payment mail can say what opened. Each purchase counts once (a.buys keeps its time).
function trialOnBuy(a, at, lv) {
  const T = CFG.trial;
  if (!a || !T.on || !(+T.days > 0) || a.trialStart) return false;
  if (+T.max > 0 && trialsUsed() >= +T.max) return false;
  if (T.until && (at || Date.now()) > dayEnd(T.until)) return false;
  const b = botsOf(a); if (b.open && (b.sub || b.noEnd) && !T.lab) return false; // the bots are already open: nothing to try
  if (T.lab && (a.subUntil === 0 || a.subUntil > Date.now()) && b.open && (b.sub || b.noEnd)) return false;
  a.tier = levelFirst(a, lv);
  a.trialStart = Date.now(); a.trialUntil = Date.now() + Math.round(+T.days) * 86400000; a.trialWhat = T.lab ? "all" : "bots"; return true;
}
function cardDaysOf(n) { const C = CFG.card; return n >= 8 ? +C.d8 || 0 : n >= 4 ? +C.d4 || 0 : +C.d1 || 0; }
function cardAccessOnBuy(a, buy) {
  const C = CFG.card; if (!a || !C.on || !buy || !(buy.n > 0)) return 0;
  if (C.from && (buy.t || Date.now()) < dayStart(C.from)) return 0;
  const days = cardDaysOf(buy.n); if (!(days > 0)) return 0;
  splitBots(a); if (a.botsUntil === 0) return 0; // open with no end date already
  a.botsUntil = Math.max(a.botsUntil > 0 ? a.botsUntil : 0, Date.now()) + Math.round(days) * 86400000; a.botsSrc = "card"; return a.botsUntil;
}
const buyKey = (b) => (b && b.t ? `${b.t}:${b.lv || 0}:${b.n}:${b.why || ""}` : "");
function applyBuy(a, buy) {
  if (!a || !buy) return null;
  a.lastGrant = null; // what this purchase opened, for its mail (nothing, until shown otherwise)
  a.buys = Array.isArray(a.buys) ? a.buys : [];
  const key = buyKey(buy), had = a.botsUntil === undefined ? (a.subUntil == null ? 0 : a.subUntil) : a.botsUntil;
  if (key && a.buys.includes(key)) return null;
  if (key) { a.buys.push(key); if (a.buys.length > 80) a.buys.splice(0, a.buys.length - 80); }
  const got = { t: Date.now() };
  if (trialOnBuy(a, buy.t, buy.lv)) got.trial = a.trialUntil;
  const cu = cardAccessOnBuy(a, buy); if (cu) got.card = cu;
  if (cu && key) { const o = {}; for (const [k, v] of Object.entries(a.buyDays || {})) if (a.buys.includes(k)) o[k] = v; o[key] = { d: Math.round(cardDaysOf(buy.n)), was: had }; a.buyDays = o; }
  if (got.trial || got.card) {
    a.lastGrant = got;
    alog({ by: "system", what: got.card ? "access" : "trial", user: a.user, name: a.name, email: a.google || "", to: { trial: got.trial || undefined, bots: got.card || undefined, what: a.trialWhat || undefined }, why: `קנייה של ${buy.n} אימונים` });
  }
  return got;
}
/* a purchase the admin took back whole (a minus by hand) closes what it opened: the trial, once no purchase is left (a real one
   can open it again), and the days of the bots and the report that came with that card. A part taken back closes nothing. */
function undoBuys(a, email) {
  const g = {}, out = a ? booking.buysOut(email) : [], now = Date.now(); if (!out.length) return g;
  if (a.trialStart && a.trialWhat && a.trialUntil > now && !booking.buys(email).length) { g.trial = a.trialUntil; delete a.trialStart; delete a.trialUntil; delete a.trialWhat; }
  for (const b of out) {
    const k = buyKey(b), x = a.buyDays && a.buyDays[k]; if (!x) continue; delete a.buyDays[k];
    if (a.botsSrc !== "card" || !(a.botsUntil > now)) continue; // changed by hand since, or over already
    const v = a.botsUntil - x.d * 86400000; a.botsUntil = v > now ? v : x.was > 0 && x.was <= now ? x.was : -1; g.card = a.botsUntil;
  }
  if (g.trial || g.card !== undefined) { a.lastGrant = null; alog({ by: "system", what: g.trial ? "trial-off" : "access-off", user: a.user, name: a.name, email: a.google || "", from: { trial: g.trial || undefined }, to: { bots: g.card }, why: "כל האימונים של הטעינה הורדו" }); }
  return g;
}
// the line the admin gets after a minus by hand: what closed with it
const backNote = (g) => [g.trial ? "הניסיון שנפתח עם הטעינה הזו נסגר." : "", g.card === undefined ? "" : g.card > Date.now() ? `הימים שהטעינה הזו הוסיפה לבוטים ולדוח ירדו. הם פתוחים עד ${heDay(g.card)}.` : "הבוטים והדוח שנפתחו עם הטעינה הזו נסגרו."].filter(Boolean).join(" ");
// at the start: purchases taken back whole before this rule existed
function buysFix() {
  let n = 0; for (const a of Object.values(PLAYERS)) if (a.google && (a.trialWhat || a.buyDays)) { const g = undoBuys(a, a.google); if (g.trial || g.card !== undefined) n++; }
  if (n) { console.log("access closed for " + n + " purchase(s) that were taken back"); playersSaveSoon(); }
}
// at the start: a level that the first purchase set to basics by default, before it followed the quiz (or what was bought).
// Never where a level link, a lab subscription or the admin set it
function levelsFix() {
  const byAdmin = new Set(ALOG.filter((e) => e.what === "player" && e.act === "tier").map((e) => e.user)); let n = 0;
  for (const a of Object.values(PLAYERS)) {
    if (a.tier !== 1 || !a.trialStart || LEVEL_KEY.includes(a.viaLink) || a.subUntil === 0 || a.subUntil > 0 || byAdmin.has(a.user)) continue;
    const quiz = (a.intake && +a.intake.level) || 0, lv = quiz || (a.google ? Math.max(0, ...booking.buys(a.google).map((b) => +b.lv || 0)) : 0);
    if (!(lv > 1 && lv <= 3)) continue;
    a.tier = lv; n++; alog({ by: "system", what: "player", act: "tier", user: a.user, name: a.name, email: a.google || "", from: { tier: 1 }, to: { tier: lv }, why: quiz ? "הרמה מהשאלון" : "הרמה של הכרטיסייה" });
  }
  if (n) { console.log("level set from the quiz or the punch card for " + n + " account(s)"); playersSaveSoon(); }
}
// how the bots and the report open for this student with a purchase made now: one line, for the locked boxes and the welcome mail
function buyOpensHe(a) {
  const t = booking.now(), T = CFG.trial, C = CFG.card, one = (n) => (n === 1 ? "אימון בודד" : n + " אימונים");
  if (T.on && +T.days > 0 && !(a && a.trialStart) && !(+T.max > 0 && trialsUsed() >= +T.max) && !(T.until && t > dayEnd(T.until)))
    return `${T.lab ? "הם ומעבדת התרגול נפתחים" : "הם נפתחים"} לבד ל-${Math.round(+T.days)} ימי ניסיון עם הקנייה ${a && a.google && booking.buys(a.google).length ? "הבאה" : "הראשונה"} של אימון או כרטיסייה.`;
  const L = [[1, +C.d1 || 0], [4, +C.d4 || 0], [8, +C.d8 || 0]].filter((x) => x[1] > 0);
  return C.on && L.length ? `${C.from && t < dayStart(C.from) ? `מ-${heDay(dayStart(C.from))} הם` : "הם"} נפתחים לבד עם הקנייה: ${L.map(([n, d]) => `${Math.round(d)} יום עם ${one(n)}`).join(", ")}.` : "";
}
// purchases made before the account existed: counted at sign-in
function applyBuys(a, email) { let any = false; for (const b of booking.buys(email)) { const g = applyBuy(a, b); if (g && (g.trial || g.card)) any = true; } return any; }
// the lines the payment mail adds: what this purchase opened (the last two minutes). forAdmin: the same, for the admin center
function buyNote(a, forAdmin) {
  const g = a && a.lastGrant; if (!g || Date.now() - g.t > 120000) return [];
  const what = a.trialWhat === "all" ? "במעבדת התרגול, במשחק מול הבוטים ובדוח הניתוח" : "במשחק מול הבוטים ובדוח הניתוח", who = forAdmin ? "לתלמיד" : "לך";
  const days = Math.max(1, Math.round(((a.trialUntil || 0) - (a.trialStart || 0)) / 86400000)) || CFG.trial.days, out = [];
  if (g.trial) out.push(`עם הקנייה נפתחו ${who} ${days} ימי ניסיון ${what}, עד ${heDay(g.trial)}.`);
  if (g.card) out.push(`עם הכרטיסייה פתוחים ${who} המשחק מול הבוטים ודוח הניתוח, עד ${heDay(g.card)}.`);
  return out;
}

/* the group link for the first students: /g/<code> leads to the quiz on the site (with ?g=<code>, for the site to send back)
   and marks the browser. A place is kept by the quiz's finish time when the site sends the mark, else at the first sign-in.
   The gift is one practice session at the student's level, loaded at the first Google sign-in, with a mail on how to book. */
const giftUsed = () => GIFT.list.filter((x) => x.st === "wait" || x.st === "given").length;
const grpOf = (req) => { const c = verify(cookieOf(req, "op_grp")); return c && c.kind === "grp" && GIFT.code && c.val === GIFT.code ? c.val : ""; };
function giftReserve(o) { // o: { id, ts, email, name, lv, user }
  if (!CFG.gift.on || !GIFT.code) return null;
  const ex = GIFT.list.find((x) => (o.id && x.id === o.id) || (o.email && x.email && x.email === o.email) || (o.user && x.user === o.user));
  if (ex) return ex.st === "out" ? null : ex;
  if (giftUsed() >= Math.max(0, +CFG.gift.max || 0)) return null;
  const row = { id: o.id || "s" + crypto.randomBytes(5).toString("hex"), ts: o.ts || Date.now(), email: o.email || "", name: o.name || "", lv: o.lv || 0, user: o.user || "", st: "wait", src: o.src || "quiz" };
  GIFT.list.push(row); GIFT.list.sort((x, y) => (x.ts || 0) - (y.ts || 0)); return row;
}
async function giftGive(a, row, by) {
  const email = String(a.google || row.email || "").toLowerCase(); if (!email) return false;
  const lv = Math.max(1, Math.min(3, +a.tier || (a.intake && +a.intake.level) || +row.lv || 1));
  row.st = "given"; row.given = Date.now(); row.user = a.user; row.email = email; row.lv = lv; if (!row.name) row.name = a.name;
  a.gift = { t: row.given, lv };
  await booking.gift(email, a.user, a.name, lv);
  alog({ by: by || "system", what: "gift", user: a.user, name: a.name, email, to: { n: 1, lv }, why: by === "admin" ? row.why || "" : "מהקישור של הקבוצה" });
  return true;
}
// at sign-in (and when a signed-in student comes back through a link): a kept place, or the group mark on this browser
async function giftCheck(a, email, req) {
  if (!a || a.gift || !CFG.gift.on || !GIFT.code) return false;
  const em = String(email || a.google || "").toLowerCase(); if (!em) return false;
  let row = GIFT.list.find((x) => x.st === "wait" && ((a.intake && x.id === a.intake.id) || (x.email && x.email === em) || x.user === a.user));
  if (!row && req && grpOf(req)) row = giftReserve({ ts: (a.intake && a.intake.ts) || Date.now(), email: em, name: a.name, user: a.user, lv: +a.tier || 0, src: "link" });
  if (!row || row.st !== "wait") return false;
  const ok = await giftGive(a, row);
  if (ok) { await giftSave(); await playersSaveNow(); }
  return ok;
}
// the price list for the site (GET /api/public/prices): the regular price, and the launch price between the two dates
// (a fixed price, or the regular price less the pack's percent, rounded to whole shekels). Only prices that were filled in.
function pricesOut(now) {
  const t = now || Date.now(), P = CFG.prices, on = !!(P.from || P.to) && (!P.from || t >= dayStart(P.from)) && (!P.to || t <= dayEnd(P.to)), items = [];
  for (const lv of [1, 2, 3]) for (const n of [1, 4, 8]) {
    const k = lv + "-" + n, reg = +P.reg[k] > 0 ? Math.round(+P.reg[k]) : null, fix = +P.fix[k] > 0 ? Math.round(+P.fix[k]) : null, pct = +P.pct[n] || 0;
    const launch = fix || (reg && pct > 0 ? Math.round(reg * (1 - pct / 100)) : null);
    if (!reg && !launch) continue;
    const price = on && launch ? launch : reg; if (!price) continue; // after the launch, only prices with a regular price
    items.push({ level: LEVEL_KEY[lv], levelHe: LEVEL_HE[lv], sessions: n, price, regular: reg, launch, off: on && launch && reg ? Math.round((1 - launch / reg) * 100) : null });
  }
  return { ok: true, currency: "ILS", launch: { on, from: P.from || null, to: P.to || null }, items };
}

const PRODUCTS = ["lab", "bots", "both"];
const TABLE_PREF_KEYS = ["qb", "hs", "deck", "size", "rng", "unit", "pre", "post", "theme", "bg", "face", "back", "anim", "sound", "preact", "hud4"];
const hasPlan = (a) => !!a && ((a.subUntil !== undefined && a.subUntil !== null) || !!a.tier || !!a.trialStart || a.botsUntil !== undefined);
function applyLink(a, lv) { if (a.labLinkOnly || ((a.subUntil === undefined || a.subUntil === null) && !a.tier)) startPlan(a, lv); }
function joinOf(req) {
  const c = verify(cookieOf(req, "op_join")); if (!c || c.kind !== "join") return null;
  const [l, q] = String(c.val).split("~"), lv = lvOf(l); return lv ? { lv, q: String(q || "").replace(/[^a-f0-9]/g, "").slice(0, 32) } : null;
}
const joinClear = `op_join=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
const withCookies = (h, ...more) => ({ "Set-Cookie": [].concat(h && h["Set-Cookie"] ? h["Set-Cookie"] : [], ...more) });

/* topics a student works on, by level; each one opens a gym module */
const TOPICS = {
  1: [{ id: "whybet", he: "סיבה לכל הימור: ואליו או בלוף", mod: "whybet" }, { id: "plan", he: "תכנון יד: לדעת מה עושים בטרן כבר כשמהמרים בפלופ", mod: "pro" },
      { id: "aggr", he: "אגרסיביות אחרי הפלופ: לקחת את הקופות שהיריבים מוותרים עליהן", mod: "whybet" }, { id: "pre", he: "פריפלופ פשוט: אילו ידיים פותחים מכל עמדה", mod: "real" },
      { id: "odds", he: "מחיר הקופה: מתי משלמים עם דרואו", mod: "odds" }, { id: "push", he: "פוש או פולד עם ערימה קצרה", mod: "push" },
      { id: "cashpre", he: "קאש 100BB: אילו ידיים פותחים מכל עמדה", mod: "cash" }],
  2: [{ id: "bbdef", he: "הגנה מה-BB: פולד, משלם או 3-bet", mod: "bbdef" }, { id: "cbet", he: "c-bet או צ'ק: מתי ממשיכים להמר אחרי הפלופ", mod: "realp" },
      { id: "vs3bet", he: "פוטים של 3-bet: מה עושים אחרי שקיבלת 3-bet", mod: "vs3bet" }, { id: "mdf", he: "MDF: כמה צריך להגן מול הימור", mod: "odds" },
      { id: "range", he: "טווח פוש לפי עמדה", mod: "range" }, { id: "call", he: "תשלום מול אול-אין לפי EV", mod: "call" },
      { id: "resteal", he: "ריסטיל: אול-אין מה-BB מול פתיחה ב-12-25BB", mod: "resteal" },
      { id: "cashvs", he: "קאש 100BB: פולד, משלם או 3-bet מול פתיחה", mod: "cash" }],
  3: [{ id: "solver", he: "ICM ושולחן גמר: כשהפרסים קובעים, לא רק הצ'יפים", mod: "icm" }, { id: "combo", he: "קומבינטוריקה ובלוקרים", mod: "combo" },
      { id: "deep", he: "ניתוח עמוק של פלופ, טרן וריבר", mod: "realp" }, { id: "balance", he: "איזון טווחים: כמה ואליו מול כמה בלופים", mod: "combo" },
      { id: "cashvs3", he: "קאש 100BB: פריפלופ מכל עמדה, כולל הגנה מהבליינדים", mod: "cash" }],
};
// the site may send topic ids it chose, and answers marked right or wrong by topic; otherwise the level's first three
function pickTopics(lv, b) {
  const cat = TOPICS[lv], w = {}; cat.forEach((t, i) => (w[t.id] = (cat.length - i) * 0.01));
  (Array.isArray(b.topics) ? b.topics : []).slice(0, 6).forEach((t, i) => { if (w[t] !== undefined) w[t] += 10 - i; });
  const ans = Array.isArray(b.answers) ? b.answers : [];
  for (const x of ans) if (x && typeof x === "object" && w[x.topic] !== undefined) w[x.topic] += (x.ok === false || x.correct === false) ? 2 : (x.ok === true || x.correct === true) ? -0.5 : 0;
  return cat.slice().sort((x, y) => w[y.id] - w[x.id]).slice(0, 3).map((t) => t.id);
}
function planOut(a) {
  const q = a && a.intake; if (!q) return null;
  const lv = Math.max(1, Math.min(3, +q.level || 1)), cat = TOPICS[lv];
  const topics = (q.topics || []).map((id) => cat.find((t) => t.id === id)).filter(Boolean);
  return { level: lv, levelHe: LEVEL_HE[lv], topics, challenge: topics[0] ? { mod: topics[0].mod, lv } : null };
}
// the site's quiz score: a number (14) or text with the total ("24/34"); kept as sent and as numbers
function quizScore(v) {
  if (typeof v === "number" && isFinite(v)) { const n = Math.round(v * 10) / 10; return { score: n, max: null, text: String(n) }; }
  if (typeof v !== "string" || !v.trim()) return { score: null, max: null, text: null };
  const t = v.trim().slice(0, 20), m = /^(\d+(?:\.\d+)?)\s*(?:\/|מתוך)\s*(\d+(?:\.\d+)?)$/.exec(t);
  if (m) { const x = +m[1], y = +m[2]; return { score: x, max: y > 0 ? y : null, text: m[1] + "/" + m[2] }; }
  if (/^\d+(?:\.\d+)?%?$/.test(t)) return { score: parseFloat(t), max: /%$/.test(t) ? 100 : null, text: t };
  return { score: null, max: null, text: cleanName(t) || null };
}
const normName = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9\u0590-\u05ff]+/g, "");
/* quiz levels: the rules of the site's quiz (15 questions, 34 points), one source for the platform and the site.
   Part A background (max 4), part B concepts and decisions (max 22), part C hand reading (max 8).
   top: B+C >= topBC and C >= topC, and a coach confirms in a short call; advanced: total >= adv (A counts);
   basic below adv, and from `near` it is "close to advanced"; the basic track (after the gate at question 5) is always basic, out of basicMax.
   Set in /admin. The site sends the part scores; with only a total and a level, the site's level stands. */
const QR_DEF = { max: 34, aMax: 4, bMax: 22, cMax: 8, adv: 24, near: 17, topBC: 28, topC: 8, basicMax: 20 };
let QRANGES = null;
async function qrGet() {
  if (QRANGES) return QRANGES;
  let x = null; try { const r = await rGet("outplay_qranges"); x = r ? JSON.parse(r) : null; } catch {}
  QRANGES = Object.assign({}, QR_DEF, x && x.v === 2 ? x : {}); return QRANGES;
}
const qrOk = (R) => R.adv > 0 && R.adv <= R.max && R.near >= 0 && R.near < R.adv && R.topBC > 0 && R.topBC <= R.bMax + R.cMax && R.topC >= 0 && R.topC <= R.cMax && R.basicMax > 0;
function quizParts(b) {
  const P = b && typeof b.parts === "object" && b.parts ? b.parts : {}, n = (v) => (v === "" || v == null ? null : +v);
  const t = String((b && b.track) || "").toLowerCase();
  return { a: n(P.a), b: n(P.b), c: n(P.c), track: t === "basic" ? "basic" : t === "full" ? "full" : null };
}
// { lv, rule, near, topPending, total } by the rules, or null when the part scores are missing
function levelByRules(R, P) {
  if (P.track === "basic") return { lv: 1, rule: "basicTrack" };
  const ok = (x, m) => typeof x === "number" && isFinite(x) && x >= 0 && x <= m;
  if (!ok(P.a, R.aMax) || !ok(P.b, R.bMax) || !ok(P.c, R.cMax)) return null;
  const total = P.a + P.b + P.c;
  if (P.b + P.c >= R.topBC && P.c >= R.topC) return { lv: 3, rule: "top", topPending: true, total };
  if (total >= R.adv) return { lv: 2, rule: "advanced", total };
  return { lv: 1, rule: "basic", near: total >= R.near, total };
}
// only a total (no parts, no level from the site): advanced or basic by the total; top needs the parts
function levelOfScore(R, sc) {
  if (!sc || typeof sc.score !== "number" || !isFinite(sc.score)) return 0;
  const x = sc.max && sc.max !== R.max ? (sc.score * R.max) / sc.max : sc.score;
  if (x < 0 || x > R.max + 1e-9) return 0;
  return x >= R.adv - 1e-9 ? 2 : 1;
}
const qrOut = (R) => ({
  max: R.max, parts: { a: R.aMax, b: R.bMax, c: R.cMax }, basicTrackMax: R.basicMax,
  rules: { top: { bcMin: R.topBC, bcOf: R.bMax + R.cMax, cMin: R.topC, cOf: R.cMax, coachConfirms: true }, advanced: { totalMin: R.adv }, basic: { totalBelow: R.adv, nearFrom: R.near, nearTo: R.adv - 1 }, basicTrack: { always: "basic", max: R.basicMax } },
  levels: [
    { level: "basic", he: LEVEL_HE[1], from: 0, to: R.adv - 1, text: `מתחת ל-${R.adv}. בין ${R.near} ל-${R.adv - 1}: בסיס עם הערה "קרוב למתקדמים"` },
    { level: "advanced", he: LEVEL_HE[2], from: R.adv, to: R.max, text: `${R.adv} ומעלה מתוך ${R.max}` },
    { level: "top", he: LEVEL_HE[3], from: null, to: null, text: `לפחות ${R.topBC} מתוך ${R.bMax + R.cMax} בחלקים ב' ו-ג', וגם ${R.topC} מתוך ${R.cMax} בקריאת יד. מאמן מאשר בשיחה קצרה` },
  ],
});
async function quizIdx(strict) { const r = strict ? await rGetStrict("outplay_quizidx") : await rGet("outplay_quizidx"); let x = []; try { x = r ? JSON.parse(r) : []; } catch {} return Array.isArray(x) ? x : []; }
// first login: match the quiz by the id in the sign-up link, else by e-mail, else by a name that only one open quiz has
async function claimQuiz(a, { q, email, name }) {
  if (a.intake) return false;
  const idx = await quizIdx(), open = idx.filter((x) => !x.by), em = String(email || "").toLowerCase();
  let hit = q ? open.find((x) => x.id === q) : null;
  if (!hit && em) hit = open.filter((x) => x.email && x.email === em).pop();
  if (!hit && name) { const n = normName(name), c = open.filter((x) => n.length > 2 && x.nameN === n && Date.now() - x.ts < 45 * 86400000); if (c.length === 1) hit = c[0]; }
  if (!hit) return false;
  let rec = null; try { const r = await rGet("outplay_quiz:" + hit.id); rec = r ? JSON.parse(r) : null; } catch {}
  if (!rec) return false;
  a.intake = { id: rec.id, ts: rec.ts, level: rec.level, topics: rec.topics, score: rec.score == null ? null : rec.score, scoreMax: rec.scoreMax || null, scoreText: rec.scoreText || (rec.score == null ? null : String(rec.score)), phone: rec.phone || "", parts: rec.parts || undefined, track: rec.track || undefined, near: rec.near || undefined, topPending: rec.topPending || undefined };
  if (!a.level) a.level = rec.level === 1 ? "basic" : "adv";
  hit.by = a.user; rec.by = a.user;
  try { await rSet("outplay_quizidx", JSON.stringify(idx)); await rSet("outplay_quiz:" + rec.id, JSON.stringify(rec)); } catch (e) { console.error("quiz claim save", e.message); }
  return true;
}
// a subscription paid on the site, waiting for a student who has not signed in yet
async function subPending(a, email) {
  const em = String(email || "").toLowerCase(); if (!em) return false;
  const r = await rGet("outplay_subpend:" + em); if (!r) return false;
  let x = null; try { x = JSON.parse(r); } catch {} if (!x) return false;
  if (x.lab || x.bots) { splitBots(a); if (x.lab) { a.tier = x.lab.level || levelFirst(a); a.subUntil = x.lab.until; } if (x.bots) a.botsUntil = x.bots.until; if (x.lab && !x.bots && a.botsUntil === undefined) a.botsUntil = -1; if (x.bots && !x.lab && (a.subUntil === undefined || a.subUntil === null)) a.subUntil = -1; }
  else { if (x.level) a.tier = x.level; a.subUntil = x.until; } // from before the split: one subscription for both
  await rDel("outplay_subpend:" + em); return true;
}
async function subPendAdd(email, product, lv, days, untilIn) {
  const key = "outplay_subpend:" + email; let x = {}; const raw = await rGetStrict(key); try { x = raw ? JSON.parse(raw) : {}; } catch {}
  if (x.until && !x.lab && !x.bots) x = { lab: { level: x.level || 0, until: x.until }, bots: { until: x.until } };
  const now = Date.now(), set = (cur) => (untilIn > now ? untilIn : Math.max(cur > 0 ? cur : 0, now) + days * 86400000);
  if (product === "lab" || product === "both") x.lab = { level: lv || (x.lab && x.lab.level) || 0, until: set(x.lab && x.lab.until) };
  if (product === "bots" || product === "both") x.bots = { until: set(x.bots && x.bots.until) };
  x.ts = now; await rSet(key, JSON.stringify(x)); return x;
}
const siteSigOk = (req, raw) => { const sig = String(req.headers["x-outplay-signature"] || "").replace(/^sha256=/i, "").trim().toLowerCase(); return !!SITE_SECRET && tokEq(sig, crypto.createHmac("sha256", SITE_SECRET).update(raw).digest("hex")); };

/* upcoming sessions per level (set in /admin), for the "next session" block in the mail after each session */
let SCHED = null;
async function schedGet() { if (SCHED) return SCHED; let r; try { r = await rGetStrict("outplay_sched"); } catch (e) { console.error("schedule read failed:", e.message); return []; } try { SCHED = r ? JSON.parse(r) : []; } catch { SCHED = []; } if (!Array.isArray(SCHED)) SCHED = []; return SCHED; }
async function schedSave() { if (!Array.isArray(SCHED)) throw new Error("schedule not loaded"); await rSet("outplay_sched", JSON.stringify(SCHED)); }
const levelOfPlayer = (a) => +a.tier || (a.intake && +a.intake.level) || (a.level === "adv" ? 2 : 1);
async function nextSession(lv) { const now = Date.now(); return (await schedGet()).filter((s) => s.ts > now && (!s.lv || booking.sitsIn(lv).includes(s.lv))).sort((x, y) => x.ts - y.ts)[0] || null; }
const whenHe = (ts) => { try { return new Date(ts).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", weekday: "long", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return new Date(ts).toISOString().slice(0, 16).replace("T", " "); } };
/* ---------- league v1: a monthly league per level, with gold / silver / bronze divisions ----------
   Points only for right answers: 10 x difficulty (1-3) x streak bonus (+5% a day in a row, up to +50%), capped per day.
   A hand or exercise that was already counted this month gives no points again. At month end the top 2 of each
   division move up and the bottom 2 move down. Moving a student to another training group stays the coach's call. */
const LG_DIVS = ["bronze", "silver", "gold"], LG_HE = { gold: "זהב", silver: "כסף", bronze: "ארד" };
const LG_CAP = Math.max(50, Math.round(+process.env.LEAGUE_DAY_CAP || 300));
const ilDay = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
const lgMonthOf = (t) => ilDay(t).slice(0, 7);
const lgPrevMonth = (m) => { let [y, mo] = m.split("-").map(Number); mo--; if (!mo) { mo = 12; y--; } return y + "-" + String(mo).padStart(2, "0"); };
const lgDaysLeft = () => { const d = new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Jerusalem" })); return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate() + 1; };
const LGC = {};
async function lgGet(m) { if (LGC[m]) return LGC[m]; let d = null; const r = await rGetStrict("outplay_league:" + m); try { d = r ? JSON.parse(r) : null; } catch {} return (LGC[m] = d && d.rows ? d : { month: m, rows: {}, prizes: {} }); }
async function lgSave(m) { await rSet("outplay_league:" + m, JSON.stringify(LGC[m])); }
const lgTimers = {}; const lgSaveSoon = (m) => { clearTimeout(lgTimers[m]); lgTimers[m] = setTimeout(() => lgSave(m).catch((e) => console.error("league save", e.message)), 1500); };
function lgDivOf(a) { const lv = levelOfPlayer(a); if (a.lgLv !== lv) { a.lgLv = lv; a.lgDiv = "bronze"; } return LG_DIVS.includes(a.lgDiv) ? a.lgDiv : (a.lgDiv = "bronze"); }
const lgAcc = (r) => (r && r.n ? r.ok / r.n : 0);
function lgTables(doc) { // { lv: { div: [rows sorted] } }, rows that scored only
  const T = {}; for (const [u, r] of Object.entries(doc.rows)) { if (!r.pts) continue; ((T[r.lv] = T[r.lv] || {})[r.div] = T[r.lv][r.div] || []).push(Object.assign({ user: u }, r)); }
  for (const lv in T) for (const dv in T[lv]) T[lv][dv].sort((x, y) => y.pts - x.pts || lgAcc(y) - lgAcc(x));
  return T;
}
function lgMoves(list, div) { // top 2 up, bottom 2 down (only with enough players in the division)
  const i = LG_DIVS.indexOf(div), up = i < 2 && list.length >= 3 ? list.slice(0, 2).map((r) => r.user) : [], down = i > 0 && list.length >= 5 ? list.slice(-2).map((r) => r.user) : [];
  return { up, down };
}
let lgRolling = null;
async function lgRoll() { // apply last month's moves once, the first time anyone touches the league in a new month
  const prev = lgPrevMonth(lgMonthOf(Date.now()));
  let done = null; try { done = await rGetStrict("outplay_league_rolled"); } catch (e) { console.error("league read failed:", e.message); return; }
  if (done === prev) return;
  if (lgRolling) return lgRolling;
  lgRolling = (async () => {
    const doc = await lgGet(prev), T = lgTables(doc), moves = {};
    for (const lv in T) for (const dv in T[lv]) { const mv = lgMoves(T[lv][dv], dv), i = LG_DIVS.indexOf(dv);
      for (const u of mv.up) { const a = PLAYERS[u]; if (a && a.lgLv === +lv) { a.lgDiv = LG_DIVS[i + 1]; moves[u] = "up"; } }
      for (const u of mv.down) { const a = PLAYERS[u]; if (a && a.lgLv === +lv) { a.lgDiv = LG_DIVS[i - 1]; moves[u] = "down"; } } }
    doc.closed = { ts: Date.now(), moves }; LGC[prev] = doc;
    if (Object.keys(doc.rows).length) await lgSave(prev);
    await rSet("outplay_league_rolled", prev); playersSaveSoon();
  })().finally(() => { lgRolling = null; });
  return lgRolling;
}
// biggest improvement per level: accuracy this month against last month, at least 30 answers in both
async function lgImprove(m) {
  const doc = await lgGet(m), pd = await lgGet(lgPrevMonth(m)), out = {};
  for (const [u, r] of Object.entries(doc.rows)) { const p = pd.rows[u]; if (!p || r.n < 30 || p.n < 30) continue;
    const dlt = lgAcc(r) - lgAcc(p); if (dlt > 0 && (!out[r.lv] || dlt > out[r.lv].delta)) out[r.lv] = { user: u, name: (PLAYERS[u] || {}).name || u, delta: Math.round(dlt * 1000) / 10 }; }
  return out;
}
async function lgAdd(a, items) {
  await lgRoll();
  const now = Date.now(), m = lgMonthOf(now), day = ilDay(now), doc = await lgGet(m), lv = levelOfPlayer(a), div = lgDivOf(a);
  const r = (doc.rows[a.user] = doc.rows[a.user] || { lv, div, pts: 0, n: 0, ok: 0, days: {}, keys: [] });
  r.lv = lv; r.div = div; r.name = a.name;
  const st = (a.lgStreak = a.lgStreak || { day: "", n: 0 });
  if (st.day !== day) { st.n = st.day === ilDay(now - 86400000) ? st.n + 1 : 1; st.day = day; }
  const mult = 1 + 0.05 * Math.min(10, st.n - 1), keys = new Set(r.keys);
  let got = 0, rep = 0;
  for (const it of items) {
    const k = String(it.k || "").slice(0, 100), d = Math.max(1, Math.min(3, Math.round(+it.d || 1)));
    if (!k) continue; if (keys.has(k)) { rep++; continue; }
    // a block of decisions from a session vs the bots: points by its score (50+) and by how hard its spots were,
    // at most half of the daily cap. Kept apart from the exercise accuracy.
    if (k.startsWith("play:") || it.kind === "play") {
      if (it.kind !== "play" || !k.startsWith("play:")) continue;
      const w = Math.max(0, Math.min(1, +it.w || 0)), nd = Math.max(0, Math.min(10, Math.round(+it.n || 0)));
      if (nd < 5) continue;
      keys.add(k); const pl = (r.play = r.play || { n: 0, s: 0 }); pl.n++; pl.s += Math.round(w * 100);
      if (w < 0.5) continue;
      const pd = (r.pday = r.pday || {}), room = Math.min(LG_CAP - (r.days[day] || 0), Math.floor(LG_CAP / 2) - (pd[day] || 0)); if (room <= 0) continue;
      const hard = Math.max(0.5, Math.min(1.5, +it.h || 1)); // spot difficulty: close spots count more, clear ones less
      const p = Math.min(room, Math.round(3 * nd * Math.min(2, d) * mult * w * hard)); r.days[day] = (r.days[day] || 0) + p; pd[day] = (pd[day] || 0) + p; r.pts += p; got += p;
      continue;
    }
    keys.add(k); r.n++; if (!it.ok) continue; r.ok++;
    const room = LG_CAP - (r.days[day] || 0); if (room <= 0) continue;
    const p = Math.min(room, Math.round(10 * d * mult)); r.days[day] = (r.days[day] || 0) + p; r.pts += p; got += p;
  }
  r.keys = [...keys].slice(-5000); lgSaveSoon(m); playersSaveSoon();
  return { got, rep, cap: (r.days[day] || 0) >= LG_CAP };
}
async function lgMe(a) {
  await lgRoll();
  const m = lgMonthOf(Date.now()), doc = await lgGet(m), lv = levelOfPlayer(a), div = lgDivOf(a), T = lgTables(doc);
  const list = ((T[lv] || {})[div]) || [], me = doc.rows[a.user], i = list.findIndex((x) => x.user === a.user);
  const prev = (await lgGet(lgPrevMonth(m))).closed, mv = prev && prev.moves ? prev.moves[a.user] : null, imp = (await lgImprove(m))[lv];
  return { month: m, daysLeft: lgDaysLeft(), lv, levelHe: LEVEL_HE[lv], div, divHe: LG_HE[div], pts: me ? me.pts : 0, n: me ? me.n : 0, acc: me && me.n ? Math.round(lgAcc(me) * 100) : null,
    rank: i >= 0 ? i + 1 : null, of: list.length, streak: (a.lgStreak && a.lgStreak.day === ilDay(Date.now()) || (a.lgStreak && a.lgStreak.day === ilDay(Date.now() - 86400000))) ? a.lgStreak.n : 0,
    cap: LG_CAP, today: me ? me.days[ilDay(Date.now())] || 0 : 0, moved: mv || null, play: me && me.play && me.play.n ? { n: me.play.n, avg: Math.round(me.play.s / me.play.n) } : null,
    top: list.slice(0, 5).map((x, k) => ({ rank: k + 1, name: String(x.name || "").split(" ")[0] || "שחקן", pts: x.pts, me: x.user === a.user })),
    improve: imp ? { name: String(imp.name).split(" ")[0], delta: imp.delta, me: imp.user === a.user } : null };
}
// display names: no markup characters, no control characters
const cleanName = (x) => String(x == null ? "" : x).replace(/[<>&"'`\\\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
const safeName = (x) => String(x || "").replace(/[^\w.\-\u0590-\u05FF ]+/g, "_").slice(0, 120) || "file";
const MAIL_ON = !!(MAIL_FROM && (process.env.RESEND_API_KEY || (SMTP_LOGIN.host && SMTP_LOGIN.user && SMTP_LOGIN.pass)));
/* the coaching topics (content/homework.json, through topics.js): the topic of a live session, the task after it, the goal
   for the next session and the question for each key hand. The stats shown with each topic: TOPIC_ST. */
const TOPIC_ST = { 1: ["cb", "pfr"], 2: ["vpip", "f3"], 3: ["cb", "wtsd"], 4: ["b3", "f3"], 5: ["wtsd", "wsd"], 6: ["cb", "pfr"], 7: ["wtsd", "wsd"], 8: ["vpip", "pfr"] };
const LESSONS = [null];
for (const t of TP.list) LESSONS[t.id] = { t: t.title, sub: t.sub || "", hw: t.task || "", kpi: t.kpi || "", ask: t.ask || "", st: TOPIC_ST[t.id] || ["vpip", "pfr"], levels: t.levels.slice() };
const TOPIC_N = TP.list.length ? TP.list[TP.list.length - 1].id : 0;
// summaries from before the topics kept the old list of 6 lessons: 1-3 are the same topics, the old 4 (the river) is topic 5,
// and the old 5-6 (bubble, big stack) have no topic now
const OLD_TOPIC = [0, 1, 2, 3, 5, 0, 0];
const topicOf = (d) => { if (!d) return 0; const t = d.topic != null ? Math.round(+d.topic) || 0 : OLD_TOPIC[Math.round(+d.lesson) || 0] || 0; return LESSONS[t] ? t : 0; };
// the topic from the coach room: "topic" (the topics), or "lesson" from a page that still has the old list of 6
const topicIn = (b) => (b.topic != null ? Math.max(0, Math.min(TOPIC_N, Math.round(+b.topic) || 0)) : OLD_TOPIC[Math.max(0, Math.min(6, Math.round(+b.lesson) || 0))] || 0);
const topicHidden = (tid) => !!(CFG && CFG.topics && CFG.topics.hide && CFG.topics.hide[tid]);
const STAT_LABELS = { vpip: "VPIP", pfr: "PFR", b3: "3-bet", ats: "סטיל", f3: "פולד מול 3-bet", cb: "c-bet", wtsd: "הגעה לשואודאון", wsd: "ניצחון בשואודאון" };
const pct1 = (a, b) => (b > 0 ? Math.round(1000 * (a || 0) / b) / 10 : null);
function styleOf(st) {
  const h = st.hands || 0;
  const S = { vpip: pct1(st.vpip, h), pfr: pct1(st.pfr, h), b3: pct1(st.b3, st.opp3), ats: pct1(st.ats, st.oppAts), f3: pct1(st.f3, st.oppF3), cb: pct1(st.cb, st.oppCb), fcb: pct1(st.fcb, st.oppFcb), wtsd: pct1(st.wtsd, st.sawFlop), wsd: pct1(st.wsd, st.wtsd) };
  if (h < 15 || S.vpip == null) return { label: "עדיין אין מספיק ידיים לאבחון סגנון", desc: "שחקו עוד כמה עשרות ידיים כדי שנוכל לתאר את הסגנון שלכם בדיוק.", tips: [], S };
  const t = S.vpip < 18 ? 0 : S.vpip < 27 ? 1 : S.vpip < 40 ? 2 : 3;
  const ratio = S.vpip > 0 ? (S.pfr || 0) / S.vpip : 0, a = ratio < 0.5 ? 0 : ratio < 0.75 ? 1 : 2;
  const L = [["טייט-פסיבי", "טייט", "טייט-אגרסיבי (TAG)"], ["מאוזן-פסיבי", "מאוזן", "אגרסיבי מאוזן"], ["לוז-פסיבי (משלם הרבה)", "לוז", "לוז-אגרסיבי (LAG)"], ["משחק יותר מדי ידיים, בעיקר בתשלום", "משחק יותר מדי ידיים", "משחק יותר מדי ידיים באגרסיה"]];
  const T = ["נכנסים לקופה עם טווח צר", "נכנסים לקופה עם טווח סטנדרטי", "נכנסים לקופה עם טווח רחב", "נכנסים לקופה כמעט עם כל יד"], A = ["ובעיקר נכנסים לקופה בתשלום ולא ברייז.", "עם שילוב בריא של תשלום ורייז.", "ובעיקר נכנסים לקופה ברייז ולא בתשלום."];
  const tips = [];
  if (S.vpip > 30 && a === 0) tips.push("משלמים הרבה בלי יוזמה: נסו לפתוח ברייז יותר ידיים טובות במקום לשלם.");
  if (S.vpip < 14) tips.push("הטווח צר מאוד: אפשר להוסיף ידיים בעמדה מאוחרת.");
  if (S.vpip > 40) tips.push("הטווח רחב מדי: צמצמו ידיים חלשות מעמדה מוקדמת.");
  if (S.f3 != null && st.oppF3 >= 4 && S.f3 > 70) tips.push("מקפלים יותר מדי מול 3-bet: קל לנצל את זה.");
  if (S.cb != null && st.oppCb >= 4 && S.cb < 40) tips.push("c-bet נמוך: שווה לשקול c-bet יותר בפלופים שמתאימים לטווח שלכם.");
  if (S.cb != null && st.oppCb >= 4 && S.cb > 85) tips.push("c-bet כמעט תמיד: גוונו עם צ'ק בפלופים רטובים.");
  if (S.wtsd != null && st.sawFlop >= 6 && S.wtsd > 33 && (S.wsd == null || S.wsd < 48)) tips.push("מגיעים לשואודאון הרבה ומפסידים בו: נסו לוותר על זוגות חלשים מול לחץ.");
  if (S.b3 != null && st.opp3 >= 6 && S.b3 < 4) tips.push("מעט 3-bet: הוסיפו 3-bet עם ידיים חזקות ובלופים נבחרים.");
  if (!tips.length) tips.push("המשיכו כך, והתמקדו בניתוח הידיים הגדולות עם המאמן.");
  return { label: L[t][a], desc: T[t] + " " + A[a], tips: tips.slice(0, 3), S };
}
const escH = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// a text for the page and the mail: "3-bet" keeps its own order in a Hebrew line (without the mark it is shown as "bet-3")
const txH = (t) => escH(t).replace(/(^|[^A-Za-z0-9.,\u200E\u2066])(?=\d+-[A-Za-z])/g, "$1\u200E");
function lessonBlock(d) {
  const tid = topicOf(d), L = LESSONS[tid]; if (!L) return "";
  const S = (d.style && d.style.S) || {}, f = (v) => (v == null ? "-" : v + "%");
  const chips = L.st.filter((k) => S[k] != null).map((k) => `<span>${txH(STAT_LABELS[k])}:\u200f <b>${f(S[k])}</b></span>`).join("");
  const dt = (ms) => new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(ms));
  const H = (Array.isArray(d.labHw) ? d.labHw : []).find((x) => x.mod === "tq" + tid) || null;
  const hw = topicHidden(tid) ? "" : `<div class="kp"><b>שיעורי הבית של הנושא</b>${H ? `${H.n} שאלות במעבדה, עם הסבר אחרי כל תשובה. להגיש עד \u2066${dt(H.due)}\u2069.` : "שאלות במעבדה על הנושא, עם הסבר אחרי כל תשובה."}</div>
<p style="margin:12px 0 0"><a href="/lab/hw/${tid}" style="display:inline-block;background:#22D160;color:#03140A;font-weight:800;text-decoration:none;border-radius:12px;padding:10px 20px">לשיעורי הבית של הנושא</a></p>`;
  return `<div class="card lsn"><span class="tg">הנושא של האימון</span><h2 style="margin-bottom:2px">${txH(L.t)}</h2><p style="margin:0;color:#A3AFA9">${txH(L.sub)}</p>
<div class="kp"><b>המשימה אחרי האימון</b>${txH(L.hw)}</div>
<div class="kp"><b>היעד לאימון הבא</b>${txH(L.kpi)}</div>${chips ? `<div class="chips">${chips}</div>` : ""}${hw}</div>`;
}
// the same card in the mail after the session
function topicMail(d, url, hw) {
  const tid = topicOf(d), L = LESSONS[tid]; if (!L) return "";
  const open = !topicHidden(tid);
  const row = (k, v) => `<div style="font-size:14px;line-height:1.55;color:${BR.tx};margin:0 0 6px"><b style="color:${BR.gr}">${k}:</b> ${txH(v)}</div>`;
  return mCard(`<div style="font-size:12px;font-weight:800;color:${BR.gr};margin:0 0 4px">הנושא של האימון</div>
<div style="font-size:18px;font-weight:800;color:${BR.tx};margin:0 0 4px">${txH(L.t)}</div>
<div style="font-size:14px;color:${BR.mu};margin:0 0 10px">${txH(L.sub)}</div>${row("המשימה אחרי האימון", L.hw)}${row("היעד לאימון הבא", L.kpi)}
${open && hw ? `<div style="font-size:14px;color:${BR.mu};margin:8px 0 0">שיעורי הבית של הנושא נמצאים בהמשך המייל: ${hw.spots.length} שאלות, והתשובות בסוף.</div>`
  : open ? `<div style="font-size:14px;color:${BR.mu};margin:8px 0 12px">שיעורי הבית של הנושא מחכים לך במעבדה: שאלות קצרות עם הסבר אחרי כל תשובה, להגיש תוך 7 ימים.</div>${mBtn(String(url).replace(/\/s\/[a-f0-9]+\/?$/, "") + "/lab/hw/" + tid, "לשיעורי הבית של הנושא", { m: "0" })}` : ""}`, { edge: `border-right:4px solid ${BR.gr};` });
}
function hwList(d) {
  const I = (t) => "\u2066" + t + "\u2069";
  const st = d.st || {}, S = (d.style && d.style.S) || {}, h = d.hands || 0;
  const T = [];
  (d.key || []).slice(0, 2).forEach((k) => {
    const w = k.net > 0;
    T.push([`יד #${k.h}`, w ? "פתחו את היד ובכל שלב כתבו מה היה הטווח של היריב ולמה בחרתם בגודל ההימור. בסוף: האם אפשר היה להרוויח יותר?" : "פתחו את היד ובכל שלב כתבו מה היה הטווח של היריב ולמה בחרתם בפעולה. בסוף: מה הייתם עושים אחרת, ובאיזה שלב ביד הייתה הטעות הראשונה?"]);
  });
  const P = [];
  if (h >= 15 && S.vpip != null) {
    if (S.vpip > 35) P.push([3, `${I("VPIP")} של ${S.vpip}% הוא גבוה. בסשן הבא שחקו רק ידיים מהטווח של העמדה, ויעד: עד 28%.`]);
    if (S.vpip < 14) P.push([3, `${I("VPIP")} של ${S.vpip}% צר מאוד. בסשן הבא הוסיפו בכוונה 3 סוגי ידיים בעמדה מאוחרת, ויעד: 18% לפחות.`]);
    if (S.pfr != null && S.vpip > 0 && S.pfr / S.vpip < 0.55) P.push([3, `אתם נכנסים בעיקר בתשלום (${I("PFR " + S.pfr + "%")} מול ${I("VPIP " + S.vpip + "%")}). בכל יד שבה אתם משלמים לפני הפלופ, שאלו: למה לא רייז? יעד: ${I("PFR")} לפחות 70% מה-${I("VPIP")}.`]);
    if (S.f3 != null && st.oppF3 >= 4 && S.f3 > 70) P.push([2, `מקפלים ${S.f3}% מול 3-bet. החליטו מראש אילו ידיים אתם מגנים איתן (משלם או 4-bet), ויעד: פולד עד 55%.`]);
    if (S.cb != null && st.oppCb >= 4 && S.cb < 40) P.push([2, `${I("c-bet")} של ${S.cb}% נמוך. בפלופים יבשים עם יוזמה, הימרו קטן, ויעד: 55% לפחות.`]);
    if (S.cb != null && st.oppCb >= 4 && S.cb > 85) P.push([2, `${I("c-bet")} של ${S.cb}% כמעט תמיד. בפלופים רטובים צ'קו לפחות חצי מהפעמים עם ידיים בינוניות.`]);
    if (S.wtsd != null && st.sawFlop >= 6 && S.wtsd > 33 && (S.wsd == null || S.wsd < 48)) P.push([2, `מגיעים לשואודאון הרבה (${S.wtsd}%) ומנצחים בו מעט. סמנו ★ כל תשלום בריבר שהפסדתם בו, וכתבו מה היריב מייצג.`]);
    if (S.b3 != null && st.opp3 >= 6 && S.b3 < 4) P.push([1, `3-bet של ${S.b3}% נמוך. בסשן הבא בחרו 3 ידיים חזקות ו-2 בלופים ל-3-bet.`]);
    if (S.ats != null && st.oppAts >= 4 && S.ats < 25) P.push([1, `סטיל של ${S.ats}% נמוך. מה-BTN ומה-CO תפתחו יותר, ויעד: 35%.`]);
  }
  P.sort((x, y) => y[0] - x[0]).slice(0, 2).forEach((x) => T.push(["לפי הנתונים שלך", x[1]]));
  if (h < 15 || !P.length) T.push(["לסשן הבא", h < 15 ? "שחקו לפחות 30 ידיים כדי שנוכל להתאים לכם משימות לפי הנתונים." : "סמנו ★ שלוש ידיים שהרגשתם בהן לא בטוחים, ותביאו אותן לשיעור."]);
  return T;
}
// homework the coach sent in the practice lab (/lab), under the coach's feedback on this session
function labHwBlock(d) {
  const L = Array.isArray(d.labHw) ? d.labHw.filter((x) => !/^tq\d/.test(x.mod || "")) : []; if (!L.length) return "";
  const dt = (ms) => new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(ms));
  return `<div class="card" style="border-right:4px solid #22D160"><h2>תרגול מהמאמן במעבדה</h2><ol class="hw">${L.map((x) => `<li><b>${txH(x.title || "שיעורי בית")}</b> · ${x.n} החלטות · להגיש עד \u2066${dt(x.due)}\u2069</li>`).join("")}</ol><p style="margin:10px 0 0"><a href="/lab" style="display:inline-block;background:#22D160;color:#03140A;font-weight:800;text-decoration:none;padding:10px 18px;border-radius:12px">לתרגול</a></p></div>`;
}
function hwBlock(d) {
  const T = hwList(d);
  return `<div class="card" style="border-right:4px solid #F0B43C"><h2>שיעורי הבית שלך</h2><p style="margin:0 0 6px;color:#A3AFA9;font-size:14px">נבנו מהנתונים והידיים שלך באימון הזה.</p><ol class="hw">${T.map((x) => `<li><b>${txH(x[0])}</b>${txH(x[1])}</li>`).join("")}</ol></div>`;
}
/* ---------- deep lesson summary: decision score, mistakes, stats vs targets, positions, curve, luck, progress ----------
   Shared by the e-mail and the /s/ page. Brand: bg #060807, surface #101513, border #222C28, text #F3F6F4, muted #A3AFA9, green #22D160. */
const BR = { bg: "#060807", sf: "#101513", sf2: "#161D1A", bd: "#222C28", tx: "#F3F6F4", mu: "#A3AFA9", gr: "#22D160", on: "#03140A", rd: "#FF5A5F", am: "#F0B43C" };
const FONT = "Heebo,Arial,Helvetica,sans-serif";
/* Mail building blocks. Mail apps differ: some drop a background that is set on a div, a span or a link, and keep its
   light text, which then sits on white (Or saw it on his iPhone, 23.12). So every background here is also a bgcolor on a
   table cell, the mail is a whole document marked dark, and each button is a cell with its own color. */
function mDoc(inner, o) {
  const x = o || {};
  return `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${escH(x.title || "OUTPLAY POKER LAB")}</title></head>
<body bgcolor="${BR.bg}" style="margin:0;padding:0;background-color:${BR.bg};color:${BR.tx};font-family:${FONT}">${x.pre ? `<div style="display:none;max-height:0;max-width:0;overflow:hidden;font-size:1px;line-height:1px;color:${BR.bg};opacity:0">${escH(x.pre)}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BR.bg}" style="width:100%;background-color:${BR.bg}"><tr><td align="center" style="padding:18px 10px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:${x.w || 600}px"><tr><td dir="rtl" align="right" style="text-align:right;color:${BR.tx};font-family:${FONT}">
${inner}
</td></tr></table></td></tr></table></body></html>`;
}
function mCard(inner, o) {
  const x = o || {}, bg = x.bg || BR.sf, al = x.align || "right";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${bg}" style="width:100%;background-color:${bg};${x.bd === "none" ? "" : `border:1px solid ${x.bd || BR.bd};`}${x.edge || ""}border-radius:${x.r || 16}px;border-collapse:separate;margin:${x.m || `0 0 ${x.mb == null ? 14 : x.mb}px`}"><tr><td dir="rtl" align="${al}" style="padding:${x.pad || "16px"};text-align:${al};color:${BR.tx};font-family:${FONT}">${inner}</td></tr></table>`;
}
function mBtn(href, text, o) {
  const x = o || {}, bg = x.bg || BR.gr, fg = x.fg || BR.on;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"${x.center ? ' align="center"' : ""} style="border-collapse:separate;margin:${x.m || "12px 0 0"}"><tr><td bgcolor="${bg}" style="background-color:${bg};border-radius:12px;${x.bd ? `border:1px solid ${x.bd};` : ""}"><a href="${escH(href)}" style="display:inline-block;padding:${x.pad || "11px 24px"};color:${fg};font-family:${FONT};font-weight:${x.fw || 800};font-size:${x.fs || 15}px;line-height:1.3;text-decoration:none">${text}</a></td></tr></table>`;
}
// a flat bar as table cells, left to right: [[width %, color], ...]; the rest is the track
function mBar(segs, m) {
  const cells = []; let used = 0;
  for (const [w, c] of segs) { const ww = Math.round(Math.max(0, Math.min(100 - used, +w || 0)) * 10) / 10; if (ww > 0) { cells.push([ww, c]); used += ww; } }
  if (used < 99.95) cells.push([Math.round((100 - used) * 10) / 10, BR.bd]);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="ltr" style="width:100%;border-collapse:collapse;direction:ltr;margin:${m || "0"}"><tr>${cells.map(([w, c]) => `<td width="${w}%" height="8" bgcolor="${c}" style="width:${w}%;height:8px;background-color:${c};font-size:8px;line-height:8px">&nbsp;</td>`).join("")}</tr></table>`;
}
// the stats bar in a mail: the student's number from the left, then the recommended range (the light band), then the track
function mStatBar(lo, hi, v, col) {
  const BAND = "#225A38"; // the page's band, rgba(34,209,96,.28) over the track, as one color
  const segs = [[v, col]];
  if (v < lo) segs.push([lo - v, BR.bd], [hi - lo, BAND]); else if (v < hi) segs.push([hi - v, BAND]);
  return mBar(segs, "4px 0 0");
}
const TARGETS = [
  ["vpip", "VPIP", "כניסה לקופה מרצון", 20, 28, "hands", 15],
  ["pfr", "PFR", "רייז לפני הפלופ", 15, 22, "hands", 15],
  ["b3", "3-bet", "רייז מעל רייז", 6, 11, "opp3", 6],
  ["ats", "סטיל", "פתיחה מ-CO/BTN/SB כשכולם קיפלו", 30, 45, "oppAts", 5],
  ["f3", "פולד מול 3-bet", "קיפול אחרי שפתחת וקיבלת 3-bet", 40, 57, "oppF3", 4], // docs/sources.md: mostly 40-50% in tournaments at 20-50BB, more near the money and in cash
  ["cb", "c-bet", "בט בפלופ אחרי רייז לפני הפלופ", 50, 70, "oppCb", 4],
  ["wtsd", "WTSD", "הגעה לשואודאון מתוך פלופים", 24, 33, "sawFlop", 6],
  ["wsd", "W$SD", "ניצחון בשואודאון", 48, 58, "wtsd", 4]
];
function cleanExt(x) {
  if (!x || typeof x !== "object") return null;
  const num = (v, a, b) => (typeof v === "number" && isFinite(v) ? Math.max(a, Math.min(b, Math.round(v * 100) / 100)) : null);
  const str = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f<>]/g, " ").slice(0, n);
  const o = {}, g = x.g;
  if (g && typeof g === "object" && num(g.n, 0, 1e5) > 0) {
    const pair = (a) => (Array.isArray(a) ? [num(a[0], 0, 1e5) || 0, num(a[1], 0, 1e5) || 0] : [0, 0]);
    o.g = { score: num(g.score, 0, 100), n: num(g.n, 0, 1e5), good: num(g.good, 0, 1e5) || 0, inacc: num(g.inacc, 0, 1e5) || 0, mist: num(g.mist, 0, 1e5) || 0, carr: num(g.carr, 0, 1e5) || 0, est: num(g.est, 0, 1e5) || 0, loss: num(g.loss, -1e4, 1e4) || 0, pre: pair(g.pre), post: pair(g.post),
      top: (Array.isArray(g.top) ? g.top : []).slice(0, 6).map((t) => ({ h: num(t && t.h, 0, 1e7), st: str(t.st, 10), k: str(t.k, 4), hole: (Array.isArray(t.hole) ? t.hole : []).slice(0, 2).map((c) => str(c, 2)).filter((c) => /^[2-9TJQKA][shdc]$/.test(c)), pos: str(t.pos, 6), lab: str(t.lab, 32), best: str(t.best, 40), txt: str(t.txt, 420), loss: num(t.loss, 0, 1000) || 0, g: t.g === "m" ? "m" : "i" })) };
  }
  if (x.pos && typeof x.pos === "object") { o.pos = {}; Object.entries(x.pos).slice(0, 10).forEach(([k, v]) => { if (/^[A-Z0-9+]{1,6}$/.test(k) && v && typeof v === "object") o.pos[k] = { h: num(v.h, 0, 1e5) || 0, vp: num(v.vp, 0, 1e5) || 0, pr: num(v.pr, 0, 1e5) || 0, net: num(v.net, -1e5, 1e5) || 0 }; }); }
  if (Array.isArray(x.curve)) o.curve = x.curve.slice(0, 60).map((v) => num(v, -1e5, 1e5) || 0);
  if (x.ev && typeof x.ev === "object") { const a = num(x.ev.a, -1e5, 1e5), e = num(x.ev.e, -1e5, 1e5); if (a != null && e != null) o.ev = { a, e }; }
  for (const k of ["best", "worst"]) if (x[k] && typeof x[k] === "object" && num(x[k].h, 0, 1e7) != null) o[k] = { h: num(x[k].h, 0, 1e7), net: num(x[k].net, -1e5, 1e5) || 0 };
  return o;
}
const sg = (v, d = 1) => (v == null ? "-" : (v > 0 ? "+" : "") + (Math.round(v * Math.pow(10, d)) / Math.pow(10, d)));
const LTR = (t) => `<span dir="ltr" style="unicode-bidi:embed;white-space:nowrap">${t}</span>`;
const LTRmix = (t) => (/[\u0590-\u05FF]/.test(t) ? String(t).split(/([A-Za-z0-9](?:[A-Za-z0-9+\-.%/$]*[A-Za-z0-9+%])?)/).map((x, i) => (i % 2 ? LTR(escH(x)) : escH(x))).join("") : LTR(t));
const POS_ORDER = ["UTG", "EP", "MP", "LJ", "HJ", "CO", "BTN", "SB", "BB"];
function statRows(d) {
  const S = (d.style && d.style.S) || {}, st = d.st || {};
  return TARGETS.map(([k, lab, sub, lo, hi, ok, min]) => {
    const v = S[k], n = k === "vpip" || k === "pfr" ? d.hands || 0 : st[ok] || 0;
    const few = v == null || n < min, stat = v == null ? "na" : v < lo ? "low" : v > hi ? "high" : "ok";
    return { k, lab, sub, lo, hi, v, n, few, stat };
  });
}
function insights(d) {
  const x = d.x || {}, g = x.g, good = [], fix = [], note = [];
  if (g && g.n >= 5) {
    if (g.score >= 75) good.push(`${g.score}% מההחלטות שנבדקו היו נכונות או קרובות לנכון.`);
    else if (g.score < 60) fix.push(`רק ${g.score}% מההחלטות שנבדקו היו נכונות. עברו על הטעויות למטה, כל אחת עם ההסבר.`);
    const pa = g.pre[0] >= 4 ? Math.round(100 * g.pre[1] / g.pre[0]) : null, qa = g.post[0] >= 4 ? Math.round(100 * g.post[1] / g.post[0]) : null;
    if (pa != null && qa != null && pa - qa >= 15) fix.push(`לפני הפלופ ${pa}% החלטות נכונות, אחרי הפלופ רק ${qa}%. השיפור הבא נמצא במשחק אחרי הפלופ.`);
    else if (pa != null && qa != null && qa - pa >= 15) fix.push(`אחרי הפלופ ${qa}% החלטות נכונות, לפני הפלופ רק ${pa}%. חזרו על טבלאות הפתיחה וההגנה.`);
    else if (pa != null && pa >= 80) good.push(`משחק חזק לפני הפלופ: ${pa}% החלטות נכונות.`);
    if (g.loss >= 3) fix.push(`הטעויות עלו לך בערך ${LTR(g.loss + " BB")} בסשן הזה.`);
  }
  const rows = statRows(d).filter((r) => !r.few);
  rows.filter((r) => r.stat === "ok").slice(0, 2).forEach((r) => good.push(`${LTRmix(r.lab)} של ${r.v}% - בטווח המומלץ (${r.lo}-${r.hi}%).`));
  rows.filter((r) => r.stat !== "ok").slice(0, 2).forEach((r) => fix.push(`${LTRmix(r.lab)} של ${r.v}% ${r.stat === "high" ? "גבוה" : "נמוך"} מהטווח המומלץ (${r.lo}-${r.hi}%).`));
  const P = Object.entries(x.pos || {}).filter(([, v]) => v.h >= 3);
  if (P.length >= 2) {
    const best = P.slice().sort((a, b) => b[1].net - a[1].net)[0], worst = P.slice().sort((a, b) => a[1].net - b[1].net)[0];
    if (best[1].net > 3) good.push(`העמדה הרווחית ביותר: ${LTR(best[0] + " (" + sg(best[1].net) + " BB)")}.`);
    if (worst[1].net < -5) fix.push(`רוב ההפסד הגיע מ-${LTR(worst[0])}: הפסדת שם ${LTR(String(sg(Math.abs(worst[1].net))).replace("+", "") + " BB")} ב-${worst[1].h} ידיים.`);
  }
  if (x.ev && Math.abs(x.ev.a - x.ev.e) >= 5) {
    const l = x.ev.a - x.ev.e;
    note.push(`<b>מזל באול-אינים:</b> לפי האקוויטי בזמן האול-אינים, התוצאה הצפויה שלך הייתה ${LTR(sg(x.ev.e) + " BB")}, ובפועל יצאה ${LTR(sg(x.ev.a) + " BB")}. ` + (l < 0 ? "כלומר, התוצאה נמוכה מאיכות המשחק בגלל חוסר מזל." : "כלומר, המזל עזר לך הפעם - אל תתנו לתוצאה לבלבל."));
  }
  const pv = d.prev;
  if (pv && g && pv.score != null) { const dl = g.score - pv.score; if (dl >= 5) good.push(`שיפור של ${dl} נקודות בציון ההחלטות לעומת הסשן הקודם.`); else if (dl <= -5) fix.push(`ציון ההחלטות ירד ב-${-dl} נקודות לעומת הסשן הקודם.`); }
  if (!good.length) good.push("השלמת סשן מלא - כל סשן מוסיף נתונים שמחדדים את התמונה.");
  return { good: good.slice(0, 3), fix: fix.slice(0, 3), note };
}
function cardHtml(c, w, mail) {
  const r = c[0] === "T" ? "10" : c[0], su = { s: "♠", h: "♥", d: "♦", c: "♣" }[c[1]], red = c[1] === "h" || c[1] === "d";
  // in a mail: light text in a frame, on the card behind it (no background of its own for a mail app to drop)
  if (mail) return `<span style="display:inline-block;width:${w}px;padding:1px 0;margin:0 1px;border:1px solid #3A4A43;border-radius:4px;color:${red ? "#FF6B6B" : BR.tx};font-weight:800;font-size:${Math.round(w * 0.55)}px;line-height:1.1;text-align:center;direction:ltr">${r}${su}</span>`;
  return `<span style="display:inline-block;width:${w}px;padding:2px 0;margin:0 1px;background:#fff;border-radius:4px;color:${red ? "#D0222C" : "#14181B"};font-weight:800;font-size:${Math.round(w * 0.55)}px;line-height:1.1;text-align:center;direction:ltr">${r}${su}</span>`;
}
/* the deep blocks, inline-styled so they work in mail clients and on the page */
function deepBlocks(d, opt) {
  const o = opt || {}, x = d.x || {}, g = x.g, S = (d.style && d.style.S) || {};
  const box = (inner, extra) => (o.mail ? mCard(inner, { edge: extra || "" }) : `<div style="background:${BR.sf};border:1px solid ${BR.bd};border-radius:16px;padding:16px;margin:0 0 14px;${extra || ""}">${inner}</div>`);
  const h2 = (t, sub) => `<div style="font-size:17px;font-weight:800;color:${BR.tx};margin:0 0 ${sub ? 2 : 10}px">${t}</div>${sub ? `<div style="font-size:13px;color:${BR.mu};margin:0 0 10px">${sub}</div>` : ""}`;
  const out = {};
  // score + tiles
  const net = d.net, tile = (v, l, col) => { const tin = `<div style="font-size:20px;font-weight:800;color:${col || BR.tx};direction:ltr">${v}</div><div style="font-size:11px;color:${BR.mu};margin-top:2px">${l}</div>`; return o.mail ? `<td width="25%" style="width:25%;padding:4px">${mCard(tin, { bg: BR.sf2, r: 12, pad: "10px 4px", mb: 0, align: "center" })}</td>` : `<td style="width:25%;padding:4px"><div style="background:${BR.sf2};border:1px solid ${BR.bd};border-radius:12px;padding:10px 4px;text-align:center">${tin}</div></td>`; };
  let sc = "";
  if (g && g.n) {
    const col = g.score >= 75 ? BR.gr : g.score >= 60 ? BR.am : BR.rd;
    const pv = d.prev && d.prev.score != null ? g.score - d.prev.score : null;
    sc = `<table role="presentation" style="width:100%;border-collapse:collapse"><tr><td style="width:96px;vertical-align:middle"><div style="width:84px;height:84px;border-radius:50%;border:6px solid ${col};text-align:center;line-height:84px;font-size:30px;font-weight:900;color:${BR.tx};box-sizing:border-box;line-height:72px">${g.score}</div></td>
<td style="vertical-align:middle;padding-right:10px"><div style="font-size:17px;font-weight:800;color:${BR.tx}">ציון ההחלטות שלך</div><div style="font-size:13px;color:${BR.mu};line-height:1.5">${g.n} החלטות נבדקו מול טבלאות נאש, טבלאות הטווחים ומחיר הקופה: <b style="color:${BR.gr}">${g.good} נכונות</b> · <b style="color:${BR.am}">${g.inacc} לא מדויקות</b>${g.est ? ` (${g.est} מהן לפי הערכה)` : ""} · <b style="color:${BR.rd}">${g.mist} טעויות</b>${g.carr ? ` (ועוד ${g.carr === 1 ? "החלטה אחת שנגררה" : g.carr + " החלטות שנגררו"} מהן)` : ""}${pv != null ? `<br>לעומת הסשן הקודם: <b style="color:${pv >= 0 ? BR.gr : BR.rd}">${LTR((pv >= 0 ? "▲ +" : "▼ ") + pv)}</b>` : ""}</div></td></tr></table>
${o.mail ? mBar([[Math.max(2, g.score), col]], "12px 0 4px") : `<div style="height:8px;border-radius:6px;background:${BR.bd};overflow:hidden;margin:12px 0 4px;direction:ltr"><div style="height:8px;width:${Math.max(2, g.score)}%;background:${col}"></div></div>`}`;
  }
  const luck = x.ev ? x.ev.a - x.ev.e : null;
  out.score = box(sc + `<table role="presentation" style="width:100%;border-collapse:collapse;margin-top:${sc ? 8 : 0}px"><tr>${tile(d.hands || 0, "ידיים")}${tile(net == null ? "-" : sg(net), d.game === "cash" && d.hands >= 20 ? `תוצאה (BB) · ${sg(Math.round((net / d.hands) * 1000) / 10)} BB/100` : "תוצאה (BB)", net > 0 ? BR.gr : net < 0 ? BR.rd : BR.tx)}${tile(g ? sg(-g.loss) : "-", "BB בטעויות", g && g.loss > 0 ? BR.rd : BR.tx)}${tile(luck == null ? "-" : sg(luck), "מזל באול-אינים", luck > 0 ? BR.gr : luck < 0 ? BR.rd : BR.tx)}</tr></table>`);
  // insights
  const I = insights(d), li = (t, c, m) => `<tr><td style="width:22px;vertical-align:top;color:${c};font-weight:900;padding:4px 0">${m}</td><td style="color:${BR.tx};font-size:14px;line-height:1.55;padding:4px 0">${t}</td></tr>`;
  out.insights = box(h2("השורה התחתונה") + `<div style="font-size:13px;font-weight:800;color:${BR.gr};margin:0 0 2px">מה עבד טוב</div><table role="presentation" style="width:100%;border-collapse:collapse">${I.good.map((t) => li(t, BR.gr, "✓")).join("")}</table>` + (I.fix.length ? `<div style="font-size:13px;font-weight:800;color:${BR.am};margin:10px 0 2px">מה לשפר</div><table role="presentation" style="width:100%;border-collapse:collapse">${I.fix.map((t) => li(t, BR.am, "!")).join("")}</table>` : "") + (I.note.length ? (o.mail ? mCard(`<div style="font-size:13px;color:${BR.mu};line-height:1.5">${I.note.join("<br>")}</div>`, { bg: BR.sf2, r: 10, pad: "8px 12px", m: "10px 0 0", bd: "none" }) : `<div style="margin-top:10px;background:${BR.sf2};border-radius:10px;padding:8px 12px;font-size:13px;color:${BR.mu};line-height:1.5">${I.note.join("<br>")}</div>`) : ""));
  // mistakes
  const top = g ? g.top.slice(0, o.mistakes || 3) : [];
  out.mistakes = top.length ? box(h2("ההחלטות לתיקון", "מסודר מהטעות היקרה ביותר. כל הסבר מחושב מהמצב המדויק ביד.") + top.map((t) => `<div style="border-top:1px solid ${BR.bd};padding:10px 0 4px">
<div style="font-size:14px;color:${BR.tx};margin-bottom:4px"><b>יד #${t.h}</b> · ${LTR(escH(t.pos))} · ${escH(t.st === "PREFLOP" ? "לפני הפלופ" : t.st === "FLOP" ? "פלופ" : t.st === "TURN" ? "טרן" : t.st === "RIVER" ? "ריבר" : t.st)} ${t.hole.length ? `<span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;white-space:nowrap">${t.hole.map((c) => cardHtml(c, 24, o.mail)).join("")}</span>` : LTR(escH(t.k))} ${o.mail ? `<span style="display:inline-block;border-radius:99px;padding:0 8px;font-size:12px;font-weight:800;border:1px solid ${t.g === "m" ? BR.rd : BR.am};color:${t.g === "m" ? BR.rd : BR.am}">` : `<span style="display:inline-block;border-radius:99px;padding:1px 9px;font-size:12px;font-weight:800;background:${t.g === "m" ? BR.rd : BR.am};color:${BR.on}">`}${t.g === "m" ? "טעות" : "לא מדויק"}</span></div>
<div style="font-size:14px;color:${BR.tx}">עשית: <b>${txH(t.lab)}</b>${t.best ? ` · עדיף: <b style="color:${BR.gr}">${txH(t.best)}</b>` : ""}${t.loss > 0.05 ? ` · עלות: <b style="color:${BR.rd}">${LTR("-" + t.loss + " BB")}</b>` : ""}</div>
<div style="font-size:13px;color:${BR.mu};line-height:1.55;margin-top:3px">${txH(t.txt)}</div></div>`).join("")) : "";
  // stats vs targets
  const rows = statRows(d);
  out.stats = box(h2("הנתונים שלך מול הטווח המומלץ", "הפס הירוק הבהיר הוא הטווח המומלץ לשולחן של 6-9 שחקנים. ערך באפור - מעט מדי מקרים כדי לשפוט.") + rows.map((r) => {
    const col = r.few ? BR.mu : r.stat === "ok" ? BR.gr : BR.am, v = r.v == null ? 0 : Math.min(100, r.v);
    const pill = r.few ? "מעט נתונים" : r.stat === "ok" ? "בטווח" : r.stat === "high" ? "גבוה" : "נמוך";
    return `<div style="margin:0 0 10px"><table role="presentation" style="width:100%;border-collapse:collapse"><tr><td style="color:${BR.tx};font-size:14px"><b>${LTRmix(r.lab)}</b> <span style="color:${BR.mu};font-size:12px">${String(r.sub).split(/([A-Za-z0-9][A-Za-z0-9+\-.%/]*)/).map((x, i) => (i % 2 ? `<span dir="ltr" style="unicode-bidi:embed;white-space:nowrap">${escH(x)}</span>` : escH(x))).join("")}</span></td><td align="left" style="text-align:left;white-space:nowrap">${o.mail ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="left" style="border-collapse:separate"><tr><td style="padding:0 0 0 6px;white-space:nowrap"><b style="color:${col};font-size:15px">${r.v == null ? "-" : r.v + "%"}</b></td><td bgcolor="${col}" style="background-color:${col};border-radius:99px;padding:1px 7px;font-size:11px;font-weight:800;color:${BR.on};white-space:nowrap">${pill}</td></tr></table>` : `<b style="color:${col};font-size:15px">${r.v == null ? "-" : r.v + "%"}</b> <span style="font-size:11px;color:${BR.on};background:${col};border-radius:99px;padding:1px 7px;font-weight:800">${pill}</span>`}</td></tr></table>
${o.mail ? mStatBar(r.lo, r.hi, v, col) : `<div style="position:relative;height:8px;border-radius:6px;background:${BR.bd};margin-top:4px;direction:ltr;overflow:hidden"><div style="position:absolute;left:${r.lo}%;width:${r.hi - r.lo}%;top:0;bottom:0;background:rgba(34,209,96,.28)"></div><div style="position:absolute;left:0;top:0;bottom:0;width:${v}%;background:${col};opacity:.9"></div></div>`}<div style="font-size:11px;color:${BR.mu};margin-top:2px">מומלץ: ${r.lo}-${r.hi}%${r.n ? ` · מתוך ${r.n} מקרים` : ""}</div></div>`;
  }).join(""));
  // positions
  const P = Object.entries(x.pos || {}).sort((a, b) => (POS_ORDER.indexOf(a[0]) + 99 * (POS_ORDER.indexOf(a[0]) < 0)) - (POS_ORDER.indexOf(b[0]) + 99 * (POS_ORDER.indexOf(b[0]) < 0)));
  const td = (t, s) => `<td style="padding:7px 6px;border-top:1px solid ${BR.bd};font-size:14px;color:${BR.tx};text-align:center;${s || ""}">${t}</td>`;
  out.positions = P.length ? box(h2("לפי עמדה", "איפה הרווחת ואיפה הפסדת. VPIP לפי עמדה: מוקדם צר, מאוחר רחב.") + `<table role="presentation" style="width:100%;border-collapse:collapse"><tr>${["עמדה", "ידיים", "VPIP", "PFR", "תוצאה (BB)"].map((h) => `<td style="padding:4px 6px;font-size:12px;color:${BR.mu};text-align:center">${h}</td>`).join("")}</tr>${P.map(([k, v]) => `<tr>${td(LTR("<b>" + escH(k) + "</b>"))}${td(v.h)}${td(v.h ? Math.round(100 * v.vp / v.h) + "%" : "-")}${td(v.h ? Math.round(100 * v.pr / v.h) + "%" : "-")}${td(LTR(sg(v.net)), `font-weight:800;color:${v.net > 0 ? BR.gr : v.net < 0 ? BR.rd : BR.tx}`)}</tr>`).join("")}</table>`) : "";
  // progress vs previous session
  const pv = d.prev;
  if (pv) {
    const ch = (lab, a, b, suf, goodUp) => { if (a == null || b == null) return ""; const dl = Math.round((a - b) * 10) / 10, c = dl === 0 ? BR.mu : (goodUp == null ? BR.tx : (dl > 0) === goodUp ? BR.gr : BR.am); return `<tr>${td(lab, "text-align:right")}${td(LTR(b + suf), `color:${BR.mu}`)}${td(LTR(a + suf), "font-weight:800")}${td(LTR((dl > 0 ? "+" : "") + dl), `color:${c};font-weight:800`)}</tr>`; };
    const rowsP = [ch("ציון החלטות", g && g.score, pv.score, "", true), ch("VPIP", S.vpip, pv.vpip, "%", null), ch("PFR", S.pfr, pv.pfr, "%", null), ch("תוצאה (BB)", d.net, pv.net, "", true)].join("");
    out.progress = rowsP ? box(h2("לעומת הסשן הקודם", "הסשן הקודם: " + new Date(pv.ts).toLocaleDateString("he-IL") + (pv.hands ? ` · ${pv.hands} ידיים` : "")) + `<table role="presentation" style="width:100%;border-collapse:collapse"><tr>${["", "קודם", "עכשיו", "שינוי"].map((h) => `<td style="padding:4px 6px;font-size:12px;color:${BR.mu};text-align:center">${h}</td>`).join("")}</tr>${rowsP}</table>`) : "";
  } else out.progress = "";
  // session curve (SVG: page only - mail clients strip SVG)
  const c = x.curve || [];
  if (o.svg && c.length >= 3) {
    const W = 640, Hh = 170, pd = 26, mn = Math.min(0, ...c), mx = Math.max(0, ...c), rg = mx - mn || 1;
    const X = (i) => pd + (W - 2 * pd) * i / (c.length - 1), Y = (v) => pd / 2 + (Hh - pd) * (mx - v) / rg;
    const pts = c.map((v, i) => X(i).toFixed(1) + "," + Y(v).toFixed(1)).join(" "), last = c[c.length - 1];
    out.curve = box(h2("מהלך הסשן", "התוצאה המצטברת שלך ב-BB לאורך הידיים") + `<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;height:auto;display:block;direction:ltr"><line x1="${pd}" x2="${W - pd}" y1="${Y(0)}" y2="${Y(0)}" stroke="${BR.bd}" stroke-dasharray="4 4"/><polygon points="${X(0)},${Y(0)} ${pts} ${X(c.length - 1)},${Y(0)}" fill="${last >= 0 ? "rgba(34,209,96,.14)" : "rgba(255,90,95,.12)"}"/><polyline points="${pts}" fill="none" stroke="${last >= 0 ? BR.gr : BR.rd}" stroke-width="3" stroke-linejoin="round"/><text x="${W - pd}" y="${Math.max(14, Y(last) - 8)}" fill="${BR.tx}" font-size="14" font-weight="800" text-anchor="end">${sg(last)} BB</text><text x="${pd}" y="${Hh - 2}" fill="${BR.mu}" font-size="11">יד 1</text><text x="${W - pd}" y="${Hh - 2}" fill="${BR.mu}" font-size="11" text-anchor="end">יד ${x.hands || d.hands || ""}</text></svg>` + (x.best || x.worst ? `<div style="font-size:13px;color:${BR.mu};margin-top:6px">${x.best ? `היד הרווחית ביותר: <b style="color:${BR.gr}">#${x.best.h} (${LTR(sg(x.best.net) + " BB")})</b>` : ""}${x.best && x.worst ? " · " : ""}${x.worst ? `היד היקרה ביותר: <b style="color:${BR.rd}">#${x.worst.h} (${LTR(sg(x.worst.net) + " BB")})</b>` : ""}</div>` : ""));
  } else out.curve = "";
  return out;
}
function summaryPage(d) {
  const S = (d.style && d.style.S) || {}, f = (v) => (v == null ? "-" : v + "%");
  const bar = (lab, v, hint) => `<div class="bar"><div class="bl"><span>${lab}</span><b>${f(v)}</b></div><div class="bt"><i style="width:${Math.min(100, v || 0)}%"></i></div><div class="bh">${hint}</div></div>`;
  const net = d.net == null ? null : d.net, nt = net == null ? "-" : (net > 0 ? "+" : "") + net + " BB";
  const date = new Date(d.ts || Date.now()).toLocaleDateString("he-IL");
  const json = JSON.stringify(keyForPage(d.key)).replace(/</g, "\\u003c"), B = deepBlocks(d, { mistakes: 6, svg: true });
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>סיכום אימון - ${escH(d.name)}</title>
<style>*{box-sizing:border-box}body{margin:0;background:#060807;color:#F3F6F4;font-family:Heebo,system-ui,Arial,sans-serif;line-height:1.5}.w{max-width:720px;margin:0 auto;padding:18px 14px 50px}
.hd{background:#101513;border:1px solid #222C28;border-top:4px solid #22D160;color:#F3F6F4;border-radius:18px;padding:22px 20px;margin-bottom:14px}.lg{direction:ltr;text-align:right}.lg i{font-family:Montserrat,Heebo,sans-serif;font-weight:900;font-size:22px;color:#22D160}.lg span{font-weight:800;font-size:13px;letter-spacing:2px}.hd small{color:#7ee0a3;letter-spacing:.2em;font-weight:800;font-size:11px}.hd h1{margin:6px 0 2px;font-size:26px}.hd p{margin:0;color:#A3AFA9;font-size:14px}
.card{background:#101513;border:1px solid #222C28;border-radius:16px;padding:16px;margin-bottom:14px}.card h2{margin:0 0 10px;font-size:18px}.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px}.tile{background:#101513;border:1px solid #222C28;border-radius:14px;padding:12px;text-align:center}.tile b{display:block;font-size:22px}.tile span{font-size:12px;color:#A3AFA9}
.pos{color:#22D160}.neg{color:#FF5A5F}.style{font-size:20px;font-weight:800;color:#22D160;margin:0 0 4px}.tips{margin:10px 0 0;padding:0 18px}.tips li{margin:4px 0}
.bar{margin:10px 0}.bl{display:flex;justify-content:space-between;font-size:14px}.bt{height:8px;background:#222C28;border-radius:6px;overflow:hidden;margin:3px 0}.bt i{display:block;height:100%;background:#22D160}.bh{font-size:12px;color:#A3AFA9}
.rp{background:#0F5A3A;border-radius:18px;position:relative;aspect-ratio:1.02;margin:8px 0;overflow:hidden;direction:ltr}.rp .ov{position:absolute;inset:7%;border-radius:50%;background:radial-gradient(70% 80% at 50% 38%,#1c8a57,#0e5636 60%,#093a26);box-shadow:inset 0 0 0 3px rgba(0,0,0,.35)}
.bd{position:absolute;left:50%;top:41%;transform:translate(-50%,-50%);display:flex;gap:3px}.pot{position:absolute;left:50%;top:56%;transform:translateX(-50%);background:rgba(0,0,0,.55);color:#fff;border-radius:99px;padding:2px 10px;font-size:12px;white-space:nowrap}
.cd{width:24px;height:33px;border-radius:4px;background:#fff;color:#111;font-weight:800;font-size:13px;display:flex;flex-direction:column;align-items:center;justify-content:center;line-height:1;box-shadow:0 1px 3px rgba(0,0,0,.4)}.cd.r{color:#D0222C}.cd.bk{background:repeating-linear-gradient(45deg,#8a2a35,#8a2a35 4px,#a63a46 4px,#a63a46 8px);color:transparent}
.st{position:absolute;transform:translate(-50%,-50%);text-align:center;width:74px;font-size:11px;color:#fff}.st .av{width:34px;height:34px;border-radius:50%;margin:0 auto 2px;background:#2b6a4c;border:2px solid #0b2c1e;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:14px}.st.me .av{border-color:#22D160;box-shadow:0 0 0 2px #22D160}.st.fold{opacity:.4}.st.win .av{border-color:#f0b43c;box-shadow:0 0 0 3px #f0b43c}
.st .nm{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.st .sk{color:#cfe9d9}.st .hc{display:flex;gap:2px;justify-content:center;margin-bottom:2px}.st .hc .cd{width:18px;height:25px;font-size:10px}
.bt2{position:absolute;transform:translate(-50%,-50%);background:#f0b43c;color:#2b1d00;border-radius:99px;font-size:10px;font-weight:800;padding:1px 6px;white-space:nowrap}
.cap{background:#060807;border:1px solid #222C28;color:#F3F6F4;border-radius:10px;padding:8px 12px;font-size:14px;min-height:38px;text-align:center}.ctl{display:flex;gap:8px;justify-content:center;margin-top:8px}.ctl button{background:#1a221f;color:#fff;border:0;border-radius:10px;padding:9px 16px;font-size:15px;font-weight:700;cursor:pointer}.ctl button.g{background:#22D160;color:#03140A}
.hh{display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;gap:8px}.hh b{font-size:16px}.badge{font-size:13px;font-weight:800;border-radius:99px;padding:2px 10px;background:#1a221f}.ft{text-align:center;color:#A3AFA9;font-size:12px;margin-top:18px}ol.hw{margin:0;padding:0;list-style:none;counter-reset:h}ol.hw li{counter-increment:h;background:#161D1A;border:1px solid #222C28;border-right:3px solid #F0B43C;border-radius:12px;padding:10px 12px 10px 12px;margin:8px 0;font-size:14px}ol.hw li b{display:block;color:#F0B43C;font-size:13px;margin-bottom:2px}ol.hw li:before{content:counter(h);float:right;margin-left:10px;background:#F0B43C;color:#2b1d00;width:24px;height:24px;border-radius:50%;text-align:center;font-weight:800;line-height:24px;font-size:13px}.lsn{border-color:#22D160;box-shadow:0 0 0 1px #22D160}.lsn .tg{display:inline-block;background:#22D160;color:#03140A;font-weight:800;font-size:12px;border-radius:99px;padding:2px 10px;margin-bottom:6px}.kp{background:#161D1A;border:1px solid #222C28;border-radius:12px;padding:10px 12px;margin-top:10px;font-size:14px}.kp b{display:block;font-size:13px;color:#22D160;margin-bottom:2px}p.q{background:#161D1A;border:1px solid #F0B43C;border-radius:10px;padding:8px 12px;margin:0 0 10px;font-size:14px}.chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}.chips span{background:#1a221f;border-radius:99px;padding:3px 12px;font-size:13px}.chips b{color:#22D160}.lv{display:inline-block;border-radius:99px;padding:2px 12px;font-weight:800;font-size:13px;background:#E4ECE7}.lv.adv{background:#22D160;color:#03140A}.pm{margin:8px 0;padding:0;list-style:none}.pm li{display:flex;gap:8px;margin:6px 0;font-size:14px}.pm i{font-style:normal;font-weight:800;color:#A3AFA9}</style></head><body><div class="w">
<div class="hd"><div class="lg"><i>OUTPLAY</i> <span>POKER LAB</span></div><h1>סיכום אימון - ${escH(d.name)}</h1><p>${date}${d.coach ? " · מאמן: <bdi>" + escH(d.coach) + "</bdi>" : ""}</p></div>
${B.score}${B.insights}${B.curve}${B.mistakes}
${lessonBlock(d)}<div class="card"><h2>סגנון המשחק שלך</h2><p class="style">${escH(d.style.label)}</p><p style="margin:0">${txH(d.style.desc)}</p>${d.style.tips.length ? "<ul class=tips>" + d.style.tips.map((t) => "<li>" + txH(t) + "</li>").join("") + "</ul>" : ""}</div>
${B.stats}${B.positions}${B.progress}
<div class="card"><h2>שתי הידיים המרכזיות שלך</h2><p style="margin:0 0 6px;color:#A3AFA9;font-size:14px">הידיים שהכי כדאי ללמוד מהן מהאימון. לחצו על החצים כדי לעבור על היד צעד אחר צעד.</p>${LESSONS[topicOf(d)] ? `<p class="q">שאלה לכל יד: ${escH(LESSONS[topicOf(d)].ask)}</p>` : ""}<div id="hands"></div></div>${hwBlock(d)}${labHwBlock(d)}
<div class="ft">OUTPLAY POKER LAB</div></div>
<script>const KEY=${json};const WHY=${JSON.stringify(KEY_WHY)};const VID=${JSON.stringify((d.vid || []).map((v, i) => (v && d.tok ? "/v/" + d.tok + "/" + i + (v.type === "video/webm" ? ".webm" : ".mp4") + (v.ts ? "?t=" + v.ts : "") : null)))};const SU={s:"♠",h:"♥",d:"♦",c:"♣"};
function cd(c,back){if(back||!c)return'<div class="cd bk">.</div>';const r=c[0]==='T'?'10':c[0];return'<div class="cd '+((c[1]==='h'||c[1]==='d')?'r':'')+'"><span>'+r+'</span><span>'+SU[c[1]]+'</span></div>'}
function esc(s){return String(s).replace(/[&<>"]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m]))}
function why(h){return h&&Object.prototype.hasOwnProperty.call(WHY,h.why)?'<p style="margin:2px 0 6px;color:#22D160;font-size:13px;font-weight:700">'+esc(WHY[h.why])+'</p>':''}
function mount(h,idx){const root=document.createElement('div');if(!h||!h.fr||!h.fr.length){root.innerHTML='<div class="hh"><b>יד #'+esc(h&&h.h)+'</b></div>'+why(h)+(VID[idx]?'<video controls playsinline preload="metadata" src="'+VID[idx]+'#t=0.1" style="width:100%;max-height:72vh;border-radius:14px;background:#000;display:block;margin:8px 0"></video>':'');return root}root.style.marginTop=idx?'22px':'0';let k=0,timer=null;
 root.innerHTML='<div class="hh"><b>יד #'+esc(h.h)+' · '+esc(h.head||'')+'</b><span class="badge '+(h.net>0?'pos':h.net<0?'neg':'')+'" style="direction:ltr;unicode-bidi:isolate">'+(h.net>0?'+':'')+h.net+' BB</span></div>'+why(h)+(VID[idx]?'<video controls playsinline preload="metadata" src="'+VID[idx]+'#t=0.1" style="width:100%;max-height:72vh;border-radius:14px;background:#000;display:block;margin:8px 0"></video><p style="margin:4px 0 8px;color:#5C6B64;font-size:13px">או עברו על היד צעד אחר צעד:</p>':'')+'<div class="rp"><div class="ov"></div><div class="bd"></div><div class="pot"></div></div><div class="cap"></div><div class="ctl"><button data-a="p">▶</button><button class="g" data-a="b">‹ אחורה</button><button class="g" data-a="n">קדימה ›</button></div>';
 const rp=root.querySelector('.rp'),bd=root.querySelector('.bd'),pot=root.querySelector('.pot'),cap=root.querySelector('.cap'),n=h.names.length;
 const seats=h.names.map((nm,i)=>{const d=(i-h.hero+n)%n,th=Math.PI/2+d*2*Math.PI/n,x=50+39*Math.cos(th),y=46+33*Math.sin(th);const e=document.createElement('div');e.className='st';e.style.left=x+'%';e.style.top=y+'%';rp.appendChild(e);const b=document.createElement('div');b.className='bt2';b.style.left=(50+(x-50)*.55)+'%';b.style.top=(50+(y-50)*.55)+'%';rp.appendChild(b);return{e,b,x,y}});
 function draw(){const f=h.fr[k];bd.innerHTML=f.b.map(c=>cd(c)).join('');pot.textContent='Pot '+f.pot+' BB';cap.textContent=f.c;
  h.names.forEach((nm,i)=>{const s=f.s[i],o=seats[i],isMe=i===h.hero,ho=h.ho[i],showC=ho&&(isMe||(f.d&&h.sh[i]));
   o.e.className='st'+(isMe?' me':'')+(s[2]?' fold':'')+(s[3]?' win':'');
   o.e.innerHTML=(ho&&(!s[2]||isMe)?'<div class="hc">'+(showC?ho.map(c=>cd(c)).join(''):cd(null,1)+cd(null,1))+'</div>':'')+'<div class="av">'+esc(nm.slice(0,1).toUpperCase())+'</div><div class="nm">'+esc(nm)+(h.pos[i]?' · '+esc(h.pos[i]):'')+'</div><div class="sk">'+(s[3]?'+'+s[3]:s[0])+' BB</div>';
   o.b.style.display=s[1]>0?'block':'none';o.b.textContent=s[1]+' BB'})}
 function go(d){k=Math.max(0,Math.min(h.fr.length-1,k+d));draw()}
 root.querySelector('[data-a=b]').onclick=()=>{stop();go(-1)};root.querySelector('[data-a=n]').onclick=()=>{stop();go(1)};
 function stop(){clearInterval(timer);timer=null;root.querySelector('[data-a=p]').textContent='▶'}
 root.querySelector('[data-a=p]').onclick=function(){if(timer){stop();return}if(k>=h.fr.length-1)k=-1;this.textContent='⏸';timer=setInterval(()=>{if(k>=h.fr.length-1){stop();return}go(1)},1300);go(1)};
 draw();return root}
const H=document.getElementById('hands');if(!KEY.length)H.innerHTML='<p style="color:#6F7C76">לא נשמרו ידיים מרכזיות בסשן הזה.</p>';KEY.forEach((h,i)=>H.appendChild(mount(h,i)));</script></body></html>`;
}
// the mail body: the page alone, or with its pictures (inline, by Content-ID) and its files (attachments)
// header text (the subject, the sender's name) as RFC 2047 encoded words of at most 75 characters each, folded,
// never cutting a letter in two: one long word is shown raw by some strict mail apps
function encWords(t) {
  const out = []; let cur = "";
  for (const ch of String(t == null ? "" : t)) { if (cur && Buffer.byteLength(cur + ch, "utf8") > 45) { out.push(cur); cur = ""; } cur += ch; }
  out.push(cur);
  return out.map((x) => "=?UTF-8?B?" + Buffer.from(x, "utf8").toString("base64") + "?=").join("\r\n ");
}
function mimeBody(html, att) {
  const b64l = (buf) => (buf.toString("base64").match(/.{1,76}/g) || []).join("\r\n");
  const page = ["Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64", "", b64l(Buffer.from(html, "utf8"))].join("\r\n");
  const A = Array.isArray(att) ? att : [], inl = A.filter((a) => a.cid), files = A.filter((a) => !a.cid);
  if (!A.length) return page;
  const bnd = () => "op_" + crypto.randomBytes(12).toString("hex");
  const part = (a) => [`Content-Type: ${a.type}; name="${a.name}"`, "Content-Transfer-Encoding: base64", ...(a.cid ? [`Content-ID: <${a.cid}>`] : []),
    `Content-Disposition: ${a.cid ? "inline" : "attachment"}; filename="${a.name}"`, "", b64l(a.data)].join("\r\n");
  let body = page;
  if (inl.length) { const r = bnd(); body = [`Content-Type: multipart/related; type="text/html"; boundary="${r}"`, "", "--" + r, page, ...inl.flatMap((a) => ["--" + r, part(a)]), "--" + r + "--"].join("\r\n"); }
  if (files.length) { const m = bnd(); body = [`Content-Type: multipart/mixed; boundary="${m}"`, "", "--" + m, body, ...files.flatMap((a) => ["--" + m, part(a)]), "--" + m + "--"].join("\r\n"); }
  return body;
}
// check: only the login, no mail (does the mail work?)
function smtpSend({ to, subject, html, att, check }) {
  return new Promise((resolve) => {
    const { host, user, pass } = SMTP_LOGIN, port = +process.env.SMTP_PORT || 465;
    let sock, buf = "", waiter = null, done = false, step = 0;
    const finish = (ok, err) => { if (done) return; done = true; try { sock && sock.destroy(); } catch {} resolve({ ok, error: err }); };
    const onData = (d) => { buf += d.toString("utf8"); for (;;) { const lines = buf.split("\r\n"); if (lines.length < 2) break; const idx = lines.findIndex((l) => /^\d{3} /.test(l)); if (idx < 0) break; const resp = lines.slice(0, idx + 1); buf = lines.slice(idx + 1).join("\r\n"); if (waiter) { const w = waiter; waiter = null; w(resp); } } };
    const read = () => new Promise((r) => { waiter = r; });
    const send = async (line, expect) => { sock.write(line + "\r\n"); const r = await read(); const code = r[r.length - 1].slice(0, 3); if (expect && !expect.includes(code)) throw new Error("SMTP " + r.join(" ").slice(0, 120)); return r; };
    const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
    const msg = check ? "" : ["From: " + encWords(MAIL_NAME) + " <" + MAIL_ADDR + ">", "Reply-To: " + MAIL_REPLY, "To: " + to, "Date: " + new Date().toUTCString(), "Message-ID: <" + crypto.randomBytes(12).toString("hex") + "@" + (MAIL_ADDR.split("@")[1] || "outplay") + ">", "Subject: " + encWords(subject), "MIME-Version: 1.0", mimeBody(html, att)].join("\r\n");
    const run = async () => {
      let r = await read(); if (!r[r.length - 1].startsWith("220")) throw new Error("SMTP greeting");
      let ehlo = await send("EHLO outplay", ["250"]);
      if (port !== 465 && ehlo.some((l) => /STARTTLS/i.test(l))) { await send("STARTTLS", ["220"]); sock.removeListener("data", onData); sock = tlsMod.connect({ socket: sock, servername: host }); sock.on("data", onData); sock.on("error", (e) => finish(false, e.message)); await new Promise((ok) => sock.once("secureConnect", ok)); ehlo = await send("EHLO outplay", ["250"]); }
      await send("AUTH LOGIN", ["334"]); await send(b64(user), ["334"]); await send(b64(pass), ["235"]);
      if (check) { try { sock.write("QUIT\r\n"); } catch {} return finish(true); }
      const addr = MAIL_ADDR;
      await send("MAIL FROM:<" + addr + ">", ["250"]); await send("RCPT TO:<" + to + ">", ["250", "251"]); await send("DATA", ["354"]);
      await send(msg + "\r\n.", ["250"]); try { sock.write("QUIT\r\n"); } catch {}
      finish(true);
    };
    const t = setTimeout(() => finish(false, "SMTP timeout"), 25000 + Math.min(120000, Math.round(msg.length / 250)));
    const conn = () => { sock.on("data", onData); run().catch((e) => finish(false, e.message)).finally(() => clearTimeout(t)); };
    // the error handler goes on at creation: a refused/reset connection before "connect" must not kill the process
    try { sock = port === 465 ? tlsMod.connect({ host, port, servername: host }) : netMod.connect({ host, port }); } catch (e) { clearTimeout(t); return finish(false, e.message); }
    sock.on("error", (e) => { clearTimeout(t); finish(false, e.message); });
    sock.setTimeout(20000, () => { clearTimeout(t); finish(false, "SMTP idle"); });
    sock.on("close", () => { clearTimeout(t); finish(false, "SMTP closed"); });
    sock.once(port === 465 ? "secureConnect" : "connect", conn);
  });
}
async function sendMail({ to, subject, html, att }) {
  if (!MAIL_ON) return { ok: false, error: "שליחה במייל לא זמינה כרגע" };
  const r = await MQ.after(await sendMailRaw({ to, subject, html, att })); // r.why: the reason, one of a few words (mailq.js)
  // logged without the address (an SMTP refusal can quote it)
  if (!r.ok) { const why = String(r.error || "send failed").replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, "<address>"), what = String(subject || "").slice(0, 60); console.error("mail failed:", why, "|", what); try { logErr("mail", why, what); } catch {} }
  return r;
}
async function sendMailRaw({ to, subject, html, att }) {
  try {
    if (process.env.RESEND_API_KEY) {
      const A = Array.isArray(att) ? att : [], big = A.reduce((n, a) => n + a.data.length, 0);
      const r = await fetch("https://api.resend.com/emails", { signal: AbortSignal.timeout(10000 + Math.min(120000, Math.round(big / 200))), method: "POST", headers: { Authorization: "Bearer " + process.env.RESEND_API_KEY, "Content-Type": "application/json" }, body: JSON.stringify(Object.assign({ from: `${MAIL_NAME} <${MAIL_ADDR}>`, reply_to: MAIL_REPLY, to: [to], subject, html }, A.length ? { attachments: A.map((a) => Object.assign({ filename: a.name, content: a.data.toString("base64"), content_type: a.type }, a.cid ? { content_id: a.cid } : {})) } : {})) });
      return r.ok ? { ok: true } : { ok: false, error: "Resend " + r.status };
    }
    return await smtpSend({ to, subject, html, att });
  } catch (e) { return { ok: false, error: e.message }; }
}
/* mails that could not leave are kept and go out by themselves once the mail works again (mailq.js): the welcome mail, every
   notice of booking.js (session, card, gift, homework) and the internal notices. The summary mails wait on the same stop. */
const WELCOME_SUBJ = "ברוך הבא ל-OUTPLAY POKER LAB";
const MQ = require("./mailq.js")({
  on: () => MAIL_ON, retryMs: MAIL_RETRY_MS, get: rGetStrict, set: rSet, loadUntilOk, now: () => booking.now(),
  send: sendMail, check: process.env.RESEND_API_KEY ? null : () => smtpSend({ check: true }),
  // a refused login with another address in the settings than the one the mails leave from: said next to what to do
  hint: process.env.RESEND_API_KEY || SMTP_LOGIN.user.toLowerCase() === MAIL_ADDR.toLowerCase() ? "" : `צריך לבדוק גם את השדה SMTP_USER: כתובה שם כתובת אחרת, לא ${MAIL_ADDR}.`,
  // the mail of a kept notice, written now. late: it waited, so first: is it still true?
  build: (x, late) => {
    if (x.kind === "welcome") { const a = PLAYERS[x.user]; return a && a.google && !a.welcomed ? { to: a.google, subject: WELCOME_SUBJ, html: welcomeEmail(a, x.base || PUBLIC_URL) } : null; }
    if (x.html) return { to: x.to, subject: x.subject, html: x.html };
    if (late && x.kind === "hw" && x.ref && !lab.hwOpen(x.user).some((h) => h.id === x.ref)) return null; // taken back by the coach, or its time is over
    return booking.mailOf(x, late);
  },
  sent: (x) => { const a = x.kind === "welcome" && PLAYERS[x.user]; if (a) { a.welcomed = Date.now(); playersSaveSoon(); } },
  free: () => sumsFree(),
});
// welcome mails lost by the version before the queue: accounts of the last 3 days that never got one (one opened around the
// start of this server is left alone: the server from before may have just sent it)
async function lostWelcomes() {
  const lost = new Set(MQ.view().dead.filter((x) => x.kind === "welcome").map((x) => x.user));
  for (const a of Object.values(PLAYERS)) if (a.google && !a.welcomed && !a.disabled && !lost.has(a.user) && a.created < BOOT_TS - 120000 && Date.now() - a.created < 3 * 86400000) await sendWelcome(a, PUBLIC_URL);
}
// what the admin center shows: do the mails leave, since when not and why, and who waits for what
function mailView() {
  const v = MQ.view(), nm = (x) => Object.assign(x, { name: (PLAYERS[x.user] || playerByMail(x.to) || {}).name || "" });
  v.wait.forEach(nm); v.dead.forEach(nm);
  for (const [tok, e] of Object.entries(MAILQ)) if (e.held) { const pl = playerByTok(tok); if (pl) v.wait.push({ id: tok, to: pl.google || "", user: pl.user, name: pl.name, kind: "sum", subject: SUM_SUBJ, at: +e.at || 0, end: 0, why: "" }); }
  return v;
}
// why a mail that was asked for now did not leave, for the admin (with what to do about it) or the coach
const mailWhy = (r, fix) => { const v = MQ.view(); return MQ.whyHe(r && r.why) + (fix && v.stopped && v.fix ? ". " + v.fix : ""); };
// keep Latin/number runs (4-bet, AK, 3x) readable inside Hebrew text in mail clients
// (a sentence's own period stays outside the run, the sign of "-0.5BB" and a card's suit inside it; a comma, a period or a dot alone between two runs gets a right-to-left
// mark, or the two would melt into one run and swap places; split first, escape after: escaping first turned the apostrophe in צ'ק into &#39; and then wrapped the 39)
const ltrRuns = (t) => String(t == null ? "" : t).split(/((?:(?<![^\s(])[+\-](?=\d))?[A-Za-z0-9](?:[A-Za-z0-9+\-.%/♠♥♦♣]*[A-Za-z0-9+%♠♥♦♣])?(?: [A-Za-z0-9](?:[A-Za-z0-9+\-.%/♠♥♦♣]*[A-Za-z0-9+%♠♥♦♣])?)*)/).map((x, i, A) => (i % 2 ? `<span dir="ltr" style="unicode-bidi:embed">${escH(x)}</span>` : escH(x) + (i && i < A.length - 1 && /^[,.;:·|()!?\s]+$/.test(x) ? "\u200f" : ""))).join("");
// homework texts mark their math ("37.8 / 5.9 = 6.4") with LRI/PDI: keep it left to right and on one line, and let a
// long one break only before "=" (the marks stay inside, for an app that drops dir)
const hwText = (t) => String(t == null ? "" : t).split(/\u2066([^\u2069]*)\u2069/).map((x, i) => {
  if (!(i % 2)) return ltrRuns(x);
  const parts = x.length > 30 ? x.split(/ (?==)/) : [x];
  return `\u200f<span dir="ltr" style="unicode-bidi:embed">\u2066${parts.map((p) => `<span style="white-space:nowrap">${escH(p)}</span>`).join(" ")}\u2069</span>\u200f`;
}).join("");
// one key hand in words, street by street: positions (the student's in green), the board, the pot, every action,
// who won, and only the cards shown at showdown
function handSteps(h) {
  const fr = Array.isArray(h.fr) ? h.fr : []; if (!fr.length) return "";
  const names = Array.isArray(h.names) ? h.names : [], pos = Array.isArray(h.pos) ? h.pos : [], hero = h.hero;
  const who = (i) => `<span dir="ltr" style="unicode-bidi:embed;white-space:nowrap;font-weight:800;color:${i === hero ? BR.gr : BR.tx}">${escH(pos[i] || "?")}</span>`;
  const by = (c) => { let b = -1, bl = 0; names.forEach((n, i) => { if (n && c.startsWith(n + ": ") && n.length > bl) { b = i; bl = n.length; } }); return b; };
  const amt = (v) => `<span dir="ltr" style="unicode-bidi:embed;white-space:nowrap">${escH(String(v))} BB</span>`;
  // between two actions: with a right-to-left mark on both sides. Without them an amount and the position after it ("2.2 BB · SB")
  // melt into one left-to-right run and swap places, and the line gives the raise to the wrong player
  const dot = `\u200f <span style="color:${BR.mu}">·</span> \u200f`;
  const STREET = { "פלופ": 1, "טרן": 1, "ריבר": 1 }, rows = []; let cur = null, end = null;
  let pf = null;
  for (const f of fr) {
    const c = String((f && f.c) || ""), prev = pf; pf = f;
    if (c === "פתיחת היד" || STREET[c] || !cur) { cur = { t: STREET[c] ? c : "פריפלופ", b: STREET[c] && Array.isArray(f.b) ? f.b : [], pot: f.pot, a: [] }; rows.push(cur); if (c === "פתיחת היד" || STREET[c]) continue; }
    if (c === "סיום היד") { end = f; continue; }
    if (c === "הימור שלא נענה חוזר") {
      let gi = -1, back = 0;
      if (prev && Array.isArray(prev.s) && Array.isArray(f.s)) f.s.forEach((x, i) => { const p = prev.s[i], dv = p && x ? (+p[1] || 0) - (+x[1] || 0) : 0; if (dv > back + 1e-9) { back = dv; gi = i; } });
      cur.a.push(gi >= 0 ? `${who(gi)}: מקבל בחזרה ${amt(Math.round(back * 100) / 100)}` : `<span style="color:${BR.mu}">${escH(c)}</span>`); continue;
    }
    const i = by(c); if (i >= 0) cur.a.push(`${who(i)}: ${ltrRuns(c.slice(names[i].length + 2))}`);
  }
  if (end && Array.isArray(end.s)) {
    const r = { t: "סיום", b: [], pot: null, a: [] };
    end.s.forEach((x, i) => { if (x && x[3] > 0) r.a.push(`${who(i)} זוכה ב-${amt(x[3])}`); });
    (h.sh || []).forEach((v, i) => { const ho = (h.ho || [])[i]; if (v && i !== hero && Array.isArray(ho) && ho.length === 2) r.a.push(`${who(i)} הראה <span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;white-space:nowrap">${ho.map((x) => cardHtml(x, 20, true)).join("")}</span>`); });
    if (r.a.length) rows.push(r);
  }
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin:10px 0 0">${rows.map((r) => `<tr><td style="padding:7px 0;border-top:1px solid ${BR.bd}">
<div style="font-size:12.5px;font-weight:800;color:${BR.gr};margin:0 0 3px">${r.t}${r.b.length ? ` <span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;white-space:nowrap">${r.b.map((x) => cardHtml(x, 20, true)).join("")}</span>` : ""}${r.pot != null ? `<span style="color:${BR.mu};font-weight:700"> · קופה ${amt(r.pot)}</span>` : ""}</div>
<div style="font-size:13.5px;line-height:1.6;color:${BR.tx}">${r.a.join(dot) || `<span style="color:${BR.mu}">אין פעולות</span>`}</div></td></tr>`).join("")}</table>`;
}
// the two key hands in the mail: each with its animated picture (inline in the mail), the hand in words, and its video
// attached to the mail (a video too big to attach opens from a link, with no sign-in)
function keyHandsMail(d, url, x) {
  const key = (d.key || []).slice(0, 2); if (!key.length) return "";
  const X = x || {}, tok = (String(url).match(/\/s\/([a-f0-9]+)/) || [])[1] || "", base = String(url).replace(/\/s\/[a-f0-9]+\/?$/, ""), L = LESSONS[topicOf(d)];
  const cards = key.map((h, i) => {
    if (!h || typeof h !== "object") return "";
    const hero = h.hero, pos = (h.pos || [])[hero] || "", ho = (h.ho || [])[hero], f0 = (h.fr || [])[0];
    const st0 = f0 && Array.isArray(f0.s) && f0.s[hero] ? Math.round(((+f0.s[hero][0] || 0) + (+f0.s[hero][1] || 0)) * 10) / 10 : null;
    const net = h.net != null && isFinite(+h.net) ? +h.net : null, netCol = net > 0 ? BR.gr : net < 0 ? "#FF6B6B" : BR.mu;
    const top = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse"><tr>
<td style="vertical-align:top;font-family:${FONT}"><div style="font-size:16px;font-weight:800;color:${BR.tx}">יד ${i + 1}${h.h != null ? ` <span dir="ltr" style="unicode-bidi:embed;color:${BR.mu};font-weight:700;font-size:13px">#${escH(h.h)}</span>` : ""}${h.head ? `<span style="color:${BR.mu};font-weight:700;font-size:13px"> · ${ltrRuns(h.head)}</span>` : ""}</div>
${keyWhy(h) ? `<div style="font-size:13px;font-weight:700;color:${BR.am};margin:2px 0 0">${escH(keyWhy(h))}</div>` : ""}</td>
${net != null ? `<td align="left" style="vertical-align:top;white-space:nowrap;font-size:15px;font-weight:800;color:${netCol}"><span dir="ltr" style="unicode-bidi:embed">${net > 0 ? "+" : ""}${escH(String(net))} BB</span></td>` : ""}</tr></table>
<div style="font-size:14px;color:${BR.tx};margin:6px 0 0">היד שלך:${Array.isArray(ho) && ho.length === 2 ? ` <span dir="ltr" style="display:inline-block;direction:ltr;unicode-bidi:isolate;white-space:nowrap">${ho.map((c) => cardHtml(c, 22, true)).join("")}</span>` : ""}${pos ? ` ב-<span dir="ltr" style="unicode-bidi:embed;font-weight:800">${escH(pos)}</span>` : ""}${st0 != null ? `<span style="color:${BR.mu}"> · ערימה <span dir="ltr" style="unicode-bidi:embed;white-space:nowrap">${st0} BB</span></span>` : ""}</div>`;
    const G = X.gif && X.gif[i], pic = G ? `<div style="text-align:center;margin:12px 0 2px"><img src="${escH(G.src)}" width="${G.w}" height="${G.h}" alt="היד צעד אחר צעד" style="display:inline-block;width:${G.w}px;max-width:100%;height:auto;border:0;border-radius:12px"></div>` : "";
    const v = d.vid && d.vid[i], vm = X.vid && X.vid[i];
    const vurl = v && tok ? base + "/v/" + tok + "/" + i + (v.type === "video/webm" ? ".webm" : ".mp4") + (v.ts ? "?t=" + v.ts : "") : "";
    const vl = vm === "att" ? `<div style="font-size:13.5px;color:${BR.tx};margin:10px 0 0"><b style="color:${BR.gr}">▶</b> הסרטון של היד, עם סאונד, מצורף למייל הזה (בסוף המייל).${vurl ? `<span style="color:${BR.mu};font-size:12.5px"> אם הוא לא נפתח: <a href="${escH(vurl)}" style="color:${BR.gr};text-decoration:underline">לצפייה בדפדפן</a>, בלי התחברות.</span>` : ""}</div>`
      : v && tok ? `<div style="font-size:13.5px;margin:10px 0 0"><a href="${escH(base + "/v/" + tok + "/" + i + (v.type === "video/webm" ? ".webm" : ".mp4") + (v.ts ? "?t=" + v.ts : ""))}" style="color:${BR.gr};font-weight:800;text-decoration:underline">▶ לצפייה בסרטון של היד</a><span style="color:${BR.mu}"> (נפתח בלי התחברות)</span></div>` : "";
    return mCard(top + pic + handSteps(h) + vl, { bg: BR.sf2, r: 12, pad: "14px", m: "12px 0 0", mb: 0 });
  }).join("");
  return mCard(`<div style="font-size:17px;font-weight:800;color:${BR.tx};margin-bottom:2px">שתי הידיים המרכזיות שלך</div><div style="font-size:13px;color:${BR.mu}">הידיים שהכי כדאי ללמוד מהן מהאימון.${L ? " שאלה לכל יד: " + escH(L.ask) : ""}</div>${cards}`);
}
// the topic's homework inside the mail: the questions here, the answers and their explanations at the end of the mail
const HW_LETTERS = ["א", "ב", "ג", "ד", "ה", "ו"];
function mailHw(d, pl) {
  const tid = topicOf(d); if (!tid || topicHidden(tid) || !TP.get(tid)) return null;
  let dl = 0;
  if (pl) { try { const H = lab.hwOpen(pl.user, d.ck || null).find((x) => x.mod === "tq" + tid); if (H && H.lv) dl = H.lv; } catch {} }
  if (!dl) dl = TP.depth(tid, pl ? levelOfPlayer(pl) : lvOf(d.level) || 1);
  const spots = TP.spotsOf(tid, dl).slice(0, 8).map(TP.spotOut).filter((q) => Array.isArray(q.opts) && q.opts.length >= 2 && q.opts.length <= HW_LETTERS.length && q.opts[q.ans] != null);
  return spots.length ? { tid, lv: dl, spots } : null;
}
function hwQuestionsMail(H, base) {
  if (!H || !H.spots.length) return "";
  const L = LESSONS[H.tid];
  const qs = H.spots.map((q, k) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin:${k ? 14 : 6}px 0 0"><tr><td width="30" style="width:30px;vertical-align:top;padding:1px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="22" height="22" bgcolor="${BR.gr}" align="center" style="width:22px;height:22px;background-color:${BR.gr};border-radius:11px;color:${BR.on};font-weight:800;font-size:12px;line-height:22px;text-align:center">${k + 1}</td></tr></table></td>
<td style="vertical-align:top"><div style="font-size:14.5px;line-height:1.6;color:${BR.tx};font-weight:700">${hwText(q.q)}</div>${q.opts.map((o, j) => `<div style="font-size:14px;line-height:1.55;color:${BR.tx};margin:4px 0 0"><b style="color:${BR.gr}">${HW_LETTERS[j]}.</b> ${hwText(o)}</div>`).join("")}</td></tr></table>`).join("");
  return mCard(`<div style="font-size:17px;font-weight:800;margin:0 0 2px;color:${BR.tx}">שיעורי הבית של הנושא</div><div style="font-size:13px;color:${BR.mu};margin:0 0 4px">${H.spots.length} שאלות${L ? " על " + escH(L.t) : ""}. כדאי לענות לבד קודם: התשובות וההסברים מחכים בסוף המייל.</div>${qs}${base != null ? `<div style="font-size:12.5px;line-height:1.6;color:${BR.mu};margin:14px 0 0">רוצה שהמאמן יראה את התשובות שלך? <a href="${escH(base + "/lab/hw/" + H.tid)}" style="color:${BR.gr};font-weight:700;text-decoration:underline">אפשר לענות גם במעבדה</a></div>` : ""}`, { edge: `border-right:4px solid ${BR.gr};` });
}
function hwAnswersMail(H) {
  if (!H || !H.spots.length) return "";
  return mCard(`<div style="font-size:17px;font-weight:800;margin:0 0 2px;color:${BR.tx}">התשובות לשיעורי הבית</div>${H.spots.map((q, k) => `<div style="font-size:14px;line-height:1.55;color:${BR.tx};margin:12px 0 0"><b>${k + 1}. <span style="color:${BR.gr}">${HW_LETTERS[q.ans]}</span> - ${hwText(q.opts[q.ans])}</b></div><div style="font-size:13.5px;line-height:1.65;color:${BR.mu};margin:2px 0 0">${hwText(q.why)}</div>`).join("")}`, { edge: `border-right:4px solid ${BR.gr};` });
}
// what goes inside a student's mail: the animated hands (inline pictures), the hand videos (attached while they fit in
// MAIL_ATT_MAX together), and the topic's homework questions at the student's depth
const MAIL_ATT_MAX = 15 * 1024 * 1024, GIF_W = 270;
function gifBox(data) { const w = data.readUInt16LE(6) || 540, h = data.readUInt16LE(8) || 960; return { w: GIF_W, h: Math.round((GIF_W * h) / w) }; }
async function mailParts(tok, d, pl) {
  const x = { gif: [], vid: [], hw: mailHw(d, pl) }, att = [], key = (d.key || []).slice(0, 2); let size = 0;
  for (let n = 0; n < key.length; n++) {
    const g = d.gif && d.gif[n]; if (!g || !key[n] || (g.h != null && String(g.h) !== String(key[n].h))) continue;
    try { const s = await rGet("outplay_gif:" + tok + ":" + n); if (!s) continue; const data = Buffer.from(s, "base64"), cid = "hand" + (n + 1) + "@outplay";
      att.push({ name: "hand-" + (n + 1) + ".gif", type: "image/gif", data, cid }); size += data.length; x.gif[n] = Object.assign({ src: "cid:" + cid }, gifBox(data)); } catch (e) { console.error("mail picture", e.message); }
  }
  for (let n = 0; n < key.length; n++) {
    const v = d.vid && d.vid[n]; if (!v || v.type !== "video/mp4" || !(v.cnt >= 1) || (v.size > 0 && size + v.size > MAIL_ATT_MAX)) continue;
    try { const parts = []; for (let i = 0; i < v.cnt; i++) { const c = await rGet("outplay_vid:" + tok + ":" + n + ":" + i); if (!c) throw new Error("a part is missing"); parts.push(Buffer.from(c, "base64")); }
      const data = Buffer.concat(parts); if (size + data.length > MAIL_ATT_MAX) continue;
      att.push({ name: "OUTPLAY-hand-" + (n + 1) + ".mp4", type: "video/mp4", data }); size += data.length; x.vid[n] = "att"; } catch (e) { console.error("mail video", e.message); }
  }
  return { x, att };
}
// the sample summary's pictures and videos: made by the platform's own drawing from the same made-up hands (samples/)
function sampleParts(d) {
  const x = { gif: [], vid: [], hw: mailHw(d, null) }, att = [];
  for (const n of [1, 2]) {
    try { const data = fs.readFileSync(path.join(__dirname, "samples", "sample-hand-" + n + ".gif")), cid = "hand" + n + "@outplay"; att.push({ name: "hand-" + n + ".gif", type: "image/gif", data, cid }); x.gif[n - 1] = Object.assign({ src: "cid:" + cid }, gifBox(data)); } catch {}
    try { const data = fs.readFileSync(path.join(__dirname, "samples", "sample-hand-" + n + ".mp4")); att.push({ name: "OUTPLAY-hand-" + n + ".mp4", type: "video/mp4", data }); x.vid[n - 1] = "att"; } catch {}
  }
  return { x, att };
}
function keyVidBlock(d, url) {
  const key = (d.key || []).slice(0, 2); if (!key.length) return "";
  const tok = (String(url).match(/\/s\/([a-f0-9]+)/) || [])[1] || "", base = String(url).replace(/\/s\/[a-f0-9]+\/?$/, "");
  const rows = key.map((h, i) => {
    const v = d.vid && d.vid[i], href = v && tok ? base + "/v/" + tok + "/" + i + (v.type === "video/webm" ? ".webm" : ".mp4") + (v.ts ? "?t=" + v.ts : "") : url;
    const net = h && h.net != null ? (h.net > 0 ? "+" : "") + h.net : "";
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${i ? BR.sf2 : BR.gr}" style="width:100%;background-color:${i ? BR.sf2 : BR.gr};border:1px solid ${i ? BR.bd : BR.gr};border-radius:10px;border-collapse:separate;margin:8px 0"><tr><td style="padding:0"><a href="${escH(href)}" style="display:block;text-decoration:none;padding:11px 14px;color:${i ? BR.tx : BR.on};font-family:${FONT}"><b>▶ יד ${i + 1}${h && h.h ? " (#" + escH(h.h) + ")" : ""}</b>${h && h.head ? " - " + ltrRuns(h.head) : ""}${keyWhy(h) ? `<span style="display:block;font-size:13px;font-weight:700">${escH(keyWhy(h))}</span>` : ""}<span style="display:block;font-size:12px;opacity:.85">${v ? "סרטון של היד" : "צפייה ביד צעד אחר צעד"}${net ? ` · תוצאה: <span dir="ltr" style="unicode-bidi:embed">${escH(net)} BB</span>` : ""}</span></a></td></tr></table>`;
  }).join("");
  return mCard(`<div style="font-size:17px;font-weight:800;color:${BR.tx};margin-bottom:2px">שתי הידיים המרכזיות שלך</div><div style="font-size:13px;color:${BR.mu}">הידיים שהכי כדאי ללמוד מהן מהאימון.${LESSONS[topicOf(d)] ? " שאלה לכל יד: " + escH(LESSONS[topicOf(d)].ask) : ""}</div>${rows}`);
}
function summaryEmail(d, url, nx, parts) {
  const X = parts || {};
  const B = deepBlocks(d, { mistakes: 3, mail: true }), L = LESSONS[topicOf(d)];
  const date = new Date(d.ts || Date.now()).toLocaleDateString("he-IL");
  const hw = hwList(d).map((x, i) => `<tr><td width="30" style="width:30px;vertical-align:top;padding:6px 0"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="22" height="22" bgcolor="${BR.am}" align="center" style="width:22px;height:22px;background-color:${BR.am};border-radius:11px;color:${BR.on};font-weight:800;font-size:12px;line-height:22px;text-align:center">${i + 1}</td></tr></table></td><td style="padding:6px 0;font-size:14px;line-height:1.55;color:${BR.tx}"><b style="color:${BR.am}">${txH(x[0])}:</b> ${txH(x[1])}</td></tr>`).join("");
  const head = `<div style="direction:ltr;text-align:right"><span style="font-family:Montserrat,${FONT};font-style:italic;font-weight:900;font-size:22px;color:${BR.gr}">OUTPLAY</span> <span style="font-weight:800;font-size:13px;letter-spacing:2px;color:${BR.tx}">POKER LAB</span></div>
<div style="font-size:24px;font-weight:800;margin:10px 0 2px;color:${BR.tx}">היי ${escH(d.name)}, זה הסיכום שלך</div>
<div style="font-size:13px;color:${BR.mu}">${date}${d.coach ? " · מאמן: " + escH(d.coach) : ""}${L ? ` · הנושא: ${escH(L.t)}` : ""}</div>
<div style="font-size:14px;color:${BR.tx};margin-top:10px">סגנון המשחק שלך: <b style="color:${BR.gr}">${escH(d.style.label)}</b></div>`;
  const hwCard = `<div style="font-size:17px;font-weight:800;margin:0 0 2px;color:${BR.tx}">שיעורי הבית שלך</div><div style="font-size:13px;color:${BR.mu};margin:0 0 6px">נבנו מהנתונים והידיים שלך באימון הזה.</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">${hw}</table>`;
  return mDoc(`${mCard(head, { edge: `border-top:4px solid ${BR.gr};`, pad: "20px" })}
${topicMail(d, url, X.hw)}${B.score}${B.insights}${B.mistakes}${keyHandsMail(d, url, X)}${B.stats}${B.positions}${B.progress}
${mCard(hwCard, { edge: `border-right:4px solid ${BR.am};` })}
${hwQuestionsMail(X.hw, String(url).replace(/\/s\/[a-f0-9]+\/?$/, ""))}
${nx || ""}
${mBtn(url, "לסיכום המלא וגרף הסשן", { center: true, m: "20px auto 4px", pad: "13px 30px", fs: 16 })}
<div style="text-align:center;font-size:12px;color:${BR.mu};margin:0 0 6px">נפתח בלי התחברות</div>
${hwAnswersMail(X.hw)}
<div style="text-align:center;font-size:12px;color:${BR.mu};margin-top:14px">OUTPLAY POKER LAB<br>אפשר להשיב למייל הזה עם שאלות למאמן.</div>`, { title: "הסיכום שלך מהאימון", pre: (d.name ? d.name + ", " : "") + "הסיכום מהאימון" + (L ? " בנושא " + L.t : "") + ": הידיים המרכזיות, הציון ושיעורי הבית." });
}

/* the sample summary (admin: settings): a made-up student and made-up hands, through the same mail and page a student gets.
   The one mistake in it is computed: the push/fold table has A2o as an all-in from the SB at 10BB when everyone folded. */
const SAMPLE_KEY = "outplay_sample_sum";
function sampleHand(h, names, pos, btn, hero, ho, sh, start, evs, head, why) {
  const n = names.length, r1 = (v) => Math.round(v * 10) / 10, S = { stack: start.slice(), bet: Array(n).fill(0), folded: Array(n).fill(0), win: Array(n).fill(0), allin: Array(n).fill(0), pot: 0, board: [] };
  const fr = [], snap = (c, done) => fr.push({ b: S.board.slice(), pot: r1(S.pot), s: names.map((_, i) => [r1(S.stack[i]), r1(S.bet[i]), S.folded[i], r1(S.win[i]), S.allin[i]]), c, d: done ? 1 : 0 });
  const ST = { FLOP: "פלופ", TURN: "טרן", RIVER: "ריבר" };
  for (const e of evs) {
    if (e[0] === "post") { S.stack[e[1]] -= e[2]; S.bet[e[1]] += e[2]; S.pot += e[2]; }
    else if (e[0] === "open") snap("פתיחת היד");
    else if (e[0] === "board") { S.board = e[1]; S.bet = Array(n).fill(0); snap(ST[e[2]]); }
    else if (e[0] === "act") {
      const [, i, t, add] = e; S.stack[i] -= add || 0; S.pot += add || 0; S.bet[i] += add || 0; if (t === "fold") S.folded[i] = 1;
      snap(names[i] + ": " + (t === "fold" ? "פולד" : t === "check" ? "צ'ק" : t === "call" ? "משלם " + r1(add) + " BB" : t === "bet" ? "הימור " + r1(add) + " BB" : "רייז ל-" + r1(S.bet[i]) + " BB"));
    } else if (e[0] === "unc") { S.stack[e[1]] += e[2]; S.pot -= e[2]; S.bet[e[1]] -= e[2]; snap("הימור שלא נענה חוזר");
    } else if (e[0] === "win") { S.win[e[1]] = S.pot; S.stack[e[1]] += S.pot; snap("סיום היד", true); }
  }
  return { h, names, pos, btn, hero, ho, sh, net: r1(S.stack[hero] - start[hero]), head, fr, why };
}
function sampleSummary(tok) {
  const st = { hands: 46, vpip: 12, pfr: 9, opp3: 20, b3: 2, oppAts: 10, ats: 4, oppF3: 5, f3: 3, oppCb: 8, cb: 5, oppFcb: 6, fcb: 3, sawFlop: 14, wtsd: 5, wsd: 3, bets: 20, calls: 9 };
  const me = "תלמיד לדוגמה";
  const h1 = sampleHand(17, [me, "שחקן B", "שחקן C"], ["BTN", "SB", "BB"], 0, 0, [["Ah", "Qd"], null, ["Qh", "Jc"]], [1, 0, 1], [30, 30, 30],
    [["post", 1, 0.5], ["post", 2, 1], ["open"], ["act", 0, "raise", 2.2], ["act", 1, "fold"], ["act", 2, "call", 1.2], ["board", ["Qc", "7d", "2s"], "FLOP"], ["act", 2, "check"], ["act", 0, "bet", 1.6], ["act", 2, "call", 1.6],
     ["board", ["Qc", "7d", "2s", "5h"], "TURN"], ["act", 2, "check"], ["act", 0, "check"], ["board", ["Qc", "7d", "2s", "5h", "Kd"], "RIVER"], ["act", 2, "bet", 4], ["act", 0, "call", 4], ["win", 0]], "הגעה לשואודאון", "star");
  const h2 = sampleHand(23, ["שחקן C", me, "שחקן B"], ["BTN", "SB", "BB"], 0, 1, [null, ["Ah", "2c"], null], [0, 0, 0], [18, 10, 25],
    [["post", 1, 0.5], ["post", 2, 1], ["open"], ["act", 0, "fold"], ["act", 1, "fold"], ["unc", 2, 0.5], ["win", 2]], "זכייה ללא קרב (כולם קיפלו)", "mistake");
  const x = cleanExt({ g: { score: 74, n: 38, good: 27, inacc: 7, mist: 3, carr: 1, est: 2, loss: 5.2, pre: [24, 19], post: [14, 8],
    top: [{ h: 23, st: "PREFLOP", k: "A2o", hole: ["Ah", "2c"], pos: "SB", lab: "פולד", best: "אול-אין", txt: "ב-10BB מה-SB, כשכולם קיפלו לפניך, A2o היא אול-אין לפי טבלת הפוש-פולד. פולד כאן מוותר על הבליינדים שאפשר לקחת.", loss: 0.6, g: "m" }] },
    pos: { BTN: { h: 8, vp: 4, pr: 4, net: 9.1 }, CO: { h: 8, vp: 2, pr: 2, net: 1.5 }, SB: { h: 8, vp: 1, pr: 1, net: -1.5 }, BB: { h: 7, vp: 3, pr: 1, net: -3.4 }, UTG: { h: 8, vp: 1, pr: 1, net: -1 }, HJ: { h: 7, vp: 1, pr: 0, net: -0.5 } },
    curve: [0, -1, -1.5, 0.5, 2, 1.5, 4, 3, 6.5, 6, 8.2, 7.6, 4.2], ev: { a: 4.2, e: 3.1 }, best: { h: 17, net: 8.3 }, worst: { h: 31, net: -6.2 } });
  return { v: 1, sample: true, tok, ck: "", name: me, coach: "OUTPLAY", ts: Date.now(), room: "SAMPLE", hands: 46, net: 4.2, st, style: styleOf(Object.assign({ hands: 46 }, st)), key: [h1, h2], x, prev: null, topic: 1, level: "basic", quiz: null, sessions: 1, mailed: Date.now() };
}
// the block at the end of the mail after a session: the next session the student's level sits in, and a sign-up button
async function nextBlock(pl) {
  const lv = levelOfPlayer(pl), s = booking.nextOpen(lv) || await nextSession(lv), url = (s && s.url) || SITE_URL;
  const sl = (s && s.lv) || lv, up = sl !== lv ? `<div style="font-size:13px;color:${BR.mu};margin:-6px 0 12px">האימון פתוח גם לשחקני ${LEVEL_HE[lv]}, עם אותה כרטיסייה.</div>` : "";
  const btn = mBtn(url, s ? "להרשמה לסשן" : "לסשנים הקרובים", { m: "0" });
  return mCard(`<div style="font-size:17px;font-weight:800;margin:0 0 4px;color:${BR.tx}">הסשן הבא ברמת ${LEVEL_HE[sl]}</div>
<div style="font-size:14px;color:${BR.mu};margin:0 0 12px">${s ? `<b style="color:${BR.tx}">${escH(s.title || "סשן אימון")}</b> · ${escH(whenHe(s.ts))}` : "המועדים הבאים מתפרסמים באתר. כדאי לשריין מקום, הקבוצות קטנות."}</div>${up}${btn}`, { edge: `border-right:4px solid ${BR.gr};` });
}
function welcomeEmail(a, base) {
  const acc = accessOf({ kind: "player", rec: a }), lv = Math.max(1, Math.min(3, +a.tier || (a.intake && a.intake.level) || 1)), plan = planOut(a);
  const li = (t) => `<tr><td style="width:22px;vertical-align:top;padding:5px 0;color:${BR.gr};font-weight:900">✓</td><td style="padding:5px 0;font-size:14.5px;color:${BR.tx};line-height:1.5">${t}</td></tr>`;
  const card = (inner, edge) => mCard(inner, { edge: edge ? `border-right:4px solid ${edge};` : "", pad: "16px 18px" });
  const trial = a.trialUntil && a.trialUntil > Date.now() && !(a.subUntil === 0 || a.subUntil > Date.now());
  const inLab = !acc.locked, bots = !acc.bots || acc.bots.open, how = bots ? "" : buyOpensHe(a); // what is open now, and how the rest opens
  return mDoc(`${mCard(`<div style="direction:ltr;text-align:right"><span style="font-family:Montserrat,${FONT};font-style:italic;font-weight:900;font-size:22px;color:${BR.gr}">OUTPLAY</span> <span style="font-weight:800;font-size:13px;letter-spacing:2px;color:${BR.tx}">POKER LAB</span></div>
<div style="font-size:24px;font-weight:800;margin:10px 0 4px;color:${BR.tx}">היי ${escH(a.name)}, ברוך הבא <span style="white-space:nowrap">ל-OUTPLAY</span></div>
<div style="font-size:14.5px;color:${BR.mu};line-height:1.6">נרשמת לקבוצת <b style="color:${BR.gr}">${LEVEL_HE[lv]}</b>.${trial ? ` יש לך ${Math.max(1, Math.round((a.trialUntil - (a.trialStart || a.trialUntil)) / 86400000)) || CFG.trial.days} ימי ניסיון ${a.trialWhat === "bots" ? "במשחק מול הבוטים ובדוח הניתוח" : "במעבדה ובמשחק מול הבוטים"}, עד ${escH(new Date(a.trialUntil).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" }))}.` : ""}</div>`, { edge: `border-top:4px solid ${BR.gr};`, pad: "20px" })}
${plan && plan.topics.length ? card(`<div style="font-size:17px;font-weight:800;margin:0 0 4px">3 הנושאים שלך מהשאלון</div><div style="font-size:13px;color:${BR.mu};margin:0 0 8px">${inLab ? "מכאן מתחילים. בפלטפורמה מחכה לך אתגר בחדר הכושר שמתאים בדיוק להם." : "מכאן מתחילים, באימונים עם המאמן."}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">${plan.topics.map((t) => li(ltrRuns(t.he))).join("")}</table>`, BR.am) : ""}
${card(`<div style="font-size:17px;font-weight:800;margin:0 0 8px">מה מחכה לך בפלטפורמה</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
${li(`אימונים חיים עם מאמן ${booking.inLevels(booking.sitsIn(lv))}: בוחרים מועד ומשריינים מקום`)}${li("סיכום אישי אחרי כל אימון עם המאמן: הידיים המרכזיות שלך ושיעורי בית")}${inLab ? li(`חדר כושר ברמת ${LEVEL_HE[lv]}: אימון יומי של ${ltrRuns("15")} תרגילים, עם הסבר על כל החלטה`) + li("ספריית ידיים וספוטים") : li(`${ltrRuns("5")} ידיים לתרגול חינם במעבדה, עם הסבר על כל החלטה`)}${bots ? li("משחק מול בוטים שמתאימים את עצמם אליך, ודוח ליקים אחרי כל משחק") + li(ltrRuns("דוח ניתוח לידיים שלך: מדביקים ידיים מ-GGPoker או מ-ClubGG, והמאמן בודק כל החלטה")) : ""}</table>${how ? `<div style="font-size:13.5px;color:${BR.mu};line-height:1.6;margin:8px 0 0">יש גם משחק מול בוטים ודוח ניתוח לידיים שלך. ${ltrRuns(how)}</div>` : ""}`)}
${mBtn(base, "כניסה לפלטפורמה", { center: true, m: "20px auto 10px", pad: "13px 30px", fs: 16 })}
${WHATSAPP_URL ? mBtn(WHATSAPP_URL, "להצטרפות לקהילת הוואטסאפ", { center: true, m: "0 auto 10px", bg: BR.sf2, fg: BR.tx, bd: BR.bd, fw: 700 }) : ""}
<div style="text-align:center;font-size:12px;color:${BR.mu};margin-top:14px">OUTPLAY POKER LAB · אפשר להשיב למייל הזה עם כל שאלה.</div>`, { title: "ברוך הבא ל-OUTPLAY POKER LAB" });
}
async function sendWelcome(a, base) {
  if (!MAIL_ON || !a.google || a.welcomed) return { ok: false };
  const r = await MQ.post({ to: a.google, user: a.user, kind: "welcome", subject: WELCOME_SUBJ, base: base || "", until: booking.now() + 7 * 86400000 });
  if (!r.ok) console.error("welcome mail not sent yet", a.user, r.why || "");
  return r;
}

/* the platform opens a coach's permanent room for a booked session (30 minutes before), with the room settings' defaults:
   20BB, ante, levels every 10 minutes, 30-second clock, time bank 3 x 30, accounts only. Players with a booking can sit down
   before the coach; the coach's device takes the room over as host (it gets the host token through /api/coach/today). */
function openBookedRoom(user, seatsN, hostName) {
  const a = ACCTS[user]; if (!a || !acctActive(a) || !a.roomCode) return null;
  const code = a.roomCode, key = `room_${code}_meta`, ex = rooms.get(code);
  if (ex && store.has(key)) { let m = null; try { m = JSON.parse(store.get(key)); } catch {} if (m && !m.ended) return { code, already: true }; }
  const n = Math.max(2, Math.min(9, seatsN | 0)), seats = Array.from({ length: n }, () => null); seats[0] = cleanName(hostName || a.name).slice(0, 40) || "COACH";
  const meta = { n, modeKey: "d20", customStack: 0, sb: 1250, bb: 2500, bba: 2500, levelMinutes: 10, clock: 30, clockPre: null, clockPost: null, timeBankChips: 3, fillBots: false, requireAccount: true,
    seats, perms: { report: true, hud: false, tags: false, review: false, export: false, reentry: true }, started: false, ended: false, createdAt: Date.now(),
    uids: Array.from({ length: n }, (_, i) => (i === 0 ? "c:" + a.user : null)), avs: Array.from({ length: n }, () => null), permanent: true, booked: true };
  for (const k of [...store.keys()]) if (k.startsWith(`room_${code}_`)) { store.delete(k); createdAt.delete(k); kvBump(k); }
  const hostToken = newToken();
  store.set(key, JSON.stringify(meta)); createdAt.set(key, Date.now()); kvBump(key);
  store.set(`room_${code}_queue`, "[]"); createdAt.set(`room_${code}_queue`, Date.now()); kvBump(`room_${code}_queue`);
  rooms.set(code, { hostToken, coach: "u:" + a.user, seatTokens: [], reqs: {}, created: Date.now(), touched: Date.now() });
  return { code, hostToken, host: seats[0], n };
}
// the room the platform opened is still there, not started by anyone else and not closed
function bookedRoomLive(code, hostToken) {
  const r = rooms.get(code); if (!r || !tokEq(String(hostToken || ""), r.hostToken)) return false;
  try { return !JSON.parse(store.get(`room_${code}_meta`) || "{}").ended; } catch { return false; }
}

// the coach already closed the room of a session (a room made since the given time): the student is not sent into it again
function bookedRoomOver(user, since) {
  const a = ACCTS[user]; if (!a || !a.roomCode) return false;
  try { const m = JSON.parse(store.get(`room_${a.roomCode}_meta`) || "{}"); return !!m.ended && (+m.createdAt || 0) >= since; } catch { return false; }
}

/* ---------- booking for remote coached sessions (booking.js) ---------- */
/* ---------- status page: is the platform working (no numbers, no names) ---------- */
let statusCache = null;
async function statusNow() {
  if (statusCache && Date.now() - statusCache.at < 60000) return statusCache;
  let store = true;
  if (UP_URL) { try { const r = await fetch(UP_URL, { method: "POST", signal: AbortSignal.timeout(4000), headers: { Authorization: "Bearer " + UP_TOK }, body: JSON.stringify(["PING"]) }); const j = await r.json(); store = !!(j && j.result); } catch { store = false; } }
  const recentCrash = ERRLOG.some((x) => x.src === "server" && /^crash/.test(x.msg) && Date.now() - x.ts < 3600000);
  statusCache = { at: Date.now(), parts: [
    { he: "האתר והשולחנות החיים", ok: !recentCrash },
    { he: "שמירת נתונים", ok: store },
    { he: "מיילים ותזכורות", ok: MAIL_ON && !MQ.stopped() },
  ] };
  return statusCache;
}
const STATUS_PAGE = (st) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="60"><title>סטטוס - OUTPLAY Poker Lab</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;600;800&display=swap" rel="stylesheet">
<style>body{margin:0;background:#060807;color:#F3F6F4;font-family:Heebo,Arial,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
.c{background:#101513;border:1px solid #222C28;border-radius:18px;padding:28px 26px;max-width:440px;width:100%}.top{display:flex;justify-content:center;margin-bottom:18px}.top svg{width:190px;height:auto}
h1{font-size:22px;margin:0 0 6px;text-align:center}.s{color:#A3AFA9;text-align:center;margin:0 0 20px;font-size:14px}
.r{display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-top:1px solid #222C28;font-size:16px}
.ok{color:#22D160;font-weight:600}.no{color:#ff9a88;font-weight:600}.d{display:inline-block;width:9px;height:9px;border-radius:50%;margin-inline-start:8px;vertical-align:middle}</style></head>
<body><main class="c"><div class="top">${LOGO_SVG}</div>${(() => { const all = st.parts.every((x) => x.ok); return `<h1>${all ? "הכל עובד" : "יש תקלה בחלק מהמערכת"}</h1><p class="s">${all ? "האימונים החיים, ההרשמה והמיילים פעילים." : "אנחנו על זה. האימונים שנקבעו נשמרים."}</p>`; })()}
${st.parts.map((x) => `<div class="r"><span>${x.he}</span><span class="${x.ok ? "ok" : "no"}">${x.ok ? "פעיל" : "תקלה"}<span class="d" style="background:${x.ok ? "#22D160" : "#ff9a88"}"></span></span></div>`).join("")}
<p class="s" style="margin:18px 0 0">נבדק ב-${new Date(st.at).toLocaleTimeString("he-IL", { timeZone: "Asia/Jerusalem", hour: "2-digit", minute: "2-digit" })}</p></main></body></html>`;

/* ---------- daily backup: accounts, students and bookings, one copy a day, the last 14 days ---------- */
const BAK_KEEP = 14, BAK_IDX = "outplay_bak_idx";
const bakData = () => ({ v: 1, ts: Date.now(), accounts: ACCTS, players: PLAYERS, sessions: booking._db() });
let bakState = { last: 0, day: "", ok: null, err: "" }, bakBusy = false;
async function bakIndex(strict) { let a = []; const r = strict ? await rGetStrict(BAK_IDX) : await rGet(BAK_IDX); try { a = r ? JSON.parse(r) : []; } catch {} return Array.isArray(a) ? a : []; }
async function backupNow(force) {
  if (bakBusy) return bakState; bakBusy = true;
  try {
    const t = Date.now(), day = ilDay(t), idx = await bakIndex(true);
    if (!force && idx.some((x) => x.day === day)) { const x = idx.find((y) => y.day === day); bakState = { last: x.ts, day, ok: true, err: "" }; return bakState; }
    const data = bakData(), parts = { accounts: JSON.stringify(data.accounts), players: JSON.stringify(data.players), sessions: JSON.stringify(data.sessions) };
    for (const [k, v] of Object.entries(parts)) await rSet("outplay_bak:" + day + ":" + k, v);
    const rec = { day, ts: t, coaches: Object.keys(ACCTS).length, students: Object.keys(PLAYERS).length, bookings: Object.keys(data.sessions.sessions || {}).length, kb: Math.round((parts.accounts.length + parts.players.length + parts.sessions.length) / 1024) };
    const next = [rec].concat(idx.filter((x) => x.day !== day)).sort((a, b) => b.ts - a.ts);
    for (const old of next.slice(BAK_KEEP)) for (const k of Object.keys(parts)) await rDel("outplay_bak:" + old.day + ":" + k);
    await rSet(BAK_IDX, JSON.stringify(next.slice(0, BAK_KEEP)));
    bakState = { last: t, day, ok: true, err: "" };
  } catch (e) { bakState = Object.assign({}, bakState, { ok: false, err: String(e.message || e).slice(0, 200) }); try { logErr("server", "backup failed: " + bakState.err, "daily backup"); } catch {} }
  finally { bakBusy = false; }
  return bakState;
}
// first check a few minutes after start (the data is loaded by then), then every hour: one backup per Israel day
setTimeout(() => { if (ACCOUNTS_ON) backupNow(false).catch(() => {}); }, 5 * 60000).unref();
setInterval(() => { if (ACCOUNTS_ON) backupNow(false).catch(() => {}); }, 3600000).unref();

const booking = require("./booking.js")({ upGet, loadUntilOk,
  dataDir: path.dirname(DATA_FILE), upUrl: UP_URL, upTok: UP_TOK, publicUrl: PUBLIC_URL, googleClientId: GOOGLE_CLIENT_ID,
  accts: () => ACCTS, players: () => PLAYERS, identOf, coachFromReq, isAdmin, sign, verify, tokEq, sendJSON, jsonBody, limited, baseUrl,
  postMail: (x) => MQ.post(x), mailOn: () => MAIL_ON, mailKit: { doc: mDoc, card: mCard, btn: mBtn }, baseCss: BASE_CSS, logo: LOGO_SVG, openBookedRoom, bookedRoomLive, bookedRoomOver, whatsappUrl: WHATSAPP_URL,
  // a monthly product paid through the clearing hook: the account by e-mail, or kept until that e-mail signs in
  // a punch card was bought (paid, or loaded by hand in the admin center): the trial once, and from the card date the bots
  // and the report, if the account exists (else at its first sign-in)
  onBuy: async (email, buy) => {
    const pl = playerByMail(email); if (!pl) return 0;
    const g = applyBuy(pl, buy || { t: Date.now(), n: 1 });
    if (g && (g.trial || g.card)) { await playersSaveNow(); return g.trial || g.card; }
    return 0;
  },
  buyNote: (email, forAdmin) => buyNote(playerByMail(email), forAdmin),
  // sessions taken back by hand in the admin center: what their purchase opened closes with it. Returns the line for the admin
  onBack: async (email) => { const pl = playerByMail(email), g = pl ? undoBuys(pl, email) : {}, he = backNote(g); if (he) await playersSaveNow(); return he; },
  cfg: () => CFG, cfgReady: CFG_READY, log: alog,
  grantProduct: async (email, product, lv, days, until) => {
    const pl = Object.values(PLAYERS).find((x) => String(x.google || "").toLowerCase() === email);
    if (!pl) { await subPendAdd(email, product, lv, days, until); return { pending: true }; }
    grantSub(pl, product, lv, days, until); await playersSaveNow(); return { user: pl.user, lab: pl.subUntil, bots: pl.botsUntil };
  },
});

/* ---------- the new practice lab (lab.js, /lab) ---------- */
const lab = require("./lab.js")({ upGet,
  dataDir: path.dirname(DATA_FILE), upUrl: UP_URL, upTok: UP_TOK, googleClientId: GOOGLE_CLIENT_ID, siteUrl: SITE_URL, quizUrl: QUIZ_URL, whatsappUrl: WHATSAPP_URL,
  players: () => PLAYERS, playersSaveNow, cleanName, plCookie: (a) => setAccess("pl", a.user, 90), identOf, accessOf, coachFromReq, isAdmin,
  sendJSON, jsonBody, limited, baseUrl, coachName,
  // topic homework: hidden topics (settings), a student's level, and the level of a valid punch card
  cfg: () => CFG, levelOf: levelOfPlayer, cardLevel: (rec) => booking.cardLevel(rec && rec.google),
  // the monthly league: lab answers count in it like the gym's
  lgAdd, lgMe, lgRows: async () => { await lgRoll(); return (await lgGet(lgMonthOf(Date.now()))).rows; },
  // the coach home: who booked a coach's sessions, who played in his rooms, his sessions, and the coaches (for the admin)
  coachBooked: (ck) => (!ck ? booking.coachBooked(null) : ck.startsWith("u:") ? booking.coachBooked(ck.slice(2)) : []),
  coachSessions: (ck) => (!ck ? booking.coachSessions(null) : ck.startsWith("u:") ? booking.coachSessions(ck.slice(2)) : []),
  coachRooms: (ck) => { const out = []; for (const pl of Object.values(PLAYERS)) for (const r of pl.summaries || []) if (r.ck && (!ck || r.ck === ck)) out.push({ user: pl.user, tok: r.tok, ts: r.ts, score: r.score, hands: r.hands }); return out; },
  coachList: () => Object.values(ACCTS).filter((a) => !a.disabled).map((a) => ({ ck: "u:" + a.user, name: a.name })).concat([...COACHES].map(([code, name]) => ({ ck: code, name }))),
  hwNotify: async (H, users, base) => {
    let n = 0; const due = new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(H.due));
    const tq = /^tq(\d{1,2})$/.exec(String(H.mod || "")), link = base + (tq ? "/lab/hw/" + tq[1] : "/lab");
    for (const u of users) { const pl = PLAYERS[u]; if (!pl || !pl.google) continue;
      const r = await booking.notifyStudent({ email: String(pl.google).toLowerCase(), user: pl.user }, "שיעורי בית מהמאמן - OUTPLAY",
        [`${escH(H.byName || "המאמן")} שלח לך תרגול: <b>${txH(H.title || "שיעורי בית")}</b>.`, `${H.n} ${tq ? "שאלות על הנושא" : "החלטות"}, להגיש עד ${escH(due)}.${H.note ? " " + txH(H.note) : ""}`], ["לתרגול", link],
        `${H.byName || "המאמן"} שלח לך שיעורי בית ב-OUTPLAY: ${H.title || ""} (${H.n} ${tq ? "שאלות" : "החלטות"}, עד ${due}). ${link}`, { ref: H.id, until: Math.min(+H.due || Infinity, booking.now() + 7 * 86400000) });
      if (r && (r.mail || r.kept)) n++; }
    return n;
  },
});

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;

    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    await READY;
    if (await booking.handle(req, res, p, url)) return;
    if (await lab.handle(req, res, url)) return;

    { const vm = /^\/v\/([a-f0-9]{16,40})\/([01])\.(mp4|webm)$/.exec(p); if (vm) {
      const raw = await rGet("outplay_sum:" + vm[1]); let dd = null; try { dd = raw ? JSON.parse(raw) : null; } catch {}
      const vi = dd && dd.vid && dd.vid[+vm[2]];
      if (!vi) { res.writeHead(404); res.end(); return; }
      // the joined video is kept for a few minutes, so each Range request does not rebuild it (audit P1-3)
      const vk = vm[1] + ":" + vm[2]; let buf = VIDC.get(vk) && VIDC.get(vk).cnt === vi.cnt && VIDC.get(vk).ts === (vi.ts || 0) ? VIDC.get(vk).buf : null;
      if (!buf) {
        const parts = []; for (let i = 0; i < vi.cnt; i++) { const c = await rGet("outplay_vid:" + vm[1] + ":" + vm[2] + ":" + i); if (!c) { res.writeHead(404); res.end(); return; } parts.push(Buffer.from(c, "base64")); }
        buf = Buffer.concat(parts); VIDC.delete(vk); VIDC.set(vk, { buf, cnt: vi.cnt, ts: vi.ts || 0, t: Date.now() });
        while (VIDC.size > 3) VIDC.delete(VIDC.keys().next().value);
      }
      const total = buf.length, type = vi.type === "video/webm" ? "video/webm" : "video/mp4";
      const rg = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
      if (rg && (rg[1] || rg[2])) {
        let a = rg[1] ? +rg[1] : Math.max(0, total - +rg[2]), z = rg[1] && rg[2] ? Math.min(+rg[2], total - 1) : total - 1;
        if (a > z || a >= total) { res.writeHead(416, { "Content-Range": "bytes */" + total }); res.end(); return; }
        res.writeHead(206, { "Content-Type": type, "Content-Range": "bytes " + a + "-" + z + "/" + total, "Content-Length": z - a + 1, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "X-Robots-Tag": "noindex" });
        res.end(buf.subarray(a, z + 1)); return;
      }
      res.writeHead(200, { "Content-Type": type, "Content-Length": total, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600", "X-Robots-Tag": "noindex" }); res.end(buf); return;
    } }
    { const sm = /^\/s\/([a-f0-9]{16,40})\/?$/.exec(p); if (sm) { const raw = await rGet("outplay_sum:" + sm[1]); if (!raw) { res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" }); res.end("<meta charset=utf-8><body style=\"font-family:sans-serif;text-align:center;padding:60px\" dir=rtl>הסיכום לא נמצא"); return; } let dd = null; try { dd = JSON.parse(raw); } catch {} if (!dd) { res.writeHead(404); res.end(); return; } res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }); dd.tok = sm[1]; { const owner = Object.values(PLAYERS).find((x) => (x.summaries || []).some((r) => r.tok === sm[1])); dd.labHw = owner ? lab.hwOpen(owner.user, dd.ck || null) : []; } res.end(summaryPage(dd)); return; } }
    /* the group link for the first students (made in the admin center): marks this browser for the gift, then the quiz on the site */
    { const gm = /^\/g\/([A-Za-z0-9]{4,16})\/?$/.exec(p); if (gm) {
      const ok = !!(CFG.gift.on && GIFT.code && gm[1] === GIFT.code), sec = process.env.NODE_ENV === "production" || process.env.RENDER ? "; Secure" : "";
      const h = { Location: QUIZ_URL + (ok ? (QUIZ_URL.includes("?") ? "&" : "?") + "g=" + GIFT.code : ""), "Cache-Control": "no-store" };
      if (ok) h["Set-Cookie"] = `op_grp=${encodeURIComponent(sign(`grp|${GIFT.code}|${Date.now() + 30 * 86400000}`))}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Lax${sec}`;
      res.writeHead(302, h); res.end(); return;
    } }
    /* sign-up link per level: /join/basic, /join/advanced, /join/top (optional ?q=<quiz id> from the site).
       A new student signs in with Google and gets that level; someone already signed in just goes in. */
    { const jm = /^\/join\/([A-Za-z0-9]{1,12})\/?$/.exec(p); if (jm) {
      const lv = lvOf(jm[1]), q = String(url.searchParams.get("q") || "").replace(/[^a-f0-9]/g, "").slice(0, 32);
      if (!lv || !LEVEL_SIGNUP) { res.writeHead(302, { Location: "/", "Cache-Control": "no-store" }); res.end(); return; }
      const id = identOf(req);
      if (id && id.kind === "player") { applyLink(id.rec, lv); try { await claimQuiz(id.rec, { q, email: id.rec.google }); } catch {} try { await giftCheck(id.rec, id.rec.google, req); } catch {} playersSaveSoon(); res.writeHead(302, { Location: "/", "Cache-Control": "no-store" }); res.end(); return; }
      const tok = sign(`join|${lv}~${q}|${Date.now() + 2 * 86400000}`);
      res.writeHead(302, { Location: "/", "Cache-Control": "no-store", "Set-Cookie": `op_join=${encodeURIComponent(tok)}; Path=/; Max-Age=${2 * 86400}; HttpOnly; SameSite=Lax${process.env.NODE_ENV === "production" || process.env.RENDER ? "; Secure" : ""}` }); res.end(); return;
    } }
    { const rm = /^\/r\/([A-Za-z0-9]{3,8})\/?$/.exec(p); if (rm) { res.writeHead(302, { Location: "/?join=" + rm[1].toUpperCase(), "Cache-Control": "no-store" }); res.end(); return; } }
    /* ---- admin (you only) ---- */
    if (p === "/admin/crm.js") { res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" }); res.end(ADMIN_CRM_JS); return; }
    if (p === "/admin") { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY" }); res.end(ADMIN_PAGE(ACCOUNTS_ON)); return; }
    if (p === "/api/admin/login" && req.method === "POST") {
      if (!ACCOUNTS_ON) return sendJSON(res, 404, { ok: false, error: "הכניסה לניהול עוד לא הוגדרה" });
      if (limited(req, "adminlogin", 6, 300000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות, נסו שוב בעוד כמה דקות" });
      const b = await jsonBody(req, res, 2000); if (!b) return;
      if (loginBlocked(req, "a", null)) return sendJSON(res, 429, { ok: false, error: LOCK_MSG });
      if (!tokEq(String(b.password || "").trim(), ADMIN_PASSWORD)) { loginFailed(req, "a", null); return sendJSON(res, 403, { ok: false, error: "סיסמה שגויה" }); }
      return sendJSON(res, 200, { ok: true }, adminCookie());
    }
    if (p === "/api/owner/admin" && req.method === "POST") {
      // the owner's coach login opens the admin center on this device: the same admin session the password gives
      if (limited(req, "owneradmin", 10, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות, נסו שוב בעוד דקה" });
      const site = String(req.headers["sec-fetch-site"] || "");
      if ((site && site !== "same-origin") || !isOwnerCoach(LICENSED ? coachFromReq(req) : null)) return sendJSON(res, 403, { ok: false });
      alog({ what: "owner-admin" }); console.log("admin: opened from the owner's coach login");
      return sendJSON(res, 200, { ok: true }, adminCookie());
    }
    if (p.startsWith("/api/admin/")) {
      if (!isAdmin(req)) return sendJSON(res, 401, { ok: false, error: "לא מחובר" });
      const persist = async () => { try { await dbSave(); return null; } catch (e) { return "שמירה נכשלה: " + e.message; } };
      if (p === "/api/admin/list") {
        let active = {}; for (const r of rooms.values()) if (r.coach) active[r.coach] = (active[r.coach] || 0) + 1;
        const list = Object.values(ACCTS).map((a) => ({ user: a.user, name: a.name, expires: a.expires || 0, maxRooms: a.maxRooms === undefined ? 0 : a.maxRooms, disabled: !!a.disabled, status: acctStatus(a), created: a.created, roomCode: a.roomCode || "", perms: a.perms || {}, rooms: active["u:" + a.user] || 0, hasAv: !!a.avV }));
        return sendJSON(res, 200, { ok: true, list, persistent: !!UP_URL, players: Object.keys(PLAYERS).length, google: !!GOOGLE_CLIENT_ID });
      }
      if (p === "/api/admin/players") {
        const list = Object.values(PLAYERS).map((a) => ({ user: a.user, name: a.name, google: a.google || "", disabled: !!a.disabled, created: a.created || 0, last: a.last || 0, hasAv: !!a.avV, tier: levelFirst(a), acc: accessOf({ kind: "player", rec: a }), bots: botsOf(a), botsUntil: a.botsUntil === undefined ? null : a.botsUntil, cards: a.google ? booking.cardsOf(a.google) : null, subUntil: a.subUntil === undefined ? null : a.subUntil, trialUntil: a.trialUntil || 0, via: a.viaLink || "", quiz: a.intake ? { topics: (planOut(a) || { topics: [] }).topics.map((t) => t.he), phone: a.intake.phone || "", level: a.intake.level, score: a.intake.scoreText || (a.intake.score == null ? "" : String(a.intake.score)), parts: a.intake.parts || null, track: a.intake.track || "", near: !!a.intake.near, topPending: !!a.intake.topPending } : null, hands: (statsPersonal(a).h || statsPersonal(a).hands || 0) }));
        list.sort((x, y) => (y.last || 0) - (x.last || 0));
        for (const x of list) { const a = PLAYERS[x.user]; x.phone = (a.intake && a.intake.phone) || (a.google ? booking.phone(a.google) : "") || ""; x.trialWhat = a.trialStart ? a.trialWhat || "all" : ""; x.gift = !!a.gift; }
        const mails = new Set(Object.values(PLAYERS).map((a) => String(a.google || "").toLowerCase()).filter(Boolean));
        const pending = booking.adminData().cards.filter((c) => !mails.has(c.email)).map((c) => ({ email: c.email, name: c.name || "", cards: c.c, phone: booking.phone(c.email) }));
        const base = baseUrl(req), links = [1, 2, 3].map((l) => ({ level: l, he: LEVEL_HE[l], url: base + "/join/" + LEVEL_KEY[l] }));
        return sendJSON(res, 200, { ok: true, list, subs: SUBS_ON, links: LEVEL_SIGNUP ? links : [], trial: { days: CFG.trial.on ? +CFG.trial.days : 0, max: +CFG.trial.max || 0, used: trialsUsed() }, pending, site: !!SITE_SECRET, mail: MAIL_ON, wa: !!WHATSAPP_URL });
      }
      if (p === "/api/admin/rooms") {
        const list = [];
        for (const [code, r] of rooms) {
          let meta = {}; try { meta = JSON.parse(store.get(`room_${code}_meta`) || "{}"); } catch {}
          list.push({ code, coach: r.coach ? coachName(r.coach) : "-", players: (meta.seats || []).filter(Boolean).length, n: meta.n || 0, started: !!meta.started, ended: !!meta.ended, mode: meta.modeKey || "", ageMin: Math.round((Date.now() - r.created) / 60000), idleMin: Math.round((Date.now() - (r.touched || r.created)) / 60000), seats: meta.seats || [] });
        }
        return sendJSON(res, 200, { ok: true, list });
      }
      if (p === "/api/admin/preview" && req.method === "GET") { // the welcome mail and the next-session block, as this student gets them
        const a = PLAYERS[normUser(url.searchParams.get("user"))]; if (!a) return sendJSON(res, 404, { ok: false, error: "תלמיד לא נמצא" });
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "script-src 'none'" });
        res.end(`<meta charset="utf-8"><body style="margin:0;background:#060807">${welcomeEmail(a, baseUrl(req))}<div dir="rtl" style="max-width:600px;margin:10px auto;font-family:Heebo,Arial;color:#A3AFA9;font-size:13px;padding:0 10px">כך נראה בלוק הסשן הבא בסוף המייל אחרי סשן:</div><div dir="rtl" style="max-width:600px;margin:0 auto;padding:0 10px;font-family:Heebo,Arial">${await nextBlock(a)}</div></body>`); return;
      }
      if (p === "/api/admin/league" && req.method === "GET") {
        await lgRoll();
        const cur = lgMonthOf(Date.now()), m = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") || "") ? url.searchParams.get("month") : cur;
        const months = [cur]; for (let k = 0; k < 5; k++) months.push(lgPrevMonth(months[months.length - 1]));
        const doc = await lgGet(m), T = lgTables(doc), imp = await lgImprove(m), moves = (doc.closed && doc.closed.moves) || null;
        const levels = [1, 2, 3].map((lv) => ({ lv, he: LEVEL_HE[lv], improve: imp[lv] || null, divs: LG_DIVS.slice().reverse().map((dv) => {
          const list = (T[lv] || {})[dv] || [], mv = lgMoves(list, dv);
          return { div: dv, he: LG_HE[dv], rows: list.map((r, k) => ({ rank: k + 1, user: r.user, name: (PLAYERS[r.user] || {}).name || r.name || r.user, pts: r.pts, n: r.n, acc: Math.round(lgAcc(r) * 100), days: Object.keys(r.days || {}).length,
            move: moves ? moves[r.user] || "" : mv.up.includes(r.user) ? "up" : mv.down.includes(r.user) ? "down" : "",
            rec: dv === "gold" && lv < 3 && k < 2 && r.n >= 100 && lgAcc(r) >= 0.75, prize: (doc.prizes || {})[r.user] || "" })) };
        }) }));
        return sendJSON(res, 200, { ok: true, month: m, cur, months, closed: !!doc.closed, cap: LG_CAP, levels });
      }
      if (p === "/api/admin/overview" && req.method === "GET") {
        const bd = booking.adminData(), t = Date.now();
        const subs = { lab: { 1: 0, 2: 0, 3: 0 }, trial: 0, bots: 0, botsTrial: 0, ending: [] };
        for (const a of Object.values(PLAYERS)) {
          const acc = accessOf({ kind: "player", rec: a }), bo = botsOf(a), lv = Math.max(1, Math.min(3, +a.tier || 1));
          if (acc.sub) subs.lab[lv]++; else if (acc.trial) subs.trial++;
          if (bo.open && (bo.sub || bo.noEnd)) subs.bots++; else if (bo.open && bo.trial) subs.botsTrial++;
          const ends = [acc.sub && a.subUntil > 0 ? { what: "מעבדה", until: a.subUntil } : null, bo.open && bo.sub && bo.until > 0 && a.botsUntil !== undefined && a.botsUntil !== null ? { what: "בוטים", until: bo.until } : null].filter(Boolean);
          for (const e of ends) if (e.until - t < 7 * 86400000) subs.ending.push({ name: a.name, user: a.user, what: e.what, until: e.until });
        }
        subs.ending.sort((x, y) => x.until - y.until);
        const idx = (await quizIdx()).filter((x) => t - (x.ts || 0) < 45 * 86400000).sort((x, y) => (y.ts || 0) - (x.ts || 0)).slice(0, 25), quiz = [];
        for (const x of idx) { let rec = null; try { const r = await rGet("outplay_quiz:" + x.id); rec = r ? JSON.parse(r) : null; } catch {} if (!rec) continue;
          quiz.push({ ts: rec.ts, name: rec.name || "", level: rec.level || 0, sent: rec.levelSent || 0, near: !!rec.near, topPending: !!rec.topPending, track: rec.track || "", parts: rec.parts || null, score: rec.scoreText || (rec.score == null ? "" : String(rec.score)), phone: rec.phone || "", email: rec.email || "", by: rec.by ? ((PLAYERS[rec.by] || {}).name || rec.by) : "" }); }
        const coaches = Object.values(ACCTS).map((a) => { const mine = bd.sessions.filter((s) => s.coachUser === a.user && !s.past && s.status !== "cancelled");
          return { user: a.user, name: a.name, status: acctStatus(a), disabled: !!a.disabled, upcoming: mine.length, next: mine[0] ? mine[0].when : "", booked: mine.reduce((m, s) => m + s.booked, 0) }; });
        await driveCfgGet();
        if (!ERRLOG.loaded) { ERRLOG.loaded = true; try { const r = await rGet(ERRLOG_KEY), old = r ? JSON.parse(r) : []; if (Array.isArray(old)) ERRLOG.unshift(...old.filter((x) => x && x.ts && !ERRLOG.some((y) => y.ts === x.ts)).slice(-200)); ERRLOG.sort((a, b2) => a.ts - b2.ts); if (ERRLOG.length > 200) ERRLOG.splice(0, ERRLOG.length - 200); } catch {} }
        const errs = ERRLOG.slice(-40).reverse(), baks = await bakIndex();
        return sendJSON(res, 200, { ok: true, mail: mailView(), errs, baks, bakErr: bakState.ok === false ? bakState.err : "", sessions: bd.sessions, cards: bd.cards, cardTotals: bd.cardTotals, pay: bd.pay, subs, quiz, coaches, players: Object.keys(PLAYERS).length,
          sys: { persistent: !!UP_URL, mail: MAIL_ON, wa: !!WHATSAPP_URL, site: !!SITE_SECRET, drive: driveConnected(), subs: SUBS_ON, google: !!GOOGLE_CLIENT_ID, pay: bd.pay.on } });
      }
      if (p === "/api/admin/backup" && req.method === "GET") { // download everything now as one file (for a copy outside the server)
        const day = ilDay(Date.now()), body = JSON.stringify(bakData());
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="outplay-backup-${day}.json"` });
        res.end(body); return;
      }
      if (p === "/api/admin/backup/run" && req.method === "POST") { const st = await backupNow(true); return sendJSON(res, st.ok ? 200 : 500, { ok: !!st.ok, bak: st, list: await bakIndex(), error: st.err || undefined }); }
      if (p === "/api/admin/mail/retry" && req.method === "POST") { if (limited(req, "mailretry", 6, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי בקשות, נסו שוב בעוד דקה" }); await MQ.retry(); return sendJSON(res, 200, { ok: true, mail: mailView() }); }
      if (p === "/api/admin/sitecheck" && req.method === "GET") return sendJSON(res, 200, { ok: true, origins: booking.siteOrigins(), secret: !!SITE_SECRET, ranges: qrOk(await qrGet()) });
      if (p === "/api/admin/qranges" && req.method === "GET") return sendJSON(res, 200, { ok: true, ranges: await qrGet(), out: qrOut(await qrGet()) });
      if (p === "/api/admin/qranges" && req.method === "POST") {
        const b = await jsonBody(req, res, 2000); if (!b) return;
        const n = (v) => Math.round(+v * 10) / 10, cur = await qrGet();
        const R = Object.assign({}, QR_DEF, b.clear ? {} : { adv: n(b.adv), near: n(b.near), topBC: n(b.topBC), topC: n(b.topC) }, { v: 2 });
        if (!b.clear && !qrOk(R)) return sendJSON(res, 400, { ok: false, error: `צריך: מתקדמים מ- (עד ${cur.max}), "קרוב למתקדמים" מ- (נמוך יותר), טופ בחלקים ב'+ג' (עד ${cur.bMax + cur.cMax}) וטופ בקריאת יד (עד ${cur.cMax})` });
        QRANGES = R;
        await rSet("outplay_qranges", JSON.stringify(QRANGES)); return sendJSON(res, 200, { ok: true, out: qrOut(QRANGES) });
      }
      /* ---- the admin center's CRM: settings, the action log, the group link and one card per student ---- */
      if (p === "/api/admin/cfg" && req.method === "GET") {
        return sendJSON(res, 200, { ok: true, cfg: CFG, eff: { valid: booking.cardMonths(), minPlayers: booking.minPlayers() }, trialUsed: trialsUsed(), prices: pricesOut(),
          topics: TP.list.map((t) => ({ id: t.id, title: t.title, levels: t.levels.slice(), n: { 1: TP.count(t.id, 1), 2: TP.count(t.id, 2), 3: TP.count(t.id, 3) } })) });
      }
      if (p === "/api/admin/log" && req.method === "GET") {
        const u = normUser(url.searchParams.get("user") || ""), em = String(url.searchParams.get("email") || "").trim().toLowerCase(), w = String(url.searchParams.get("what") || "");
        const list = ALOG.filter((x) => (!u || x.user === u) && (!em || x.email === em) && (!w || x.what === w)).slice(-500).reverse();
        return sendJSON(res, 200, { ok: true, list });
      }
      if (p === "/api/admin/gift" && req.method === "GET") {
        const base = PUBLIC_URL || baseUrl(req);
        const list = GIFT.list.map((x) => Object.assign({}, x, { name: (x.user && PLAYERS[x.user] && PLAYERS[x.user].name) || x.name || "" }));
        return sendJSON(res, 200, { ok: true, on: !!CFG.gift.on, max: +CFG.gift.max || 0, used: giftUsed(), code: GIFT.code, link: GIFT.code ? base + "/g/" + GIFT.code : "", at: GIFT.at || 0, list });
      }
      if (p === "/api/admin/player/card" && req.method === "GET") {
        const u = normUser(url.searchParams.get("user") || ""), a = u ? PLAYERS[u] || null : playerByMail(url.searchParams.get("email"));
        const email = String((a && a.google) || url.searchParams.get("email") || "").trim().toLowerCase();
        if (!a && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return sendJSON(res, 404, { ok: false, error: "תלמיד לא נמצא" });
        const bk = email ? booking.cardView(email) : null, key = a && !a.google ? "u:" + a.user : email;
        const q = a && a.intake ? { ts: a.intake.ts || 0, level: a.intake.level || 0, score: a.intake.scoreText || (a.intake.score == null ? "" : String(a.intake.score)), parts: a.intake.parts || null, track: a.intake.track || "", topics: (planOut(a) || { topics: [] }).topics.map((t) => t.he), phone: a.intake.phone || "" } : null;
        const acc = a ? accessOf({ kind: "player", rec: a }) : null, bo = a ? botsOf(a) : null;
        // where the bots and the hand report come from: a trial, a punch card, a subscription, or the admin
        const src = !bo || !bo.open ? "" : bo.noEnd ? "noend" : bo.trial ? "trial" : a.botsSrc || (a.botsUntil === undefined ? "lab" : "sub");
        const gr = GIFT.list.find((x) => (a && x.user === a.user) || (email && x.email === email)) || null;
        const nm = a ? a.name : (bk && bk.name) || (gr && gr.name) || "";
        return sendJSON(res, 200, { ok: true, user: a ? a.user : "", name: nm, email, google: !!(a && a.google), phone: (q && q.phone) || (bk && bk.phone) || "", created: a ? a.created || 0 : 0, last: a ? a.last || 0 : 0, disabled: !!(a && a.disabled),
          tier: a ? +a.tier || 0 : 0, quiz: q, lab: acc ? { open: !acc.locked, sub: !!acc.sub, trial: !!acc.trial, until: acc.until || 0, noEnd: !!acc.noEnd } : null,
          bots: bo ? { open: !!bo.open, trial: !!bo.trial, until: bo.until || 0, noEnd: !!bo.noEnd, src } : null,
          trial: a && a.trialStart ? { start: a.trialStart, until: a.trialUntil || 0, what: a.trialWhat || "all" } : null,
          gift: gr ? { st: gr.st, ts: gr.ts, given: gr.given || 0, lv: gr.lv || 0, src: gr.src || "" } : null,
          mail: { on: MAIL_ON, welcomed: (a && a.welcomed) || 0, list: (() => { const v = mailView(), me = (x) => (a && x.user === a.user) || (email && String(x.to).toLowerCase() === email); return { wait: v.wait.filter(me), dead: v.dead.filter(me) }; })() },
          book: bk, notes: NOTES[key] || [], log: ALOG.filter((x) => (a && x.user === a.user) || (email && x.email === email)).slice(-120).reverse(), bg: a ? await bgList(a.user) : [] });
      }
      if (p === "/api/admin/sched" && req.method === "GET") { const now = Date.now(); return sendJSON(res, 200, { ok: true, list: (await schedGet()).filter((x) => x.ts > now - 86400000).sort((x, y) => x.ts - y.ts) }); }
      const b = await jsonBody(req, res, 6000); if (!b) return;
      if (p === "/api/admin/sched/add") {
        const ts = Math.round(+b.ts || 0), lv = Math.round(+b.lv || 0), title = cleanName(b.title).slice(0, 80), su = String(b.url || "").trim().slice(0, 400);
        if (!(ts > Date.now())) return sendJSON(res, 400, { ok: false, error: "נא לבחור מועד עתידי" });
        if (!(lv >= 0 && lv <= 3)) return sendJSON(res, 400, { ok: false, error: "רמה לא תקינה" });
        if (su && !/^https?:\/\//i.test(su)) return sendJSON(res, 400, { ok: false, error: "קישור ההרשמה צריך להתחיל ב-https://" });
        await schedGet(); SCHED.push({ id: crypto.randomBytes(5).toString("hex"), ts, lv, title, url: su }); SCHED = SCHED.filter((x) => x.ts > Date.now() - 7 * 86400000).slice(-200);
        await schedSave(); return sendJSON(res, 200, { ok: true });
      }
      if (p === "/api/admin/league/prize") {
        const m = String(b.month || ""), u = normUser(b.user); if (!/^\d{4}-\d{2}$/.test(m)) return sendJSON(res, 400, { ok: false, error: "חודש לא תקין" });
        const doc = await lgGet(m); if (!doc.rows[u]) return sendJSON(res, 404, { ok: false, error: "השחקן לא בליגה בחודש הזה" });
        doc.prizes = doc.prizes || {}; const t = cleanName(b.text).slice(0, 80); if (t) doc.prizes[u] = t; else delete doc.prizes[u];
        await lgSave(m); return sendJSON(res, 200, { ok: true });
      }
      if (p === "/api/admin/sched/del") { await schedGet(); SCHED = SCHED.filter((x) => x.id !== String(b.id || "")); await schedSave(); return sendJSON(res, 200, { ok: true }); }
      if (p === "/api/admin/closeroom") {
        const code = String(b.code || "").toUpperCase(), r = rooms.get(code); if (!r) return sendJSON(res, 404, { ok: false, error: "החדר לא נמצא" });
        const key = `room_${code}_meta`; try { const m = JSON.parse(store.get(key)); m.ended = true; store.set(key, JSON.stringify(m)); kvBump(key); } catch {}
        rooms.delete(code); snapDirty.add(code); return sendJSON(res, 200, { ok: true });
      }
      if (p === "/api/admin/cfg" && req.method === "POST") {
        // settings: every field is checked, and each change is written to the log with the value before and after
        const x = b.cfg && typeof b.cfg === "object" ? b.cfg : {}, why = String(b.why || "").slice(0, 200), next = JSON.parse(JSON.stringify(CFG)), bad = [];
        const int = (v, lo, hi, k) => { const n = Math.round(+v); if (!(n >= lo && n <= hi)) { bad.push(k); return null; } return n; };
        const day = (v, k) => { const s = String(v == null ? "" : v).trim(); if (s && !ymdOk(s)) { bad.push(k); return null; } return s; };
        const set = (sec, k, v) => { if (v !== null && v !== undefined) next[sec][k] = v; };
        if (x.trial) { const t = x.trial; if ("on" in t) next.trial.on = !!t.on; if ("lab" in t) next.trial.lab = !!t.lab; if ("days" in t) set("trial", "days", int(t.days, 1, 60, "ימי ניסיון"));
          if ("until" in t) set("trial", "until", day(t.until, "ניסיון עד תאריך")); if ("max" in t) set("trial", "max", int(t.max, 0, 100000, "מספר ניסיונות")); }
        if (x.gift) { if ("on" in x.gift) next.gift.on = !!x.gift.on; if ("max" in x.gift) set("gift", "max", int(x.gift.max, 0, 500, "מספר המתנות")); }
        if (x.card) { const c = x.card; if ("on" in c) next.card.on = !!c.on; if ("from" in c) set("card", "from", day(c.from, "גישה עם כרטיסייה מתאריך"));
          for (const k of ["d1", "d4", "d8"]) if (k in c) set("card", k, int(c[k], 0, 800, "ימי גישה")); }
        if ("valid" in x) { if (x.valid === null) next.valid = null; else if (x.valid && typeof x.valid === "object") { const cm = booking.cardMonths(), v = { m1: cm[1], m4: cm[4], m8: cm[8] };
          for (const k of ["m1", "m4", "m8"]) if (k in x.valid) { const n = int(x.valid[k], 0, 36, "תוקף אימונים (0 עד 36 חודשים)"); if (n !== null) v[k] = n; } next.valid = v; } }
        if ("minPlayers" in x) { if (x.minPlayers === null) next.minPlayers = null; else { const n = int(x.minPlayers, 2, 8, "מינימום שחקנים"); if (n !== null) next.minPlayers = n; } }
        if (x.prices && typeof x.prices === "object") { const P = x.prices;
          if ("from" in P) set("prices", "from", day(P.from, "מחירי השקה מתאריך")); if ("to" in P) set("prices", "to", day(P.to, "מחירי השקה עד תאריך"));
          if (P.pct && typeof P.pct === "object") for (const k of ["1", "4", "8"]) if (k in P.pct) { const n = int(P.pct[k], 0, 90, "אחוז הנחה"); if (n !== null) next.prices.pct[k] = n; }
          for (const f of ["reg", "fix"]) if (P[f] && typeof P[f] === "object") for (const k of Object.keys(P[f])) { if (!/^[123]-(1|4|8)$/.test(k)) continue; const v = P[f][k];
            if (v === null || v === "" || v === 0) delete next.prices[f][k]; else { const n = int(v, 1, 100000, "מחיר"); if (n !== null) next.prices[f][k] = n; } } }
        if (x.topics && typeof x.topics === "object" && x.topics.hide && typeof x.topics.hide === "object") {
          const h = {}; for (const [k, v] of Object.entries(x.topics.hide)) if (v === true && TP.get(+k)) h[+k] = true; next.topics = { hide: h }; }
        if (bad.length) return sendJSON(res, 400, { ok: false, error: "ערך לא תקין: " + [...new Set(bad)].join(", ") });
        const flat = (o, pre, out) => { for (const [k, v] of Object.entries(o || {})) { if (v && typeof v === "object") flat(v, pre + k + ".", out); else out[pre + k] = v; } return out; };
        // the validity is compared by what it means (nothing saved = 3 and 6 months), so the log shows only what really changed
        const eff = (c) => { const m = booking.cardMonths(c.valid || {}); return Object.assign({}, c, { valid: { m1: m[1], m4: m[4], m8: m[8] } }); };
        const A = flat(eff(CFG), "", {}), B = flat(eff(next), "", {}), changed = [...new Set([...Object.keys(A), ...Object.keys(B)])].filter((k) => A[k] !== B[k]);
        if (!changed.length) return sendJSON(res, 200, { ok: true, cfg: CFG, changed: 0 });
        const prev = CFG; CFG = next;
        try { await cfgSave(); } catch (e) { CFG = prev; return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
        for (const k of changed) alog({ what: "cfg", key: k, from: A[k] === undefined ? null : A[k], to: B[k] === undefined ? null : B[k], why });
        if (changed.some((k) => k.startsWith("minPlayers"))) booking.applyMin();
        return sendJSON(res, 200, { ok: true, cfg: CFG, changed: changed.length, eff: { valid: booking.cardMonths(), minPlayers: booking.minPlayers() } });
      }
      if (p === "/api/admin/gift/link") {
        // a new code: the link that was shared before stops giving places (places already kept stay)
        const old = GIFT.code; GIFT.code = crypto.randomBytes(6).toString("base64url").replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || crypto.randomBytes(4).toString("hex"); GIFT.at = Date.now();
        try { await giftSave(); } catch (e) { GIFT.code = old; return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
        alog({ what: "gift-link", from: old || null, to: GIFT.code, why: String(b.why || "").slice(0, 200) });
        return sendJSON(res, 200, { ok: true, code: GIFT.code, link: (PUBLIC_URL || baseUrl(req)) + "/g/" + GIFT.code });
      }
      if (p === "/api/admin/gift/add") {
        // by hand: a student with an account gets the session now; an e-mail with no account yet gets it at the first sign-in
        const why = String(b.why || "").slice(0, 200), u = normUser(b.user || ""), em = String(b.email || "").trim().toLowerCase();
        const a = u ? PLAYERS[u] || null : playerByMail(em), email = String((a && a.google) || em).toLowerCase();
        if (!a && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return sendJSON(res, 400, { ok: false, error: "צריך מייל של חשבון Google, או תלמיד רשום" });
        if (a && !a.google) return sendJSON(res, 400, { ok: false, error: "לתלמיד הזה אין חשבון Google, ואין לאן לטעון את האימון" });
        if (a && a.gift) return sendJSON(res, 409, { ok: false, error: "התלמיד הזה כבר קיבל את המתנה" });
        let row = GIFT.list.find((x) => (a && x.user === a.user) || (email && x.email === email)) || null;
        if (row && row.st === "given") return sendJSON(res, 409, { ok: false, error: "התלמיד הזה כבר קיבל את המתנה" });
        if (!row) { row = { id: "m" + crypto.randomBytes(5).toString("hex"), ts: Date.now(), email, name: a ? a.name : String(b.name || "").slice(0, 40), lv: a ? +a.tier || 0 : Math.max(0, Math.min(3, +b.level || 0)), user: a ? a.user : "", st: "wait", src: "admin" }; GIFT.list.push(row); }
        else { row.st = "wait"; row.src = "admin"; }
        row.why = why;
        if (a) await giftGive(a, row, "admin"); else alog({ what: "gift", email, name: row.name, to: { st: "wait" }, why });
        try { await giftSave(); if (a) await playersSaveNow(); } catch (e) { return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
        return sendJSON(res, 200, { ok: true, given: !!a, mail: MAIL_ON && !MQ.stopped(), used: giftUsed() });
      }
      if (p === "/api/admin/gift/remove") {
        const row = GIFT.list.find((x) => x.id === String(b.id || "")); if (!row) return sendJSON(res, 404, { ok: false, error: "לא נמצא ברשימה" });
        const was = row.st; row.st = "out"; row.out = Date.now();
        let back = false; if (was === "given" && row.email && row.lv) back = booking.giftUndo(row.email, row.lv);
        if (back) MQ.drop((x) => x.kind === "gift" && String(x.to).toLowerCase() === String(row.email).toLowerCase()); // its mail, if it still waits
        const ga = row.user && PLAYERS[row.user]; if (ga && ga.gift) { delete ga.gift; playersSaveSoon(); }
        try { await giftSave(); } catch (e) { row.st = was; return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
        alog({ what: "gift-out", user: row.user || "", email: row.email || "", name: row.name || "", from: { st: was }, to: { st: "out", back }, why: String(b.why || "").slice(0, 200) });
        return sendJSON(res, 200, { ok: true, back, used: giftUsed() });
      }
      if (p === "/api/admin/mail/sample") {
        if (limited(req, "sample", 6, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי בקשות, נסו שוב בעוד דקה" });
        if (!MAIL_ON) return sendJSON(res, 200, { ok: false, error: "שליחה במייל לא זמינה כרגע" });
        const to = String(b.to || "").trim().toLowerCase() || OUTPLAY_INBOX;
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return sendJSON(res, 400, { ok: false, error: "חסרה כתובת מייל תקינה" });
        const tok = crypto.randomBytes(12).toString("hex"), d = sampleSummary(tok), url = baseUrl(req) + "/s/" + tok;
        let old = ""; try { old = (await rGet(SAMPLE_KEY)) || ""; } catch {}
        await rSet("outplay_sum:" + tok, JSON.stringify(d)); await rSet(SAMPLE_KEY, tok);
        if (/^[a-f0-9]{24}$/.test(old)) { try { await rDel("outplay_sum:" + old); } catch {} }
        const P = sampleParts(d), r = await sendMail({ to, subject: "דוגמה: הסיכום שלך מהאימון - OUTPLAY POKER LAB", html: summaryEmail(d, url, "", P.x), att: P.att });
        alog({ what: "sample", email: to, to: { ok: !!r.ok } });
        return sendJSON(res, 200, { ok: !!r.ok, error: r.ok ? null : mailWhy(r, true), url, to });
      }
      if (p === "/api/admin/mail/welcome") { // the welcome mail, for a student who did not get it (or asks for it again)
        const a = PLAYERS[normUser(b.user || "")]; if (!a || !a.google) return sendJSON(res, 404, { ok: false, error: "תלמיד לא נמצא, או שאין לו מייל" });
        if (!MAIL_ON) return sendJSON(res, 200, { ok: false, error: "שליחה במייל לא זמינה כרגע" });
        const was = a.welcomed; delete a.welcomed; const r = await sendWelcome(a, PUBLIC_URL || baseUrl(req)); if (!r.ok && !r.kept && was) a.welcomed = was;
        alog({ what: "mail", act: "welcome", user: a.user, name: a.name, email: a.google, to: { ok: !!r.ok, kept: !!r.kept }, why: String(b.why || "").slice(0, 200) });
        return sendJSON(res, 200, { ok: !!r.ok, kept: !!r.kept, error: r.ok ? null : mailWhy(r, true) });
      }
      if (p === "/api/admin/player/note") {
        const u = normUser(b.user || ""), a = u ? PLAYERS[u] || null : playerByMail(b.email), email = String((a && a.google) || b.email || "").trim().toLowerCase();
        const key = a && !a.google ? "u:" + a.user : email, text = String(b.text || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, 1000);
        if (!key || (!a && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) return sendJSON(res, 404, { ok: false, error: "תלמיד לא נמצא" });
        if (!text) return sendJSON(res, 400, { ok: false, error: "ההערה ריקה" });
        (NOTES[key] = NOTES[key] || []).unshift({ t: Date.now(), text }); if (NOTES[key].length > 100) NOTES[key].length = 100;
        try { await rSet(NOTES_KEY, JSON.stringify(NOTES)); } catch (e) { NOTES[key].shift(); return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
        alog({ what: "note", user: a ? a.user : "", email, name: a ? a.name : "", to: { text: text.slice(0, 80) } });
        return sendJSON(res, 200, { ok: true, notes: NOTES[key] });
      }
      if (p.startsWith("/api/admin/player/")) {
        const u = normUser(b.user), a = PLAYERS[u]; if (!a) return sendJSON(res, 404, { ok: false, error: "תלמיד לא נמצא" });
        const before = { disabled: !!a.disabled, tier: a.tier || 0, subUntil: a.subUntil, botsUntil: a.botsUntil, name: a.name };
        if (p === "/api/admin/player/toggle") a.disabled = !a.disabled;
        else if (p === "/api/admin/player/password") { const pw = String(b.password || ""); if (pw.length < 6) return sendJSON(res, 400, { ok: false, error: "סיסמה: לפחות 6 תווים" }); a.salt = crypto.randomBytes(12).toString("base64url"); a.hash = await hashPw(pw, a.salt); }
        else if (p === "/api/admin/player/bots/extend") { splitBots(a); a.botsUntil = Math.max(a.botsUntil > 0 ? a.botsUntil : 0, Date.now()) + Math.max(1, Math.min(800, Math.round(+b.days || 30))) * 86400000; a.disabled = false; }
        else if (p === "/api/admin/player/bots/setexpiry") { const v = String(b.date == null ? "" : b.date).trim(); if (v === "0") a.botsUntil = 0; else if (v === "" || v === "-") a.botsUntil = -1; else { const t = new Date(v.slice(0, 10) + "T23:59:59+02:00").getTime(); if (!isFinite(t)) return sendJSON(res, 400, { ok: false, error: "תאריך לא תקין (YYYY-MM-DD)" }); a.botsUntil = t; } }
        else if (p === "/api/admin/player/extend") { splitBots(a); const base = Math.max(a.subUntil > 0 ? a.subUntil : 0, Date.now()); a.subUntil = base + Math.max(1, Math.min(800, Math.round(+b.days || 30))) * 86400000; a.tier = levelFirst(a); a.disabled = false; }
        else if (p === "/api/admin/player/setexpiry") { splitBots(a); const v = String(b.date == null ? "" : b.date).trim(); if (v === "0") a.subUntil = 0; else if (v === "" || v === "-") a.subUntil = -1; else { const t = new Date(v.slice(0, 10) + "T23:59:59+02:00").getTime(); if (!isFinite(t)) return sendJSON(res, 400, { ok: false, error: "תאריך לא תקין (YYYY-MM-DD)" }); a.subUntil = t; } if (!a.tier) a.tier = 1; }
        else if (p === "/api/admin/player/tier") { const t = Math.round(+b.tier); if (!(t >= 1 && t <= 3)) return sendJSON(res, 400, { ok: false, error: "מנוי: 1, 2 או 3" }); a.tier = t; }
        else if (p === "/api/admin/player/rename") a.name = cleanName(b.name || a.name).slice(0, 30) || a.name;
        else if (p === "/api/admin/player/delete") { delete PLAYERS[u]; await rDel("outplay_avatar:p:" + u); }
        else if (p === "/api/admin/player/promote") {
          if (ACCTS[u]) return sendJSON(res, 409, { ok: false, error: "קיים מאמן בשם הזה" });
          if (!a.hash) return sendJSON(res, 400, { ok: false, error: "חשבון Google: קבעו לו סיסמה קודם" });
          const days = Math.max(0, Math.round(+b.days || 0));
          ACCTS[u] = { user: u, name: a.name, salt: a.salt, hash: a.hash, expires: days ? Date.now() + days * 86400000 : 0, maxRooms: 0, disabled: false, created: Date.now(), avV: a.avV || 0 };
          ensureRoomCode(ACCTS[u]); const av = await rGet("outplay_avatar:p:" + u); if (av) await rSet("outplay_avatar:c:" + u, av);
          delete PLAYERS[u]; const e1 = await persist(); if (e1) return sendJSON(res, 500, { ok: false, error: e1 });
        } else return sendJSON(res, 404, { ok: false, error: "unknown" });
        { const act = p.slice("/api/admin/player/".length), after = { disabled: !!a.disabled, tier: a.tier || 0, subUntil: a.subUntil, botsUntil: a.botsUntil, name: a.name }, from = {}, to = {};
          for (const k of Object.keys(after)) if (before[k] !== after[k]) { from[k] = before[k] === undefined ? null : before[k]; to[k] = after[k] === undefined ? null : after[k]; }
          if (act.startsWith("bots/") && to.botsUntil !== undefined) a.botsSrc = "admin";
          alog({ what: "player", act, user: u, name: before.name, email: a.google || "", from, to, why: String(b.why || "").slice(0, 200) }); }
        try { await playersSaveNow(); } catch (e) { return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
        return sendJSON(res, 200, { ok: true });
      }
      const user = normUser(b.user);
      if (p === "/api/admin/create") {
        const pw = String(b.password || "");
        if (!user || user.length < 3) return sendJSON(res, 400, { ok: false, error: "שם משתמש: לפחות 3 תווים באנגלית/ספרות" });
        if (pw.length < 6) return sendJSON(res, 400, { ok: false, error: "סיסמה: לפחות 6 תווים" });
        if (ACCTS[user] || PLAYERS[user]) return sendJSON(res, 409, { ok: false, error: "שם המשתמש תפוס" });
        const days = Math.max(0, Math.round(+b.days || 0)), salt = crypto.randomBytes(12).toString("base64url");
        const mr = b.maxRooms === "" || b.maxRooms === undefined || +b.maxRooms <= 0 ? 0 : Math.min(5000, Math.round(+b.maxRooms));
        ACCTS[user] = { user, name: cleanName(b.name || user).slice(0, 60) || user, salt, hash: await hashPw(pw, salt), expires: days ? Date.now() + days * 86400000 : 0, maxRooms: mr, disabled: false, created: Date.now(), perms: {} };
        ensureRoomCode(ACCTS[user]);
      } else {
        const a = ACCTS[user]; if (!a) return sendJSON(res, 404, { ok: false, error: "משתמש לא נמצא" });
        if (p === "/api/admin/extend") { const base = Math.max(a.expires || 0, Date.now()); a.expires = base + Math.max(1, Math.round(+b.days || 30)) * 86400000; a.disabled = false; }
        else if (p === "/api/admin/setexpiry") { a.expires = b.date ? new Date(b.date + "T23:59:59").getTime() : 0; }
        else if (p === "/api/admin/toggle") a.disabled = !a.disabled;
        else if (p === "/api/admin/password") { const pw = String(b.password || ""); if (pw.length < 6) return sendJSON(res, 400, { ok: false, error: "סיסמה: לפחות 6 תווים" }); a.salt = crypto.randomBytes(12).toString("base64url"); a.hash = await hashPw(pw, a.salt); }
        else if (p === "/api/admin/rooms-limit") a.maxRooms = (+b.maxRooms > 0) ? Math.min(5000, Math.round(+b.maxRooms)) : 0;
        else if (p === "/api/admin/rename") a.name = cleanName(b.name || a.name).slice(0, 60) || a.name;
        else if (p === "/api/admin/roomcode") {
          const c = normCode(b.code) || ""; if (c.length < 4) return sendJSON(res, 400, { ok: false, error: "קוד: 4 עד 8 אותיות/ספרות" });
          if (Object.values(ACCTS).some((x) => x.roomCode === c && x.user !== a.user) || (rooms.has(c) && rooms.get(c).coach !== "u:" + a.user)) return sendJSON(res, 409, { ok: false, error: "הקוד תפוס" });
          a.roomCode = c;
        }
        else if (p === "/api/admin/perms") { a.perms = a.perms || {}; for (const k of ["host", "library", "spotlab", "review", "export"]) if (typeof b[k] === "boolean") a.perms[k] = b[k]; }
        else if (p === "/api/admin/delete") { delete ACCTS[user]; await rDel("outplay_avatar:c:" + user); }
        else return sendJSON(res, 404, { ok: false, error: "unknown" });
      }
      const er = await persist(); if (er) return sendJSON(res, 500, { ok: false, error: er });
      return sendJSON(res, 200, { ok: true });
    }
    if (p === "/api/login" && req.method === "POST") {
      if (limited(req, "login", 6, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות, נסו שוב בעוד דקה" });
      const b = await jsonBody(req, res, 2000); if (!b) return;
      const lu = normUser(b.user); if (loginBlocked(req, "c", lu)) return sendJSON(res, 429, { ok: false, error: LOCK_MSG });
      const a = ACCTS[lu];
      const good = a && tokEq(await hashPw(String(b.password || ""), a.salt), a.hash);
      if (!good) { loginFailed(req, "c", lu); return sendJSON(res, 403, { ok: false, error: "שם משתמש או סיסמה שגויים" }); }
      loginOk("c", lu);
      if (a.disabled) return sendJSON(res, 403, { ok: false, error: "החשבון הושהה. פנו ל-OUTPLAY." });
      if (!acctActive(a)) return sendJSON(res, 403, { ok: false, error: "המנוי הסתיים. פנו ל-OUTPLAY לחידוש." });
      return sendJSON(res, 200, { ok: true, kind: "coach", name: a.name }, setAccess("coach", "u:" + a.user, 7));
    }
    if (p === "/api/changepw" && req.method === "POST") {
      if (limited(req, "changepw", 6, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות, נסו שוב בעוד דקה" });
      const c = coachFromReq(req); const a = c && c.startsWith("u:") ? ACCTS[c.slice(2)] : null;
      if (!a) return sendJSON(res, 401, { ok: false, error: "יש להתחבר עם שם משתמש וסיסמה" });
      const b = await jsonBody(req, res, 2000); if (!b) return;
      if (!tokEq(await hashPw(String(b.old || ""), a.salt), a.hash)) return sendJSON(res, 403, { ok: false, error: "הסיסמה הנוכחית שגויה" });
      const pw = String(b.password || ""); if (pw.length < 6) return sendJSON(res, 400, { ok: false, error: "סיסמה חדשה: לפחות 6 תווים" });
      a.salt = crypto.randomBytes(12).toString("base64url"); a.hash = await hashPw(pw, a.salt);
      try { await dbSave(); } catch (e) { return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
      return sendJSON(res, 200, { ok: true });
    }
    if (p === "/api/logout") return sendJSON(res, 200, { ok: true }, { "Set-Cookie": "op_access=; Path=/; Max-Age=0; HttpOnly" });

    /* ---- public config + access ---- */
    // the student home on the main screen: next session (room link opens 30 minutes before), the card, sessions to book at the
    // student's level, homework, and whether the lab and the bots are open. Players only.
    if (p === "/api/home" && req.method === "GET") {
      const id = identOf(req); if (!id || id.kind !== "player") return sendJSON(res, 401, { ok: false });
      const a = id.rec, acc = accessOf(id), bk = booking.homeOf(req), t = Date.now();
      const lv = (bk && bk.level) || Math.max(1, Math.min(3, +a.tier || (a.intake && a.intake.level) || 1));
      const mine = bk ? bk.mine.filter((m) => (m.status === "open" || m.status === "confirmed") && !m.over && Date.parse(m.end) > t && (m.mine === "booked" || m.mine === "offered" || m.mine === "waiting")) : [];
      // the sessions to book: at the levels the student sits in (a top student: the advanced sessions too)
      const fits = bk && bk.fits.length ? bk.fits : [lv];
      const sess = (m) => ({ id: m.id, title: m.title, when: m.when, coach: m.coach, start: m.start, levelHe: m.levelHe, seats: m.seats, url: "/book/" + m.id });
      const hw = lab.hwFor(id.uid).filter((h) => !h.fin).slice(0, 4).map((h) => ({ title: h.title, n: h.n, k: h.k, due: h.due, by: h.by }));
      return sendJSON(res, 200, { ok: true, name: id.name, google: !!a.google, level: lv, levelHe: LEVEL_HE[lv],
        cards: bk ? bk.cards[lv] || 0 : null, cardsAll: bk ? bk.cards : null, cardExp: (bk && bk.exp[lv]) || null,
        cardsMore: bk ? [3, 2, 1].filter((l) => l !== lv && bk.cards[l] > 0).map((l) => ({ lv: l, he: LEVEL_HE[l], n: bk.cards[l], exp: bk.exp[l] || null })) : [],
        next: mine.slice(0, 3).map((m) => Object.assign(sess(m), { mine: m.mine, place: m.place || 0, offerUntil: m.offerUntil || null, room: m.mine === "booked" ? m.link : null, roomOpen: m.mine === "booked" && !!m.linkOpen })),
        open: bk ? bk.open.filter((s) => fits.includes(s.level)).slice(0, 4).map(sess) : [], openTxt: booking.inLevels(fits), openMix: fits.length > 1,
        hw, lab: hasPlan(a) && !acc.locked, labTrial: !!acc.trial, bots: hasPlan(a) && !!(acc.bots && acc.bots.open), report: hasPlan(a) && !!(acc.bots && acc.bots.open),
        botsUntil: acc.bots && acc.bots.open && !acc.bots.noEnd ? acc.bots.until || 0 : 0, botsTrial: !!(acc.bots && acc.bots.trial), gift: a.gift ? { lv: a.gift.lv } : null,
        past: (a.summaries || []).slice(-4).reverse().map((r) => ({ ts: r.ts, topicT: r.topic && LESSONS[r.topic] ? LESSONS[r.topic].t : "", coach: r.coach || "", hands: r.hands || 0, net: r.netBB == null ? null : r.netBB, url: "/s/" + r.tok, need: r.need == null ? null : r.need, vids: r.vids || 0 })),
        pastN: (a.summaries || []).length });
    }
    // the quiz score ranges for the site (the same ones the platform uses to set the level)
    if (p === "/api/public/levels") {
      const h = booking.cors(req);
      if (req.method === "OPTIONS") { res.writeHead(204, Object.assign({ "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" }, h)); res.end(); return; }
      const o = qrOut(await qrGet());
      return sendJSON(res, 200, Object.assign({ ok: true, set: true }, o), Object.assign({ "Cache-Control": "public, max-age=60" }, h));
    }
    if (p === "/api/public/prices") {
      const h = booking.cors(req);
      if (req.method === "OPTIONS") { res.writeHead(204, Object.assign({ "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "86400" }, h)); res.end(); return; }
      return sendJSON(res, 200, pricesOut(), Object.assign({ "Cache-Control": "public, max-age=60" }, h));
    }
    if (p === "/api/config") {
      const coach = LICENSED ? coachFromReq(req) : null, id = identOf(req);
      const a = coach && coach.startsWith("u:") ? ACCTS[coach.slice(2)] : null;
      return sendJSON(res, 200, { ok: true, licensed: LICENSED, coach: coach ? coachName(coach) : null, isCoach: !LICENSED || !!coach, ...(isOwnerCoach(coach) ? { owner: true } : {}),
        accounts: ACCOUNTS_ON, roomCode: a ? a.roomCode || null : null, perms: a ? (a.perms || {}) : null, google: GOOGLE_CLIENT_ID || null, googleOnly: GOOGLE_ONLY, mail: MAIL_ON, video: VIDEO_ON, drive: (await driveCfgGet(), driveConnected()),
        me: id ? { uid: id.uid, kind: id.kind, user: id.user, name: id.name, av: avatarId(id), lab: id.kind === "player" && hasPlan(id.rec) } : null,
        topics: TP.list.map((t) => ({ id: t.id, title: t.title, levels: t.levels.slice(), off: topicHidden(t.id) })) });
    }
    if (p === "/api/access" && req.method === "POST") {
      if (limited(req, "access", 20, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות, נסו שוב בעוד דקה" });
      const b = await jsonBody(req, res, 2000); if (!b) return;
      const code = String(b.code || "").trim().toUpperCase();
      const strong = identOf(req);
      if (COACHES.has(code)) return sendJSON(res, 200, { ok: true, kind: "coach" }, setAccess("coach", code, 30));
      if (rooms.has(code) && store.has(`room_${code}_meta`)) return sendJSON(res, 200, { ok: true, kind: "player", room: code }, strong ? {} : setAccess("player", code, 3));
      const owner = Object.values(ACCTS).find((a) => a.roomCode === code && acctActive(a));
      if (owner) return sendJSON(res, 200, { ok: false, waiting: true, coach: owner.name, error: "המאמן " + owner.name + " עדיין לא פתח את החדר" }, strong ? {} : setAccess("player", code, 3));
      return sendJSON(res, 403, { ok: false, error: "קוד לא תקין או שהחדר לא קיים" });
    }

    /* ---- student accounts ---- */
    const plCookie = (a) => setAccess("pl", a.user, 90);
    if (p === "/api/player/register" && req.method === "POST") {
      if (!ACCOUNTS_ON) return sendJSON(res, 404, { ok: false, error: "החשבונות כבויים בשרת" });
      if (GOOGLE_ONLY) return sendJSON(res, 403, { ok: false, error: "ההרשמה מתבצעת עם חשבון Google בלבד" });
      if (limited(req, "register", 6, 600000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות, נסו שוב מאוחר יותר" });
      const b = await jsonBody(req, res, 4000); if (!b) return;
      const jn = LEVEL_SIGNUP ? joinOf(req) : null;
      if (!joinCodeValid(b.code) && !jn) return sendJSON(res, 403, { ok: false, error: "ההרשמה זמינה דרך קישור ההרשמה מהאתר או הקישור שקיבלת מהמאמן" });
      const user = normUser(b.user), pw = String(b.password || ""), name = cleanName(b.name).slice(0, 30);
      if (user.length < 3) return sendJSON(res, 400, { ok: false, error: "שם משתמש: לפחות 3 תווים באנגלית/ספרות" });
      if (pw.length < 6) return sendJSON(res, 400, { ok: false, error: "סיסמה: לפחות 6 תווים" });
      if (name.length < 2) return sendJSON(res, 400, { ok: false, error: "נא להזין שם להצגה (לפחות 2 תווים)" });
      if (PLAYERS[user] || ACCTS[user]) return sendJSON(res, 409, { ok: false, error: "שם המשתמש תפוס" });
      const salt = crypto.randomBytes(12).toString("base64url");
      PLAYERS[user] = { user, name, salt, hash: await hashPw(pw, salt), avV: 0, created: Date.now(), last: Date.now(), stats: { base: {}, sessions: {} } };
      if (jn) { startPlan(PLAYERS[user], jn.lv); try { await claimQuiz(PLAYERS[user], { q: jn.q, name }); } catch {} }
      try { await playersSaveNow(); } catch (e) { delete PLAYERS[user]; return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
      return sendJSON(res, 200, { ok: true, kind: "player", name }, jn ? withCookies(plCookie(PLAYERS[user]), joinClear) : plCookie(PLAYERS[user]));
    }
    if (p === "/api/player/login" && req.method === "POST") {
      if (GOOGLE_ONLY) return sendJSON(res, 403, { ok: false, error: "הכניסה לתלמידים מתבצעת עם חשבון Google" });
      if (limited(req, "plogin", 6, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות, נסו שוב בעוד דקה" });
      const b = await jsonBody(req, res, 2000); if (!b) return;
      const lu = normUser(b.user); if (loginBlocked(req, "p", lu)) return sendJSON(res, 429, { ok: false, error: LOCK_MSG });
      const a = PLAYERS[lu];
      if (!a || !a.hash || !tokEq(await hashPw(String(b.password || ""), a.salt), a.hash)) { loginFailed(req, "p", lu); return sendJSON(res, 403, { ok: false, error: "שם משתמש או סיסמה שגויים" }); }
      loginOk("p", lu);
      if (a.disabled) return sendJSON(res, 403, { ok: false, error: "החשבון הושהה. פנו אל המאמן." });
      a.last = Date.now(); playersSaveSoon();
      return sendJSON(res, 200, { ok: true, kind: "player", name: a.name }, plCookie(a));
    }
    if (p === "/api/player/google" && req.method === "POST") {
      if (!GOOGLE_CLIENT_ID) return sendJSON(res, 404, { ok: false, error: "כניסה עם Google לא הוגדרה בשרת" });
      if (limited(req, "google", 12, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות" });
      const b = await jsonBody(req, res, 8000); if (!b) return;
      let info = null;
      try { const r = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(String(b.credential || ""))); info = await r.json(); } catch {}
      if (!info || info.aud !== GOOGLE_CLIENT_ID || !info.sub || (info.email_verified !== "true" && info.email_verified !== true)) return sendJSON(res, 403, { ok: false, error: "האימות מול Google נכשל" });
      const user = "g" + String(info.sub).replace(/[^0-9a-z]/gi, "").slice(0, 28).toLowerCase();
      let a = PLAYERS[user], isNew = false;
      const jn = LEVEL_SIGNUP ? joinOf(req) : null;
      if (!a && !joinCodeValid(b.code) && !jn && !booking.signupOk(b.book)) return sendJSON(res, 403, { ok: false, noAccount: true, quiz: QUIZ_URL, name: cleanName(info.given_name || "").slice(0, 30), error: "עוד אין לך חשבון. החשבון נפתח אחרי שאלון הרמות באתר." });
      if (!a) { isNew = true; a = PLAYERS[user] = { user, name: cleanName(info.given_name || info.name || "Player").slice(0, 30) || "Player", google: info.email || "", avV: 0, created: Date.now(), stats: { base: {}, sessions: {} } }; if (jn) startPlan(a, jn.lv);
        // signed up from a session's booking page: the punch card only. The lab and the bots open when bought.
        else if (!joinCodeValid(b.code)) { a.subUntil = -1; a.botsUntil = -1; } }
      else if (jn) applyLink(a, jn.lv);
      try { await subPending(a, info.email); } catch {}
      if (info.email) applyBuys(a, info.email);
      try { await claimQuiz(a, { q: (jn && jn.q) || String(b.q || "").replace(/[^a-f0-9]/g, "").slice(0, 32), email: info.email, name: info.name }); } catch (e) { console.error("quiz claim", e.message); }
      a.last = Date.now(); if (a.disabled) return sendJSON(res, 403, { ok: false, error: "החשבון הושהה" });
      try { await giftCheck(a, info.email, req); } catch (e) { console.error("gift", e.message); }
      if (isNew && info.picture) { try { const pr = await fetch(String(info.picture).replace(/=s\d+(-c)?$/, "") + "=s160-c"); const buf = Buffer.from(await pr.arrayBuffer()); if (buf.length > 800 && buf.length < 90000) { await rSet("outplay_avatar:p:" + user, "image/jpeg|" + buf.toString("base64")); a.avV = 1; } } catch {} }
      try { await playersSaveNow(); } catch (e) { return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
      if (isNew) sendWelcome(a, baseUrl(req)).catch((e) => console.error("welcome", e.message));
      return sendJSON(res, 200, { ok: true, kind: "player", name: a.name, isNew }, jn ? withCookies(plCookie(a), joinClear) : plCookie(a));
    }
    if (p === "/api/avatar" && req.method === "GET") {
      const idq = String(url.searchParams.get("id") || "").split(".")[0];
      if (!/^[pc]:[a-z0-9._-]{1,40}$/.test(idq)) return sendJSON(res, 400, { ok: false });
      const v = await rGet("outplay_avatar:" + idq); if (!v) { res.writeHead(404); res.end(); return; }
      const i = v.indexOf("|"), mime = v.slice(0, i), buf = Buffer.from(v.slice(i + 1), "base64");
      res.writeHead(200, { "Content-Type": mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" }); res.end(buf); return;
    }
    /* ---- from the site (server to server, signed with SITE_SECRET: header X-Outplay-Signature: sha256=<hex HMAC-SHA256 of the raw body>) ---- */
    if ((p === "/api/site/quiz" || p === "/api/site/subscription") && req.method === "POST") {
      if (!SITE_SECRET) return sendJSON(res, 404, { ok: false, error: "SITE_SECRET is not set on the server" });
      if (limited(req, "site", 120, 60000)) return sendJSON(res, 429, { ok: false, error: "too many requests" });
      let raw = ""; try { raw = await readBody(req, 30000); } catch { return sendJSON(res, 413, { ok: false, error: "body too large" }); }
      if (!siteSigOk(req, raw)) return sendJSON(res, 401, { ok: false, error: "bad signature" });
      let b = null; try { b = JSON.parse(raw); } catch {} if (!b || typeof b !== "object") return sendJSON(res, 400, { ok: false, error: "bad json" });
      if (!(Math.abs(Date.now() - (+b.ts || 0)) < 15 * 60000)) return sendJSON(res, 400, { ok: false, error: "ts must be the send time in ms (Date.now()), within 15 minutes" });
      let lv = lvOf(b.level); const email = /^[^\s@]{1,64}@[^\s@]{1,100}\.[^\s@]{2,}$/.test(String(b.email || "").trim()) ? String(b.email).trim().toLowerCase() : "";
      if (p === "/api/site/quiz") {
        const QR = await qrGet(), PT = quizParts(b), byRule = levelByRules(QR, PT);
        if (!lv && !byRule && !levelOfScore(QR, quizScore(b.score))) return sendJSON(res, 400, { ok: false, error: "level (basic, advanced or top), or parts {a, b, c}" });
        const name = cleanName(b.name).slice(0, 60), phone = String(b.phone || "").replace(/[^\d+]/g, "").slice(0, 20);
        if (name.length < 2) return sendJSON(res, 400, { ok: false, error: "name is required" });
        let answers = b.answers == null ? null : b.answers; try { if (JSON.stringify(answers).length > 12000) answers = null; } catch { answers = null; }
        const sc = quizScore(b.score), score = sc.score, lvSent = lv, byScore = !byRule && !lv ? levelOfScore(QR, sc) : 0;
        // the part scores decide by the rules; with only a total and a level, the site's level stands; a total alone gives basic or advanced
        if (byRule) lv = byRule.lv; else if (byScore) lv = byScore;
        const flags = byRule ? { parts: PT.track === "basic" ? undefined : { a: PT.a, b: PT.b, c: PT.c }, track: PT.track || undefined, near: byRule.near || undefined, topPending: byRule.topPending || undefined } : {};
        const id = crypto.randomBytes(8).toString("hex"), topics = pickTopics(lv, b);
        const rec = Object.assign({ id, ts: Date.now(), name, phone, email, level: lv, levelSent: lvSent && lvSent !== lv ? lvSent : undefined, topics, score, scoreMax: sc.max, scoreText: sc.text, answers }, flags);
        const gcode = String(b.group || b.g || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 16); let gift = null;
        if (gcode && GIFT.code && gcode === GIFT.code) { rec.grp = gcode; gift = giftReserve({ id, ts: rec.ts, email, name, lv, src: "quiz" }); if (gift) await giftSave(); }
        await rSet("outplay_quiz:" + id, JSON.stringify(rec));
        const idx = await quizIdx(true); idx.push({ id, ts: rec.ts, email, phone, nameN: normName(name) }); while (idx.length > 3000) idx.shift();
        await rSet("outplay_quizidx", JSON.stringify(idx));
        return sendJSON(res, 200, { ok: true, id, level: LEVEL_KEY[lv], levelSent: LEVEL_KEY[lvSent], byRules: !!byRule, byScore: !!byScore, near: !!(byRule && byRule.near), topPending: !!(byRule && byRule.topPending), basicTrack: PT.track === "basic", topics: topics.map((t) => TOPICS[lv].find((x) => x.id === t).he), gift: gcode ? !!gift : undefined, signup: baseUrl(req) + "/join/" + LEVEL_KEY[lv] + "?q=" + id, sessions: baseUrl(req) + "/sessions/" + LEVEL_KEY[lv] + "?q=" + id });
      }
      // a subscription paid on the site: level and either days (added to what is left) or until (YYYY-MM-DD or ms)
      if (!email) return sendJSON(res, 400, { ok: false, error: "email is required" });
      const pl = Object.values(PLAYERS).find((x) => String(x.google || "").toLowerCase() === email);
      const days = Math.max(0, Math.min(800, Math.round(+b.days || 0)));
      const untilIn = typeof b.until === "number" ? b.until : b.until ? new Date(String(b.until).slice(0, 10) + "T23:59:59+02:00").getTime() : 0;
      if (!days && !(untilIn > Date.now())) return sendJSON(res, 400, { ok: false, error: "days or until is required" });
      // product: "lab" (practice lab, by level), "bots", or "both". Without it: both, as the site sent until now.
      const product = b.product == null || b.product === "" ? "both" : String(b.product).toLowerCase();
      if (!PRODUCTS.includes(product)) return sendJSON(res, 400, { ok: false, error: "product: lab, bots or both" });
      const iso = (t) => (t > 0 ? new Date(t).toISOString() : t === 0 ? "no end" : null);
      if (!pl) {
        const x = await subPendAdd(email, product, lv, days, untilIn);
        return sendJSON(res, 200, { ok: true, pending: true, product, until: iso((product === "bots" ? x.bots : x.lab).until), lab: x.lab ? iso(x.lab.until) : null, bots: x.bots ? iso(x.bots.until) : null });
      }
      grantSub(pl, product, lv, days, untilIn);
      try { await playersSaveNow(); } catch (e) { return sendJSON(res, 500, { ok: false, error: "save failed" }); }
      return sendJSON(res, 200, { ok: true, user: pl.user, product, level: LEVEL_KEY[+pl.tier || 1], until: iso(product === "bots" ? pl.botsUntil : pl.subUntil), lab: iso(pl.subUntil), bots: iso(pl.botsUntil) });
    }
    /* ---- paid content by tier: level 2-3 pro hands leave the server only for accounts with that tier.
       SUBS_ON=1 turns the check on; until then everyone gets tier 3 (as today). Coaches always get 3. ---- */
    const gm = /^\/api\/content\/gym\/([23])\.js$/.exec(p);
    if (gm && req.method === "GET") {
      const lv = +gm[1], tier = tierOfReq(req);
      const ok = tier >= lv && GYM_CODE[lv];
      res.writeHead(ok ? 200 : tier >= lv ? 503 : 403, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
      return res.end(ok ? GYM_CODE[lv] : "/* level " + lv + " is not open for this account */");
    }
    if (p === "/api/content/pro" && req.method === "GET") {
      const id = identOf(req), tier = tierOfReq(req);
      res.setHeader("Cache-Control", "private, no-store");
      const acc = accessOf(id);
      return sendJSON(res, 200, { ok: true, tier, subs: SUBS_ON, access: acc, plan: id && id.kind === "player" ? planOut(id.rec) : null, site: SITE_URL, opens: id && id.kind === "player" && acc.bots && !acc.bots.open ? buyOpensHe(id.rec) : "", trialDays: TRIAL_DAYS, hands: acc && acc.locked ? [] : PRO_HANDS.filter((h) => h.lv <= tier), hq: HQ_EXTRA.filter((h) => h.lvl <= tier) });
    }
    if (p.startsWith("/api/me")) {
      const id = identOf(req); if (!id) return sendJSON(res, 401, { ok: false, error: "לא מחובר" });
      const rec = id.rec;
      if (p === "/api/me/summaries" && req.method === "GET") return sendJSON(res, 200, { ok: true, list: (rec.summaries || []).slice().reverse().map((r) => Object.assign({}, r, { topicT: r.topic && LESSONS[r.topic] ? LESSONS[r.topic].t : "" })) });
      /* training gym progress (OUTPLAY Pro): stored per account, outside the accounts blob */
      if (p === "/api/me/gym" && req.method === "GET") {
        const raw = await rGet("outplay_gym:" + id.uid);
        let data = null; try { data = raw ? JSON.parse(raw) : null; } catch (e) {}
        return sendJSON(res, 200, { ok: true, data });
      }
      if (p === "/api/me/gym" && req.method === "POST") {
        const g = await jsonBody(req, res, 120000); if (!g) return;
        if (!g.data || typeof g.data !== "object") return sendJSON(res, 400, { ok: false, error: "חסר מידע" });
        const s = JSON.stringify(g.data); if (s.length > 110000) return sendJSON(res, 413, { ok: false, error: "גדול מדי" });
        await rSet("outplay_gym:" + id.uid, s);
        return sendJSON(res, 200, { ok: true });
      }
      if (p === "/api/me/league" && req.method === "GET") {
        if (id.kind !== "player") return sendJSON(res, 200, { ok: true, none: true });
        return sendJSON(res, 200, Object.assign({ ok: true }, await lgMe(rec)));
      }
      if (p === "/api/me/league" && req.method === "POST") {
        if (id.kind !== "player") return sendJSON(res, 200, { ok: true, none: true });
        const ac = accessOf(id), botsOpen = !ac.bots || ac.bots.open;
        if (ac.locked && !botsOpen) return sendJSON(res, 403, { ok: false, error: "locked" });
        if (limited(req, "league", 90, 60000)) return sendJSON(res, 429, { ok: false });
        const lb = await jsonBody(req, res, 8000); if (!lb) return;
        // each product counts only while it is open: bot sessions (play:) need the bots, exercises need the lab
        const items = (Array.isArray(lb.items) ? lb.items : []).slice(0, 30).filter((it) => { const isPlay = String((it && it.k) || "").startsWith("play:"); return isPlay ? botsOpen : !ac.locked; });
        return sendJSON(res, 200, Object.assign({ ok: true }, await lgAdd(rec, items)));
      }
      if (p === "/api/me/botgames" && req.method === "GET") {
        if (id.kind !== "player") return sendJSON(res, 200, { ok: true, list: [] });
        return sendJSON(res, 200, { ok: true, list: await bgList(rec.user) });
      }
      if (p === "/api/me/botgame" && req.method === "POST") {
        if (id.kind !== "player") return sendJSON(res, 200, { ok: true, none: true });
        const ac = accessOf(id); if (ac.bots && !ac.bots.open) return sendJSON(res, 403, { ok: false, error: "locked" });
        if (limited(req, "botgame", 30, 60000)) return sendJSON(res, 429, { ok: false });
        const gb = await jsonBody(req, res, 6000); if (!gb) return;
        const g = bgClean(gb); if (!g) return sendJSON(res, 400, { ok: false });
        try { return sendJSON(res, 200, { ok: true, n: await bgAdd(rec.user, g) }); } catch (e) { console.error("bot game save failed:", e.message); return sendJSON(res, 503, { ok: false }); }
      }
      if (p === "/api/me" && req.method === "GET") {
        const st = id.kind === "player" ? statsPersonal(rec) : null;
        return sendJSON(res, 200, { ok: true, uid: id.uid, kind: id.kind, user: id.user, name: id.name, av: avatarId(id), stats: st, google: !!rec.google, roomCode: rec.roomCode || null, since: rec.created || 0, tier: tierOf(id), access: accessOf(id), plan: id.kind === "player" ? planOut(rec) : null, prefs: rec.prefs || null });
      }
      const b = await jsonBody(req, res, 200000); if (!b) return;
      if (p === "/api/me/profile") {
        // table settings, saved per player: short values for known keys only
        if (b.prefs && typeof b.prefs === "object") { const P = {}; for (const k of TABLE_PREF_KEYS) if (b.prefs[k] != null) { const v = String(b.prefs[k]).replace(/[^\w.,#-]/g, "").slice(0, 40); if (v) P[k] = v; } rec.prefs = P; }
        if (b.name !== undefined) { const nm = cleanName(b.name).slice(0, 30); if (nm.length < 2) return sendJSON(res, 400, { ok: false, error: "שם קצר מדי" }); rec.name = nm; }
        if (b.avatar === null) { rec.avV = 0; await rDel("outplay_avatar:" + id.uid); }
        else if (typeof b.avatar === "string") {
          const mm = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+\/=]+)$/.exec(b.avatar);
          if (!mm || b.avatar.length > 140000) return sendJSON(res, 400, { ok: false, error: "תמונה לא תקינה או גדולה מדי" });
          const buf = Buffer.from(mm[2], "base64"), sig = buf.slice(0, 4).toString("hex");
          if (!(sig.startsWith("ffd8ff") || sig === "89504e47" || (buf.slice(0, 4).toString() === "RIFF"))) return sendJSON(res, 400, { ok: false, error: "קובץ תמונה לא תקין" });
          await rSet("outplay_avatar:" + id.uid, mm[1] + "|" + mm[2]); rec.avV = (rec.avV || 0) + 1;
        }
        try { if (id.kind === "player") await playersSaveNow(); else await dbSave(); } catch (e) { return sendJSON(res, 500, { ok: false, error: "שמירה נכשלה: " + e.message }); }
        return sendJSON(res, 200, { ok: true, name: rec.name, av: avatarId(identOf(req)) });
      }
      if (p === "/api/me/summaries") return sendJSON(res, 200, { ok: true, list: (rec.summaries || []).slice().reverse().map((r) => Object.assign({}, r, { topicT: r.topic && LESSONS[r.topic] ? LESSONS[r.topic].t : "" })) });
      if (p === "/api/me/password") {
        if (id.kind !== "player" || !rec.hash) return sendJSON(res, 400, { ok: false, error: "החשבון מחובר דרך Google" });
        if (!tokEq(await hashPw(String(b.old || ""), rec.salt), rec.hash)) return sendJSON(res, 403, { ok: false, error: "הסיסמה הנוכחית שגויה" });
        const pw = String(b.password || ""); if (pw.length < 6) return sendJSON(res, 400, { ok: false, error: "סיסמה חדשה: לפחות 6 תווים" });
        rec.salt = crypto.randomBytes(12).toString("base64url"); rec.hash = await hashPw(pw, rec.salt); await playersSaveNow();
        return sendJSON(res, 200, { ok: true });
      }
      return sendJSON(res, 404, { ok: false });
    }

    /* ---- KV ---- */
    if (p === "/api/export/summaries" && req.method === "GET") {
      const tk = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      if (!EXPORT_TOKEN || !tokEq(tk, EXPORT_TOKEN)) return sendJSON(res, 403, { ok: false, error: "bad token" });
      const q = url.searchParams, since = +q.get("since") || 0, only = String(q.get("user") || "").toLowerCase(), out = [];
      for (const pl of Object.values(PLAYERS)) { if (only && pl.user !== only) continue; for (const r of pl.summaries || []) if (r.ts > since) out.push(Object.assign({ user: pl.user, name: pl.name }, r)); }
      out.sort((a, b2) => a.ts - b2.ts); return sendJSON(res, 200, { ok: true, list: out.slice(0, 1000) });
    }
    if (p === "/api/kv/health") return sendJSON(res, 200, { ok: true });
    if (p === "/api/health") return sendJSON(res, 200, { ok: true, keys: store.size, rooms: rooms.size });
    if (p === "/status") { const st = await statusNow(); res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); res.end(STATUS_PAGE(st)); return; }
    if (p === "/api/clientlog" && req.method === "POST") { // errors from the table screens; open to every page, capped per address
      if (limited(req, "clog", 20, 60000)) return sendJSON(res, 429, { ok: false });
      const b = await jsonBody(req, res, 1500); if (!b) return;
      const page = String(b.page || "").replace(/[^\w/-]/g, "").slice(0, 30) || "page";
      logErr("screen " + page, b.msg, String(b.where || "").replace(/https?:\/\/[^/\s]+/g, "") + (b.ua ? " · " + String(b.ua).slice(0, 40) : ""));
      return sendJSON(res, 200, { ok: true });
    }

    if (p.startsWith("/api/") && !hasAccess(req)) return sendJSON(res, 401, { ok: false, error: "no access" });
    { /* students and room-code guests may only join/play rooms, never use coach tools */
      const ck = verify(cookieOf(req, "op_access"));
      if (LICENSED && ck && (ck.kind === "pl" || ck.kind === "player") && p.startsWith("/api/") && !/^\/api\/(kv\/|room\/|me|avatar|config|access|logout|player\/|health)/.test(p)) return sendJSON(res, 403, { ok: false, error: "אין הרשאה" });
    }


    if (p.startsWith("/api/archive/")) {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      const own = safeKey(owner);
      if (p === "/api/archive/list") { const idx = await archIndex(own); idx.sort((a, b) => (b.updated || 0) - (a.updated || 0)); return sendJSON(res, 200, { ok: true, sessions: idx }); }
      if (p === "/api/archive/get") {
        const sid = safeKey(new URL(req.url, "http://x").searchParams.get("sid") || "");
        const idx = await archIndex(own, true), m = idx.find((x) => String(x.sid) === sid);
        if (!m) return sendJSON(res, 404, { ok: false, error: "not found" });
        let hands = [];
        for (let c = 0; c < (m.chunks || 1); c++) { const v = await rGet("outplay_arch:" + own + ":" + sid + ":" + c); if (v) { try { hands = hands.concat(JSON.parse(v)); } catch {} } }
        return sendJSON(res, 200, { ok: true, meta: m, hands });
      }
      if (p === "/api/archive/delete" && req.method === "POST") {
        const b = await jsonBody(req, res, 2000); if (!b) return; const sid = safeKey(b.sid || "");
        await archLock(own, async () => { const idx = await archIndex(own, true), m = idx.find((x) => String(x.sid) === sid); if (!m) return; for (let c = 0; c < (m.chunks || 1) + 1; c++) await rDel("outplay_arch:" + own + ":" + sid + ":" + c); await rSet("outplay_arch_idx:" + own, JSON.stringify(idx.filter((x) => String(x.sid) !== sid))); });
        return sendJSON(res, 200, { ok: true });
      }
      if (p === "/api/archive/put" && req.method === "POST") {
        const b = await jsonBody(req, res, 900000); if (!b) return;
        const sid = safeKey(b.sid || ""), c = Math.max(0, Math.min(200, Math.round(+b.chunk || 0)));
        if (!sid || !Array.isArray(b.hands) || b.hands.length > 120) return sendJSON(res, 400, { ok: false, error: "bad" });
        const mm = b.meta || {};
        try {
          await archLock(own, async () => {
            await rSet("outplay_arch:" + own + ":" + sid + ":" + c, JSON.stringify(b.hands));
            let idx = await archIndex(own, true), m = idx.find((x) => String(x.sid) === sid);
            if (!m) { m = { sid, started: Date.now() }; idx.push(m); }
            m.title = String(mm.title || "").slice(0, 80); m.mode = String(mm.mode || "").slice(0, 40); m.n = +mm.n || 0; m.bb = +mm.bb || 0; m.hero = String(mm.hero || "").slice(0, 40);
            m.started = +mm.started || m.started; m.updated = Date.now(); m.hands = Math.max(+b.total || 0, 0); m.chunks = Math.max(m.chunks || 1, c + 1);
            idx.sort((a, x) => (x.updated || 0) - (a.updated || 0));
            while (idx.length > 60) { const o = idx.pop(); for (let k = 0; k < (o.chunks || 1) + 1; k++) await rDel("outplay_arch:" + own + ":" + o.sid + ":" + k); }
            await rSet("outplay_arch_idx:" + own, JSON.stringify(idx));
          });
        } catch (e) { return sendJSON(res, 500, { ok: false, error: e.message }); }
        return sendJSON(res, 200, { ok: true });
      }
      return sendJSON(res, 404, { ok: false });
    }
    if (p === "/api/session/summary" && req.method === "POST") {
      const b = await jsonBody(req, res, 700000); if (!b) return;
      const code = normCode(b.room), room = rooms.get(code);
      if (!room || !tokEq(String(req.headers["x-host-token"] || ""), room.hostToken)) return sendJSON(res, 403, { ok: false, error: "no host" });
      if (!b.partial && room.summarized && room.summarized === String(b.sid) && room.sumRes) return sendJSON(res, 200, Object.assign({}, room.sumRes, { dup: true }));
      if (!b.partial) { room.summarized = String(b.sid || ""); room.pending = null; if (room.pendT) { clearTimeout(room.pendT); room.pendT = null; } }
      let meta = {}; try { meta = JSON.parse(store.get(`room_${code}_meta`) || "{}"); } catch {}
      const ts = Date.now(), players = [], failed = [], hands = Math.max(0, Math.min(100000, +b.hands || 0)), topic = topicIn(b);
      for (const [nm, uid] of Object.entries(b.uids && typeof b.uids === "object" ? b.uids : {})) {
        const m2 = /^p:(.+)$/.exec(String(uid)), pl = m2 && PLAYERS[m2[1]], st = b.stats && b.stats[nm];
        if (!pl || !st) continue;
        const clean = {}; for (const [k, v] of Object.entries(st)) if (typeof v === "number" && isFinite(v) && /^[a-zA-Z0-9]{1,16}$/.test(k)) clean[k] = v;
        const net = b.net && typeof b.net[nm] === "number" && isFinite(b.net[nm]) ? Math.round(b.net[nm] * 100) / 100 : null;
        const rid = String(b.sid).slice(0, 40) + ":" + pl.user, prev = (pl.summaries || []).find((x) => x.id === rid), tok = (prev && prev.tok) || crypto.randomBytes(12).toString("hex");
        const xx = !b.partial || b.ext ? cleanExt(b.ext && b.ext[nm]) : null;
        const ps = (pl.summaries || []).filter((x) => x.id !== rid).slice(-1)[0];
        const prevInfo = ps ? (() => { const S0 = styleOf(Object.assign({ hands: ps.hands || 0 }, ps.stats || {})).S; return { ts: ps.ts, hands: ps.hands || 0, net: ps.netBB == null ? null : ps.netBB, vpip: S0.vpip, pfr: S0.pfr, score: ps.score == null ? null : ps.score }; })() : null;
        const rec = { id: rid, tok, ck: room.coach || "", ts, room: code, coach: room.coach ? coachName(room.coach) : "", hands, netBB: net, stats: clean, topic: topic || undefined, score: xx && xx.g ? xx.g.score : (prev && prev.score != null ? prev.score : null) };
        pl.summaries = (pl.summaries || []).filter((x) => x.id !== rec.id); pl.summaries.push(rec); if (pl.summaries.length > 60) pl.summaries.shift();
        const kh = b.keyHands && Array.isArray(b.keyHands[nm]) ? b.keyHands[nm].slice(0, 2).map(keyClean).filter(Boolean) : [];
        let prevD = null; try { const pr = await rGet("outplay_sum:" + tok); prevD = pr ? JSON.parse(pr) : null; } catch {}
        rec.need = kh.length; rec.vids = prevD && Array.isArray(prevD.vid) ? prevD.vid.filter(Boolean).length : 0;
        const pageData = { v: 1, ck: room.coach || "", vid: (prevD && prevD.vid) || undefined, name: pl.name, coach: rec.coach, ts, room: code, hands, net, st: clean, style: styleOf(Object.assign({ hands }, clean)), key: kh, x: xx || (prevD && prevD.x) || null, prev: prevInfo, topic, level: pl.level || null, quiz: pl.quiz == null ? null : pl.quiz, sessions: (pl.summaries || []).length, game: b.game === "cash" ? "cash" : "mtt", depth: Math.max(0, Math.min(1000, Math.round(+b.bbDepth || 0))) || null };
        try { await rSet("outplay_sum:" + tok, JSON.stringify(pageData)); } catch (e) { console.error("summary page save failed", e.message); failed.push(pl.name); continue; }
        players.push({ user: pl.user, name: pl.name, google: pl.google || "", email: !!pl.google, netBB: net, hands, stats: clean, url: baseUrl(req) + "/s/" + tok });
      }
      if (players.length) playersSaveSoon();
      // the topic's homework in the lab for everyone who sat (7 days): now with the final summary. With a checkpoint it waits,
      // and goes with the summary that is sent on its own if the coach leaves (armPending).
      let sessHw = null;
      if (players.length) {
        const hs = { sid: String(b.sid), topic, by: room.coach || "", byName: room.coach ? coachName(room.coach) : "", title: "האימון מ-" + new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(ts)), players: players.map((x) => "p:" + x.user) };
        if (b.partial) room.pendHw = hs;
        else { room.pendHw = null; try { sessHw = lab.sessionHw(hs); } catch (e) { console.error("session homework", e.message); } }
      }
      const toks = players.map((x) => x.url.split("/s/")[1]).filter(Boolean);
      if (toks.length) {
        if (!b.partial) {
          // the coach's tab renders each student's 2 key-hand videos; the mail leaves as soon as a student's videos are in (fallback 25 min)
          for (const t of toks) { let wait = 25 * 60000; try { const x = await rGet("outplay_sum:" + t), dd = x ? JSON.parse(x) : null; if (dd) { if (!(dd.key || []).length) wait = 2 * 60000; dd.base = baseUrl(req); await rSet("outplay_sum:" + t, JSON.stringify(dd)); } } catch {} scheduleMail("sum:" + t, [t], baseUrl(req), wait); }
        }
      }
      const payload = { event: "session.ended", sessionId: String(b.sid), room: code, coach: room.coach ? coachName(room.coach) : "", endedAt: new Date(ts).toISOString(), hands, durationMin: Math.round((+b.durationMin || 0) * 10) / 10, players };
      if (b.partial) {
        // checkpoint: records are saved, webhook waits for the final summary; if the coach vanishes, send it after 20 idle minutes
        if (players.length) { room.pending = Object.assign({}, payload, { partial: true }); room.pendMail = { base: baseUrl(req), toks: players.map((x) => x.url.split("/s/")[1]).filter(Boolean), at: Date.now() }; armPending(code, room); snapDirty.add(code); }
        return sendJSON(res, 200, { ok: true, partial: true, players: players.length });
      }
      if (players.length) postWebhook(payload).then((ok) => { if (!ok) console.log("webhook failed for", code); });
      if (players.length && OUTPLAY_INBOX && MAIL_ON) { const rows = players.map((x) => `<li><b>${escH(x.name)}</b> - ${x.hands} ידיים, ${x.netBB == null ? "-" : LTR((x.netBB > 0 ? "+" : "") + x.netBB + " BB")} \u200f- <a href="${escH(x.url)}">${escH(x.url)}</a></li>`).join(""); MQ.post({ to: OUTPLAY_INBOX, kind: "inbox", ref: "s:" + String(b.sid), until: booking.now() + 7 * 86400000, subject: `סשן חדש - ${payload.coach || code} - ${new Date(ts).toLocaleDateString("he-IL")}`, html: `<div dir="rtl" style="font-family:Arial,sans-serif"><h2>סשן הסתיים</h2><p>מאמן: ${escH(payload.coach || "-")} · ${hands} ידיים · ${payload.durationMin} דקות · חדר ${escH(code)}</p><ul>${rows}</ul><p style="color:#666">סרטוני הידיים מתווספים לעמודי הסיכום אחרי שהמאמן מפיק אותם.</p></div>` }).catch(() => {}); }
      room.sumRes = { ok: true, players: players.length, failed, hw: sessHw && sessHw.length ? { topic, title: LESSONS[topic] ? LESSONS[topic].t : "", n: sessHw.reduce((a, x) => a + x.to, 0) } : null, list: players.map((x) => { const a = PLAYERS[x.user] || {}; return { user: x.user, name: x.name, email: x.email, url: x.url, lv: +a.tier || (a.intake && +a.intake.level) || 0 }; }), webhook: !!SUMMARY_WEBHOOK_URL, mail: MAIL_ON };
      return sendJSON(res, 200, room.sumRes);
    }
    /* ---- summary mail status: the coach sees per student whether the mail left, is waiting, or failed (auth: the summary tokens the coach got) ---- */
    if (p === "/api/session/mailstatus" && req.method === "POST") {
      const b = await jsonBody(req, res, 20000); if (!b) return;
      const out = [];
      for (const t of (Array.isArray(b.toks) ? b.toks : []).slice(0, 40)) {
        const tok = String(t || ""); if (!/^[a-f0-9]{24}$/.test(tok)) continue;
        let d = null; try { const x = await rGet("outplay_sum:" + tok); d = x ? JSON.parse(x) : null; } catch {}
        if (!d) { out.push({ tok, state: "missing" }); continue; }
        // retry: it did not leave yet and will be tried again by itself; failed: it is not tried any more
        const again = !!mailTimers["sum:" + tok], hold = again && MAILQ[tok] && MAILQ[tok].held;
        out.push({ tok, state: d.mailed ? "sent" : again && (d.mailErr || hold) ? "retry" : again ? "waiting" : d.mailErr ? "failed" : "none", at: d.mailed || (d.mailErr && d.mailErr.ts) || null, error: d.mailed ? null : hold ? MQ.whyHe() : d.mailErr ? d.mailErr.error : null });
      }
      return sendJSON(res, 200, { ok: true, mail: MAIL_ON, auto: !!AUTO_MAIL, list: out });
    }

    /* ---- mail check (admin): which address the mails leave from, and a test mail ---- */
    if (p === "/admin/mail" && (req.method === "GET" || req.method === "POST")) {
      if (!isAdmin(req)) { res.writeHead(302, { Location: "/admin" }); res.end(); return; }
      let msg = "";
      if (req.method === "POST") { const to = MAIL_REPLY || MAIL_ADDR; const r = MAIL_ON ? await sendMail({ to, subject: "בדיקת מייל - OUTPLAY POKER LAB", html: `<div dir="rtl" style="font-family:Arial">מייל בדיקה. המיילים לתלמידים יוצאים מ-<b>${escH(MAIL_NAME)} &lt;${escH(MAIL_ADDR)}&gt;</b>.</div>` }) : { ok: false, error: "not configured" }; msg = r.ok ? "נשלח מייל בדיקה ל-" + escH(to) : "השליחה נכשלה: " + escH(r.error || ""); }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(`<meta charset="utf-8"><body dir="rtl" style="font-family:Heebo,Arial;background:#060807;color:#F3F6F4;padding:30px;line-height:1.8"><h2>מייל של OUTPLAY</h2>${MAIL_ON ? `<p>המיילים לתלמידים יוצאים מ: <b dir="ltr">${escH(MAIL_NAME)} &lt;${escH(MAIL_ADDR)}&gt;</b><br>תשובות של תלמידים מגיעות ל: <b dir="ltr">${escH(MAIL_REPLY)}</b><br>שירות השליחה: ${process.env.RESEND_API_KEY ? "Resend" : "SMTP (" + escH(process.env.SMTP_HOST) + ")"}</p><form method="post"><button style="background:#22D160;color:#03140A;border:0;border-radius:10px;padding:10px 18px;font-weight:800;cursor:pointer">שליחת מייל בדיקה</button></form>` : `<p>שליחת מיילים עוד לא מחוברת.</p>`}<p style="color:#22D160">${msg}</p><p><a style="color:#A3AFA9" href="/admin">חזרה לניהול</a></p>`); return;
    }
    /* ---- v60: OUTPLAY Drive: connect (admin), start an upload session (coach), register a finished recording ---- */
    if (p === "/admin/drive" && req.method === "GET") {
      if (!isAdmin(req)) { res.writeHead(302, { Location: "/admin" }); res.end(); return; }
      if (!DRIVE_CAN) { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); res.end(`<meta charset="utf-8"><body dir="rtl" style="font-family:Arial;background:#060807;color:#F3F6F4;padding:30px;line-height:1.8"><h2>חיבור Google Drive של Outplay</h2><p>חסר משתנה סביבה <b>GOOGLE_CLIENT_SECRET</b> ב-Render (הסוד של אותו OAuth client של GOOGLE_CLIENT_ID).</p><p>ב-Google Cloud: להפעיל Google Drive API, ולהוסיף ל-Authorized redirect URIs את הכתובת:<br><code dir="ltr">${escH(baseUrl(req))}/admin/drive/callback</code></p>`); return; }
      const st = sign("drvstate|1|" + (Date.now() + 10 * 60000));
      const u = G_AUTH + "/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: GOOGLE_CLIENT_ID, redirect_uri: baseUrl(req) + "/admin/drive/callback", response_type: "code", scope: "https://www.googleapis.com/auth/drive.file", access_type: "offline", prompt: "consent", state: st }).toString();
      res.writeHead(302, { Location: u }); res.end(); return;
    }
    if (p === "/admin/drive/callback" && req.method === "GET") {
      /* the admin cookie is SameSite=Strict and is not sent when Google redirects back here, so this step is authorised by the signed, 10-minute state that only a logged-in admin could get from /admin/drive */
      const q = new URL(req.url, "http://x").searchParams; let msg = "";
      try {
        const stv = verify(q.get("state") || ""); if (!stv || stv.kind !== "drvstate") throw new Error("state expired - start again from /admin/drive");
        const r = await fetch(G_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code: q.get("code") || "", client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, redirect_uri: baseUrl(req) + "/admin/drive/callback", grant_type: "authorization_code" }) });
        const j = await r.json().catch(() => null); if (!j || !j.refresh_token) throw new Error((j && j.error) || "no refresh token");
        const c = await driveCfgGet(); c.refresh = j.refresh_token; c.at = Date.now(); driveTok = { t: null, exp: 0 }; await driveCfgSave();
        await driveFolderId(true); msg = "החיבור הצליח. ההקלטות יישמרו בתיקייה OUTPLAY Sessions בדרייב של החשבון שאישרתם.";
      } catch (e) { msg = "החיבור נכשל: " + escH(e.message || e); }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); res.end(`<meta charset="utf-8"><body dir="rtl" style="font-family:Arial;background:#060807;color:#F3F6F4;padding:30px;line-height:1.8"><h2>Google Drive של Outplay</h2><p>${msg}</p><p><a style="color:#22D160" href="/admin">חזרה לניהול</a></p>`); return;
    }
    if (p === "/api/drive/admin" && req.method === "GET") {
      if (!isAdmin(req)) return sendJSON(res, 403, { ok: false });
      await driveCfgGet(); return sendJSON(res, 200, { ok: true, can: DRIVE_CAN, connected: driveConnected(), folder: !!(driveCfg && driveCfg.folder) });
    }
    if (p === "/api/drive/init" && req.method === "POST") {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      if (limited(req, "driveinit", 30, 60000)) return sendJSON(res, 429, { ok: false, error: "slow down" });
      await driveCfgGet(); if (!DRIVE_CAN || !driveConnected()) return sendJSON(res, 503, { ok: false, error: "drive not connected" });
      const b = await jsonBody(req, res, 4000); if (!b) return;
      const type = /^video\/(mp4|webm)$/.test(String(b.type || "")) ? b.type : "video/webm";
      try { const url = await driveStartUpload(safeName(b.name), type, String(req.headers.origin || baseUrl(req))); return sendJSON(res, 200, { ok: true, url }); }
      catch (e) { return sendJSON(res, 502, { ok: false, error: String(e.message || e).slice(0, 120) }); }
    }
    if (p === "/api/drive/done" && req.method === "POST") {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      const b = await jsonBody(req, res, 200000); if (!b) return;
      const sid = String(b.sid || "").replace(/[^\w-]/g, "").slice(0, 40); if (!sid) return sendJSON(res, 400, { ok: false, error: "sid" });
      const marks = (Array.isArray(b.marks) ? b.marks : []).slice(0, 600).map((m) => ({ h: Math.round(+m.h) || 0, s: Math.max(0, +m.s || 0), e: Math.max(0, +m.e || 0), pot: Math.round((+m.pot || 0) * 10) / 10, n: String(m.n || "").slice(0, 80), star: !!m.star })).filter((m) => m.e > m.s);
      const rec = { sid, owner, coach: coachName(owner) || "", fileId: String(b.fileId || "").replace(/[^\w-]/g, "").slice(0, 80), link: String(b.link || "").slice(0, 300), name: safeName(b.name), type: /mp4/.test(b.type || "") ? "video/mp4" : "video/webm", size: Math.round(+b.size) || 0, dur: +b.dur || 0, marks, ts: Date.now(), room: String(b.room || "").slice(0, 12) };
      rec.base = baseUrl(req);
      const willHl = !!(rec.fileId && marks.length);
      // the full recording and the highlights stay in OUTPLAY's Drive only - they are never shared with students
      await rSet("outplay_rec:" + sid, JSON.stringify(rec));
      if (willHl) queueHighlights(sid);
      return sendJSON(res, 200, { ok: true, queued: willHl });
    }
    if (p === "/api/drive/highlights" && req.method === "POST") {
      const owner = LICENSED ? coachFromReq(req) : (isAdmin(req) ? "_open" : "_open");
      if (!owner && !isAdmin(req)) return sendJSON(res, 403, { ok: false, error: "coach only" });
      const b = await jsonBody(req, res, 2000); if (!b) return;
      const sid = String(b.sid || "").replace(/[^\w-]/g, "").slice(0, 40), raw = await rGet("outplay_rec:" + sid);
      if (!raw) return sendJSON(res, 404, { ok: false, error: "recording not found" });
      queueHighlights(sid, { minutes: Math.max(2, Math.min(8, +b.minutes || 5)) }); return sendJSON(res, 200, { ok: true, queued: true });
    }
    if (p === "/api/drive/status" && req.method === "GET") {
      const owner = LICENSED ? coachFromReq(req) : "_open"; if (!owner) return sendJSON(res, 403, { ok: false });
      const sid = String(new URL(req.url, "http://x").searchParams.get("sid") || "").replace(/[^\w-]/g, "").slice(0, 40), raw = await rGet("outplay_rec:" + sid);
      if (!raw) return sendJSON(res, 404, { ok: false }); const r = JSON.parse(raw);
      return sendJSON(res, 200, { ok: true, rec: { link: r.link, marks: (r.marks || []).length }, hl: r.hl || null, job: jobState[sid] || null });
    }
    /* ---- the animated hand (GIF) the coach's tab makes from the video's own frames: shown inside the summary mail ---- */
    if (p === "/api/session/gif" && req.method === "POST") {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      const b = await jsonBody(req, res, 900000); if (!b) return;
      const tok = String(b.tok || ""), n = Math.round(+b.n), data = String(b.data || "");
      if (!/^[a-f0-9]{16,40}$/.test(tok) || (n !== 0 && n !== 1) || !data || data.length > 820000 || !/^[A-Za-z0-9+/=]+$/.test(data)) return sendJSON(res, 400, { ok: false, error: "bad" });
      const buf = Buffer.from(data, "base64");
      if (buf.length < 32 || buf.length > 600000 || buf.toString("latin1", 0, 6) !== "GIF89a" || buf[buf.length - 1] !== 0x3b) return sendJSON(res, 400, { ok: false, error: "bad" });
      const raw = await rGet("outplay_sum:" + tok); let d = null; try { d = raw ? JSON.parse(raw) : null; } catch {}
      if (!d) return sendJSON(res, 404, { ok: false, error: "summary not found" });
      if (LICENSED && d.ck && d.ck !== owner) return sendJSON(res, 403, { ok: false, error: "not yours" });
      if (b.h != null && Array.isArray(d.key) && d.key[n] && String(d.key[n].h) !== String(b.h)) return sendJSON(res, 409, { ok: false, error: "hand changed" });
      await rSet("outplay_gif:" + tok + ":" + n, data);
      d.gif = Array.isArray(d.gif) ? d.gif : []; d.gif[n] = { size: buf.length, ts: Date.now(), h: d.key && d.key[n] ? d.key[n].h : null };
      await rSet("outplay_sum:" + tok, JSON.stringify(d));
      return sendJSON(res, 200, { ok: true });
    }
    if (p === "/api/session/video" && req.method === "POST") {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      const b = await jsonBody(req, res, 900000); if (!b) return;
      const tok = String(b.tok || ""), n = Math.round(+b.n), i = Math.round(+b.i), cnt = Math.round(+b.cnt), data = String(b.data || "");
      if (!/^[a-f0-9]{16,40}$/.test(tok) || (n !== 0 && n !== 1) || !(cnt >= 1 && cnt <= 40) || !(i >= 0 && i < cnt) || !data || !/^[A-Za-z0-9+/=]+$/.test(data)) return sendJSON(res, 400, { ok: false, error: "bad" });
      const raw = await rGet("outplay_sum:" + tok); let d = null; try { d = raw ? JSON.parse(raw) : null; } catch {}
      if (!d) return sendJSON(res, 404, { ok: false, error: "summary not found" });
      if (LICENSED && d.ck && d.ck !== owner) return sendJSON(res, 403, { ok: false, error: "not yours" });
      // the video of a hand the coach has since swapped out is not kept
      if (b.h != null && Array.isArray(d.key) && d.key[n] && String(d.key[n].h) !== String(b.h)) return sendJSON(res, 409, { ok: false, error: "hand changed" });
      await rSet("outplay_vid:" + tok + ":" + n + ":" + i, data);
      if (i === cnt - 1) {
        d.vid = Array.isArray(d.vid) ? d.vid : []; d.vid[n] = { cnt, type: b.type === "video/webm" ? "video/webm" : "video/mp4", size: Math.round(+b.size) || 0, ts: Date.now() };
        await rSet("outplay_sum:" + tok, JSON.stringify(d)); sumVids(tok, d);
        const need = Math.min(2, (d.key || []).length || 2);
        if (!d.mailed && d.vid.filter(Boolean).length >= need) scheduleMail("sum:" + tok, [tok], d.base || baseUrl(req), Math.max(5000, (+d.ts || 0) + PICK_MS - Date.now()));
      }
      return sendJSON(res, 200, { ok: true });
    }
    /* ---- the coach swaps one of a student's 2 key hands: the page shows the new hand, the old video is dropped,
       the coach's tab makes the new one, and a mail that did not leave yet waits for it ---- */
    if (p === "/api/session/keyhand" && req.method === "POST") {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      const b = await jsonBody(req, res, 300000); if (!b) return;
      const tok = String(b.tok || ""), n = Math.round(+b.n), h = keyClean(b.hand);
      if (!/^[a-f0-9]{16,40}$/.test(tok) || (n !== 0 && n !== 1) || !h || !Array.isArray(h.fr) || !h.fr.length || h.fr.length > 400 || h.h == null) return sendJSON(res, 400, { ok: false, error: "bad" });
      const raw = await rGet("outplay_sum:" + tok); let d = null; try { d = raw ? JSON.parse(raw) : null; } catch {}
      if (!d) return sendJSON(res, 404, { ok: false, error: "הסיכום לא נמצא" });
      if (LICENSED && d.ck && d.ck !== owner) return sendJSON(res, 403, { ok: false, error: "not yours" });
      d.key = Array.isArray(d.key) ? d.key.slice(0, 2) : [];
      if (n > d.key.length) return sendJSON(res, 400, { ok: false, error: "bad" });
      h.why = "coach"; d.key[n] = h;
      if (Array.isArray(d.vid) && d.vid[n]) d.vid[n] = null;
      if (Array.isArray(d.gif) && d.gif[n]) d.gif[n] = null;
      await rSet("outplay_sum:" + tok, JSON.stringify(d)); sumVids(tok, d);
      if (!d.mailed) scheduleMail("sum:" + tok, [tok], d.base || baseUrl(req), 25 * 60000);
      return sendJSON(res, 200, { ok: true, mailed: !!d.mailed });
    }
    if (p === "/api/session/meta" && req.method === "POST") {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      const b = await jsonBody(req, res, 20000); if (!b) return;
      const sid = String(b.sid || "").slice(0, 40), topic = topicIn(b), pm = b.players && typeof b.players === "object" ? b.players : {};
      let n = 0, ck0 = null, ts0 = 0; const sat = [];
      for (const pl of Object.values(PLAYERS)) {
        const rec = (pl.summaries || []).find((x) => x.id === sid + ":" + pl.user); if (!rec) continue;
        if (LICENSED && rec.ck && rec.ck !== owner) continue;
        const m = pm[pl.user] || {};
        if (m.level === "basic" || m.level === "adv") pl.level = m.level;
        if (typeof m.quiz === "number" && m.quiz >= 0 && m.quiz <= 34) pl.quiz = Math.round(m.quiz);
        const raw = await rGet("outplay_sum:" + rec.tok); let d = null; try { d = raw ? JSON.parse(raw) : null; } catch {}
        if (!d) continue;
        d.topic = topic; delete d.lesson; d.level = pl.level || null; d.quiz = pl.quiz == null ? null : pl.quiz; d.sessions = (pl.summaries || []).length;
        rec.topic = topic || undefined; sat.push("p:" + pl.user); if (ck0 === null) { ck0 = rec.ck || ""; ts0 = rec.ts || Date.now(); }
        await rSet("outplay_sum:" + rec.tok, JSON.stringify(d)); n++;
      }
      playersSaveSoon();
      let hw = null;
      if (n) { try { hw = lab.sessionHw({ sid, topic, by: ck0 || "", byName: ck0 ? coachName(ck0) : "", title: "האימון מ-" + new Intl.DateTimeFormat("he-IL", { timeZone: "Asia/Jerusalem", day: "numeric", month: "numeric" }).format(new Date(ts0)), players: sat }); } catch (e) { console.error("session homework", e.message); } }
      return sendJSON(res, 200, { ok: true, updated: n, hw: hw && hw.length ? { topic, title: LESSONS[topic] ? LESSONS[topic].t : "", n: hw.reduce((a, x) => a + x.to, 0) } : null });
    }
    if (p === "/api/session/email" && req.method === "POST") {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      if (limited(req, "sumemail", 40, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי בקשות, נסו שוב בעוד דקה" });
      const b = await jsonBody(req, res, 20000); if (!b) return;
      if (!MAIL_ON) return sendJSON(res, 200, { ok: false, error: "שליחה במייל לא זמינה כרגע" });
      const sid = String(b.sid || "").slice(0, 40), want = Array.isArray(b.users) ? b.users.map(String) : null, results = [];
      for (const pl of Object.values(PLAYERS)) {
        if (want && !want.includes(pl.user)) continue;
        const rec = (pl.summaries || []).find((x) => x.id === sid + ":" + pl.user); if (!rec) continue;
        if (LICENSED && rec.ck && rec.ck !== owner) continue;
        if (!pl.google) { results.push({ user: pl.user, ok: false, error: "אין מייל לחשבון" }); continue; }
        const base = baseUrl(req), key = "sum:" + rec.tok, r = (await sendSummaryMails([rec.tok], base, !!b.force))[0] || { ok: false, error: "הסיכום לא נמצא" };
        // it could not leave now: it goes out by itself (a summary the student already has is only sent again by hand)
        let kept = false;
        if (!r.ok && r.user && r.why !== "to") { const raw = await rGet("outplay_sum:" + rec.tok); let d = null; try { d = raw ? JSON.parse(raw) : null; } catch {} if (d && !d.mailed) { scheduleMail(key, [rec.tok], base, r.held ? MQ.waitMs() : MAIL_RETRY_MS, 0, !!r.held); kept = !!mailTimers[key]; } }
        results.push({ user: pl.user, name: pl.name, ok: !!r.ok, skipped: r.skipped || undefined, kept: kept || undefined, error: r.ok ? null : r.error || null });
      }
      return sendJSON(res, 200, { ok: true, results });
    }
    if (p === "/api/stats/get" || p === "/api/stats/put") {
      const owner = LICENSED ? coachFromReq(req) : "_open";
      if (!owner) return sendJSON(res, 403, { ok: false, error: "coach only" });
      const d = await statsLoad(owner);
      if (p === "/api/stats/get") {
        const q2 = new URL(req.url, "http://x").searchParams, sid = String(q2.get("exclude") || "");
        const out = statsMerge(d, sid);
        try { const um = JSON.parse(q2.get("uids") || "{}"); for (const [nm, uid] of Object.entries(um)) { const m2 = /^p:(.+)$/.exec(String(uid)); if (m2 && PLAYERS[m2[1]]) out[String(nm).trim().toLowerCase()] = statsPersonal(PLAYERS[m2[1]], sid); } } catch {}
        return sendJSON(res, 200, { ok: true, stats: out });
      }
      const b = await jsonBody(req, res, 400000); if (!b) return;
      const sid = String(b.sid || "").slice(0, 40); if (!sid || typeof b.stats !== "object") return sendJSON(res, 400, { ok: false });
      const clean = {}; let cnt = 0;
      for (const [nm, st] of Object.entries(b.stats)) { if (++cnt > 60) break; const o = {}; for (const [k, v] of Object.entries(st || {})) if (typeof v === "number" && isFinite(v) && /^[a-zA-Z0-9]{1,16}$/.test(k)) o[k] = v; clean[String(nm).slice(0, 40)] = o; }
      d.sessions[sid] = { stats: clean, ts: Date.now() }; statsFold(d); statsSaveSoon(owner);
      if (b.uids && typeof b.uids === "object") {
        let ch = false;
        for (const [nm, uid] of Object.entries(b.uids)) {
          const m2 = /^p:(.+)$/.exec(String(uid)), pl = m2 && PLAYERS[m2[1]], st = clean[String(nm).slice(0, 40)];
          if (!pl || !st) continue;
          pl.stats = pl.stats || { base: {}, sessions: {} }; pl.stats.sessions[sid] = { stats: st, ts: Date.now() };
          const ids = Object.keys(pl.stats.sessions).sort((x, y) => pl.stats.sessions[x].ts - pl.stats.sessions[y].ts);
          while (ids.length > 40) { const o = ids.shift(); statAdd(pl.stats.base, pl.stats.sessions[o].stats || {}); delete pl.stats.sessions[o]; }
          ch = true;
        }
        if (ch) playersSaveSoon();
      }
      return sendJSON(res, 200, { ok: true });
    }

    if (p === "/api/kv/get" && req.method === "GET") {
      const key = url.searchParams.get("key") || "";
      if (!key || key.length > 200) return sendJSON(res, 400, { ok: false, error: "bad key" });
      const deny = keyPolicy("GET", key, req); if (deny) return sendJSON(res, deny[0], { ok: false, error: deny[1] });
      const since = url.searchParams.get("since"), wait = Math.min(25000, +url.searchParams.get("wait") || 0);
      const sm = url.searchParams.get("live") ? /^room_([A-Z0-9]{4,8})_state_s(\d{1,2})$/.exec(key) : null, still = () => String(kvVer.get(key) || 0) === since;
      if (!sm) { if (since !== null && wait > 0 && still()) await kvWaitFor(key, wait); return sendJSON(res, 200, { ok: true, value: store.has(key) ? store.get(key) : null, ver: kvVer.get(key) || 0 }); }
      let end = roomEnd(sm[1], +sm[2]);
      for (let left = since !== null ? wait : 0; left > 0 && !end && still(); left -= 5000) { await kvWaitFor(key, Math.min(left, 5000)); end = roomEnd(sm[1], +sm[2]); if (still() && hostAway(rooms.get(sm[1]))) break; }
      return sendJSON(res, 200, Object.assign({ ok: true, value: store.has(key) ? store.get(key) : null, ver: kvVer.get(key) || 0 }, end ? { end } : hostAway(rooms.get(sm[1])) ? { away: true } : {}));
    }

    if (p === "/api/kv/set" && req.method === "POST") {
      const body = await jsonBody(req, res); if (!body) return;
      const { key, value } = body;
      if (!key || typeof key !== "string" || key.length > 200) return sendJSON(res, 400, { ok: false, error: "bad key" });
      const big = /_hist_(s\d+|full)$/.test(key);
      if (typeof value !== "string" || value.length > (big ? 2_500_000 : /^diag_/.test(key) ? 64 : 500_000)) return sendJSON(res, 400, { ok: false, error: "bad value" });
      if (/^room_/.test(key) ? false : !/^diag_\d{10,16}$/.test(key)) return sendJSON(res, 400, { ok: false, error: "bad key" });
      if (limited(req, "kvw:" + key.slice(0, 13), 1200, 60000)) return sendJSON(res, 429, { ok: false, error: "rate limit" });
      if (overBudget(key, value.length)) return sendJSON(res, 507, { ok: false, error: "store full" });
      const m = /^room_([A-Z0-9]{4,8})_meta$/.exec(key);
      let outVal = value;
      const exRoom = m ? rooms.get(m[1]) : null;
      const coachNow = LICENSED && m ? coachFromReq(req) : null;
      const ownAcct = coachNow && coachNow.startsWith("u:") ? ACCTS[coachNow.slice(2)] : null;
      const replacing = !!(m && exRoom && ownAcct && ownAcct.roomCode === m[1] && exRoom.coach === coachNow && !tokEq(String(req.headers["x-host-token"] || ""), exRoom.hostToken));
      if (m && (!exRoom || replacing)) {
        // room creation (or the coach re-opening their own permanent room)
        let coach = null;
        if (LICENSED) {
          coach = coachNow;
          if (!coach) return sendJSON(res, 403, { ok: false, error: "נדרש קוד מאמן תקף ליצירת חדר" });
          if (ownAcct && ownAcct.perms && ownAcct.perms.host === false) return sendJSON(res, 403, { ok: false, error: "אין לחשבון הרשאה לארח חדרים" });
          const taken = Object.values(ACCTS).some((a) => a.roomCode === m[1] && "u:" + a.user !== coach);
          if (taken) return sendJSON(res, 409, { ok: false, error: "הקוד שייך למאמן אחר" });
          let active = 0; for (const r of rooms.values()) if (r.coach === coach && r !== exRoom) active++;
          if (active >= coachMaxRooms(coach)) return sendJSON(res, 429, { ok: false, error: "הגעת למספר החדרים המקסימלי הפעיל" });
        }
        const ht = String(req.headers["x-host-token"] || "");
        if (ht.length < 16) return sendJSON(res, 400, { ok: false, error: "missing host token" });
        if (replacing) { for (const k of [...store.keys()]) if (k.startsWith(`room_${m[1]}_`)) { store.delete(k); createdAt.delete(k); kvBump(k); } }
        try { const mo = JSON.parse(value); const id = identOf(req); mo.uids = Array.from({ length: mo.n || 0 }, () => null); mo.avs = Array.from({ length: mo.n || 0 }, () => null); if (id) { mo.uids[0] = id.uid; mo.avs[0] = avatarId(id); } mo.permanent = !!(ownAcct && ownAcct.roomCode === m[1]); outVal = JSON.stringify(mo); } catch {}
        rooms.set(m[1], { hostToken: ht, coach, seatTokens: [], reqs: {}, created: Date.now(), touched: Date.now() });
      } else {
        const deny = keyPolicy("SET", key, req); if (deny) return sendJSON(res, deny[0], { ok: false, error: deny[1] });
        // seats / accounts / avatars are owned by the server: a host write never clobbers a concurrent claim
        if (m && exRoom && store.has(key)) { try { const cur = JSON.parse(store.get(key)), mo = JSON.parse(value); if (Array.isArray(cur.seats)) { const h0 = mo.seats && mo.seats[0]; mo.seats = cur.seats.slice(); if (h0) mo.seats[0] = h0; mo.uids = cur.uids || mo.uids; mo.avs = cur.avs || mo.avs; outVal = JSON.stringify(mo); } } catch {} }
      }
      // names shown at the table: the host's own seat and any name in the room state go through the same cleaning as a claimed seat
      if (m) { try { const mo = JSON.parse(outVal); if (Array.isArray(mo.seats)) { mo.seats = mo.seats.map((x) => (typeof x === "string" ? cleanName(x).slice(0, 40) : x === null ? null : null)); outVal = JSON.stringify(mo); } } catch {} }
      { const c = (/^room_([A-Z0-9]{4,8})_/.exec(key) || [])[1], rm = c && rooms.get(c); if (rm) { rm.touched = Date.now(); hostSeen(c, rm); } } // only the coach's page writes here
      store.set(key, outVal); createdAt.set(key, Date.now()); kvBump(key);
      if (m) { try { const mo = JSON.parse(outVal); if (mo.ended) for (let k = 0; k < (mo.n || 0); k++) if (kvWait.has(`room_${m[1]}_state_s${k}`)) kvBump(`room_${m[1]}_state_s${k}`); } catch {} } // the room was closed: its players are told now
      return sendJSON(res, 200, { ok: true });
    }


    if (p === "/api/kv/append" && req.method === "POST") {
      const body = await jsonBody(req, res); if (!body) return;
      const { key, item } = body;
      if (!key || typeof key !== "string" || key.length > 200) return sendJSON(res, 400, { ok: false, error: "bad key" });
      if (item === undefined) return sendJSON(res, 400, { ok: false, error: "missing item" });
      const deny = keyPolicy("APPEND", key, req, item && item.seat); if (deny) return sendJSON(res, deny[0], { ok: false, error: deny[1] });
      let arr = [];
      const existing = store.has(key) ? store.get(key) : null;
      if (existing) { try { arr = JSON.parse(existing); if (!Array.isArray(arr)) arr = []; } catch { arr = []; } }
      if (arr.length > 200) arr = arr.slice(-100);
      arr.push(item); seenId(item);
      const s = JSON.stringify(arr);
      if (s.length > 500_000) return sendJSON(res, 400, { ok: false, error: "queue too large" });
      if (limited(req, "kvw:" + key.slice(0, 13), 1200, 60000)) return sendJSON(res, 429, { ok: false, error: "rate limit" });
      if (overBudget(key, s.length)) return sendJSON(res, 507, { ok: false, error: "store full" });
      store.set(key, s); createdAt.set(key, Date.now()); kvBump(key);
      return sendJSON(res, 200, { ok: true });
    }

    // atomic read-and-clear of a queue (host only) - no action can be lost between read and clear
    if (p === "/api/kv/drain" && req.method === "POST") {
      const body = await jsonBody(req, res); if (!body) return;
      const key = body.key;
      if (!key || typeof key !== "string" || !/_queue$/.test(key)) return sendJSON(res, 400, { ok: false, error: "bad key" });
      const deny = keyPolicy("DRAIN", key, req); if (deny) return sendJSON(res, deny[0], { ok: false, error: deny[1] });
      let arr = []; try { arr = JSON.parse(store.get(key) || "[]"); } catch {}
      const dw = Math.min(5000, +body.wait || 0), hc = (/^room_([A-Z0-9]{4,8})_/.exec(key) || [])[1], hr = rooms.get(hc); if (hr) hostSeen(hc, hr);
      if (!arr.length && dw > 0) { await kvWaitFor(key, dw); try { arr = JSON.parse(store.get(key) || "[]"); } catch {} }
      store.set(key, "[]"); snapMark(key); kvLocal.add(key); if (Array.isArray(arr)) arr.forEach(seenId);
      return sendJSON(res, 200, { ok: true, items: Array.isArray(arr) ? arr : [] });
    }

    /* ---- seats ---- */
    if (p === "/api/kv/claim-seat" && req.method === "POST") {
      const body = await jsonBody(req, res); if (!body) return;
      const { key } = body; let name = body.name;
      const m = /^room_([A-Z0-9]{4,8})_meta$/.exec(String(key || ""));
      if (!m) return sendJSON(res, 400, { ok: false, error: "bad key" });
      const id = identOf(req);
      if ((typeof name !== "string" || !name.trim()) && id) name = id.name;
      if (typeof name === "string") name = cleanName(name);
      if (typeof name !== "string" || !name || name.length > 40) return sendJSON(res, 400, { ok: false, error: "bad name" });
      const room = rooms.get(m[1]), raw = store.get(key);
      if (!room || !raw) return sendJSON(res, 404, { ok: false, error: "room not found" });
      let meta; try { meta = JSON.parse(raw); } catch { return sendJSON(res, 500, { ok: false, error: "corrupt room state" }); }
      if (meta.ended) return sendJSON(res, 200, { ok: true, seat: -1, reason: "ended" });
      meta.uids = meta.uids || []; meta.avs = meta.avs || [];
      if ((meta.requireAccount || GOOGLE_ONLY) && !id) return sendJSON(res, 200, { ok: true, seat: -1, reason: "needaccount" });
      room.touched = Date.now();
      const save = () => { const s2 = JSON.stringify(meta); store.set(key, s2); createdAt.set(key, Date.now()); kvBump(key); return s2; };
      // the same account sitting here already (any device, any time) -> straight back in
      if (id) {
        const mine = meta.uids.findIndex((u, i) => i > 0 && u === id.uid && meta.seats[i]);
        if (mine > 0) { room.seatTokens[mine] = newToken(); return sendJSON(res, 200, { ok: true, seat: mine, token: room.seatTokens[mine], value: JSON.stringify(meta), back: true, name: meta.seats[mine] }); }
        if (meta.uids[0] === id.uid) return sendJSON(res, 200, { ok: true, seat: -1, reason: "host" });
      }
      { const why = booking.seatGate(m[1], id); if (why) return sendJSON(res, 200, { ok: true, seat: -1, reason: why }); }
      const nm = name.trim();
      if (meta.seats.some((s) => s && s.toLowerCase() === nm.toLowerCase())) return sendJSON(res, 200, { ok: true, seat: -1, reason: "exists" });
      const seat = meta.seats.findIndex((s, i) => i > 0 && s === null);
      if (seat < 0) return sendJSON(res, 200, { ok: true, seat: -1, reason: "full" });
      meta.seats[seat] = nm; meta.uids[seat] = id ? id.uid : null; meta.avs[seat] = id ? avatarId(id) : null;
      if (meta.started) { meta.late = meta.late || []; if (!meta.late.includes(seat)) meta.late.push(seat); }
      room.seatTokens[seat] = newToken();
      return sendJSON(res, 200, { ok: true, seat, token: room.seatTokens[seat], value: save(), late: !!meta.started });
    }

    // host frees a seat (player left / was removed) so the same person or a new one can sit again
    /* table chat + emoji reactions (OUTPLAY Pro). Server stamps seat and name, so nobody can post as someone else. */
    if (p === "/api/room/chat" && req.method === "POST") {
      const body = await jsonBody(req, res, 4000); if (!body) return;
      const code = String(body.code || "").toUpperCase();
      const room = rooms.get(code); if (!room) return sendJSON(res, 404, { ok: false, error: "room not found" });
      const me = who(req, room); if (!me.role) return sendJSON(res, 403, { ok: false, error: "not in room" });
      const seat = me.role === "host" ? 0 : me.seat;
      const kind = body.kind === "react" ? "react" : "msg";
      const text = String(body.text || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, kind === "react" ? 8 : 200);
      if (!text) return sendJSON(res, 400, { ok: false, error: "empty" });
      const now = Date.now(); room.chatAt = room.chatAt || {};
      if (now - (room.chatAt[seat] || 0) < 700) return sendJSON(res, 429, { ok: false, error: "לאט יותר" });
      room.chatAt[seat] = now;
      let name = "";
      try { const meta = JSON.parse(store.get(`room_${code}_meta`) || "{}"); name = String((meta.seats || [])[seat] || ""); } catch (e) {}
      const key = `room_${code}_chat`;
      let arr = []; try { arr = JSON.parse(store.get(key) || "[]"); } catch (e) {}
      arr.push({ id: now + "_" + seat, seat, name: name.slice(0, 40), kind, text, ts: now, host: me.role === "host" });
      if (arr.length > 80) arr = arr.slice(-60);
      store.set(key, JSON.stringify(arr)); createdAt.set(key, now); kvBump(key); room.touched = now;
      return sendJSON(res, 200, { ok: true });
    }
    if (p === "/api/room/seatfree" && req.method === "POST") {
      const b = await jsonBody(req, res, 2000); if (!b) return;
      const code = String(b.code || "").toUpperCase(), room = rooms.get(code);
      if (!room || who(req, room).role !== "host") return sendJSON(res, 403, { ok: false, error: "host only" });
      const key = `room_${code}_meta`; let meta; try { meta = JSON.parse(store.get(key)); } catch { return sendJSON(res, 404, { ok: false }); }
      const seat = +b.seat; if (!Number.isInteger(seat) || seat < 1 || seat >= meta.seats.length) return sendJSON(res, 400, { ok: false });
      seatFreed.add(code + ":" + seat); meta.seats[seat] = null; if (meta.uids) meta.uids[seat] = null; if (meta.avs) meta.avs[seat] = null; if (meta.late) meta.late = meta.late.filter((x) => x !== seat);
      room.seatTokens[seat] = newToken(); store.set(key, JSON.stringify(meta)); kvBump(key);
      return sendJSON(res, 200, { ok: true });
    }
    // host marks late joiners as seated (applied at the start of a hand)
    if (p === "/api/room/lateack" && req.method === "POST") {
      const b = await jsonBody(req, res, 2000); if (!b) return;
      const code = String(b.code || "").toUpperCase(), room = rooms.get(code);
      if (!room || who(req, room).role !== "host") return sendJSON(res, 403, { ok: false, error: "host only" });
      const key = `room_${code}_meta`; let meta; try { meta = JSON.parse(store.get(key)); } catch { return sendJSON(res, 404, { ok: false }); }
      meta.late = (meta.late || []).filter((x) => !(b.seats || []).includes(x)); store.set(key, JSON.stringify(meta)); kvBump(key);
      return sendJSON(res, 200, { ok: true });
    }

    // Coming back after refresh / dropped connection. Same device (valid token) -> straight in.
    // Otherwise the coach has to approve before the seat is handed over.
    if (p === "/api/room/rejoin" && req.method === "POST") {
      if (limited(req, "rejoin", 20, 60000)) return sendJSON(res, 429, { ok: false, error: "יותר מדי ניסיונות" });
      const b = await jsonBody(req, res, 4000); if (!b) return;
      const code = String(b.code || "").toUpperCase(), nm = String(b.name || "").trim().toLowerCase();
      const room = rooms.get(code), raw = store.get(`room_${code}_meta`);
      if (!room || !raw) return sendJSON(res, 404, { ok: false, error: "room not found" });
      const meta = JSON.parse(raw); if (meta.ended) return sendJSON(res, 200, { ok: false, error: "החדר נסגר" });
      const seat = meta.seats.findIndex((s) => s && s.trim().toLowerCase() === nm);
      if (seat < 0) return sendJSON(res, 404, { ok: false, error: "לא נמצא שחקן בשם הזה בחדר" });
      if (seat === 0) return sendJSON(res, 403, { ok: false, error: "מושב המארח אפשרי רק מהמכשיר של המאמן" });
      if (tokEq(String(b.token || ""), room.seatTokens[seat])) return sendJSON(res, 200, { ok: true, seat, token: room.seatTokens[seat], name: meta.seats[seat], value: JSON.stringify(meta) });
      const old = room.reqs[seat];
      if (old && old.status === "pending" && Date.now() - old.ts < 300000) return sendJSON(res, 200, { ok: true, pending: true, reqId: old.id });
      const id = newToken().slice(0, 10);
      room.reqs[seat] = { id, seat, name: meta.seats[seat], ts: Date.now(), status: "pending" };
      return sendJSON(res, 200, { ok: true, pending: true, reqId: id });
    }
    if (p === "/api/room/rejoin-status" && req.method === "GET") {
      const code = String(url.searchParams.get("code") || "").toUpperCase(), id = url.searchParams.get("req");
      const room = rooms.get(code); if (!room) return sendJSON(res, 404, { ok: false, error: "room not found" });
      const r = Object.values(room.reqs).find((x) => x.id === id);
      if (!r) return sendJSON(res, 200, { ok: true, status: "none" });
      if (r.status === "approved" && !r.delivered) {
        r.delivered = true; room.seatTokens[r.seat] = newToken(); // old device loses the seat
        return sendJSON(res, 200, { ok: true, status: "approved", seat: r.seat, token: room.seatTokens[r.seat], name: r.name });
      }
      return sendJSON(res, 200, { ok: true, status: r.delivered ? "used" : (Date.now() - r.ts > 300000 && r.status === "pending" ? "expired" : r.status) });
    }
    if (p === "/api/room/requests" && req.method === "GET") {
      const code = String(url.searchParams.get("code") || "").toUpperCase(), room = rooms.get(code);
      if (!room || who(req, room).role !== "host") return sendJSON(res, 403, { ok: false, error: "host only" });
      const list = Object.values(room.reqs).filter((r) => r.status === "pending" && Date.now() - r.ts < 300000).map((r) => ({ id: r.id, seat: r.seat, name: r.name }));
      return sendJSON(res, 200, { ok: true, list });
    }
    if (p === "/api/room/decide" && req.method === "POST") {
      const b = await jsonBody(req, res, 2000); if (!b) return;
      const code = String(b.code || "").toUpperCase(), room = rooms.get(code);
      if (!room || who(req, room).role !== "host") return sendJSON(res, 403, { ok: false, error: "host only" });
      const r = Object.values(room.reqs).find((x) => x.id === b.id);
      if (!r || r.status !== "pending") return sendJSON(res, 404, { ok: false, error: "no such request" });
      r.status = b.approve ? "approved" : "denied";
      return sendJSON(res, 200, { ok: true });
    }
    // coach removes a player's access (e.g. kicked / lost device)
    if (p === "/api/room/revoke" && req.method === "POST") {
      const b = await jsonBody(req, res, 2000); if (!b) return;
      const code = String(b.code || "").toUpperCase(), room = rooms.get(code);
      if (!room || who(req, room).role !== "host") return sendJSON(res, 403, { ok: false, error: "host only" });
      if (Number.isInteger(b.seat) && b.seat > 0) room.seatTokens[b.seat] = newToken();
      return sendJSON(res, 200, { ok: true });
    }

    /* ---- table video: a token only for someone seated in the room (host or a claimed seat) ---- */
    if (p === "/api/room/video" && req.method === "POST") {
      const b = await jsonBody(req, res, 1000); if (!b) return;
      if (!VIDEO_ON) return sendJSON(res, 503, { ok: false, off: true, error: "וידאו לא מופעל בשרת" });
      const code = String(b.code || "").toUpperCase(), room = rooms.get(code);
      if (!room) return sendJSON(res, 404, { ok: false, error: "room not found" });
      const me = who(req, room); if (!me.role) return sendJSON(res, 403, { ok: false, error: "not in room" });
      const seat = me.role === "host" ? 0 : me.seat;
      let name = ""; try { name = String((JSON.parse(store.get(`room_${code}_meta`) || "{}").seats || [])[seat] || ""); } catch (e) {}
      return sendJSON(res, 200, { ok: true, url: LIVEKIT_URL, token: lkToken("s" + seat, cleanName(name).slice(0, 40), "op_" + code), seat });
    }
    if (p === "/vendor/livekit-client.js" && LK_JS) {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" });
      return res.end(LK_JS);
    }

    /* ---- app ---- */
    if (p !== "/" && p !== "/index.html") { res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); res.end(NOT_FOUND()); return; }
    if (!hasAccess(req)) { res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); res.end(GATE("", joinOf(req))); return; }
    sendPage(req, res, INDEX_HTML, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN" });
  } catch (e) {
    try { logErr("server", (e && e.message) || e, req.method + " " + String(req.url || "").split("?")[0].slice(0, 80)); } catch {}
    sendJSON(res, 500, { ok: false, error: String((e && e.message) || e) });
  }
});

Promise.all([READY, CFG_READY, booking.ready, lab.ready().catch(() => {})]).then(() => snapRestore()).finally(() => server.listen(PORT, () => { mailqRestore(); MQ.start(lostWelcomes).catch((e) => console.error("mail queue", e.message)); buysFix(); levelsFix(); console.log((MAIL_ON ? "mail: sending as " + MAIL_NAME + " <" + MAIL_ADDR + ">, replies to " + MAIL_REPLY + "\n" : "mail: not configured\n") + "OUTPLAY server listening on " + PORT + (LICENSED ? " (licensed mode, " + COACHES.size + " coach codes" + (ACCOUNTS_ON ? ", accounts " + (UP_URL ? "upstash" : "file") : "") + ")" : " (open mode)")); }));
