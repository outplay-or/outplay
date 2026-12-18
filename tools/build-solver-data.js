"use strict";
/* =====================================================================
   OUTPLAY solver data builder
   Run:  node tools/build-solver-data.js
   Writes tools/solver-data.json, which build-index.js embeds into index.html.

   1. Preflop all-in equity of each of the 169 hand classes against each other
      (Monte-Carlo over real card combos, card removal respected).
   2. Push/fold Nash equilibrium, first-in shove, by number of players behind
      (1 = SB vs BB ... 8 = UTG at a 9-max table), for stacks 1-25bb, with and
      without a big-blind ante. Solved with fictitious play: the shover and
      every caller best-respond to each other until the ranges settle.
      Model: chip EV (no ICM), one caller at most (overcalls ignored).
   ===================================================================== */
const fs = require("fs");
const path = require("path");

const R = "23456789TJQKA";
// ---------- 169 classes: index order = pairs AA..22, then suited, then offsuit, by grid
const CLASSES = [];
for (let a = 12; a >= 0; a--) for (let b = 12; b >= 0; b--) {
  if (a === b) CLASSES.push({ key: R[a] + R[a], hi: a, lo: a, s: 0, combos: 6 });
  else if (a > b) CLASSES.push({ key: R[a] + R[b] + "s", hi: a, lo: b, s: 1, combos: 4 });
  else CLASSES.push({ key: R[b] + R[a] + "o", hi: b, lo: a, s: -1, combos: 12 });
}
const N = CLASSES.length; // 169, row-major 13x13 grid (pairs on diagonal, suited above)
const comboList = CLASSES.map((c) => {
  const out = [];
  for (let s1 = 0; s1 < 4; s1++) for (let s2 = 0; s2 < 4; s2++) {
    if (c.s === 0 && s2 <= s1) continue;
    if (c.s === 1 && s1 !== s2) continue;
    if (c.s === -1 && s1 === s2) continue;
    out.push([c.hi * 4 + s1, c.lo * 4 + s2]);
  }
  return out;
});

// ---------- fast 7-card evaluator (cards 0..51, rank = c>>2, suit = c&3)
const cnt = new Int8Array(13), suitCnt = new Int8Array(4), suitMask = new Int32Array(4);
function straightHigh(mask) {
  for (let h = 12; h >= 3; h--) {
    const need = h === 3 ? (0b1111 | (1 << 12)) : (0b11111 << (h - 4));
    if ((mask & need) === need) return h;
  }
  return -1;
}
function eval7(cards) {
  cnt.fill(0); suitCnt.fill(0); suitMask.fill(0);
  let rmask = 0;
  for (let i = 0; i < 7; i++) {
    const c = cards[i], r = c >> 2, s = c & 3;
    cnt[r]++; suitCnt[s]++; suitMask[s] |= 1 << r; rmask |= 1 << r;
  }
  let fs = -1;
  for (let s = 0; s < 4; s++) if (suitCnt[s] >= 5) fs = s;
  if (fs >= 0) {
    const sh = straightHigh(suitMask[fs]);
    if (sh >= 0) return (8 << 20) | sh;
  }
  let quad = -1, trips = -1, trips2 = -1, p1 = -1, p2 = -1;
  for (let r = 12; r >= 0; r--) {
    const n = cnt[r];
    if (n === 4) quad = r;
    else if (n === 3) { if (trips < 0) trips = r; else if (trips2 < 0) trips2 = r; }
    else if (n === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
  }
  if (quad >= 0) { let k = -1; for (let r = 12; r >= 0; r--) if (r !== quad && cnt[r]) { k = r; break; } return (7 << 20) | (quad << 4) | k; }
  if (trips >= 0 && (p1 >= 0 || trips2 >= 0)) { const pr = Math.max(p1, trips2); return (6 << 20) | (trips << 4) | pr; }
  if (fs >= 0) { let m = suitMask[fs], v = 0, k = 0; for (let r = 12; r >= 0 && k < 5; r--) if (m & (1 << r)) { v = (v << 4) | r; k++; } return (5 << 20) | v; }
  const sh = straightHigh(rmask);
  if (sh >= 0) return (4 << 20) | sh;
  if (trips >= 0) { let v = trips, k = 0; for (let r = 12; r >= 0 && k < 2; r--) if (cnt[r] === 1) { v = (v << 4) | r; k++; } return (3 << 20) | v; }
  if (p1 >= 0 && p2 >= 0) { let k = -1; for (let r = 12; r >= 0; r--) if (r !== p1 && r !== p2 && cnt[r]) { k = r; break; } return (2 << 20) | (p1 << 8) | (p2 << 4) | k; }
  if (p1 >= 0) { let v = p1, k = 0; for (let r = 12; r >= 0 && k < 3; r--) if (cnt[r] === 1) { v = (v << 4) | r; k++; } return (1 << 20) | v; }
  let v = 0, k = 0; for (let r = 12; r >= 0 && k < 5; r--) if (cnt[r]) { v = (v << 4) | r; k++; } return v;
}

// ---------- equity matrix by Monte-Carlo
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function equity(i, j, samples) {
  const A = comboList[i], B = comboList[j];
  const pairs = [];
  for (const a of A) for (const b of B) if (a[0] !== b[0] && a[0] !== b[1] && a[1] !== b[0] && a[1] !== b[1]) pairs.push([a, b]);
  let win = 0, tot = 0;
  const h1 = new Int32Array(7), h2 = new Int32Array(7), used = new Uint8Array(52);
  for (let t = 0; t < samples; t++) {
    const [a, b] = pairs[t % pairs.length];
    used.fill(0); used[a[0]] = used[a[1]] = used[b[0]] = used[b[1]] = 1;
    h1[0] = a[0]; h1[1] = a[1]; h2[0] = b[0]; h2[1] = b[1];
    for (let k = 2; k < 7; k++) { let c; do c = (rnd() * 52) | 0; while (used[c]); used[c] = 1; h1[k] = h2[k] = c; }
    const x = eval7(h1), y = eval7(h2);
    win += x > y ? 1 : x === y ? 0.5 : 0; tot++;
  }
  return win / tot;
}

function buildEquity(samples) {
  const E = new Float64Array(N * N);
  const t0 = Date.now();
  for (let i = 0; i < N; i++) {
    E[i * N + i] = 0.5;
    for (let j = i + 1; j < N; j++) { const e = equity(i, j, samples); E[i * N + j] = e; E[j * N + i] = 1 - e; }
    if (i % 20 === 0) process.stdout.write(`  equity row ${i}/${N} (${((Date.now() - t0) / 1000).toFixed(0)}s)\n`);
  }
  // blocker-aware pair weights: how many combos of j remain when hero holds class i
  const W = new Float64Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    let w = 0; for (const a of comboList[i]) for (const b of comboList[j]) if (a[0] !== b[0] && a[0] !== b[1] && a[1] !== b[0] && a[1] !== b[1]) w++;
    W[i * N + j] = w / comboList[i].length;
  }
  return { E, W };
}

// ---------- push/fold Nash by fictitious play
// pot before action: SB 0.5 + BB 1 + ante (total, posted by BB when BBA). Shover posts nothing extra (not a blind) unless behind==1 (SB).
function solvePushFold(E, W, behind, S, ante) {
  const shoverBlind = behind === 1 ? 0.5 : 0;
  // callers in seat order after the shover; the last two are SB (0.5) and BB (1)
  const blinds = [];
  for (let k = 0; k < behind; k++) { const left = behind - k; blinds.push(left === 1 ? 1 : left === 2 ? 0.5 : 0); }
  const kinds = [...new Set(blinds)];          // callers with the same blind share one strategy
  const dead = 1.5 + ante;
  const avgPush = new Float64Array(N).fill(0.5);
  const avgCall = {}; kinds.forEach((b) => (avgCall[b] = new Float64Array(N).fill(0.2)));
  const ITERS = +process.env.ITERS || 200;
  const eqV = new Float64Array(N), brC = {}; kinds.forEach((b) => (brC[b] = new Float64Array(N)));
  const brP = new Float64Array(N);
  for (let it = 1; it <= ITERS; it++) {
    // callers best-respond to the shover's average range
    for (let j = 0; j < N; j++) {
      let num = 0, den = 0;
      for (let i = 0; i < N; i++) { const w = W[j * N + i] * avgPush[i]; num += w * E[j * N + i]; den += w; }
      eqV[j] = den > 0 ? num / den : 0.5;
    }
    for (const cb of kinds) {
      const final = 2 * S + (dead - shoverBlind - cb);
      for (let j = 0; j < N; j++) brC[cb][j] = eqV[j] * final - S > -cb ? 1 : 0;
    }
    // shover best-responds to the callers' average ranges
    const stat = {};
    for (const cb of kinds) stat[cb] = { pc: new Float64Array(N), eq: new Float64Array(N) };
    for (const cb of kinds) {
      const C = avgCall[cb];
      for (let i = 0; i < N; i++) {
        let num = 0, den = 0, all = 0;
        for (let j = 0; j < N; j++) { const w = W[i * N + j]; all += w; const wc = w * C[j]; den += wc; num += wc * E[i * N + j]; }
        stat[cb].pc[i] = all > 0 ? den / all : 0; stat[cb].eq[i] = den > 0 ? num / den : 0.5;
      }
    }
    for (let i = 0; i < N; i++) {
      let pAllFold = 1, ev = 0;
      for (const cb of blinds) {
        const pc = stat[cb].pc[i], eq = stat[cb].eq[i];
        ev += pAllFold * pc * (eq * (2 * S + dead - shoverBlind - cb) - S);
        pAllFold *= 1 - pc;
      }
      ev += pAllFold * (dead - shoverBlind);
      brP[i] = ev > -shoverBlind ? 1 : 0;
    }
    for (let i = 0; i < N; i++) avgPush[i] += (brP[i] - avgPush[i]) / (it + 1);
    for (const cb of kinds) for (let j = 0; j < N; j++) avgCall[cb][j] += (brC[cb][j] - avgCall[cb][j]) / (it + 1);
  }
  return { push: avgPush, call: avgCall };
}

function main() {
  const samples = +process.env.SAMPLES || 1500;
  console.log(`Equity matrix: ${N}x${N}, ${samples} samples per pair`);
  const { E, W } = buildEquity(samples);
  const stacks = []; for (let s = 1; s <= 25; s += s < 10 ? 0.5 : 1) stacks.push(s);
  const out = { version: 1, built: new Date().toISOString().slice(0, 10), samples, classes: CLASSES.map((c) => c.key), stacks, equity: null, push: {}, call: {} };
  // equity as 0..1000 ints, row-major
  out.equity = Array.from(E, (x) => Math.round(x * 1000));
  for (const ante of [0, 1]) {
    for (let behind = 1; behind <= 8; behind++) {
      const pushT = new Array(N).fill(0), callT = {};
      for (const S of stacks) {
        const r = solvePushFold(E, W, behind, S, ante);
        for (let i = 0; i < N; i++) if (r.push[i] >= 0.5) pushT[i] = S;
        for (const cb of Object.keys(r.call)) { callT[cb] = callT[cb] || new Array(N).fill(0); for (let i = 0; i < N; i++) if (r.call[cb][i] >= 0.5) callT[cb][i] = S; }
      }
      // threshold = largest solved stack at which the hand is in range (Nash charts are monotone in practice)
      out.push[`${ante}:${behind}`] = pushT;
      for (const cb of Object.keys(callT)) out.call[`${ante}:${behind}:${cb}`] = callT[cb];
      process.stdout.write(`  push/fold ante=${ante} behind=${behind} done\n`);
    }
  }
  fs.writeFileSync(path.join(__dirname, "solver-data.json"), JSON.stringify(out));
  // quick sanity print
  const idx = (k) => out.classes.indexOf(k);
  console.log("SB vs BB, no ante, push threshold:", ["AA", "A2o", "K2o", "Q5o", "72o", "T9s", "32o"].map((k) => k + "=" + out.push["0:1"][idx(k)]).join(" "));
  console.log("BB call vs SB, no ante:", ["AA", "A2o", "K9o", "Q9o", "T9s", "22"].map((k) => k + "=" + out.call["0:1:1"][idx(k)]).join(" "));
  console.log("UTG (8 behind), no ante:", ["AA", "77", "ATo", "KQs", "A9o", "22"].map((k) => k + "=" + out.push["0:8"][idx(k)]).join(" "));
}
if (require.main === module) main();
module.exports = { eval7, CLASSES, comboList };
