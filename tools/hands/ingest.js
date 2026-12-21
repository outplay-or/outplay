// OUTPLAY hands data store: GG hand histories -> aggregated stats (no names, no hand ids, no cards).
// usage: node tools/hands/ingest.js [raw dir] [out file]
//   raw dir (default $OUTPLAY_HANDS or ../outplay-hands, outside the repo): <raw>/<player>/<mtt|cash>/**/*.txt or *.zip
//   out file (default data/hands-stats.json)
// "Hero" in each file is the player of that folder. Everyone else at the table is counted as "field" for that game type.
// The repo is public: raw files never go in it. Only the aggregated counts below are written.
// Re-run after dropping new files: the whole store is rebuilt, hands seen twice (same hand id, same player) count once.
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const RAW = path.resolve(process.argv[2] || process.env.OUTPLAY_HANDS || path.join(__dirname, "..", "..", "..", "outplay-hands"));
const OUT = path.resolve(process.argv[3] || path.join(__dirname, "..", "..", "data", "hands-stats.json"));

const num = (s) => +String(s).replace(/[$,]/g, "");
const files = (d) => { const o = []; if (!fs.existsSync(d)) return o; for (const f of fs.readdirSync(d)) { const p = path.join(d, f), st = fs.statSync(p); if (st.isDirectory()) o.push(...files(p)); else if (/\.(txt|zip)$/i.test(f)) o.push(p); } return o; };
const readAll = (f) => {
  if (!/\.zip$/i.test(f)) return [fs.readFileSync(f, "utf8")];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "op-hz-"));
  try { cp.execFileSync("unzip", ["-qq", "-o", f, "-d", tmp]); } catch (e) { console.warn("unzip failed:", path.basename(f)); return []; }
  return files(tmp).filter((x) => /\.txt$/i.test(x)).map((x) => fs.readFileSync(x, "utf8"));
};

// one hand -> {id, game, bb, players:[{name, pos, stackBB}], pre:[{p, t, to}], flop:[...], flopSeen:[names]}
function parse(blk, game) {
  const L = blk.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const m = L[0].match(/^Poker Hand #(\S+):/); if (!m) return null;
  let bb = null;
  const lv = L[0].match(/Level\s*\d+\s*\(([\d,.]+)\/([\d,.]+)/); if (lv) bb = num(lv[2]);
  const cg = L[0].match(/\(\$?([\d.,]+)\/\$?([\d.,]+)\)/); if (!bb && cg) bb = num(cg[2]);
  const bt = (L[1] || "").match(/Seat #(\d+) is the button/); if (!bt || !bb) return null;
  const btn = +bt[1], seats = [];
  let i = 2;
  for (; i < L.length && !L[i].startsWith("*** HOLE"); i++) {
    const s = L[i].match(/^Seat (\d+): (.+?) \(\$?([\d,.]+) in chips/); if (s) seats.push({ seat: +s[1], name: s[2], stack: num(s[3]) });
    const sb = L[i].match(/^(.+?): posts small blind/); if (sb) seats.sbName = sb[1];
    const b2 = L[i].match(/^(.+?): posts big blind/); if (b2) seats.bbName = b2[1];
  }
  if (seats.length < 2) return null;
  // seat order clockwise from the seat after the button
  const ord = seats.slice().sort((a, b) => a.seat - b.seat), bi = ord.findIndex((x) => x.seat === btn);
  const rot = bi < 0 ? ord : ord.slice(bi + 1).concat(ord.slice(0, bi + 1)); // ... ends with the button
  const pos = {};
  if (rot.length === 2) { pos[rot[1].name] = "SB"; pos[rot[0].name] = "BB"; }
  else {
    pos[rot[0].name] = "SB"; pos[rot[1].name] = "BB";
    const rest = rot.slice(2), cats = ["BTN", "CO", "HJ"];
    rest.slice().reverse().forEach((x, k) => { pos[x.name] = cats[k] || "EP"; });
  }
  if (seats.sbName && pos[seats.sbName] !== "SB" && rot.length > 2) return null; // dead blinds / odd seating: skip
  const H = { id: m[1], game, bb, players: seats.map((x) => ({ name: x.name, pos: pos[x.name], stackBB: x.stack / bb })), pre: [], flop: [], flopSeen: new Set() };
  let st = null;
  for (; i < L.length; i++) {
    const ln = L[i];
    if (ln.startsWith("*** HOLE")) { st = "pre"; continue; }
    const sm = ln.match(/^\*\*\* (FLOP|TURN|RIVER|SHOWDOWN|SUMMARY)/); if (sm) { st = sm[1] === "FLOP" ? "flop" : "end"; continue; }
    if (st !== "pre" && st !== "flop") continue;
    const a = ln.match(/^(.+?): (folds|checks|calls|bets|raises)(?: \$?([\d,.]+))?(?: to \$?([\d,.]+))?/); if (!a) continue;
    const t = { folds: "f", checks: "x", calls: "c", bets: "b", raises: "r" }[a[2]];
    (st === "pre" ? H.pre : H.flop).push({ p: a[1], t, to: a[4] ? num(a[4]) / bb : a[3] ? num(a[3]) / bb : 0 });
    if (st === "flop") H.flopSeen.add(a[1]);
  }
  return H;
}

const depth = (game, s) => (game === "cash" ? (s < 60 ? "<60" : s <= 150 ? "60-150" : "150+") : s < 15 ? "<15" : s < 25 ? "15-25" : s < 40 ? "25-40" : "40+");
const rows = {};
const inc = (who, game, dp, stat, key, field) => { const k = [who, game, dp, stat, key].join("|"); const r = (rows[k] = rows[k] || { n: 0 }); r.n++; if (field) r[field] = (r[field] || 0) + 1; };

function count(H, heroLabel) {
  const P = {}; H.players.forEach((x) => (P[x.name] = x));
  const who = (n) => (n === "Hero" ? heroLabel : "field");
  const dp = (n) => depth(H.game, P[n] ? P[n].stackBB : 0);
  const g = H.game;
  // hand-level VPIP / PFR
  const vp = new Set(), pf = new Set();
  H.pre.forEach((a) => { if (a.t === "c" || a.t === "r") vp.add(a.p); if (a.t === "r") pf.add(a.p); });
  H.players.forEach((x) => { if (!x.pos) return; inc(who(x.name), g, dp(x.name), "hand", "ALL", vp.has(x.name) ? "vpip" : null); if (pf.has(x.name)) inc(who(x.name), g, dp(x.name), "pfr", "ALL", "y"); });
  // preflop decisions
  let raises = [], limps = 0, coldAfterOpen = 0; const acted = new Set();
  for (const a of H.pre) {
    const me = P[a.p]; if (!me || !me.pos) continue;
    const first = !acted.has(a.p); acted.add(a.p);
    const res = a.t === "r" ? "r" : a.t === "c" ? "c" : a.t === "f" ? "f" : "x";
    if (first && !raises.length && !limps && me.pos !== "BB") inc(who(a.p), g, dp(a.p), "rfi", me.pos, res === "r" ? "r" : res === "c" ? "limp" : "f");
    else if (first && raises.length === 1 && !limps && !coldAfterOpen) {
      const oc = P[raises[0].p].pos, grp = me.pos === "BB" || me.pos === "SB" ? me.pos : "IP";
      inc(who(a.p), g, dp(a.p), "vsopen", grp + ":" + oc, res === "r" ? "3b" : res === "c" ? "c" : "f");
    } else if (!first && raises.length === 2 && raises[0].p === a.p && raises.every((r, k) => k === 0 || r.p !== a.p)) {
      // the opener facing one 3-bet
      inc(who(a.p), g, dp(a.p), "vs3bet", me.pos, res === "r" ? "4b" : res === "c" ? "c" : "f");
    }
    if (a.t === "r") raises.push(a);
    else if (a.t === "c") { if (!raises.length) limps++; else if (raises.length === 1) coldAfterOpen++; }
  }
  // flop: heads-up, single-raised or 3-bet pot, the last preflop raiser c-bets
  const seen = [...H.flopSeen];
  if ((raises.length === 1 || raises.length === 2) && seen.length === 2) {
    const pfa = raises[raises.length - 1].p, kind = raises.length === 1 ? "srp" : "3bp";
    const ia = H.flop.findIndex((a) => a.p === pfa);
    if (ia >= 0 && !H.flop.slice(0, ia).some((a) => a.t === "b" || a.t === "r")) {
      inc(who(pfa), g, dp(pfa), "cbet", kind, H.flop[ia].t === "b" ? "y" : null);
      if (H.flop[ia].t === "b") {
        const rsp = H.flop.slice(ia + 1).find((a) => a.p !== pfa);
        if (rsp) inc(who(rsp.p), g, dp(rsp.p), "vscbet", kind, rsp.t === "f" ? "f" : rsp.t === "r" ? "r" : "c");
      }
    }
  }
}

const sources = [];
if (!fs.existsSync(RAW)) { console.error("no raw folder:", RAW); process.exit(1); }
const REPO = path.resolve(__dirname, "..", "..");
if ((RAW + path.sep).startsWith(REPO + path.sep)) { console.error("raw hands must stay outside the repo (it is public):", RAW); process.exit(1); }
for (const player of fs.readdirSync(RAW).sort()) {
  const pd = path.join(RAW, player); if (!fs.statSync(pd).isDirectory()) continue;
  for (const game of ["mtt", "cash"]) {
    const fl = files(path.join(pd, game)); if (!fl.length) continue;
    const seen = new Set(); let n = 0, skipped = 0;
    for (const f of fl) for (const txt of readAll(f)) for (const blk of txt.split(/\n\s*\n(?=Poker Hand #)/)) {
      if (!blk.trim().startsWith("Poker Hand #")) continue;
      const H = parse(blk.trim(), game); if (!H) { skipped++; continue; }
      if (seen.has(H.id)) continue; seen.add(H.id);
      if (!H.players.some((x) => x.name === "Hero")) { skipped++; continue; }
      count(H, player); n++;
    }
    sources.push({ player, game, hands: n, skipped, files: fl.length });
    console.log(player.padEnd(10), game.padEnd(5), "hands", n, "skipped", skipped);
  }
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const keys = Object.keys(rows).sort(), out = {};
keys.forEach((k) => (out[k] = rows[k]));
fs.writeFileSync(OUT, JSON.stringify({ about: "OUTPLAY hands data store: aggregated counts only. key = who|game|stack depth (BB)|stat|spot. Built by tools/hands/ingest.js", built: new Date().toISOString().slice(0, 10), sources, rows: out }, null, 0).replace(/,"(?=[^"]+\|)/g, ',\n"') + "\n");
console.log("wrote", path.relative(process.cwd(), OUT), keys.length, "rows");
