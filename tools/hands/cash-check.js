// Compare real cash hands with our cash charts (first in, and facing one open).
// usage: node tools/hands/cash-check.js <hands.jsonl>
// input: derived JSONL, one hand per line: {pos, cards:"As Kd", a:{pre:[[seat,"F|C|R",amount], ...]}}; the hero seat ends with "*".
// Raw hand histories stay out of the repo. Fast-fold pools (Rush & Cash, Zoom) let players fold before the action
// reaches them, so "folded when it was folded to him" in BTN/SB/BB is not a real decision there: read those rows with care.
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "pro.js"), "utf8");
const a0 = src.indexOf("const DR = (() => {"), a1 = src.indexOf("})();", a0) + 5;
const DR = vm.runInNewContext(src.slice(a0, a1) + "\nDR;");
const H = fs.readFileSync(process.argv[2], "utf8").trim().split("\n").map((l) => JSON.parse(l));
const R = "23456789TJQKA";
const cls = (c) => { const [a, b] = c.split(" "); return DR.key(a[0], b[0], a[1] === b[1]); };
const combos = (k) => (k.length === 2 ? 6 : k[2] === "s" ? 4 : 12);
const PMAP = { UTG: "EP", HJ: "HJ", CO: "CO", BTN: "BTN", SB: "SB", BB: "BB" };
const rfi = {}, vs = {}, gaps = [];
const range = (m) => { let n = 0; for (const k in m) n += m[k] * combos(k); return n / 1326; };
for (const h of H) {
  const pre = h.a.pre, me = pre.findIndex((x) => x[0].endsWith("*"));
  if (me < 0) continue;
  const before = pre.slice(0, me), act = pre[me][1], pos = PMAP[h.pos], k = cls(h.cards);
  const raises = before.filter((x) => x[1] === "R"), limps = before.filter((x) => x[1] === "C");
  if (!raises.length && !limps.length && pos !== "BB") {
    const o = (rfi[pos] = rfi[pos] || { n: 0, r: 0, l: 0, sz: [], miss: [], extra: [] });
    o.n++; if (act === "R") { o.r++; o.sz.push(pre[me][2]); } if (act === "C") o.l++;
    const w = (DR.RFI[pos] || {})[k] || 0;
    if (act === "R" && w === 0) o.extra.push(k);
    if (act === "F" && w >= 0.99) o.miss.push(k);
  } else if (raises.length === 1 && !limps.length) {
    const op = PMAP[raises[0][0]], g = pos === "BB" || pos === "SB" ? pos : "IP";
    const key = g + ":" + op, V = DR.VS[key]; if (!V) continue;
    const callers = before.slice(before.indexOf(raises[0]) + 1).filter((x) => x[1] === "C").length;
    if (callers) continue;
    const o = (vs[key] = vs[key] || { n: 0, r3: 0, c: 0, f: 0, d3: [], dc: [], df: [] });
    o.n++; const w3 = V[0][k] || 0, wc = V[1][k] || 0;
    if (act === "R") { o.r3++; if (w3 === 0) o.d3.push(k + (wc ? "(c)" : "(f)")); }
    else if (act === "C") { o.c++; if (wc === 0) o.dc.push(k + (w3 ? "(3b)" : "(f)")); }
    else { o.f++; if (w3 + wc >= 0.99) o.df.push(k); }
  }
}
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0) + "%";
console.log("== first in (folded to the hero) ==");
for (const p of ["EP", "HJ", "CO", "BTN", "SB"]) {
  const o = rfi[p]; if (!o) continue; o.sz.sort((a, b) => a - b);
  console.log(p, "n", o.n, "open", pct(o.r, o.n), "limp", pct(o.l, o.n), "| chart", Math.round(100 * range(DR.RFI[p])) + "%", "| size med", o.sz[o.sz.length >> 1], "| opened, not in chart:", o.extra.join(" ") || "-", "| folded, chart 100%:", o.miss.join(" ") || "-");
}
console.log("== facing one open ==");
for (const k of Object.keys(vs).sort()) {
  const o = vs[k], V = DR.VS[k];
  console.log(k, "n", o.n, "3b", pct(o.r3, o.n), "call", pct(o.c, o.n), "fold", pct(o.f, o.n), "| chart 3b", Math.round(100 * range(V[0])) + "%", "call", Math.round(100 * range(V[1])) + "%", "| 3b off-chart:", o.d3.join(" ") || "-", "| call off-chart:", o.dc.join(" ") || "-", "| fold, chart plays:", o.df.join(" ") || "-");
}
