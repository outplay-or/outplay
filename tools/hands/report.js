// Read the hands data store and print stats per player / field, next to our tables, plus the field leaks.
// usage: node tools/hands/report.js [stats file] [--who uri] [--game cash] [--depth 40+] [--min 30]
const fs = require("fs"), path = require("path"), vm = require("vm");
const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf("--" + k); return i >= 0 ? argv[i + 1] : d; };
const FILE = argv[0] && !argv[0].startsWith("--") ? argv[0] : path.join(__dirname, "..", "..", "data", "hands-stats.json");
const S = JSON.parse(fs.readFileSync(FILE, "utf8")), MIN = +opt("min", 30);
const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "pro.js"), "utf8");
const a0 = src.indexOf("const DR = (() => {"), a1 = src.indexOf("})();", a0) + 5;
const DR = vm.runInNewContext(src.slice(a0, a1) + "\nDR;");
const cb = (k) => (k.length === 2 ? 6 : k[2] === "s" ? 4 : 12);
const pct = (m) => { let n = 0; for (const k in m) n += Math.min(1, m[k]) * cb(k); return (100 * n) / 1326; };
const eff = (a, b) => { const m = {}; for (const h in b) m[h] = Math.min(b[h], 1 - Math.min(1, a[h] || 0)); return m; };

// merge rows over the depth buckets asked for
const sum = (who, game, stat, depths) => {
  const o = {};
  for (const k in S.rows) {
    const [w, g, d, s, key] = k.split("|");
    if (w !== who || g !== game || s !== stat || (depths && !depths.includes(d))) continue;
    const r = (o[key] = o[key] || {}); for (const f in S.rows[k]) r[f] = (r[f] || 0) + S.rows[k][f];
  }
  return o;
};
const P = (r, f) => (r && r.n ? Math.round((100 * (r[f] || 0)) / r.n) : null);
const fmt = (v) => (v == null ? "  -" : String(v).padStart(3)) + "%";
const tables = () => DR.CASH;
// our reference: cash = the cash solver tables (6-max, 100BB, no ante). Tournaments are shown without a preflop reference:
// antes and 8-9 handed tables make our no-ante 6-max tables the wrong yardstick there (wider BB defence is correct with antes).
const refRFI = (game, pos) => { if (game !== "cash") return null; const T = tables(game); return T.RFI[pos] ? pct(T.RFI[pos]) : null; };
const refVS = (game, key) => { if (game !== "cash") return null; const T = tables(game), V = T.VS[key]; if (!V) return null; return { b3: pct(V[0]), c: pct(eff(V[0], V[1])) }; };

const whos = [...new Set(Object.keys(S.rows).map((k) => k.split("|")[0]))], games = [...new Set(Object.keys(S.rows).map((k) => k.split("|")[1]))];
const W = opt("who"), GM = opt("game"), DP = opt("depth");
console.log("sources:", S.sources.map((s) => `${s.player}/${s.game} ${s.hands}`).join(", "), "| built", S.built);
const leaks = [];
for (const game of games) {
  if (GM && GM !== game) continue;
  const depths = DP ? [DP] : game === "cash" ? null : ["40+", "25-40"];
  console.log(`\n===== ${game} (stack depth: ${depths ? depths.join(", ") : "all"}) =====`);
  for (const who of whos) {
    if (W && W !== who) continue;
    const hand = sum(who, game, "hand", depths).ALL; if (!hand || hand.n < MIN) continue;
    const pfr = sum(who, game, "pfr", depths).ALL;
    console.log(`\n-- ${who}: ${hand.n} hands, VPIP ${P(hand, "vpip")}%, PFR ${pfr ? Math.round((100 * pfr.n) / hand.n) : 0}%`);
    const rfi = sum(who, game, "rfi", depths);
    for (const pos of ["EP", "HJ", "CO", "BTN", "SB"]) {
      const r = rfi[pos]; if (!r || r.n < 10) continue; const ref = refRFI(game, pos);
      console.log(`  open ${pos.padEnd(4)} n=${String(r.n).padEnd(4)} ${fmt(P(r, "r"))}  limp ${fmt(P(r, "limp"))}   table ${ref == null ? "-" : ref.toFixed(0) + "%"}`);
      if (who === "field" && ref != null && r.n >= MIN && Math.abs(P(r, "r") - ref) >= 8) leaks.push(`${game}: field opens ${pos} ${P(r, "r")}% (table ${ref.toFixed(0)}%, n=${r.n})`);
    }
    const vs = sum(who, game, "vsopen", depths);
    for (const key of Object.keys(vs).sort()) {
      const r = vs[key]; if (r.n < 10) continue; const ref = refVS(game, key);
      console.log(`  ${key.padEnd(8)} n=${String(r.n).padEnd(4)} 3-bet ${fmt(P(r, "3b"))} משלם ${fmt(P(r, "c"))} פולד ${fmt(P(r, "f"))}   table ${ref ? ref.b3.toFixed(0) + "% / " + ref.c.toFixed(0) + "%" : "-"}`);
      if (who === "field" && ref && r.n >= MIN) {
        const fold = P(r, "f"), rf = 100 - ref.b3 - ref.c;
        if (fold - rf >= 10) leaks.push(`${game}: field ${key} folds ${fold}% (table ${rf.toFixed(0)}%, n=${r.n})`);
        if (rf - fold >= 10) leaks.push(`${game}: field ${key} plays too much: folds ${fold}% (table ${rf.toFixed(0)}%, n=${r.n})`);
        if (P(r, "c") - ref.c >= 10 && ref.b3 - P(r, "3b") >= 4) leaks.push(`${game}: field ${key} pays instead of 3-bet: משלם ${P(r, "c")}% / 3-bet ${P(r, "3b")}% (table ${ref.c.toFixed(0)}% / ${ref.b3.toFixed(0)}%, n=${r.n})`);
      }
    }
    const v3 = sum(who, game, "vs3bet", depths); let a = { n: 0 };
    for (const k in v3) for (const f in v3[k]) a[f] = (a[f] || 0) + v3[k][f];
    if (a.n >= 10) {
      console.log(`  vs 3-bet  n=${String(a.n).padEnd(4)} פולד ${fmt(P(a, "f"))} משלם ${fmt(P(a, "c"))} 4-bet ${fmt(P(a, "4b"))}   (solver ~25-35% fold, 10-15% 4-bet)`);
      if (who === "field" && a.n >= MIN && P(a, "f") >= 45) leaks.push(`${game}: field folds ${P(a, "f")}% vs a 3-bet (solver ~25-35%, n=${a.n})`);
    }
    const cbt = sum(who, game, "cbet", depths), vc = sum(who, game, "vscbet", depths);
    for (const k of ["srp", "3bp"]) {
      const c = cbt[k], f = vc[k];
      if (c && c.n >= 10) console.log(`  c-bet ${k}   n=${String(c.n).padEnd(4)} ${fmt(P(c, "y"))}`);
      if (f && f.n >= 10) console.log(`  vs c-bet ${k} n=${String(f.n).padEnd(4)} פולד ${fmt(P(f, "f"))} רייז ${fmt(P(f, "r"))}`);
      if (who === "field" && f && f.n >= MIN && k === "srp" && P(f, "f") >= 45) leaks.push(`${game}: field folds ${P(f, "f")}% vs a c-bet (n=${f.n})`);
    }
  }
}
console.log("\n===== field leaks (gap from our tables, n >= " + MIN + ") =====");
console.log(leaks.length ? leaks.map((x) => "- " + x).join("\n") : "- none at this sample size");
