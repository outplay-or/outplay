// independent check of short first-in shoves (BB ante): real card dealing, every player behind calls with our Nash call range
// (first caller and overcallers alike), multiway all-in pots evaluated with a full 7-card evaluator. Chip EV in BB.
const E = require("./engines.js")(), S = E.S, R13 = "23456789TJQKA";
function rank7(c) { // c: array of [r(0-12), s(0-3)] -> comparable number
  const cnt = Array(13).fill(0), suit = [[], [], [], []];
  for (const [r, s] of c) { cnt[r]++; suit[s].push(r); }
  const straight = (mask) => { for (let h = 12; h >= 3; h--) { let ok = true; for (let k = 0; k < 5; k++) { const r = (h - k + 13) % 13; if (h - k < 0 && !(h - k === -1 && mask[12])) { ok = false; break; } if (h - k >= 0 && !mask[h - k]) { ok = false; break; } } if (ok) return h; } return -1; };
  for (const sr of suit) if (sr.length >= 5) { const m = Array(13).fill(false); sr.forEach((r) => (m[r] = true)); const h = straight(m); if (h >= 0) return 8e10 + h; const t = sr.sort((a, b) => b - a).slice(0, 5); return 5e10 + t.reduce((a, r) => a * 13 + r, 0); }
  const m = cnt.map((x) => x > 0), st = straight(m);
  const groups = []; for (let r = 12; r >= 0; r--) if (cnt[r]) groups.push([cnt[r], r]); groups.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const kick = (excl, n) => { const o = []; for (let r = 12; r >= 0 && o.length < n; r--) if (cnt[r] && !excl.includes(r)) o.push(r); return o; };
  const enc = (cat, arr) => cat * 1e10 + arr.reduce((a, r) => a * 13 + r, 0);
  if (groups[0][0] === 4) return enc(7, [groups[0][1], ...kick([groups[0][1]], 1)]);
  if (groups[0][0] === 3 && groups[1] && groups[1][0] >= 2) return enc(6, [groups[0][1], groups[1][1]]);
  if (st >= 0) return enc(4, [st]);
  if (groups[0][0] === 3) return enc(3, [groups[0][1], ...kick([groups[0][1]], 2)]);
  if (groups[0][0] === 2 && groups[1] && groups[1][0] === 2) return enc(2, [groups[0][1], groups[1][1], ...kick([groups[0][1], groups[1][1]], 1)]);
  if (groups[0][0] === 2) return enc(1, [groups[0][1], ...kick([groups[0][1]], 3)]);
  return enc(0, kick([], 5));
}
const clsOf = (a, b) => { const hi = a[0] >= b[0] ? a : b, lo = a[0] >= b[0] ? b : a; return hi[0] === lo[0] ? R13[hi[0]] + R13[lo[0]] : R13[hi[0]] + R13[lo[0]] + (hi[1] === lo[1] ? "s" : "o"); };
function evShove(heroCls, behind, st, trials, tightOver, RR) {
  const blinds = S.blindsBehind(behind), dead = 1.5 + 1, own = behind === 1 ? 0.5 : 0; // SB, BB, 1BB ante; the SB shover posted 0.5 already
  const callR = RR ? RR.call : blinds.map((cb) => S.rangeOf((j) => S.inCall(1, behind, cb, j, st)));
  // an overcaller (someone already called) needs more: the range he would call a shove twice as deep with
  const overR = RR ? RR.over : blinds.map((cb) => S.rangeOf((j) => S.inCall(1, behind, cb, j, Math.min(25, st * 2))));
  let tot = 0;
  for (let t = 0; t < trials; t++) {
    const deck = []; for (let r = 0; r < 13; r++) for (let s = 0; s < 4; s++) deck.push([r, s]);
    for (let i = deck.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [deck[i], deck[j]] = [deck[j], deck[i]]; }
    // hero: pick concrete cards of the class
    const a = R13.indexOf(heroCls[0]), b = R13.indexOf(heroCls[1]), suited = heroCls[2] === "s";
    const s1 = (Math.random() * 4) | 0; let s2 = suited ? s1 : (s1 + 1 + ((Math.random() * 3) | 0)) % 4;
    const hero = [[a, s1], [b, s2]]; const d = deck.filter(([r, s]) => !hero.some(([x, y]) => x === r && y === s));
    let k = 0; const callers = []; let deadNow = dead;
    for (let p = 0; p < behind; p++) { const h = [d[k++], d[k++]], c = S.idxOf[clsOf(h[0], h[1])]; if ((callers.length && tightOver ? overR : callR)[p][c] > 0.5) { callers.push(h); deadNow -= blinds[p]; } }
    if (!callers.length) { tot += dead - own; continue; }
    const board = d.slice(k, k + 5), hv = rank7(hero.concat(board)), vs = callers.map((h) => rank7(h.concat(board)));
    const best = Math.max(hv, ...vs), win = hv === best ? 1 / (1 + vs.filter((v) => v === best).length) : 0;
    const pot = st * (1 + callers.length) + deadNow - own;
    tot += win * pot - st;
  }
  return tot / trials;
}
module.exports = { evShove, rank7 };
if (require.main === module) {
  const [behind, st] = process.argv.slice(2).map(Number);
  // the weakest hands of our push range at this depth, by our table's order (pushed only at the shortest stacks)
  const inR = []; for (let i = 0; i < S.N; i++) if (S.inPushT(1, behind, i, st)) inR.push(i);
  inR.sort((x, y) => S.pushMax(1, behind, x) - S.pushMax(1, behind, y));
  const out = []; for (const i of inR.slice(0, 14)) { const k = S.classes[i]; out.push(`${k} ${S.inPush(1, behind, i, st) ? "in " : "cut"} mc ${evShove(k, behind, st, 30000).toFixed(3)} model ${S.evShove(i, behind, st, 1).ev.toFixed(3)}`); }
  console.log(`behind ${behind}, ${st}BB:\n` + out.join("\n"));
}
