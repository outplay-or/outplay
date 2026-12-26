"use strict";
/* =====================================================================
   OUTPLAY PRO  -  solver data, live coach, pro bots, training gym
   Built into index.html by tools/build-index.js. Everything here sits on
   top of the existing engine (act / botDecide / finishHand / newHand are
   wrapped, never replaced), so turning it off is one line: OPRO.off=true.
   ===================================================================== */
(function () {
const OPRO = (window.OPRO = { off: false });
/* @engine:start - also built into the new lab page (tools/build-index.js) */
const RK = "23456789TJQKA";
// action buttons are in English, like on every poker site; explanations stay in Hebrew
const ACT_EN = [[/^פולד/, "Fold"], [/^צ['׳]ק-רייז/, "Check-raise"], [/^צ['׳]ק/, "Check"], [/^(משלם|קול)/, "Call"], [/^רייז/, "Raise"], [/^הימור/, "Bet"], [/^אול-אין/, "All-in"], [/^לימפ/, "Limp"]];
function actEn(l) {
  if (typeof l !== "string") return l;
  // only a plain action, or an action with a size; a descriptive answer ("הימור קטן") stays as it is
  const size = (r) => /^[\s\d.,()%xXbBל\u2066\u2069-]*$/.test(r);
  for (const [re, en] of ACT_EN) if (re.test(l)) { const r = l.replace(re, ""); return size(r) ? en + r.replace(/^\s*ל-/, " ") : l; }
  return l.replace(/^(\S*[34]-bet\S*)\s+ל-/, "$1 ");
}
// answers stand in the order of a table: fold, check, call, bets by size, raises, all-in. Only the order on the screen: every key stays with its answer.
// A set with an answer that is not an action, a size or a number keeps its own order
const ACT_RANK = [[/^פולד/, 0], [/^צ['׳]ק-רייז/, 5], [/^צ['׳]ק-פולד/, 1.5], [/^צ['׳]ק/, 1], [/^(משלם|לימפ)/, 2], [/^(הימור|בלוף|אוברבט)/, 3], [/^(מין-)?רייז/, 5], [/^\u2066?[345]-bet/, 6], [/^אול-אין/, 9], [/^\d+(\.\d+)?%?$/, 3]];
function actSort(opts, of) {
  const say = of || ((o) => o[1]);
  const rank = (l) => { const t = String(l).trim(), e = ACT_RANK.find(([re]) => re.test(t)), n = parseFloat((t.match(/\d+(\.\d+)?(?=%)/) || t.match(/^\d+(\.\d+)?$/) || [])[0]); return !e ? NaN : e[1] === 3 ? 3 + Math.min(1.9, (n || (/קטן/.test(t) ? 30 : /גדול/.test(t) ? 80 : 50)) / 100) : e[1]; };
  const a = opts.map((o, i) => [o, rank(say(o)), i]);
  return a.some((x) => x[1] !== x[1]) ? opts : a.sort((x, y) => x[1] - y[1] || x[2] - y[2]).map((x) => x[0]);
}
try { if (typeof window !== "undefined" && window) { window.actEn = actEn; window.actSort = actSort; } } catch (e) {}
const SUITS = { s: "♠", h: "♥", d: "♦", c: "♣" };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (x, d = 0) => (x * 100).toFixed(d) + "%";
const ISO = (t) => "\u2066" + t + "\u2069"; // keep "-0.31BB" readable inside Hebrew text
// a Hebrew text as people write it: a card keeps its suit next to its own rank, "QQ+" its plus, "-2" its sign, and two English pieces in a row their order
const rdTxt = (t) => String(t).replace(/(?:10|[2-9TJQKA])[♠♥♦♣](?:,? ?(?:10|[2-9TJQKA])[♠♥♦♣])*|[0-9A-Za-z]+\+(?![0-9A-Za-z])/g, "\u2066$&\u2069").replace(/(^|[ (])([+\-]\d(?:[\d.]*\d)?(?:BB|bb|%)?)/g, "$1\u2066$2\u2069").replace(/([A-Za-z0-9%+)\u2069])([,.;:] +| +[·|] +| +(?=\())(?=[A-Za-z0-9\u2066(])/g, (m, a, b) => (/[\u0590-\u05ff]/.test(t) ? a + b + "\u200f" : m));
try { if (typeof window !== "undefined" && window) window.opRd = rdTxt; } catch (e) {}
// the same for a screen that is already drawn, where the two pieces may stand in different elements ("72s: <b>59.2%</b>"); a piece written left to right stays as it is
const rdDom = (root) => { if (!root) return; const W = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = W.nextNode())) { const v = n.nodeValue, p = n.parentElement; if (!/[,.;:·|(]/.test(v) || !p || p.closest(".ltr,[dir=ltr],svg,style,textarea")) continue; const w = v.split(/(\u2066[^\u2069]*\u2069)/).map((x, i) => (i % 2 ? x : x.replace(/(^|[A-Za-z0-9%+)])((?:[,.;:]| *[·|]) +| +(?=\())(?=[A-Za-z0-9(]|$)/g, "$1$2\u200f"))).join(""); if (w !== v) n.nodeValue = w; } };
const bbf = (x) => ISO((x >= 0 ? "+" : "") + x.toFixed(2) + "BB");
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const CLOSE = 0.05; // EV gap (bb) under which both actions count as correct
/* @engine:end */
const say = (m) => { try { toast(m); } catch (e) {} };

/* =====================================================================
   1. SOLVER DATA  (equity matrix + push/fold Nash, built offline)
   ===================================================================== */
/* @engine:start - also built into the new lab page (tools/build-index.js) */
const D = window.OP_SOLVER_DATA;
const S = (OPRO.solver = {});
S.classes = D.classes.split(",");
S.N = S.classes.length;
S.stacks = D.stacks;
S.idxOf = {}; S.classes.forEach((k, i) => (S.idxOf[k] = i));
(function () {
  const bin = atob(D.eq), N = S.N, E = new Float32Array(N * N);
  let p = 0;
  for (let i = 0; i < N; i++) { E[i * N + i] = 0.5; for (let j = i + 1; j < N; j++) { const v = bin.charCodeAt(p++) / 255; E[i * N + j] = v; E[j * N + i] = 1 - v; } }
  S.E = E;
  // combos per class and card-removal weights
  const combos = S.classes.map((k) => {
    const a = RK.indexOf(k[0]), b = RK.indexOf(k[1]), out = [];
    for (let s1 = 0; s1 < 4; s1++) for (let s2 = 0; s2 < 4; s2++) {
      if (a === b) { if (s2 <= s1) continue; } else if (k[2] === "s") { if (s1 !== s2) continue; } else if (s1 === s2) continue;
      out.push([a * 4 + s1, b * 4 + s2]);
    }
    return out;
  });
  S.combos = combos;
  S.nCombos = combos.map((c) => c.length);
  const W = new Float32Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    let w = 0; for (const x of combos[i]) for (const y of combos[j]) if (x[0] !== y[0] && x[0] !== y[1] && x[1] !== y[0] && x[1] !== y[1]) w++;
    W[i * N + j] = w / combos[i].length;
  }
  S.W = W;
})();
S.key = (c1, c2) => {
  let a = RK.indexOf(c1[0]), b = RK.indexOf(c2[0]);
  if (a === b) return RK[a] + RK[a];
  const suited = c1[1] === c2[1]; if (b > a) { const t = a; a = b; b = t; }
  return RK[a] + RK[b] + (suited ? "s" : "o");
};
S.thr = (str, i) => { const v = str.charCodeAt(i) - 48; return v ? S.stacks[v - 1] : 0; };
S.anteKey = (ante) => (ante ? 1 : 0);
S.pushMax = (ante, behind, i) => S.thr(D.push[S.anteKey(ante) + ":" + Math.max(1, Math.min(8, behind))], i);
S.callMax = (ante, behind, cb, i) => { const t = D.call[S.anteKey(ante) + ":" + Math.max(1, Math.min(8, behind)) + ":" + cb]; return t ? S.thr(t, i) : 0; };
S.inPushT = (ante, behind, i, st) => S.pushMax(ante, behind, i) >= st - 1e-9; // the stored table as is
// Short with a BB ante and 3+ players behind: the stored Nash table lets each caller play heads-up, but a second caller
// is common and costs the shover a lot. Our multiway simulation (real dealing, every player behind deciding with the
// shove range he faces, overcalls played out three-way, a few rounds of fictitious play until the ranges settle) keeps
// only this share of the table's shoves, by players behind and depth (straight lines in between, 1 from 14BB on).
// The best answer is that range. Just outside it both answers count (the simulation is an approximation); further out,
// folding is right. Hand-history check (GG MTT hands): with 7 behind at 5BB the field shoves about 31%.
S.OCB = {
  3: [[4, 0.67], [5, 0.79], [6, 0.86], [7, 0.96], [8, 0.98], [12, 1]],
  4: [[4, 0.61], [5, 0.72], [6, 0.85], [7, 0.9], [8, 0.96], [10, 0.96], [12, 1]],
  5: [[4, 0.54], [5, 0.62], [6, 0.74], [7, 0.83], [8, 0.83], [10, 0.92], [12, 1]],
  6: [[4, 0.48], [5, 0.59], [6, 0.67], [7, 0.74], [8, 0.8], [10, 0.96], [12, 0.97], [14, 1]],
  7: [[4, 0.43], [5, 0.5], [6, 0.6], [7, 0.67], [8, 0.71], [10, 0.82], [12, 0.94], [14, 1]],
};
S.OC_SOFT = 0.4; // share of the gap between the range and the table that still counts as close
S.ocFactor = (ante, behind, st) => {
  if (!ante || behind < 3 || st >= 14) return 1;
  const T = S.OCB[Math.min(7, behind)]; if (st <= T[0][0]) return T[0][1];
  for (let k = 1; k < T.length; k++) if (st <= T[k][0]) { const [a, fa] = T[k - 1], [b, fb] = T[k]; return fa + ((fb - fa) * (st - a)) / (b - a); }
  return 1;
};
const OC_CACHE = new Map();
// { keep, soft }: the table's shoves kept by the correction, and those still close enough to count both ways
S.ocSets = (ante, behind, st) => {
  const f = S.ocFactor(ante, behind, st); if (f >= 1) return null;
  const b = Math.max(1, Math.min(8, behind)), key = b + "|" + st; if (OC_CACHE.has(key)) return OC_CACHE.get(key);
  const N = S.N, idx = []; let tot = 0;
  for (let i = 0; i < N; i++) if (S.inPushT(1, b, i, st)) { idx.push(i); tot += S.nCombos[i]; }
  // weakest shoves first out: the ones the table pushes only at the shortest stacks; ties by equity vs a random hand
  const avg = (i) => { let e = 0, w = 0; for (let j = 0; j < N; j++) { const x = S.W[i * N + j]; e += x * S.E[i * N + j]; w += x; } return e / w; };
  idx.sort((x, y) => S.pushMax(1, b, y) - S.pushMax(1, b, x) || avg(y) - avg(x));
  const keep = new Uint8Array(N), soft = new Uint8Array(N), fs = f + (1 - f) * (st >= 9 ? 1 : S.OC_SOFT); let got = 0;
  for (const i of idx) { if (got < tot * f - 1e-9) keep[i] = 1; if (got < tot * fs - 1e-9) soft[i] = 1; got += S.nCombos[i]; }
  if (OC_CACHE.size > 200) OC_CACHE.clear();
  const r = { keep, soft }; OC_CACHE.set(key, r); return r;
};
S.ocSet = (ante, behind, st) => { const o = S.ocSets(ante, behind, st); return o ? o.keep : null; };
S.inPush = (ante, behind, i, st) => { if (!S.inPushT(ante, behind, i, st)) return false; const k = S.ocSet(ante, behind, st); return !k || !!k[i]; };
// a table shove just outside the corrected range: close, both answers count
S.ocCut = (ante, behind, i, st) => { if (!S.inPushT(ante, behind, i, st)) return false; const o = S.ocSets(ante, behind, st); return !!o && !o.keep[i] && !!o.soft[i]; };
// a table shove well outside it: with the second caller counted the shove loses, fold is right
S.ocOut = (ante, behind, i, st) => { if (!S.inPushT(ante, behind, i, st)) return false; const o = S.ocSets(ante, behind, st); return !!o && !o.soft[i]; };
S.OC_TXT = "עם כמה שחקנים אחריך יש גם סיכוי לשני משלמים. בחישוב שלנו עם שני משלמים זו יד גבולית, אז גם פוש וגם פולד נחשבים נכונים.";
S.OC_OUT = "טבלת הנאש סופרת רק משלם אחד. עם כמה שחקנים אחריך יש גם שני משלמים, ובחישוב שלנו עם שני משלמים היד הזו מפסידה באול-אין, אז מקפלים.";
// the verdict on a first-in shove: right answer, EV in BB (heads-up model) and whether both answers count
S.pushVerdict = (i, behind, st, ante, close, sts) => {
  const r = S.evShove(i, behind, st, ante, sts), d = r.ev - r.fold;
  if (S.ocOut(ante, behind, i, st)) return { r, d, right: "fold", both: false, oc: "out" };
  if (S.ocCut(ante, behind, i, st)) return { r, d, right: d > 0 ? "jam" : "fold", both: true, oc: "cut" };
  return { r, d, right: d > 0 ? "jam" : "fold", both: Math.abs(d) < (close || 0.05), oc: "" };
};
S.inCall = (ante, behind, cb, i, st) => S.callMax(ante, behind, cb, i) >= st - 1e-9;
S.rangeOf = (fn) => { const r = new Float32Array(S.N); for (let i = 0; i < S.N; i++) r[i] = fn(i) ? 1 : 0; return r; };
S.rangePct = (r) => { let t = 0; for (let i = 0; i < S.N; i++) t += r[i] * S.nCombos[i]; return t / 1326; };
S.eqVs = (i, range) => { // equity of class i against a weighted range, with card removal
  let num = 0, den = 0; const N = S.N;
  for (let j = 0; j < N; j++) { const w = S.W[i * N + j] * range[j]; num += w * S.E[i * N + j]; den += w; }
  return { eq: den > 0 ? num / den : 0.5, w: den };
};
S.blindsBehind = (behind) => { const b = []; for (let k = 0; k < behind; k++) { const left = behind - k; b.push(left === 1 ? 1 : left === 2 ? 0.5 : 0); } return b; };
// EV (in bb, relative to the start of the hand) of a first-in shove, vs Nash callers
// sts (optional): what is at risk against each player behind, in acting order (min of the two stacks), so a short
// blind calls wider and wins less from you
S.evShove = (i, behind, st0, ante, sts) => {
  const shoverBlind = behind === 1 ? 0.5 : 0, dead = 1.5 + (ante ? 1 : 0);
  let pAllFold = 1, ev = 0, pCalled = 0, eqCalledSum = 0, k = 0;
  for (const cb of S.blindsBehind(behind)) {
    const st = sts && sts[k] != null ? Math.max(cb || 0.5, sts[k]) : st0; k++;
    const C = S.rangeOf((j) => S.inCall(ante, behind, cb, j, st));
    let all = 0, den = 0, num = 0;
    for (let j = 0; j < S.N; j++) { const w = S.W[i * S.N + j]; all += w; den += w * C[j]; num += w * C[j] * S.E[i * S.N + j]; }
    const pc = all ? den / all : 0, eq = den ? num / den : 0.5;
    ev += pAllFold * pc * (eq * (2 * st + dead - shoverBlind - cb) - st);
    pCalled += pAllFold * pc; eqCalledSum += pAllFold * pc * eq;
    pAllFold *= 1 - pc;
  }
  ev += pAllFold * (dead - shoverBlind);
  return { ev, fold: -shoverBlind, pCall: pCalled, eqCalled: pCalled ? eqCalledSum / pCalled : 0 };
};
// EV of calling a shove (shover first in with `behind` players behind him), hero posted cb
S.evCall = (j, behind, st, ante, cb, widen) => {
  const shoverBlind = behind === 1 ? 0.5 : 0, dead = 1.5 + (ante ? 1 : 0);
  const R = S.rangeOf((i) => S.inPush(ante, behind, i, st * (widen || 1)));
  const { eq } = S.eqVs(j, R);
  const final = 2 * st + dead - shoverBlind - cb;
  return { ev: eq * final - st, fold: -cb, eq, need: (st - cb) / final, rangePct: S.rangePct(R) };
};
S.cell = (i) => ({ row: Math.floor(i / 13), col: i % 13 });
/* @engine:end */


/* =====================================================================
   1b. ICM  (Malmuth-Harville) + push/fold solved for the actual table
   Prize equity from the real stacks and a payout structure; ranges come
   from a fictitious-play Nash solve with ICM payoffs, run in the browser
   for the spot at hand. A second caller (overcall) is played out as a
   three-way all-in with a Monte-Carlo showdown.
   ===================================================================== */
const ICM = (OPRO.icm = {});
// payout presets (relative). Final table: a typical live MTT final table (9 places).
// Bubble: the table stands for the field on the money bubble - N players, N-1 paid, top-heavy like a real MTT
// (1st about 14x the min-cash). Tuned so that equal 25BB stacks give a bubble factor near 1.5
// (BB needs ~61% instead of 47.5% to call a shove) - flatter payouts would turn it into a satellite bubble.
ICM.FT = [100, 64, 46, 35, 27, 21, 16.5, 13.5, 11];
ICM.BUBBLE = [100, 50, 30, 20, 14, 11, 9, 8, 7];
ICM.presetOf = (mode, n) => {
  if (mode === "ft40") return { kind: "ft", he: "שולחן גמר", prizes: ICM.FT.slice(0, n) };
  if (/^b/.test(mode || "")) return { kind: "bubble", he: "באבל", prizes: ICM.BUBBLE.slice(0, Math.max(1, n - 1)).concat([0]) };
  return null;
};
// the structure this game uses: a coach-set G.payouts wins, then the mode preset
ICM.structure = () => {
  if (!G) return null;
  const alive = G.p.filter((q) => (q.stack || 0) + (q.total || 0) > 0).length;
  if (Array.isArray(G.payouts) && G.payouts.length) return { kind: "custom", he: "מבנה פרסים של המשחק", prizes: G.payouts.slice(0, alive).concat(Array(Math.max(0, alive - G.payouts.length)).fill(0)) };
  return ICM.presetOf(G.mode, alive);
};
ICM.on = () => !!ICM.structure();
// Malmuth-Harville: expected prize of each player. Players with 0 chips take the last places.
ICM.eq = (stacks, prizes) => {
  const n = stacks.length, out = new Float64Array(n);
  const P = prizes.slice(0, n); while (P.length < n) P.push(0);
  const liveIdx = [], dead = [];
  stacks.forEach((s, i) => (s > 1e-9 ? liveIdx : dead).push(i));
  // busted players share the bottom places
  if (dead.length) { const bottom = P.slice(n - dead.length), avg = bottom.reduce((a, b) => a + b, 0) / dead.length; dead.forEach((i) => (out[i] = avg)); }
  const m = liveIdx.length; if (!m) return out;
  const st = liveIdx.map((i) => stacks[i]), memo = new Map();
  const rec = (mask) => { // expected payouts of the players still in mask, for places (m - |mask|) ...
    if (memo.has(mask)) return memo.get(mask);
    const res = new Float64Array(m); let tot = 0, cnt = 0;
    for (let a = 0; a < m; a++) if (mask & (1 << a)) { tot += st[a]; cnt++; }
    const place = m - cnt;
    if (cnt === 1) { for (let a = 0; a < m; a++) if (mask & (1 << a)) res[a] = P[place]; memo.set(mask, res); return res; }
    for (let a = 0; a < m; a++) {
      if (!(mask & (1 << a))) continue;
      const p = st[a] / tot, sub = rec(mask & ~(1 << a));
      res[a] += p * P[place];
      for (let b = 0; b < m; b++) if (b !== a && mask & (1 << b)) res[b] += p * sub[b];
    }
    memo.set(mask, res); return res;
  };
  const r = rec((1 << m) - 1);
  liveIdx.forEach((i, a) => (out[i] = r[a]));
  return out;
};
// the same at a table where players are already out (T = each seat's chips when the hand began): a seat that began the hand with
// nothing holds no place, so whoever goes out now gets the prize of his own place and does not share it with the empty seats
ICM.eqAt = (T, stacks, prizes) => {
  const a = []; T.forEach((x, i) => { if (x > 1e-9) a.push(i); });
  if (a.length === stacks.length) return ICM.eq(stacks, prizes);
  const r = ICM.eq(a.map((i) => stacks[i]), prizes), out = new Float64Array(stacks.length); a.forEach((i, k) => (out[i] = r[k])); return out;
};
// final stacks after an all-in between `who` (2 or 3 players) given the showdown order (best first); dead = chips of others in the pot
ICM.settle = (base, invest, order, dead) => {
  const f = base.slice(); const left = {}; order.forEach((p) => (left[p] = invest[p]));
  let first = true;
  while (true) {
    const inPot = order.filter((p) => left[p] > 1e-9); if (inPot.length < 1) break;
    const layer = Math.min(...inPot.map((p) => left[p]));
    let pot = layer * inPot.length; inPot.forEach((p) => (left[p] -= layer));
    if (first) { pot += dead; first = false; }
    const win = order.find((p) => inPot.includes(p)); f[win] += pot;
    if (inPot.length === 1) break;
  }
  order.forEach((p) => (f[p] += 0)); return f;
};
// the spot as the engine sees it now: per seat the chips behind (r), chips in the pot (c), total (T)
// `sh` (the shover) is put back to what he had posted before his move (blind / ante), so the same tree
// is solved whether we look before the shove (his decision) or after it (a caller's decision)
ICM.posted = (i) => (((G.hs && G.hs.posts) || []).filter((x) => x.i === i).reduce((a, x) => a + (x.v || 0), 0));
ICM.table = (sh) => {
  const r = G.p.map((q) => Math.max(0, q.stack || 0)), c = G.p.map((q) => Math.max(0, q.total || 0));
  if (sh != null && c[sh] > 0) { const p0 = Math.min(c[sh], ICM.posted(sh)); r[sh] += c[sh] - p0; c[sh] = p0; }
  return { r, c, T: r.map((x, i) => x + c[i]), pot: c.reduce((a, b) => a + b, 0) };
};
// card helpers for the Monte-Carlo three-way showdown
const SU = "shdc";
const cstr = (n) => RK[n >> 2] + SU[n & 3];
const pickCombo = (range, used) => { // a random combo from a weighted class range, avoiding dead cards
  let tot = 0; const N = S.N;
  for (let j = 0; j < N; j++) tot += range[j] * S.nCombos[j];
  for (let t = 0; t < 40; t++) {
    let x = Math.random() * tot, j = 0;
    for (; j < N; j++) { x -= range[j] * S.nCombos[j]; if (x <= 0) break; }
    if (j >= N) j = N - 1;
    const cb = S.combos[j][(Math.random() * S.combos[j].length) | 0];
    if (!used.has(cb[0]) && !used.has(cb[1])) return cb;
  }
  return null;
};
// distribution of showdown orders (best first) for hero's cards vs two ranges
ICM.order3 = (heroCards, R1, R2, n) => {
  const hc = heroCards.map((c) => RK.indexOf(c[0]) * 4 + SU.indexOf(c[1])), out = {}; let done = 0;
  for (let t = 0; t < (n || 500); t++) {
    const used = new Set(hc); const a = pickCombo(R1, used); if (!a) continue; used.add(a[0]); used.add(a[1]);
    const b = pickCombo(R2, used); if (!b) continue; used.add(b[0]); used.add(b[1]);
    const board = []; while (board.length < 5) { const x = (Math.random() * 52) | 0; if (!used.has(x)) { used.add(x); board.push(x); } }
    const bs = board.map(cstr), H = [hc, a, b].map((h) => best7(h.map(cstr).concat(bs)));
    const ord = [0, 1, 2].sort((x, y) => cmp(H[y], H[x]));
    const key = ord.join(""); out[key] = (out[key] || 0) + 1; done++;
  }
  for (const k in out) out[k] /= done || 1;
  return out;
};
// ICM Nash for a first-in shove by seat `sh` with the players behind (in order). Payoffs in prize equity.
// linear=true solves the same tree in chips (chip EV), for comparison.
const solveCache = new Map();
ICM.solve = (sh, behind, opt) => {
  opt = opt || {};
  const st = opt.prizes ? { prizes: opt.prizes } : ICM.structure(), tb = opt.tb || ICM.table(sh);
  const prizes = opt.linear || !st ? null : st.prizes;
  const util = (fin) => (prizes ? ICM.eqAt(tb.T, fin, prizes) : fin);
  const key = [sh, behind.join("."), tb.T.join("."), tb.c.join("."), prizes ? prizes.join(".") : "chips", opt.iters || 0].join("|");
  if (solveCache.has(key)) return solveCache.get(key);
  const N = S.N, K = behind.length;
  // states
  const foldAll = tb.r.slice(); foldAll[sh] += tb.pot;
  const Ufa = util(foldAll);
  const shFold = tb.r.slice(); { const bbSeat = opt.bbSeat != null ? opt.bbSeat : behind[K - 1]; if (bbSeat != null) shFold[bbSeat] += tb.pot; }
  const Ushf = util(shFold);
  const hu = behind.map((k) => {
    const m = Math.min(tb.T[sh], tb.T[k]), dead = tb.pot - tb.c[sh] - tb.c[k];
    const win = tb.r.slice(), lose = tb.r.slice();
    win[sh] = tb.T[sh] + m + dead; win[k] = tb.T[k] - m;
    lose[sh] = tb.T[sh] - m; lose[k] = tb.T[k] + m + dead;
    return { k, Uw: util(win), Ul: util(lose) };
  });
  // fictitious play
  const push = new Float64Array(N).fill(0.5), call = behind.map(() => new Float64Array(N).fill(0.2));
  const iters = opt.iters || 120, eqv = new Float64Array(N), pc = behind.map(() => new Float64Array(N)), eqc = behind.map(() => new Float64Array(N));
  const thrC = hu.map((h) => { const A = h.Ul[h.k], B = h.Uw[h.k], F = Ufa[h.k]; return A - B > 1e-12 ? (F - B) / (A - B) : 2; });
  for (let it = 1; it <= iters; it++) {
    for (let j = 0; j < N; j++) { let num = 0, den = 0; for (let i = 0; i < N; i++) { const w = S.W[j * N + i] * push[i]; num += w * S.E[j * N + i]; den += w; } eqv[j] = den > 0 ? num / den : 0.5; }
    for (let a = 0; a < K; a++) { const C = call[a], t = thrC[a]; for (let j = 0; j < N; j++) C[j] += ((eqv[j] > t ? 1 : 0) - C[j]) / (it + 1); }
    for (let a = 0; a < K; a++) { const C = call[a]; for (let i = 0; i < N; i++) { let all = 0, den = 0, num = 0; for (let j = 0; j < N; j++) { const w = S.W[i * N + j]; all += w; const wc = w * C[j]; den += wc; num += wc * S.E[i * N + j]; } pc[a][i] = all ? den / all : 0; eqc[a][i] = den ? num / den : 0.5; } }
    for (let i = 0; i < N; i++) {
      let pf = 1, ev = 0;
      for (let a = 0; a < K; a++) { const p = pc[a][i], e = eqc[a][i]; ev += pf * p * (e * hu[a].Uw[sh] + (1 - e) * hu[a].Ul[sh]); pf *= 1 - p; }
      ev += pf * Ufa[sh];
      push[i] += ((ev > Ushf[sh] ? 1 : 0) - push[i]) / (it + 1);
    }
  }
  const res = { sh, behind, push, call, hu, Ufa, Ushf, thrC, prizes, pool: prizes ? prizes.reduce((a, b) => a + b, 0) : null, tb };
  if (solveCache.size > 60) solveCache.clear();
  solveCache.set(key, res); return res;
};
const inR = (r) => { const o = new Float32Array(S.N); for (let i = 0; i < S.N; i++) o[i] = r[i] >= 0.5 ? 1 : r[i] > 0.15 ? r[i] : 0; return o; };
// overcall range of seat j after `first` called: j's own call range, only the hands that are ahead of the caller's range
ICM.ocRange = (sol, a, b) => {
  const C1 = inR(sol.call[a]), Cj = inR(sol.call[b]), o = new Float32Array(S.N);
  for (let x = 0; x < S.N; x++) if (Cj[x] && S.eqVs(x, C1).eq >= 0.5) o[x] = Cj[x];
  return o;
};
// three-way result in prize equity for `me` (one of sh/k/j) from an order distribution [me, R1 holder, R2 holder]
function u3(sol, me, p1, p2, dist, prizes) {
  const tb = sol.tb, inv = {}; [me, p1, p2].forEach((p) => (inv[p] = tb.T[p]));
  const dead = tb.pot - tb.c[me] - tb.c[p1] - tb.c[p2];
  const base = tb.r.slice(); [me, p1, p2].forEach((p) => (base[p] = 0));
  const who = [me, p1, p2]; let u = 0;
  for (const key in dist) { const order = key.split("").map((x) => who[+x]); const fin = ICM.settle(base, inv, order, dead); u += dist[key] * (prizes ? ICM.eqAt(tb.T, fin, prizes)[me] : fin[me]); }
  return u;
}
// hero's EV (prize equity) of shoving these exact cards vs folding, with up to two callers
ICM.evShove = (sol, cards, fast) => {
  const i = S.idxOf[S.key(cards[0], cards[1])], N = S.N, sh = sol.sh, K = sol.behind.length;
  let pf = 1, ev = 0, pCall = 0, pOver = 0;
  for (let a = 0; a < K; a++) {
    const C = inR(sol.call[a]); let all = 0, den = 0, num = 0;
    for (let j = 0; j < N; j++) { const w = S.W[i * N + j]; all += w; den += w * C[j]; num += w * C[j] * S.E[i * N + j]; }
    const p = all ? den / all : 0, e = den ? num / den : 0.5;
    if (p < 1e-4) continue;
    // a later player overcalls?
    let pNo = 1, evOc = 0, pOc = 0;
    for (let b = a + 1; b < K && !fast; b++) {
      const O = ICM.ocRange(sol, a, b); let oa = 0, od = 0;
      for (let j = 0; j < N; j++) { const w = S.W[i * N + j]; oa += w; od += w * O[j]; }
      const po = oa ? (od / oa) * 0.85 : 0; // a little less often: the caller's hand removes some of those combos
      if (po < 0.003) continue;
      const dist = ICM.order3(cards, C, O, 400);
      evOc += pNo * po * u3(sol, sh, sol.behind[a], sol.behind[b], dist, sol.prizes); pOc += pNo * po; pNo *= 1 - po;
    }
    const hu = e * sol.hu[a].Uw[sh] + (1 - e) * sol.hu[a].Ul[sh];
    ev += pf * p * (pNo * hu + evOc);
    pCall += pf * p; pOver += pf * p * pOc; pf *= 1 - p;
  }
  ev += pf * sol.Ufa[sh];
  return { ev, fold: sol.Ushf[sh], pCall, pOver, i };
};
// a caller's EV (prize equity) of calling the shove with these cards, players after him may overcall
ICM.evCall = (sol, a, cards, fast) => {
  const me = sol.behind[a], j = S.idxOf[S.key(cards[0], cards[1])], N = S.N, R = inR(sol.push), K = sol.behind.length;
  const { eq } = S.eqVs(j, R);
  let pNo = 1, evOc = 0;
  const myCall = new Float32Array(N); myCall[j] = 1;
  for (let b = a + 1; b < K && !fast; b++) {
    const Cj = inR(sol.call[b]), O = new Float32Array(N);
    for (let x = 0; x < N; x++) if (Cj[x] && S.E[x * N + j] >= 0.5) O[x] = Cj[x];
    let oa = 0, od = 0; for (let x = 0; x < N; x++) { const w = S.W[j * N + x]; oa += w; od += w * O[x]; }
    const po = oa ? (od / oa) * 0.85 : 0; if (po < 0.003) continue;
    const dist = ICM.order3(cards, R, O, 400);
    evOc += pNo * po * u3(sol, me, sol.sh, sol.behind[b], dist, sol.prizes); pNo *= 1 - po;
  }
  const h = sol.hu[a], hu = eq * h.Ul[me] + (1 - eq) * h.Uw[me];
  const ev = pNo * hu + evOc, fold = sol.Ufa[me];
  const need = h.Ul[me] - h.Uw[me] > 1e-12 ? (fold - h.Uw[me]) / (h.Ul[me] - h.Uw[me]) : 1;
  return { ev, fold, eq, need, pOver: 1 - pNo, rangePct: S.rangePct(R) };
};
// required equity to call in chips, for the "risk premium" line
ICM.chipNeed = (sol, a) => { const tb = sol.tb, k = sol.behind[a], m = Math.min(tb.T[sol.sh], tb.T[k]); const dead = tb.pot - tb.c[sol.sh] - tb.c[k]; return (m - tb.c[k]) / (2 * m + dead); };
const pp = (x, pool) => ISO((x >= 0 ? "+" : "") + (100 * x / pool).toFixed(2) + "%");
ICM.fmt = pp;

/* ---------- small UI helpers ---------- */
function cardHTML(c) {
  const r = c[0] === "T" ? "10" : c[0], s = c[1];
  return `<span class="opc ${s === "h" || s === "d" ? "red" : ""}${s === "d" ? " dia" : ""}${s === "c" ? " clb" : ""}"><b>${r}</b><i>${SUITS[s]}</i></span>`;
}
function sampleCards(key) { // concrete two cards for a class, for display
  const a = key[0], b = key[1], ss = "shdc", s1 = ss[(Math.random() * 4) | 0];
  if (a === b) { let s2; do s2 = ss[(Math.random() * 4) | 0]; while (s2 === s1); return [a + s1, b + s2]; }
  if (key[2] === "s") return [a + s1, b + s1];
  let s2; do s2 = ss[(Math.random() * 4) | 0]; while (s2 === s1); return [a + s1, b + s2];
}
// 13x13 grid. fn(i) -> {cls, txt?}
function gridHTML(fn, opts) {
  opts = opts || {};
  let h = `<div class="opgrid${opts.paint ? " paint" : ""}" ${opts.id ? `id="${opts.id}"` : ""}>`;
  for (let i = 0; i < 169; i++) { const c = fn(i) || {}; h += `<div class="opcell ${c.cls || ""}" data-i="${i}" title="${S.classes[i]}">${c.txt != null ? c.txt : S.classes[i]}</div>`; }
  return h + "</div>";
}
function posName(behind, tableSize) {
  const n = tableSize || Math.max(behind + 1, 6);
  const names = { 1: "SB", 2: "BTN", 3: "CO", 4: "HJ", 5: n <= 6 ? "UTG" : "LJ", 6: n <= 7 ? "UTG" : "UTG+2", 7: n <= 8 ? "UTG" : "UTG+1", 8: "UTG" };
  return names[behind] || "UTG";
}

/* =====================================================================
   2. HERO PROFILE  (what the bots learn about the student)
   ===================================================================== */
const LEAKS = {
  foldCbet:   { he: "מקפל יותר מדי מול c-bet", stat: ["cbetFold", "cbetFaced"], min: 4, test: (r) => r >= 0.6, fix: "תגן יותר מול c-bet: עם זוג, דרואו או שני אוברקארדס ממשיכים. מול הימור של שליש קופה צריך להמשיך עם בערך 75% מהטווח." },
  foldBarrel: { he: "מקפל יותר מדי בטרן ובריבר", stat: ["barrelFold", "barrelFaced"], min: 4, test: (r) => r >= 0.6, fix: "לפני כל פולד תבדוק את המחיר. מול הימור של חצי קופה מספיק לנצח 25% מהפעמים." },
  station:    { he: "משלם יותר מדי", stat: ["barrelFold", "barrelFaced"], min: 5, test: (r) => r <= 0.25, fix: "כשמהמרים לך בטרן ובריבר, רוב הטווח של היריב הוא ואליו. תקפל ידיים חלשות - בריבר יש פחות בלופים מאשר בטרן." },
  foldSteal:  { he: "מוותר על ה-BB מול סטילים", stat: ["stealFold", "stealFaced"], min: 4, test: (r) => r >= 0.7, fix: "מול פתיחה מה-BTN או מה-SB, ה-BB צריך להגן עם כ-40% עד 50% מהידיים." },
  fold3bet:   { he: "מקפל יותר מדי מול 3-bet", stat: ["f3Fold", "f3Faced"], min: 3, test: (r) => r >= 0.65, fix: "אם אחרי פתיחה מקפלים יותר מ-60% מול 3-bet, הבוטים מרוויחים עם כל יד. תמשיך עם ידיים חזקות, ובעמדה גם עם מחוברים סוטד וזוגות קטנים." },
  loose:      { he: "משחק יותר מדי ידיים", stat: ["vpip", "hands"], min: 12, test: (r) => r >= 0.42, fix: "תיכנס לפחות קופות, בעיקר מעמדה מוקדמת." },
  nit:        { he: "משחק מעט מדי ידיים", stat: ["vpip", "hands"], min: 15, test: (r) => r <= 0.13, fix: "הבוטים לוקחים לך את הבליינדים כי אתה כמעט לא נכנס לקופות. תפתח רחב יותר מה-BTN ומה-CO." },
};
function newProfile() { return { hands: 0, vpip: 0, pfr: 0, cbetFaced: 0, cbetFold: 0, barrelFaced: 0, barrelFold: 0, stealFaced: 0, stealFold: 0, f3Faced: 0, f3Fold: 0, shoveOpp: 0, shoves: 0 }; }
OPRO.leaks = function (prof) {
  const out = [];
  for (const id in LEAKS) {
    const L = LEAKS[id], n = prof[L.stat[1]] || 0;
    if (n < L.min) continue;
    const r = (prof[L.stat[0]] || 0) / n;
    if (L.test(r)) out.push({ id, rate: r, n, he: L.he, fix: L.fix });
  }
  // a station and a barrel-folder cannot both be true
  return out;
};
function profileFromHand(H, hero, posAt, prof) {
  const acts = H.acts || [];
  const pre = acts.filter((a) => a.st === "PREFLOP");
  prof.hands++;
  const heroPre = pre.filter((a) => a.i === hero);
  if (heroPre.some((a) => a.t === "call" || a.t === "raise" || a.t === "bet")) prof.vpip++;
  if (heroPre.some((a) => a.t === "raise" || a.t === "bet")) prof.pfr++;
  // steal faced: first raise from CO/BTN/SB with no voluntary action before it, hero in the blinds
  const firstVol = pre.findIndex((a) => a.t === "call" || a.t === "raise" || a.t === "bet");
  if (firstVol >= 0) {
    const f = pre[firstVol];
    if ((f.t === "raise" || f.t === "bet") && f.i !== hero && ["CO", "BTN", "SB"].includes(posAt[f.i]) && ["SB", "BB"].includes(posAt[hero])) {
      const r = pre.slice(firstVol + 1).find((a) => a.i === hero);
      if (r && !pre.slice(firstVol + 1, pre.indexOf(r)).some((a) => a.t === "raise" || a.t === "call")) { prof.stealFaced++; if (r.t === "fold") prof.stealFold++; }
    }
  }
  // fold to 3-bet: hero raised, someone re-raised, hero's next action
  const hRaise = pre.findIndex((a) => a.i === hero && (a.t === "raise" || a.t === "bet"));
  if (hRaise >= 0) {
    const re = pre.findIndex((a, k) => k > hRaise && a.i !== hero && (a.t === "raise" || a.t === "bet"));
    if (re >= 0) { const r = pre.find((a, k) => k > re && a.i === hero); if (r) { prof.f3Faced++; if (r.t === "fold") prof.f3Fold++; } }
  }
  // preflop aggressor
  let pfa = null; pre.forEach((a) => { if (a.t === "raise" || a.t === "bet") pfa = a.i; });
  // postflop: first bet faced each street
  for (const st of ["FLOP", "TURN", "RIVER"]) {
    const sa = acts.filter((a) => a.st === st);
    const b = sa.findIndex((a) => a.i !== hero && (a.t === "bet" || a.t === "raise"));
    if (b < 0) continue;
    const r = sa.find((a, k) => k > b && a.i === hero);
    if (!r) continue;
    if (st === "FLOP" && sa[b].i === pfa && pfa !== hero) { prof.cbetFaced++; if (r.t === "fold") prof.cbetFold++; }
    if (st !== "FLOP") { prof.barrelFaced++; if (r.t === "fold") prof.barrelFold++; }
  }
}

/* =====================================================================
   3. LIVE COACH  (grades every hero decision against bots)
   ===================================================================== */
const C = (OPRO.coach = {
  cfg: LS.get("op_coach_cfg", { on: true, pauseOnMistake: false, open: false }),
  hand: null, last: null, session: null,
});
C.save = () => LS.set("op_coach_cfg", C.cfg);
function soloHero() { try { return typeof heroSeat === "function" ? heroSeat() : null; } catch (e) { return null; } }
function startTotal(q) { return (q.stack || 0) + (q.total || 0); }
function anteOn() { return G && G.bba > 0; }

// what the player did, with the real amount: "אול-אין 3.9BB", "רייז ל-2.2BB", "משלם 1BB", "צ'ק"
function actLabel(type, c, q, target, bb) {
  const f = (v) => (Math.round((v / bb) * 10) / 10) + "BB";
  if (type === "fold") return "פולד";
  if (type === "call") return !c ? "צ'ק" : c >= q.stack ? "אול-אין " + f(q.bet + q.stack) : "משלם " + f(c);
  if (type === "jam") return "אול-אין " + f(q.bet + q.stack);
  return (G.maxBet > 0 ? "רייז ל-" : "הימור ") + f(target || 0);
}
// position of a seat in this hand: fixed when the cards were dealt, so an all-in blind or shover does not shift the seats
// the seat name the table shows (UTG, UTG+1, LJ, HJ, CO, BTN, SB, BB); the coach writes this, the logic uses seatCat
function seatName(i) { try { const hs = G.hs; if (typeof posLabels === "function" && hs && hs.inHand) { const n = posLabels(G.n, hs.inHand, hs.sbSeat, hs.bbSeat)[i]; if (n) return n; } } catch (e) {} return seatCat(i); }
function seatCat(i) { return (G._opPos && G._opPos.hand === G.hand && G._opPos.map[i]) || GTO.pos(i).cat; }
// bounty tournament: a push/fold answer that did not count the bounties is only an estimate
function pkoNote(d) {
  if (!G.bountyOn || d.pko || !(d.src === "chip" || d.src === "icm") || d.street !== "PREFLOP") return;
  d.estimate = true; d.exact = false; d.loss = 0; d.lossPct = 0;
  if (d.grade === "mistake") d.grade = "inaccuracy";
  d.text = (d.text || "") + " בטורניר באונטי החישוב הזה לא כולל את הבאונטים, אז הציון רך.";
}
/* ---- a carried mistake ("טעות נגררת"): once the hand should not have been played (or continued), money put in later
   without improving is part of the same mistake. The first clear mistake in the hand is the root; later calls, bets and
   raises with no pair and no real draw are marked as carried from it and count toward it, not as new leaks. A fold stops
   the loss and is fine. If the board changes the hand (a pair or better, or a strong draw), the decision is graded on its
   own, and the note says the root is still the main mistake. ---- */
const STHE = { PREFLOP: "פריפלופ", FLOP: "פלופ", TURN: "טרן", RIVER: "ריבר" };
function chainCheck(d, prior, q) {
  if (!prior || !prior.length) return;
  const root = prior.find((x) => x.type !== "fold" && !x.carried && (x.lvl === "mistake" || x.lvl === "blunder") && !x.exploit);
  if (!root) return;
  const from = STHE[root.street] || "";
  d.root = root.street;
  if (d.type === "fold") { if (d.lvl && d.lvl === "best" || d.lvl === "good") d.text = (d.text || "") + ` פולד כאן עוצר את ההפסד מהטעות ב${from}.`; return; }
  if (d.type === "call" && !(d.c > 0)) return; // a free check costs nothing
  if (!d.lvl && d.type === "call") return; // an ungraded call keeps its own note
  let made = 0, dr = 0;
  if (G.board && G.board.length >= 3) { try { made = GTO.made(q.hole, G.board); dr = G.street === "RIVER" ? 0 : drawStrength(q.hole, G.board); } catch (e) {} }
  if (made >= 0.26 || dr > 0.3) { d.text = (d.text || "") + ` היד השתפרה בבורד, אז ההחלטה הזו נבדקת לגופה. הטעות העיקרית ביד נשארת ב${from}: ${root.label} עם ${root.key}.`; return; }
  d.carried = root.street; root.chain = (root.chain || 0) + 1;
  if (!d.lvl) { d.soft = true; d.w = 0.6; d.dir = "loose"; d.diff = 1; d.src = d.src || "approx"; }
  if (d.lvl !== "mistake" && d.lvl !== "blunder") { d.lvl = "mistake"; d.grade = "mistake"; d.best = "פולד"; }
  d.exploit = null; d.sure = true; d.score = LV.mistake.s; d.spotId = root.spotId || d.spotId; d.trivial = false;
  d.text = `טעות נגררת מה${from}: ${root.label} עם ${root.key} היה הטעות העיקרית, וכל כסף שנכנס אחר כך בלי זוג ובלי דרואו ממשיך אותה. ` + (d.text || "");
}
function capture(type, target) {
  const hero = soloHero();
  if (hero == null || !G || G.paused || G.ended || G.current !== hero || revealSeat !== G.current) return;
  const q = G.p[hero], c = callAmt(hero), bb = G.bb;
  if (!q.hole || q.hole.length !== 2) return;
  if (type === "check") type = "call";
  if (type === "fold" && c === 0) type = "call";
  if (type === "raise" && target >= q.bet + q.stack) type = "jam";
  const d = { hand: G.hand, street: G.street, type, label: actLabel(type, c, q, target, bb), c: Math.min(c, q.stack), pot: G.pot, bbv: bb, key: S.key(q.hole[0], q.hole[1]), hole: q.hole.slice(), board: G.board.slice(), pos: seatCat(hero), posName: seatName(hero) };
  if (type === "call" && c > 0 && c >= q.stack) d.allIn = true;
  try { grade(d, hero, q, c, bb, type, target); pkoNote(d); } catch (e) { console.warn("coach grade", e); d.grade = "info"; d.text = "לא הצלחתי לנתח את ההחלטה הזו."; }
  if (d.text) d.text = rdTxt(d.text); // on the screen, in the reports and in the summary mail
  try { rate(d); exploitCheck(d, hero); personaCheck(d, hero); } catch (e) { console.warn("coach rate", e); }
  if (!C.hand || C.hand.hand !== G.hand) C.hand = { hand: G.hand, decisions: [], exploits: [] };
  if (C.hand.effBB == null) { try { const ot = G.p.map((x, j) => j).filter((j) => j !== hero && !G.p[j].fold && G.p[j].hole && G.p[j].hole.length === 2); if (ot.length) C.hand.effBB = Math.round((Math.min(startTotal(q), Math.max(...ot.map((j) => startTotal(G.p[j])))) / bb) * 10) / 10; } catch (e) {} }
  try { chainCheck(d, C.hand.decisions, q); } catch (e) {}
  try { trackShove(d); } catch (e) {}
  C.hand.decisions.push(d);
}

// seats after `seat` in acting order that still hold cards; `foldedBefore` = seats that folded before that point
function seatsAfter(seat, foldedBefore) {
  const out = [], n = G.p.length;
  for (let k = 1; k < n; k++) { const x = (seat + k) % n, q = G.p[x]; if (q && q.hole && q.hole.length === 2 && !(foldedBefore && foldedBefore.has(x))) out.push(x); }
  return out;
}
const SRC = { icm: "ICM לפי מבנה הפרסים", chip: "נאש ב-chip EV", range: "טבלת טווחים (קירוב)", approx: "הערכת אקוויטי (קירוב)", board: "כללי בורד לטורנירים (קירוב)", math: "חישוב מדויק", theory: "עקרונות ממחקר סולבר בטורנירים (קירוב)", pro: "ניתוח של יד אמיתית" };
function grade(d, hero, q, c, bb, type, target) {
  const acts = (G.hs && G.hs.acts) || [];
  const live = G.p.map((p, i) => i).filter((i) => !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  const others = live.filter((i) => i !== hero);
  const ante = anteOn();
  if (G.street === "PREFLOP") {
    const pre = acts.filter((a) => a.st === "PREFLOP");
    const raises = pre.filter((a) => a.t === "raise" || a.t === "bet");
    const calls = pre.filter((a) => a.t === "call");
    const heroActed = pre.some((a) => a.i === hero);
    const effBB = Math.min(startTotal(q), Math.max(...others.map((i) => startTotal(G.p[i])))) / bb;
    // ---- the hero opened, one player went all-in over the open, nobody else is in, 8-60BB: call or fold.
    // How wide such an all-in is depends on the player: an all-in-or-fold solution (wide) and the all-in shares of full solutions,
    // where he also pays and makes small re-raises (narrow). A clear answer is one that holds against both; when they disagree,
    // both actions are fine. The price is the real one of the hand, in prize money when the game pays by places.
    const rjI = others.length === 1 ? others[0] : -1;
    if (rjI >= 0 && raises.length === 2 && raises[0].i === hero && raises[1].i === rjI && !calls.length && G.p[rjI].allin && effBB > 8 && effBB <= 60 &&
      !(typeof isCashMode === "function" && isCashMode()) && (type === "fold" || type === "call" || type === "jam")) {
      const og = { EP: "EP", HJ: "HJ", CO: "CO", BTN: "BTN", SB: "SB" }[d.pos];
      if (og) {
        const N = S.N, hi = S.idxOf[d.key], nc = S.nCombos, vs = seatCat(rjI), icm = ICM.on();
        const osz = Math.max(2, Math.round(((raises[0].to || q.bet) / bb) * 10) / 10), F = T3.overJam(og, vs, osz, effBB, og === "SB" ? 0 : leftAfter(pre, raises[0]));
        const share = (X) => { let t = 0; for (let j = 0; j < N; j++) t += X[j] * nc[j]; return t / 1326; };
        const D = allInNeed(hero, rjI), need = D.need, win = D.win / bb, ev = (e) => (e - need) * win;
        const eW = S.eqVs(hi, F.wide).eq, eN = S.eqVs(hi, F.narrow).eq, lo = Math.min(eW, eN), hiE = Math.max(eW, eN), eq = F.e[hi];
        const right = ev(lo) > 0.05 ? "call" : ev(hiE) < -0.05 ? "fold" : "", mine = type === "fold" ? "fold" : "call", ok = !right || mine === right;
        // the clear gap: what the wrong action loses against the range that is kinder to it
        const gap = right === "call" ? ev(lo) : right === "fold" ? -ev(hiE) : 0, exact = !!right && vs === "BB" && ante && !icm && effBB <= 30;
        d.src = "chip"; d.exact = exact; d.margin = right === "call" ? gap : right === "fold" ? -gap : ev(eq); d.spotId = "vs3bet"; d.best = right === "call" ? "משלם" : right === "fold" ? "פולד" : "";
        d.loss = !ok ? gap : 0; d.grade = ok ? "good" : gap > 0.3 ? "mistake" : "inaccuracy";
        if (!exact) { d.estimate = true; if (!ok && gap > 0.6 && !icm) d.sure = true; }
        if (type !== "fold" && D.c >= q.stack) d.allIn = true;
        const p1 = share(F.narrow), p2 = share(F.wide), P = (x) => (x < 0.02 ? pct(x, 1) : pct(x));
        d.text = `${d.key} מ-${d.posName || d.pos}: פתחת ל-${osz}BB, ו-${seatName(rjI)} עשה אול-אין של ${(G.p[rjI].bet / bb).toFixed(1)}BB. כדי לשלם צריך ${pct(need)} אקוויטי${icm && need > D.chip + 0.005 ? ` (${pct(D.chip)} בצ'יפים, והשאר בגלל הפרסים)` : ""}.` +
          ` כמה ידיים עושות כאן אול-אין תלוי בשחקן: בערך ${P(p1)} אצל מי שגם משלם וגם עושה 3-bet קטן, ו-${P(p2)} אצל מי שרק עושה אול-אין או מקפל. מול הטווח הצר יש לך ${pct(eN)}, מול הרחב ${pct(eW)}.` +
          (right === "call" ? ` התשלום מרוויח מול שניהם, לפחות ${bbf(ev(lo))}.` : right === "fold" ? ` התשלום מפסיד מול שניהם, לפחות ${bbf(-ev(hiE)).replace("+", "")}.` : " זה קרוב ותלוי ביריב, ושתי הפעולות סבירות.") +
          (icm ? " הטווחים חושבו בצ'יפים, אז במבנה הפרסים הזה זו הערכה." : vs !== "BB" || effBB > 30 ? " הטווחים כאן הם הערכה." : "") + (!ante ? " החישוב מניח אנטה של BB, אז בלי אנטה זו הערכה." : "");
        return;
      }
    }
    // ---- the hero re-raised and the opener went all-in: call or fold, against the all-in range of the opener's model (an estimate, so a soft grade)
    if (rjI >= 0 && raises.length === 3 && raises[1].i === hero && raises[0].i === rjI && raises[2].i === rjI && !calls.length && G.p[rjI].allin && ante && effBB >= 16 && effBB <= 100 &&
      !(typeof isCashMode === "function" && isCashMode()) && (type === "fold" || type === "call" || type === "jam")) {
      const F = T3.face(seatCat(rjI), seatCat(hero), raises[1].to / bb, raises[0].to / bb, effBB, leftAfter(pre, raises[0]), ICM.on());
      if (F) {
        const D = allInNeed(hero, rjI), eq = S.eqVs(S.idxOf[d.key], F.J).eq, gap = eq - D.need, mine = type === "fold" ? "fold" : "call", right = gap > 0.03 ? "call" : gap < -0.03 ? "fold" : "", ok = !right || mine === right;
        d.src = "approx"; d.estimate = true; d.spotId = "vs4bet"; d.eq = eq; d.need = D.need; d.best = right === "call" ? "משלם" : right === "fold" ? "פולד" : "";
        d.grade = ok ? "good" : Math.abs(gap) > 0.1 ? "mistake" : "inaccuracy";
        if (type !== "fold" && D.c >= q.stack) d.allIn = true;
        d.text = `${d.key} מ-${d.posName || d.pos}: עשית 3-bet ל-${(raises[1].to / bb).toFixed(1).replace(/\.0$/, "")}BB, ו-${seatName(rjI)} עשה אול-אין. כדי לשלם צריך ${pct(D.need)} אקוויטי${D.icm && D.need > D.chip + 0.005 ? ` (${pct(D.chip)} בצ'יפים, והשאר בגלל הפרסים)` : ""}.` +
          ` מול הטווח המשוער שלו יש לך ${pct(eq)}.` + (!right ? " זה קרוב, ושתי הפעולות סבירות." : right === "call" ? " התשלום מרוויח." : " התשלום מפסיד.") + " הטווח שלו הוא הערכה, אז הציון רך.";
        return;
      }
    }
    // ---- deep stacks (>25bb): grade against the solver-style range tables
    if (effBB > 25 || (effBB > 8 && d.pos === "BB") || (effBB >= 16 && raises.length >= 2)) {
      const sp = deepSpot(hero);
      if (sp) {
        const fw = Math.max(0, 1 - sp.agg - sp.call);
        // a first-in all-in deeper than 25BB is its own play, not a small raise: solvers almost never open all-in here
        // (the SB table keeps its own small all-in share)
        const openJam = sp.spot === "open" && (type === "jam" || (type === "raise" && target >= (q.bet + q.stack) * 0.5));
        const jw = openJam && sp.sbm ? (sp.sbm.m[d.key] || {}).jam || 0 : 0;
        // an all-in over an open, deeper than 25BB: also its own play. The published solutions have a few of them up to 50BB, from the
        // blinds, and none from 60BB up
        const overJam = sp.spot === "vsOpen" && effBB > 25 && (type === "jam" || (type === "raise" && target >= (q.bet + q.stack) * 0.6));
        const apart = openJam || overJam, jw2 = overJam ? sp.jamW || 0 : jw;
        const cls = type === "fold" ? "fold" : (type === "call" ? "call" : apart ? "jam" : "agg");
        const wOf = { agg: apart ? Math.max(0, sp.agg - jw2) : sp.agg, call: sp.call, fold: sp.spot === "vsLimp" ? 0 : fw };
        if (apart) wOf.jam = jw2;
        const names = { agg: overJam && !sp.sizeTxt ? "3-bet קטן" : sp.aggName + (sp.sizeTxt ? " ל-" + sp.sizeTxt : ""), call: sp.spot === "open" ? "לימפ" : c ? "משלם" : "צ'ק", fold: "פולד", jam: "אול-אין" };
        const best = Object.keys(wOf).sort((x, y) => wOf[y] - wOf[x])[0];
        const mine = wOf[cls];
        const spotTxt = { open: "פתיחה ראשונה", vsOpen: sp.over ? "מול פתיחה ותשלום" : "מול רייז פתיחה", vsLimp: "מול לימפ של ה-SB", vsIso: "אחרי לימפ, מול רייז של ה-BB", vs3bet: sp.face && sp.face.sq ? "מול סקוויז (3-bet אחרי שמישהו שילם)" : "מול 3-bet", vsSqueeze: "שילמת על הפתיחה, ועכשיו מול סקוויז (3-bet אחרי תשלום)", vs4bet: "מול 4-bet", vs5bet: "מול 5-bet", cold: "קופה עם כמה רייזים" }[sp.spot];
        const mix = sp.mixTxt || ["agg", "call", "fold", "jam"].filter((x) => wOf[x] > 0.005).map((x) => `${names[x]} ${Math.round(wOf[x] * 100)}%`).join(" · ");
        // a fold is weighed against every way of going on. Between paying and re-raising with a hand that goes on, the split of each
        // single hand is our approximation, so the other way is an inaccuracy at most. An all-in from 60BB up is a mistake with any hand
        const way = (cls === "call" || cls === "agg") && wOf.fold <= 0.15, splitFold = cls === "fold" && !!sp.split && wOf.fold < 0.25;
        d.best = splitFold ? "" : names[best]; d.estimate = true; d.src = "range";
        d.range = { spot: sp.spot, w: wOf, k: cls, near: cls === "fold" && sp.edge != null ? sp.edge : !!sp.near };
        if (way) d.range.way = 1; if (splitFold) d.range.split = 1; if (overJam && jw2 < 0.05) d.range.over = effBB >= (sp.over ? 100 : 60) ? 2 : 1;
        d.grade = rangeGrade(d.range);
        d.text = `${spotTxt}, ${d.key} מ-${d.posName || d.pos}, עומק ${effBB.toFixed(0)}BB. ${sp.bbd ? `לפי מודל ההגנה מה-${sp.bbd.hero || "BB"}` : sp.over || (sp.face && sp.face.sq) ? "לפי הערכה שבנויה על פתרונות סולבר" : sp.t3 || sp.face ? "לפי התדירויות של פתרונות סולבר" : sp.bvl ? "לפי מודל ה-BB מול לימפ" : sp.sbi ? "לפי חישוב מחיר הקופה" : "לפי טבלת הטווחים"}: ${mix || "פולד 100%"}.` +
          (d.range.over ? ` אול-אין מול פתיחה${sp.over ? " ותשלום" : ""} בעומק הזה: ${d.range.over > 1 ? "בפתרונות הסולבר זה כמעט לא קיים. 3-bet קטן משיג את אותו פולד ומסכן הרבה פחות." : "הסולברים עושים את זה מעט, ולא עם היד הזו."}` : "") +
          (openJam && jw < 0.05 ? " אול-אין כפתיחה ראשונה בעומק הזה: הסולברים כמעט לא עושים את זה מעל 25BB. רייז קטן מרוויח יותר עם הידיים החזקות ומסכן פחות עם החלשות." : "") +
          (sp.bvl ? " עם ידיים חזקות עושים רייז לוואליו, ובשאר גם צ'ק וגם רייז מתאימים." : "") +
          (sp.sbi ? ` ${sp.freq} החלוקה לידיים היא הערכה.` : "") +
          (splitFold ? " על היד הזו הפתרונות שפורסמו חלוקים: בחלק מהם ממשיכים איתה ובחלק מקפלים, אז גם פולד סביר." : d.grade === "good" ? (mine < 0.95 ? " את היד הזו משחקים בכמה דרכים, וההחלטה שלך אחת מהן." : " ההחלטה תואמת את הטווח.") : ` הפעולה המועדפת כאן: ${names[best]}.`) +
          (way && d.grade !== "good" && wOf[best] >= 0.85 ? " שתי הפעולות ממשיכות עם היד, אז זה לכל היותר אי-דיוק." : "") +
          (sp.spot === "vs4bet" && effBB >= 120 && cls === "fold" && sp.call > 0.3 ? " בעומק כזה ומול 4-bet קטן, המחיר טוב והעמדה שווה הרבה - מגינים רחב." : "") +
          (sp.spot === "open" && effBB >= 150 && cls === "agg" && /o$/.test(d.key) && mine < 0.25 ? " בעומק גדול ידיים אופסוט חלשות נשלטות ומפסידות קופות גדולות." : "") +
          (sp.bbd || sp.t3 || sp.face ? ` ${sp.freq} החלוקה לידיים היא קירוב.` : "") +
          ((sp.bbd || sp.t3 || sp.face) && ICM.on() ? " ליד הכסף ובשולחן הגמר עושים פחות אול-אין ומשלמים פחות מול 3-bet, והטבלה כבר מתחשבת בזה בקירוב." : "") +
          (sp.live ? ` (טווח פתיחה בטורניר עם אנטה, ${sp.live.lbl}: בערך ${sp.live.pct}% מהידיים מהמקום הזה.)` : "");
        return;
      }
    }
    // ---- one open, no callers, hero 25BB or less: all-in or fold, from the re-steal solve (chip EV)
    if (raises.length === 1 && !calls.length && !heroActed && effBB <= 25 && !G.p[raises[0].i].allin) {
      const oi = raises[0].i, og = seatCat(oi), allInCall = type === "call" && c >= q.stack, nearAll = type === "call" && !allInCall && (q.stack - c <= bb || effBB <= 3);
      const asJam = type === "jam" || allInCall || nearAll || (type === "raise" && target >= (q.bet + q.stack) * 0.5);
      if (["EP", "HJ", "CO", "BTN", "SB"].includes(og) && (type === "fold" || asJam)) {
        const dealt = G.p.filter((x) => x.hole && x.hole.length === 2).length, n = Math.max(3, Math.min(9, dealt));
        const T = Array(n).fill(startTotal(q) / bb), t = RS.table({ n, op: og, stacks: T });
        T[t.a] = startTotal(G.p[oi]) / bb; T[t.h] = startTotal(q) / bb;
        const osz = Math.max(2, Math.round((G.p[oi].bet / bb) * 10) / 10), sol = RS.solve({ op: og, o: osz, n, stacks: T }, null), i = S.idxOf[d.key];
        const diff = sol.ev[i], right = diff > 0 ? "jam" : "fold", mine = type === "fold" ? "fold" : "jam", soft = d.pos !== "BB" || ICM.on() || !anteOn();
        const close = Math.abs(diff) < 0.05;
        d.src = "chip"; d.exact = !soft; d.margin = diff; d.best = close ? "" : right === "jam" ? "אול-אין" : "פולד";
        d.loss = !soft && !close && mine !== right ? Math.abs(diff) : 0;
        d.grade = close || mine === right ? "good" : soft ? "inaccuracy" : d.loss > 0.3 ? "mistake" : "inaccuracy";
        if (soft) d.estimate = true;
        d.text = `${d.key} מ-${d.posName || d.pos} עם ${effBB.toFixed(1)}BB מול פתיחה ל-${osz}BB מ-${seatName(oi)}. לפי פתרון אול-אין או פולד (chip EV): אול-אין ${bbf(diff)} לעומת פולד.` +
          ` הוא משלם בערך ${pct(1 - sol.pf[i])} מהפעמים, ומול הטווח שהוא משלם יש לך ${pct(sol.eqC[i])}.` +
          (close ? " זה קרוב מאוד, ושתי הפעולות סבירות." : "") +
          (d.pos !== "BB" ? " החישוב מניח שהשחקנים שאחריך מקפלים, אז זו הערכה." : "") +
          (ICM.on() ? " החישוב בלי ICM, אז במבנה הפרסים הזה זו הערכה." : "") + (!anteOn() ? " החישוב מניח אנטה של BB, אז בלי אנטה זו הערכה." : "") +
          (allInCall ? ` עם ${(startTotal(q) / bb).toFixed(1)}BB כל תשלום הוא אול-אין, אז זו החלטת פוש או פולד.` : nearAll ? " תשלום כאן משאיר כמעט כלום מאחור, אז הוא נבדק כמו אול-אין." : "");
        return;
      }
      // a flat call of the open (not all-in) from any seat but the BB with a hand outside every playing range: a clear mistake
      if (type === "call" && !asJam && d.pos !== "BB" && !wIn(DR.BBA.late, d.key) && !wIn(DR.SBL, d.key)) {
        d.grade = "mistake"; d.sure = true; d.src = "range"; d.estimate = true; d.best = "פולד";
        d.text = `${d.key} מ-${d.posName || d.pos} עם ${effBB.toFixed(0)}BB מול פתיחה מ-${seatName(oi)}. היד הזו מחוץ לכל טווח משחק: היא לא בטווח ההגנה הרחב של ה-BB, שמקבל את המחיר הכי טוב ליד הזו, וגם לא בטווח הלימפ של ה-SB. תשלום כאן מפסיד. פולד.`;
        return;
      }
    }
    // ---- first in
    if (!raises.length && !calls.length && !heroActed && d.pos !== "BB") {
      const behind = others.length;
      // a call of the whole stack is an all-in; a limp that leaves 1BB or less behind is graded against the all-in too
      const allInCall = type === "call" && c > 0 && c >= q.stack, nearLimp = type === "call" && c > 0 && !allInCall && q.stack - c <= bb;
      const xbb = (startTotal(q) / bb).toFixed(1).replace(/\.0$/, "");
      const tail = allInCall ? ` עם ${xbb}BB כל תשלום הוא אול-אין, אז זו החלטת פוש או פולד.`
        : nearLimp ? ` עם ${xbb}BB לימפ משאיר כמעט כלום מאחור. כאן אול-אין עדיף: הוא לוקח את הקופה כשכולם מקפלים.` : "";
      const soften = () => { if (nearLimp && d.best === "אול-אין") { d.loss = 0; d.lossPct = 0; d.grade = "inaccuracy"; d.estimate = true; } if (tail) d.text += tail; };
      if (effBB <= 25 && (type === "fold" || type === "jam" || allInCall || nearLimp || (type === "raise" && target >= (q.bet + q.stack) * 0.5))) {
        if (ICM.on()) {
          const order = seatsAfter(hero, new Set(G.p.map((x, k) => k).filter((k) => G.p[k].fold)));
          const sol = ICM.solve(hero, order), r = ICM.evShove(sol, q.hole), diff = r.ev - r.fold, pool = sol.pool, shove = type !== "fold";
          const chip = S.evShove(S.idxOf[d.key], behind, Math.max(1, effBB), ante), chipRight = chip.ev - chip.fold > 0 ? "jam" : "fold";
          const right = diff > 0 ? "jam" : "fold", lossPct = 100 * Math.abs(diff) / pool;
          d.exact = true; d.src = "icm"; d.marginPct = 100 * diff / pool; d.best = right === "jam" ? "אול-אין" : "פולד";
          d.lossPct = (shove ? right === "fold" : right === "jam") && lossPct >= 0.1 ? lossPct : 0;
          d.grade = d.lossPct >= 0.5 ? "mistake" : d.lossPct > 0 ? "inaccuracy" : "good";
          d.spot = { kind: "icmpush", range: sol.push, i: r.i, st: effBB };
          const st0 = ICM.structure();
          d.text = `${d.key} מ-${d.posName || d.pos} עם ${effBB.toFixed(1)}BB, ${order.length === 1 ? "שחקן אחד" : order.length + " שחקנים"} אחריך, ${st0.he}. לפי ICM: אול-אין ${pp(r.ev - r.fold, pool)} מהפרסים לעומת פולד` +
            ` (תשלום ב-${pct(r.pCall)} מהפעמים${r.pOver >= 0.01 ? `, ובערך ${pct(r.pOver)} גם שחקן שני נכנס` : ""}).` +
            (chipRight !== right ? ` בלי ICM \u200f(chip EV) התשובה הייתה ${chipRight === "jam" ? "אול-אין" : "פולד"}: ${right === "fold" ? "על הבאבל הסיכון להיפסל שווה יותר מהצ'יפים שתרוויח." : "כאן הלחץ של ה-ICM על היריבים עובד לטובתך."}` : " גם בלי ICM (chip EV) זו אותה תשובה.");
          if (type === "raise") d.text += " ההימור שלך גדול מחצי מהערימה, אז נחשב אותו כמו אול-אין.";
          soften(); return;
        }
        const foldedNow = new Set(G.p.map((x, k) => k).filter((k) => G.p[k].fold)), heroT = startTotal(q);
        const sts = seatsAfter(hero, foldedNow).map((k) => Math.min(heroT, startTotal(G.p[k])) / bb);
        const uneven = sts.some((x) => Math.abs(x - effBB) > 0.5);
        const i = S.idxOf[d.key], st = Math.max(1, effBB), v = S.pushVerdict(i, behind, st, ante, CLOSE, sts.length === behind ? sts : null), r = v.r;
        const diff = v.d, thr = S.pushMax(ante, behind, i), shove = type !== "fold";
        const right = v.right, oc = v.oc === "cut", out = v.oc === "out";
        d.exact = !oc && !out; d.src = "chip"; d.margin = out ? -Math.abs(diff) : diff; d.ev = { shove: r.ev, fold: r.fold };
        d.best = right === "jam" ? "אול-אין" : "פולד";
        // 3BB or less: the answer leans on who calls and on the blinds next hand, so a small gap counts both ways
        const tiny = st <= 3 && !out && Math.abs(diff) < 0.3;
        d.loss = !oc && !out && !tiny && (shove ? right === "fold" : right === "jam") && Math.abs(diff) >= CLOSE ? Math.abs(diff) : 0;
        d.grade = d.loss > 0.3 ? "mistake" : d.loss > 0 || (out && shove) ? "inaccuracy" : "good";
        if (oc || out || tiny) { d.estimate = true; d.exact = false; }
        d.spot = { kind: "push", behind, st, ante, i };
        const who = `${d.key} מ-${d.posName || d.pos} עם ${st.toFixed(1)}BB ${behind === 1 ? "ושחקן אחד" : "ו-" + behind + " שחקנים"} אחריך.`;
        d.text = out || oc
          ? `${who} בטבלת נאש, שסופרת רק משלם אחד, היד הזו בטווח הפוש (EV של אול-אין ${bbf(r.ev)} לעומת ${bbf(r.fold)} בפולד). ${out ? "עם הרבה שחקנים אחריך יש גם סיכוי לשני משלמים, ולכן היד הזו מחוץ לטווח: מקפלים." : S.OC_TXT}`
          : `${who} ${(right === "jam") === (thr >= st - 1e-9) && !uneven ? `לפי נאש: ${thr ? `עושים פוש עם היד הזו עד ${thr}BB` : "היד הזו לא בטווח הפוש בשום עומק"}. ` : `לפי החישוב: ${Math.abs(diff) < 0.05 ? "אול-אין ופולד כמעט שווים" : right === "jam" ? "אול-אין עדיף" : "פולד עדיף"}. `}` +
            `ה-EV של אול-אין ${bbf(r.ev)} לעומת ${bbf(r.fold)} בפולד (משלמים לך ב-${pct(r.pCall)} מהפעמים, ועם תשלום יש לך ${pct(r.eqCalled)}).` +
            (uneven ? " החישוב לפי הערימה של כל שחקן שאחריך: מה שבסיכון מול כל אחד הוא הערימה הקטנה מבין השתיים." : "") +
            (tiny ? " עם ערימה קצרה כזו ההפרש קטן, והוא תלוי במי משלם ובבליינדים ביד הבאה, אז גם פוש וגם פולד נחשבים סבירים." : "");
        if (type === "raise") d.text += " ההימור שלך גדול מחצי מהערימה, אז נחשב אותו כמו אול-אין.";
        // 15BB and up the common line is a small raise, not only all-in or fold: folding a hand from the open range gives up value
        if (type === "fold" && effBB >= 15 && d.pos === "SB" && ante && !ICM.on()) {
          // the SB with an ante plays most hands (limp, raise or all-in): a fold is graded against the SB solver table
          const Z = SBM.mix(effBB), x = Z.m[d.key], f = Z.f;
          const NM = { fold: "פולד", call: "לימפ", raise: "רייז", jam: "אול-אין" }, top = Object.keys(NM).reduce((a, b) => (x[b] > x[a] ? b : a), "fold");
          const mx = Object.keys(NM).filter((a) => x[a] > 0.005).map((a) => NM[a] + " " + Math.round(x[a] * 100) + "%").join(" · ");
          d.exact = false; d.estimate = true; d.src = "range"; d.range = { spot: "open", w: { agg: x.raise + x.jam, call: x.call, fold: x.fold }, k: "fold" };
          if (x.fold >= 0.25) { d.grade = "good"; d.loss = 0; d.best = ""; } else { d.grade = x.fold > 0.05 || Math.max(x.raise + x.jam, x.call) < 0.85 ? "inaccuracy" : "mistake"; d.loss = 0; d.best = NM[top]; }
          d.text += ` אבל ה-SB עם אנטה משחק את רוב הידיים, לא רק אול-אין: ב-${Math.round(Math.max(20, effBB))}BB הוא מקפל בערך ${Math.round(f.fold)}%. ${d.key} כאן: ${mx}.` + (effBB < 20 ? " מתחת ל-20BB לפי הטבלה של 20BB, כקירוב." : "");
        } else if (type === "fold" && effBB >= 15 && (LIVE.open(behind, effBB).m[d.key] || 0) >= 0.5) {
          d.loss = 0; d.exact = false; d.estimate = true; d.grade = "inaccuracy"; d.best = "רייז קטן";
          // far inside the opening range (every chart opens it): folding it is a clear mistake
          { const L = LIVE.open(behind, effBB), w = L.m[d.key]; if (ante && w >= 0.995) { d.grade = "mistake"; d.src = "range"; d.range = { spot: "open", w: { agg: w, call: 0, fold: 1 - w }, k: "fold", near: !!L.near[d.key] }; } }
          d.text += right === "jam" ? " לפי נאש אול-אין עדיף על פולד, אבל בעומק הזה הקו הנפוץ הוא רייז קטן." : " בין אול-אין לפולד, פולד עדיף. אבל בעומק הזה היד הזו בטווח הפתיחה ברייז קטן, אז פולד מוותר על ואליו.";
        }
        soften(); return;
      }
      d.src = "range";
      if (effBB <= 8 && type === "raise") {
        d.grade = "warn"; d.best = "פוש או פולד"; d.text = `ב-${effBB.toFixed(1)}BB עדיף פוש או פולד. רייז קטן קושר אותך לקופה ומוותר על חלק מהפולד אקוויטי.`; return;
      }
      if (effBB <= 12 && type === "raise") {
        const strong = GTO.p(q.hole) <= 0.12;
        d.grade = strong ? "good" : "inaccuracy"; d.estimate = true; d.best = strong ? "רייז קטן או אול-אין" : "אול-אין או פולד";
        d.text = `ב-${effBB.toFixed(1)}BB אול-אין הוא הקו הנפוץ, אבל רייז קטן עם ידיים חזקות הוא גם קו מקובל. עד 8BB עדיף פוש או פולד.`; return;
      }
      if (d.pos === "SB" && ante && effBB > 18 && effBB <= 100 && !allInCall && !nearLimp) {
        const Z = SBM.mix(effBB), x = Z.m[d.key], f = Z.f, act = type === "call" ? "call" : type === "jam" || (type === "raise" && target >= (q.bet + q.stack) * 0.5) ? "jam" : type === "raise" ? "raise" : "fold";
        const NM = { fold: "פולד", call: "לימפ", raise: "רייז", jam: "אול-אין" }, top = Object.keys(NM).reduce((a, b) => (x[b] > x[a] ? b : a), "fold"), mine = x[act] || 0;
        const mixTxt = Object.keys(NM).filter((a) => x[a] > 0.005).map((a) => NM[a] + " " + Math.round(x[a] * 100) + "%").join(" · ");
        d.grade = mine >= 0.25 ? "good" : mine >= 0.05 || (act === "raise" && x.jam >= 0.25) || (act === "jam" && x.raise >= 0.25) ? "inaccuracy" : "warn";
        d.estimate = true; d.best = mine >= 0.25 ? "" : NM[top];
        d.text = `מה-SB עם אנטה ב-${Math.round(effBB)}BB, לפי פתרונות הסולבר (8-max, אנטה 12.5%): לימפ ${Math.round(f.limp)}%, רייז ל-${Z.size}BB ${Math.round(f.raise)}%` + (f.jam >= 0.5 ? `, אול-אין ${Math.round(f.jam)}%` : "") + `, פולד ${Math.round(f.fold)}% מהידיים. ` +
          `${d.key} כאן: ${mixTxt}.` + (mine >= 0.25 ? " ההחלטה שלך בתוך הטווח." : ` עדיף ${NM[top]}.`) + " התדירויות מהסולבר; איזו יד עושה מה - לפי חוזק היד, קירוב שלנו.";
        return;
      }
      if (ante && effBB >= 15 && d.pos !== "SB" && type === "raise") {
        const L = LIVE.open(behind, effBB), w = L.m[d.key] || 0;
        d.range = { spot: "open", w: { agg: w, call: 0, fold: 1 - w }, k: "agg", near: !!L.near[d.key] }; d.estimate = true;
        d.grade = w >= 0.25 ? "good" : w > 0.05 ? "inaccuracy" : "mistake"; d.best = w >= 0.25 ? "" : "פולד";
        d.text = `פתיחה ראשונה, ${d.key} מ-${d.posName || d.pos}, עומק ${effBB.toFixed(0)}BB. בטורניר עם אנטה פותחים מהמקום הזה בערך ${L.pct}% מהידיים.` +
          (w >= 0.75 ? " היד הזו בתוך הטווח, הפתיחה נכונה." : w >= 0.25 ? " היד הזו בקצה הטווח: משחקים אותה בכמה דרכים, והפתיחה אחת מהן." : w > 0.05 ? " היד הזו בקצה הטווח, ורוב הזמן מקפלים אותה." : " היד הזו מחוץ לטווח הפתיחה. עדיף פולד.") +
          (effBB < 20 ? " מתחת ל-20BB לפי הטבלה של 20BB, כקירוב." : "") + (ICM.on() ? " הטווח לפי chip EV, בלי ICM." : "");
        return;
      }
      const p = GTO.p(q.hole), open = GTO.openPct(d.pos, GTO.pos(hero).m);
      if (type === "fold" && p < open - 0.04) { d.grade = "warn"; d.best = "רייז"; d.text = `${d.key} נמצאת בטווח הפתיחה של ${d.posName || d.pos} (בערך ${pct(open)} מהידיים). פולד כאן מוותר על ואליו.`; return; }
      if ((type === "raise" || type === "jam") && p > open + 0.1) { d.grade = "warn"; d.best = "פולד"; d.text = `${d.key} מחוץ לטווח הפתיחה של ${d.posName || d.pos}, שהוא בערך ${pct(open)} מהידיים. פתיחה רחבה מדי מול יריבים שמגיבים ב-3-bet עולה כסף.`; return; }
      if (type === "call" && c > 0 && d.pos === "SB" && ante && effBB >= 10) {
        const lw = wIn(DR.SBL, d.key), fit = lw >= 0.3 ? "לימפ" : p <= open ? "רייז" : "פולד";
        d.grade = fit === "לימפ" ? "good" : "inaccuracy"; d.estimate = true; d.best = fit === "לימפ" ? "" : fit;
        d.text = `מה-SB עם אנטה, לימפ זה מהלך רגיל. היד הזו מתאימה ל${fit} לפי הטבלה (קירוב).`; return;
      }
      // a first limp: the better action is the one for this hand, by the same opening tables that grade a raise and a fold here
      if (type === "call" && c > 0) {
        const L = ante && effBB >= 15 ? LIVE.open(behind, effBB) : null, w = L ? L.m[d.key] || 0 : p < open - 0.04 ? 1 : p > open + 0.1 ? 0 : 0.5;
        d.grade = "warn"; d.best = w >= 0.75 ? "רייז" : w > 0.05 ? "רייז או פולד" : "פולד";
        d.text = "לימפ ראשון לקופה הוא בדרך כלל קו חלש מהעמדה הזו. " + (w >= 0.75 ? `${d.key} בתוך טווח הפתיחה של ${d.posName || d.pos}, אז עדיף לפתוח ברייז.` : w > 0.05 ? `${d.key} בקצה טווח הפתיחה של ${d.posName || d.pos}: עדיף לפתוח ברייז או לקפל.` : `${d.key} מחוץ לטווח הפתיחה של ${d.posName || d.pos}, אז עדיף פולד.`);
        return;
      }
      d.grade = "good"; d.text = `${d.key} מ-${d.posName || d.pos}: ההחלטה מתאימה לטווח הפתיחה (בערך ${pct(open)}).`; return;
    }
    // ---- facing a single first-in shove, nobody called yet
    if (raises.length === 1 && !heroActed) {
      const rAct = raises[0], sh = rAct.i, shq = G.p[sh];
      const idxR = pre.indexOf(rAct);
      const callersAfter = pre.slice(idxR + 1).filter((a) => a.t !== "fold").length;
      const firstIn = !pre.slice(0, idxR).some((a) => a.t !== "fold");
      if (shq.allin && firstIn && !callersAfter && (type === "fold" || type === "call")) {
        const dealt = G.p.filter((p) => p.hole && p.hole.length === 2).length;
        const foldsBefore = pre.slice(0, idxR).filter((a) => a.t === "fold").length;
        const behind = Math.max(1, dealt - foldsBefore - 1);
        const st = Math.max(1, Math.min(startTotal(q), startTotal(shq)) / bb);
        if (st <= 25 && ICM.on()) {
          const foldedPre = new Set(pre.slice(0, idxR).filter((x) => x.t === "fold").map((x) => x.i));
          const order = seatsAfter(sh, foldedPre), ai = order.indexOf(hero);
          if (ai >= 0) {
            const sol = ICM.solve(sh, order), r = ICM.evCall(sol, ai, q.hole), diff = r.ev - r.fold, pool = sol.pool;
            const right = diff > 0 ? "call" : "fold", lossPct = 100 * Math.abs(diff) / pool, chipNeed = ICM.chipNeed(sol, ai);
            d.exact = true; d.src = "icm"; d.marginPct = 100 * diff / pool; d.best = right === "call" ? "משלם" : "פולד";
            d.lossPct = type !== right && lossPct >= 0.1 ? lossPct : 0;
            d.grade = d.lossPct >= 0.5 ? "mistake" : d.lossPct > 0 ? "inaccuracy" : "good";
            d.spot = { kind: "icmcall", range: sol.call[ai], i: S.idxOf[d.key], st };
            d.text = `אול-אין של ${st.toFixed(1)}BB מ-${seatName(sh)}, ${ICM.structure().he}. לפי ICM הטווח שלו כ-${pct(r.rangePct)} מהידיים, ול-${d.key} יש ${pct(r.eq)} מולו. ` +
              `ב-chip EV היית צריך ${pct(chipNeed)}, עם ICM צריך ${pct(Math.min(1, r.need))}` + (r.need > chipNeed + 0.005 ? ` (פרמיית סיכון של ${pct(r.need - chipNeed)}).` : ".") +
              ` תשלום ${pp(diff, pool)} מהפרסים לעומת פולד` + (r.pOver >= 0.01 ? `, כולל ${pct(r.pOver)} ששחקן אחריך ייכנס גם.` : ".");
            return;
          }
        }
        if (st <= 25) {
          const cb = d.pos === "BB" ? 1 : d.pos === "SB" ? 0.5 : 0;
          // his range comes from the stack he shoved with, against the biggest stack still left to act behind him;
          // what is at risk for you is the smaller of the two stacks
          const foldedB = new Set(pre.slice(0, idxR).filter((x) => x.t === "fold").map((x) => x.i));
          const left = seatsAfter(sh, foldedB).map((k) => startTotal(G.p[k]));
          const depth = Math.max(1, Math.min(startTotal(shq), left.length ? Math.max(...left) : startTotal(shq)) / bb), rd = Math.min(25, depth), wide = depth > 25;
          const r = S.evCall(S.idxOf[d.key], behind, st, ante, cb, rd / st);
          const diff = r.ev - r.fold, right = diff > 0 ? "call" : "fold";
          d.exact = !wide; d.src = "chip"; d.margin = diff; d.best = right === "call" ? "משלם" : "פולד";
          d.loss = !wide && type !== right && Math.abs(diff) >= CLOSE ? Math.abs(diff) : 0;
          d.grade = d.loss > 0.3 ? "mistake" : d.loss > 0 || (wide && type !== right && Math.abs(diff) >= CLOSE) ? "inaccuracy" : "good";
          if (wide) d.estimate = true;
          d.spot = { kind: "call", behind, st, ante, i: S.idxOf[d.key], cb };
          if (G.bountyOn && startTotal(q) >= startTotal(shq) && G.bountyBase) {
            // PKO: covering the shover, his bounty is part of the prize. Value in BB: the base bounty is half the buy-in,
            // and the buy-in is worth the starting stack; half is paid now, the half added to your own bounty is counted at half
            const perUsd = (G.startStack || bb * 20) / bb / (2 * G.bountyBase), Bc = 0.75 * (G.bounty[sh] || 0) * perUsd;
            const C = st - cb, fin = C / Math.max(1e-9, r.need), needB = C / (fin + Bc), diffB = r.eq * (fin + Bc) - C, rightB = diffB > 0 ? "call" : "fold";
            d.pko = { Bc, needB }; d.exact = false; d.estimate = true; d.margin = diffB; d.best = rightB === "call" ? "משלם" : "פולד"; d.loss = 0;
            d.grade = type === rightB || Math.abs(diffB) < CLOSE ? "good" : "inaccuracy";
            d.text = `אול-אין מ-${seatName(sh)} של ${st.toFixed(1)}BB, ואתה מכסה אותו. הטווח שלו לפי נאש ${pct(r.rangePct)} מהידיים, ול-${d.key} יש ${pct(r.eq)} מולו. ` +
              `בלי הבאונטי צריך ${pct(r.need)}. הבאונטי שלו שווה בערך ${Bc.toFixed(1)}BB, ואיתו צריך רק ${pct(needB)}: תשלום ${bbf(diffB)} לעומת פולד. ` +
              "שווי הבאונטי בצ'יפים הוא הערכה (באונטי בסיס = חצי מהבאי-אין), אז הציון רך.";
            return;
          }
          d.text = `אול-אין מ-${seatName(sh)}${depth > st + 0.05 ? ` עם ${depth.toFixed(1)}BB (בסיכון בשבילך ${st.toFixed(1)}BB)` : ` של ${st.toFixed(1)}BB`}. אם הוא עושה פוש לפי נאש, הטווח שלו הוא ${pct(r.rangePct)} מהידיים, ול-${d.key} יש ${pct(r.eq)} מולו. ` +
            `צריך ${pct(r.need)} כדי לשלם. ה-EV של תשלום ${bbf(r.ev)} לעומת ${bbf(r.fold)} בפולד.` + (wide ? " הערימה שלו עמוקה מ-25BB, אז הטווח שלו כאן הוא הערכה." : "");
          return;
        }
      }
    }
    // ---- a shove and one more player in (a caller or a second all-in), hero calls or folds: three-way all-in, chip EV.
    // His range is his push range, the second player's is a call range; both are assumptions, so the grade is soft.
    if (raises.length >= 1 && G.p[raises[0].i].allin && (type === "fold" || type === "call") && c > 0) {
      const sh = raises[0].i, inPot = others.filter((i) => i !== sh && pre.some((a) => a.i === i && (a.t === "call" || a.t === "raise")));
      if (inPot.length === 1 && effBB <= 30) {
        const k2 = inPot[0], T = (i) => startTotal(G.p[i]) / bb, tH = T(hero), tS = T(sh), tK = T(k2);
        const heroAll = c >= q.stack, kAll = G.p[k2].allin;
        if (heroAll || kAll || tK <= tH) {
          const idxR = pre.indexOf(raises[0]), foldedB = new Set(pre.slice(0, idxR).filter((x) => x.t === "fold").map((x) => x.i));
          const behS = Math.max(1, seatsAfter(sh, foldedB).length), dS = Math.min(25, Math.max(1, Math.min(tS, Math.max(tH, tK)))), dK = Math.min(25, Math.max(1, Math.min(tS, tK)));
          const cbK = seatCat(k2) === "BB" ? 1 : seatCat(k2) === "SB" ? 0.5 : 0;
          const RS1 = S.rangeOf((j) => S.inPush(ante, behS, j, dS)), RK = S.rangeOf((j) => S.inCall(ante, behS, cbK, j, dK));
          if (S.rangePct(RK) < 0.02) for (let j = 0; j < S.N; j++) RK[j] = RS1[j];
          const dist = ICM.order3(q.hole, RS1, RK, 1500);
          const cur = (i) => (G.p[i].total || 0) / bb, dead = Math.max(0, G.pot / bb - cur(hero) - cur(sh) - cur(k2));
          const tot = [tH, tS, tK], srt = tot.slice().sort((a, b) => b - a), cap = srt[1], con = tot.map((x) => Math.min(x, cap));
          const lv = [...new Set(con)].sort((a, b) => a - b);
          let ev = 0;
          for (const key in dist) {
            const ord = key.split("").map(Number); let win = 0, prev = 0;
            lv.forEach((L, li) => { const el = [0, 1, 2].filter((x) => con[x] >= L); const amt = (L - prev) * el.length + (li === 0 ? dead : 0); const w = ord.find((x) => el.includes(x)); if (w === 0) win += amt; prev = L; });
            ev += dist[key] * (win - con[0]);
          }
          const fold = -cur(hero), diff = ev - fold, right = diff > 0 ? "call" : "fold", close = Math.abs(diff) < 0.3;
          d.src = "chip"; d.estimate = true; d.exact = false; d.margin = diff; d.loss = 0; d.best = close ? "" : right === "call" ? "משלם" : "פולד";
          d.grade = close || type === right ? "good" : "inaccuracy";
          const eqW = dist["012"] + (dist["021"] || 0);
          d.text = `אול-אין מ-${seatName(sh)} ושחקן נוסף בקופה (${seatName(k2)}). מול טווח הפוש שלו (${pct(S.rangePct(RS1))}) וטווח התשלום של השני (${pct(S.rangePct(RK))}), ` +
            `${d.key} מנצחת את שניהם בערך ב-${pct(eqW || 0)} מהפעמים. תשלום ${bbf(diff)} לעומת פולד, כולל קופות צד.` + (close ? " זה קרוב, ושתי הפעולות סבירות." : "") +
            " הטווחים כאן הם הערכה, אז הציון רך." + (ICM.on() ? " החישוב בצ'יפים, בלי ICM." : "");
          return;
        }
      }
    }
    // ---- limped pot: a free check in the BB is fine; limping behind with a hand outside even the widest defend range is a clear mistake
    if (!raises.length && calls.length && (type === "call" || type === "fold")) {
      if (d.pos === "BB" && type === "call" && c <= 0) { d.grade = "good"; d.src = "range"; d.estimate = true; d.text = "צ'ק חינם מה-BB בקופה עם לימפ. אין סיבה לקפל כשאין מה לשלם."; return; }
      const junk = !wIn(DR.BBA.late, d.key) && !wIn(DR.SBL, d.key);
      if (type === "call" && junk && d.pos !== "SB") {
        d.grade = "mistake"; d.sure = true; d.src = "range"; d.estimate = true; d.best = "פולד";
        d.text = `${d.key} מ-${d.posName || d.pos} בקופה עם לימפ. היד הזו מחוץ לכל טווח משחק (היא לא בטווח ההגנה הרחב של ה-BB ולא בטווח הלימפ של ה-SB), ונכנסים איתה לקופה בלי עמדה ובלי סיכוי לפגוע חזק. פולד.`;
        return;
      }
      if (type === "fold" && junk) { d.grade = "good"; d.src = "range"; d.estimate = true; d.text = `${d.key} מחוץ לכל טווח משחק, פולד נכון גם בקופה עם לימפ.`; return; }
    }
    d.grade = "info";
    const jams = raises.filter((a) => G.p[a.i].allin).length;
    d.text = jams > 1 ? "יותר משחקן אחד באול-אין. לקופה מרובת שחקנים אין טבלה מחושבת, אז ההחלטה לא נבדקה."
      : raises.length > 1 ? "קופה עם כמה רייזים לפני הפלופ. למצב הזה אין טבלה מחושבת, אז ההחלטה לא נבדקה."
      : !raises.length ? "קופה עם לימפ לפני הפלופ. למצב הזה אין טבלה מחושבת, אז ההחלטה לא נבדקה."
      : effBB > 25 ? `ערימה עמוקה (${effBB.toFixed(0)}BB) מול רייז. כאן אין טבלת נאש, אז ההחלטה לא נבדקה.`
      : "מצב שאין לו טבלה מחושבת, אז ההחלטה לא נבדקה.";
    return;
  }
  // ---- postflop
  const opps = others.length;
  if ((type === "raise" || type === "jam") && sizingGrade(d, hero, q, c, type, target)) return;
  if (c > 0) {
    const potBefore = Math.max(bb, G.pot - c), s = c / potBefore;
    const eq = GTO.equity(hero, opps, 500, -Math.min(0.1, 0.05 * s), Math.max(0.2, s), true);
    // a bet bigger than your stack: you only call what you have, and the part you cannot match goes back to him
    const c2 = Math.min(c, q.stack), excess = c - c2;
    const need = c2 / Math.max(c2, G.pot - excess + c2);
    const margin = G.street === "RIVER" ? 0.06 : G.street === "TURN" ? 0.08 : 0.1;
    d.eq = eq; d.need = need;
    const evCall = eq * (G.pot - excess + c2) - c2, vsTxt = opps > 1 ? "מול הטווחים המשוערים של היריבים" : "מול הטווח המשוער של היריב";
    // the equity is an estimate against an assumed range, so only a clear gap counts as a mistake; a small one is an inaccuracy
    const gap = type === "fold" ? eq - need : type === "call" ? need - eq : 0;
    d.src = "approx";
    let made = 1, dr = 1; try { made = GTO.made(q.hole, G.board); dr = G.street === "RIVER" ? 0 : drawStrength(q.hole, G.board); } catch (e) {}
    const air = made < 0.26 && dr < 0.15 && !q.hole.some((x) => x[0] === "A");
    if (type === "call" && G.street !== "RIVER" && air && eq < need) {
      d.grade = "mistake"; d.sure = true; d.loss = Math.abs(evCall) / bb; d.best = "פולד";
      d.text = `שילמת בלי זוג, בלי דרואו ובלי אס, עם בערך ${pct(eq)} אקוויטי ${vsTxt}, כשמחיר הקופה דורש ${pct(need)}. יד כזו כמעט לא מנצחת בשואודאון ולא משתפרת מספיק, אז מול הימור מקפלים אותה.`;
      d.estimate = true; return;
    }
    if ((type === "fold" || type === "call") && gap > margin) {
      d.grade = gap > 2 * margin ? "mistake" : "inaccuracy"; d.loss = Math.abs(evCall) / bb; d.best = type === "fold" ? "משלם" : "פולד";
      d.text = type === "fold" ? `קיפלת עם בערך ${pct(eq)} אקוויטי ${vsTxt}, כשמחיר הקופה דורש ${pct(need)}.` : `שילמת עם בערך ${pct(eq)} אקוויטי ${vsTxt}, ומחיר הקופה דורש ${pct(need)}. האקוויטי כבר כולל את הקלפים שיבואו, והוא נמוך מהמחיר. התשלום הזה מפסיד, אלא אם תרוויח הרבה בהמשך כשתשפר.`;
      if (d.grade === "inaccuracy") d.text += " הפער לא גדול, והאקוויטי הוא הערכה, אז זו לא טעות חמורה.";
    }
    else if (type === "fold" || type === "call") { d.grade = "good"; d.text = `אקוויטי משוער ${pct(eq)} מול ${pct(need)} שמחיר הקופה דורש.` + (Math.abs(eq - need) <= margin && !(air && G.street !== "RIVER") ? " זה קרוב, ושתי הפעולות סבירות." : " ההחלטה בכיוון הנכון."); }
    else { d.grade = "info"; d.text = `עשית רייז עם אקוויטי משוער של ${pct(eq)} (מחיר הקופה לתשלום: ${pct(need)}).`; }
    d.estimate = true;
    return;
  }
  if (boardGrade(d, hero, q, type, target)) return;
  const eq = GTO.equity(hero, opps, 400, 0, 0, true);
  d.eq = eq; d.estimate = true; d.src = "approx";
  if (type === "call") { d.grade = "info"; d.text = `צ'ק עם אקוויטי משוער של ${pct(eq)}.` + (eq > 0.7 && G.street === "RIVER" ? " ביד חזקה כזו בריבר כדאי בדרך כלל להמר לוואליו." : ""); }
  else { d.grade = "info"; d.text = eq >= 0.6 ? `הימור לוואליו (${pct(eq)} אקוויטי משוער).` : eq <= 0.33 ? `בלוף או סמי-בלוף (${pct(eq)} אקוויטי משוער). מול יריב שמשלם הרבה, בלופים צריכים להיות נדירים.` : `הימור עם יד בינונית (${pct(eq)}). לשקול צ'ק כדי לשלוט בגודל הקופה.`; }
}

// ---- bet size against hand strength (any street before the river, any depth): judged by the decision, never by whether he folded.
// A huge bet or an all-in with a lot behind only gets called by better hands and folds out the hands we beat.
function sizingGrade(d, hero, q, c, type, target) {
  if (G.street === "RIVER" || G.board.length < 3) return false;
  const others = G.p.map((x, i) => i).filter((i) => i !== hero && !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  if (!others.length) return false;
  const pot = Math.max(G.bb, G.pot), add = type === "jam" ? q.stack : Math.max(0, Math.min(q.stack, (target || 0) - (q.bet || 0)));
  const jam = type === "jam" || add >= q.stack;
  const eff = Math.min(q.stack + q.bet, Math.max(...others.map((i) => G.p[i].stack + G.p[i].bet)));
  const spr = (eff - (q.bet || 0)) / pot, sz = Math.min(add, Math.max(0, eff - (q.bet || 0))) / pot;
  const flop = G.street === "FLOP"; d.betSz = sz; d.spr = spr;
  const big = sz > (flop ? 2 : 3) || (jam && spr > (flop ? 3 : 4));
  if (!big) return false;
  let made = 0, dr = 0; try { made = GTO.made(q.hole, G.board); dr = drawStrength(q.hole, G.board); } catch (e) { return false; }
  if (made >= 0.86) return false; // very strong hands: any size is fine
  const bbN = (x) => (x / G.bb).toFixed(x / G.bb < 10 ? 1 : 0) + "BB";
  const what = jam ? `אול-אין של ${bbN(add)}` : (c > 0 ? `רייז ל-${bbN(target || 0)}` : `הימור של ${bbN(add)}`);
  const base = `${what} לתוך קופה של ${bbN(pot)} (פי ${sz.toFixed(1)} מהקופה${jam && spr > 1.5 ? `, ה-SPR היה ${spr.toFixed(1)}` : ""}). `;
  const air = made < 0.3 && dr < 0.15, draw = dr > 0.3 && made < 0.55, mid = !air && !draw && made < 0.55;
  const small = flop ? "בבורד כזה הימור של שליש עד חצי קופה משיג את אותו פולד בהרבה פחות סיכון." : "הימור של חצי עד שלושה רבעים קופה עושה את העבודה בפחות סיכון.";
  d.src = "approx"; d.estimate = true; d.spotId = "sizing"; d.sizing = { sz, spr, jam };
  if (air) {
    d.grade = "mistake"; d.sure = true; d.best = flop ? "צ'ק או הימור קטן" : "צ'ק";
    d.text = base + "עם יד חלשה בלי דרואו, בסייזינג כזה רק ידיים טובות ממך משלמות, ואתה מקפל בדיוק את הידיים שאתה מנצח. אתה מסכן הרבה כדי לזכות בקופה קטנה. " + small + " גם אם הוא קיפל, ההחלטה לא טובה.";
  } else if (mid) {
    d.grade = flop ? "mistake" : "inaccuracy"; d.best = "צ'ק או הימור קטן";
    d.text = base + "יש לך יד בינונית עם שואודאון ואליו. סייזינג ענק הופך אותה לבלוף: ידיים חלשות יותר מקפלות, וחזקות יותר משלמות. " + small;
  } else if (draw) {
    if (spr <= 4 && jam) return false; // a strong draw getting it in with a short SPR is fine
    d.grade = "inaccuracy"; d.best = "הימור רגיל";
    d.text = base + "עם דרואו חזק אגרסיביות טובה, אבל לא בגודל כזה. הימור רגיל משאיר לך פולד אקוויטי וגם אקוויטי כשמשלמים לך, בלי לשים את כל הערימה בסיכון. ";
  } else {
    d.grade = "inaccuracy"; d.best = "הימור לוואליו בגודל רגיל";
    d.text = base + "יש לך יד חזקה, אבל בסייזינג כזה ידיים חלשות יותר מקפלות ומשלמות רק ידיים שמכות אותך. הימור רגיל מקבל ואליו מהידיים החלשות יותר.";
  }
  return true;
}

// ---- flop decisions by board class (tournaments 12-60BB, heads-up, no bet yet): c-bet as the preflop raiser, or a lead into the raiser.
// Same public principles as the bots (mttPost). It is an approximation, so it only ever gives "good" or "inaccuracy".
function boardGrade(d, hero, q, type, target) {
  if (G.street !== "FLOP" || G.board.length !== 3) return false;
  const others = G.p.map((x, i) => i).filter((i) => i !== hero && !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  if (others.length !== 1) return false;
  const v = others[0], effBB = Math.min(q.stack + q.bet, G.p[v].stack + G.p[v].bet) / G.bb;
  if (effBB < 12 || effBB > 60) return false;
  const acts = (G.hs && G.hs.acts) || [];
  let pfa = null; acts.filter((a) => a.st === "PREFLOP").forEach((a) => { if (a.t === "raise" || a.t === "bet") pfa = a.i; });
  if (pfa == null) return false;
  const flop = acts.filter((a) => a.st === "FLOP");
  if (flop.some((a) => a.t === "bet" || a.t === "raise")) return false;
  let made = 0, dr = 0; try { made = GTO.made(q.hole, G.board); dr = drawStrength(q.hole, G.board); } catch (e) { return false; }
  const cls = BX.cls(G.board), [f, size] = BX.PLAN[cls];
  const clsHe = { dry: "בורד יבש (זוג או קלף גבוה)", low: "בורד נמוך ולא מחובר", mid: "בורד בינוני", wet: "בורד מחובר או בצבע אחד" }[cls];
  const bet = type === "raise" || type === "jam", strong = made >= 0.55 || dr > 0.3, weak = made < 0.3 && dr < 0.15;
  d.hs = strong ? "strong" : weak ? "weak" : "mid";
  const handHe = made >= 0.55 ? "יד חזקה" : dr > 0.3 ? "דרואו חזק" : weak ? "יד חלשה בלי דרואו" : "יד בינונית";
  const sizeHe = Math.round(size * 100) + "%";
  if (hero === pfa && !flop.some((a) => a.i === hero)) {
    const pBet = strong ? Math.min(1, f + 0.25) : weak ? Math.max(0.05, f - 0.3) : f;
    const sz = bet ? Math.max(0, (target || 0) - (q.bet || 0)) / Math.max(1, G.pot) : 0;
    d.src = "board"; d.estimate = true; d.spotId = "cbet"; d.best = pBet >= 0.5 ? `c-bet של ${sizeHe}` : "צ'ק";
    const base = `${clsHe}, ${handHe}, עומק ${effBB.toFixed(0)}BB, אתה זה שעשה רייז לפני הפלופ. בבורד כזה מהמרים בערך ${Math.round(f * 100)}% מהטווח, בגודל ${sizeHe} מהקופה.`;
    // single-raised pot, in position vs the BB, 40BB or less: a small c-bet is a standard line on every board
    // (solver outputs for BTN vs BB at short depths: a small bet at a high frequency on most boards)
    const srp = acts.filter((a) => a.st === "PREFLOP" && (a.t === "raise" || a.t === "bet")).length === 1;
    if (bet && type !== "jam" && sz > 0 && sz <= 0.34 && srp && seatCat(v) === "BB" && effBB <= 40) { d.grade = "good"; d.text = base + " בקופה של רייז אחד, מול ה-BB ובעומק עד 40BB, c-bet קטן (עד שליש קופה) הוא קו רגיל בכל בורד, גם בבורד מחובר או בצבע אחד."; }
    else if (bet && pBet < 0.3) { d.grade = "inaccuracy"; d.text = base + " עם יד כזו בבורד הזה עדיף בדרך כלל צ'ק: היא לא מרוויחה מהימור, ואת הבלופים כדאי לשמור לבורדים יבשים."; }
    else if (bet && type === "jam" && effBB > 15 && !(strong && effBB / Math.max(1, G.pot / G.bb) <= 4)) { d.grade = "inaccuracy"; d.text = base + " אול-אין בפלופ מפחיד רק ידיים שממילא היו מקפלות. הימור קטן משיג את אותו דבר בפחות סיכון."; }
    else if (bet && cls !== "wet" && sz > 0.8) { d.grade = "inaccuracy"; d.best = `c-bet של ${sizeHe}`; d.text = base + ` הימרת בערך ${Math.round(sz * 100)}% מהקופה. בבורד כזה הימור קטן עובד עם כל הטווח וזול יותר כשאתה מבלף.`; }
    else if (!bet && pBet >= 0.8) { d.grade = "inaccuracy"; d.text = base + ` עם ${handHe} הבורד הזה טוב לטווח שלך, וצ'ק מוותר על הקופה בזול. c-bet קטן כאן כמעט תמיד.`; }
    else { d.grade = "good"; d.text = base + (bet ? " ההימור שלך מתאים לתוכנית." : pBet >= 0.5 ? " צ'ק כאן נכון בחלק מהפעמים, במיוחד עם ידיים שרוצות לראות קלף." : " צ'ק כאן נכון עם יד כזו."); }
    return true;
  }
  if (hero !== pfa && pfa === v && !flop.some((a) => a.i === v)) {
    d.src = "board"; d.estimate = true; d.spotId = "donk"; d.best = "צ'ק לפותח";
    const base = `${clsHe}, ${handHe}, אתה משחק לפני מי שעשה רייז לפני הפלופ.`;
    // low or connected low boards: a small lead is part of the caller's strategy (GTO Wizard, BB vs BTN 40BB: about 24% on 6-high boards)
    const rv = G.board.map((c) => "23456789TJQKA".indexOf(c[0])).sort((a, b) => b - a), lowB = rv[0] <= 5 || (rv[0] <= 6 && rv[0] - rv[2] <= 4);
    const szD = bet ? Math.max(0, (target || 0) - (q.bet || 0)) / Math.max(1, G.pot) : 0;
    if (bet && lowB && type !== "jam" && szD <= 0.4) { d.grade = "good"; d.best = ""; d.text = base + " על רוב הבורדים מי שמשלם לפני הפלופ לא עושה דונק בט, אבל על בורדים נמוכים ומחוברים מהמרים קטן בחלק מהידיים (בערך 24% מהידיים על בורדים עד 6)."; }
    else if (bet && made < 0.86) { d.grade = "inaccuracy"; d.text = base + " על רוב הבורדים מי שמשלם לפני הפלופ כמעט לא עושה דונק בט: הפותח יהמר בעצמו עם רוב הטווח, וצ'ק משאיר לך את הצ'ק-רייז."; }
    else { d.grade = "good"; d.text = base + (bet ? " עם יד חזקה מאוד הימור מדי פעם הוא בסדר." : " צ'ק לפותח, כמו שצריך."); }
    return true;
  }
  return false;
}

/* ---- session review: a level and a score for every decision, by how sure the answer is ---- */
const LV = { best: { he: "הכי טוב", cls: "best", s: 100 }, good: { he: "טוב", cls: "good", s: 90 }, inacc: { he: "אי-דיוק", cls: "warn", s: 65 }, mistake: { he: "טעות", cls: "bad", s: 30 }, blunder: { he: "טעות חמורה", cls: "blunder", s: 0 } };
const SPOTS = {
  push: { he: "פוש או פולד עם ערימה קצרה", tight: "אתה מקפל ידיים שהן פוש רווחי. עם ערימה קצרה הפולד אקוויטי שווה הרבה, ומעמדה מאוחרת הטווח רחב ממה שנדמה.", loose: "אתה עושה פוש עם ידיים שמחוץ לטווח. ככל שיש יותר שחקנים אחריך, הטווח צריך להיות צר יותר." },
  callshove: { he: "תשלום מול אול-אין", tight: "אתה מקפל מול פוש ידיים שיש להן מספיק אקוויטי מול הטווח שלו. תחשב מחיר קופה מול הטווח שלו, לא מול הידיים החזקות שבו.", loose: "אתה משלם אול-אין רחב מדי. מול פוש מעמדה מוקדמת הטווח חזק, ובבאבל צריך עוד יותר אקוויטי כדי לשלם." },
  open: { he: "פתיחה ראשונה", tight: "אתה מוותר על פתיחות רווחיות, בעיקר מ-CO, BTN ו-SB.", loose: "אתה פותח ידיים חלשות מדי, בעיקר מעמדות מוקדמות. ידיים אופסוט חלשות נשלטות ומפסידות קופות גדולות." },
  vsopen: { he: "מול רייז פתיחה", tight: "אתה מקפל יותר מדי מול רייז, בעיקר מה-BB שמקבל מחיר טוב.", loose: "אתה משלם או עושה 3-bet עם ידיים שלא מחזיקות מול הטווח של הפותח." },
  vslimp: { he: "ה-BB מול לימפ של ה-SB", tight: "אתה עושה צ'ק עם ידיים חזקות מול לימפ של ה-SB. את הידיים האלה עושים רייז לוואליו: ה-BB עושה רייז בערך 40-45% מול לימפ.", loose: "אתה עושה רייז מול לימפ של ה-SB עם ידיים שעדיף לשחק בצ'ק." },
  vsiso: { he: "ה-SB אחרי לימפ, מול רייז של ה-BB", tight: "אחרי לימפ אתה מקפל יותר מדי כשה-BB עושה רייז. מול רייז קטן המחיר טוב: ממשיכים עם רוב הידיים שעשית איתן לימפ, אחרת כל רייז של ה-BB מרוויח לבד.", loose: "אחרי לימפ אתה ממשיך מול רייז של ה-BB גם עם הידיים החלשות ביותר שעשית איתן לימפ. את החלק התחתון מקפלים." },
  vs3bet: { he: "מול 3-bet", tight: "אתה מקפל יותר מדי מול 3-bet, וככה כל 3-bet של היריב מרוויח.", loose: "אתה ממשיך מול 3-bet עם ידיים נשלטות. ממשיכים עם ידיים שמשחקות טוב אחרי הפלופ או עם בלוקרים." },
  vs4bet: { he: "קופות 4-bet ומעלה", tight: "אתה מקפל מול 4-bet ידיים שבעומק הזה צריך להמשיך איתן.", loose: "אתה ממשיך מול 4-bet רחב מדי. הטווח שם חזק מאוד." },
  cbet: { he: "c-bet בפלופ", tight: "אתה מוותר על c-bet בבורדים שטובים לטווח שלך. בבורד יבש מהמרים קטן ותדיר.", loose: "אתה מהמר עם ידיים חלשות בבורדים מחוברים או בגודל גדול מדי. שם עושים יותר צ'קים, וכשמהמרים, מהמרים קטן." },
  donk: { he: "דונק בט", tight: "", loose: "אתה עושה דונק בט מול מי שעשה רייז לפני הפלופ. צ'ק אליו, והוא יהמר עם רוב הטווח בשבילך." },
  sizing: { he: "סייזינג אחרי הפלופ", tight: "", loose: "אתה מהמר גדול מדי, או עושה אול-אין עם הרבה כסף מאחור, עם ידיים חלשות או בינוניות. בגודל כזה רק ידיים טובות ממך משלמות. תבחר גודל לפי היד והבורד, לא לפי מה שנראה מפחיד." },
  facebet: { he: "מול הימור אחרי הפלופ", tight: "אתה מקפל ידיים שיש להן מספיק אקוויטי לפי מחיר הקופה.", loose: "אתה משלם הימורים בלי מספיק אקוויטי. הימור גדול בטרן ובריבר מכיל פחות בלופים ממה שנדמה." },
  other: { he: "מצבים אחרים", tight: "", loose: "" },
};
function spotIdOf(d) {
  if (d.spotId) return d.spotId;
  if (d.spot && (d.spot.kind === "push" || d.spot.kind === "icmpush")) return "push";
  if (d.spot && (d.spot.kind === "call" || d.spot.kind === "icmcall")) return "callshove";
  if (d.range) return { open: "open", vsOpen: "vsopen", vsLimp: "vslimp", vsIso: "vsiso", vs3bet: "vs3bet", vsSqueeze: "vs3bet" }[d.range.spot] || "vs4bet";
  if (d.street === "PREFLOP") return "open";
  return d.c > 0 ? "facebet" : "other";
}
function rate(d) {
  const g = d.grade; d.lvl = null;
  if (!["good", "inaccuracy", "mistake", "warn"].includes(g)) return;
  const exact = (d.src === "icm" || d.src === "chip") && !d.estimate;
  d.soft = !exact;
  if (exact) {
    if (g === "good") d.lvl = "best";
    else if (d.src === "icm") d.lvl = (d.lossPct || 0) < 0.5 ? "inacc" : d.lossPct < 1.5 ? "mistake" : "blunder";
    else d.lvl = (d.loss || 0) <= 0.3 ? "inacc" : d.loss <= 1.5 ? "mistake" : "blunder";
  } else if (d.src === "range" && d.range) {
    const w = d.range.w, k = d.range.k || (d.range.k = d.type === "fold" ? "fold" : d.type === "call" ? "call" : "agg"), mine = w[k] || 0;
    const one = k === "jam" ? Math.max(w.fold, w.agg + w.call, w.jam || 0) : Math.max(w.agg, w.call, w.fold, w.jam || 0), top = k === "fold" ? w.agg + w.call + (w.jam || 0) : one;
    d.lvl = mine >= one - 1e-9 ? "best" : { good: "good", inaccuracy: "inacc", mistake: "mistake" }[rangeGrade(d.range)];
    // far outside the range (0% for this action, 97%+ for the others): every table and solver agrees, so this is a sure mistake
    if (d.lvl === "mistake" && mine <= 0.005 && (d.range.over > 1 || (top >= 0.97 && !d.range.near && (!d.range.over || w.fold >= 0.97)))) d.sure = true;
  } else d.lvl = g === "good" ? "good" : g === "mistake" ? "mistake" : "inacc";
  d.score = d.soft && d.lvl === "inacc" ? 75 : d.soft && d.lvl === "mistake" && !d.sure ? 50 : LV[d.lvl].s;
  d.w = exact ? 1 : 0.6;
  // easy folds (junk hands far from the line) say little about the player: shown, not scored
  d.trivial = d.type === "fold" && (d.lvl === "best" || d.lvl === "good") && (
    (d.src === "chip" && d.margin != null && d.margin <= -1.5) || (d.src === "icm" && d.marginPct != null && d.marginPct <= -1.5) ||
    (d.src === "range" && d.range && d.range.w.fold >= 0.97) || (d.src === "approx" && d.need - d.eq > 0.25));
  d.spotId = spotIdOf(d);
  // how hard the spot is: close spots count more in the league, clear ones less
  const am = (x) => Math.abs(x);
  d.diff = d.src === "chip" && d.margin != null ? (am(d.margin) <= 0.5 ? 1.5 : am(d.margin) <= 1.5 ? 1 : 0.6)
    : d.src === "icm" && d.marginPct != null ? (am(d.marginPct) <= 0.5 ? 1.5 : am(d.marginPct) <= 1.5 ? 1 : 0.6)
    : d.src === "range" && d.range ? (Math.max(d.range.w.agg, d.range.w.call, d.range.w.fold) < 0.85 ? 1.4 : 0.8)
    : d.src === "approx" && d.eq != null && d.need != null ? (am(d.eq - d.need) <= 0.08 ? 1.3 : 0.8) : 1;
  d.dir = d.type === "fold" || (d.type === "call" && !d.c) ? "tight" : "loose";
}
// ---- exploits: a deviation from the base line that fits what this bot actually does in this session counts as a good line.
// The numbers come from the table's own stats (sessStats, the same ones the HUD shows), with a minimum sample each time.
function botStat(seat) { try { const q = G.p[seat]; return q && typeof sessStats !== "undefined" ? sessStats[q.name] || null : null; } catch (e) { return null; } }
const rt = (s, num, den, min) => (s && s[den] >= min ? s[num] / s[den] : null);
function exploitCheck(d, hero) {
  if (!d.lvl || !d.soft || d.sure || (d.lvl !== "inacc" && d.lvl !== "mistake")) return;
  if (typeof remoteMode !== "undefined" && remoteMode) return;
  const acts = (G.hs && G.hs.acts) || [], pre = acts.filter((a) => a.st === "PREFLOP"), raisers = pre.filter((a) => a.t === "raise" || a.t === "bet");
  const nm = (i) => String((G.p[i] || {}).name || "הבוט");
  const live = G.p.map((x, i) => i).filter((i) => i !== hero && !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  let why = null;
  // preflop and facing a bet: only hands near the edge of the range (an inaccuracy, not a clear mistake) can be an exploit
  if (d.spotId !== "cbet" && d.lvl !== "inacc") return;
  if (d.spotId === "cbet" && live.length === 1) {
    const v = live[0], s = botStat(v), f = rt(s, "fcb", "oppFcb", 5);
    if (f != null && d.dir === "tight" && d.hs !== "strong" && f <= 0.3) why = `${nm(v)} מקפל רק ${pct(f)} מול c-bet (${s.oppFcb} פעמים בסשן), אז בלוף קטן לא עובד מולו. צ'ק עם יד שלא רוצה לשחק קופה גדולה הוא אקספלויט נכון.`;
    if (f != null && d.dir === "loose" && f >= 0.6) why = `${nm(v)} מקפל ${pct(f)} מול c-bet (${s.oppFcb} פעמים בסשן), אז הימור קטן עם כל יד מרוויח מיד.`;
  } else if (d.spotId === "open" && d.dir === "loose" && ["CO", "BTN", "SB"].includes(d.pos)) {
    const vs = live.map((i) => rt(botStat(i), "vpip", "hands", 15));
    if (live.length && vs.every((x) => x != null && x <= 0.22)) why = `${live.length === 1 ? "השחקן שאחריך משחק" : "כל השחקנים שאחריך משחקים"} מעט ידיים (VPIP ${vs.map((x) => pct(x)).join(", ")}), אז פתיחה רחבה יותר מ-${d.pos} מרוויחה מהקיפולים שלהם.`;
  } else if (d.spotId === "vsopen" && raisers.length) {
    const o = raisers[0].i, s = botStat(o); let opos = ""; try { opos = GTO.pos(o).cat; } catch (e) {}
    const ats = rt(s, "ats", "oppAts", 6), pfr = rt(s, "pfr", "hands", 20);
    if (d.dir === "loose" && ats != null && ats >= 0.5 && ["CO", "BTN", "SB"].includes(opos)) why = `${nm(o)} עושה סטיל ב-${pct(ats)} מהפעמים, אז הטווח שלו מ-${opos} רחב, ומגינים מולו רחב יותר.`;
    if (d.dir === "tight" && pfr != null && pfr <= 0.1) why = `${nm(o)} פותח רק ${pct(pfr)} מהידיים, אז הטווח שלו חזק ומקפלים מולו יותר.`;
  } else if (d.spotId === "vs3bet" && raisers.length >= 2) {
    const t = raisers[raisers.length - 1].i, s = botStat(t);
    const lo = rt(s, "b3", "opp3", 15), hi = rt(s, "b3", "opp3", 8);
    if (d.dir === "loose" && hi != null && hi >= 0.15) why = `${nm(t)} עושה 3-bet ב-${pct(hi)} מהפעמים, אז יש בטווח שלו הרבה בלופים, וממשיכים מולו רחב יותר.`;
    if (d.dir === "tight" && lo != null && lo <= 0.04) why = `${nm(t)} עושה 3-bet רק ב-${pct(lo)} מהפעמים, אז הטווח שלו כמעט רק ידיים חזקות, ופולד מולו נכון.`;
  } else if (d.spotId === "facebet" && (d.type === "fold" || d.type === "call")) {
    const st = acts.filter((a) => a.st === G.street && (a.t === "bet" || a.t === "raise")), b = st.length ? st[st.length - 1].i : null, s = b == null ? null : botStat(b);
    const af = s && s.bets + s.calls >= 10 ? (s.calls ? s.bets / s.calls : 9) : null;
    if (af != null && d.type === "fold" && af <= 1) why = `${nm(b)} פסיבי אחרי הפלופ (AF ${af.toFixed(1)}), אז כשהוא מהמר זו בדרך כלל יד. פולד כאן הוא אקספלויט נכון.`;
    if (af != null && d.type === "call" && af >= 3) why = `${nm(b)} אגרסיבי מאוד אחרי הפלופ (AF ${af.toFixed(1)}), יש לו יותר בלופים, אז תשלום רחב יותר מוצדק.`;
  }
  if (!why) return;
  d.exploit = why; d.gtoBest = d.best; d.lvl = "good"; d.score = 90; d.grade = "good"; d.diff = 1.3;
}
// live table: a deviation that targets the known leak of the bot it is aimed at is credited as an exploit.
// Only edge decisions (inaccuracy / mistake by the base line) qualify, and the note names the source and says it is a pro claim.
function personaCheck(d, hero) {
  if (!liveOn() || d.exploit || d.sure || !d.lvl || (d.lvl !== "inacc" && d.lvl !== "mistake")) return;
  // before the flop an exploit moves only hands at the edge of the range (an inaccuracy), never a clear mistake
  if (d.street === "PREFLOP" && d.lvl !== "inacc") return;
  const acts = (G.hs && G.hs.acts) || [], pre = acts.filter((a) => a.st === "PREFLOP"), raisers = pre.filter((a) => a.t === "raise" || a.t === "bet");
  const live = G.p.map((x, i) => i).filter((i) => i !== hero && !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  const nm = (i) => String((G.p[i] || {}).name || "הבוט");
  let v = null, why = null;
  const has = (i, per) => personaOf(i) === per;
  if (d.spotId === "open" && d.dir === "loose") {
    // stealing: everyone left to act folds too much
    if (live.length && live.every((i) => has(i, "overfold") || has(i, "nit") || has(i, "blindfold"))) { v = live[0]; why = `${live.length === 1 ? nm(v) + " מקפל" : "השחקנים שנשארו מקפלים"} יותר מדי מול פתיחה, אז פתיחה רחבה יותר מרוויחה מיד.`; }
  } else if (d.spotId === "cbet" && live.length === 1) {
    const x = live[0];
    if (d.dir === "loose" && (has(x, "overfold") || has(x, "cbetfold"))) { v = x; why = `${nm(x)} מקפל יותר מדי מול c-bet, אז הימור קטן עם יותר ידיים מרוויח.`; }
    if (d.dir === "tight" && has(x, "station")) { v = x; why = `${nm(x)} משלם כמעט הכל, אז בלוף מולו לא עובד וצ'ק עם יד חלשה הוא אקספלויט נכון.`; }
  } else if (d.spotId === "vsopen" && raisers.length && d.dir === "loose") {
    const o = raisers[0].i; if (has(o, "loose")) { v = o; why = `${nm(o)} פותח רחב מדי, אז מגינים מולו עם יותר ידיים.`; }
  } else if (d.spotId === "facebet" && d.type === "fold") {
    const st = acts.filter((a) => a.st === G.street && (a.t === "bet" || a.t === "raise")), b = st.length ? st[st.length - 1].i : null;
    if (b != null && has(b, "nit")) { v = b; why = `${nm(b)} מהמר כמעט רק עם יד חזקה, אז פולד עם יד בינונית מולו הוא אקספלויט נכון.`; }
    else if (b != null && has(b, "honest") && (d.street || G.street) === "RIVER") { v = b; why = `${nm(b)} כמעט לא מבלף בריבר, אז פולד עם יד בינונית מול הימור שלו הוא אקספלויט נכון.`; }
  } else if (d.spotId === "push" && d.dir === "loose") {
    if (live.length && live.every((i) => has(i, "shortnit") || has(i, "overfold"))) { v = live.find((i) => has(i, "shortnit")); if (v == null) v = live[0]; why = `${live.length === 1 ? nm(v) + " משלם" : "השחקנים שנשארו משלמים"} פוש צר מדי, אז פוש רחב יותר מרוויח מהקיפולים.`; }
  } else if (d.spotId === "vs3bet" && raisers.length >= 2 && d.type === "fold") {
    const t = raisers[raisers.length - 1].i; if (has(t, "flatter")) { v = t; why = `${nm(t)} כמעט לא עושה 3-bet, אז כשהוא עושה זו בדרך כלל יד חזקה, ופולד מולו נכון.`; }
  }
  if (!why) return;
  const P = PERSONAS[personaOf(v)];
  d.exploit = P.kind === "data" ? `${why} (נטייה שנמדדה אצל שחקנים אונליין, לא פתרון. בלייב זו נקודת התחלה.)`
    : `${why} (הבוט הזה בנוי עם הליק הזה. זו השערה על שחקני לייב, לא פתרון.)`;
  d.gtoBest = d.best; d.lvl = "good"; d.score = 85; d.grade = "good"; d.diff = 1.2;
}
function newAgg() { return { n: 0, sw: 0, ss: 0, triv: 0, dsum: 0, expl: 0, lv: { best: 0, good: 0, inacc: 0, mistake: 0, blunder: 0 }, src: {}, spot: {}, bb: 0, pctPool: 0 }; }
function aggAdd(A, d) {
  if (!d.lvl) return;
  if (d.trivial) { A.triv++; return; }
  A.n++; A.sw += d.w; A.ss += d.w * d.score; A.lv[d.lvl]++; A.dsum += d.diff || 1; if (d.exploit) A.expl++;
  const sk = d.src === "icm" ? "icm" : d.src === "chip" ? "chip" : "approx", s = (A.src[sk] = A.src[sk] || { n: 0, ss: 0 }); s.n++; s.ss += d.score;
  const p = (A.spot[d.spotId] = A.spot[d.spotId] || { n: 0, sw: 0, ss: 0, bad: 0, tight: 0, loose: 0, bb: 0, pct: 0, lost: 0 });
  p.n++; p.sw += d.w; p.ss += d.w * d.score; p.lost += d.w * (100 - d.score);
  if ((d.lvl === "inacc" || d.lvl === "mistake" || d.lvl === "blunder") && !d.carried) { p.bad++; p[d.dir]++; }
  if (d.carried) A.carried = (A.carried || 0) + 1;
  if (d.src === "icm" && d.lossPct) { p.pct += d.lossPct; A.pctPool += d.lossPct; }
  else if (d.loss && d.lvl !== "best" && d.lvl !== "good") { p.bb += d.loss; A.bb += d.loss; }
}
const aggScore = (A) => (A && A.sw > 0 ? Math.round(A.ss / A.sw) : null);
OPRO.rate = rate;

/* ---- session bookkeeping & UI ---- */
function sess() {
  if (!G) return null;
  if (!C.session || C.session.sid !== G.sessionId) C.session = { sid: G.sessionId, hands: 0, graded: 0, mistakes: 0, loss: 0, prof: newProfile(), log: [], agg: newAgg(), style: HH.newStyle(), by: HH.partsNew(), top: [], blk: newAgg(), blkNo: 0, d: G.botLevel === "pro" ? 2 : 1, bots: !(typeof remoteMode !== "undefined" && remoteMode) };
  return C.session;
}
OPRO.profile = () => (sess() || {}).prof;

function afterHand() {
  const hero = soloHero(); if (hero == null || !G) return;
  const ss = sess(); if (!ss) return;
  const H = G.hs; if (!H) return;
  const posAt = (G._opPos && G._opPos.hand === G.hand) ? G._opPos.map : {};
  if (!(posAt[hero] || (G.p[hero].hole && G.p[hero].hole.length === 2))) return; // hero was not dealt in (busted)
  if (G.p[hero].hole && G.p[hero].hole.length === 2) { try { profileFromHand(H, hero, posAt, ss.prof); } catch (e) { console.warn(e); } }
  // career leaks (persist across sessions)
  try { const car = LS.get("op_leaks", newProfile()); profileFromHand(H, hero, posAt, car); LS.set("op_leaks", car); } catch (e) {}
  const rec = C.hand && C.hand.hand === G.hand ? C.hand : { hand: G.hand, decisions: [], exploits: [] };
  rec.exploits = (G._opExploit && G._opExploit.hand === G.hand) ? G._opExploit.tags.slice() : [];
  rec.hole = G.p[hero].hole ? G.p[hero].hole.slice() : []; rec.board = G.board.slice();
  try {
    const d0 = rec.decisions[0]; rec.posName = (d0 && d0.posName) || seatName(hero) || "?";
    if (rec.effBB == null) { const st = H.start || [], ot = st.map((s, i) => i).filter((i) => i !== hero && (!H.inHand || H.inHand[i]) && st[i] > 0); if (st[hero] && ot.length) rec.effBB = Math.round((Math.min(st[hero], Math.max(...ot.map((i) => st[i]))) / G.bb) * 10) / 10; }
    if (rec.hole.length === 2) HH.styleAdd(ss.style, HH.fromEngine(H, hero), rec.posName);
  } catch (e) { console.warn(e); }
  ss.hands++;
  rec.decisions.forEach((d) => { if (d.grade === "mistake" || d.grade === "inaccuracy" || d.grade === "good") ss.graded++; if (d.grade === "mistake" && !d.carried) ss.mistakes++; if (d.carried) ss.carried = (ss.carried || 0) + 1; if (d.loss) ss.loss += d.loss; });
  rec.decisions.forEach((d) => { aggAdd(ss.agg, d); aggAdd(ss.blk, d); });
  if (ss.blk.n >= 10) playBlock(ss);
  ss.log.push(rec); if (ss.log.length > 60) ss.log.shift();
  try { HH.partsAdd(ss.by, rec); ss.top = ss.top.concat(HH.costly([rec])).sort(HH.costCmp).slice(0, 5); } catch (e) { console.warn(e); }
  if (ss.hands % 25 === 0) bgSend(ss);
  C.last = rec; C.hand = null;
  // mistakes become review drills in the gym
  rec.decisions.forEach((d) => { if (d.spot && (d.spot.kind === "push" || d.spot.kind === "call") && d.grade === "mistake") GYM.addReview({ mod: d.spot.kind === "push" ? "push" : "call", p: d.spot, src: "live" }); });
  renderCoach();
  const bad = rec.decisions.some((d) => d.grade === "mistake");
  if (bad && C.cfg.on && C.cfg.pauseOnMistake && !G.paused && !G.ended) { try { togglePause(); } catch (e) {} openReview(rec); }
}

/* ---- remote coach sessions: grade every human student's decisions on the host, for the lesson summary ---- */
const STU = (OPRO.stu = { sid: null, d: {} });
function stuOf(name) {
  if (STU.sid !== G.sessionId) { STU.sid = G.sessionId; STU.d = {}; }
  return STU.d[name] || (STU.d[name] = { n: 0, good: 0, inacc: 0, mist: 0, loss: 0, pre: [0, 0], post: [0, 0], log: [] });
}
function captureStudent(type, target) {
  if (typeof remoteMode === "undefined" || !remoteMode || !isHost || !G || G.ended || G.paused) return;
  const seat = G.current; if (seat == null || (G.botSeats || []).includes(seat)) return;
  const q = G.p[seat]; if (!q || !q.hole || q.hole.length !== 2 || q.fold) return;
  const c = callAmt(seat), bb = G.bb;
  if (type === "check") type = "call";
  if (type === "fold" && c === 0) type = "call";
  if (type === "raise" && target >= q.bet + q.stack) type = "jam";
  const label = actLabel(type, c, q, target, bb);
  const d = { hand: G.hand, street: G.street, type, label, c: Math.min(c, q.stack), pot: G.pot, bbv: bb, key: S.key(q.hole[0], q.hole[1]), hole: q.hole.slice(), board: G.board.slice(), pos: seatCat(seat), posName: seatName(seat) };
  if (type === "call" && c > 0 && c >= q.stack) d.allIn = true;
  try { grade(d, seat, q, c, bb, type, target); pkoNote(d); rate(d); } catch (e) { return; }
  const r = stuOf(q.name); if (!r.hh || r.hh.hand !== G.hand) r.hh = { hand: G.hand, ds: [] };
  try { chainCheck(d, r.hh.ds, q); } catch (e) {}
  r.hh.ds.push(d);
  if (!d.lvl || d.trivial) return;
  // same scale as the solo coach: an estimate (table, rule or approximation) is never counted as a clear mistake
  const g = d.lvl === "best" || d.lvl === "good" ? "good" : d.lvl === "inacc" || (d.soft && !d.sure) ? "inaccuracy" : "mistake";
  const pre = G.street === "PREFLOP";
  // a carried mistake lowers the score but counts toward its root, not as one more mistake
  r.n++; if (g === "good") r.good++; else if (g === "inaccuracy") r.inacc++; else if (d.carried) r.carr = (r.carr || 0) + 1; else r.mist++;
  if (g !== "good" && d.soft) r.est = (r.est || 0) + 1;
  r.loss += d.loss || 0;
  const pp = pre ? r.pre : r.post; pp[0]++; if (g === "good") pp[1]++;
  if (g !== "good") { r.log.push({ h: G.hand, st: G.street, k: d.key, hole: d.hole, pos: d.pos, lab: d.carried ? "נגררת: " + label : label, cr: d.carried ? 1 : 0, best: d.best || "", txt: String(d.text || "").replace(/[\u2066-\u2069]/g, ""), loss: Math.round((d.loss || 0) * 100) / 100, g: g === "mistake" ? "m" : "i" }); if (r.log.length > 80) r.log.shift(); }
}
OPRO.studentReport = function (name) {
  const r = STU.sid === (G && G.sessionId) ? STU.d[name] : null; if (!r || !r.n) return null;
  const score = Math.round(100 * (r.good + 0.5 * r.inacc) / r.n);
  // root mistakes first, then what they carried, then inaccuracies
  const rk = (x) => (x.g === "m" ? (x.cr ? 1 : 0) : 2);
  const top = r.log.slice().sort((a, b) => (rk(a) === rk(b) ? (a.h === b.h ? 0 : b.loss - a.loss) : rk(a) - rk(b))).slice(0, 6);
  return { score, n: r.n, good: r.good, inacc: r.inacc, mist: r.mist, carr: r.carr || 0, est: r.est || 0, loss: Math.round(r.loss * 10) / 10, pre: r.pre, post: r.post, top };
};

// per hand of this session, a student's decisions that were not good: { hand number: { m: clear mistakes, i: inaccuracies (a carried mistake counts here), loss } }
OPRO.handNotes = function (name) {
  const r = STU.sid === (G && G.sessionId) ? STU.d[name] : null, out = {};
  for (const x of (r && r.log) || []) { const o = out[x.h] || (out[x.h] = { m: 0, i: 0, loss: 0 }); if (x.g === "m" && !x.cr) o.m++; else o.i++; o.loss += x.loss || 0; }
  return out;
};

// league: every 10 scored decisions vs the bots go to the league as one item, weighted by their score (the server caps it)
// a short summary of the game for the player's history: numbers and leak names, never the hands (games against the bots only, not a live room)
function bgSummary(ss) {
  const A = ss.agg, by = HH.partsRows(ss.by || HH.partsNew()), S = ss.style || HH.newStyle(), st = {};
  HH_STYLE.forEach(([, a, b]) => { st[a] = [S[a], S[b]]; });
  const wp = by.posRows.filter(([, a]) => a.bb > 0.05).sort((x, y) => y[1].bb - x[1].bb)[0];
  return { sid: lgHash(String(ss.sid)), hands: ss.hands, n: A.n, sc: aggScore(A), mis: A.lv.mistake + A.lv.blunder, bb: Math.round(A.bb * 10) / 10, lv: ss.d === 2 ? "pro" : "std",
    cash: typeof isCashMode === "function" && isCashMode() ? 1 : 0, lk: leaksOf(A).map((l) => ({ k: l.id, he: l.he, bad: l.bad, n: l.n })), st, wp: wp ? { pos: wp[0], bb: Math.round(wp[1].bb * 10) / 10 } : null };
}
function bgSend(ss, beacon) {
  try {
    if (!ss || !ss.bots || !isStudent() || ss.hands < 10 || !ss.agg || ss.agg.n < 5 || ss.bgSent === ss.hands) return;
    const body = JSON.stringify(bgSummary(ss)); ss.bgSent = ss.hands;
    if (beacon && navigator.sendBeacon) navigator.sendBeacon("/api/me/botgame", new Blob([body], { type: "application/json" }));
    else fetch("/api/me/botgame", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true, credentials: "same-origin" }).catch(() => {});
  } catch (e) {}
}
OPRO.bgSend = (beacon) => bgSend(C.session, beacon);
function playBlock(ss, final) {
  const b = ss.blk; if (!b || b.n < (final ? 5 : 10)) return;
  const sc = aggScore(b); ss.blkNo++; ss.blk = newAgg();
  try { lgPush("play:" + lgHash(String(ss.sid)) + ":" + ss.blkNo, true, ss.d || 1, { kind: "play", w: sc / 100, n: b.n, h: Math.round(100 * b.dsum / b.n) / 100 }); } catch (e) {}
}
// a grade from a table, rule or approximation says so on the badge
function lvlBadge(d) {
  const L = LV[d.lvl]; if (!L) return gradeBadge(d.grade);
  if (d.carried) return `<span class="opb bad">טעות נגררת</span>`;
  const he = d.soft && !d.exploit && !(d.sure && d.lvl === "mistake") ? ({ good: "קו טוב (הערכה)", inacc: "אי-דיוק (הערכה)", mistake: "כנראה טעות (הערכה)" }[d.lvl] || L.he) : L.he;
  return `<span class="opb ${L.cls}">${he}</span>`;
}
function gradeBadge(g) {
  return { good: '<span class="opb good">נכון</span>', inaccuracy: '<span class="opb warn">לא מדויק</span>', mistake: '<span class="opb bad">טעות</span>', warn: '<span class="opb warn">שים לב</span>', info: '<span class="opb info">מידע</span>' }[g] || "";
}
function handSummary(rec) {
  const m = rec.decisions.filter((d) => d.grade === "mistake").length, w = rec.decisions.filter((d) => d.grade === "warn" || d.grade === "inaccuracy").length;
  if (!rec.decisions.length) return "לא קיבלת החלטות ביד הזו";
  if (m) return `${m} ${m > 1 ? "טעויות" : "טעות"} ביד`;
  if (w) return "יד סבירה, יש מה לשפר";
  return "יד נקייה";
}
function renderCoach() {
  let el = document.getElementById("opCoach");
  const hero = soloHero();
  if (!C.cfg.on || hero == null || !G || G.ended) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "opCoach"; document.body.appendChild(el); }
  const ss = sess(), rec = C.last, prof = ss.prof, leaks = OPRO.leaks(prof);
  const lvl = G.botLevel === "pro" ? '<span class="opb pro">בוטים: חזקים</span>' : G.botLevel === "live" ? '<span class="opb pro">בוטים: לייב</span>' : '<span class="opb info">בוטים: רגיל</span>';
  let body = "";
  if (C.cfg.open) {
    const A = ss.agg, sc = A.n >= 3 ? aggScore(A) : null, bad = A.lv.mistake + A.lv.blunder;
    body = `<div class="opc-sum"><div><b class="${scoreCls(sc)}">${sc == null ? "-" : sc}</b><span>ציון הסשן</span></div><div><b>${ss.hands}</b><span>ידיים</span></div><div><b>${bad}</b><span>טעויות</span></div></div>` +
      `<button type="button" class="opc-rv" onclick="OPRO.sessionReview()">סיכום הסשן: ציון, ליקים ומשוב</button>` +
      (liveOn() ? `<div class="opc-leaks"><div class="opc-t">היריבים בשולחן</div>${G.p.map((x, i) => i).filter((i) => i !== hero && !G.p[i].busted).map((i) => { const P = PERSONAS[personaOf(i)]; return P ? `<div class="opc-leak"><b>${esc(G.p[i].name)}</b> - ${esc(P.he)}. ${esc(P.tip)}</div>` : ""; }).join("")}</div>` : "") +
      (rec ? `<div class="opc-last" onclick="OPRO.closeModal();OPRO.openReview()"><div class="opc-lh">יד #${rec.hand} <span class="ltr">${rec.hole && rec.hole.length ? rec.hole.map(cardHTML).join("") : ""}</span></div><div>${handSummary(rec)}</div>${rec.decisions.slice(0, 3).map((d) => `<div class="opc-d">${lvlBadge(d)} <span>${d.street === "PREFLOP" ? "פריפלופ" : d.street === "FLOP" ? "פלופ" : d.street === "TURN" ? "טרן" : "ריבר"}: ${esc(d.label)}</span>${d.loss ? ` <em>${ISO("-" + d.loss.toFixed(2) + "BB")}</em>` : ""}</div>`).join("")}<div class="opc-more">לניתוח המלא</div></div>` : '<div class="opc-empty">אחרי כל יד יופיע כאן ניתוח של ההחלטות שלך.</div>') +
      (G.botLevel === "pro" || G.botLevel === "live" ? `<div class="opc-leaks"><div class="opc-t">מה הבוטים למדו עליך</div>${leaks.length ? leaks.map((l) => `<div class="opc-leak">${esc(l.he)} <em>${pct(l.rate)} מ-${l.n}</em></div>`).join("") : '<div class="opc-empty">עדיין אין מספיק ידיים. הבוטים עוקבים אחרי הדפוסים שלך.</div>'}</div>` : "") +
      `<label class="opc-tg"><input type="checkbox" ${C.cfg.pauseOnMistake ? "checked" : ""} onchange="OPRO.coach.cfg.pauseOnMistake=this.checked;OPRO.coach.save()"> לעצור את המשחק אחרי טעות</label>`;
  }
  const dot = rec ? (rec.decisions.some((d) => d.grade === "mistake") ? "bad" : rec.decisions.some((d) => d.grade === "warn" || d.grade === "inaccuracy") ? "warn" : "good") : "";
  el.className = C.cfg.open ? "open" : "";
  el.innerHTML = `<div class="opc-h" onclick="OPRO.toggleCoach()"><span class="opc-dot ${dot}"></span><b>המאמן</b>${lvl}<span class="opc-x">${C.cfg.open ? "▾" : "▸"}</span></div>${body}`;
}
OPRO.toggleCoach = () => {
  if (window.innerWidth < 760) { // phones: the panel would cover the table, so open it as a sheet
    C.cfg.open = true; renderCoach();
    const el = document.getElementById("opCoach"); const body = el ? el.innerHTML : "";
    C.cfg.open = false; renderCoach();
    modal(`<div class="opm-h"><h3>המאמן</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div><div class="opc-sheet">${body.replace(/<div class="opc-h"[\s\S]*?<\/div>/, "")}</div>`);
    return;
  }
  C.cfg.open = !C.cfg.open; C.save(); renderCoach();
};

function decisionBlock(d) {
  const bbv = d.bbv || (G && G.bb) || 1, off = d.lvl && d.lvl !== "best" && d.lvl !== "good";
  const cost = d.src === "icm" ? (d.lossPct ? ISO("-" + d.lossPct.toFixed(2) + "%") : "") : off && d.loss ? ISO("-" + d.loss.toFixed(2) + "BB") : "";
  let h = `<div class="opr-d ${d.grade} ${d.lvl || ""}"><div class="opr-dh">${lvlBadge(d)} <b>${d.street === "PREFLOP" ? "פריפלופ" : d.street === "FLOP" ? "פלופ" : d.street === "TURN" ? "טרן" : "ריבר"}</b> <span>${esc(d.pos)} · ${esc(d.label)}${d.c && d.type === "fold" ? ` (${(d.c / bbv).toFixed(1)}BB לתשלום)` : ""}</span>${cost ? `<em>${cost}</em>` : ""}</div>`;
  if (d.board && d.board.length) h += `<div class="opr-board ltr">${d.board.map(cardHTML).join("")}</div>`;
  if (d.lvl) h += `<p class="opr-best">מה עשית: <b class="me">${esc(d.label)}</b>${d.exploit ? " · אקספלויט נכון" : d.best && d.lvl !== "best" ? ` · הקו החזק: <b>${esc(d.best)}</b>` : d.lvl === "best" ? " · זה הקו החזק" : ""}</p>`;
  h += `<p>${d.exploit ? "<b>לפי האסטרטגיה הבסיסית: </b>" : d.lvl ? "<b>למה: </b>" : ""}${esc(d.text || "")}</p>`;
  if (!d.lvl && d.best && d.grade !== "good") h += `<p class="opr-best">הפעולה הטובה יותר: <b>${esc(d.best)}</b></p>`;
  if (off) h += `<p class="opr-note"><b>העלות: </b>${d.src === "icm" && !d.soft ? `${ISO((d.lossPct || 0).toFixed(2) + "%")} מקופת הפרסים` : d.src === "chip" && !d.soft ? `${ISO((d.loss || 0).toFixed(2) + "BB")} לפי נאש` : d.loss ? `בערך ${ISO(d.loss.toFixed(2) + "BB")} (הערכה)` : "בלי מספר מדויק: המצב נבדק לפי טבלה או כלל, ולכן הציון רך יותר"}.</p>`;
  if (d.exploit) h += `<p class="opr-expl"><span class="opb best">אקספלויט נכון</span> ${esc(d.exploit)}${d.gtoBest ? ` הקו של האסטרטגיה הבסיסית: <b>${esc(d.gtoBest)}</b>.` : ""}</p>`;
  if (d.trivial) h += '<p class="opr-note">פולד קל: ההחלטה מוצגת, אבל לא נכנסת לציון.</p>';
  if (d.chain) h += `<p class="opr-note"><b>הטעות העיקרית ביד: </b>היא נגררה ל-${d.chain === 1 ? "החלטה אחת" : d.chain + " החלטות"} אחריה.</p>`;
  if (d.estimate && d.src === "approx") h += '<p class="opr-note">האקוויטי מחושב מול טווח משוער של היריב, לא מול הקלפים שלו בפועל.</p>';
  if (d.spot && (d.spot.kind === "icmpush" || d.spot.kind === "icmcall")) {
    const sp = d.spot;
    h += `<div class="opr-grid"><div class="opc-t">${sp.kind === "icmpush" ? "טווח הפוש לפי ICM" : "טווח התשלום לפי ICM"} ב-${sp.st.toFixed(1)}BB</div>${gridHTML((i) => ({ cls: (sp.range[i] >= 0.5 ? "in" : "") + (i === sp.i ? " me" : "") }))}</div>`;
  } else if (d.spot) {
    const sp = d.spot;
    const inR = (i) => sp.kind === "push" ? S.inPush(sp.ante, sp.behind, i, sp.st) : S.inCall(sp.ante, sp.behind, sp.cb, i, sp.st);
    h += `<div class="opr-grid"><div class="opc-t">${sp.kind === "push" ? `טווח הפוש לפי נאש ב-${sp.st.toFixed(1)}BB` : `טווח התשלום לפי נאש ב-${sp.st.toFixed(1)}BB`}</div>${gridHTML((i) => ({ cls: (inR(i) ? "in" : "") + (i === sp.i ? " me" : "") }))}</div>`;
  }
  return h + "</div>";
}
function exploitBlock(tags) {
  if (!tags || !tags.length) return "";
  const T = { range: "לפני הפלופ הבוטים שיחקו לפי טבלאות טווחים לפי עמדה ועומק.", cash: "בקאש הבוטים שיחקו את הפלופ לפי מחקר הקאש: ברמת חזקים c-bet בערך ב-63% מהפעמים לשליש קופה (פחות על בורד נמוך או בצבע אחד), ובוטי הלייב מקפלים יותר מול c-bet ומול רייז בפוטים של 3-bet.", deep: "עם ערימה עמוקה הבוטים לא מסכנים את כל הערימה בלי יד חזקה: הימור במקום אול-אין, ופחות רייזים חוזרים עם ידיים בינוניות.", board: "החלטה בפלופ לפי סוג הבורד: c-bet קטן ותדיר בבורדים יבשים, יותר צ'קים בבורדים מחוברים ובצבע אחד, וכמעט בלי דונק בט.", icm: "אול-אין או תשלום של בוט לפי ICM של השולחן: מבנה הפרסים והערימות של כולם.", cbet: "ה-c-bet הגיע עם יד חלשה, כי אתה מקפל הרבה מול c-bet.", barrel: "הימור בטרן או בריבר בלי יד, כי אתה מקפל הרבה בטרן ובריבר.", value: "הימור ואליו עם יד בינונית, כי אתה משלם הרבה.", nobluff: "הבוט ויתר על בלוף, כי אתה משלם הרבה.", steal: "סטיל עם יד חלשה, כי אתה מקפל הרבה מהבליינדים.", "3bet": "3-bet בלוף, כי אתה מקפל הרבה מול 3-bet.", widen: "הבוט נכנס עם טווח רחב יותר, כי אתה פותח הרבה ידיים.", nash: "הפוש או התשלום של הבוט מבוסס על טבלת נאש מחושבת." };
  const uniq = [...new Set(tags)];
  return `<div class="opr-x"><div class="opc-t">איך הבוטים שיחקו נגדך ביד הזו</div>${uniq.map((t) => `<div class="opc-leak">${esc(T[t] || t)}</div>`).join("")}</div>`;
}
function openReview(rec, back) {
  rec = rec || C.last; if (!rec) return;
  const ss = sess(), leaks = ss ? OPRO.leaks(ss.prof) : [];
  const html = `<div class="opm-h"><h3>ניתוח יד #${rec.hand}</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>
   <div class="opr-top"><div><span>היד שלך</span><div class="ltr">${(rec.hole || []).map(cardHTML).join("")}</div></div>${(rec.board || []).length ? `<div><span>בורד</span><div class="ltr">${rec.board.map(cardHTML).join("")}</div></div>` : ""}</div>
   ${rec.decisions.length ? rec.decisions.map(decisionBlock).join("") : '<p class="opc-empty">לא קיבלת החלטות ביד הזו.</p>'}
   ${exploitBlock(rec.exploits)}
   ${leaks.length ? `<div class="opr-x"><div class="opc-t">מה לתקן</div>${leaks.map((l) => `<div class="opc-leak"><b>${esc(l.he)}</b> (${pct(l.rate)} מ-${l.n} פעמים). ${esc(l.fix)}</div>`).join("")}</div>` : ""}
   <div class="opm-f">${G && G.paused ? '<button type="button" class="btn gold" onclick="OPRO.closeModal();togglePause()">המשך לשחק</button>' : '<button type="button" class="btn gold" onclick="OPRO.closeModal()">סגור</button>'}${back ? '<button type="button" class="btn" onclick="OPRO.sessionReview()">חזרה לסיכום</button>' : ""}${rec.decisions.some((d) => d.spot) ? '<span class="opr-note">הטעויות המחושבות נשמרו לחזרה במעבדת התרגול.</span>' : ""}</div>`;
  modal(html, "wide");
}
OPRO.openReview = () => openReview();
/* ---- the session review: score, levels, the biggest leaks by spot, coach feedback, every hand ---- */
const bidi = (t) => esc(t).replace(/\b(c-bet|\d-bet|ICM|chip EV|SB|BB|BTN|CO)\b/g, "\u2066$1\u2069");
const scoreCls = (sc) => (sc == null ? "" : sc >= 85 ? "sc-hi" : sc >= 70 ? "sc-mid" : "sc-lo");
function coachWords(A, sc, leaks) {
  const out = [];
  if (A.n < 5) { out.push("עדיין מעט החלטות שנבדקו. שחק עוד כמה ידיים כדי שהציון יהיה אמין."); return out; }
  out.push(sc >= 90 ? "סשן חזק מאוד. רוב ההחלטות שלך הן הקו החזק, ואין ליק שחוזר על עצמו." :
    sc >= 78 ? "סשן טוב. רוב ההחלטות נכונות, ויש כמה מקומות קבועים שבהם הולכים צ'יפים." :
    sc >= 62 ? "סשן סביר, אבל יש ליק ברור שחוזר. תתמקד בו בסשן הבא, לא בהכול ביחד." :
    "סשן קשה. לפני הסשן הבא שווה לעבור על הספוטים למטה, אחד אחד.");
  const strong = Object.entries(A.spot).filter(([k, p]) => k !== "other" && p.n >= 3 && p.ss / p.sw >= 85).sort((x, y) => y[1].n - x[1].n)[0];
  if (strong) out.push(`החוזקה שלך היום: ${SPOTS[strong[0]].he} (${Math.round(strong[1].ss / strong[1].sw)}).`);
  if (A.expl) out.push(`${A.expl === 1 ? "אקספלויט נכון אחד" : A.expl + " אקספלויטים נכונים"} מול הבוטים: זיהית ליק אצל בוט וסטית מהקו הבסיסי בכיוון הנכון. ככה משחקים מול שחקן עם ליק.`);
  const L = leaks[0];
  if (L && L.tip) out.push(`הדבר הראשון לתקן: ${L.he}. ${L.tip}`);
  if (A.src.icm && Object.values(A.spot).some((p) => p.pct > 0)) out.push("בספוטים של ICM טעות עולה כסף מהפרסים, לא רק צ'יפים. מול ערימות קצרות ובבאבל, התשלום צריך להיות צר יותר מבחישוב צ'יפים רגיל.");
  return out;
}
function leaksOf(A) {
  return Object.entries(A.spot).filter(([k, p]) => p.bad > 0 && k !== "other")
    .map(([k, p]) => { const dir = p.tight >= p.loose ? "tight" : "loose", S0 = SPOTS[k] || SPOTS.other;
      return { id: k, he: S0.he, n: p.n, bad: p.bad, score: Math.round(p.ss / p.sw), bb: p.bb, pct: p.pct, lost: p.lost, tip: S0[dir] || S0.tight || S0.loose, dir }; })
    .sort((x, y) => y.lost - x.lost).slice(0, 3);
}
function sessionReview() {
  const ss = C.session; if (!ss) return;
  const A = ss.agg, sc = aggScore(A), leaks = leaksOf(A), by = HH.partsRows(ss.by || HH.partsNew()), words = coachWords(A, sc, leaks).concat(HH.whereWords(A, by));
  const bar = ["best", "good", "inacc", "mistake", "blunder"].map((k) => A.n && A.lv[k] ? `<i class="${LV[k].cls}" style="flex:${A.lv[k]}" title="${LV[k].he}"></i>` : "").join("");
  const legend = ["best", "good", "inacc", "mistake", "blunder"].map((k) => `<span><span class="opb ${LV[k].cls}">${LV[k].he}</span> ${A.lv[k]}</span>`).join("");
  const hands = ss.log.filter((r) => r.decisions.some((d) => d.lvl)).slice().reverse().map((r) => {
    const ds = r.decisions.filter((d) => d.lvl), worst = ds.reduce((a, d) => (LV[d.lvl].s < LV[a.lvl].s ? d : a), ds[0]);
    const bb = ds.reduce((a, d) => a + (d.src !== "icm" && d.lvl !== "best" && d.lvl !== "good" && d.loss ? d.loss : 0), 0), pc = ds.reduce((a, d) => a + (d.lossPct || 0), 0);
    return `<div class="opv-h" onclick="OPRO.reviewHand(${r.hand})"><b>#${r.hand}</b><span class="ltr">${(r.hole || []).map(cardHTML).join("")}</span><span class="opv-ds">${ds.map((d) => esc(d.label)).join(" · ")}</span>${lvlBadge(worst)}<em>${pc >= 0.005 ? ISO("-" + pc.toFixed(2) + "%") : bb >= 0.05 ? ISO("-" + bb.toFixed(1) + "BB") : ""}</em></div>`;
  }).join("");
  const html = `<div class="opm-h"><h3>סיכום הסשן</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>
  <div class="opv-top"><div class="opv-score ${scoreCls(sc)}"><b>${sc == null ? "-" : sc}</b><span>מתוך 100</span></div>
   <div class="opv-kpi"><div><b>${ss.hands}</b><span>ידיים</span></div><div><b>${A.n}</b><span>החלטות שנבדקו</span></div><div><b>${A.lv.mistake + A.lv.blunder}</b><span>טעויות</span></div>
   <div><b>${ISO(A.bb.toFixed(1) + "BB")}</b><span>הפסד בטעויות</span></div>${A.pctPool ? `<div><b>${ISO(A.pctPool.toFixed(2) + "%")}</b><span>מקופת הפרסים (ICM)</span></div>` : ""}</div></div>
  ${A.n ? `<div class="opv-bar">${bar}</div><div class="opv-leg">${legend}</div>` : ""}
  <div class="opv-fb"><div class="opc-t">משוב מהמאמן</div>${words.map((w) => `<p>${bidi(w)}</p>`).join("")}</div>
  ${leaks.length ? `<div class="opc-t">הליקים הגדולים בסשן</div>${leaks.map((l, i) => `<div class="opv-leak"><div class="opv-lh"><b>${i + 1}. ${bidi(l.he)}</b><span>${l.bad} מתוך ${l.n} לא מדויקות · ציון ${l.score}${l.pct ? " · " + ISO("-" + l.pct.toFixed(2) + "%") : l.bb ? " · " + ISO("-" + l.bb.toFixed(1) + "BB") : ""}</span></div>${l.tip ? `<p>${bidi(l.tip)}</p>` : ""}</div>`).join("")}` : ""}
  <div id="opBgHist"></div>
  ${HH.deep({ by, cost: ss.top, S: ss.style, open: "OPRO.reviewHand", where: "במשחק הזה", note: "המספרים נספרו מהידיים במשחק הזה." })}
  ${hands ? `<div class="opc-t">יד אחרי יד (לחיצה לניתוח המלא)</div><div class="opv-hands">${hands}</div>` : '<p class="opc-empty">עוד אין החלטות שנבדקו בסשן הזה.</p>'}
  <p class="opr-note">הציון הוא ממוצע של כל ההחלטות שיש להן תשובה: "הכי טוב" 100, "טוב" 90, "אי-דיוק" 65, "טעות" 30, "טעות חמורה" 0. החלטות שנבדקו לפי קירוב (טבלאות טווחים, כללי בורד, הערכת אקוויטי) נשקלות פחות ומקבלות ציון רך יותר: אי-דיוק 75, טעות 50, ובלי "טעות חמורה". פולדים קלים עם ידיים רחוקות מהטווח לא נכנסים לציון. סטייה מהקו הבסיסי שמנצלת ליק של הבוט (לפי הנתונים שלו בסשן) נחשבת "טוב".${isStudent() ? " כל 10 החלטות שנבדקו נכנסות לליגה לפי הציון שלהן ולפי הקושי של המצבים: מצבים צמודים שווים יותר, ומצבים ברורים פחות. בלי נקודות מתחת לציון 50, ועד חצי מהתקרה היומית." : ""}</p>
  <div class="opm-f">${A.n ? '<button type="button" class="btn" onclick="OPRO.sessionCopy()">העתקה למאמן</button>' : ""}<button type="button" class="btn gold" onclick="OPRO.closeModal()">סגור</button></div>`;
  modal(html, "wide");
  bgHist(ss);
}
// progress across the player's games against the bots: this game against the ones before, the leak that comes back
async function bgHist(ss) {
  if (!ss || !ss.bots || !isStudent()) return;
  let L = []; try { const r = await fetch("/api/me/botgames", { credentials: "same-origin" }); const j = await r.json(); L = (j && j.list) || []; } catch (e) { return; }
  const box = document.getElementById("opBgHist"); if (!box || !C.session || C.session !== ss) return;
  const me = lgHash(String(ss.sid)), prev = L.filter((g) => g && g.sid !== me && g.sc != null && g.n >= 5); if (!prev.length) return;
  const A = ss.agg, sc = aggScore(A), last = prev.slice(0, 5), avg = Math.round(last.reduce((a, g) => a + g.sc, 0) / last.length), out = [];
  if (sc != null) { const df = sc - avg; out.push(`הציון במשחק הזה: ${sc}. ${last.length === 1 ? "במשחק הקודם" : `בממוצע של ${last.length} המשחקים הקודמים`}: ${avg}${Math.abs(df) >= 3 ? ` (${df > 0 ? "עלייה" : "ירידה"} של ${Math.abs(df)} נקודות)` : ""}.`); }
  const top = leaksOf(A)[0];
  if (top) { const k = last.filter((g) => (g.lk || []).some((l) => l.k === top.id)).length; if (k >= 2) out.push(`הליק "${top.he}" הופיע גם ב-${k} מתוך ${last.length} המשחקים הקודמים. כדאי להתמקד בה.`); }
  const dt = (t) => { const d = new Date(t); return d.getDate() + "." + (d.getMonth() + 1); };
  const rows = prev.slice(0, 6).map((g) => [dt(g.ts), g.hands, `<b class="${scoreCls(g.sc)}">${g.sc}</b>`, g.mis, esc((g.lk && g.lk[0] && g.lk[0].he) || "-")]);
  box.innerHTML = `<div class="opc-t">ההתקדמות שלך מול הבוטים</div>${out.map((w) => `<p class="opv-bgp">${bidi(w)}</p>`).join("")}${hhTable(["מתי", "ידיים", "ציון", "טעויות", "הליק הראשון"], rows)}<p class="opr-note">בחשבון שלך נשמר רק סיכום של כל משחק (מספרים ושמות הליקים), בלי הידיים עצמן.</p>`;
}
OPRO.sessionReview = sessionReview;
OPRO.sessionCopy = () => { const ss = C.session; if (ss) HH.copy({ title: "משחק מול בוטים - OUTPLAY POKER LAB", hands: ss.hands, A: ss.agg, by: HH.partsRows(ss.by || HH.partsNew()), S: ss.style, cost: ss.top }); };
OPRO.reviewHand = (h) => { const ss = C.session, rec = ss && (ss.log.find((r) => r.hand === h) || ((ss.top || []).find((x) => x.r.hand === h) || {}).r); if (rec) openReview(rec, true); };
OPRO.sessionScore = () => { const ss = C.session; return ss ? { score: aggScore(ss.agg), agg: ss.agg, leaks: leaksOf(ss.agg) } : null; };
function modal(html, cls) {
  let m = document.getElementById("opModal");
  if (!m) { m = document.createElement("div"); m.id = "opModal"; m.addEventListener("click", (e) => { if (e.target === m) OPRO.closeModal(); }); document.body.appendChild(m); }
  m.innerHTML = `<div class="opm ${cls || ""}">${html}</div>`; m.classList.add("open");
}
OPRO.closeModal = () => { const m = document.getElementById("opModal"); if (m) m.classList.remove("open"); };

/* =====================================================================
   HAND-HISTORY ANALYZER: the player's own hands (GGPoker and ClubGG text, and the PokerStars layout that tracking tools
   write for ClubGG), graded by the same coach as the table.
   Everything runs in this browser. The text is read here; each hand is replayed on the table engine inside a hidden
   copy of this page (/?hh=1: it joins no room, plays no sound and cannot write to this browser's storage), the coach
   grades every decision of the player, and the results come back to this page. Nothing is sent to the server or saved.
   ===================================================================== */
const HH = (OPRO.hh = { MAX: 400, frame: null, last: null, busy: false });
const hhAmt = (s) => { const v = parseFloat(String(s == null ? "" : s).replace(/[^\d.]/g, "")); return isFinite(v) ? v : NaN; };
const hhCard = (c) => { const m = /^(10|[2-9TJQKA])([cdhs])$/i.exec(String(c || "").trim()); return m ? (m[1] === "10" ? "T" : m[1].toUpperCase()) + m[2].toLowerCase() : null; };
const HH_HEAD = /^(?:PokerStars (?:Zoom |Home Game )?Hand #|ClubGG Hand #|Poker Hand #)/;
// the text as the sites write it, without direction marks (Hebrew names and tournament names), zero-width signs or odd spaces
HH.clean = (text) => String(text || "").replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "").replace(/\u00A0/g, " ").replace(/\r\n?/g, "\n");
HH.split = (text) => HH.clean(text)
  .split(/\n(?=[ \t]*(?:PokerStars (?:Zoom |Home Game )?Hand #|ClubGG Hand #|Poker Hand #))/).map((b) => b.trim()).filter((b) => HH_HEAD.test(b));
// one hand -> { h } or { why }. Names stay only inside this object, to match actions to seats; the results show positions
HH.parseOne = (blk) => {
  const L = blk.split("\n").map((x) => x.trim()).filter(Boolean), head = L[0] || "";
  // ClubGG's PokerCraft writes NLH for hold'em. A bomb pot has no blinds and no decisions before the flop
  if (!/(?:Hold'?em|\bNLH) No Limit/i.test(head) || /Omaha|Short ?Deck|6\+|Six Plus/i.test(head)) return { why: "game" };
  if (/Bomb Pot/i.test(head)) return { why: "bomb" };
  const tour = /Tournament #|\bLevel ?[\dIVXL]/i.test(head);
  const hi = L.findIndex((x) => /^\*\*\* HOLE CARDS \*\*\*/i.test(x)); if (hi < 0) return { why: "format" };
  const bt = /Seat #(\d+) is the button/i.exec(L.slice(0, hi).join("\n"));
  const seats = [], raw = []; let sbName = null, bbName = null, odd = false;
  for (let k = 1; k < hi; k++) {
    const x = L[k]; let m;
    if ((m = /^Seat (\d+): (.+?) \(\s*[$€£¥₪]?([\d,.]+) in chips/i.exec(x))) { seats.push({ seat: +m[1], name: m[2], stack: hhAmt(m[3]) }); continue; }
    if ((m = /^(.+?): posts (?:the )?ante [$€£¥₪]?([\d,.]+)/i.exec(x))) { raw.push([m[1], "ante", hhAmt(m[2])]); continue; }
    if ((m = /^(.+?): posts small blind [$€£¥₪]?([\d,.]+)/i.exec(x))) { raw.push([m[1], "sb", hhAmt(m[2])]); if (sbName) odd = true; sbName = m[1]; continue; }
    if ((m = /^(.+?): posts big blind [$€£¥₪]?([\d,.]+)/i.exec(x))) { raw.push([m[1], "bb", hhAmt(m[2])]); if (bbName) odd = true; bbName = m[1]; continue; }
    if (/: posts (?:small & big blinds|straddle|dead|missed|the dead)|: straddles?\b/i.test(x)) odd = true;
  }
  let hero = null, cards = null, st = "PREFLOP", board = [];
  const acts = [];
  for (let k = hi + 1; k < L.length; k++) {
    const x = L[k]; let m;
    if ((m = /^Dealt to (.+?) \[([^\]]+)\]/i.exec(x))) { const cs = m[2].trim().split(/\s+/).map(hhCard); if (cs.length === 2 && cs.every(Boolean)) { hero = m[1]; cards = cs; } continue; }
    if (/^\*\*\* (?:SHOW ?DOWN|SUMMARY|FIRST|SECOND)/i.test(x)) break;
    if ((m = /^\*\*\* FLOP \*\*\* \[([^\]]+)\]/i.exec(x))) { board = m[1].trim().split(/\s+/).map(hhCard); st = "FLOP"; continue; }
    if ((m = /^\*\*\* TURN \*\*\* \[[^\]]+\] \[([^\]]+)\]/i.exec(x))) { board.push(hhCard(m[1])); st = "TURN"; continue; }
    if ((m = /^\*\*\* RIVER \*\*\* \[[^\]]+\] \[([^\]]+)\]/i.exec(x))) { board.push(hhCard(m[1])); st = "RIVER"; continue; }
    if ((m = /^(.+?): (folds|checks|calls|bets|raises)(?: [$€£¥₪]?([\d,.]+))?(?: to [$€£¥₪]?([\d,.]+))?/.exec(x))) {
      const t = { folds: "fold", checks: "check", calls: "call", bets: "bet", raises: "raise" }[m[2]];
      acts.push({ st, name: m[1], t, v: m[3] != null ? hhAmt(m[3]) : 0, to: m[4] != null ? hhAmt(m[4]) : t === "bet" ? hhAmt(m[3]) : 0, allin: /all-in/i.test(x) });
    }
    // ClubGG's PokerCraft sometimes leaves out the word "raises": "Name: 600,230 to 620,230 and is all-in"
    else if ((m = /^(.+?): [$€£¥₪]?([\d,.]+) to [$€£¥₪]?([\d,.]+)(?: and is all-in)?$/.exec(x))) acts.push({ st, name: m[1], t: "raise", v: hhAmt(m[2]), to: hhAmt(m[3]), allin: /all-in/i.test(x) });
  }
  if (new Set(seats.map((s) => s.name)).size !== seats.length) return { why: "format" };
  if (!hero || !seats.some((s) => s.name === hero)) return { why: "nohero" };
  const inHand = new Set([hero].concat(raw.map((r) => r[0]), acts.map((a) => a.name)));
  for (let k = seats.length - 1; k >= 0; k--) if (!inHand.has(seats[k].name)) seats.splice(k, 1);
  if (odd || !bbName) return { why: "blinds" };
  if (seats.length < 2 || board.some((c) => !c) || board.length === 1 || board.length === 2) return { why: "format" };
  if (seats.length > 9) return { why: "seats" };
  const hm = /Level\s*[\dIVXL]*\s*\(\s*[$€£¥₪]?([\d,.]+)\s*\/\s*[$€£¥₪]?([\d,.]+)/i.exec(head) || /\(\s*[$€£¥₪]?([\d,.]+)\s*\/\s*[$€£¥₪]?([\d,.]+)/.exec(head.replace(/^[^\-]*?(?=Level|\(\s*[$€£¥₪]?\d)/i, ""));
  const all = seats.map((s) => s.stack).concat(raw.map((r) => r[2]), acts.map((a) => a.v), acts.map((a) => a.to), hm ? [hhAmt(hm[1]), hhAmt(hm[2])] : []);
  if (all.some((v) => !isFinite(v))) return { why: "format" };
  // cash amounts in cents, so the engine works in whole chips
  const scale = all.some((v) => Math.abs(v - Math.round(v)) > 1e-9) ? 100 : 1, R = (v) => Math.round(v * scale), posts = {};
  seats.forEach((s) => (s.stack = R(s.stack)));
  raw.forEach(([nm, t, v]) => { const p = (posts[nm] = posts[nm] || { blind: 0, ante: 0 }); if (t === "ante") p.ante += R(v); else p.blind += R(v); });
  acts.forEach((a) => { a.v = R(a.v); a.to = R(a.to); });
  const bb = hm ? R(hhAmt(hm[2])) : posts[bbName].blind, sb = hm ? R(hhAmt(hm[1])) : sbName ? posts[sbName].blind : Math.round(bb / 2);
  if (!(bb > 0)) return { why: "format" };
  const pko = tour && /bounty|knockout|\bPKO\b|\bKO\b/i.test(blk);
  return { h: { key: head, game: tour ? "mtt" : "cash", pko, sb, bb, ante: Object.values(posts).reduce((a, p) => a + p.ante, 0), seats, btn: bt ? +bt[1] : null, sbName, bbName, hero, cards, posts, acts, board } };
};
HH.parse = (text) => {
  const blocks = HH.split(text), hands = [], skip = {}, seen = new Set();
  for (const b of blocks) {
    let r; try { r = HH.parseOne(b); } catch (e) { r = { why: "format" }; }
    if (r.h && seen.has(r.h.key)) r = { why: "dup" };
    if (r.h) { seen.add(r.h.key); delete r.h.key; r.h.i = hands.length + 1; hands.push(r.h); } else skip[r.why] = (skip[r.why] || 0) + 1;
  }
  return { total: blocks.length, hands, skip };
};
// the coach's grade for one decision of the player, as at the table (no bot-persona notes: these are real opponents)
function hhDecision(seat, type, target, prior) {
  const q = G.p[seat], c = callAmt(seat), bb = G.bb;
  if (type === "check") type = "call";
  if (type === "fold" && c === 0) type = "call";
  if (type === "raise" && target >= q.bet + q.stack) type = "jam";
  const d = { hand: G.hand, street: G.street, type, label: actLabel(type, c, q, target, bb), c: Math.min(c, q.stack), pot: G.pot, bbv: bb, key: S.key(q.hole[0], q.hole[1]), hole: q.hole.slice(), board: G.board.slice(), pos: seatCat(seat), posName: seatName(seat) };
  if (type === "call" && c > 0 && c >= q.stack) d.allIn = true;
  try { grade(d, seat, q, c, bb, type, target); pkoNote(d); rate(d); } catch (e) { d.lvl = null; d.grade = ""; d.text = "לא הצלחתי לנתח את ההחלטה הזו."; }
  try { chainCheck(d, prior, q); } catch (e) {}
  return d;
}
// inside the hidden copy only: rebuild one hand on the engine and grade the player's decisions up to the last one
HH.runOne = (h, opt) => { try { return HH.build(h, opt || {}); } finally { if (typeof G !== "undefined" && G) { G.ended = true; G.current = null; } } };
HH.build = (h, opt) => {
  const n = h.seats.length, fail = (why) => ({ ok: false, why }), $e = (id) => document.getElementById(id);
  try { document.body.classList.remove("nobots"); } catch (e) {}
  const num = $e("num"); num.value = String(n); if (+num.value !== n) return fail("seats");
  if (h.game === "cash") { sel = "c100"; $e("ante").value = "0"; }
  else { sel = opt.icm === "bubble" ? "b25" : opt.icm === "ft" ? "ft40" : "d20"; $e("ante").value = h.ante > 0 ? "1" : "0"; }
  if ($e("soloBots")) $e("soloBots").value = "1";
  if ($e("sound")) $e("sound").value = "0";
  renderPlayers();
  window.botThinkMs = botThinkMs = () => 1e9;
  startSession();
  const hero = heroSeat();
  if (!G || G.ended || hero == null) return fail("engine");
  G.botLevel = "pro"; G.hhMode = true; G.levelPending = false; G.auto = 0;
  G.payouts = h.game !== "cash" && opt.icm === "custom" && opt.prizes && opt.prizes.length ? opt.prizes.slice() : null;
  G.sb = h.sb; G.bb = h.bb; G.bba = h.game === "cash" ? 0 : h.ante; G.lastFullRaise = h.bb;
  const ord = h.seats.slice().sort((a, b) => a.seat - b.seat), hk = ord.findIndex((x) => x.name === h.hero), map = {};
  ord.forEach((x, k) => { map[x.name] = (hero + k - hk + 2 * n) % n; });
  const bbE = map[h.bbName], sbE = h.sbName != null ? map[h.sbName] : null, bx = ord.find((x) => x.seat === h.btn), btnE = bx ? map[bx.name] : null;
  if (bbE == null || (n > 2 && sbE == null)) return fail("blinds");
  G.p.forEach((q) => { q.stack = 1e12; q.busted = false; q.out = false; q.inGame = true; q.sit = false; q.removed = false; });
  G.lastBB = (bbE - 1 + n) % n;
  newHand();
  const hs = G.hs;
  if (!hs || G.street !== "PREFLOP" || hs.bbSeat !== bbE || (sbE != null && hs.sbSeat !== sbE) || (n > 2 && btnE != null && G.button !== btnE)) return fail("blinds");
  // stacks and posts exactly as in the hand history (antes as each player posted them)
  let pot = 0; hs.posts = [];
  ord.forEach((x) => {
    const i = map[x.name], q = G.p[i], P = h.posts[x.name] || { blind: 0, ante: 0 };
    q.stack = Math.max(0, x.stack - P.blind - P.ante); q.bet = P.blind; q.ante = P.ante; q.total = P.blind + P.ante; q.fold = false; q.allin = q.stack === 0;
    hs.start[i] = x.stack; pot += q.total;
    if (P.ante) hs.posts.push({ i, t: "ante", v: P.ante });
    if (P.blind) hs.posts.push({ i, t: i === bbE ? "bb" : "sb", v: P.blind });
  });
  G.pot = pot; G.maxBet = Math.max(G.bb, ...G.p.map((q) => q.bet || 0));
  if (G.current != null && G.p[G.current].allin) G.current = nextSeat(G.current, true);
  // the player's cards and the real board; the other hands are random cards that block nothing
  const used = new Set(h.cards.concat(h.board)), free = [];
  for (const r of "23456789TJQKA") for (const s of "cdhs") if (!used.has(r + s)) free.push(r + s);
  for (let k = free.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); const t = free[k]; free[k] = free[j]; free[j] = t; }
  G.p.forEach((q, i) => { q.hole = i === hero ? h.cards.slice() : [free.pop(), free.pop()]; });
  const bd = h.board.slice(); while (bd.length < 5) bd.push(free.pop());
  const pops = [free.pop(), bd[0], bd[1], bd[2], free.pop(), bd[3], free.pop(), bd[4]];
  G.deck = free.concat(pops.reverse());
  const pm = {}; G.p.forEach((q, i) => { try { pm[i] = GTO.pos(i).cat; } catch (e) {} }); G._opPos = { hand: G.hand, map: pm };
  const last = h.acts.map((a) => a.name).lastIndexOf(h.hero), ds = [];
  let effBB = null;
  for (let k = 0; k <= last; k++) {
    const a = h.acts[k];
    if (G.ended || G.street !== a.st) return fail("sync");
    const i = map[a.name]; if (i == null || G.current !== i) return fail("sync");
    const q = G.p[i], c = callAmt(i);
    let type = a.t, target;
    if (type === "check") { if (c > 0) return fail("sync"); type = "call"; }
    else if (type === "fold") { if (c === 0) type = "call"; }
    else if (type === "bet" || type === "raise") { target = a.to; if (!(target > G.maxBet)) return fail("sync"); if (target >= q.bet + q.stack) { type = "jam"; target = q.bet + q.stack; } else type = "raise"; }
    if (i === hero) {
      if (effBB == null) { const ot = G.p.map((x, j) => j).filter((j) => j !== hero && !G.p[j].fold && G.p[j].hole.length === 2); effBB = Math.min(startTotal(q), Math.max(...ot.map((j) => startTotal(G.p[j])))) / G.bb; }
      ds.push(hhDecision(i, type, target, ds));
    }
    if (k === last) break;
    revealSeat = i; const before = hs.acts.length;
    act(type, target);
    if (hs.acts.length === before) return fail("sync");
  }
  const st = ICM.on() ? ICM.structure() : null;
  const rec = { i: h.i, game: h.game, pko: !!h.pko, n, hole: h.cards.slice(), board: h.board.slice(), pos: seatCat(hero), posName: seatName(hero), effBB: effBB == null ? null : Math.round(effBB * 10) / 10, icm: st ? st.kind : null, decisions: ds };
  return { ok: true, rec };
};
// the hidden copy of the page: no room, no saved game, no sound, no storage writes; only the engine and the coach
function hhBoot() {
  if (!/[?&]hh=1(?:&|$)/.test(location.search)) return false;
  try { const P = Storage.prototype; P.setItem = function () {}; P.removeItem = function () {}; P.clear = function () {}; } catch (e) {}
  try { window.render = render = function () {}; } catch (e) {}
  try { window._renderImpl = function () {}; } catch (e) {}
  const num = document.getElementById("num");
  if (num) { num.innerHTML = ""; for (let k = 2; k <= 9; k++) { const o = document.createElement("option"); o.textContent = String(k); num.appendChild(o); } }
  window.OP_HH = { ready: true, run: (h, opt) => { try { return JSON.parse(JSON.stringify(HH.runOne(h, opt))); } catch (e) { return { ok: false, why: "engine" }; } } };
  return true;
}
const HH_WHY = { nohero: "בלי הקלפים שלך (יד שצפית בה)", game: "לא הולדם ללא הגבלה", bomb: "בומב פוט, בלי החלטות לפני הפלופ", blinds: "סטראדל, בליינד מת או בליינדים לא רגילים", format: "לא הצלחתי לקרוא את היד", seats: "יותר מ-9 שחקנים", dup: "הופיעו פעמיים", sync: "לא הצלחתי לשחזר את היד", engine: "שגיאה בשחזור" };
HH.getFrame = () => new Promise((res, rej) => {
  try { const w = HH.frame && HH.frame.contentWindow; if (w && w.OP_HH && w.OP_HH.ready) return res(w.OP_HH); } catch (e) {}
  const f = document.createElement("iframe"); f.src = "/?hh=1"; f.title = "hh"; f.setAttribute("aria-hidden", "true"); f.tabIndex = -1;
  f.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:700px;border:0;opacity:0;pointer-events:none";
  let t = 0; const tick = () => { try { const w = f.contentWindow; if (w && w.OP_HH && w.OP_HH.ready) return res(w.OP_HH); } catch (e) {} if (++t > 300) return rej(new Error("frame")); setTimeout(tick, 100); };
  f.addEventListener("load", () => setTimeout(tick, 30)); document.body.appendChild(f); HH.frame = f;
});
HH.drop = () => { try { if (HH.frame) HH.frame.remove(); } catch (e) {} HH.frame = null; };
HH.text = "";
// the files the player picks, read here: text (UTF-8, UTF-16 or Hebrew Windows text) and zip files of text, as PokerCraft gives them
HH.decode = (u8) => {
  try {
    if (u8[0] === 0xff && u8[1] === 0xfe) return new TextDecoder("utf-16le").decode(u8);
    if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder("utf-16be").decode(u8);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(u8); } catch (e) { return new TextDecoder("windows-1255").decode(u8); }
  } catch (e) { return ""; }
};
HH.unzip = async (u8) => {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = u8.length, out = [];
  let e = -1;
  for (let k = n - 22; k >= 0 && k >= n - 22 - 65535; k--) if (dv.getUint32(k, true) === 0x06054b50) { e = k; break; }
  if (e < 0) throw new Error("zip");
  let p = dv.getUint32(e + 16, true), total = 0;
  for (let k = 0, cnt = dv.getUint16(e + 10, true); k < cnt && k < 5000 && p + 46 <= n && dv.getUint32(p, true) === 0x02014b50; k++) {
    const flag = dv.getUint16(p + 8, true), meth = dv.getUint16(p + 10, true), csz = dv.getUint32(p + 20, true), usz = dv.getUint32(p + 24, true);
    const fl = dv.getUint16(p + 28, true), lo = dv.getUint32(p + 42, true), name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + fl));
    p += 46 + fl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    if (!/\.txt$/i.test(name) || /(^|\/)(__MACOSX|\.)/.test(name) || flag & 1 || csz === 0xffffffff || lo + 30 > n || dv.getUint32(lo, true) !== 0x04034b50) continue;
    if ((total += usz) > 80e6) break;
    const s0 = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), raw = u8.subarray(s0, s0 + csz);
    if (meth === 0) out.push(raw);
    else if (meth === 8) out.push(new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()));
  }
  return out;
};
HH.readFiles = async (files) => {
  const txt = []; let zipFail = false;
  for (const f of files) {
    try {
      const u8 = new Uint8Array(await f.arrayBuffer());
      if (u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04) { try { (await HH.unzip(u8)).forEach((x) => txt.push(HH.decode(x))); } catch (e) { zipFail = true; } }
      else txt.push(HH.decode(u8));
    } catch (e) {}
  }
  return { text: txt.join("\n\n"), zipFail };
};
HH.open = () => {
  // students: the report opens with the bots (a card, a trial or a subscription)
  if (isStudent() && PLAN.acc && PLAN.acc.bots && PLAN.acc.bots.open === false) { modal(`<div class="opm-h"><h3>ניתוח ידיים עם המאמן</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>${botsLockHTML(PLAN.acc.bots)}`); return; }
  if (typeof remoteMode !== "undefined" && remoteMode) { modal(`<div class="opm-h"><h3>ניתוח ידיים</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div><p>אתה בתוך חדר חי. את הניתוח אפשר לעשות אחרי השיעור, מחוץ לחדר.</p><div class="opm-f"><button type="button" class="btn gold" onclick="OPRO.closeModal()">סגור</button></div>`); return; }
  const o = LS.get("op_hh_opt", { icm: "chip", prizes: "" }); HH.text = "";
  modal(`<div class="opm-h"><h3>ניתוח ידיים עם המאמן</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>
   <p>מדביקים כאן ידיים מ-GGPoker או מ-ClubGG, או בוחרים את הקובץ כמו שהוא ירד (טקסט או zip). המאמן בודק כל החלטה שלך, באותה שיטה כמו בשולחן, ובסוף מקבלים דוח: ציון, הליקים והטעויות הכי גדולים, הסגנון שלך, וטבלאות לפי עמדה, עומק ושלב ביד.</p>
   <details class="hh-how"><summary>איך מורידים את הידיים</summary><p><b>GGPoker:</b> ב-PokerCraft בוחרים את הטורנירים או הסשנים ומורידים את ה-<span class="nw">Hand History</span>.</p><p><b>ClubGG:</b> ב-PokerCraft (בטלפון: בלשונית Me, למעלה) בוחרים סוג משחק ו-<span class="nw">Club Games</span>, תאריכים וסכומים, לוחצים Show, מסמנים את הסשנים ולוחצים <span class="nw">Download History</span>. ב-ClubGG ההורדה פתוחה רק במנוי <span class="nw">WSOP+ Premium</span>, ורק ל-90 הימים האחרונים.</p></details>
   <p class="opr-note">הידיים נשארות אצלך: הניתוח רץ בדפדפן, והידיים לא נשלחות לשרת ולא נשמרות.</p>
   <textarea id="hhText" class="hh-ta" dir="ltr" spellcheck="false" placeholder="Poker Hand #..."></textarea>
   <div class="hh-row"><label class="btn sm">בחירת קובץ<input type="file" id="hhFile" accept=".txt,.zip,text/plain,application/zip,application/x-zip-compressed" multiple hidden></label><span id="hhFileName" class="hh-mut"></span></div>
   <div class="hh-row"><label for="hhIcm">טורנירים</label><select id="hhIcm"><option value="chip">רגיל: לפי צ'יפים (chip EV)</option><option value="bubble">ליד הבאבל: ICM</option><option value="ft">שולחן גמר: ICM</option><option value="custom">מבנה פרסים שלי: ICM</option></select></div>
   <div class="hh-row hh-pz${o.icm === "custom" ? "" : " hidden"}"><input id="hhPrizes" dir="ltr" placeholder="5000, 3000, 2000" value="${esc(o.prizes || "")}"><div id="hhPrizesHint" class="hh-mut"></div></div>
   <p class="opr-note">ICM משנה את הבדיקה של אול-אין ושל תשלום מול אול-אין עם ערימות קצרות, לפי הערימות שבשולחן של היד. בקאש אין ICM.</p>
   <div id="hhMsg" class="hh-msg" role="status"></div>
   <div class="opm-f"><button type="button" class="btn gold" id="hhGo">נתח את הידיים</button></div>`, "wide");
  const ta = document.getElementById("hhText"), sel0 = document.getElementById("hhIcm"), pz = document.getElementById("hhPrizes"), ph = document.getElementById("hhPrizesHint");
  sel0.value = o.icm || "chip";
  const save = () => LS.set("op_hh_opt", { icm: sel0.value, prizes: pz.value });
  sel0.addEventListener("change", () => { document.querySelector(".hh-pz").classList.toggle("hidden", sel0.value !== "custom"); save(); });
  const hint = () => { payoutHint(pz, ph); ph.textContent = ph.textContent.replace("ICM פועל במשחק הזה. ", "").replace(/^ריק:.*$/, "כותבים את הפרסים לפי הסדר, למשל 5000, 3000, 2000 או 50%, 30%, 20%."); };
  pz.addEventListener("input", () => { hint(); save(); }); hint();
  document.getElementById("hhFile").addEventListener("change", (e) => {
    const fs = [...(e.target.files || [])]; if (!fs.length) return;
    HH.readFiles(fs).then((r) => {
      HH.text = r.text; ta.value = ""; ta.placeholder = "";
      const n = HH.split(HH.text).length;
      document.getElementById("hhFileName").textContent = `${fs.length === 1 ? fs[0].name : fs.length + " קבצים"} · ${n} ידיים`;
      HH.msg(r.zipFail ? "לא הצלחתי לפתוח את קובץ ה-zip בדפדפן הזה. פותחים אותו ובוחרים את קבצי הטקסט שבתוכו." : "");
    });
  });
  ta.addEventListener("input", () => { if (ta.value.trim()) { HH.text = ""; document.getElementById("hhFileName").textContent = ""; } });
  document.getElementById("hhGo").addEventListener("click", () => {
    const icm = sel0.value; let prizes = null;
    if (icm === "custom") { const r = ICM.parse(pz.value); if (r.err || !r.list) { HH.msg(r.err || "כתוב את הפרסים לפי הסדר, למשל 5000, 3000, 2000"); return; } prizes = r.list; }
    HH.run(ta.value.trim() || HH.text, { icm, prizes });
  });
};
HH.msg = (t) => { const m = document.getElementById("hhMsg"); if (m) m.textContent = t; };
HH.run = async (text, opt) => {
  if (HH.busy) return;
  const P = HH.parse(text);
  if (!P.hands.length) { HH.msg(P.total ? `לא מצאתי ידיים שאפשר לנתח. ${HH.skipTxt(P.skip)}` : "לא מצאתי ידיים. מדביקים את הטקסט של היד כמו שהוא, מהשורה שמתחילה ב-Poker Hand."); return; }
  HH.busy = true; const go = document.getElementById("hhGo"); if (go) go.disabled = true;
  const list = P.hands.slice(0, HH.MAX), recs = [], skip = Object.assign({}, P.skip);
  try {
    HH.msg("מכין את המאמן...");
    const api = await HH.getFrame();
    for (let k = 0; k < list.length; k++) {
      let r; try { r = api.run(list[k], opt); } catch (e) { r = { ok: false, why: "engine" }; }
      if (r && r.ok) recs.push(r.rec); else skip[(r && r.why) || "engine"] = (skip[(r && r.why) || "engine"] || 0) + 1;
      if (k % 4 === 3) { HH.msg(`מנתח: ${k + 1} מתוך ${list.length} ידיים`); await new Promise((z) => setTimeout(z, 0)); }
    }
  } catch (e) { HH.msg("לא הצלחתי להכין את הניתוח. נסה שוב."); HH.busy = false; HH.drop(); if (go) go.disabled = false; return; }
  HH.drop(); HH.busy = false;
  const byI = {}; recs.forEach((r) => (byI[r.i] = r));
  const style = HH.newStyle(); list.forEach((h) => { if (byI[h.i]) { try { HH.styleAdd(style, h, byI[h.i].posName || byI[h.i].pos); } catch (e) {} } });
  HH.last = { recs, skip, total: P.total, cut: Math.max(0, P.hands.length - HH.MAX), opt, style };
  HH.review();
};
/* ---- the deeper report. The style numbers are counted from the hands as they were played; the tables split the
   coach's grades by position, stack depth and street. Nothing here is a new poker claim: counts and the same grades. ---- */
// who sits where, for steals: BTN, SB and BB from the hand, CO the seat before the button
HH.posMap = (h) => {
  const ord = h.seats.slice().sort((a, b) => a.seat - b.seat), n = ord.length, m = {};
  let bi = ord.findIndex((s) => s.seat === h.btn);
  if (bi < 0) { const si = ord.findIndex((s) => s.name === h.sbName); bi = si >= 0 ? (si - 1 + n) % n : -1; }
  if (bi >= 0) { m[ord[bi].name] = "BTN"; if (n >= 4) m[ord[(bi - 1 + n) % n].name] = "CO"; }
  if (h.sbName && !m[h.sbName]) m[h.sbName] = "SB";
  if (h.bbName) m[h.bbName] = "BB";
  return m;
};
HH.newStyle = () => ({ hands: 0, vpip: 0, pfr: 0, tbOpp: 0, tb: 0, f3Opp: 0, f3: 0, stOpp: 0, st: 0, bbsOpp: 0, bbs: 0, cbOpp: 0, cb: 0, fcbOpp: 0, fcb: 0, lpOpp: 0, lp: 0, pos: {} });
HH.styleAdd = (S, h, posName) => {
  const hero = h.hero, pm = HH.posMap(h), me = pm[hero] || "", pre = h.acts.filter((a) => a.st === "PREFLOP");
  const VOL = (a) => a.t === "call" || a.t === "raise" || a.t === "bet", RZ = (a) => a.t === "raise" || a.t === "bet";
  const P = posName ? (S.pos[posName] = S.pos[posName] || { hands: 0, vpip: 0, pfr: 0 }) : null;
  const mine = pre.filter((a) => a.name === hero), v = mine.some(VOL), r = mine.some(RZ);
  S.hands++; if (v) S.vpip++; if (r) S.pfr++;
  if (P) { P.hands++; if (v) P.vpip++; if (r) P.pfr++; }
  const f = pre.findIndex((a) => a.name === hero);
  if (f >= 0) {
    const before = pre.slice(0, f), rz = before.filter(RZ), first = pre[f], vol = before.filter(VOL);
    // 3-bet: one raise before the player, not an all-in (callers in between are fine)
    if (rz.length === 1 && !rz[0].allin) { S.tbOpp++; if (RZ(first)) S.tb++; }
    // steal: everyone folded to the player in the CO, BTN or SB
    if (!vol.length && (me === "CO" || me === "BTN" || me === "SB")) { S.stOpp++; if (RZ(first)) S.st++; }
    // limp: nobody raised before the player, and the player is not in the blinds
    if (!rz.length && hero !== h.sbName && hero !== h.bbName) { S.lpOpp++; if (first.t === "call") S.lp++; }
    // the BB against a steal: the only voluntary action before is a raise (not an all-in) from the CO, BTN or SB
    if (me === "BB" && vol.length === 1 && RZ(vol[0]) && !vol[0].allin && ["CO", "BTN", "SB"].includes(pm[vol[0].name])) { S.bbsOpp++; if (first.t === "fold") S.bbs++; }
    // fold to a 3-bet: the player opened, someone raised again, the player's next action
    if (RZ(first) && !rz.length) { const re = pre.findIndex((a, k) => k > f && a.name !== hero && RZ(a)); if (re >= 0) { const nx = pre.find((a, k) => k > re && a.name === hero); if (nx) { S.f3Opp++; if (nx.t === "fold") S.f3++; } } }
  }
  // the flop: a c-bet by the last raiser before the flop, and folding to one
  let pfa = null; pre.forEach((a) => { if (RZ(a)) pfa = a.name; });
  const fl = h.acts.filter((a) => a.st === "FLOP"), hf = fl.findIndex((a) => a.name === hero);
  if (hf >= 0 && pfa) {
    if (pfa === hero && !fl.slice(0, hf).some(RZ)) { S.cbOpp++; if (RZ(fl[hf])) S.cb++; }
    if (pfa !== hero) { const b = fl.findIndex(RZ); if (b >= 0 && fl[b].name === pfa) { const nx = fl.find((a, k) => k > b && a.name === hero); if (nx) { S.fcbOpp++; if (nx.t === "fold") S.fcb++; } } }
  }
};
// a hand as the table engine keeps it (G.hs), in the analyzer's shape, for the style numbers of a game against the bots
HH.fromEngine = (H, hero) => {
  const n = (H.start || []).length, nm = (i) => "s" + i, seats = [];
  for (let i = 0; i < n; i++) if (!H.inHand || H.inHand[i]) seats.push({ seat: i + 1, name: nm(i), stack: H.start[i] });
  return { hero: nm(hero), seats, btn: H.button + 1, sbName: H.sbSeat != null ? nm(H.sbSeat) : null, bbName: H.bbSeat != null ? nm(H.bbSeat) : null,
    acts: (H.acts || []).map((a) => ({ st: a.st, name: nm(a.i), t: a.t, allin: !!a.ai })) };
};
OPRO.hh.style = (hands) => { const S = HH.newStyle(); (hands || []).forEach((h) => HH.styleAdd(S, h, null)); return S; };
const HH_ORDER = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "MP", "CO", "BTN", "SB", "BB"];
// (a word joiner after each hyphen, so "12-25BB" never breaks across two lines)
const HH_DEPTH = ["עד\u00a0" + ISO("12BB"), ISO("12-\u206025BB"), ISO("25-\u206050BB"), "מעל\u00a0" + ISO("50BB")], HH_ST = { PREFLOP: "לפני הפלופ", FLOP: "פלופ", TURN: "טרן", RIVER: "ריבר" };
// the coach's grades split by position, stack depth and street
HH.partsNew = () => ({ pos: {}, dep: {}, st: {} });
HH.partsAdd = (by, r) => {
  const get = (o, k) => (o[k] = o[k] || Object.assign(newAgg(), { hands: 0 }));
  const pk = r.posName || r.pos || "?", dk = r.effBB == null ? null : r.effBB <= 12 ? 0 : r.effBB <= 25 ? 1 : r.effBB <= 50 ? 2 : 3;
  get(by.pos, pk).hands++; if (dk != null) get(by.dep, dk).hands++;
  for (const d of r.decisions) { aggAdd(get(by.pos, pk), d); if (dk != null) aggAdd(get(by.dep, dk), d); if (d.lvl) aggAdd(get(by.st, d.street || "PREFLOP"), d); }
  return by;
};
HH.parts = (recs) => { const by = HH.partsNew(); for (const r of recs) HH.partsAdd(by, r); return HH.partsRows(by); };
HH.partsRows = (by) => {
  by.posRows = Object.entries(by.pos).sort((a, b) => (HH_ORDER.indexOf(a[0]) + 99) % 99 - (HH_ORDER.indexOf(b[0]) + 99) % 99);
  by.depRows = Object.entries(by.dep).sort((a, b) => a[0] - b[0]);
  by.stRows = ["PREFLOP", "FLOP", "TURN", "RIVER"].filter((k) => by.st[k] && by.st[k].n).map((k) => [k, by.st[k]]);
  return by;
};
// the decisions that cost the most, by the same measure as the leaks
const hhId = (r) => (r.i != null ? r.i : r.hand);
HH.costCmp = (a, b) => b.lost - a.lost || (b.d.loss || 0) - (a.d.loss || 0) || (b.d.lossPct || 0) - (a.d.lossPct || 0);
HH.costly = (recs, k) => recs.flatMap((r) => r.decisions.filter((d) => !d.trivial && !d.carried && (d.lvl === "inacc" || d.lvl === "mistake" || d.lvl === "blunder"))
  .map((d) => ({ r, d, lost: (d.w || 1) * (100 - d.score) }))).sort(HH.costCmp).slice(0, k || 5);
// the loss of the decisions with a price in BB (or in prize-pool % with ICM); empty when the mistakes there have no price
const hhLoss = (a) => (a.bb <= 0.05 && a.pctPool <= 0.005 ? (a.lv.inacc + a.lv.mistake + a.lv.blunder ? "-" : "0")
  : (a.bb > 0.05 ? ISO("-" + a.bb.toFixed(1) + "BB") : "") + (a.bb > 0.05 && a.pctPool > 0.005 ? " · " : "") + (a.pctPool > 0.005 ? ISO("-" + a.pctPool.toFixed(2) + "%") : ""));
const hhPct = (a, b) => (b ? Math.round((100 * a) / b) + "%" : "-");
const hhTable = (head, rows) => `<div class="opv-tbw"><table class="opv-tb"><thead><tr>${head.map((x) => `<th>${x}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const hhSc = (a) => { const s = aggScore(a); return s == null ? "-" : `<b class="${scoreCls(s)}">${s}</b>`; };
const HH_STYLE = [["VPIP", "vpip", "hands", "ידיים ששיחקת מרצון לפני הפלופ"], ["PFR", "pfr", "hands", "ידיים שפתחת או העלית לפני הפלופ"],
  ["3-bet", "tb", "tbOpp", "רייז מול פתיחה אחת"], ["פולד מול 3-bet", "f3", "f3Opp", "אחרי שפתחת וקיבלת 3-bet"],
  ["סטיל", "st", "stOpp", "רייז כשכולם קיפלו אליך ב-CO, BTN או SB"], ["פולד ב-BB מול סטיל", "bbs", "bbsOpp", "מול פתיחה מ-CO, BTN או SB, בלי אול-אין"],
  ["c-bet בפלופ", "cb", "cbOpp", "כשאתה העלית אחרון לפני הפלופ"], ["פולד מול c-bet", "fcb", "fcbOpp", "מול הימור בפלופ של מי שעשה רייז לפני הפלופ"],
  ["לימפ", "lp", "lpOpp", "נכנסת בלימפ כשאף אחד לא עשה רייז לפניך, לא מהבליינדים"]];
// lines for the coach's words: where most of the loss was
HH.whereWords = (A, by) => {
  const out = []; if (!A || A.n < 5 || !(A.bb >= 2)) return out;
  const tp = by.posRows.filter(([, a]) => a.n >= 2).sort((x, y) => y[1].bb - x[1].bb)[0];
  const sh = tp ? tp[1].bb / A.bb : 0;
  if (sh >= 0.95) out.push(`כל ההפסד בטעויות היה ב-${tp[0]} (${ISO(tp[1].bb.toFixed(1) + "BB")}).`);
  else if (sh >= 0.3) out.push(`${sh > 0.5 ? "רוב ההפסד" : "החלק הכי גדול של ההפסד"} בטעויות היה ב-${tp[0]}: ${ISO(tp[1].bb.toFixed(1) + "BB")} מתוך ${ISO(A.bb.toFixed(1) + "BB")}.`);
  const td = by.depRows.length > 1 ? by.depRows.filter(([, a]) => a.n >= 2).sort((x, y) => y[1].bb - x[1].bb)[0] : null;
  if (td && td[1].bb / A.bb > 0.5) out.push(`לפי עומק הערימה, ${td[1].bb / A.bb >= 0.95 ? "כל" : "רוב"} ההפסד היה בעומק של ${HH_DEPTH[+td[0]]}.`);
  return out;
};
// the deeper parts of a report (the analyzer's and a game against the bots): the costliest decisions, the style, the tables
HH.deep = (o) => {
  const by = o.by, S = o.S || HH.newStyle();
  const costly = (o.cost || []).map(({ r, d }) => `<div class="opv-h" onclick="${o.open}(${hhId(r)})"><b>#${hhId(r)}</b><span class="ltr">${(r.hole || []).map(cardHTML).join("")}</span><span class="opv-ds">${esc(d.label)} · ${ISO(esc(r.posName || r.pos || ""))}${r.effBB ? " · " + ISO(r.effBB + "BB") : ""}</span>${lvlBadge(d)}<em>${d.src === "icm" && d.lossPct >= 0.005 ? ISO("-" + d.lossPct.toFixed(2) + "%") : d.loss >= 0.05 ? ISO("-" + d.loss.toFixed(1) + "BB") : ""}</em></div>`).join("");
  const tiles = HH_STYLE.map(([lb, a, b, ds]) => `<div><b>${hhPct(S[a], S[b])}</b><span>${bidi(lb)}</span><i>${S[b] ? `${bidi(ds)} · ${S[a]} מתוך ${S[b]}` : "אין מקרים בידיים האלו"}</i></div>`).join("");
  const posT = by.posRows.length ? hhTable(["עמדה", "ידיים", "ציון", "טעויות", "הפסד בטעויות", "VPIP / PFR", "החלטות"], by.posRows.map(([k, a]) => { const P = S.pos[k]; return [esc(k), a.hands, hhSc(a), a.lv.mistake + a.lv.blunder, hhLoss(a), P && P.hands ? ISO(hhPct(P.vpip, P.hands) + " / " + hhPct(P.pfr, P.hands)) : "-", a.n]; })) : "";
  const depT = by.depRows.length > 1 ? hhTable(["עומק", "ידיים", "ציון", "טעויות", "הפסד בטעויות", "החלטות"], by.depRows.map(([k, a]) => [HH_DEPTH[+k], a.hands, hhSc(a), a.lv.mistake + a.lv.blunder, hhLoss(a), a.n])) : "";
  const stT = by.stRows.length > 1 ? hhTable(["שלב", "ציון", "טעויות", "הפסד בטעויות", "החלטות"], by.stRows.map(([k, a]) => [HH_ST[k], hhSc(a), a.lv.mistake + a.lv.blunder, hhLoss(a), a.n])) : "";
  return (costly ? `<div class="opc-t">הטעויות הכי גדולות</div><div class="opv-hands opv-costly">${costly}</div>` : "")
    + (S.hands ? `<div class="opc-t">הסגנון שלך ${o.where}</div><div class="opv-kpi opv-st">${tiles}</div><p class="opr-note">${o.note} ככל שיש יותר ידיים, הם יציבים יותר.</p>` : "")
    + (posT ? `<div class="opc-t">לפי עמדה</div>${posT}<p class="opr-note">הפסד בטעויות נספר רק בהחלטות שאפשר לחשב להן מחיר ב-BB, כמו אול-אין, תשלום מול אול-אין ותשלום מול הימור.</p>` : "")
    + (depT ? `<div class="opc-t">לפי עומק הערימה</div>${depT}` : "") + (stT ? `<div class="opc-t">לפי שלב ביד</div>${stT}` : "");
};
// the analyzer's last report, for the copy text
HH.src = () => {
  const L = HH.last; if (!L) return null;
  const A = newAgg(); L.recs.forEach((r) => r.decisions.forEach((d) => aggAdd(A, d)));
  return { title: "ניתוח ידיים - OUTPLAY POKER LAB", hands: L.recs.length, A, by: HH.parts(L.recs), S: L.style, cost: HH.costly(L.recs) };
};
// a short text for the coach (WhatsApp): the score, the leaks, the style numbers, by position, the costliest decisions
HH.copyText = (src) => {
  const L = src || HH.src(); if (!L) return "";
  const A = L.A, sc = aggScore(A), leaks = leaksOf(A), by = L.by, S = L.S || HH.newStyle(), cost = (L.cost || []).slice(0, 3);
  const lines = [L.title, `${L.hands} ידיים · ${A.n} החלטות שנבדקו · ציון ${sc == null ? "-" : sc} מתוך 100`,
    `טעויות: ${A.lv.mistake + A.lv.blunder} · הפסד בטעויות: ${A.bb.toFixed(1)}BB` + (A.pctPool ? ` · ${A.pctPool.toFixed(2)}% מקופת הפרסים` : "")];
  if (leaks.length) lines.push("הליקים הגדולים: " + leaks.map((l, i) => `${i + 1}. ${l.he} (${l.bad} מתוך ${l.n})`).join(" · "));
  lines.push(`VPIP ${hhPct(S.vpip, S.hands)} · PFR ${hhPct(S.pfr, S.hands)} · 3-bet ${hhPct(S.tb, S.tbOpp)} · סטיל ${hhPct(S.st, S.stOpp)} · c-bet ${hhPct(S.cb, S.cbOpp)}`);
  lines.push("לפי עמדה (ציון): " + by.posRows.map(([k, a]) => `${k} ${aggScore(a) == null ? "-" : aggScore(a)}`).join(" · "));
  if (cost.length) lines.push("הטעויות הכי גדולות: " + cost.map(({ r, d }) => `יד #${hhId(r)} ${(r.hole || []).join("")} ${d.label}`).join(" · "));
  return lines.join("\n");
};
HH.copy = (src) => {
  const t = HH.copyText(src); if (!t) return;
  const done = () => say("הסיכום הועתק. אפשר להדביק אותו בוואטסאפ למאמן.");
  const old = () => { try { const ta = document.createElement("textarea"); ta.value = t; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:-1000px;opacity:0"; document.body.appendChild(ta); ta.select(); const okc = document.execCommand("copy"); ta.remove(); if (okc) done(); else say("לא הצלחתי להעתיק. אפשר לצלם את המסך."); } catch (e) { say("לא הצלחתי להעתיק. אפשר לצלם את המסך."); } };
  try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, old); else old(); } catch (e) { old(); }
};
HH.skipTxt = (skip) => { const e = Object.entries(skip || {}).filter(([, v]) => v > 0); return e.length ? "דילגתי על " + e.map(([k, v]) => `${v} (${HH_WHY[k] || k})`).join(", ") + "." : ""; };
const hhWords = (w) => w.replace(/^סשן /, "משחק ").replace(/לפני הסשן הבא/g, "לפני המשחק הבא").replace(/בסשן הבא/g, "במשחק הבא").replace(/בסשן הזה/g, "בידיים האלו").replace(/היום:/g, "בידיים האלו:");
HH.review = () => {
  const L = HH.last; if (!L) return;
  const A = newAgg(); L.recs.forEach((r) => r.decisions.forEach((d) => aggAdd(A, d)));
  const sc = aggScore(A), leaks = leaksOf(A), by = HH.parts(L.recs), words = coachWords(A, sc, leaks).map(hhWords).concat(HH.whereWords(A, by));
  const bar = ["best", "good", "inacc", "mistake", "blunder"].map((k) => A.n && A.lv[k] ? `<i class="${LV[k].cls}" style="flex:${A.lv[k]}" title="${LV[k].he}"></i>` : "").join("");
  const legend = ["best", "good", "inacc", "mistake", "blunder"].map((k) => `<span><span class="opb ${LV[k].cls}">${LV[k].he}</span> ${A.lv[k]}</span>`).join("");
  const deep = HH.deep({ by, cost: HH.costly(L.recs), S: L.style, open: "OPRO.hh.hand", where: "בידיים האלו", note: "המספרים נספרו מהידיים שהדבקת." });
  const rows = L.recs.filter((r) => r.decisions.some((d) => d.lvl)).map((r) => {
    const ds = r.decisions.filter((d) => d.lvl), worst = ds.reduce((a, d) => (LV[d.lvl].s < LV[a.lvl].s ? d : a), ds[0]);
    return `<div class="opv-h" onclick="OPRO.hh.hand(${r.i})"><b>#${r.i}</b><span class="ltr">${r.hole.map(cardHTML).join("")}</span><span class="opv-ds">${esc(r.posName || r.pos)}${r.effBB ? " · " + ISO(r.effBB + "BB") : ""} · ${ds.map((d) => esc(d.label)).join(" · ")}</span>${lvlBadge(worst)}</div>`;
  }).join("");
  const nPko = L.recs.filter((r) => r.pko).length, nIcm = L.recs.filter((r) => r.icm).length, nCash = L.recs.filter((r) => r.game === "cash").length;
  const notes = [HH.skipTxt(L.skip), L.cut ? `נותחו ${HH.MAX} הידיים הראשונות. את השאר אפשר לנתח בפעם נוספת.` : "",
    nPko ? `${nPko} ידיים מטורניר באונטי: הניתוח לא מחשב את הבאונטי, אז מול ערימה שאתה מכסה התשלום הנכון רחב יותר ממה שכתוב.` : "",
    nIcm ? `${nIcm} ידיים נבדקו עם ICM (${L.opt.icm === "ft" ? "שולחן גמר" : L.opt.icm === "bubble" ? "ליד הבאבל" : "מבנה הפרסים שכתבת"}).` : ""].filter(Boolean);
  modal(`<div class="opm-h"><h3>הניתוח של הידיים שלך</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>
  <div class="opv-top"><div class="opv-score ${scoreCls(sc)}"><b>${sc == null ? "-" : sc}</b><span>מתוך 100</span></div>
   <div class="opv-kpi"><div><b>${L.recs.length}</b><span>ידיים${nCash ? ` (${nCash} קאש)` : ""}</span></div><div><b>${A.n}</b><span>החלטות שנבדקו</span></div><div><b>${A.lv.mistake + A.lv.blunder}</b><span>טעויות</span></div>
   <div><b>${ISO(A.bb.toFixed(1) + "BB")}</b><span>הפסד בטעויות</span></div>${A.pctPool ? `<div><b>${ISO(A.pctPool.toFixed(2) + "%")}</b><span>מקופת הפרסים (ICM)</span></div>` : ""}</div></div>
  ${A.n ? `<div class="opv-bar">${bar}</div><div class="opv-leg">${legend}</div>` : ""}
  <div class="opv-fb"><div class="opc-t">משוב מהמאמן</div>${words.map((w) => `<p>${bidi(w)}</p>`).join("")}</div>
  ${leaks.length ? `<div class="opc-t">הליקים הגדולים בידיים האלו</div>${leaks.map((l, i) => `<div class="opv-leak"><div class="opv-lh"><b>${i + 1}. ${bidi(l.he)}</b><span>${l.bad} מתוך ${l.n} לא מדויקות · ציון ${l.score}</span></div><p>${bidi(l.tip || "")}</p></div>`).join("")}` : ""}
  ${deep}
  ${rows ? `<div class="opc-t">יד אחרי יד (לחיצה לניתוח המלא)</div><div class="opv-hands">${rows}</div>` : '<p class="opc-empty">לא מצאתי בידיים האלו החלטות שיש להן תשובה.</p>'}
  ${notes.map((t) => `<p class="opr-note">${bidi(t)}</p>`).join("")}
  <p class="opr-note">הידיים לא נשמרו בשום מקום. כשסוגרים או מרעננים את הדף, הניתוח נמחק.</p>
  <div class="opm-f"><button type="button" class="btn" onclick="OPRO.hh.copy()">העתקה למאמן</button><button type="button" class="btn" onclick="OPRO.hh.open()">ניתוח חדש</button><button type="button" class="btn gold" onclick="OPRO.closeModal()">סגור</button></div>`, "wide");
};
HH.hand = (i) => {
  const L = HH.last, r = L && L.recs.find((x) => x.i === i); if (!r) return;
  modal(`<div class="opm-h"><h3>יד #${r.i}</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>
   <div class="opr-top"><div><span>היד שלך</span><div class="ltr">${r.hole.map(cardHTML).join("")}</div></div><div><span>מקום</span><div>${esc(r.posName || r.pos)}${r.effBB ? " · " + ISO(r.effBB + "BB") : ""}</div></div>${r.board.length ? `<div><span>בורד</span><div class="ltr">${r.board.map(cardHTML).join("")}</div></div>` : ""}</div>
   ${r.decisions.length ? r.decisions.map(decisionBlock).join("") : '<p class="opc-empty">לא היו לך החלטות ביד הזו.</p>'}
   <div class="opm-f"><button type="button" class="btn" onclick="OPRO.hh.review()">חזרה לרשימה</button><button type="button" class="btn gold" onclick="OPRO.closeModal()">סגור</button></div>`, "wide");
};

/* =====================================================================
   4. PRO BOTS  (Nash push/fold + exploitation of the hero's leaks)
   ===================================================================== */
function proOn() { return !OPRO.off && G && (G.botLevel === "pro" || G.botLevel === "live") && !(typeof remoteMode !== "undefined" && remoteMode); }
function tag(t) { if (!G._opExploit || G._opExploit.hand !== G.hand) G._opExploit = { hand: G.hand, tags: [] }; G._opExploit.tags.push(t); }
function nashPre(seat, base) {
  const q = G.p[seat], bb = G.bb, ante = anteOn();
  const acts = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "PREFLOP");
  const live = G.p.map((p, i) => i).filter((i) => !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  const others = live.filter((i) => i !== seat);
  const eff = Math.min(startTotal(q), Math.max(...others.map((i) => startTotal(G.p[i])))) / bb;
  const i = S.idxOf[S.key(q.hole[0], q.hole[1])];
  const vol = acts.filter((a) => a.t !== "fold");
  const pos = GTO.pos(seat).cat;
  // first in, short: pure Nash push or fold
  if (!vol.length && eff <= 18 && pos !== "BB") {
    if (S.inPush(ante, others.length, i, Math.max(1, eff))) { tag("nash"); return { type: "jam" }; }
    return { type: callAmt(seat) > 0 ? "fold" : "call" };
  }
  // facing a single shove from a first-in player, nobody else in: call by EV against the shover's range
  const raises = acts.filter((a) => a.t === "raise" || a.t === "bet");
  if (raises.length === 1 && vol.length === 1 && G.p[raises[0].i].allin && !acts.some((a) => a.i === seat && a.t !== "fold")) {
    const sh = raises[0].i, idxR = acts.indexOf(raises[0]);
    const dealt = G.p.filter((p) => p.hole && p.hole.length === 2).length;
    const behind = Math.max(1, dealt - acts.slice(0, idxR).filter((a) => a.t === "fold").length - 1);
    const st = Math.min(startTotal(q), startTotal(G.p[sh])) / bb;
    if (st <= 25) {
      const cb = pos === "BB" ? 1 : pos === "SB" ? 0.5 : 0;
      // a hero who shoves far more than Nash gets called wider
      let widen = 1; const hero = soloHero(), pr = OPRO.profile();
      if (sh === hero && pr && pr.shoveOpp >= 6 && pr.shoves / pr.shoveOpp > 0.55) widen = 1.6;
      const r = S.evCall(i, behind, st, ante, cb, widen);
      tag("nash");
      return r.ev > r.fold ? { type: "call" } : { type: "fold" };
    }
  }
  return base;
}
function exploit(seat, d) {
  const hero = soloHero(); if (hero == null || seat === hero) return d;
  const hq = G.p[hero]; if (!hq || hq.fold) return d;
  const prof = OPRO.profile(); if (!prof) return d;
  const L = {}; OPRO.leaks(prof).forEach((l) => (L[l.id] = l));
  const q = G.p[seat], c = callAmt(seat), bb = G.bb;
  const live = G.p.map((p, i) => i).filter((i) => !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  const hu = live.length === 2 && live.includes(hero);
  const stackBB = (q.stack + q.bet) / bb;
  const acts = (G.hs && G.hs.acts) || [];
  const pre = acts.filter((a) => a.st === "PREFLOP");
  const p = GTO.p(q.hole);
  const pos = GTO.pos(seat).cat, hpos = GTO.pos(hero).cat;
  if (G.street === "PREFLOP") {
    const vol = pre.filter((a) => a.t !== "fold");
    // steal wider against a blind who gives up
    if (!vol.length && (L.foldSteal || L.nit) && ["CO", "BTN", "SB"].includes(pos) && ["SB", "BB"].includes(hpos) && stackBB > 18 && d.type === "fold" && p < 0.8 && Math.random() < 0.75) {
      tag("steal"); return GTO.raiseTo(seat, bb * (pos === "SB" ? 3 : 2.3));
    }
    // 3-bet light against a hero who folds to 3-bets
    if (vol.length === 1 && vol[0].i === hero && (vol[0].t === "raise" || vol[0].t === "bet") && L.fold3bet && stackBB > 30 && (d.type === "fold" || d.type === "call") && p < 0.65 && Math.random() < 0.5) {
      tag("3bet"); return GTO.raiseTo(seat, G.maxBet * (["SB", "BB"].includes(pos) ? 4 : 3));
    }
    // a loose opener gets played back at wider
    if (vol.length === 1 && vol[0].i === hero && L.loose && d.type === "fold" && stackBB > 20) {
      if (p < 0.1 && canRaise(seat)) { tag("widen"); return GTO.raiseTo(seat, G.maxBet * 3); }
      if (p < 0.32 && Math.random() < 0.7) { tag("widen"); return { type: "call" }; }
    }
    return d;
  }
  if (!hu) return d;
  const made = GTO.made(q.hole, G.board);
  const pfa = (() => { let r = null; pre.forEach((a) => { if (a.t === "raise" || a.t === "bet") r = a.i; }); return r; })();
  if (c === 0) {
    if (G.street === "FLOP" && pfa === seat && L.foldCbet && d.type !== "raise" && d.type !== "jam" && Math.random() < 0.95) {
      tag("cbet"); return GTO.raiseTo(seat, Math.max(bb, Math.round(G.pot * 0.33)));
    }
    if (G.street !== "FLOP" && L.foldBarrel && !L.station && made < 0.45 && d.type === "call" && Math.random() < 0.65) {
      tag("barrel"); return GTO.raiseTo(seat, Math.max(bb, Math.round(G.pot * 0.6)));
    }
    if (L.station) {
      if ((d.type === "raise" || d.type === "jam") && made < 0.3) { tag("nobluff"); return { type: "call" }; }
      if (d.type === "call" && made >= 0.42) { tag("value"); return GTO.raiseTo(seat, Math.max(bb, Math.round(G.pot * 0.7))); }
    }
  }
  return d;
}
/* ---- 4a2. LIVE TABLE: each bot carries one common leak ----
   Two kinds. The first four come from pro claims in data/research/youtube_pros.psv (rows tagged "bots"):
   hypotheses about live players, not solver output. The kind "data" ones below are measured on
   OUTPLAY's own GG hands. The coach says which kind whenever it credits an exploit of one, and names the source. */
const PERSONAS = {
  overfold: { he: "מקפל יותר מדי", tip: "פותחים עליו יותר, עושים c-bet הרבה, ובלוף גדול בריבר עובד מולו.",
    src: [["YT2-024", "Jonathan Little"], ["YT2-025", "Jonathan Little"], ["YT2-034", "Garrett Adelstein"]] },
  station:  { he: "משלם יותר מדי", tip: "מהמרים לוואליו דק וגדול יותר, ולא מבלפים אותו.",
    src: [["YT2-030", "Bart Hanson"], ["YT2-033", "Garrett Adelstein"], ["YT2-038", "bencb"]] },
  nit:      { he: "מהמר רק עם יד", tip: "כשהוא מהמר גדול או עושה צ'ק-רייז בטרן, זוג אחד הוא בדרך כלל פולד.",
    src: [["YT2-029", "Bart Hanson"], ["YT2-032", "Garrett Adelstein"], ["YT2-057", "Patrick Leonard + bencb"]] },
  loose:    { he: "פותח רחב ולא עושה 3-bet", tip: "מגינים מולו רחב יותר, וכשהוא רק משלם הטווח שלו קאפד.",
    src: [["YT2-013", "Upswing"], ["YT2-016", "Upswing"], ["YT2-004", "Matt Affleck"]] },
};
// Measured on OUTPLAY's own hands (about 24,000 GG online MTT hands): how often the field does it in that spot.
// How often is data; which hands make up that share is our approximation (by hand strength). Online, so for live tables
// it is a starting point to check on the player's own hands. bounty plays only in a bounty (PKO) tournament.
const GG = "ידיים של OUTPLAY מ-GG";
Object.assign(PERSONAS, {
  blindfold: { kind: "data", he: "מקפל ב-BB מול מין-רייז", tip: "פותחים מולו רחב יותר מה-CO וה-BTN, במיוחד ב-15-25 בליינדים: הוא מקפל בערך 32% מול מין-רייז, והסולבר רק 10%.", src: [["GG-BB", GG]] },
  shortnit:  { kind: "data", he: "ערימה קצרה שמשחקת צר", tip: "כשהוא קצר הוא עושה פוש צר ומשלם פוש צר (ב-6 בליינדים משלם מה-BB רק 46%). עושים מולו פוש רחב יותר.", src: [["GG-SHORT", GG]] },
  flatter:   { kind: "data", he: "משלם הרבה, מעט 3-bet", tip: "כשהוא רק משלם הטווח שלו רחב וקאפד. מול 3-bet קטן הוא ממשיך הרבה, אז עושים 3-bet גדול יותר.", src: [["GG-FLAT", GG]] },
  cbetfold:  { kind: "data", he: "מקפל מול c-bet קטן", tip: "c-bet קטן (שליש קופה) עובד מולו עם הרבה ידיים, במיוחד בבורד עם A או K: הוא מקפל בערך 43%.", src: [["GG-CBET", GG]] },
  honest:    { kind: "data", he: "לא מבלף בריבר", tip: "הימור גדול שלו בריבר הוא כמעט תמיד יד (בלוף רק ב-24%). משלמים מולו רק עם ידיים חזקות.", src: [["GG-RIVER", GG]] },
  bounty:    { kind: "data", he: "משלם רחב בבאונטי", tip: "בטורניר באונטי, כשהוא מכסה אותך הוא משלם אול-אין רחב יותר: עושים פוש לוואליו ופחות בלופים.", src: [["GG-PKO", GG]] },
});
const PERSONA_ORDER = ["overfold", "blindfold", "station", "shortnit", "nit", "cbetfold", "loose", "honest", "flatter", "bounty"];
function liveOn() { return G && G.botLevel === "live"; }
function personaOf(seat) {
  if (!liveOn()) return null;
  const hero = soloHero(); if (seat === hero) return null;
  G.persona = G.persona || {};
  if (!G.persona[seat]) {
    // spread the leaks around the table, starting from a random one each session (bounty only in a bounty tournament)
    if (G.personaBase == null) G.personaBase = Math.floor(Math.random() * PERSONA_ORDER.length);
    const bots = G.p.map((x, i) => i).filter((i) => i !== hero), k = bots.indexOf(seat);
    const cash = typeof isCashMode === "function" && isCashMode();
    // cash: no tournament-measured leaks (blindfold, shortnit, bounty); leak profiles never come from a player's own hands
    const ord = cash ? PERSONA_ORDER.filter((x) => x !== "bounty" && x !== "shortnit" && x !== "blindfold") : PERSONA_ORDER.filter((x) => x !== "bounty" || G.bountyOn);
    G.persona[seat] = ord[(G.personaBase + Math.max(0, k)) % ord.length];
  }
  return G.persona[seat];
}
OPRO.personaOf = personaOf; OPRO.PERSONAS = PERSONAS;
const lerpN = (x, a, fa, b, fb) => (x <= a ? fa : x >= b ? fb : fa + ((fb - fa) * (x - a)) / (b - a));
// preflop, the measured profiles: a hand plays when its strength rank (GTO.p, 0 = best) is inside the measured share
function personaData(per, seat, d, o) {
  const { acts, c, bb, p, stackBB } = o, pos = GTO.pos(seat), cat = pos.cat;
  const raises = acts.filter((a) => a.t === "raise" || a.t === "bet"), calls = acts.filter((a) => a.t === "call");
  const oc = raises.length ? GTO.pos(raises[0].i).cat : null, late = oc === "CO" || oc === "BTN" || oc === "SB";
  const isAgg = d.type === "raise" || d.type === "jam";
  if (per === "blindfold" && cat === "BB" && raises.length === 1 && !calls.length && c > 0 && stackBB >= 15 && stackBB <= 60 && G.maxBet <= bb * 2.6) {
    // fold vs a min-raise: late 15-25BB 31.8%, early 20-32BB 43.9%, middle 30-55BB 41.8%; 3-bet vs middle 3.3%
    const cont = late ? 0.682 : stackBB > 30 ? 0.582 : 0.561;
    if (p > cont) return { type: "fold" };
    if (!late && isAgg && p > 0.033) return { type: "call" };
    return d.type === "fold" ? { type: "call" } : d;
  }
  if (per === "shortnit" && stackBB >= 4 && stackBB <= 12) {
    if (!raises.length && !calls.length && cat !== "BB") {
      // first in: shove 5BB BTN 43.9%, CO 34.6%, SB 65.8%; BTN 10BB 39.3% (others scaled from our Nash table by the BTN ratio)
      const shrink = lerpN(stackBB, 5, 1, 10, 0.393 / 0.439);
      const t = cat === "BTN" ? 0.439 * shrink : cat === "CO" ? 0.346 * shrink : cat === "SB" ? 0.658 * shrink : GTO.pushPct(cat, stackBB) * 0.7;
      return p < t ? { type: "jam" } : { type: "fold" };
    }
    if (cat === "BB" && raises.length === 1 && G.p[raises[0].i].allin && GTO.pos(raises[0].i).cat === "SB" && !calls.length) {
      // BB vs the SB's shove: calls 46.4% at 6BB, 31.2% at 10BB
      return p < lerpN(stackBB, 6, 0.464, 10, 0.312) ? { type: "call" } : { type: "fold" };
    }
    return null;
  }
  if (per === "flatter" && stackBB >= 25) {
    if (raises.length === 1 && !calls.length && c > 0) {
      if (cat === "BB" && isAgg && p > 0.061) return { type: "call" }; // BB 3-bets 6.1%
      if (cat === "BTN") { if (isAgg && p > 0.03) return { type: "call" }; if (d.type === "fold" && p < 0.167) return { type: "call" }; } // BTN flats 16.7%
      return null;
    }
    if (raises.length === 2 && raises[0].i === seat && c > 0) {
      // the opener vs a 3-bet: small 3-bet fold 32.2% / call 48.1% / 4-bet 19.8%; big 3-bet 48.2% / 36.6% / 15.2%
      const big = G.maxBet / Math.max(bb, raises[0].to || bb * 2) > 3.2, rel = p / Math.max(0.08, GTO.openPct(cat, pos.m));
      const f4 = big ? 0.152 : 0.198, fc = big ? 0.518 : 0.679;
      return rel < f4 ? GTO.raiseTo(seat, G.maxBet * 2.3) : rel < fc ? { type: "call" } : { type: "fold" };
    }
    return null;
  }
  if (per === "bounty" && G.bountyOn && c > 0 && d.type === "fold" && stackBB >= 8 && stackBB <= 25 && raises.length) {
    // covering an all-in in a bounty tournament: calls 17.4% (12.4% without a bounty)
    const sh = raises[raises.length - 1].i; if (G.p[sh].allin && q0(seat) >= q0(sh) && p < 0.174) return { type: "call" };
  }
  return null;
}
const q0 = (i) => G.p[i].stack + G.p[i].bet;
// postflop, the measured profiles
function personaPost(per, seat, d, o) {
  const { c, bb, made, potBefore, r } = o, cat = GTO.pos(seat).cat;
  if (per === "cbetfold" && G.street === "FLOP" && c > 0 && cat === "BB" && c <= potBefore * 0.4) {
    // vs a small c-bet: folds 42.6% (51% on A/K-high boards), raises 13.4%; which hands - our approximation by strength
    const hi = G.board.some((x) => x[0] === "A" || x[0] === "K");
    if (made < 0.26) return r < (hi ? 0.9 : 0.8) ? { type: "fold" } : d;
    if (made < 0.41) return r < (hi ? 0.45 : 0.3) ? { type: "fold" } : { type: "call" };
    if ((d.type === "raise" || d.type === "jam") && made < 0.62) return { type: "call" };
    if (made >= 0.62 && d.type === "call" && r < 0.6) return GTO.raiseTo(seat, G.maxBet * 3);
    return null;
  }
  if (per === "honest" && G.street === "RIVER") {
    // bluffs only 14.5% of small and 23.8% of big river bets; folds 68.8% vs a big river bet
    if (c === 0 && (d.type === "raise" || d.type === "jam" || d.type === "bet") && made < 0.3 && r < 0.65) return { type: "call" };
    if (c > 0 && c >= potBefore * 0.66 && made < 0.62 && d.type !== "fold" && r < 0.9) return { type: "fold" };
  }
  return null;
}
function personaAdjust(seat, d) {
  const per = personaOf(seat); if (!per || !d) return d;
  const q = G.p[seat], c = callAmt(seat), bb = G.bb, p = GTO.p(q.hole), r = Math.random();
  const stackBB = (q.stack + q.bet) / bb;
  if (G.street === "PREFLOP") {
    const acts = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "PREFLOP" && a.t !== "fold");
    const opened = acts.some((a) => a.t === "raise" || a.t === "bet");
    const dd = personaData(per, seat, d, { acts, c, bb, p, stackBB }); if (dd) return dd;
    if (per === "overfold" && c > 0 && opened && d.type === "call" && p > 0.12 && r < 0.55) return { type: "fold" };
    if (per === "overfold" && c > 0 && opened && (d.type === "raise" || d.type === "jam") && p > 0.06 && r < 0.6) return { type: "fold" };
    if (per === "station" && c > 0 && d.type === "fold" && c <= bb * 4 && p < 0.6 && r < 0.65) return { type: "call" };
    if (per === "nit" && !opened && (d.type === "raise" || d.type === "jam") && p > 0.14 && stackBB > 15) return c > 0 ? { type: "fold" } : { type: "call" };
    if (per === "loose" && !opened && d.type === "fold" && p < 0.48 && stackBB > 15 && r < 0.7) return GTO.raiseTo(seat, bb * 2.5);
    if (per === "loose" && opened && (d.type === "raise" || d.type === "jam") && p > 0.04 && r < 0.8) return { type: "call" };
    return d;
  }
  const made = GTO.made(q.hole, G.board), potBefore = Math.max(bb, G.pot - 0);
  const dp = personaPost(per, seat, d, { c, bb, made, potBefore, r }); if (dp) return dp;
  if (c > 0) {
    const big = c >= potBefore * 0.6;
    if (per === "overfold" && d.type === "call" && made < 0.55 && (big || r < 0.45)) return { type: "fold" };
    if (per === "station" && d.type === "fold" && made >= 0.12 && r < 0.7) return { type: "call" };
    if (per === "station" && (d.type === "raise" || d.type === "jam") && made < 0.55) return { type: "call" };
    if (per === "nit" && (d.type === "raise" || d.type === "jam") && made < 0.6) return made >= 0.3 ? { type: "call" } : { type: "fold" };
    return d;
  }
  if (per === "nit" && (d.type === "raise" || d.type === "jam") && made < 0.5) return { type: "call" };
  if (per === "station" && (d.type === "raise" || d.type === "jam") && made < 0.3) return { type: "call" };
  return d;
}
/* ---- 4b. DEEP-STACK PREFLOP: solver-style range tables by position and depth ----
   Ranges approximate published 6-max 100bb solutions (2.5x opens, 3x IP / 4x OOP 3-bets)
   and are adjusted for depth: <=40bb (jam-or-fold re-raises, fewer set-mines),
   100bb (baseline), 150bb+ (more suited/pair calls, fewer light 4-bets/5-bets, 5-bet = AA/KK). */
/* @engine:start - also built into the new lab page (tools/build-index.js) */
const DR = (() => {
  const R = "23456789TJQKA";
  const key = (a, b, s) => { let x = R.indexOf(a), y = R.indexOf(b); if (x < y) { const t = x; x = y; y = t; } return x === y ? R[x] + R[x] : R[x] + R[y] + (s ? "s" : "o"); };
  function parse(str) {
    const m = {};
    const put = (k, w) => { m[k] = Math.max(m[k] || 0, w); };
    String(str).split(",").map((t) => t.trim()).filter(Boolean).forEach((tok) => {
      let w = 1; const ci = tok.indexOf(":"); if (ci > 0) { w = parseFloat(tok.slice(ci + 1)); tok = tok.slice(0, ci); }
      const kinds = (t) => (t.length === 2 && t[0] !== t[1] ? ["s", "o"] : [t[2] || ""]);
      if (/^(\w\w)\+$/.test(tok) && tok[0] === tok[1]) { for (let r = R.indexOf(tok[0]); r < 13; r++) put(R[r] + R[r], w); return; }
      if (/^(\w)\1-(\w)\2$/.test(tok)) { const a = R.indexOf(tok[0]), b = R.indexOf(tok[3]); for (let r = Math.min(a, b); r <= Math.max(a, b); r++) put(R[r] + R[r], w); return; }
      let mm = tok.match(/^(\w)(\w)([so]?)\+$/);
      if (mm) { const hi = R.indexOf(mm[1]); for (let r = R.indexOf(mm[2]); r < hi; r++) kinds(mm[1] + mm[2] + mm[3]).forEach((s) => put(key(mm[1], R[r], s === "s"), w)); return; }
      mm = tok.match(/^(\w)(\w)([so]?)-(\w)(\w)[so]?$/);
      if (mm) { const a = R.indexOf(mm[2]), b = R.indexOf(mm[5]); for (let r = Math.min(a, b); r <= Math.max(a, b); r++) kinds(mm[1] + mm[2] + mm[3]).forEach((s) => put(key(mm[1], R[r], s === "s"), w)); return; }
      mm = tok.match(/^(\w)(\w)([so]?)$/);
      if (mm) { if (mm[1] === mm[2]) put(mm[1] + mm[1], w); else kinds(tok).forEach((s) => put(key(mm[1], mm[2], s === "s"), w)); return; }
    });
    return m;
  }
  const P = (s) => parse(s);
  // ---------- first in (raise-first-in) ----------
  const RFI = {
    EP9: P("66+,A9s+,A5s:0.6,KTs+,QTs+,JTs,T9s:0.5,AJo+,KQo"),
    EP: P("22+:0.8,55+,A2s+,K8s+,Q9s+,J9s+,T9s,98s,87s:0.6,76s:0.5,65s:0.4,ATo+,KJo+,QJo:0.5"),
    HJ: P("22+,A2s+,K7s+,Q9s+,J9s+,T8s+,98s,87s,76s:0.6,65s:0.5,ATo+,A9o:0.4,KJo+,KTo:0.5,QJo"),
    CO: P("22+,A2s+,K5s+,Q8s+,J8s+,T8s+,97s+,86s+,75s:0.6,76s:0.6,65s,54s:0.6,A8o+,A7o:0.6,A6o:0.3,A5o:0.5,KTo+,QTo+,JTo"),
    BTN: P("22+,A2s+,K2s+,Q5s+,J6s+,T6s+,96s+,85s+,74s+,64s+,53s+,43s,A2o+,K8o+,Q9o+,J9o+,T8o+,98o,87o:0.5"),
    SB: P("22+,A2s+,K4s+,Q6s+,J7s+,T7s+,97s+,86s+,75s+,65s,54s,A2o+,K9o+,QTo+,JTo"),
  };
  // tournaments with a BB ante: extra hands that open wider. Only used to rank hands; how many open from each seat
  // comes from the solver ladder (LIVE)
  const RFIA = {
    EP9: P("55-44:0.5,A8s-A6s:0.5,A5s,A4s:0.5,K9s:0.5,Q9s:0.4,J9s:0.4,T9s:0.7,98s:0.4,ATo:0.6,KJo:0.6"),
    EP: P("22+,A2s+,K7s:0.5,Q8s:0.4,J8s:0.4,T8s:0.5,97s:0.4,87s,76s:0.6,65s:0.5,A9o:0.4,KTo:0.4,QJo"),
    HJ: P("K5s+:0.6,Q8s,J8s,T7s:0.5,97s,86s:0.5,75s:0.4,64s:0.4,54s:0.5,A8o:0.5,A5o:0.4,KTo,K9o:0.3,QTo:0.6,JTo:0.6"),
    CO: P("K2s+,Q6s+:0.7,J7s:0.6,T7s,96s:0.5,85s:0.5,74s:0.3,64s:0.5,53s:0.4,43s:0.3,A4o-A2o:0.4,K9o,K8o:0.3,Q9o:0.5,J9o:0.5,T9o:0.5,98o:0.3"),
    BTN: P("Q2s+,J4s+:0.7,T5s:0.6,95s:0.5,84s:0.5,73s:0.4,63s:0.4,52s:0.3,42s:0.3,K5o+:0.6,Q8o:0.6,J8o:0.5,T8o,97o:0.5,87o,76o:0.4"),
    SB: P("")
  };
  // small blind with antes: a limp range under the raises. NOT PROVEN: tuned to our own hands (SB limps ~28% first in), to be replaced
  const SBL = P("22-66:0.6,A2o-A9o:0.6,K2s-K9s:0.6,K5o-KTo:0.6,Q2s-Q9s:0.7,Q8o-QJo:0.6,J5s-J9s:0.7,J8o-JTo:0.6,T5s-T9s:0.7,T8o-T9o:0.5,95s+:0.6,85s+:0.6,74s+:0.6,64s+:0.6,53s+:0.6,43s:0.5,98o:0.4,87o:0.4");
  // BB with an ante facing a small (2-2.3BB) open: the price is great (about 4:1), so the defend range is much wider
  const BBA = {
    late: P("22+,A2s+,A2o+,K2s+,K2o+,Q2s+,Q5o+,J2s+,J6o+,T3s+,T6o+,93s+,96o+,84s+,86o+,73s+,75o+,63s+,65o,52s+,54o:0.6,42s+,32s:0.7,Q2o-Q4o:0.5,J4o-J5o:0.4,T5o:0.4,95o:0.4,85o:0.4,74o:0.3,64o:0.3"),
    early: P("22+,A2s+,A7o+,A5o:0.6,A4o-A2o:0.3,K5s+,K2s-K4s:0.6,K9o+,K8o:0.5,Q6s+,Q4s-Q5s:0.5,QTo+,Q9o:0.5,J7s+,JTo,J9o:0.4,T7s+,T9o:0.5,96s+,85s+,75s+,64s+,53s+,43s:0.5,98o:0.3"),
  };
  // ---------- facing a single open: [3-bet, call] by (my position) vs (opener group) ----------
  const VS = {
    "BB:EP": [P("QQ+,AKs,AKo,A5s:0.7,A4s:0.5,KQs:0.3"), P("JJ-22,AQs-A2s,KQs:0.7,KJs-K9s,QJs-Q9s,JTs-J9s,T9s-T8s,98s-97s,87s,76s,65s,54s,AQo-ATo,KQo-KJo,QJo:0.6")],
    "BB:HJ": [P("QQ+,AKs,AKo,AQs:0.6,A5s-A4s,K9s:0.3,76s:0.3"), P("JJ-22,AQs:0.4,AJs-A2s,KQs-K7s,QJs-Q8s,JTs-J8s,T9s-T7s,98s-96s,87s-86s,76s-75s,65s-64s,54s,AQo-A9o,KQo-KTo,QJo-QTo,JTo")],
    "BB:CO": [P("JJ+,AQs+,AKo,A5s-A3s,K9s:0.5,Q9s:0.4,76s:0.5,65s:0.5"), P("TT-22,AJs-A2s,KQs-K5s,QJs-Q6s,JTs-J7s,T9s-T6s,98s-96s,87s-85s,76s-74s,65s-64s,54s-53s,43s,AQo-A8o,A7o:0.5,A6o:0.3,A5o,KQo-KTo,K9o:0.5,QJo-QTo,JTo,T9o:0.5")],
    "BB:BTN": [P("TT+,AJs+,AQo+,A5s-A3s,KJs:0.5,K8s-K6s:0.5,Q9s:0.5,J9s:0.5,T8s:0.5,97s:0.5,86s:0.5,75s:0.5,64s:0.5"), P("99-22,ATs-A6s,A2s,KQs-K2s,QJs-Q2s,JTs-J4s,T9s-T5s,98s-95s,87s-84s,76s-73s,65s-63s,54s-53s,43s,AJo-A2o,K5o+,Q8o+,J8o+,T8o+,97o+,87o,76o:0.5")],
    "BB:SB": [P("99+,ATs+,KTs+,AJo+,KQo,A5s-A2s,Q9s:0.6,J9s:0.6,T8s:0.5,98s:0.5,K5o:0.3"), P("88-22,A9s-A6s,QJs:0.6,QTs:0.8,JTs,T9s,87s,K9s-K2s,Q8s-Q2s,J8s-J3s,T7s-T4s,97s-95s,86s-84s,76s-74s,65s-63s,54s-53s,43s,ATo-A2o,KJo-K5o,QJo-Q7o,JTo-J8o,T9o-T8o,98o,87o,76o:0.5")],
    "SB:EP": [P("QQ+,AKs,AKo,AQs:0.6,A5s:0.6,KQs:0.4"), P("JJ-99:0.6,AJs:0.4,KQs:0.3,QJs:0.3,JTs:0.3")],
    "SB:HJ": [P("JJ+,AQs+,AKo,A5s-A4s,KQs:0.6,KJs:0.3"), P("TT-88:0.5,AJs:0.4,ATs:0.3,KJs:0.3,QJs:0.3,JTs:0.3")],
    "SB:CO": [P("TT+,AJs+,AQo+,KQs,KJs:0.6,A5s-A2s,QJs:0.5,JTs:0.4,K9s:0.3"), P("99-77:0.5,ATs:0.5,KTs:0.4,QTs:0.3,T9s:0.3")],
    "SB:BTN": [P("88+,A8s+,A5s-A2s,KTs+,QTs+,JTs,T9s:0.6,98s:0.5,87s:0.4,ATo+,KJo+,QJo:0.5,K9s:0.6,A7s:0.6"), P("77-55:0.5,A6s:0.3,Q9s:0.3,J9s:0.3")],
    "IP:EP": [P("QQ+,AKs,AKo,AQs:0.5,A5s:0.5,A4s:0.4,KJs:0.2,AQo:0.35"), P("JJ-66,55:0.5,AQs:0.5,AJs-ATs,KQs-KJs,QJs,JTs,T9s:0.7,98s:0.5,AQo:0.35")],
    "IP:HJ": [P("QQ+,AKs,AKo,AQs:0.6,A5s-A4s,KQs:0.3,KJs:0.3,76s:0.3"), P("JJ-55,AQs:0.4,AJs-A9s,KQs:0.7,KJs-KTs,QJs-QTs,JTs,T9s,98s,87s:0.6,76s:0.4,AQo:0.6,AJo:0.3")],
    "IP:CO": [P("JJ+,AQs+,AKo,AQo:0.5,A5s-A3s,KJs:0.4,K9s:0.4,Q9s:0.3,76s:0.4,65s:0.4"), P("TT-22,AJs-A8s,KQs-KTs,QJs-QTs,JTs-J9s,T9s,98s,87s,76s:0.6,65s:0.5,AQo:0.5,AJo:0.5,KQo:0.5")],
    "IP:BTN": [P("TT+,AJs+,AQo+,A5s-A2s,KJs+,QJs:0.5,K9s:0.4"), P("99-77:0.4,KTs:0.5")],
  };
  // ---------- opener facing a 3-bet: [4-bet value, 4-bet bluff, call] by IP/OOP ----------
  const F3 = {
    IP: [P("QQ+,AKs,AKo"), P("A5s:0.6,A4s:0.5,K9s:0.2,QJo:0.1"), P("JJ-66,55:0.6,44:0.4,AQs-ATs,A9s:0.4,KQs-KTs,QJs-QTs,JTs,T9s,98s,87s,76s:0.6,65s:0.5,AQo,AJo:0.4,KQo:0.5")],
    OOP: [P("QQ+,AKs,AKo,JJ:0.3"), P("A5s:0.5,A4s:0.4"), P("JJ-88,77:0.6,66:0.4,AQs-AJs,ATs:0.6,KQs,KJs:0.7,QJs:0.6,JTs:0.6,T9s:0.4,AQo:0.6")],
  };
  // vs a blind/late 3-bet the opener defends wider
  const F3wide = P("55-22:0.6,A9s-A6s:0.5,K9s:0.5,Q9s:0.4,J9s:0.5,T8s:0.4,97s:0.3,AJo,ATo:0.4,KQo,KJo:0.4");
  // ---------- 3-bettor facing a 4-bet: [5-bet, call] ----------
  const F4 = { IP: [P("KK+,AKs,QQ:0.5,AKo:0.5,A5s:0.15"), P("QQ-TT,99:0.6,AKo,AQs,AJs:0.6,KQs:0.7,JTs:0.3")], OOP: [P("KK+,AKs,QQ:0.6,AKo:0.6,A5s:0.15"), P("QQ-JJ,TT:0.7,AKo,AQs:0.6,KQs:0.3")] };
  // deep (150bb+) small 4-bets: implied odds make suited / pair calls profitable, especially in position
  const F4deep = { IP: P("99-55,44:0.6,AJs-ATs,A5s-A4s,KQs-KJs,QJs,JTs,T9s,98s:0.7,87s:0.5,AQo:0.6"), OOP: P("99-77,AJs,KQs,QJs:0.6,JTs:0.6") };
  // cold 4-bet / facing 3-bet when I did not open (squeeze/cold spots)
  const C4 = [P("KK+,AKs,QQ:0.4"), P("QQ-JJ,AKo,AQs:0.5")];
  const F5 = P("KK+,AKs:0.7,QQ:0.4,AKo:0.4");
  // ---------- cash 6-max 100BB, no ante: solver-based (open 2.5BB, SB 3BB raise-or-fold, 3-bets IP 3x / OOP 3.5x).
  // Built to the frequencies of the OUTPLAY cash research (published 6-max 100BB solutions and population studies):
  // BTN opens ~42%, SB ~38%; BB vs BTN 3-bet ~15% / call ~28%; BB vs SB 3-bet ~16% / call ~36%.
  // 23.12: UTG open and the BB vs UTG / HJ / CO / BTN set to the rows verified by 2+ sources (docs/cash-research.md).
  const CASH = {
    RFI: {
      EP: P("22+:0.5,44:0.8,55+,A2s+,K9s+,K8s:0.5,Q9s+,JTs,J9s:0.7,T9s,98s:0.7,87s:0.6,76s:0.5,65s:0.4,AJo+,ATo:0.7,KQo,KJo:0.7,QJo:0.25"), HJ: RFI.HJ, CO: RFI.CO,
      BTN: P("22+,A2s+,K2s+,Q5s+,J6s+,T6s+,96s+,85s+,74s+,64s+,53s+,43s,A2o+,K9o+,K8o:0.5,Q9o+,J9o+,T9o,98o:0.5"),
      SB: P("22+,A2s+,K2s+,Q5s+,J6s+,T6s+,96s+,85s+,75s+,64s+,54s,A2o+,K9o+,Q9o+,J9o:0.5,T9o:0.5"),
    },
    VS: {
      "BB:EP": [P("QQ+,JJ:0.2,AKs,AKo,AQs:0.8,AJs:0.4,A5s-A4s,A3s:0.5,KQs:0.5,KJs:0.3,KTs:0.3,K5s-K4s:0.3,QJs:0.4,J9s:0.25,T9s:0.3,T8s:0.25,98s:0.3,87s:0.3,76s:0.4,75s:0.25,65s:0.4,64s:0.25,54s:0.3,AQo:0.3,AJo:0.1,KQo:0.15"),
                P("JJ-22,AQs-A2s,KQs:0.7,KJs-K6s,QJs-Q8s,JTs-J8s,T9s-T7s,98s-96s,87s-86s,85s:0.5,76s-75s,65s-64s,54s-53s,AQo-ATo,A9o:0.5,KQo-KJo,KTo:0.6,QJo,QTo:0.4,JTo:0.6")],
      "BB:HJ": [P("QQ+,JJ,AKs,AKo,AQs,AJs:0.5,A5s-A3s,KQs:0.5,KJs:0.4,KTs:0.3,K9s:0.4,K6s-K4s:0.4,QJs:0.3,Q9s:0.3,Q7s:0.3,JTs:0.3,J7s:0.3,T9s:0.3,T6s:0.3,87s:0.4,85s:0.3,76s:0.5,74s:0.3,65s:0.5,54s:0.4,43s:0.3,AQo:0.4,AJo:0.3,KQo:0.2"), P("TT-22,AJs:0.5,ATs-A6s,A2s,KQs:0.5,KJs:0.6,KTs:0.7,K9s:0.6,K8s-K7s,QJs:0.7,QTs,Q9s:0.7,Q8s,JTs:0.7,J9s-J8s,T9s:0.7,T8s-T7s,98s-96s,87s:0.6,86s,76s:0.5,75s,65s:0.5,64s,54s:0.6,AQo:0.6,AJo:0.7,ATo-A9o,KQo:0.8,KJo-KTo,QJo,QTo:0.7,JTo:0.7,53s:0.5,A8o:0.4")],
      "BB:CO": [P("JJ+,TT,AQs+,AJs,ATs:0.4,AKo,AQo:0.6,AJo:0.4,A5s-A2s,KQs:0.6,KJs:0.7,KTs:0.5,K9s:0.5,K5s-K3s:0.4,QJs:0.4,Q9s:0.5,Q6s:0.4,JTs:0.4,J9s:0.5,J6s:0.3,T8s:0.5,T6s:0.4,95s:0.3,84s:0.3,76s:0.6,74s:0.4,65s:0.6,63s:0.3,54s:0.6,43s:0.3,KQo:0.3"), P("99-22,ATs:0.6,A9s-A6s,KQs:0.4,KJs:0.3,KTs:0.5,K9s:0.5,K8s-K6s,QJs:0.6,QTs,Q9s:0.5,Q8s-Q7s,JTs:0.6,J9s:0.5,J8s-J7s,T9s,T8s:0.5,T7s,98s-96s,87s-85s,76s:0.4,75s,65s:0.4,64s,54s:0.4,53s,AQo:0.4,AJo:0.6,ATo-A9o,A8o:0.5,A7o:0.5,KQo:0.7,KJo-KTo,K9o:0.5,QJo-QTo,JTo,J9o:0.5,T9o:0.6,98o:0.3,A6o:0.5,A5o:0.6,K8o:0.3,43s:0.5")],
      "BB:BTN": [P("TT+,99:0.5,AJs+,ATs:0.5,AQo+,AJo:0.5,A5s-A2s,A9s:0.5,A8s:0.5,KJs+,KTs:0.6,K9s-K6s:0.6,QJs,QTs:0.5,Q9s:0.6,JTs:0.5,J9s:0.6,T9s:0.5,T8s:0.6,97s:0.5,87s:0.5,86s:0.5,76s:0.5,75s:0.5,65s:0.5,64s:0.5,54s:0.5,KJo:0.5,QJo:0.4,K9o:0.3,A5o:0.3"), P("99:0.5,88-22,ATs:0.5,A9s:0.5,A8s:0.5,A7s-A6s,KTs:0.4,K5s-K2s,QJs:0.5,QTs:0.5,Q8s-Q4s,JTs:0.5,J8s-J5s,T9s:0.5,T7s-T6s,98s,96s-95s,87s:0.5,85s,76s:0.5,74s,65s:0.5,63s,54s:0.5,53s,43s,ATo-A6o,A5o:0.7,A4o-A2o:0.6,AJo:0.5,KQo,KJo:0.5,KTo,K9o:0.7,K8o:0.5,QJo:0.6,QTo,Q9o:0.6,JTo,J9o:0.6,T9o,98o:0.4,87o:0.3,K9s-K6s,Q9s,J9s,T8s,97s,86s,75s,64s")],
      "BB:SB": [P("88+,77:0.5,ATs+,A9s:0.5,KTs+,QTs+,JTs,AJo+,ATo:0.5,KQo,KJo,A5s-A2s,K9s-K7s:0.6,Q9s:0.7,J9s:0.7,T9s:0.6,T8s:0.6,98s:0.6,97s:0.5,87s:0.6,76s:0.6,65s:0.5,QJo:0.5,K9o:0.3,K5o:0.3"), P("77:0.5,66-22,A9s:0.5,A8s-A6s,K9s-K7s:0.4,K6s-K2s,Q9s:0.3,Q8s-Q2s,J9s:0.3,J8s-J4s,T9s:0.4,T8s:0.4,T7s-T5s,98s:0.4,97s:0.5,96s-95s,87s:0.4,86s-84s,76s:0.4,75s-74s,65s:0.5,64s-63s,54s-53s,43s,ATo:0.5,A9o-A2o,KTo-K6o,QJo:0.5,QTo-Q8o,JTo-J8o,T9o-T8o,98o,87o:0.6")],
      "SB:EP": VS["SB:EP"], "SB:HJ": VS["SB:HJ"], "SB:CO": VS["SB:CO"],
      "SB:BTN": [P("88+,A8s+,A5s-A2s,KTs+,QTs+,JTs,T9s:0.5,98s:0.3,K9s:0.5,A7s:0.5,ATo+,KJo+,QJo:0.2"), P("77-55:0.3,A6s:0.2")],
      "IP:EP": VS["IP:EP"],
      "IP:HJ": [P("QQ+,JJ:0.6,AKs,AKo,AQs,AJs:0.6,ATs:0.5,A5s-A3s,KQs:0.8,KJs:0.7,KTs:0.5,K9s:0.4,QJs:0.6,Q9s:0.3,JTs:0.4,T9s:0.3,98s:0.4,87s:0.4,76s:0.4,65s:0.4,54s:0.3,AQo:0.7,AJo:0.3,KQo:0.3"), P("JJ:0.4,TT-55,AJs:0.4,ATs:0.5,A9s,KQs:0.2,KJs:0.3,KTs:0.5,QJs:0.4,QTs,JTs:0.6,T9s:0.7,98s:0.6,87s:0.4,AQo:0.3")],
      "IP:CO": [P("JJ+,TT,AQs+,AJs:0.8,ATs:0.6,AKo,AQo:0.8,AJo:0.5,A5s-A2s,KQs:0.8,KJs:0.6,KTs:0.5,K9s:0.5,QJs:0.6,Q9s:0.4,JTs:0.4,J9s:0.4,T8s:0.4,98s:0.3,87s:0.3,76s:0.5,65s:0.5,54s:0.4,KQo:0.6,KJo:0.3"), P("99-44,AJs:0.2,ATs:0.4,A9s-A8s,KQs:0.2,KJs:0.4,KTs:0.5,QJs:0.4,QTs,JTs:0.6,J9s:0.5,T9s,98s:0.7,87s:0.5,76s:0.3,AQo:0.2,AJo:0.3,KQo:0.2")],
      "IP:BTN": VS["IP:BTN"],
    },
    // opener facing a 3-bet: extra 4-bet bluffs for late openers (base bot)
    F3B: P("A5s-A2s:0.6,K9s:0.4,K8s:0.3,Q9s:0.3,J9s:0.3,T8s:0.3,97s:0.3,AJo:0.2,KQo:0.2"),
    // ...and the hands it keeps playing, as a tighter seat's opening range: the base bot folds ~30%, the pool ~50% (BTN ~62%)
    F3K: { base: { EP: [["EP9", 1]], HJ: [["EP9", 1], ["EP", 0.4]], CO: [["EP", 1]], BTN: [["CO", 1]], SB: [["CO", 1]] },
           pool: { EP: [["EP9", 0.85]], HJ: [["EP9", 0.9]], CO: [["EP", 0.85]], BTN: [["EP", 0.9]], SB: [["HJ", 0.9]] } },
  };
  // where each table comes from, and how far it is proven. Levels:
  //   computed: exact math (Nash, ICM, equity) | solver: frequencies from published solver results, hand lists our construction
  //   solver-style: shaped like published charts, no named output checked yet | field: tuned to our players' hands (to replace)
  // Our players' hands are never the source of an answer: "field" tables are listed in docs/sources.md until research replaces them.
  const SRC = {
    RFI: ["solver-style", "6-max 100BB without ante, shaped like published charts"],
    RFIA: ["field", "hand order only: how often a hand opens with an ante now comes from the solver ladder (LIVE); this table only helps rank hands"],
    SBL: ["field", "SB limp with antes tuned to OUTPLAY GG hands (~28%); only outside 20-100BB, inside that range SBM (solver) is used"],
    BBA: ["solver-style", "BB with ante vs a small open, from the price (about 4:1)"],
    VS: ["solver-style", "facing one open, shaped like published charts"],
    F3: ["solver-style", "opener facing a 3-bet"], F3wide: ["solver-style", "opener vs a blind/late 3-bet"],
    F4: ["solver-style", "3-bettor facing a 4-bet"], F4deep: ["solver-style", "deep small 4-bets"], C4: ["solver-style", "cold 4-bet"], F5: ["solver-style", "facing a 5-bet"],
    CASH: ["solver", "cash 6-max 100BB: frequencies from the OUTPLAY cash research (published solver outputs), see docs/cash-research.md"],
  };
  return { key, parse, RFI, RFIA, SBL, BBA, VS, F3, F3wide, F4, F4deep, C4, F5, CASH, SRC };
})();
OPRO.ranges = DR;
function wIn(m, k) { return m && m[k] ? m[k] : 0; }
// ---------- MTT opening ladder with a BB ante: first in (not SB), 20-100BB ----------
// How much of the deck each seat opens, by players left to act behind (7 = UTG at 8-max ... 2 = BTN), by depth.
// Source: 8-max MTT solver charts with a 12.5% BB ante (Simple GTO), 40BB checked against ThinkGTO and BBZ (within about
// 2 points); UTG at 20/30/50/100BB and BTN at 20/100BB match the GTO Wizard blog (Carter 10/2023, Brokos 01/2023).
// 8 behind (UTG at 9-max) is not in the charts: an estimate, 1.5 points under 8-max UTG. Which hands make up each share
// is our own construction: hands ordered by how often they open in our range tables, ties broken by all-in equity.
const LIVE = (() => {
  const D = [20, 25, 30, 40, 50, 60, 80, 100];
  const T = {
    7: [17.6, 20.2, 19.3, 18.1, 17.0, 16.4, 16.0, 15.9],
    6: [19.7, 22.6, 21.7, 19.8, 19.5, 19.0, 18.5, 18.6],
    5: [22.1, 24.9, 24.4, 23.7, 23.4, 22.5, 21.8, 22.1],
    4: [25.9, 29.7, 28.6, 28.2, 28.3, 27.5, 27.3, 27.4],
    3: [31.8, 37.0, 36.3, 37.0, 37.1, 35.9, 35.4, 36.0],
    2: [41.2, 49.4, 48.7, 51.5, 53.5, 52.0, 52.5, 54.4],
  };
  T[8] = T[7].map((v) => +(v - 1.5).toFixed(1));
  const pctAt = (b, bb) => { const t = T[b], x = Math.max(D[0], Math.min(D[D.length - 1], bb)); for (let k = 1; k < D.length; k++) if (x <= D[k]) return t[k - 1] + ((t[k] - t[k - 1]) * (x - D[k - 1])) / (D[k] - D[k - 1]); return t[t.length - 1]; };
  const N = S.N, sc = new Float64Array(N), tabs = ["EP9", "EP", "HJ", "CO", "BTN"];
  S.classes.forEach((k, i) => {
    let s = 0; tabs.forEach((t) => (s += Math.max(wIn(DR.RFI[t], k), wIn(DR.RFIA[t], k))));
    let e = 0, w = 0; for (let j = 0; j < N; j++) { const x = S.W[i * N + j]; e += x * S.E[i * N + j]; w += x; }
    sc[i] = s + e / w;
  });
  const order = S.classes.map((k, i) => i).sort((x, y) => sc[y] - sc[x]);
  const cache = {};
  const open = (behind, bb) => {
    const b = Math.max(2, Math.min(8, behind)), d = Math.round(Math.max(D[0], Math.min(D[D.length - 1], bb))), key = b + "|" + d;
    if (cache[key]) return cache[key];
    const pct = +pctAt(b, d).toFixed(1), target = (pct / 100) * 1326, m = {};
    // the share comes from the solver tables; which hands sit at the edge is our own ordering, so the edge is mixed:
    // hands within about a fifth of the range around the line are played part of the time (no sure mistake either way)
    const band = (Math.max(2.5, 0.2 * Math.min(pct, 100 - pct)) / 100) * 1326, lo = target - band, hi = target + band;
    let got = 0; const near = {};
    for (const i of order) { const n = S.nCombos[i], mid = got + n / 2, w = mid <= lo ? 1 : mid >= hi ? 0 : (hi - mid) / (hi - lo); if (w > 0.001) m[S.classes[i]] = +w.toFixed(3); if (Math.abs(mid - target) < 1.5 * band) near[S.classes[i]] = 1; got += n; }
    return (cache[key] = { m, pct, lbl: d + "BB", band: +(band / 13.26).toFixed(1), near });
  };
  return { T, D, open, order, pctAt };
})();
OPRO.live = LIVE;
// ---------- SB first in with a BB ante (MTT, chip EV, 8-max, 12.5% ante), 20-100BB ----------
// fold / limp / raise / all-in % by depth. Source: GTO Preflop charts quoted in the research (rows R10-032..035); checked:
// 20BB against Simple GTO (52.9 / 17.0 / 14.3) and BBZ (56 / 18 / 11), 40BB against BBZ (plays about 83%), 50 and 100BB
// totals against Simple GTO. 25 and 30BB are from the same charts without a second source. Raise sizes: 3BB at 20-25BB,
// 3.5BB at 30-50BB, 4BB at 100BB. Which hands do what is our own construction: by equity vs a random hand, the strongest
// raise (half of the raises; no hand raises every time: the top 3% half the time, the rest up to 60%, so they also limp), the next band jams (short), the weakest raise as bluffs just above the fold line, the rest limp.
const SBM = (() => {
  const D = [20, 25, 30, 40, 50, 100];
  const F = { fold: [13.2, 12.4, 14.8, 15.3, 13.8, 8.4], limp: [58.0, 60.6, 58.5, 59.2, 65.3, 86.0], raise: [16.9, 21.4, 25.3, 25.5, 20.9, 5.6], jam: [11.9, 5.6, 1.3, 0, 0, 0] };
  const at = (t, x) => { x = Math.max(D[0], Math.min(D[D.length - 1], x)); for (let k = 1; k < D.length; k++) if (x <= D[k]) return t[k - 1] + ((t[k] - t[k - 1]) * (x - D[k - 1])) / (D[k] - D[k - 1]); return t[t.length - 1]; };
  const N = S.N, eqR = new Float64Array(N);
  for (let i = 0; i < N; i++) { let e = 0, w = 0; for (let j = 0; j < N; j++) { const x = S.W[i * N + j]; e += x * S.E[i * N + j]; w += x; } eqR[i] = e / w; }
  const order = S.classes.map((k, i) => i).sort((a, b) => eqR[b] - eqR[a]); // strongest first
  const TRAP = new Set(); { let c = 0; for (const i of order) { if (c >= 0.03 * 1326) break; TRAP.add(i); c += S.nCombos[i]; } }
  const cache = {};
  function mix(bb) {
    const d = Math.round(Math.max(D[0], Math.min(D[D.length - 1], bb))); if (cache[d]) return cache[d];
    const f = { fold: at(F.fold, d), limp: at(F.limp, d), raise: at(F.raise, d), jam: at(F.jam, d) };
    const w = S.classes.map(() => ({ fold: 0, call: 0, raise: 0, jam: 0 })), left = S.classes.map(() => 1);
    const fill = (ord, act, pct, cap) => { let got = 0; const want = (pct / 100) * 1326; for (const i of ord) { if (got >= want - 1e-9) break; const n = S.nCombos[i], c = Math.min(left[i], cap ? cap(i) : 1, (want - got) / n); if (c <= 1e-6) continue; w[i][act] += c; left[i] -= c; got += c * n; } };
    const rev = order.slice().reverse();
    fill(rev, "fold", f.fold);
    fill(order, "raise", f.raise * 0.5, (i) => (TRAP.has(i) ? 0.5 : 0.6)); // the strongest hands also limp as a trap (the 15BB charts limp AA 65%)
    fill(order, "jam", f.jam, (i) => (TRAP.has(i) ? 0 : 1));
    fill(rev, "raise", f.raise * 0.5, () => 0.6);
    for (let i = 0; i < N; i++) w[i].call = left[i];
    // the solver mixes near every border: blend each hand with its neighbours in strength (about 4% of hands each side),
    // then scale back so the totals stay on the research numbers (the top trap hands keep their own mix)
    const A = ["fold", "call", "raise", "jam"], pos = [], H = 0.04 * 1326; { let c = 0; for (const i of order) { pos[i] = c + S.nCombos[i] / 2; c += S.nCombos[i]; } }
    const sm = w.map((x, i) => { if (TRAP.has(i)) return Object.assign({}, x); const o = { fold: 0, call: 0, raise: 0, jam: 0 }; let t = 0; for (const j of order) { const dd = Math.abs(pos[j] - pos[i]); if (dd > H) continue; const g = S.nCombos[j] * (1 - dd / (H + 1)); t += g; for (const a of A) o[a] += g * w[j][a]; } for (const a of A) o[a] /= t; return o; });
    for (let it = 0; it < 4; it++) {
      for (const a of A) { let got = 0; for (let i = 0; i < N; i++) got += sm[i][a] * S.nCombos[i]; const want = (f[a === "call" ? "limp" : a] / 100) * 1326; if (got > 0) for (let i = 0; i < N; i++) if (!TRAP.has(i)) sm[i][a] *= want / got; }
      for (let i = 0; i < N; i++) { let t = 0; for (const a of A) t += sm[i][a]; for (const a of A) sm[i][a] /= t; }
    }
    sm.forEach((x, i) => { for (const a of A) if (x[a] < 0.02) x[a] = 0; let t = 0; for (const a of A) t += x[a]; for (const a of A) x[a] /= t; });
    const m = {}; S.classes.forEach((k, i) => (m[k] = sm[i]));
    return (cache[d] = { m, f, d, size: d < 28 ? 3 : d < 75 ? 3.5 : 4 });
  }
  return { mix, D, F };
})();
OPRO.sbm = SBM;
/* ---- BB re-steal solve: a first-in open, everyone folds to the BB, who answers all-in or fold (BB ante).
   The opener's open range comes from the range tables (an assumption); from there the jam range and the opener's call
   range are solved together (fictitious play), in chip EV or with ICM (prizes) over the outcomes of the hand.
   Shared by the bots (BB defence under 25BB) and the lab's re-steal module. ---- */
const RS = (() => {
  const CACHE = new Map();
  // seats in acting order, last two are SB and BB (the hero, who also posts the ante)
  const table = (p) => { const n = p.n, h = n - 1, sb = n - 2, a = { EP: n - 6, HJ: n - 5, CO: n - 4, BTN: n - 3, SB: n - 2 }[p.op]; return { n, h, sb, a: Math.max(0, a), T: p.stacks }; };
  const BEHIND = { EP: 7, HJ: 4, CO: 3, BTN: 2 };
  const openRange = (op, eff) => {
    const O = new Float32Array(S.N), L = BEHIND[op] ? LIVE.open(BEHIND[op], eff || 40).m : null;
    for (let i = 0; i < S.N; i++) { const k = S.classes[i]; O[i] = L ? wIn(L, k) : wIn(DR.RFI[op], k); }
    if (op === "SB") { const X = SBM.mix(eff || 40).m; for (let i = 0; i < S.N; i++) { O[i] = X[S.classes[i]].raise; } }
    return O;
  };
  function solve(p, prizes) {
    const key = JSON.stringify([p.op, p.o, p.stacks, prizes || 0]);
    if (CACHE.has(key)) return CACHE.get(key);
    const N = S.N, W = S.W, E = S.E, t = table(p);
    const M = Math.min(t.T[t.h] - 1, t.T[t.a]); // the live all-in amount (the hero's ante is dead money)
    const U = (inv, win) => { const f = t.T.slice(); let pot = 0; for (const k in inv) { f[k] -= inv[k]; pot += inv[k]; } f[win] += pot; return prizes ? ICM.eq(f, prizes) : f; };
    const blinds = {}; blinds[t.h] = 2; if (t.sb !== t.a) blinds[t.sb] = 0.5;
    const inv = (hero, opp) => Object.assign({}, blinds, { [t.h]: 1 + hero, [t.a]: opp });
    const uFold = U(inv(1, p.o), t.a), uSteal = U(inv(M, p.o), t.h), uWin = U(inv(M, M), t.h), uLose = U(inv(M, M), t.a);
    // the opener calls when his equity vs the jam range beats his price (in chips or in prize money)
    // (uWin / uLose are named from the hero's side: the opener wins in uLose)
    const needO = (uSteal[t.a] - uWin[t.a]) / Math.max(1e-9, uLose[t.a] - uWin[t.a]);
    const O = openRange(p.op, p.stacks[t.a]);
    const J = new Float32Array(N), C = new Float32Array(N), pf = new Float32Array(N), eqC = new Float32Array(N), ev = new Float32Array(N);
    for (let i = 0; i < N; i++) J[i] = S.inPush(1, 1, i, Math.round(M)) ? 1 : 0;
    const h = t.h, base = uFold[h];
    for (let it = 1; it <= 60; it++) {
      for (let b = 0; b < N; b++) { let num = 0, den = 0; for (let i = 0; i < N; i++) { const w = W[b * N + i] * J[i]; num += w * E[b * N + i]; den += w; } C[b] = den > 0 && num / den >= needO ? 1 : 0; }
      for (let i = 0; i < N; i++) {
        let all = 0, cw = 0, ce = 0;
        for (let b = 0; b < N; b++) { const w = W[i * N + b] * O[b]; all += w; const wc = w * C[b]; cw += wc; ce += wc * E[i * N + b]; }
        pf[i] = all > 0 ? 1 - cw / all : 1; eqC[i] = cw > 0 ? ce / cw : 0.5;
        ev[i] = pf[i] * uSteal[h] + (1 - pf[i]) * (eqC[i] * uWin[h] + (1 - eqC[i]) * uLose[h]) - base;
        J[i] += ((ev[i] > 0 ? 1 : 0) - J[i]) / (it + 1);
      }
    }
    const pool = prizes ? prizes.reduce((x, y) => x + y, 0) : null;
    const res = { J, C, O, ev, pf, eqC, M, needO, pool, chipNeedO: (M - p.o) / (2 * M + (t.sb !== t.a ? 1.5 : 1)) };
    if (CACHE.size > 80) CACHE.clear();
    CACHE.set(key, res); return res;
  }
  return { table, solve, openRange };
})();
OPRO.rs = RS;

/* ---- BB defence vs one open with a BB ante (MTT, chip EV) ----
   How often the BB folds and re-raises comes from published solver results (BBD.SRC). Which hands make up each share is
   our own construction: hands ranked by equity vs the opener's range times a playability factor (suited, connected and
   paired hands realise more of their equity out of position). So the frequencies are anchored, the hand lists are an
   approximation and are graded softly. Under 25BB the re-raise is mostly an all-in, taken from our re-steal solve. ---- */
const BBD = (() => {
  // fold % vs a 2-2.1BB open, by opener group, at these depths (BB); straight lines in between
  const FOLD = {
    EP: [[20, 26], [25, 27.4], [50, 32.2], [100, 36]],
    HJ: [[20, 21.5], [25, 22.5], [40, 25.6], [60, 28], [100, 32]],
    CO: [[20, 14], [25, 15], [40, 25], [60, 27], [100, 31]],
    BTN: [[20, 12.5], [25, 12.6], [40, 13], [60, 16], [100, 20]],
    SB: [[30, 26.3], [60, 26.3]], // BB vs a 3-3.5BB open from the SB, 30-60BB only (40BB: 25 and 27.6)
    "SB:BTN": [[26, 70.5], [60, 70.5]], // the SB vs a BTN open, 26-60BB only (40BB: 71.4 and 67.9-73.2)
  };
  // 3-bet % (all sizes) when deeper than 25BB
  // BTN: 18.6-19 at 30BB (GTO Wizard, BBZ), 17.2-17.9 at 40BB (Simple GTO, GTO Wizard, Poker Academy, BBZ), 14 at 100BB
  const R3 = { EP: [[25, 6], [40, 6.8], [100, 6.2]], HJ: [[25, 8.5], [40, 8.8], [100, 8.5]], CO: [[25, 12.5], [40, 12.8], [100, 11]], BTN: [[25, 19.2], [30, 18.8], [40, 17.6], [100, 14]], SB: [[30, 13.5], [40, 13], [60, 12.5]], "SB:BTN": [[26, 17.5], [40, 17.3], [60, 16.5]] };
  // the all-in part of those re-raises when deeper than 25BB (% of all hands): gone by 40-50BB, and gone almost everywhere near the money
  const AI = { EP: [[26, 2.5], [30, 1.5], [38, 0]], HJ: [[26, 4], [30, 2.6], [40, 0.6], [44, 0]], CO: [[26, 6.5], [30, 5], [40, 1.7], [46, 0]], BTN: [[26, 12.5], [30, 10.5], [40, 3.9], [50, 0]], SB: [[30, 5.3], [40, 2], [46, 0]], "SB:BTN": [[26, 11], [30, 9], [40, 4.2], [50, 0]] };
  // open size the fold % above was measured at: a bigger open buys fewer defends
  const REF = { SB: 3.5, "SB:BTN": 2.3 };
  const SRC = {
    EP: "GTO Wizard / PokerNews (Robinson, 05/2026): BB מול פתיחה קטנה מ-UTG מקפל 27.4% ב-25BB ו-32.2% ב-50BB",
    HJ: "בלוג GTO Wizard (Brokos, 12/2026): BB מול 2.3BB מ-HJ ב-40BB - פולד 29.6%, תשלום 60.6%, 3-bet 8.8%",
    CO: "בלוג GTO Wizard (Carter, 04/2025) ו-Simple GTO: BB מול 2.3BB מ-CO ב-40BB - פולד 28-30%, תשלום 57-60%, 3-bet 12.8%",
    BTN: "GTO Wizard (Carter) ו-gtopreflop: BB מול 2BB מ-BTN ב-20BB מקפל 9.5-12.8%; PokerCoaching (Little) ו-GTO Wizard (Brokos): 14.5-15.6%. אנחנו באמצע, והידיים שבין המקורות נחשבות מעורבות. ב-40BB מול 2.3BB: פולד 20.8-22.8%, 3-bet ואול-אין 17.2-17.9% (GTO Wizard, Poker Academy, Simple GTO, BBZ)",
    SB: "GTO Wizard (Brokos) ו-Simple GTO: BB מול רייז של 3-3.5BB מה-SB ב-40BB מקפל 25-27.6%. החלוקה בין תשלום ל-3-bet היא הערכה שלנו",
    "SB:BTN": "Poker Academy (Pedzich) ו-GTO Wizard (Brokos): ה-SB מול 2.3BB מ-BTN ב-40BB מקפל 68-73%, עושה 3-bet או אול-אין 16-21% ומשלם בערך 12%",
  };
  const lerp = (tab, x) => { if (x <= tab[0][0]) return tab[0][1]; for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const [a, fa] = tab[i - 1], [b, fb] = tab[i]; return fa + ((fb - fa) * (x - a)) / (b - a); } return tab[tab.length - 1][1]; };
  const grpOf = (g, hero) => (hero === "SB" ? (g === "BTN" ? "SB:BTN" : null) : g === "EP" || g === "HJ" || g === "CO" || g === "BTN" || g === "SB" ? g : null);
  // a bigger open buys fewer defends: about 2 points more folds for each 0.1BB above 2.1BB. Against the BTN the first step
  // is bigger (2.3BB at 40BB: folds 20.8% in Poker Academy and 22.8% in GTO Wizard, 11-16% against 2-2.1BB)
  const target = (grp, osz, eff) => {
    const up = Math.max(0, Math.min(1.5, osz - (REF[grp] || 2.1))), fold = Math.min(grp === "SB:BTN" ? 85 : 70, lerp(FOLD[grp], eff) + 20 * up + (grp === "BTN" && eff > 25 ? 20 * Math.min(0.2, up) : 0));
    return { fold, r3: eff > 25 ? lerp(R3[grp], eff) : null };
  };
  const play = (k) => {
    const R = RK, hi = R.indexOf(k[0]), lo = R.indexOf(k[1]), gap = hi - lo;
    if (k.length === 2) return 1.02 + (lo <= 4 ? 0.02 : 0);
    let f = k[2] === "s" ? 1.07 : 0.97;
    if (gap === 1) f += 0.035; else if (gap === 2) f += 0.02; else if (gap === 3) f += 0.005;
    if (k[2] === "o" && hi < 12 && lo < 5) f -= 0.03; // weak offsuit: dominated, few straights
    return f;
  };
  const BLUFF = ["A5s", "A4s", "A3s", "A2s", "K9s", "76s", "65s", "K8s", "87s", "54s", "Q9s", "T8s", "98s", "J9s", "K7s", "K6s", "97s", "86s", "75s", "64s", "Q8s", "J8s", "K5s", "T7s", "53s"];
  // against a BTN open the BB also re-raises offsuit hands that play badly as a call
  const BLUFF_BTN = ["A5s", "A4s", "A3s", "K6s", "K7s", "K5s", "Q8s", "J8s", "Q9s", "T8s", "KTo", "QTo", "A9o", "K9o", "97s", "86s", "75s", "A8o", "J9o", "Q7s", "K8s", "64s", "T7s", "Q9o", "65s", "76s", "54s", "A7o", "53s", "J9s"];
  // the all-ins above 25BB: hands that do not like a call after a small re-raise, not the top of the range (Poker Academy, 40BB SB)
  const JAMS = ["AQo", "JTs", "QTs", "88", "77", "AJo", "KTs", "KJs", "66", "KQo", "55", "44", "QJs", "99", "ATo", "A5s", "33", "22", "A4s"];
  const TRAP = ["AA", "KK", "AKs", "QQ", "AKo"];
  const JAMSHARE = 15.9 / 30.5; // solver all-in % / our jam-or-fold % (BB vs BTN 2BB, 20BB, ante; opener range from LIVE)
  const cache = new Map();
  // weights per class: { k: { fold, call, raise, jam } }, plus the frequencies reached and the source
  // icm: the game pays by places (bubble, final table). Published solutions near the money keep about 70% of the re-raises
  // above 25BB and almost none of the all-ins (GTO Wizard, Poker Academy, ThinkGTO)
  function weights(grpIn, osz, effIn, hero, icm) {
    const grp = grpOf(grpIn, hero); if (!grp) return null;
    const eff = Math.max(10, Math.min(100, Math.round(effIn))), o = Math.round(osz * 10) / 10, near$ = !!icm && eff > 25;
    const key = grp + "|" + o + "|" + eff + (near$ ? "|icm" : ""); if (cache.has(key)) return cache.get(key);
    const N = S.N, O = RS.openRange(grpIn, eff), tg = target(grp, o, eff);
    const eq = new Float64Array(N), sc = new Float64Array(N);
    for (let i = 0; i < N; i++) { eq[i] = S.eqVs(i, O).eq; sc[i] = eq[i] * play(S.classes[i]); }
    const w = S.classes.map(() => ({ fold: 0, call: 0, raise: 0, jam: 0 })), left = S.classes.map(() => 1);
    const fill = (order, act, pctT, cap) => { // put `act` on hands in this order until pctT % of all combos
      let got = 0; const want = (pctT / 100) * 1326;
      for (const i of order) { if (got >= want - 1e-9) break; const n = S.nCombos[i], c = Math.min(left[i], cap == null ? 1 : cap, (want - got) / n); if (c <= 1e-6) continue; w[i][act] += c; left[i] -= c; got += c * n; }
      return (got / 1326) * 100;
    };
    const ix = (ks) => ks.map((k) => S.idxOf[k]).filter((i) => i != null);
    const byEq = S.classes.map((k, i) => i).sort((a, b) => eq[b] - eq[a]), bySc = S.classes.map((k, i) => i).sort((a, b) => sc[b] - sc[a]);
    const top = S.classes.map((k, i) => eq[i] - (/^[^A].o$|^A[2-9]o$/.test(k) ? 0.05 : 0)), byTop = S.classes.map((k, i) => i).sort((a, b) => top[b] - top[a]);
    // the value part of a small re-raise: the best hands always, the next ones less and less (they are a fine call too)
    const topDown = (order, pctT) => {
      let a = 0, b = 60, L = pctT; const at = (x) => { let cum = 0, got = 0; const r = []; for (const i of order) { const p = S.nCombos[i] / 13.26, mid = cum + p / 2; cum += p; const k = Math.max(0, Math.min(1, (1.5 * x - mid) / x)); if (!k) break; r.push([i, left[i] * k]); got += left[i] * k * p; } return [got, r]; };
      for (let q = 0; q < 26; q++) { L = (a + b) / 2; if (at(L)[0] < pctT) a = L; else b = L; }
      const [got, r] = at(L); r.forEach(([i, x]) => { w[i].raise += x; left[i] -= x; }); return got;
    };
    let r3 = 0, jam = 0;
    if (eff > 25) {
      // the all-in part first, then a polar small 3-bet: half value from the top, half bluffs with a blocker / playability
      const all = tg.r3 * (near$ ? 0.7 : 1), j = lerp(AI[grp], eff) * (near$ ? 0.12 : 1), small = all - (j > 0.25 ? j : 0);
      if (j > 0.25) jam = fill(ix(JAMS), "jam", j, 0.85);
      r3 += topDown(byTop, small * 0.5);
      r3 += fill(ix(grp === "BTN" ? BLUFF_BTN : BLUFF), "raise", small - r3, grp === "BTN" ? 0.5 : 0.6);
      if (r3 < small - 0.05) r3 += fill(byEq, "raise", small - r3); // bluff list used up: the rest from the top
    } else {
      // under 25BB: the re-raise is an all-in from the re-steal solve, plus a few small raises (traps and bluffs)
      // jam-or-fold alone jams wider than a solver that can also call: keep the share the solver jams (vs BTN at 20BB
      // 15.9%, against a jam-or-fold range of about 36%) and take the hands with the best all-in EV from our solve
      const n = 6, sol = RS.solve({ op: grp, o, n, stacks: Array(n).fill(eff) }, null);
      let jf = 0; for (let i = 0; i < N; i++) if (sol.J[i] >= 0.5) jf += (S.nCombos[i] / 1326) * 100;
      const jT = jf * JAMSHARE * (eff >= 20 ? 1 - (eff - 20) * 0.03 : 1);
      jam = fill(S.classes.map((k, i) => i).filter((i) => sol.J[i] >= 0.5).sort((a, b) => sol.ev[b] - sol.ev[a]), "jam", jT);
      const small = grp === "BTN" ? 4.2 : grp === "CO" ? 3.5 : 2.5;
      for (const i of ix(TRAP)) if (w[i].jam) { const c = 0.5; w[i].jam -= c; w[i].raise += c; r3 += (c * S.nCombos[i] / 1326) * 100; jam -= (c * S.nCombos[i] / 1326) * 100; if (r3 >= small / 2) break; }
      r3 += fill(ix(BLUFF.slice(4)), "raise", small - r3, 0.5);
    }
    fill(bySc, "call", Math.max(0, 100 - tg.fold - r3 - jam));
    w.forEach((x) => (x.fold = Math.max(0, 1 - x.call - x.raise - x.jam)));
    // the edge between defending and folding: the sources differ by a few points and the hand order is ours, so hands
    // near the line are mixed (both answers fine); hands further away keep a clear answer
    const near = {}, edge = {};
    { const F = tg.fold, band = Math.max(3, 0.2 * Math.min(F, 100 - F)); let cum = 0;
      for (const i of bySc.slice().reverse()) { const p = (S.nCombos[i] / 1326) * 100, mid = cum + p / 2; cum += p;
        if (Math.abs(mid - F) < 1.5 * band) near[S.classes[i]] = edge[S.classes[i]] = 1;
        if (mid <= F - band || mid >= F + band) continue;
        const t = (mid - (F - band)) / (2 * band), agg = w[i].raise + w[i].jam, cont = Math.max(agg, t);
        w[i].call = Math.max(0, cont - agg); w[i].fold = Math.max(0, 1 - cont); } }
    if (eff > 25) w.forEach((x, i) => { const a = x.raise + x.jam; if (a > 0.05 && a < 0.95) near[S.classes[i]] = 1; });
    let call = 0, fold = 0; w.forEach((x, i) => { call += (x.call * S.nCombos[i]) / 13.26; fold += (x.fold * S.nCombos[i]) / 13.26; });
    const res = { w, near, edge, fold, call, raise: r3, jam, grp, hero: hero === "SB" ? "SB" : "BB", osz: o, eff, src: SRC[grp], approxDepth: eff > 60 || (grp === "CO" && Math.abs(eff - 40) > 5) || ((grp === "SB" || grp === "SB:BTN") && Math.abs(eff - 40) > 12) };
    if (cache.size > 120) cache.clear();
    cache.set(key, res); return res;
  }
  const of = (grp, osz, eff, k) => { const r = weights(grp, osz, eff); return r ? r.w[S.idxOf[k]] : null; };
  return { weights, of, target, SRC, FOLD, R3, AI };
})();
OPRO.bbd = BBD;

/* ---- the BB vs an SB limp with a BB ante (MTT, chip EV) ----
   How often the BB raises comes from published solver results: GTO Wizard (Brokos) 44% at 40BB, BBZ about 45% at 40BB,
   GTO Preflop 41.6% and Brokos 41.7% at 100BB. Which hands is our own construction: the strongest quarter by equity against
   the SB's limping range (from the SB table) raise most of the time, because checking them gives up value; every other hand
   raises a little more than a quarter of the time, as bluffs, so for them a check and a raise are both fine. ---- */
const BVL = (() => {
  const cache = new Map(), VAL = 26, VW = 0.85;
  const SRC = "GTO Wizard (Brokos) ו-BBZ: ה-BB מעלה 44-45% מול לימפ של ה-SB ב-40BB; GTO Preflop ו-Brokos: 41.6-41.7% ב-100BB";
  function weights(effIn) {
    const eff = Math.max(15, Math.min(100, Math.round(effIn))); if (cache.has(eff)) return cache.get(eff);
    const X = SBM.mix(eff).m, O = new Float32Array(S.N); for (let i = 0; i < S.N; i++) O[i] = X[S.classes[i]].call;
    const eq = S.classes.map((k, i) => S.eqVs(i, O).eq), order = S.classes.map((k, i) => i).sort((a, b) => eq[b] - eq[a]);
    const tgt = eff <= 40 ? 44 : 44 + ((41.7 - 44) * (eff - 40)) / 60, rest = (tgt - VAL * VW) / (100 - VAL);
    const w = new Float64Array(S.N); let got = 0, r = 0;
    for (const i of order) { const p = (S.nCombos[i] / 1326) * 100; w[i] = got + p / 2 <= VAL ? VW : rest; got += p; r += p * w[i]; }
    const res = { w, raise: r, eff, src: SRC };
    if (cache.size > 40) cache.clear();
    cache.set(eff, res); return res;
  }
  return { weights };
})();
OPRO.bvl = BVL;
// the SB after its own limp, facing the BB's raise (nobody else in). No published table with two sources yet, so this is
// computed from the price: the SB continues at least as often as the price demands (otherwise a raise with any two hands
// wins by itself), plus 6 points, as the one published solve we have (GTO Preflop, 15BB: folds 34.9%, calls 50.7%,
// all-in 14.4%). Which hands: by equity against the BB's raise range (BVL); the strongest re-raise, the weakest fold.
const SBI = (() => {
  const cache = new Map();
  const SRC = "חישוב מחיר הקופה: ה-SB ממשיך לפחות כמו שהמחיר דורש, אחרת כל רייז של ה-BB מרוויח לבד, ועוד קצת. נבדק מול פתרון אחד שפורסם (GTO Preflop ב-15BB: פולד 34.9%, משלם 50.7%, אול-אין 14.4%), עוד לא בשני מקורות";
  function weights(effIn, mdfIn, allin) {
    const eff = Math.max(15, Math.min(100, Math.round(effIn))), mdf = Math.round(Math.max(allin ? 0.02 : 0.3, Math.min(0.8, mdfIn)) * 100) / 100, key = eff + "|" + mdf + "|" + (allin ? 1 : 0);
    if (cache.has(key)) return cache.get(key);
    const Z = SBM.mix(eff).m, V = BVL.weights(eff).w, R = new Float32Array(S.N); for (let i = 0; i < S.N; i++) R[i] = V[i];
    const eq = S.classes.map((k, i) => S.eqVs(i, R).eq), order = S.classes.map((k, i) => i).sort((a, b) => eq[b] - eq[a]);
    let L = 0; const l = S.classes.map((k, i) => { const x = Z[k].call || 0; L += x * S.nCombos[i]; return x; });
    const cont = allin ? Math.min(0.6, mdf + 0.02) : Math.min(0.85, mdf + 0.06), aggSh = allin ? 0 : eff <= 30 ? 0.22 : 0.12;
    const A = 100 * cont * aggSh, C = 100 * cont, bA = Math.max(2, 0.2 * Math.min(A, 100 - A)), bC = Math.max(allin ? 2 : 3, 0.2 * Math.min(C, 100 - C));
    const ramp = (mid, line, b) => Math.max(0, Math.min(1, (line + b - mid) / (2 * b)));
    const w = [], near = {}; let got = 0, ta = 0, tc = 0;
    for (const i of order) {
      const n = (l[i] * S.nCombos[i] * 100) / L, mid = got + n / 2, a = A > 0 ? ramp(mid, A, bA) : 0, c = ramp(mid, C, bC);
      w[i] = { agg: a, call: Math.max(0, c - a), fold: 1 - c };
      if (Math.abs(mid - C) < 1.5 * bC || Math.abs(mid - A) < 1.5 * bA) near[S.classes[i]] = 1;
      ta += n * a; tc += n * c; got += n;
    }
    const res = { w, near, eff, mdf, allin: !!allin, cont: 100 * cont, agg: ta, call: tc - ta, fold: 100 - tc, src: SRC };
    if (cache.size > 80) cache.clear();
    cache.set(key, res); return res;
  }
  return { weights };
})();
OPRO.sbi = SBI;

/* ---- tournaments with a BB ante, three spots before the flop (chip EV; `icm` = the game pays by places) ----
   T3.open: a seat with one open in front of it (every seat but the BB; the BB, and the SB against the BTN, come from BBD).
   T3.over: the same when one or two players already paid for the open.
   T3.face: the opener facing a 3-bet, with nobody else in the hand; with `sq`, the opener or a player who paid for the open,
   facing a re-raise after that call (a squeeze). T3.squeezeJam: the same when the re-raise is an all-in.
   T3.overJam: the opener facing an all-in over the open. T3.firstJam: facing a first-in all-in deeper than 25BB.
   How often each action is taken comes from published solver results (T3.SRC). Which hands do it is our own construction:
   for an open, by equity against the opener's range; for a 3-bet, by what paying and going all-in are worth against the
   3-bettor's range, with two numbers fitted so the shares at the usual 3-bet size are the published ones. So the shares are
   anchored, the hand lists are an approximation, and hands with more than one good answer are marked `near`. ---- */
const T3 = (() => {
  const N = S.N, ALL = S.classes.map((k, i) => i), nC = S.nCombos;
  const lerp = (tab, x) => { if (x <= tab[0][0]) return tab[0][1]; for (let i = 1; i < tab.length; i++) if (x <= tab[i][0]) { const [a, fa] = tab[i - 1], [b, fb] = tab[i]; return fa + ((fb - fa) * (x - a)) / (b - a); } return tab[tab.length - 1][1]; };
  const ix = (s) => s.split(" ").map((k) => S.idxOf[k]);
  // how much of its equity a hand keeps after the flop: suited and connected more; low, gapped and weak offsuit hands less
  const KEEP = S.classes.map((k) => {
    const hi = RK.indexOf(k[0]), lo = RK.indexOf(k[1]), gap = hi - lo;
    if (k.length === 2) return 0.93 + 0.01 * Math.min(8, hi);
    if (k[2] === "s") return 1.05 + (hi === 12 ? 0.03 : 0) + (gap < 5 ? [0, 0.05, 0.035, 0.015, 0][gap] : hi >= 11 ? 0 : -0.02 * (gap - 4)) - (hi < 9 && gap > 2 ? 0.04 : 0);
    return 0.93 + (gap === 1 ? 0.03 : gap === 2 ? 0.015 : 0) + (lo >= 8 ? 0.045 : 0) - (hi === 12 && lo < 8 ? 0.02 : 0) - (hi < 12 && lo < 7 ? 0.04 : 0);
  });
  // ---- 1. re-raise % (all sizes) and paying % of all hands against a 2.3BB open, by seat and opener
  const VS = { "EP:EP": [6.2, 5.2], "HJ:EP": [6.2, 5.6], "HJ:HJ": [6.8, 7.5], "CO:EP": [5.4, 9.5], "CO:HJ": [7.5, 9.5], "BTN:EP": [4.4, 16.9], "BTN:HJ": [7, 16], "BTN:CO": [9, 15.1], "SB:EP": [7.5, 12.4], "SB:HJ": [12.5, 12.7], "SB:CO": [13.1, 14.4] };
  // the all-in part of the re-raises (% of all hands), by depth
  const AI = { "SB:EP": [[26, 4.5], [30, 3.5], [40, 1.7], [46, 0]], "SB:HJ": [[26, 8], [30, 6.9], [40, 1.7], [46, 0]], "SB:CO": [[26, 9], [30, 7.2], [40, 1.8], [46, 0]], IP: [[26, 3], [30, 1.6], [36, 0]] };
  const JAMS = ix("AQo JTs QTs 88 77 AJo KTs KJs KQo 66 55 44 QJs 99 ATo A5s 33 22 A4s K9s Q9s");
  const SQALL = ix("JTs AQo QTs AQs TT 99 88 77 AJs KQs AJo KTs KJs QJs KQo 66 55 44 T9s ATs A5s A4s 33 22 K9s Q9s JJ AKo"); // all-ins over an open and a call
  const BLUFF = { IP: ix("A2s A3s K7s Q8s J8s A9o K6s A4s T8s K5s A8o KTo A5s 97s Q7s 86s K8s T7s 75s"), SB: ix("A2s A3s A4s K7s K8s Q8s J8s T8s A9o K6s A5s 97s K5s KTo QTo 86s A8o Q7s J7s T7s 75s K4s") };
  const pct = (w, a) => { let t = 0; for (const i of ALL) t += w[i][a] * nC[i]; return t / 13.26; };
  // give `act` to hands in this order until p % of all hands, out of the room these hands have in `from`
  const fill = (w, ord, act, p, cap, from) => { let got = 0; const want = p * 13.26; for (const i of ord) { if (got >= want - 1e-9) break; const x = w[i], room = from.reduce((s, a) => s + x[a], 0), c = Math.min(room, Math.max(0, cap - x[act]), (want - got) / nC[i]); if (c <= 1e-6) continue; let r = c; for (const a of from) { const d = Math.min(x[a], r); x[a] -= d; r -= d; } x[act] += c; got += c * nC[i]; } return got / 13.26; };
  // the same, but fading out: the best hands always, the next ones less and less
  const fade = (w, ord, act, p) => { let a = 0, b = 60, L = p; const at = (x) => { let cum = 0, got = 0; const r = []; for (const i of ord) { const q = nC[i] / 13.26, k = Math.max(0, Math.min(1, (1.5 * x - cum - q / 2) / x)); cum += q; if (!k) break; r.push([i, w[i].fold * k]); got += w[i].fold * k * q; } return [got, r]; }; for (let q = 0; q < 26; q++) { L = (a + b) / 2; if (at(L)[0] < p) a = L; else b = L; } const [got, r] = at(L); r.forEach(([i, x]) => { w[i][act] += x; w[i].fold -= x; }); return got; };
  const put = (m, k, v) => { if (m.size > 160) m.clear(); m.set(k, v); return v; };
  const oc = new Map(), fc = new Map();
  function open(me, op, osz0, eff0, icm) {
    if (me === "BB" || (me === "SB" && (op === "BTN" || op === "SB"))) return BBD.weights(op, osz0, eff0, me, icm);
    const id = me + ":" + op, V0 = VS[id]; if (!V0) return null;
    const eff = Math.max(26, Math.min(100, Math.round(eff0 / 2) * 2)), osz = Math.round(osz0 * 10) / 10, key = id + "|" + osz + "|" + eff + (icm ? "|icm" : ""); if (oc.has(key)) return oc.get(key);
    // near the money: fewer re-raises, almost no all-ins and fewer hands that pay
    const V = icm ? [V0[0] * 0.85, V0[1] * 0.75] : V0;
    // a bigger open gets fewer answers: about 0.8 points for each 0.1BB (BTN against UTG folds 75.2% to 2.1BB and 82.7% to 3BB)
    const f = Math.max(0.35, Math.min(1.2, 1 - (8.3 * (osz - 2.3)) / (V[0] + V[1]))), rT = V[0] * Math.sqrt(f), cT = Math.max(0, (V[0] + V[1]) * f - rT), jT = Math.min(rT * 0.6, lerp(AI[id] || AI.IP, eff) * (icm ? 0.12 : 1));
    const O = RS.openRange(op, eff), eq = S.classes.map((k, i) => S.eqVs(i, O).eq), sc = ALL.map((i) => eq[i] * KEEP[i]), top = ALL.map((i) => eq[i] - (/^[^A].o$|^A[2-9]o$/.test(S.classes[i]) ? 0.05 : 0));
    const byTop = ALL.slice().sort((a, b) => top[b] - top[a]), bySc = ALL.slice().sort((a, b) => sc[b] - sc[a]), near = {}, edge = {}; // edge: near the line between paying and folding
    const w = ALL.map(() => ({ fold: 1, call: 0, raise: 0, jam: 0 }));
    const jam = jT > 0.25 ? fill(w, JAMS, "jam", jT, 0.85, ["fold"]) : 0, val = fade(w, byTop, "raise", (rT - jam) * 0.5);
    fill(w, bySc, "call", cT, 1, ["fold"]); // the hands that pay: the best of the rest
    const bl = fill(w, BLUFF[me === "SB" ? "SB" : "IP"], "raise", rT - jam - val, 0.65, ["fold", "call"]); // the bluffs: around the line between paying and folding
    if (bl < rT - jam - val - 0.05) fill(w, bySc, "raise", rT - jam - val - bl, 0.65, ["fold", "call"]);
    { const c1 = pct(w, "call"); if (c1 < cT) fill(w, bySc, "call", cT - c1, 1, ["fold"]); }
    // near the line between paying and folding both answers are fine: the sources differ a little, and the order of the hands is ours
    const line = cT + rT, band = Math.max(1.5, 0.14 * line), want = pct(w, "call"); let cum = 0;
    for (const i of bySc) { const p = nC[i] / 13.26, d = cum + p / 2 - line; cum += p; if (Math.abs(d) < 1.7 * band) near[S.classes[i]] = edge[S.classes[i]] = 1; if (Math.abs(d) < band) { const x = w[i], room = x.fold + x.call; x.call = room * (0.5 - d / (2 * band)); x.fold = room - x.call; } }
    { const g = want / (pct(w, "call") || 1); w.forEach((x) => { if (x.fold > 0.02 && x.call > 0) { const c = Math.min(x.call + x.fold, x.call * g); x.fold += x.call - c; x.call = c; } }); }
    w.forEach((x, i) => { const a = x.raise + x.jam; if (a > 0.05 && a < 0.95) near[S.classes[i]] = 1; });
    return put(oc, key, { w, near, edge, me, op, osz, eff, icm: !!icm, src: SRC[id] || SRC.VS, fold: pct(w, "fold"), call: pct(w, "call"), raise: pct(w, "raise"), jam: pct(w, "jam") });
  }
  // ---- 1b. an open and n players who paid for it. Published for the BB against a CO open and a BTN call: folds 38.8, pays 49.1,
  // re-raises 12.1 at 40BB (5.9 all-in, 6.2 to 9.8BB; GTO Wizard), and 39.4 / 48.9 / 11.6 at 80BB (1.5 all-in, 10.1 to 12.3BB; Poker
  // Academy). Against the open alone it folds 29, so a caller adds about 10 points of folds (fewer when deeper); the share of re-raises stays, and more
  // of them are all-in. Against a BTN open and an SB call at 40BB: pays 57.9, re-raises 13.6 (9.2 all-in; GTO Wizard). With two
  // callers the BB still re-raises 13% against the CO and 7.9% against UTG (GTO Wizard, 100BB). The other seats: our estimate
  const SQJ = [[20, 0.8], [30, 0.65], [40, 0.49], [50, 0.32], [60, 0.2], [80, 0.13], [100, 0.05]]; // the all-in part of the re-raises
  const SQBL = { BB: ix("A5s A4s A3s A2s K6s K7s K5s Q8s J8s T7s 97s 86s 75s 64s A9o K9o A8o 53s Q7s J7s"), SB: BLUFF.SB, IP: BLUFF.IP };
  const vc = new Map();
  function over(me, op, osz0, eff0, n0, icm) {
    const n = Math.min(2, Math.max(1, n0 || 1)), eff = Math.max(16, Math.min(100, Math.round(eff0 / 2) * 2)), osz = Math.round(osz0 * 10) / 10, key = [me, op, osz, eff, n, icm ? 1 : 0].join("|"); if (vc.has(key)) return vc.get(key);
    const B = me === "BB" ? BBD.weights(op, osz, eff, me, icm) : open(me, op, osz, eff, icm); if (!B) return null;
    const bb = me === "BB", g = bb ? "BB" : me === "SB" ? "SB" : "IP", R0 = B.raise + B.jam, rT = R0 * (op === "BTN" ? 0.78 : 0.95), fT = bb ? Math.min(88, B.fold + lerp([[40, 10], [80, 6.5]], eff) * (op === "BTN" ? 0.75 : 1) + (n - 1) * 3) : Math.min(96, B.fold + (100 - B.fold) * 0.2 + (n - 1) * 1.5);
    const cT = Math.max(0, 100 - fT - rT), jT = rT * Math.min(0.85, lerp(SQJ, eff) * (op === "BTN" ? 1.35 : ["EP", "HJ"].includes(op) ? 0.7 : 1)) * (icm && eff > 25 ? 0.45 : 1);
    const O = RS.openRange(op, eff), eq = S.classes.map((k, i) => S.eqVs(i, O).eq), sc = ALL.map((i) => eq[i] * (KEEP[i] + (S.classes[i].length === 2 ? 0.05 : /s$/.test(S.classes[i]) ? 0.04 : -0.03))), top = ALL.map((i) => eq[i] - (/^[^A].o$|^A[2-9]o$/.test(S.classes[i]) ? 0.05 : 0));
    const byTop = ALL.slice().sort((a, b) => top[b] - top[a]), bySc = ALL.slice().sort((a, b) => sc[b] - sc[a]), near = {}, edge = {}, w = ALL.map(() => ({ fold: 1, call: 0, raise: 0, jam: 0 }));
    const jam = jT > 0.25 ? fill(w, SQALL, "jam", jT, 0.9, ["fold"]) : 0, val = fade(w, byTop, "raise", (rT - jam) * 0.6);
    fill(w, bySc, "call", cT, 1, ["fold"]);
    const bl = fill(w, SQBL[g], "raise", rT - jam - val, 0.6, ["fold", "call"]); if (bl < rT - jam - val - 0.05) fill(w, bySc, "raise", rT - jam - val - bl, 0.6, ["fold", "call"]);
    { const c1 = pct(w, "call"); if (c1 < cT) fill(w, bySc, "call", cT - c1, 1, ["fold"]); }
    // both answers are fine in a wide band around the line: the share is published for two spots only
    const line = 100 - fT, band = Math.max(2, 0.2 * Math.min(line, fT)), want = pct(w, "call"); let cum = 0;
    for (const i of bySc) { const p = nC[i] / 13.26, d = cum + p / 2 - line; cum += p; if (Math.abs(d) < 1.8 * band) near[S.classes[i]] = edge[S.classes[i]] = 1; if (Math.abs(d) < band) { const x = w[i], room = x.fold + x.call; x.call = room * (0.5 - d / (2 * band)); x.fold = room - x.call; } }
    { const q = want / (pct(w, "call") || 1); w.forEach((x) => { if (x.fold > 0.02 && x.call > 0) { const c = Math.min(x.call + x.fold, x.call * q); x.fold += x.call - c; x.call = c; } }); }
    w.forEach((x, i) => { const a = x.raise + x.jam; if (a > 0.05 && a < 0.95) near[S.classes[i]] = 1; });
    return put(vc, key, { w, near, edge, me, op, osz, eff, n, icm: !!icm, src: SRC.OVER, fold: pct(w, "fold"), call: pct(w, "call"), raise: pct(w, "raise"), jam: pct(w, "jam") });
  }
  // ---- 2. the opener facing a 3-bet: how much of the opening range folds and re-raises all-in (above 60BB a 4-bet); the rest pays.
  // t: from a seat with position / from the SB / from the BB. x: the 3-bet size the shares were published for. icm: points added near the money
  const TG = {
    IP: { x: [[20, 5], [30, 6.2], [40, 6.8], [100, 7.5]], fold: [[20, 24], [26, 31], [30, 35], [40, 39], [60, 38], [100, 40]], agg: [[20, 29], [26, 25], [30, 22], [40, 19], [50, 18], [60, 16], [100, 14]], icm: [16, 5] },
    SB: { x: [[20, 5], [30, 6.4], [40, 8], [100, 9.5]], fold: [[20, 42], [30, 39], [40, 36], [50, 35], [100, 38]], agg: [[20, 24], [26, 17], [30, 14], [40, 10], [50, 7], [100, 8]], icm: [20, 9] },
    BB: { x: [[20, 6], [30, 7], [40, 9.1], [50, 9], [100, 10]], fold: [[20, 44], [30, 45], [40, 48.5], [50, 47], [80, 42], [100, 42]], agg: [[20, 22], [26, 15], [30, 12], [40, 10.6], [50, 8.5], [60, 7.5], [100, 8]], icm: [10, 2] },
  };
  // after a call of the open (a squeeze). The opener with callers behind (op): the CO folds 70, pays 14 and re-raises 16 against
  // 12.3BB at 80BB (Poker Academy); it goes all-in with 25 at 30BB and 9 at 100BB; UTG pays 36 and re-raises 7 at 100BB and goes
  // all-in with 31 at 30BB (GTO Wizard). The player who paid for the open, after the opener folded (ca): the BTN pays 54 at 100BB
  // and 11 at 30BB, and goes on more often than the opener (GTO Wizard); the shares in between follow the price, so that a re-raise
  // with any two hands does not win by itself. oop: the same from the SB. Our estimate wherever nothing is published
  const SQ = {
    x: { IP: [[20, 6], [30, 7.5], [40, 8.5], [100, 10.5]], SB: [[20, 6], [30, 8], [40, 9.5], [80, 12], [100, 12.5]], BB: [[20, 6], [30, 8], [40, 9.8], [80, 12.3], [100, 12.5]] },
    op: { fold: [[20, 66], [30, 69], [40, 70], [80, 70], [100, 65]], agg: [[20, 30], [30, 25], [40, 22], [60, 18], [80, 16], [100, 9.5]], icm: [10, 2] },
    ep: { fold: [[20, 58], [30, 61], [40, 62], [80, 60], [100, 57]], agg: [[20, 37], [30, 31], [40, 27], [60, 20], [80, 14], [100, 7]], icm: [10, 2] },
    ca: { fold: [[20, 66], [30, 64], [40, 59], [60, 50], [80, 45], [100, 41]], agg: [[20, 30], [30, 25], [40, 18], [60, 9], [80, 6], [100, 5]], icm: [16, 2] },
    oop: { fold: [[20, 62], [30, 62], [40, 60], [100, 55]], agg: [[20, 30], [30, 25], [40, 18], [60, 11], [100, 7]], icm: [16, 2] },
  };
  const BYOP = { EP: 0.62, HJ: 0.86, CO: 1.05, BTN: 1.12 }; // against the BB, a UTG open goes all-in less and a BTN open more
  // the strongest hands mostly pay: at 30BB paying with AA is worth more than going all-in with it, and at 40BB they pay in every solution
  const TRAP = { AA: 0.8, KK: 0.5, QQ: 0.3, AKs: 0.3 };
  const SRC = {
    VS: "פתרונות סולבר שפורסמו ל-30-40BB עם אנטה (Poker Academy, GTO Wizard, Card Player). חלק מהכיסאות ממקור אחד",
    "BTN:CO": "Poker Academy ו-GTO Wizard: BTN מול 2.3BB מ-CO ב-40BB - פולד 75%, תשלום 15%, 3-bet בערך 9%",
    "BTN:EP": "GTO Wizard (Brokos): BTN מול 2.3BB מ-UTG ב-40BB - פולד 78.7%, תשלום 16.9%, 3-bet 4.4%",
    FACE: "GTO Wizard, Poker Academy ו-GTO Preflop: הפותח מול 3-bet, 20-50BB",
    OVER: "GTO Wizard ו-Poker Academy: ה-BB מול פתיחה מ-CO ותשלום של ה-BTN ב-40BB וב-80BB. שאר המצבים - הערכה שלנו לפי זה",
    SQ: "GTO Wizard ו-Poker Academy: הפותח מול רייז אחרי שמישהו שילם, 30BB, ‏80BB ו-100BB; מי ששילם - GTO Wizard ומחיר הקופה",
  };
  // sq (optional) = { n: players who paid for the open, me: the seat of the one who paid and now faces the re-raise, or nothing for the opener }
  function face(op, t, X0, osz0, eff0, nb, icm, sq) {
    const eff = Math.max(16, Math.min(100, Math.round(eff0 / 2) * 2)), X = Math.round(X0 * 2) / 2, osz = Math.round(osz0 * 10) / 10, key = [op, t, X, osz, eff, nb || 0, icm ? 1 : 0, sq ? sq.n + (sq.me || "") : ""].join("|"); if (fc.has(key)) return fc.get(key);
    const O = new Float32Array(N); if (sq && sq.me) { const c = open(sq.me, op, osz, Math.max(26, eff)); if (!c) return null; for (let i = 0; i < N; i++) O[i] = c.w[i].call; }
    else { const m = nb ? LIVE.open(nb, eff).m : null, R = m ? null : RS.openRange(op, eff); for (let i = 0; i < N; i++) O[i] = m ? wIn(m, S.classes[i]) : R[i]; }
    const B = sq ? over(t, op, 2.3, Math.max(26, eff), sq.n, icm) : open(t, op, 2.3, Math.max(26, eff), icm); if (!B) return null; const T = new Float32Array(N); for (let i = 0; i < N; i++) T[i] = B.w[i].raise;
    const g3 = t === "BB" || t === "SB" ? t : "IP", G0 = sq ? Object.assign({ x: SQ.x[g3] }, SQ[!sq.me ? (op === "EP" ? "ep" : "op") : sq.me === "SB" ? "oop" : "ca"]) : TG[op === "SB" ? "IP" : g3], dead = 1 + (t === "BB" ? 0.5 : t === "SB" ? 1 : 1.5) + (sq ? sq.n * osz : 0), M = eff, x0 = Math.min(lerp(G0.x, eff), M * 0.45), W = S.W, E = S.E;
    // hands inside the opening range first: the shares are fitted on them; the others get an answer at the end by the same prices
    const io = ALL.filter((i) => O[i] > 0.01), it = ALL.filter((i) => T[i] > 0.01), nIn = io.length; ALL.forEach((i) => { if (!(O[i] > 0.01)) io.push(i); });
    let n = nIn; const e = io.map((i) => S.eqVs(i, T).eq), ow = io.map((i, a) => (a < nIn ? O[i] * nC[i] : 0)), tot = ow.reduce((a, b) => a + b, 0);
    const goal = { fold: (lerp(G0.fold, eff) + (icm ? G0.icm[0] : 0)) / 100, agg: (lerp(G0.agg, eff) * (t === "BB" && !sq ? BYOP[op] || 1 : 1) + (icm ? G0.icm[1] : 0)) / 100 }, soft = 0.2 + 0.01 * x0, trap = io.map((i) => TRAP[S.classes[i]]);
    const J = new Float64Array(N), C = new Float64Array(it.length), jam = new Float64Array(N), out = io.map(() => [0, 0, 0]);
    const pay1 = (a, x, rho) => e[a] * KEEP[io[a]] * rho * (2 * x + dead) * (1 + 0.6 * Math.max(0, e[a] - 0.55)) - (x - osz);
    // a bigger or smaller 3-bet changes the price; two thirds of the change is taken, so one odd size does not flip the whole range
    const pay = (a, x, rho) => { const p0 = pay1(a, x0, rho); return x === x0 ? p0 : p0 + 0.65 * (pay1(a, x, rho) - p0); };
    const probs = (x, rho, tax) => { let f = 0, g = 0; for (let a = 0; a < n; a++) { const o = out[a]; if (trap[a] != null) { o[0] = 0; o[1] = trap[a]; o[2] = 1 - trap[a]; } else { const p = Math.exp(pay(a, x, rho) / soft), j = Math.exp(Math.min(40, (jam[a] - tax) / soft)), z = 1 + p + j; o[0] = 1 / z; o[1] = p / z; o[2] = j / z; } f += o[0] * ow[a]; g += o[2] * ow[a]; } return [f / tot, g / tot]; };
    // what an all-in is worth with every hand, from the hands f (inclusive) to l, against the 3-bettor's current answer
    const worth = (x, f, l) => { for (let a = f; a < l; a++) { const i = io[a]; let all = 0, cw = 0, ce = 0; for (let b = 0; b < it.length; b++) { const j = it[b], w = W[i * N + j] * T[j]; all += w; cw += w * C[b]; ce += w * C[b] * E[i * N + j]; } const pc = all ? cw / all : 0, q = cw ? ce / cw : 0.5; jam[a] = (1 - pc) * (x + osz + dead) + pc * (q * (2 * M + dead) - (M - osz)); } };
    // the 3-bettor's answer to an all-in moves a part of the way (k) in every round, so the two sides settle instead of swinging
    const answer = (x, k) => {
      const need = (M - x) / (2 * M + dead);
      for (let b = 0; b < it.length; b++) { const j = it[b]; let num = 0, den = 0; for (let a = 0; a < nIn; a++) { if (J[a] < 1e-4) continue; const w = W[j * N + io[a]] * J[a]; num += w * E[j * N + io[a]]; den += w; } const g = den ? num / den - need : 1, c = 1 / (1 + Math.exp(-g / 0.012)); C[b] += k * (c - C[b]); }
      worth(x, 0, nIn);
    };
    const toJ = (k) => { for (let a = 0; a < nIn; a++) J[a] += k * (O[io[a]] * out[a][2] - J[a]); };
    for (let a = 0; a < nIn; a++) J[a] = e[a] > 0.5 ? O[io[a]] : 0;
    let rho = 0.9, tax = 1;
    for (let round = 0; round < 12; round++) {
      const k = round < 1 ? 1 : round < 4 ? 0.5 : 0.3;
      answer(x0, k);
      // the two fitted numbers: how much equity is kept after paying, and the price of risking the whole stack
      let a0 = round ? tax - 3 : -12, a1 = round ? tax + 3 : 25;
      for (let k = 0; k < (round ? 9 : 14); k++) { tax = (a0 + a1) / 2; let r0 = round || k > 3 ? rho - 0.15 : 0.2, r1 = round || k > 3 ? rho + 0.15 : 2.4, s; for (let q = 0; q < 11; q++) { rho = (r0 + r1) / 2; s = probs(x0, rho, tax); if (s[0] > goal.fold) r0 = rho; else r1 = rho; } if (s[1] > goal.agg) a0 = tax; else a1 = tax; }
      toJ(k);
    }
    // the same hands against the real size of this 3-bet
    const real = () => { for (let r = 0; r < 12; r++) { answer(X, 0.25); sh = probs(X, rho, tax); toJ(0.25); } };
    let sh = probs(x0, rho, tax); if (X !== x0) real();
    // never so many folds that a 3-bet with any two hands wins by itself
    const post = t === "BB" ? 1 : t === "SB" ? 0.5 : 0, lim = (0.97 * (X - post)) / (X - post + osz + dead + post);
    if (sh[0] > lim && !icm && !sq) { let r0 = rho, r1 = rho + 0.8; for (let q = 0; q < 12; q++) { rho = (r0 + r1) / 2; sh = probs(X, rho, tax); if (sh[0] > lim) r0 = rho; else r1 = rho; } real(); }
    worth(X, nIn, N); n = N; probs(X, rho, tax);
    const w = ALL.map(() => null), near = {}, keeps = {}, CW = new Float32Array(N), JR = new Float32Array(N); let cT = 0, tT = 0;
    for (let a = 0; a < N; a++) { if (out[a][0] < 0.005) keeps[S.classes[io[a]]] = 1; const o = out[a].map((v) => (v < 0.03 ? 0 : v)), z = o[0] + o[1] + o[2]; w[io[a]] = { fold: o[0] / z, call: o[1] / z, jam: o[2] / z }; if (Math.max(...o) < 0.9 * z) near[S.classes[io[a]]] = 1; if (a < nIn) JR[io[a]] = J[a]; }
    for (let b = 0; b < it.length; b++) { const j = it[b]; CW[j] = C[b]; cT += C[b] * T[j] * nC[j]; tT += T[j] * nC[j]; }
    return put(fc, key, { w, near, keeps, op, t, X, osz, eff, icm: !!icm, sq: sq || null, O, T, J: JR, C: CW, src: sq ? SRC.SQ : SRC.FACE, fold: 100 * sh[0], jam: 100 * sh[1], call: 100 * (1 - sh[0] - sh[1]), callsJam: (100 * cT) / tT, need: (M - X) / (2 * M + dead) });
  }
  // ---- 3. the opener facing an all-in over the open, nobody else in (chip EV). Two all-in ranges are looked at: the wide one of
  // the all-in-or-fold solve (RS), and a narrow one with the all-in share of published solutions, which can also pay or re-raise
  // small. How many hands pay: just enough that an all-in with any two cards does not win by itself. At 40BB this gives 21-22%
  // of the opening range, as published (Poker Academy: CO 21.7%, BTN 21.0% against 40BB from the SB)
  const PUB = { BB: 0.52, SB: 0.72, IP: 0.42 }; // at 25BB and less: published all-in share / the share of the all-in-or-fold solve
  const jc = new Map(), LOW = ix("72o 83o 94o T4o");
  function overJam(op, t, osz0, eff0, nb) {
    const eff = Math.max(6, Math.min(100, Math.round(eff0))), osz = Math.round(osz0 * 10) / 10, key = [op, t, osz, eff, nb || 0].join("|"); if (jc.has(key)) return jc.get(key);
    const g = t === "BB" || t === "SB" ? t : "IP", O = new Float32Array(N); { const m = nb ? LIVE.open(nb, eff).m : null, R = m ? null : RS.openRange(op, eff); for (let i = 0; i < N; i++) O[i] = m ? wIn(m, S.classes[i]) : R[i]; }
    const sol = RS.solve({ op, o: osz, n: 8, stacks: Array(8).fill(eff) }, null), wide = Float32Array.from(sol.J), narrow = new Float32Array(N);
    if (eff <= 25) { let all = 0; for (const i of ALL) all += wide[i] * nC[i]; let left = all * PUB[g]; for (const i of ALL.slice().sort((a, b) => sol.ev[b] - sol.ev[a])) { if (left <= 0) break; const c = Math.min(1, left / nC[i]); narrow[i] = c; left -= c * nC[i]; } }
    else { const B = open(t, op, 2.3, Math.min(40, eff)); let j = 0; if (B) for (const i of ALL) { narrow[i] = B.w[i].jam; j += narrow[i] * nC[i]; } if (j < 26) for (const i of JAMS.slice(0, 9)) narrow[i] = Math.max(narrow[i], 0.5); }
    const mix = new Float32Array(N); { const a = eff <= 25 ? 0.5 : eff >= 33 ? 0 : (0.5 * (33 - eff)) / 8; for (const i of ALL) mix[i] = a * wide[i] + (1 - a) * narrow[i]; }
    const post = t === "BB" ? 1 : t === "SB" ? 0.5 : 0, dead = t === "BB" ? 1.5 : t === "SB" ? 2 : 2.5, win = osz + 2.5, M = eff, need = (M - osz) / (2 * M + dead), e = ALL.map((i) => S.eqVs(i, mix).eq), ord = ALL.filter((i) => O[i] > 0.01).sort((a, b) => e[b] - e[a]);
    let tot = 0, best = 0; for (const i of ord) { tot += O[i] * nC[i]; if (e[i] >= need) best += O[i] * nC[i]; }
    let share = 0.4; const C = new Float32Array(N);
    for (let k = 0; k < 6; k++) {
      const line = share * tot, band = Math.max(8, 0.12 * line); let cum = 0; C.fill(0);
      for (const i of ord) { const c = O[i] * nC[i], mid = cum + c / 2; cum += c; C[i] = Math.max(0, Math.min(1, (line + band - mid) / (2 * band))); }
      const X = new Float32Array(N); for (const i of ord) X[i] = C[i] * O[i];
      const loss = M - post - (LOW.reduce((a, i) => a + S.eqVs(i, X).eq, 0) / LOW.length) * (2 * M + dead); share = Math.max(0.05, Math.min(1, loss > 0 ? win / (win + loss) : 1));
      if (eff <= 25) share = (share + best / tot) / 2; // short, the price itself decides more hands
    }
    let cut = 1; for (const i of ord) if (C[i] >= 0.5) cut = Math.min(cut, e[i]); // the weakest hand that pays, as equity against the mix
    for (const i of ALL) if (!(O[i] > 0.01)) C[i] = e[i] >= cut ? 1 : 0;
    return put(jc, key, { O, wide, narrow, mix, C, e, cut, share: 100 * share, eff, osz, need });
  }
  // ---- 3b. an all-in over an open that was already paid (a squeeze all-in): the price rule again, shared between the k players who
  // paid or opened and can still answer. R0: the hands this player has here; the all-in range is the all-in part of T3.over
  const qc = new Map();
  function squeezeJam(op, t, osz0, eff0, n, k, nb, me) {
    const eff = Math.max(8, Math.min(100, Math.round(eff0))), osz = Math.round(osz0 * 10) / 10, key = [op, t, osz, eff, n, k, nb || 0, me || ""].join("|"); if (qc.has(key)) return qc.get(key);
    const O = new Float32Array(N); if (me) { const c = open(me, op, osz, Math.max(26, eff)); if (!c) return null; for (let i = 0; i < N; i++) O[i] = c.w[i].call; }
    else { const m = nb ? LIVE.open(nb, eff).m : null, R = m ? null : RS.openRange(op, eff); for (let i = 0; i < N; i++) O[i] = m ? wIn(m, S.classes[i]) : R[i]; }
    // the shorter the stacks, the more hands go all-in: the published share at 40BB is the narrow end, from the same order of hands
    const share0 = lerp([[8, 24], [12, 19], [16, 16], [20, 13.5], [25, 11], [30, 8.5], [40, 6], [60, 3], [100, 2.2]], eff) * ({ EP: 0.55, HJ: 0.75, CO: 1, BTN: 1.25 }[op] || 1) * (t === "BB" ? 1 : 0.85), J = new Float32Array(N);
    { let left = share0 * 13.26; const eqO = S.classes.map((c, i) => S.eqVs(i, RS.openRange(op, Math.max(20, eff))).eq), ord = SQALL.concat(ALL.slice().sort((a, b) => eqO[b] - eqO[a]).filter((i) => !SQALL.includes(i))); if (eff <= 25) for (const i of ix("AA KK QQ AKs")) { J[i] = 0.6; left -= 0.6 * nC[i]; } for (const i of ord) { if (left <= 0) break; const c = Math.min(1 - J[i], left / nC[i]); J[i] += c; left -= c * nC[i]; } }
    const post = t === "BB" ? 1 : t === "SB" ? 0.5 : 0, dead = 1 + (t === "BB" ? 0.5 : t === "SB" ? 1 : 1.5) + n * osz, win = (1 + n) * osz + 2.5, M = eff, need = (M - osz) / (2 * M + dead), e = ALL.map((i) => S.eqVs(i, J).eq), ord = ALL.filter((i) => O[i] > 0.01).sort((a, b) => e[b] - e[a]);
    let tot = 0, best = 0; for (const i of ord) { tot += O[i] * nC[i]; if (e[i] >= need) best += O[i] * nC[i]; }
    let one = 0.3; const C = new Float32Array(N);
    for (let r = 0; r < 6; r++) {
      const line = one * tot, band = Math.max(6, 0.15 * line); let cum = 0; C.fill(0);
      for (const i of ord) { const c = O[i] * nC[i], mid = cum + c / 2; cum += c; C[i] = Math.max(0, Math.min(1, (line + band - mid) / (2 * band))); }
      const Y = new Float32Array(N); for (const i of ord) Y[i] = C[i] * O[i];
      const loss = M - post - (LOW.reduce((a, i) => a + S.eqVs(i, Y).eq, 0) / LOW.length) * (2 * M + dead), all = loss > 0 ? win / (win + loss) : 1; one = Math.max(0.05, 1 - Math.pow(1 - Math.min(0.97, all), 1 / Math.max(1, k)));
      if (eff <= 25) one = (one + Math.min(1, best / tot)) / 2; // short, the price itself decides more hands
    }
    let cut = 1; for (const i of ord) if (C[i] >= 0.5) cut = Math.min(cut, e[i]);
    for (const i of ALL) if (!(O[i] > 0.01)) C[i] = e[i] >= cut ? 1 : 0;
    return put(qc, key, { O, J, C, e, cut, share: 100 * one, eff, osz, need });
  }
  // ---- 4. a first-in all-in deeper than 25BB, k players still to act (this one included). Nobody opens this way in the published
  // solutions, so there is no all-in range to answer: mostly the price rule again, shared between the k players, and partly (less
  // when deeper) the best answer to the all-in range of 25BB
  const gc = new Map();
  function firstJam(k, eff0, post, ante) {
    const eff = Math.max(20, Math.min(400, Math.round(eff0))), key = [k, eff, post, ante ? 1 : 0].join("|"); if (gc.has(key)) return gc.get(key);
    const J = S.rangeOf((j) => S.inPush(ante, Math.min(8, Math.max(1, k)), j, 25)), e = ALL.map((i) => S.eqVs(i, J).eq), ord = ALL.slice().sort((a, b) => e[b] - e[a]), win = ante ? 2.5 : 1.5, need = (eff - post) / (2 * eff + win - post), C = new Float32Array(N);
    let one = 0.1, best = 0; for (const i of ALL) if (e[i] >= need + 0.01) best += nC[i] / 1326;
    for (let r = 0; r < 6; r++) {
      const line = one * 1326, band = Math.max(5, 0.1 * line); let cum = 0; C.fill(0);
      for (const i of ord) { const mid = cum + nC[i] / 2; cum += nC[i]; C[i] = Math.max(0, Math.min(1, (line + band - mid) / (2 * band))); }
      const loss = eff - (LOW.reduce((a, i) => a + S.eqVs(i, C).eq, 0) / LOW.length) * (2 * eff + win - post), all = loss > 0 ? win / (win + loss) : 1; one = Math.max(0.012, 1 - Math.pow(1 - Math.min(0.95, all), 1 / Math.max(1, k)));
    }
    { const v = eff <= 40 ? 0.33 : Math.max(0.15, 0.33 - (0.18 * (eff - 40)) / 60); one = (1 - v) * one + v * Math.max(one, best); }
    let cut = 1, got = 0; for (const i of ord) { if (got + nC[i] / 2 > one * 1326) break; got += nC[i]; cut = e[i]; }
    return put(gc, key, { e, J, cut, need, one: 100 * one });
  }
  // how the opener re-raises a 3-bet: the share of small 4-bets. Published (GTO Preflop, 8-max with an ante): all of them are
  // all-in at 20-40BB, 59.6% at 50BB and 13.9% at 100BB; Simple GTO also has only all-ins from 40BB down. The same for every hand, so the size says nothing about the hand
  const small4 = (eff) => lerp([[42, 0], [50, 0.4], [60, 0.55], [80, 0.75], [100, 0.86], [150, 0.95]], eff);
  return { open, over, face, overJam, squeezeJam, firstJam, small4, VS, AI, TG, SQ, KEEP, SRC };
})();
OPRO.t3 = T3;
/* the grade of a decision against the shares of a range table, one rule for the coach, the practice library and the lab.
   w = the share of each action with this hand (agg = a raise or a small re-raise), k = the action taken.
   way: the hand goes on either way (pays or re-raises); the split between the two is an approximation, so an inaccuracy at most.
   split: the published solutions disagree about folding this hand, so a fold is fine.
   over: an all-in where solutions rarely (1) or almost never (2) go all-in */
function rangeGrade(R) {
  const w = R.w, k = R.k, mine = w[k] || 0, jam = w.jam || 0, top = k === "fold" ? w.agg + w.call + jam : k === "jam" ? Math.max(w.fold, w.agg + w.call, jam) : Math.max(w.agg, w.call, w.fold);
  if (mine >= 0.25 || R.split) return "good";
  if (R.over) return R.over > 1 || w.fold >= 0.85 ? "mistake" : "inaccuracy";
  return mine > 0.05 || top < 0.85 || R.way ? "inaccuracy" : "mistake";
}
// the same rule for a drill: w = { fold, call, raise, jam }, ch = the answer. deep: the depth, where an all-in over an open is rare
function drillGrade(w, ch, best, o) {
  if (ch === best) return "best";
  const c = o || {}, x = { agg: w.raise || 0, call: w.call || 0, fold: w.fold || 0, jam: w.jam || 0 }, k = ch === "raise" ? "agg" : ch;
  return { good: "good", inaccuracy: "inacc", mistake: "mistake" }[rangeGrade({ w: x, k, way: (k === "call" || k === "agg") && x.fold <= 0.15, split: k === "fold" && !!c.split && x.fold < 0.25, over: k === "jam" && c.deep && x.jam < 0.05 ? (c.deep >= 60 ? 2 : 1) : 0 })];
}
// cash at 100BB: the published solutions are far apart on the opener's answer to a 3-bet (the CO folds between 27% and 64% of its
// opens to the BTN), so a fold is wrong only with the hands that go on in all of them
const cashSplit = (cat, k) => !/^(AA|KK|QQ|JJ|AKs|AKo|AQs)$/.test(k) && !(["CO", "BTN", "SB"].includes(cat) && /^(TT|AJs|KQs)$/.test(k));
/* @engine:end */
function roll(w) { return w >= 1 || Math.random() < w; }
// how many players could still act when this raise was made (for a first-in open: the players behind the opener)
function leftAfter(acts, a) { const dealt = G.p.filter((x) => x.hole && x.hole.length === 2).length; return Math.max(1, dealt - 1 - acts.slice(0, Math.max(0, acts.indexOf(a))).filter((x) => x.t === "fold").length); }
// an open that somebody paid before the next raise, and nobody limped before it: { paid: [seats] }, or null
function paidOpen(acts) {
  const rs = acts.filter((a) => a.t === "raise" || a.t === "bet"); if (!rs.length) return null;
  const a = acts.indexOf(rs[0]), b = rs[1] ? acts.indexOf(rs[1]) : acts.length;
  if (acts.slice(0, a).some((x) => x.t === "call")) return null;
  const paid = acts.slice(a + 1, b).filter((x) => x.t === "call").map((x) => x.i);
  return paid.length ? { paid } : null;
}
// one opponent is all-in and nobody else counts: the equity a call needs, in chips and, when the game pays by places, in prize money
function allInNeed(seat, j) {
  const q = G.p[seat], o = G.p[j], c = Math.min(callAmt(seat), q.stack), over = Math.max(0, o.bet - (q.bet + q.stack)), win = Math.max(1e-9, G.pot - over + c), chip = c / win, st = ICM.structure();
  if (!st) return { chip, need: chip, c, win, icm: null };
  const r = G.p.map((x) => Math.max(0, x.stack || 0)), T = G.p.map((x) => Math.max(0, startTotal(x)));
  const U = (me, him) => { const f = r.slice(); f[seat] = me; f[j] = him; return ICM.eqAt(T, f, st.prizes)[seat]; };
  const F = U(r[seat], r[j] + G.pot), Wn = U(r[seat] + G.pot - over, r[j] + over), L = U(r[seat] - c, r[j] + G.pot + c);
  return { chip, need: Wn - L > 1e-9 ? Math.max(0, Math.min(1, (F - L) / (Wn - L))) : 1, c, win, icm: st };
}
// deepSpot: the solver-style recommendation for a deep preflop spot, as weights.
// { spot, agg (raise/jam weight), call (weight), aggAct() -> engine action, aggName, sizeTxt } or null
function deepSpot(seat) {
  const q = G.p[seat], bb = G.bb;
  if (!q || !q.hole || q.hole.length !== 2 || G.street !== "PREFLOP") return null;
  const acts = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "PREFLOP");
  const live = G.p.map((p, i) => i).filter((i) => !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  const others = live.filter((i) => i !== seat);
  if (!others.length) return null;
  const tot = (x) => x.stack + x.bet;
  const effBB = Math.min(tot(q), Math.max(...others.map((i) => tot(G.p[i])))) / bb;
  // 8-25BB: the BB with an ante (the BB-defence model and the BB after an SB limp), and first in with an ante above 18BB
  // (the solver opening tables: LIVE, and SBM for the SB). Everything else short is push/fold
  // and the SB after its own limp, facing one raise (the SB-after-limp model), and from 16BB the opener facing a 3-bet (T3.face)
  const firstIn = !acts.some((a) => a.t !== "fold"), shortOpen = firstIn && anteOn() && effBB > 18 && GTO.pos(seat).cat !== "BB";
  const cl = acts.filter((a) => a.t === "call"), limpIso = GTO.pos(seat).cat === "SB" && anteOn() && effBB >= 12 && cl.length === 1 && cl[0].i === seat && acts.filter((a) => a.t === "raise" || a.t === "bet").length === 1;
  const rs = acts.filter((a) => a.t === "raise" || a.t === "bet");
  const cash = typeof isCashMode === "function" && isCashMode(), alone = anteOn() && !cash && others.length === 1 && !cl.length && effBB >= 16;
  const opVs3 = alone && rs.length === 2 && rs[0].i === seat && rs[1].i !== seat && !["SB", "BB"].includes(GTO.pos(seat).cat);
  const thVs4 = alone && rs.length === 3 && rs[1].i === seat && rs[0].i === rs[2].i;
  // tournaments with an ante, an open that one or more players paid (nobody limped before it): the next seat to act (sqOpen); the
  // opener or a player who paid, facing a re-raise after that (sqFace); and the re-raiser facing one more raise (sqVs4)
  const PO = paidOpen(acts), isIn = (i) => PO && (rs[0].i === i || PO.paid.includes(i)), sqOk = !!PO && anteOn() && !cash && effBB >= 16 && !["SB", "BB"].includes(GTO.pos(rs[0].i).cat);
  const sqOpen = sqOk && rs.length === 1 && !isIn(seat), sqFace = sqOk && rs.length === 2 && isIn(seat) && !isIn(rs[1].i), sqVs4 = sqOk && rs.length === 3 && rs[1].i === seat && isIn(rs[2].i) && others.length === 1;
  if (effBB <= 8 || (effBB <= 25 && !(GTO.pos(seat).cat === "BB" && anteOn()) && !shortOpen && !limpIso && !opVs3 && !thVs4 && !sqOpen && !sqFace && !sqVs4)) return null;
  const pos = GTO.pos(seat), cat = pos.cat, m = pos.m;
  const k = DR.key(q.hole[0][0], q.hole[1][0], q.hole[0][1] === q.hole[1][1]);
  const raises = acts.filter((a) => a.t === "raise" || a.t === "bet");
  const calls = acts.filter((a) => a.t === "call");
  const deep = effBB >= 150, mid = effBB < 60;
  // cash 6-max (no ante): the solver-based cash tables, 2.5BB opens, SB 3BB, 3-bets IP 3x / OOP 3.5x
  const CS = typeof isCashMode === "function" && isCashMode() && !anteOn(), TB = CS ? DR.CASH : DR;
  const catOf = (i) => (G._opPos && G._opPos.hand === G.hand && G._opPos.map[i]) || GTO.pos(i).cat;
  const ord = { EP: 0, HJ: 1, CO: 2, BTN: 3, SB: 4, BB: 5 };
  const ipVs = (i) => { const a = catOf(i); if (cat === "BB") return a === "SB"; if (cat === "SB") return false; if (a === "SB" || a === "BB") return true; return ord[cat] > ord[a]; };
  const R = (t) => GTO.raiseTo(seat, t);
  const jamOr = (t, frac) => (t >= (q.bet + q.stack) * (frac || 0.4) ? { type: "jam" } : R(t));
  const xb = (t) => (t / bb).toFixed(1).replace(/\.0$/, "") + "BB";
  const base = { k, cat, effBB };
  if (!raises.length) {
    // the BB after an SB limp (nobody else in): raise or check, by the BB-vs-limp model
    if (cat === "BB" && anteOn() && !CS && calls.length === 1 && catOf(calls[0].i) === "SB" && effBB >= 15) {
      const L = BVL.weights(effBB), x = L.w[S.idxOf[k]], sz = effBB <= 25 ? 3 : effBB <= 50 ? 3.25 : 3.5;
      return Object.assign(base, { spot: "vsLimp", agg: x, call: 1 - x, bvl: L, aggAct: () => R(bb * sz), aggName: "רייז", sizeTxt: xb(bb * sz) });
    }
    if (calls.length || cat === "BB") return null;
    if (anteOn() && !CS && cat === "SB" && effBB > 18 && effBB <= 100) {
      const Z = SBM.mix(effBB), x = Z.m[k], agg = Math.min(1, x.raise + x.jam);
      return Object.assign(base, { spot: "open", agg, call: x.call, sbm: Z, aggAct: () => (Math.random() < (agg ? x.jam / agg : 0) ? { type: "jam" } : R(bb * Z.size)), aggName: x.jam > x.raise ? "אול-אין" : "רייז", sizeTxt: xb(bb * Z.size) });
    }
    if (anteOn() && !CS && effBB <= 100 && cat !== "SB") {
      let nb = 0; for (let g = 1; g < G.n; g++) { const x = G.p[(seat + g) % G.n]; if (x && !x.fold && x.hole && x.hole.length === 2) nb++; }
      const L = LIVE.open(nb, effBB), sz = effBB < 60 ? 2 : cat === "BTN" ? 2.2 : 2.3;
      return Object.assign(base, { spot: "open", agg: wIn(L.m, k), call: 0, live: L, near: !!L.near[k], aggAct: () => R(bb * sz), aggName: "רייז", sizeTxt: xb(bb * sz) });
    }
    let tab = TB.RFI[cat] || DR.RFI.EP;
    if (cat === "EP" && m >= 8) {
      let n = 0, s = seat; for (let g = 0; g < 12; g++) { s = (s + 1) % G.n; if (!G.p[s].fold && G.p[s].hole && G.p[s].hole.length === 2) { n++; if (catOf(s) === "HJ") break; } }
      if (n > 1) tab = DR.RFI.EP9;
    }
    let w = wIn(tab, k);
    if (anteOn()) w = Math.max(w, wIn(DR.RFIA[tab === DR.RFI.EP9 ? "EP9" : cat] || DR.RFIA.EP, k));
    if (mid && /^([2-6])\1$|^[2-6][2-6]s$/.test(k)) w *= 0.7;
    if (deep && !w && /^(\w)(\w)s$/.test(k) && Math.abs(DR_R.indexOf(k[0]) - DR_R.indexOf(k[1])) <= 2 && cat !== "EP") w = 0.35;
    const ante = anteOn();
    const mult = CS ? (cat === "SB" ? 3 : 2.5) : cat === "SB" ? (ante ? 2.5 : 3) : ante ? (effBB < 60 ? 2 : effBB < 150 ? (cat === "BTN" ? 2.2 : 2.3) : 2.5) : mid ? 2.2 : deep ? (cat === "BTN" ? 2.5 : 3) : (cat === "BTN" ? 2.3 : 2.5);
    // SB with antes: raise the top, limp a wide middle
    let limp = 0; if (cat === "SB" && ante && w < 0.9) { const l = wIn(DR.SBL, k); if (l) { limp = Math.min(1 - w, l); } }
    return Object.assign(base, { spot: "open", agg: w, call: limp, aggAct: () => R(bb * mult), aggName: "רייז", sizeTxt: xb(bb * mult) });
  }
  const nR = raises.length, lastR = raises[nR - 1], opener = raises[0].i;
  const myRaises = raises.filter((a) => a.i === seat).length;
  if (G.p[lastR.i].allin) return null;
  if (nR === 1 && !myRaises && cat === "SB" && anteOn() && !CS && calls.length === 1 && calls[0].i === seat && catOf(lastR.i) === "BB" && effBB >= 12) {
    const P0 = Math.max(bb, G.pot - (G.maxBet - bb)), X = Math.max(bb / 2, G.maxBet - bb), I = SBI.weights(effBB, P0 / (P0 + X)), x = I.w[S.idxOf[k]], t = G.maxBet * 3;
    const P = (v) => Math.round(v) + "%";
    const freq = `ה-SB כאן ממשיך בערך ${P(I.cont)} מהידיים שעשה איתן לימפ: ${effBB <= 30 ? "אול-אין" : "רייז"} ${P(I.agg)}, משלם ${P(I.call)}, ופולד ${P(I.fold)}.`;
    return Object.assign(base, { spot: "vsIso", agg: x.agg, call: x.call, sbi: I, near: true, freq, aggAct: () => (effBB <= 30 ? { type: "jam" } : jamOr(t, 0.4)), aggName: effBB <= 30 ? "אול-אין" : "רייז", sizeTxt: effBB <= 30 ? "" : xb(t) });
  }
  if (effBB <= 25 && !(nR === 1 && !myRaises && !calls.length) && !opVs3 && !thVs4 && !sqOpen && !sqFace && !sqVs4) return null;
  // an open that was already paid: fewer hands go on, and more of the re-raises are all-in (T3.over)
  if (sqOpen && effBB < 150) {
    const icm = ICM.on(), n = PO.paid.length, B = T3.over(cat, catOf(opener), G.maxBet / bb, effBB, n, icm), x = B && B.w[S.idxOf[k]];
    if (x) {
      const at = (tab) => { for (let j = 1; j < tab.length; j++) if (effBB <= tab[j][0]) { const [a, u] = tab[j - 1], [b, v] = tab[j]; return u + (v - u) * Math.max(0, (effBB - a) / (b - a)); } return tab[tab.length - 1][1]; };
      const t = G.maxBet * ((cat === "BB" || cat === "SB" ? at([[25, 3.5], [40, 4.25], [80, 5.3], [100, 5.45]]) : at([[25, 3.2], [40, 3.7], [80, 4.2]])) + (n - 1));
      const P = (v) => Math.round(v * 100) + "%", agg = Math.min(1, x.raise + x.jam), allin = x.jam >= x.raise;
      const mixTxt = [[x.jam, "אול-אין"], [x.raise, "3-bet ל-" + xb(t)], [x.call, "משלם"], [x.fold, "פולד"]].filter((a) => a[0] > 0.005).map((a) => a[1] + " " + P(a[0])).join(" · ");
      const freq = `כשמישהו כבר שילם על הפתיחה, מ-${seatName(seat)} מקפלים כאן בערך ${Math.round(B.fold)}% מהידיים, משלמים עם ${Math.round(B.call)}%, ו-3-bet עם ${Math.round(B.raise + B.jam)}%${B.jam > 0.5 ? ` (מתוכם ${Math.round(B.jam)}% אול-אין)` : ""}.`;
      return Object.assign(base, { spot: "vsOpen", agg, call: x.call, t3: B, over: n, near: !!B.near[k] || icm, edge: !!B.edge[k] || icm, jamW: x.jam, mixTxt, freq, aggAct: () => (Math.random() < (agg ? x.jam / agg : 0) ? { type: "jam" } : jamOr(t, 0.42)), aggName: allin ? "אול-אין" : "3-bet", sizeTxt: allin ? "" : xb(t) });
    }
  }
  // the opener, or a player who paid for the open, facing a re-raise after that (T3.face with sq). When somebody already went on
  // against the re-raise, half as many hands go on
  if (sqFace && effBB < 150) {
    const mine = raises[0].i === seat, three = raises[1].i, icm = ICM.on(), F = T3.face(catOf(opener), catOf(three), G.maxBet / bb, raises[0].to / bb, effBB, mine ? leftAfter(acts, raises[0]) : 0, icm, { n: PO.paid.length, me: mine ? "" : cat }), x = F && F.w[S.idxOf[k]];
    if (x) {
      const more = acts.slice(acts.indexOf(raises[1]) + 1).some((a) => a.t !== "fold"), h = more && !/^(AA|KK)$/.test(k) ? 0.5 : 1, agg = x.jam * h, call = x.call * h, fold = 1 - agg - call;
      const t = G.maxBet * (ipVs(three) ? 2.2 : 2.5), s4 = t < (q.bet + q.stack) * 0.45 ? T3.small4(effBB) : 0, P = (v) => Math.round(v * 100) + "%", an = s4 >= 0.5 ? "4-bet" : "אול-אין";
      const mixTxt = [[agg, s4 >= 0.5 ? "4-bet ל-" + xb(t) + " או אול-אין" : s4 > 0 ? "אול-אין או 4-bet ל-" + xb(t) : an], [call, "משלם"], [fold, "פולד"]].filter((a) => a[0] > 0.005).map((a) => a[1] + " " + P(a[0])).join(" · ");
      const freq = `מתוך הידיים ש${mine ? "פתחת" : "שילמת איתן"} מקפלים כאן בערך ${Math.round(F.fold)}%, משלמים עם ${Math.round(F.call)}%, ו${s4 > 0 ? "רייז נוסף" : "אול-אין"} עם ${Math.round(F.jam)}%${more ? ", וכשעוד שחקן כבר המשיך - פחות" : ""}.`;
      return Object.assign(base, { spot: mine ? "vs3bet" : "vsSqueeze", agg, call, face: F, near: true, edge: !(x.fold < 0.005 && (h === 1 || F.keeps[k])), mixTxt, freq, aggAct: () => (Math.random() < s4 ? R(t) : { type: "jam" }), aggName: an, sizeTxt: s4 >= 0.5 ? xb(t) : "" });
    }
  }
  if (nR === 1 && !myRaises) {
    if (calls.length > 1) return null;
    const oc = catOf(opener);
    const grp = oc === "EP" ? "EP" : oc === "HJ" ? "HJ" : oc === "CO" ? "CO" : oc === "BTN" ? "BTN" : "SB";
    const tk = cat === "BB" ? "BB:" + grp : cat === "SB" ? "SB:" + (grp === "SB" ? "BTN" : grp) : "IP:" + (grp === "SB" ? "BTN" : grp);
    const T = TB.VS[tk] || DR.VS["IP:CO"];
    const openX = G.maxBet / bb;
    // BB with an ante vs one open: frequencies anchored to solver results, by opener, open size and depth
    // and the SB vs a BTN open, and the BB vs an SB open, where the published results reach (26-60BB / 30-60BB)
    const bvb = grp === "SB" ? effBB >= 26 && effBB <= 100 : true, icm = ICM.on();
    // every seat facing one open in a tournament with an ante: the BB (and the SB vs the BTN) from the blind defence model, the
    // other seats above 25BB from T3.open. The re-raise is small or all-in in the published shares, and AA goes both ways, so the size
    // does not tell the hand. Usual sizes: 2.6x (26BB) to 3x (40BB) in position, 3x to 3.5x from the SB, 3.5x to 4x from the BB
    const blind = (cat === "BB" && bvb) || (cat === "SB" && grp === "BTN" && effBB > 25 && effBB <= 100);
    if ((blind || (cat !== "BB" && effBB > 25 && effBB < 150)) && anteOn() && !CS && !calls.length) {
      const B = blind ? BBD.weights(grp, openX, effBB, cat, icm) : T3.open(cat, grp, openX, effBB, icm), x = B && B.w[S.idxOf[k]];
      if (x) {
        const at = (a, b) => a + (b - a) * Math.max(0, Math.min(1, (effBB - 28) / 12));
        const t = G.maxBet * (effBB <= 25 ? 2.75 : grp === "SB" ? 3 : cat === "SB" ? (effBB > 60 ? 4 : at(3, 3.5)) : cat === "BB" ? at(3.5, 4) : at(2.6, 3)), rn = effBB <= 25 ? "רייז" : "3-bet";
        const P = (v) => Math.round(v * 100) + "%", agg = Math.min(1, x.raise + x.jam), allin = x.jam >= x.raise;
        const mixTxt = [[x.jam, "אול-אין"], [x.raise, rn + " ל-" + xb(t)], [x.call, "משלם"], [x.fold, "פולד"]].filter((a) => a[0] > 0.005).map((a) => a[1] + " " + P(a[0])).join(" · ");
        const freq = blind ? `ה-${cat} כאן מקפל בערך ${Math.round(B.fold)}%, משלם ${Math.round(B.call)}%${B.raise > 0.5 ? `, ${rn} ${Math.round(B.raise)}%` : ""}${B.jam > 0.5 ? `, אול-אין ${Math.round(B.jam)}%` : ""}.`
          : `מ-${seatName(seat)} מקפלים כאן בערך ${Math.round(B.fold)}% מהידיים, משלמים עם ${Math.round(B.call)}%, ו-3-bet עם ${Math.round(B.raise + B.jam)}%${B.jam > 0.5 ? ` (מתוכם ${Math.round(B.jam)}% אול-אין)` : ""}.`;
        return Object.assign(base, { spot: "vsOpen", agg, call: x.call, bbd: blind ? B : null, t3: blind ? null : B, near: !!B.near[k] || icm, edge: !!B.edge[k] || icm, jamW: x.jam, mixTxt, freq, aggAct: () => (Math.random() < (agg ? x.jam / agg : 0) ? { type: "jam" } : effBB <= 25 ? R(t) : jamOr(t, 0.42)), aggName: allin ? "אול-אין" : rn, sizeTxt: allin ? "" : xb(t) });
      }
    }
    if (effBB <= 25) return null;
    let w3 = wIn(T[0], k), wc = wIn(T[1], k);
    if (cat === "BB" && anteOn() && openX <= 2.6 && !calls.length) wc = Math.max(wc, wIn(DR.BBA[["EP", "HJ"].includes(grp) ? "early" : "late"], k) * (openX <= 2.2 ? 1 : 0.8));
    if (calls.length === 1) { if (w3 < 1) w3 *= 0.5; wc *= 0.8; }
    if (CS && cat === "BB" && !calls.length && grp !== "SB") {
      // cash: the BB defends by the price - vs a 2BB open about 60%, vs 2.5BB about 45%, vs 3BB+ less
      if (openX <= 2.2) wc = Math.max(wc, wIn(DR.BBA[["EP", "HJ"].includes(grp) ? "early" : "late"], k) * (["EP", "HJ"].includes(grp) ? 0.75 : 0.55));
      else if (openX >= 2.8 && openX <= 3.2) wc *= 0.75;
    }
    if (openX > 3.2) wc *= Math.max(0.35, 3 / openX);
    if (mid) { if (/^(22|33|44|55)$/.test(k)) wc *= 0.5; if (/^[2-7][2-7]s$/.test(k)) wc *= 0.6; }
    if (deep) { if ((/^(22|33|44|55|66)$/.test(k) || /^(\w)(\w)s$/.test(k)) && wc > 0) wc = Math.min(1, wc + 0.3); if (/o$/.test(k)) wc *= 0.8; }
    wc = Math.min(wc, 1 - Math.min(1, w3));
    let mult = ipVs(opener) ? 3 : (cat === "BB" && grp === "SB" ? 3 : CS ? 3.5 : 4);
    if (deep) mult += 0.5;
    const t = G.maxBet * mult + calls.length * G.maxBet;
    // below 60BB half of the re-raises are all-in, whatever the hand; AA and KK always go small
    return Object.assign(base, { spot: "vsOpen", agg: w3, call: wc, aggAct: () => (mid && !/^(AA|KK)$/.test(k) && Math.random() < 0.5 ? { type: "jam" } : jamOr(t, 0.4)), aggName: "3-bet", sizeTxt: xb(t) });
  }
  const iOpened = raises[0].i === seat;
  if (nR === 2 && iOpened && myRaises === 1) {
    const three = raises[1].i, ip = ipVs(three);
    // tournaments with an ante, nobody else in the hand: the shares of published solutions at this depth, from this seat (T3.face)
    if (opVs3 && effBB < 150) {
      const icm = ICM.on(), F = T3.face(cat, catOf(three), G.maxBet / bb, raises[0].to / bb, effBB, leftAfter(acts, raises[0]), icm), x = F && F.w[S.idxOf[k]];
      if (x) {
        const t = G.maxBet * (ip ? 2.2 : 2.5), s4 = t < (q.bet + q.stack) * 0.45 ? T3.small4(effBB) : 0, P = (v) => Math.round(v * 100) + "%";
        const an = s4 >= 0.5 ? "4-bet" : "אול-אין", mixTxt = [[x.jam, s4 >= 0.5 ? "4-bet ל-" + xb(t) + " או אול-אין" : s4 > 0 ? "אול-אין או 4-bet ל-" + xb(t) : an], [x.call, "משלם"], [x.fold, "פולד"]].filter((a) => a[0] > 0.005).map((a) => a[1] + " " + P(a[0])).join(" · ");
        const freq = `מתוך הידיים שפתחת מקפלים כאן בערך ${Math.round(F.fold)}%, משלמים עם ${Math.round(F.call)}%, ו${s4 > 0 ? "רייז נוסף" : "אול-אין"} עם ${Math.round(F.jam)}%.`;
        return Object.assign(base, { spot: "vs3bet", agg: x.jam, call: x.call, face: F, near: !!F.near[k] || icm, edge: !F.keeps[k] || icm, mixTxt, freq, aggAct: () => (Math.random() < s4 ? R(t) : { type: "jam" }), aggName: an, sizeTxt: s4 >= 0.5 ? xb(t) : "" });
      }
    }
    const T = DR.F3[ip ? "IP" : "OOP"], tc = catOf(three);
    let wv = wIn(T[0], k), wb = wIn(T[1], k), wc = wIn(T[2], k);
    if (CS) {
      // cash: the base bot defends a 3-bet like the solver (folds ~25-35%, 4-bets 10-15%); the pool (live bots) folds ~50%, ~60-65% from the BTN, and does not 4-bet bluff
      const pool = liveOn();
      if (pool) { wb = 0; } else if (["CO", "BTN", "SB"].includes(cat)) wb = Math.max(wb, wIn(DR.CASH.F3B, k));
      (DR.CASH.F3K[pool ? "pool" : "base"][cat] || []).forEach(([t, f]) => { wc = Math.max(wc, wIn(DR.RFI[t], k) * f); });
    } else if (["SB", "BB", "BTN"].includes(tc) || ["BTN", "CO", "SB"].includes(cat)) { wc = Math.max(wc, wIn(DR.F3wide, k)); if (/^(JJ|AQs)$/.test(k)) wv = Math.max(wv, 0.4); }
    if (G.maxBet / Math.max(bb, raises[0].to) > 4.5) wc *= 0.7;
    if (mid) wc *= /^([2-6])\1$|[2-8]s$/.test(k) ? 0.5 : 0.9;
    if (deep) { if (/^(22|33|44|55|66|77)$|^(\w)(\w)s$/.test(k)) wc = Math.min(1, wc + 0.25); if (k === "AKo") { wv = 0.6; wc = 1; } if (k === "QQ") { wv = 0.5; wc = 1; } wb *= 0.5; }
    if (others.length > 1) { wb = 0; wc *= 0.7; }
    const agg = Math.min(1, wv + wb);
    wc = Math.min(wc, 1 - agg);
    const t = G.maxBet * (ip ? 2.2 : 2.5), shove = mid || t >= (q.bet + q.stack) * 0.4;
    const split = CS && cashSplit(cat, k);
    return Object.assign(base, { spot: "vs3bet", split, agg, call: wc, valueShare: agg ? wv / agg : 0, aggAct: () => (shove ? (Math.random() < (agg ? wv / agg : 0) ? { type: "jam" } : { type: c0(seat) }) : R(t)), aggName: shove ? "אול-אין" : "4-bet", sizeTxt: shove ? "" : xb(t) });
  }
  if ((thVs4 || sqVs4) && effBB < 75) {
    const F = T3.face(catOf(opener), cat, raises[1].to / bb, raises[0].to / bb, effBB, leftAfter(acts, raises[0]), ICM.on(), sqVs4 ? { n: PO.paid.length, me: raises[2].i === opener ? "" : catOf(raises[2].i) } : null);
    if (F) {
      // after calling the rest goes in anyway, so the whole stack is priced now
      const left = Math.min(q.stack, G.p[lastR.i].stack + G.maxBet - q.bet), need = left / (G.pot + left + Math.max(0, left - callAmt(seat))), p = soft(S.eqVs(S.idxOf[k], F.J).eq, need, 0.02);
      return Object.assign(base, { spot: "vs4bet", agg: 0.7 * p, call: 0.3 * p, near: true, aggAct: () => ({ type: "jam" }), aggName: "אול-אין", sizeTxt: "" });
    }
  }
  if (nR === 3 && myRaises === 1 && raises[1].i === seat) {
    const ip = ipVs(lastR.i), T = DR.F4[ip ? "IP" : "OOP"];
    let w5 = wIn(T[0], k), wc = wIn(T[1], k);
    const ratio = G.maxBet / Math.max(bb, raises[1].to), c = callAmt(seat), potOdds = c / (G.pot + c);
    if (effBB >= 120) {
      w5 = /^(AA|KK)$/.test(k) ? 1 : k === "AKs" ? 0.5 : 0;
      if (ratio <= 3.2) wc = Math.max(wc, wIn(DR.F4deep[ip ? "IP" : "OOP"], k) * (ip ? 1 : 0.8));
      if (effBB >= 250 && ip && ratio <= 3.2 && /s$/.test(k) && wIn(DR.VS["BB:SB"][0], k)) wc = Math.max(wc, 0.6);
      if (/^(QQ|AKo|AKs)$/.test(k)) wc = 1;
    }
    if (potOdds > 0.38) wc *= 0.7;
    wc = Math.min(wc, 1 - w5);
    const t = G.maxBet * 2.2, shove = effBB <= 150 || t >= (q.bet + q.stack) * 0.35;
    return Object.assign(base, { spot: "vs4bet", agg: w5, call: wc, aggAct: () => (shove ? { type: "jam" } : R(t)), aggName: shove ? "אול-אין" : "5-bet", sizeTxt: shove ? "" : xb(t) });
  }
  if (myRaises >= 1 && nR >= 4) {
    let w = wIn(DR.F5, k); if (effBB > 200) w = /^(AA|KK)$/.test(k) ? 1 : 0;
    const jam = k === "AA" || effBB <= 150;
    return Object.assign(base, { spot: "vs5bet", agg: jam ? w : 0, call: jam ? 0 : w, aggAct: () => ({ type: "jam" }), aggName: "אול-אין", sizeTxt: "" });
  }
  if (!myRaises && nR >= 2) {
    let w4 = wIn(DR.C4[0], k), wc = wIn(DR.C4[1], k);
    if (nR >= 3) { w4 = /^(AA|KK)$/.test(k) ? 1 : 0; wc = 0; }
    if (deep && nR === 2 && ipVs(lastR.i)) wc = Math.max(wc, /^(TT|99|AQs|KQs)$/.test(k) ? 0.5 : 0);
    wc = Math.min(wc, 1 - w4);
    return Object.assign(base, { spot: "cold", agg: w4, call: wc, aggAct: () => (effBB <= 120 ? { type: "jam" } : R(G.maxBet * 2.3)), aggName: effBB <= 120 ? "אול-אין" : "4-bet", sizeTxt: "" });
  }
  return null;
}
const DR_R = "23456789TJQKA";
// the share of the time a hand goes on when it has equity e and needs `need`: close hands do both
function soft(e, need, width) { return 1 / (1 + Math.exp(-Math.max(-60, Math.min(60, (e - need) / (width || 0.012))))); }
function c0(seat) { return callAmt(seat) > 0 ? "fold" : "call"; }
// bots facing one all-in with nobody else in the hand. How many hands pay comes from the price rule or from the model's ranges;
// near the money the same hand needs the extra equity of prize money (allInNeed). First-in all-ins of 25BB and less stay with
// Nash (nashPre), and near the money up to 40BB with the prize-money solve (icmBot).
function jamCall(seat) {
  const q = G.p[seat]; if (!q || !q.hole || q.hole.length !== 2 || G.street !== "PREFLOP") return null;
  const acts = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "PREFLOP");
  const raises = acts.filter((a) => a.t === "raise" || a.t === "bet"), calls = acts.filter((a) => a.t === "call");
  if (!raises.length) return null;
  const j = raises[raises.length - 1].i; if (j === seat || !G.p[j].allin) return null;
  const bb = G.bb, catOf = (i) => (G._opPos && G._opPos.hand === G.hand && G._opPos.map[i]) || GTO.pos(i).cat;
  const cash = typeof isCashMode === "function" && isCashMode(), ante = anteOn();
  const eff = Math.min(startTotal(q), startTotal(G.p[j])) / bb, idx = S.idxOf[S.key(q.hole[0], q.hole[1])], cat = catOf(seat);
  const go = (p) => ({ type: Math.random() < p ? "call" : "fold" });
  // the first player in went all-in with more than 25BB, and nobody has paid yet
  if (raises.length === 1 && !calls.length && !acts.some((a) => a.i === seat && a.t !== "fold")) {
    if (eff <= 25) { // the strong and the live bots use Nash here (nashPre); the basic one used a hand chart that is too loose above 16BB
      if (proOn() || eff <= 16) return null;
      const r = S.evCall(idx, leftAfter(acts, raises[0]), eff, ante, cat === "BB" ? 1 : cat === "SB" ? 0.5 : 0); return go(r.ev > r.fold ? 1 : 0);
    }
    const F = T3.firstJam(leftAfter(acts, raises[0]), eff, cat === "BB" ? 1 : cat === "SB" ? 0.5 : 0, ante), D = allInNeed(seat, j);
    return go(soft(F.e[idx], F.cut + D.need - F.need, 0.006));
  }
  const live = G.p.map((x, i) => i).filter((i) => !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  // an all-in over an open that was already paid: the opener and the players who paid share the price of the all-in
  const PO = !cash && ante ? paidOpen(acts) : null, inIt = (i) => PO && (raises[0].i === i || PO.paid.includes(i));
  if (PO && raises.length === 2 && inIt(seat) && !inIt(j) && eff > 8 && !["SB", "BB"].includes(catOf(raises[0].i))) {
    const osz = Math.max(2, Math.round(((raises[0].to || q.bet) / bb) * 10) / 10), mine = raises[0].i === seat, F = T3.squeezeJam(catOf(raises[0].i), catOf(j), osz, eff, PO.paid.length, 1 + PO.paid.length, mine ? leftAfter(acts, raises[0]) : 0, mine ? "" : cat);
    if (F) { const more = acts.slice(acts.indexOf(raises[1]) + 1).some((a) => a.t !== "fold"); return go(soft(F.e[idx], F.cut + (more ? 0.08 : 0) + allInNeed(seat, j).need - F.need)); }
  }
  if (cash || !ante || live.length !== 2 || !live.includes(seat) || !live.includes(j)) return null;
  // the opener, facing an all-in over the open
  if (raises.length === 2 && raises[0].i === seat && !calls.length && eff > 8 && cat !== "BB") {
    const osz = Math.max(2, Math.round(((raises[0].to || q.bet) / bb) * 10) / 10), F = T3.overJam(cat, catOf(j), osz, eff, cat === "SB" ? 0 : leftAfter(acts, raises[0])), D = allInNeed(seat, j);
    return go(soft(F.e[idx], F.cut + D.need - F.need));
  }
  // the SB after its own limp, facing an all-in from the BB: by the price of the all-in
  if (raises.length === 1 && cat === "SB" && calls.length === 1 && calls[0].i === seat && catOf(j) === "BB" && eff >= 12) {
    const P0 = Math.max(bb, G.pot - (G.maxBet - bb)), X = Math.max(bb, G.maxBet - bb), I = SBI.weights(eff, P0 / (P0 + X), true), x = I.w[idx];
    return go(x.call);
  }
  // the 3-bettor, facing the opener's all-in; and the opener after a small 4-bet, facing the 3-bettor's all-in
  const three = raises.length === 3 && raises[1].i === seat && raises[0].i === j, five = raises.length === 4 && raises[0].i === seat && raises[2].i === seat && raises[1].i === j;
  // the same after a call of the open: the all-in can also come from the player who paid
  const sq3 = PO && raises.length === 3 && raises[1].i === seat && inIt(j) && !inIt(seat), sq5 = PO && raises.length === 4 && inIt(seat) && raises[2].i === seat && raises[1].i === j;
  if ((((three || five) && !calls.length) || sq3 || sq5) && eff >= 16) {
    const who = sq3 ? j : seat, sq = PO ? { n: PO.paid.length, me: who === raises[0].i ? "" : catOf(who) } : null;
    const F = T3.face(catOf(raises[0].i), catOf(raises[1].i), raises[1].to / bb, raises[0].to / bb, eff, sq && sq.me ? 0 : leftAfter(acts, raises[0]), ICM.on(), sq); if (!F) return null;
    let R = F.J; if (five || sq5) { R = new Float32Array(S.N); for (let i = 0; i < S.N; i++) R[i] = F.T[i] * F.C[i]; }
    return go(soft(S.eqVs(idx, R).eq, allInNeed(seat, j).need));
  }
  return null;
}
function deepPre(seat, base) {
  const jc = jamCall(seat); if (jc) { tag("range"); return jc; }
  const s = deepSpot(seat); if (!s) return base;
  const r = Math.random();
  tag("range");
  if (r < s.agg) return s.aggAct();
  if (r < s.agg + s.call) return { type: "call" };
  return { type: c0(seat) };
}
OPRO.deepSpot = deepSpot;
// postflop deep-stack guard: with a deep SPR, one pair does not stack off against raises
function deepPost(seat, d) {
  if (G.street === "PREFLOP" || !d) return d;
  const q = G.p[seat], c = callAmt(seat);
  const live = G.p.filter((x, i) => i !== seat && !x.fold && x.hole && x.hole.length === 2);
  if (!live.length) return d;
  const eff = Math.min(q.stack + q.bet, Math.max(...live.map((x) => x.stack + x.bet)));
  const spr = eff / Math.max(1, G.pot);
  if (spr < 4) return d;
  let made = 0; try { made = GTO.made(q.hole, G.board); } catch (e) { return d; }
  const streetActs = ((G.hs && G.hs.acts) || []).filter((a) => a.st === G.street && (a.t === "raise" || a.t === "bet"));
  // jamming a one-pair hand into a deep stack is a big leak: size down
  if (d.type === "jam" && made < 0.62 && G.maxBet < (q.bet + q.stack) * 0.5) { tag("deep"); const t = G.maxBet + Math.round((G.pot + c) * 0.75); return t < q.bet + q.stack ? GTO.raiseTo(seat, t) : d; }
  // facing a raise / re-raise deep with one pair: call or fold, never re-raise
  if (streetActs.length >= 2 && d.type === "raise" && made < 0.62) { tag("deep"); return { type: "call" }; }
  if (streetActs.length >= 3 && d.type === "call" && made < 0.6 && c > G.pot * 0.25) { tag("deep"); return { type: "fold" }; }
  return d;
}

/* ---- hand reading: narrow each opponent's range from the line they took this hand ---- */
const RD = { key: "", cache: {} };
const RFW = { EP9: 0.13, EP: 0.17, HJ: 0.23, CO: 0.31, BTN: 0.46, SB: 0.40, BB: 0.40 };
function preW(i, p) {
  const acts = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "PREFLOP");
  const mine = acts.filter((a) => a.i === i && a.t !== "fold"), pos = GTO.pos(i).cat;
  const raises = mine.filter((a) => a.t === "raise" || a.t === "bet").length;
  const firstMine = acts.findIndex((a) => a.i === i && a.t !== "fold");
  const raisesBefore = acts.slice(0, firstMine < 0 ? 0 : firstMine).filter((a) => a.t === "raise" || a.t === "bet").length;
  const lastR = [...mine].reverse().find((a) => a.t === "raise" || a.t === "bet");
  if (lastR && lastR.ai && lastR.to / G.bb <= 25) { const w = 0.35 + 0.012 * (lastR.to / G.bb); return p <= w ? 1 : 0.03; } // short jam: wide
  if (raises >= 2 || (raises === 1 && raisesBefore >= 2)) return p <= 0.05 ? 1 : p <= 0.09 ? 0.35 : 0.01; // 4-bet+
  if (raises === 1 && raisesBefore === 1) return p <= 0.09 ? 1 : p <= 0.16 ? 0.4 : p <= 0.3 ? 0.08 : 0.01; // 3-bet (value + some bluffs)
  if (raises === 1) { const w = (RFW[pos] || 0.3) + (anteOn() ? 0.04 : 0); return p <= w ? 1 : p <= w + 0.08 ? 0.3 : 0.02; }
  if (mine.some((a) => a.t === "call")) {
    if (raisesBefore >= 2) return p <= 0.04 ? 0.5 : p <= 0.14 ? 1 : 0.03;        // called a 3-bet
    if (raisesBefore === 1) { const cw = pos === "BB" ? 0.62 : pos === "SB" ? 0.3 : 0.28; return p <= 0.035 ? 0.35 : p <= cw ? 1 : p <= cw + 0.1 ? 0.25 : 0.02; } // called an open
    return p <= 0.06 ? 0.4 : p <= 0.55 ? 1 : 0.35;                                  // limp
  }
  return p <= 0.07 ? 0.35 : 1;                                                       // checked option in BB
}
function postW(i, cb) {
  let w = 1;
  const acts = ((G.hs && G.hs.acts) || []).filter((a) => a.st !== "PREFLOP");
  let st = "", nb = 0;
  for (const a of acts) {
    if (a.st !== st) { st = a.st; nb = 0; }
    if (a.t === "raise" || a.t === "bet") nb++;
    if (a.i !== i) continue;
    const bd = G.board.slice(0, st === "FLOP" ? 3 : st === "TURN" ? 4 : 5);
    const key = st;
    if (!cb[key]) { const h = [cb.a, cb.b]; cb[key] = { sc: GTO.made(h, bd), dr: st === "RIVER" ? 0 : drawStrength(h, bd) }; }
    const { sc, dr } = cb[key];
    if (a.t === "bet" || a.t === "raise") {
      if (nb >= 2) w *= sc >= 0.78 ? 1 : sc >= 0.62 ? 0.55 : sc >= 0.55 ? 0.22 : dr > 0.45 ? 0.35 : 0.05; // raise / re-raise
      else w *= Math.max(GTO.betWeight(sc, st, 0.6), dr > 0.45 ? 0.75 : dr > 0.3 ? 0.45 : 0);
    } else if (a.t === "check") w *= sc >= 0.86 ? 0.4 : sc >= 0.62 ? 0.75 : 1;
    else if (a.t === "call") w *= sc >= 0.9 ? 0.55 : sc >= 0.4 ? 1 : dr > 0.35 ? 0.85 : sc >= 0.26 ? 0.5 : st === "RIVER" ? 0.06 : 0.15;
    if (w < 1e-4) return 0;
  }
  return w;
}
function rangeOf(i, known) {
  const acts = (G.hs && G.hs.acts) || [];
  const k = G.hand + "|" + i + "|" + acts.length + "|" + G.board.length;
  if (RD.key !== G.hand + "") { RD.key = G.hand + ""; RD.cache = {}; }
  let r = RD.cache[k];
  if (!r) {
    const list = [], cum = []; let tot = 0;
    for (const c of GTO.combos) {
      if (known.has(c.a) || known.has(c.b)) continue;
      const cb = { a: c.a, b: c.b };
      const w = preW(i, c.p) * postW(i, cb);
      if (w <= 0) continue; tot += w; list.push(c); cum.push(tot);
    }
    r = RD.cache[k] = { list, cum, tot };
  }
  return r;
}
function sampleR(r, used) {
  for (let t = 0; t < 30; t++) {
    const x = Math.random() * r.tot; let lo = 0, hi = r.cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (r.cum[m] < x) lo = m + 1; else hi = m; }
    const c = r.list[lo]; if (!used.has(c.a) && !used.has(c.b)) return c;
  }
  return null;
}
// equity vs the opponents' read ranges (heads-up only; multiway keeps the engine's own model)
function readEquity(seat, N) {
  const q = G.p[seat], board = G.board;
  const opp = G.p.map((p, i) => i).filter((i) => i !== seat && !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  if (opp.length !== 1 || board.length < 3) return null;
  const known = new Set([...q.hole, ...board]);
  const r = rangeOf(opp[0], known);
  if (!r.list.length || r.tot < 0.5) return null;
  const rest = []; for (const s of "shdc") for (const k of GTO.RK) { const c = k + s; if (!known.has(c)) rest.push(c); }
  const need = 5 - board.length; let win = 0, tot = 0;
  for (let it = 0; it < N; it++) {
    const used = new Set(), cb = sampleR(r, used); if (!cb) continue;
    used.add(cb.a); used.add(cb.b);
    const run = []; while (run.length < need) { const c = rest[(Math.random() * rest.length) | 0]; if (!used.has(c)) { used.add(c); run.push(c); } }
    const full = board.concat(run), d = cmp(best7(q.hole.concat(full)), best7([cb.a, cb.b].concat(full)));
    win += d > 0 ? 1 : d === 0 ? 0.5 : 0; tot++;
  }
  return tot ? win / tot : null;
}
function hookReading() {
  if (typeof GTO === "undefined" || !GTO.equity || GTO._readHooked) return;
  const base = GTO.equity; GTO._readHooked = true;
  GTO.equity = function (seat, opps, N) {
    const e0 = base.apply(this, arguments);
    if (proOn() && !OPRO.noRead) {
      try {
        const e = readEquity(seat, N || 150);
        // blend the read with the balanced baseline: facing a bet keep more of the baseline so a bluffing opponent can't overfold us
        if (e != null) return callAmt(seat) > 0 ? 0.6 * e + 0.4 * e0 : 0.75 * e + 0.25 * e0;
      } catch (e) { console.warn("read", e); }
    }
    return e0;
  };
}
OPRO._read = { rangeOf, readEquity };

function proDecide(seat, base) {
  let d = base;
  try { if (G.street === "PREFLOP") d = nashPre(seat, d); } catch (e) { console.warn("nash", e); }
  try { d = exploit(seat, d); } catch (e) { console.warn("exploit", e); }
  try { d = personaAdjust(seat, d); } catch (e) { console.warn("persona", e); }
  return d;
}

// ---- flop texture for tournament postflop (bots + practice lab) ----
// classes follow the public GTO Wizard MTT flop studies: paired / dry high boards get small, frequent c-bets,
// low disconnected boards a bit less, monotone and straight-possible boards much more checking.
const BX = (() => {
  const RR = "23456789TJQKA";
  const info = (b) => {
    const r = b.map((c) => RR.indexOf(c[0])), s = b.map((c) => c[1]);
    const u = [...new Set(r)].sort((x, y) => x - y), mono = new Set(s).size === 1, rainbow = new Set(s).size === b.length;
    const paired = u.length < r.length, hi = Math.max(...r);
    const withA = u.includes(12) ? [-1].concat(u) : u;
    let straight = false; for (let i = 0; i + 2 < withA.length; i++) if (withA[i + 2] - withA[i] <= 4) straight = true;
    return { r, mono, rainbow, paired, hi, straight };
  };
  const cls = (b) => { const x = info(b); if (x.mono || (x.straight && !x.paired)) return "wet"; if (x.paired || x.hi >= 11) return "dry"; if (x.hi <= 7) return "low"; return "mid"; };
  // c-bet plan by class: [frequency, size as part of the pot]
  const PLAN = { dry: [0.85, 0.33], low: [0.7, 0.33], mid: [0.65, 0.33], wet: [0.4, 0.5] };
  return { info, cls, PLAN };
})();
OPRO.board = BX;
// bots in tournaments (15-60BB, heads-up, single-raised or 3-bet pot): c-bet by board class, and almost never lead into the raiser
function mttPost(seat, d) {
  if (!G || G.street !== "FLOP" || !d || G.board.length !== 3) return null;
  const q = G.p[seat]; if (!q || !q.hole || q.hole.length !== 2 || callAmt(seat) > 0) return null;
  const others = G.p.map((x, i) => i).filter((i) => i !== seat && !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  if (others.length !== 1) return null;
  const v = others[0], effBB = Math.min(q.stack + q.bet, G.p[v].stack + G.p[v].bet) / G.bb;
  if (effBB < 12 || effBB > 60) return null;
  const pre = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "PREFLOP");
  let pfa = null; pre.forEach((a) => { if (a.t === "raise" || a.t === "bet") pfa = a.i; });
  if (pfa == null) return null;
  const flopActs = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "FLOP");
  if (flopActs.some((a) => a.t === "bet" || a.t === "raise")) return null;
  let made = 0, dr = 0; try { made = GTO.made(q.hole, G.board); dr = drawStrength(q.hole, G.board); } catch (e) { return null; }
  const betting = d.type === "raise" || d.type === "jam";
  if (seat !== pfa) {
    // leading into the raiser: rare at equilibrium. Keep a lead only with a very strong hand, sometimes.
    if (pfa === v && !flopActs.some((a) => a.i === v) && betting && !(made >= 0.86 && Math.random() < 0.3)) return { type: "call" };
    return null;
  }
  const [f, size] = BX.PLAN[BX.cls(G.board)];
  const strong = made >= 0.55 || dr > 0.3;
  const pBet = strong ? Math.min(1, f + 0.25) : Math.max(0.05, f - 0.3);
  if (Math.random() >= pBet) return betting && !strong ? { type: "call" } : null;
  if (betting) return null; // the engine already bets: keep its size
  const t = Math.max(G.bb, Math.round(G.pot * size));
  return t >= q.stack ? { type: "jam" } : GTO.raiseTo(seat, t);
}
// cash 6-max (no ante), flop, heads-up: c-bets and answers by hand class, tuned to the cash research.
// Classes on random flops (our measure): strong (two pair+, strong draws), pair, weak draw, air.
// Base bot (solver): c-bets ~63% at a third of the pot, ~50% on low or one-suit boards.
// Pool (live bots): c-bets ~52%, folds ~37% to a c-bet in a single-raised pot, and folds ~40% to a flop raise in a 3-bet pot.
const CASHPOST = {
  base: { other: { S: 1, M: 0.5, D: 0.8, A: 0.44 }, low: { S: 1, M: 0.5, D: 0.8, A: 0.28 }, mono: { S: 0.8, M: 0.3, D: 0.8, A: 0.15 } },
  pool: { S: 0.9, M: 0.55, D: 0.5, A: 0.19 },
  poolFoldAir: 0.8,
  pool3Keep: { S: 1, M: 0.4, D: 0.6, A: 0 },
  // base bot facing a c-bet heads-up in a single-raised pot: [fold, call, raise] by hand class. Bot behaviour only, never a grade.
  // Tuned so the whole range folds about 30% to a third-pot bet and about 58% to an overbet, the BB vs BTN 100BB shares in the
  // cash research (RL1222-04, GTO Wizard blog; one source, not yet verified - see docs/cash-research.md).
  defSmall: { S: [0, 0.55, 0.45], M: [0.05, 0.9, 0.05], D: [0.05, 0.7, 0.25], A: [0.54, 0.36, 0.1] },
  defBig: { S: [0, 0.7, 0.3], M: [0.4, 0.6, 0], D: [0.5, 0.45, 0.05], A: [0.89, 0.11, 0] },
};
function cashPost(seat, d) {
  if (!G || G.street !== "FLOP" || !d || G.board.length !== 3 || anteOn()) return null;
  if (!(typeof isCashMode === "function" && isCashMode())) return null;
  const q = G.p[seat]; if (!q || !q.hole || q.hole.length !== 2) return null;
  const others = G.p.map((x, i) => i).filter((i) => i !== seat && !G.p[i].fold && G.p[i].hole && G.p[i].hole.length === 2);
  if (others.length !== 1) return null;
  const v = others[0], effBB = Math.min(q.stack + q.bet, G.p[v].stack + G.p[v].bet) / G.bb;
  if (effBB < 40) return null;
  const pre = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "PREFLOP");
  const pr = pre.filter((a) => a.t === "raise" || a.t === "bet"); if (!pr.length) return null;
  const pfa = pr[pr.length - 1].i;
  const fb = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "FLOP" && (a.t === "bet" || a.t === "raise"));
  let made = 0, dr = 0; try { made = GTO.made(q.hole, G.board); dr = drawStrength(q.hole, G.board); } catch (e) { return null; }
  const cat = made >= 0.55 || dr > 0.3 ? "S" : made >= 0.26 ? "M" : dr > 0.15 ? "D" : "A";
  const pool = liveOn(), c = callAmt(seat);
  const per = pool && typeof personaOf === "function" ? personaOf(seat) : null;
  if (seat === pfa && c === 0 && !fb.length) {
    if (per === "cbetfold" || per === "honest") return null; // their own leak decides
    let p;
    if (pool) p = CASHPOST.pool[cat];
    else { const b = BX.info(G.board), k = b.mono ? "mono" : b.hi <= 7 ? "low" : "other"; p = CASHPOST.base[k][cat]; }
    if (Math.random() >= p) return { type: "call" };
    const t = Math.max(G.bb, Math.round(G.pot / 3));
    return t >= q.stack ? { type: "jam" } : GTO.raiseTo(seat, t);
  }
  if (!pool && c > 0 && pr.length === 1 && seat !== pfa && fb.length === 1 && fb[0].i === pfa) {
    const sz = c / Math.max(G.bb, G.pot - c), w = (sz >= 0.9 ? CASHPOST.defBig : CASHPOST.defSmall)[cat], r = Math.random();
    if (r < w[0]) return { type: "fold" };
    if (r < w[0] + w[1]) return { type: "call" };
    const t = G.maxBet * 3; return t >= q.stack + q.bet ? { type: "jam" } : GTO.raiseTo(seat, t);
  }
  if (!pool || c <= 0 || per === "station") return null;
  if (pr.length === 1 && seat !== pfa && fb.length === 1 && fb[0].i === pfa) {
    if (cat === "A" && Math.random() < CASHPOST.poolFoldAir) return { type: "fold" };
    return d.type === "fold" ? { type: "call" } : null;
  }
  if (pr.length >= 2 && fb.length >= 2 && fb.some((a) => a.i === seat)) {
    if (Math.random() >= CASHPOST.pool3Keep[cat]) return { type: "fold" };
    return d.type === "fold" ? { type: "call" } : null;
  }
  return null;
}
OPRO.cashPost = cashPost;
// bots in ICM modes (bubble / final table): short-stack shoves and calls come from the ICM solve of this exact table
function icmBot(seat) {
  if (!ICM.on() || !G || G.street !== "PREFLOP") return null;
  const q = G.p[seat]; if (!q || !q.hole || q.hole.length !== 2) return null;
  const pre = ((G.hs && G.hs.acts) || []).filter((a) => a.st === "PREFLOP");
  const others = G.p.map((x, k) => k).filter((k) => k !== seat && !G.p[k].fold && G.p[k].hole && G.p[k].hole.length === 2);
  if (!others.length) return null;
  const tot = (x) => (x.stack || 0) + (x.total || 0);
  const effBB = Math.min(tot(q), Math.max(...others.map((k) => tot(G.p[k])))) / G.bb;
  const i = S.idxOf[S.key(q.hole[0], q.hole[1])];
  const vol = pre.filter((a) => a.t !== "fold" && a.t !== "check");
  const r = (w) => (w >= 0.85 ? true : w <= 0.15 ? false : Math.random() < w);
  if (!vol.length) {
    if (effBB > 15 || GTO.pos(seat).cat === "BB") return null;
    const sol = ICM.solve(seat, seatsAfter(seat, new Set(G.p.map((x, k) => k).filter((k) => G.p[k].fold))), { iters: 80 });
    return r(sol.push[i]) ? { type: "jam" } : { type: callAmt(seat) > 0 ? "fold" : "call" };
  }
  if (vol.length === 1 && G.p[vol[0].i].allin && (vol[0].t === "raise" || vol[0].t === "bet")) {
    const sh = vol[0].i, idx = pre.indexOf(vol[0]);
    if (Math.min(tot(q), tot(G.p[sh])) / G.bb > 40) return null;
    const order = seatsAfter(sh, new Set(pre.slice(0, idx).filter((a) => a.t === "fold").map((a) => a.i))), a = order.indexOf(seat);
    if (a < 0) return null;
    const sol = ICM.solve(sh, order, { iters: 80 });
    return r(sol.call[a][i]) ? { type: "call" } : { type: "fold" };
  }
  return null;
}
OPRO.icmBot = icmBot;

/* ---- wrap the engine ---- */
function wrap() {
  if (typeof act !== "function" || typeof botDecide !== "function" || typeof finishHand !== "function" || typeof newHand !== "function") { setTimeout(wrap, 200); return; }
  const _act = act, _bot = botDecide, _fin = finishHand, _new = newHand;
  try { hookReading(); } catch (e) { console.warn("read hook", e); }
  window.act = act = function (type, target) { if (!OPRO.off) { try { capture(type, target); } catch (e) { console.warn(e); } try { captureStudent(type, target); } catch (e) { console.warn(e); } } return _act.apply(this, arguments); };
  window.botDecide = botDecide = function (seat) {
    let d = _bot.apply(this, arguments);
    // solver-style ranges by position and depth for every bot level, local and remote
    if (!OPRO.off) {
      try { const x = G.street === "PREFLOP" ? deepPre(seat, d) : deepPost(seat, d); if (x && x !== d) { const q = G.p[seat]; if (x.type === "raise" && (!(x.amount > G.maxBet) || !canRaise(seat))) d = { type: "call" }; else if (x.type === "jam" && q.stack <= 0) d = { type: "call" }; else d = x; } } catch (e) { console.warn("deep", e); }
    }
    if (proOn()) {
      const x = proDecide(seat, d);
      // same legality guard as the engine
      try { const q = G.p[seat]; if (x && x.type === "raise" && (!(x.amount > G.maxBet) || !canRaise(seat))) d = { type: "call" }; else if (x && x.type === "jam" && q.stack <= 0) d = { type: "call" }; else if (x) d = x; } catch (e) {}
    }
    if (!OPRO.off) { try { const y = icmBot(seat); if (y && !(y.type === "jam" && G.p[seat].stack <= 0)) { d = y; tag("icm"); } } catch (e) { console.warn("icm bot", e); } }
    if (!OPRO.off) { try { const y = mttPost(seat, d); if (y && y.type !== d.type) { if (!(y.type === "raise" && !canRaise(seat))) { d = y; tag("board"); } } } catch (e) { console.warn("board bot", e); } }
    if (!OPRO.off) { try { const y = cashPost(seat, d); if (y && !(y.type === "raise" && !canRaise(seat))) { d = y; tag("cash"); } } catch (e) { console.warn("cash bot", e); } }
    return d;
  };
  window.finishHand = finishHand = function () {
    const r = _fin.apply(this, arguments);
    if (!OPRO.off) { try { afterHand(); } catch (e) { console.warn("coach", e); } }
    try { starAfterHand(!!(C.last && C.last.hand === G.hand && C.last.decisions.some((d) => d.grade === "mistake"))); } catch (e) {}
    return r;
  };
  window.newHand = newHand = function () {
    const r = _new.apply(this, arguments);
    try {
      if (G && !G.ended && G.street === "PREFLOP") {
        const map = {}; G.p.forEach((q, i) => { if (q.hole && q.hole.length === 2) { try { map[i] = GTO.pos(i).cat; } catch (e) {} } });
        G._opPos = { hand: G.hand, map };
        // shove-opportunity tracking for the hero (first in, 15bb or less)
        renderCoach();
      }
    } catch (e) {}
    return r;
  };
}
// hero first-in short-stack shoves feed the bots' "call wider" logic
function trackShove(d) { const pr = OPRO.profile(); if (!pr || !d || !d.spot || d.spot.kind !== "push") return; pr.shoveOpp++; if (d.type !== "fold") pr.shoves++; }

/* ---- lobby: bot level ---- */
function lobby() {
  const note = document.getElementById("botNote");
  if (!note || document.getElementById("botLevel")) return;
  const lv = LS.get("op_bot_level", "pro");
  note.innerHTML = `<div class="oplv"><label for="botLevel">רמת הבוטים</label><select id="botLevel"><option value="pro"${lv === "pro" ? " selected" : ""}>חזקים: נאש בפוש/פולד ומנצלים את הליקים שלך</option><option value="live"${lv === "live" ? " selected" : ""}>לייב: לכל בוט ליק נפוץ של שחקני לייב</option><option value="std"${lv === "std" ? " selected" : ""}>רגיל: משחק סטנדרטי לתרגול קצב</option></select></div>
   <div class="oplv-t">במצב חזקים הבוטים משחקים פוש/פולד לפי טבלאות נאש מחושבות, עוקבים אחרי הדפוסים שלך ומנצלים אותם. אחרי כל יד המאמן מראה לך איפה טעית ובכמה BB.</div>`;
  document.getElementById("botLevel").addEventListener("change", (e) => LS.set("op_bot_level", e.target.value));
}
// ---- payout structure typed by the coach: feeds ICM for this game (any tournament mode) ----
// "5000, 3000, 2000" or "50%, 30%, 20%" (also 5k, ₪, $). Places after the list get 0. Empty = the built-in model
// for bubble / final table games, and no ICM in other games.
ICM.parse = (txt) => {
  const raw = String(txt || "").trim(); if (!raw) return { list: null };
  const parts = raw.split(/[,;\n/|]+|\s{2,}|\s+(?=\d)/).map((x) => x.trim()).filter(Boolean);
  const list = [];
  for (const t of parts) {
    const m = /^([₪$€]?)\s*(\d+(?:\.\d+)?)\s*(k|K|%|₪|\$)?$/.exec(t.replace(/,/g, ""));
    if (!m) return { err: `לא הבנתי את "${t}"` };
    let v = parseFloat(m[2]); if (m[3] === "k" || m[3] === "K") v *= 1000;
    if (!(v > 0)) return { err: "כל פרס צריך להיות גדול מ-0" };
    list.push(v);
  }
  if (list.length > 20) return { err: "עד 20 מקומות" };
  const sorted = list.slice().sort((a, b) => b - a);
  return { list: sorted, reordered: sorted.some((v, i) => v !== list[i]) };
};
function payoutHint(inp, hint) {
  const r = ICM.parse(inp.value), tot = r.list ? r.list.reduce((a, b) => a + b, 0) : 0;
  if (r.err) { hint.textContent = r.err; hint.style.color = "#E5484D"; return; }
  hint.style.color = "";
  if (!r.list) { hint.textContent = "ריק: בלי ICM, חוץ ממשחקי באבל ושולחן גמר שמשתמשים במודל מוכן."; return; }
  hint.textContent = `ICM פועל במשחק הזה. ${r.list.map((v, i) => `${i + 1}: ${ISO((100 * v / tot).toFixed(1) + "%")}`).join(" · ")}. מקום ${r.list.length + 1} ומטה מקבלים 0.` + (r.reordered ? " (סידרתי מהגדול לקטן)" : "");
}
function mountPayouts() {
  [["payouts", "payoutsHint", "op_payouts"], ["rPayouts", "rPayoutsHint", "op_rpayouts"]].forEach(([id, hid, key]) => {
    const inp = document.getElementById(id), hint = document.getElementById(hid); if (!inp || !hint || inp.dataset.op) return;
    inp.dataset.op = 1; inp.value = LS.get(key, "") || "";
    inp.addEventListener("input", () => { LS.set(key, inp.value); payoutHint(inp, hint); });
    payoutHint(inp, hint);
  });
}
const payoutsFrom = (id) => { const el = document.getElementById(id), r = ICM.parse(el ? el.value : ""); return r.list && !r.err ? r.list : null; };
function endReviewBtn() {
  const box = document.querySelector("#endModal .modalbox"); if (!box || !C.session || !C.session.agg.n) return;
  let b = document.getElementById("opEndReview");
  if (!b) { b = document.createElement("button"); b.type = "button"; b.id = "opEndReview"; b.className = "btn gold wide"; b.style.marginBottom = "8px";
    b.onclick = () => { try { closeModal("endModal"); } catch (e) {} sessionReview(); };
    const first = box.querySelector("button"); box.insertBefore(b, first); if (first) first.classList.remove("gold"); }
  const sc = aggScore(C.session.agg); b.textContent = "סיכום הסשן" + (sc != null ? ` - ציון ${sc}` : "");
}
function hookStart() {
  if (typeof startSession !== "function") { setTimeout(hookStart, 200); return; }
  try { mountPayouts(); } catch (e) {}
  if (typeof hostStartRoom === "function" && !hostStartRoom._op) {
    const _h = hostStartRoom;
    window.hostStartRoom = hostStartRoom = async function () { const r = await _h.apply(this, arguments); try { if (G) G.payouts = payoutsFrom("rPayouts"); } catch (e) {} return r; };
    hostStartRoom._op = 1;
  }
  // end of the session: the last part of the league block goes out, and the end screen offers the session review
  if (typeof finishTournament === "function" && !finishTournament._op) {
    const _f = finishTournament;
    window.finishTournament = finishTournament = function () {
      const r = _f.apply(this, arguments);
      try { if (C.session && C.session.sid === (G && G.sessionId)) { playBlock(C.session, true); bgSend(C.session); endReviewBtn(); } } catch (e) { console.warn(e); }
      return r;
    };
    finishTournament._op = 1;
  }
  if (typeof backToLobby === "function" && !backToLobby._op) {
    const _b = backToLobby;
    window.backToLobby = backToLobby = function () { try { if (C.session) { playBlock(C.session, true); bgSend(C.session); } } catch (e) {} return _b.apply(this, arguments); };
    backToLobby._op = 1;
  }
  window.addEventListener("pagehide", () => { try { if (C.session) { playBlock(C.session, true); bgSend(C.session, true); if (LGQ.length && navigator.sendBeacon) navigator.sendBeacon("/api/me/league", new Blob([JSON.stringify({ items: LGQ.splice(0, 30) })], { type: "application/json" })); } } catch (e) {} });
  const _st = startSession;
  window.startSession = startSession = function () {
    const r = _st.apply(this, arguments);
    try { if (G) G.payouts = payoutsFrom("payouts"); } catch (e) {}
    try { if (C.session) { playBlock(C.session, true); bgSend(C.session); } } catch (e) {}
    try { if (G) { G.botLevel = (document.getElementById("botLevel") || {}).value || LS.get("op_bot_level", "pro"); C.session = null; C.last = null; renderCoach(); } } catch (e) {}
    return r;
  };
}

/* =====================================================================
   5. TRAINING GYM  (the new practice library)
   ===================================================================== */
const GYM = (OPRO.gym = {});
const MODS = {
  push:   { he: "פוש/פולד", icon: "⇧", desc: "אול-אין או פולד ראשון לקופה, לפי נאש", lv: [1, 2, 3] },
  call:   { he: "תשלום מול אול-אין", icon: "↺", desc: "לשלם או לקפל מול פוש, לפי EV", lv: [1, 2, 3] },
  odds:   { he: "מחיר קופה ו-MDF", icon: "%", desc: "כמה אקוויטי צריך, וכמה צריך להגן", lv: [1, 2, 3] },
  equity: { he: "אקוויטי יד מול יד", icon: "≈", desc: "להרגיש מי מוביל ובכמה, וברמה מתקדמת גם מול טווח", lv: [1, 2] },
  whybet: { he: "למה מהמרים?", icon: "?", desc: "ואליו, בלוף או צ'ק: מה המטרה של ההימור", lv: [1, 2] },
  bbdef:  { he: "הגנה מה-BB", icon: "⛨", desc: "פולד, משלם או 3-bet מול פתיחה", lv: [2, 3] },
  vs3bet: { he: "מול 3-bet", icon: "⇅", desc: "פתחת וקיבלת 3-bet: פולד, משלם, 4-bet או אול-אין", lv: [2, 3] },
  combo:  { he: "קומבינטוריקה", icon: "∑", desc: "לספור קומבינציות עם בלוקרים, ויחס ואליו מול בלופים", lv: [3] },
  range:  { he: "בניית טווח", icon: "▦", desc: "לצבוע את טווח הפוש על הטבלה", lv: [2, 3] },
  mttp:   { he: "פוסטפלופ בטורנירים 20-60BB", icon: "◇", desc: "c-bet לפי בורד, דונק, פרוב, SPR וקופות 3-bet בערימות של טורניר", lv: [2, 3] },
  resteal: { he: "ריסטיל ב-12-25BB", icon: "↯", desc: "אול-אין מה-BB מול פתיחה, לפי נאש ו-ICM, עם אנטה BB", lv: [2, 3] },
  icm:    { he: "ICM: שולחן גמר ובאבל", icon: "$", desc: "פוש, פולד או משלם כשהפרסים קובעים, לא רק הצ'יפים", lv: [2, 3] },
  realp:  { he: "פלופ, טרן וריבר מידיים אמיתיות", icon: "♦", desc: "מול הימור אחרי הפלופ: פולד, משלם או רייז", lv: [2, 3] },
  // hands our players played are data (decks, field leaks), not answers: the module is kept for the decks and hidden from the lab
  pro:    { he: "ידיים מהשולחן", icon: "★", desc: "ההחלטה המרכזית מיד אמיתית", lv: [] },
  cash:   { he: "קאש 100BB פריפלופ", icon: "₪", desc: "פתיחה מכל עמדה, וברמה מתקדמת גם מול פתיחה: פולד, משלם או \u20663-bet\u2069", lv: [1, 2, 3] },
  real:   { he: "ידיים מטורנירים אמיתיים", icon: "♠", desc: "החלטות פריפלופ מתוך ידיים ששוחקו בטורנירים", lv: [1, 2, 3] },
};
// pro hands: real hands played by strong players (anonymized, positions only). Each stops at the key decision.
const PC = (s) => ISO(s.replace(/([2-9TJQKA])([shdc])/g, (m, r, x) => (r === "T" ? "10" : r) + SUITS[x]));
const PRO_SEEN = [];
// level 1 hands ship with the page; level 2-3 hands come from the server (/api/content/pro) by subscription tier
const PROH = [
  { lv: 1, src: "טורניר", cards: ["As", "8c"], board: ["6h", "7c", "Ah", "Ts"], ctx: `פתחת מ-CO ל-2BB וה-BB שילם. פלופ ${PC("6h 7c Ah")} (קופה 5.7BB): הימרת 28% וה-BB שילם. טרן ${PC("Ts")} (קופה 8.9BB) וה-BB עשה צ'ק.`, q: "מה עושים עם טופ פייר וקיקר חלש?", opts: [["check", "צ'ק"], ["b50", "הימור 50%"], ["b100", "הימור 100%"]], right: "check",
    exp: `טופ פייר עם קיקר חלש הוא יד של <b>פוט קונטרול</b>. אם תהמר שוב, ידיים חלשות יותר (6x, 7x, דרואים) יקפלו, וידיים חזקות יותר (A עם קיקר טוב, שני זוגות) ישלמו או יעשו רייז. צ'ק משאיר בטווח שלו את הבלופים ומביא את היד לשואודאון בזול.`, res: `בריבר ${PC("2c")} ה-BB עשה צ'ק שוב, המקצוען הימר 53% (ואליו דק אחרי שהיריב הראה חולשה פעמיים) וה-BB קיפל.` },
  { lv: 1, src: "קאש", cards: ["Ac", "Qc"], board: ["Ts", "8c", "As"], ctx: `קאש עם סטראדל (2BB). פתחה מ-HJ ל-8.9BB, ה-SB שילם, ואתה בסטראדל עשית ${ISO("3-bet")} ל-31.7BB. ה-SB קיפל וה-HJ שילם. פלופ ${PC("Ts 8c As")} (קופה 74.7BB): עשית צ'ק, וה-HJ הלך אול-אין ב-56.9BB.`, q: "טופ פייר עם קיקר Q מול אול-אין. מה עושים?", opts: [["fold", "פולד"], ["call", "משלם"]], right: "call",
    exp: `אתה משלם 56.9BB כדי לזכות בקופה של 188.5BB, צריך רק כ-<b>30%</b> אקוויטי. מול טווח שמשלם ${ISO("3-bet")} ומכניס הכל (AK, AJ, AT, דרואים לפלאש ולסטרייט, זוגות שמנסים להגן) יש ל-AQ הרבה יותר מזה. משלמים בקלות.`, res: `ה-HJ הראה AK והמקצוען הפסיד. <b>ההחלטה נכונה גם כשהתוצאה רעה</b>: בטווח הארוך התשלום הזה מרוויח.` },
];
// server hands use {{c:..}} for cards and {{i:..}} for isolated LTR text
const hyd = (x) => typeof x === "string" ? x.replace(/\{\{c:([^}]+)\}\}/g, (m, c) => PC(c)).replace(/\{\{i:([^}]+)\}\}/g, (m, t) => ISO(t)) : x;
let proAsk = 0;
OPRO.loadContent = async () => {
  if (Date.now() - proAsk < 60000) return; proAsk = Date.now(); // checked again on opening the lab, e.g. after login
  try {
    const r = await fetch("/api/content/pro", { credentials: "same-origin" }); if (!r.ok) return;
    const d = await r.json(); if (!d || !d.ok) return;
    if (d.tier) OPRO.setTier(d.tier);
    GYMX.load(d.tier || 1);
    OPRO.setAccess(d.access, d.plan, d.site, d.opens);
    const have = new Set(PROH.map((h) => h.ctx));
    try { if (window.hqAddServer) window.hqAddServer(d.hq || []); } catch (e) {}
    for (const h of d.hands || []) { const x = Object.assign({}, h, { ctx: hyd(h.ctx), q: hyd(h.q), exp: hyd(h.exp), res: hyd(h.res) }); if (!have.has(x.ctx)) { PROH.push(x); have.add(x.ctx); } }
  } catch (e) {}
};
// real tournament preflop spots (anonymized: cards, position, depth, players, action taken)
const REAL = [["KsAs","UTG","EP",7.8,1,8,7,"r"],["3sKd","UTG1","EP",8.0,1,8,6,"f"],["5c6d","MP","EP",8.1,1,8,5,"f"],["4sQd","UTG","EP",13.2,1,8,7,"f"],["Ad2h","MP","EP",13.5,1,8,5,"f"],["9c2h","HJ","HJ",13.6,1,8,4,"f"],["5cQc","BTN","BTN",13.7,1,7,2,"f"],["3c6d","UTG","EP",15.6,1,8,7,"f"],["9c5s","UTG1","EP",15.7,1,8,6,"f"],["8s4c","HJ","HJ",19.1,1,8,4,"f"],["2c9d","CO","CO",19.2,1,8,3,"f"],["AdTh","UTG","EP",8.5,1,8,7,"r"],["7d6c","UTG1","EP",8.7,1,8,6,"f"],["8c2h","HJ","HJ",11.1,1,8,4,"f"],["6dQh","CO","CO",11.2,1,8,3,"f"],["9h4c","UTG","EP",14.2,1,8,7,"f"],["2cTc","UTG1","EP",14.4,1,8,6,"f"],["6hJh","MP","EP",14.5,1,8,5,"f"],["Tc4h","UTG","EP",18.7,1,7,6,"f"],["9h4c","HJ","HJ",18.8,1,7,4,"f"],["Ts4c","CO","CO",18.9,1,8,3,"f"],["4c7h","MP","EP",25.7,1,8,6,"f","UTG1","EP",2.3],["2hQs","HJ","HJ",25.8,1,8,5,"f","MP","EP",2.3],["QsJh","CO","CO",25.9,1,8,5,"f","MP","EP",2.0],["8hAc","BTN","BTN",26.1,1,7,5,"f","MP","EP",2.0],["4sQd","UTG","EP",27.9,1,8,7,"f"],["Th3d","MP","EP",28.1,1,7,5,"f"],["Qd2c","HJ","HJ",28.2,1,8,4,"f"],["AcTc","BTN","BTN",26.2,1,8,6,"c","UTG1","EP",2.0],["3c6s","UTG","EP",28.0,1,8,7,"f"],["5h3h","UTG1","EP",28.1,1,8,6,"f"],["9sAs","MP","EP",25.8,1,8,5,"r"],["3cKs","HJ","HJ",25.9,1,8,4,"f"],["AcTd","CO","CO",26.0,1,8,5,"f","MP","EP",2.0],["8h9h","BB","BB",26.8,1,8,7,"c","UTG","EP",2.0],["AdKc","UTG","EP",24.4,1,8,7,"r"],["QdTs","MP","EP",24.7,1,8,5,"f"],["6s9h","CO","CO",24.9,1,8,3,"f"],["Kd9h","BTN","BTN",25.1,1,8,5,"f","MP","EP",2.1],["2dJs","BB","BB",26.8,1,8,4,"f","HJ","HJ",2.0],["TsTh","UTG","EP",31.1,1,8,7,"r"],["Qc6s","UTG1","EP",35.7,1,8,6,"f"],["8cAh","HJ","HJ",33.4,1,8,4,"r"],["6cKc","CO","CO",33.5,1,8,6,"f","UTG1","EP",2.0],["2hAc","BTN","BTN",33.6,1,8,4,"f","HJ","HJ",2.0],["KcJh","SB","SB",30.4,1,8,1,"c"],["Kc3c","BB","BB",25.6,1,8,3,"c","CO","CO",2.1],["8s9h","UTG","EP",25.7,1,8,7,"f"],["8d7s","MP","EP",25.8,1,7,6,"f","UTG","EP",2.3],["2hJh","HJ","HJ",30.2,1,8,6,"f","UTG1","EP",2.0],["4dJh","CO","CO",30.4,1,8,5,"f","MP","EP",2.0],["Js7d","BTN","BTN",30.5,1,8,7,"f","UTG","EP",2.0],["Qc8s","SB","SB",31.1,1,7,4,"f","HJ","HJ",2.0],["AhJs","UTG","EP",34.3,1,8,7,"r"],["2cKd","UTG","EP",34.4,1,7,6,"f"],["3h3s","BTN","BTN",29.7,1,8,3,"c","CO","CO",2.0],["3s2h","SB","SB",30.3,1,8,1,"f"],["Kh3s","BB","BB",32.4,1,8,2,"c","BTN","BTN",2.0],["2d6s","UTG","EP",32.6,1,8,7,"f"],["9cJd","UTG1","EP",32.7,1,8,6,"f"],["Qc2c","CO","CO",32.9,1,8,7,"f","UTG","EP",2.0],["8d6h","BTN","BTN",33.0,1,8,3,"f","CO","CO",2.0],["9cJd","SB","SB",33.7,1,8,3,"f","CO","CO",2.0],["Jh5c","BB","BB",34.8,1,8,3,"f","CO","CO",2.1],["Jc7s","UTG","EP",43.6,1,8,7,"f"],["Ts3d","UTG1","EP",43.7,1,8,7,"f","UTG","EP",2.0],["TsTh","MP","EP",54.9,1,8,6,"r","UTG1","EP",2.0],["7s8c","HJ","HJ",55.0,1,8,4,"f"],["4c2h","BTN","BTN",47.2,1,8,4,"f","HJ","HJ",2.5],["KsTd","SB","SB",47.8,1,8,5,"f","MP","EP",2.2],["2s4h","UTG","EP",50.1,1,8,7,"f"],["9s8c","UTG1","EP",50.2,1,8,6,"f"],["6dAd","MP","EP",64.9,1,8,5,"r"],["9c6s","HJ","HJ",65.0,1,8,5,"f","MP","EP",2.5],["3c5s","BTN","BTN",65.3,1,8,3,"f","CO","CO",2.5],["Td9h","SB","SB",65.9,1,8,3,"f","CO","CO",2.5],["7h6c","UTG","EP",67.1,1,8,7,"f"],["Ac5h","UTG1","EP",56.3,1,8,6,"r"],["5hKs","MP","EP",56.4,1,8,5,"f"],["2h9h","HJ","HJ",56.5,1,8,4,"f"],["4d4s","CO","CO",80.3,1,8,5,"c","MP","EP",2.5],["ThJh","UTG","EP",5.7,1,8,7,"j"],["9s5s","UTG1","EP",5.9,1,8,6,"f"],["9d8h","MP","EP",6.0,1,8,5,"f"],["8cAs","UTG","EP",15.1,1,7,6,"r"],["Js4h","UTG","EP",19.8,1,8,7,"f"],["9s2c","MP","EP",23.5,1,8,5,"f"],["9sAs","CO","CO",19.1,1,8,3,"c"],["8c3s","SB","SB",19.9,1,7,1,"f"],["7s5c","UTG","EP",21.2,1,7,6,"f"],["5sKs","SB","SB",26.7,1,8,4,"f","HJ","HJ",2.1],["Tc9d","BB","BB",28.8,1,8,2,"c","BTN","BTN",2.0],["TsJh","UTG","EP",29.0,1,8,7,"f"],["2d5h","UTG1","EP",29.1,1,8,6,"f"],["Ts7d","BB","BB",46.1,1,7,6,"c","UTG","EP",2.0],["Kh2s","UTG","EP",46.2,1,7,6,"f"],["7d5c","HJ","HJ",46.4,1,6,4,"f"],["TdAh","MP","EP",46.5,1,8,7,"f","UTG","EP",2.0],["9d6d","HJ","HJ",60.5,1,8,4,"r"],["Kh9s","BTN","BTN",58.2,1,7,2,"r"],["5s3c","SB","SB",58.9,1,7,5,"f","MP","EP",2.0],["9d5h","UTG","EP",60.2,1,7,6,"f"],["2d9c","MP","EP",60.3,1,8,5,"f"],["8sTh","HJ","HJ",57.7,1,8,4,"r"],["QsJs","UTG","EP",68.8,1,7,6,"r"],["3hJh","MP","EP",68.9,1,7,6,"f","UTG","EP",2.0],["7hJd","HJ","HJ",74.7,1,7,4,"r"],["4dAh","BTN","BTN",66.5,1,8,7,"f","UTG","EP",2.0],["QsTc","UTG","EP",66.9,1,7,6,"r"],["Qs5h","MP","EP",67.1,1,7,5,"f"],["2cAc","HJ","HJ",54.8,1,7,4,"r"],["ThAd","CO","CO",55.4,1,8,5,"c","MP","EP",12.5],["Td7s","BTN","BTN",48.0,1,8,6,"f","UTG1","EP",2.0],["7s7h","SB","SB",48.1,1,8,6,"c","UTG1","EP",2.0],["Qs4s","UTG","EP",48.9,1,7,6,"f"],["4h6d","MP","EP",49.0,1,7,5,"f"],["Qc4c","HJ","HJ",49.2,1,7,4,"f"],["Ac7s","HJ","HJ",61.6,1,8,6,"f","UTG1","EP",2.0],["2hJs","CO","CO",61.7,1,8,3,"f"],["4cJh","BTN","BTN",61.9,1,8,4,"f","HJ","HJ",6.5],["Ks2c","SB","SB",62.5,1,8,7,"f","UTG","EP",2.2],["Tc4c","BB","BB",64.6,1,8,3,"c","CO","CO",2.0],["8s3d","UTG","EP",64.8,1,8,7,"f"],["JsKs","UTG1","EP",62.3,1,8,6,"r"],["KsTd","MP","EP",57.5,1,8,5,"r"],["8s9s","HJ","HJ",65.2,1,8,5,"r","MP","EP",2.0],["6h8d","CO","CO",63.2,1,8,3,"f"],["Td8s","SB","SB",55.3,1,8,2,"f","BTN","BTN",2.0],["9c6s","BB","BB",55.4,1,7,4,"c","HJ","HJ",2.0],["6d9d","UTG","EP",61.0,1,7,6,"f"],["TdAd","MP","EP",42.9,1,7,5,"r"],["Ah8d","HJ","HJ",43.0,1,7,4,"r"],["Kh7s","BTN","BTN",43.2,1,7,2,"r"],["QhQc","SB","SB",43.3,1,7,1,"r"],["4h2c","UTG","EP",35.9,1,7,6,"f"],["Qc6h","MP","EP",36.0,1,7,5,"f"],["TcTh","HJ","HJ",36.2,1,7,4,"r"],["9s9h","HJ","HJ",45.1,1,8,4,"r"],["9h8d","CO","CO",43.1,1,8,3,"f"],["2h2d","BTN","BTN",46.6,1,8,2,"r"],["6d3c","UTG","EP",49.0,1,7,6,"f"],["4h5c","HJ","HJ",49.3,1,8,4,"f"],["4sQd","SB","SB",39.4,1,8,7,"f","UTG","EP",2.0],["3dAs","UTG","EP",47.1,1,8,7,"f"],["QsJc","MP","EP",47.3,1,7,5,"r"],["2hKh","HJ","HJ",47.9,1,7,4,"r"],["QhQs","HJ","HJ",58.6,1,8,4,"r"],["QhTd","CO","CO",58.8,1,8,6,"f","UTG1","EP",2.0],["TsAs","BTN","BTN",58.9,1,8,2,"r"],["5cTh","SB","SB",59.1,1,7,6,"f","UTG","EP",2.0],["5hAd","UTG","EP",45.1,1,7,6,"r"],["3s2h","MP","EP",37.9,1,7,5,"f"],["8sQh","HJ","HJ",43.5,1,7,4,"r"],["Ks4c","CO","CO",40.1,1,7,5,"f","MP","EP",2.0],["Ts9d","BTN","BTN",40.2,1,8,3,"f","CO","CO",2.0],["3h5c","SB","SB",40.4,1,8,3,"f","CO","CO",2.0],["9c6s","BB","BB",40.5,1,8,7,"f","UTG","EP",2.1],["Ts5h","UTG","EP",40.7,1,8,7,"r"],["AhJh","UTG1","EP",44.5,1,8,6,"r"],["3cTc","MP","EP",44.6,1,8,5,"f"],["6hQs","HJ","HJ",44.8,1,8,5,"f","MP","EP",2.0],["Ks2c","CO","CO",44.9,1,8,3,"f"],["9s2d","BTN","BTN",51.5,1,8,7,"f","UTG","EP",2.0],["5s5h","SB","SB",47.6,1,7,1,"c"],["4cJh","BB","BB",48.8,1,7,6,"f","UTG","EP",2.1],["3sAc","MP","EP",49.1,1,8,6,"f","UTG1","EP",2.0],["7dAh","HJ","HJ",53.9,1,8,4,"r"],["2sQs","SB","SB",48.4,1,8,3,"f","CO","CO",2.0],["ThQs","UTG","EP",56.8,1,8,7,"r"],["JsAd","UTG1","EP",57.0,1,8,6,"r"],["4c5h","MP","EP",50.9,1,8,6,"f","UTG1","EP",2.0],["7sQh","HJ","HJ",61.8,1,8,4,"f"],["KhKd","UTG","EP",53.9,1,8,7,"r"],["JdAd","UTG1","EP",51.4,1,8,6,"r"],["2s3h","MP","EP",51.5,1,8,5,"f"],["Jh7d","CO","CO",51.8,1,8,7,"f","UTG","EP",2.0],["8s3s","BB","BB",69.7,1,8,6,"c","UTG1","EP",2.0],["2s2h","UTG","EP",73.6,1,8,7,"r"],["Kd5s","UTG1","EP",73.7,1,8,6,"f"],["6d7h","HJ","HJ",73.9,1,7,4,"f"],["8h7s","HJ","HJ",74.0,1,8,4,"f"],["As6d","BTN","BTN",69.8,1,7,4,"r","HJ","HJ",2.0],["9d2c","UTG","EP",72.1,1,8,7,"f"],["6hAc","UTG1","EP",72.2,1,8,6,"f"],["7sKs","MP","EP",90.4,1,8,7,"f","UTG","EP",2.0],["9d8s","HJ","HJ",90.6,1,8,4,"f"],["7h9c","CO","CO",90.7,1,8,7,"f","UTG","EP",2.0],["Ks5c","BTN","BTN",90.9,1,8,6,"f","UTG1","EP",2.0],["3hKd","SB","SB",83.9,1,7,1,"r"],["Ad4d","UTG","EP",37.7,1,8,7,"r"],["Ah7s","UTG1","EP",50.4,1,8,6,"f"],["Kc3c","MP","EP",50.6,1,7,5,"f"],["7d6h","HJ","HJ",50.7,1,8,5,"f","MP","EP",2.0],["6hAs","UTG","EP",42.3,1,8,7,"f"],["9s2c","UTG1","EP",50.9,1,8,6,"f"],["3d2d","HJ","HJ",47.3,1,8,4,"f"],["9c5c","CO","CO",47.4,1,8,4,"f","HJ","HJ",2.0],["2d6d","BB","BB",53.9,1,7,5,"c","MP","EP",2.0],["8c4d","UTG1","EP",54.0,1,8,6,"f"],["5hJs","MP","EP",54.2,1,8,7,"f","UTG","EP",2.0],["Ac8c","CO","CO",78.0,1,8,7,"c","UTG","EP",2.0],["Ac4d","BTN","BTN",78.2,1,8,7,"f","UTG","EP",2.0],["7c6c","SB","SB",73.8,1,8,5,"c","MP","EP",2.3],["Tc3h","UTG","EP",75.1,1,8,7,"f"],["6s7s","UTG1","EP",75.3,1,8,7,"f","UTG","EP",2.0],["6dTc","MP","EP",75.4,1,8,5,"f"],["QdAd","HJ","HJ",98.3,1,8,4,"r"],["TcTd","BB","BB",103.6,1,8,7,"c","UTG","EP",2.2],["Qd4d","UTG","EP",80.7,1,7,6,"f"],["6d3d","UTG1","EP",48.5,1,8,6,"f"],["8cAs","HJ","HJ",65.6,1,8,5,"f","MP","EP",2.2],["6sQh","CO","CO",65.8,1,8,4,"f","HJ","HJ",2.0],["Jc2d","SB","SB",62.8,1,8,5,"f","MP","EP",2.1],["As2c","BB","BB",62.9,1,7,1,"c","SB","SB",2.2],["5s8d","UTG1","EP",63.1,1,8,6,"f"],["Ah5d","MP","EP",63.2,1,7,5,"f"],["Js5s","BTN","BTN",47.7,1,7,4,"f","HJ","HJ",2.0],["4hAs","SB","SB",47.9,1,8,1,"r"],["Kh4d","UTG","EP",48.1,1,8,7,"f"],["3c4h","UTG1","EP",56.3,1,8,6,"f"],["3hQs","MP","EP",58.7,1,8,5,"r"],["ThTc","HJ","HJ",62.4,1,8,4,"r"],["QcAh","CO","CO",30.3,1,8,3,"r"],["2sQh","BTN","BTN",30.4,1,8,3,"f","CO","CO",2.2],["Ac5c","SB","SB",26.2,1,8,4,"j","HJ","HJ",2.2],["4d6c","UTG","EP",27.5,1,8,7,"f"],["6hQd","UTG1","EP",27.6,1,8,6,"f"],["KhQs","MP","EP",39.0,1,8,5,"r"],["3d4d","HJ","HJ",39.1,1,8,4,"f"],["Th5c","CO","CO",39.3,1,8,6,"f","UTG1","EP",2.0],["2sTs","SB","SB",37.4,1,8,1,"r"],["Qd2d","UTG","EP",55.2,1,8,7,"f"],["9s3s","UTG1","EP",66.4,1,8,6,"f"],["3d5s","MP","EP",66.6,1,8,5,"f"],["9hJd","CO","CO",69.1,1,8,3,"r"],["8c5c","BTN","BTN",32.5,1,8,5,"c","MP","EP",2.2],["3cAd","UTG","EP",14.9,1,8,7,"f"],["As4c","UTG1","EP",15.1,1,8,6,"f"],["8dTh","MP","EP",15.2,1,8,5,"f"],["QhTh","CO","CO",50.8,1,8,6,"c","UTG1","EP",2.2],["4cTc","BTN","BTN",63.6,1,8,6,"f","UTG1","EP",2.3],["Ah4h","SB","SB",69.8,1,8,7,"c","UTG","EP",2.0],["4h8c","BB","BB",71.0,1,8,7,"f","UTG","EP",2.0],["2s6h","UTG","EP",71.1,1,8,7,"f"],["JhAh","UTG1","EP",68.6,1,8,6,"r"],["KcAc","MP","EP",59.8,1,8,5,"r"],["3c3h","HJ","HJ",64.1,1,8,6,"c","UTG1","EP",2.0],["3dTc","BB","BB",89.8,1,8,1,"f","SB","SB",2.5],["6cAs","UTG","EP",89.9,1,8,7,"f"],["6sAc","UTG1","EP",90.1,1,8,6,"f"],["4dTh","MP","EP",90.2,1,8,6,"f","UTG1","EP",2.0],["Qc5s","HJ","HJ",90.4,1,8,5,"f","MP","EP",2.2],["KsQh","CO","CO",96.2,1,8,3,"r"],["7hAc","BTN","BTN",96.3,1,8,6,"f","UTG1","EP",2.3],["Qc5h","SB","SB",88.3,1,8,2,"f","BTN","BTN",2.0],["7c9s","BB","BB",58.4,1,8,6,"c","UTG1","EP",2.0],["AhKc","UTG","EP",55.8,1,8,7,"r"],["7dQs","UTG1","EP",56.0,1,8,6,"f"],["8sJc","MP","EP",56.1,1,8,5,"f"],["Jc8d","HJ","HJ",67.5,1,7,6,"f","UTG","EP",2.0],["Js2c","BTN","BTN",59.9,1,8,5,"f","MP","EP",2.0],["Ac8s","SB","SB",60.6,1,6,3,"f","CO","CO",2.3],["3dKc","UTG1","EP",61.9,1,8,6,"f"],["4h5c","MP","EP",62.0,1,8,6,"f","UTG1","EP",2.1],["2h5c","HJ","HJ",62.1,1,8,4,"f"],["4dTd","CO","CO",62.3,1,8,4,"f","HJ","HJ",2.2],["Jd3s","BTN","BTN",62.4,1,8,3,"f","CO","CO",2.3],["2cQh","SB","SB",63.1,1,8,7,"f","UTG","EP",2.0],["4s5h","UTG","EP",66.3,1,8,7,"f"],["Qh9d","UTG1","EP",66.5,1,8,7,"f","UTG","EP",2.3],["AhJc","MP","EP",75.9,1,8,5,"r"],["Jc2s","HJ","HJ",76.1,1,8,6,"f","UTG1","EP",2.0],["5cAs","CO","CO",78.4,1,8,3,"r"],["6d8c","BTN","BTN",78.6,1,8,2,"f"],["2d5s","BB","BB",80.4,1,8,7,"f","UTG","EP",2.0],["6d6h","UTG","EP",77.8,1,8,7,"r"],["4cAd","UTG1","EP",78.0,1,8,6,"f"],["2d7s","MP","EP",78.1,1,8,5,"f"],["9dKs","HJ","HJ",78.3,1,8,6,"f","UTG1","EP",2.0],["Tc3d","CO","CO",78.4,1,8,3,"f"],["JdJh","SB","SB",77.6,1,8,2,"r","BTN","BTN",2.2],["9dTd","BB","BB",85.8,1,8,6,"c","UTG1","EP",2.0],["AhJs","UTG","EP",63.3,1,8,7,"r"],["Kd4d","MP","EP",63.5,1,7,5,"f"],["QdAh","HJ","HJ",61.0,1,7,4,"r"],["3c2d","CO","CO",61.2,1,8,3,"f"],["Tc6c","UTG","EP",74.1,1,8,7,"f"],["9h9c","UTG1","EP",70.0,1,8,6,"r"],["Kc8c","MP","EP",67.5,1,7,5,"r"],["7cKs","HJ","HJ",67.7,1,8,7,"f","UTG","EP",2.0],["AsKs","CO","CO",91.4,1,8,3,"r"],["2h6c","BTN","BTN",91.5,1,8,3,"f","CO","CO",2.3],["8c3d","UTG","EP",120.5,1,8,7,"f"],["Tc7h","UTG1","EP",122.7,1,8,6,"f"],["2h9h","MP","EP",125.5,1,8,7,"f","UTG","EP",2.7],["QhJc","BTN","BTN",121.3,1,8,7,"c","UTG","EP",2.0],["5hQs","SB","SB",121.4,1,8,4,"f","HJ","HJ",2.0],["KcJd","UTG","EP",122.2,1,8,7,"r"],["2d8h","UTG1","EP",102.1,1,8,6,"f"],["4h9s","MP","EP",146.3,1,8,5,"f"],["7s6c","HJ","HJ",154.0,1,8,6,"f","UTG1","EP",2.7],["Tc2h","CO","CO",154.2,1,8,4,"f","HJ","HJ",2.5],["Jd9d","BTN","BTN",154.3,1,8,6,"c","UTG1","EP",2.0],["4s6h","SB","SB",154.5,1,7,2,"f","BTN","BTN",2.7],["4s5s","UTG1","EP",155.3,1,8,7,"f","UTG","EP",2.3],["6cJc","MP","EP",159.3,1,8,5,"f"],["7s8c","CO","CO",159.6,1,8,3,"f"],["8c7c","SB","SB",159.9,1,8,2,"r","BTN","BTN",2.6],["Js3s","UTG","EP",213.5,1,8,7,"f"],["Kd2c","MP","EP",214.2,1,7,5,"f"],["Tc3d","HJ","HJ",210.8,1,7,4,"f"],["Ad4s","CO","CO",216.6,1,8,6,"f","UTG1","EP",2.5],["4s7h","BTN","BTN",216.8,1,8,4,"f","HJ","HJ",2.7],["QsAc","SB","SB",216.9,1,8,2,"r","BTN","BTN",2.6],["7c5c","UTG","EP",217.2,1,8,7,"f"],["AhKh","UTG1","EP",192.6,1,8,6,"r"],["TdJh","MP","EP",192.7,1,8,5,"f"],["Qc4c","HJ","HJ",192.9,1,8,6,"f","UTG1","EP",2.7],["AsQh","CO","CO",226.8,1,8,6,"r","UTG1","EP",2.1],["Ks9s","SB","SB",221.4,1,8,3,"r","CO","CO",2.7],["7sQc","UTG","EP",215.3,1,8,7,"f"],["4sTh","UTG1","EP",216.0,1,8,6,"f"],["QdKh","MP","EP",199.6,1,8,6,"r","UTG1","EP",2.3],["2c3h","HJ","HJ",199.7,1,8,4,"f"],["2d8h","CO","CO",199.8,1,8,6,"f","UTG1","EP",2.5],["9hQs","UTG","EP",200.0,1,7,6,"f"],["ThAd","HJ","HJ",10.7,1,5,4,"j"],["9s6h","CO","CO",10.8,1,5,3,"f"],["9c3d","BTN","BTN",10.9,1,5,2,"f"],["KcJc","HJ","HJ",12.6,1,5,4,"r"],["Ad9s","CO","CO",10.5,1,5,3,"j"],["6hAc","BTN","BTN",10.6,1,5,2,"f"],["Td6c","HJ","HJ",12.6,1,5,4,"f"],["QsJh","CO","CO",12.7,1,5,3,"f"],["6c4c","BTN","BTN",12.9,1,5,2,"f"],["2c9c","UTG","EP",14.8,1,7,6,"f"],["JdJh","MP","EP",6.3,1,7,5,"r"],["3s7s","HJ","HJ",6.4,1,7,4,"f"],["7d8h","CO","CO",6.6,1,7,3,"f"],["5d9s","UTG","EP",8.8,1,8,7,"f"],["3dKc","UTG1","EP",9.0,1,8,6,"f"],["2c2h","MP","EP",9.1,1,9,6,"f"],["4d3s","LJ","EP",9.3,1,9,5,"f"],["8c7s","HJ","HJ",9.4,1,9,4,"f"],["3d5s","BTN","BTN",9.7,1,9,2,"f"],["4cKc","UTG","EP9",12.7,1,9,8,"f"],["9c9h","UTG1","EP",10.0,1,9,7,"j"],["8dJd","MP","EP",10.1,1,9,6,"f"],["Jh4s","UTG","EP9",15.3,1,9,8,"f"],["Jc2c","UTG1","EP",15.4,1,9,7,"f"],["3hQc","MP","EP",15.6,1,9,6,"f"],["Th4d","UTG","EP9",8.0,1,9,8,"f"],["4sQd","BTN","BTN",5.5,1,5,2,"f"],["Qh8d","HJ","HJ",7.4,1,5,4,"f"],["9sJh","CO","CO",7.6,1,5,3,"f"],["8s9c","BTN","BTN",7.7,1,5,2,"f"],["JsKs","HJ","HJ",9.3,1,5,4,"r"],["9d3h","CO","CO",9.5,1,5,3,"f"],["5s6d","BTN","BTN",9.6,1,5,2,"f"],["9c6d","HJ","HJ",11.6,1,5,4,"f"],["Kc9h","CO","CO",11.7,1,5,3,"f"],["4dTs","HJ","HJ",17.3,1,5,4,"f"],["JhTd","CO","CO",17.4,1,5,3,"f"],["Kd6s","UTG","EP",19.5,1,7,6,"f"],["4c8d","MP","EP",19.7,1,7,5,"f"],["2c3h","HJ","HJ",19.8,1,7,4,"f"],["JhTh","HJ","HJ",17.6,1,5,4,"r"],["2dQd","CO","CO",20.2,1,5,3,"f"],["3sJd","LJ","EP",23.8,1,6,5,"f"],["2s6d","HJ","HJ",23.9,1,6,4,"f"],["3h8d","LJ","EP",20.3,1,6,5,"f"],["Ks5s","HJ","HJ",23.9,1,6,4,"r"],["JcJs","CO","CO",21.6,1,6,3,"r"],["4sKc","BTN","BTN",23.8,1,6,2,"r"],["2h7h","BB","BB",26.6,1,6,3,"c","CO","CO",2.0],["ThJh","LJ","EP",24.3,1,6,5,"r"],["Ah9h","HJ","HJ",24.7,1,7,4,"r"],["9s6c","CO","CO",25.8,1,7,3,"f"],["6c6h","SB","SB",24.9,1,7,1,"j"],["6dQd","UTG","EP",23.6,1,7,6,"r"],["5cAd","MP","EP",23.8,1,7,5,"f"],["Kh2c","HJ","HJ",30.9,1,7,4,"r"],["8h2h","CO","CO",31.0,1,7,3,"f"],["Kh7c","BTN","BTN",31.1,1,7,6,"f","UTG","EP",2.0],["7cJd","SB","SB",31.8,1,7,6,"f","UTG","EP",2.0],["ThAd","BB","BB",35.4,1,7,3,"c","CO","CO",2.0],["Qc9d","UTG","EP",35.6,1,7,6,"f"],["JcJd","MP","EP",17.2,1,7,5,"r"],["8c5d","HJ","HJ",17.3,1,7,4,"f"],["Kc6h","CO","CO",17.5,1,7,3,"f"],["2dJh","UTG","EP",18.8,1,7,6,"f"],["3d8c","MP","EP",18.9,1,7,5,"f"],["Jh9c","HJ","HJ",21.1,1,7,4,"r"],["4d3h","CO","CO",21.2,1,8,3,"f"],["9sQh","BB","BB",28.0,1,8,4,"c","HJ","HJ",2.0],["Qh8s","UTG","EP",28.1,1,7,6,"f"],["Qc7s","CO","CO",35.3,1,5,3,"f"],["Qd6d","CO","CO",35.5,1,6,5,"f","LJ","EP",2.0],["8dQs","BB","BB",39.9,1,8,3,"c","CO","CO",2.0],["9c7h","UTG","EP",40.1,1,8,7,"f"],["4c6d","MP","EP",40.3,1,7,5,"f"],["3sTc","HJ","HJ",40.4,1,7,5,"f","MP","EP",2.0],["TcKh","BTN","BTN",54.2,1,7,6,"f","UTG","EP",2.0],["7c9c","SB","SB",52.3,1,7,1,"r"],["5c5d","BB","BB",47.2,1,7,2,"c","BTN","BTN",2.0],["4s7s","UTG","EP",47.4,1,8,7,"f"],["8dJs","UTG1","EP",47.5,1,8,7,"f","UTG","EP",2.0],["7s2s","MP","EP",47.7,1,8,7,"f","UTG","EP",2.3],["8dTd","CO","CO",54.8,1,8,3,"r"],["5hKc","BTN","BTN",54.9,1,8,3,"f","CO","CO",2.0],["Kd7c","SB","SB",55.6,1,8,6,"f","UTG1","EP",2.0],["2h2d","BB","BB",62.2,1,8,1,"c","SB","SB",3.5],["7hKh","UTG","EP",67.6,1,8,7,"r"],["8hTh","SB","SB",48.2,1,6,1,"r"],["4s5d","UTG","EP",30.3,1,8,7,"f"],["Ac6s","MP","EP",20.8,1,8,5,"c"],["2s4h","HJ","HJ",21.0,1,8,4,"f"],["TcQc","SB","SB",21.4,1,7,1,"r"],["JcQs","UTG","EP",25.3,1,7,6,"r"],["As4c","MP","EP",26.4,1,7,6,"f","UTG","EP",2.0],["6cJs","CO","CO",23.4,1,8,3,"r"],["3c4d","BTN","BTN",24.5,1,8,2,"r"],["ThAs","SB","SB",28.7,1,8,1,"j"],["9c8d","UTG","EP",29.0,1,8,7,"f"],["4s5c","MP","EP",27.0,1,7,5,"f"],["5dQs","HJ","HJ",27.1,1,7,4,"r"],["2cJh","CO","CO",27.3,1,7,5,"f","MP","EP",2.5],["Qc6h","BTN","BTN",33.4,1,7,4,"f","HJ","HJ",2.5],["6s3h","UTG","EP",34.8,1,7,6,"f"],["Jh8s","UTG1","EP",30.0,1,8,6,"f"],["2s9d","MP","EP",30.2,1,8,5,"f"],["3h3d","HJ","HJ",30.3,1,8,6,"f","UTG1","EP",2.0],["6h9d","CO","CO",28.4,1,8,3,"r"],["3dTc","SB","SB",34.2,1,8,2,"f","BTN","BTN",2.0],["2cTs","UTG","EP",34.9,1,8,7,"f"],["7dAc","UTG1","EP",35.0,1,8,6,"r"],["3hTh","MP","EP",35.2,1,8,5,"r"],["JdKc","HJ","HJ",35.3,1,8,4,"r"],["As9h","BTN","BTN",42.7,1,8,3,"c","CO","CO",2.0],["4h9h","SB","SB",42.8,1,8,5,"f","MP","EP",2.3],["Kh6c","BB","BB",43.5,1,8,5,"f","MP","EP",2.0],["As6s","UTG","EP",44.6,1,8,7,"r"],["Kd4s","UTG1","EP",44.8,1,8,6,"f"],["Qd7d","MP","EP",44.9,1,8,7,"f","UTG","EP",2.0],["7s5d","CO","CO",47.2,1,8,4,"f","HJ","HJ",2.0],["QdKd","CO","CO",84.2,1,7,4,"c","HJ","HJ",2.0],["5cQc","BTN","BTN",98.4,1,7,4,"f","HJ","HJ",2.1],["4h6d","SB","SB",99.0,1,7,5,"f","MP","EP",2.0],["4c4s","UTG","EP",101.4,1,8,7,"r"],["4h9s","MP","EP",101.5,1,7,6,"f","UTG","EP",2.0],["Th9h","HJ","HJ",103.7,1,7,6,"c","UTG","EP",2.0],["4cTd","BTN","BTN",104.0,1,7,2,"f"],["2cJd","SB","SB",104.6,1,7,1,"f"],["2d9c","UTG","EP",103.4,1,7,6,"f"],["8dAc","MP","EP",124.2,1,7,5,"f"],["QdTd","MP","EP",126.9,1,8,5,"r"],["Tc8c","HJ","HJ",127.0,1,8,6,"f","UTG1","EP",2.0],["9d9h","UTG","EP",126.6,1,8,7,"r"],["Kc8c","UTG1","EP",122.9,1,8,6,"r"],["Qh5h","MP","EP",123.1,1,8,5,"f"],["4dKh","HJ","HJ",154.0,1,8,4,"f"],["2d6c","CO","CO",154.1,1,8,3,"f"],["3s5d","BTN","BTN",154.3,1,8,7,"f","UTG","EP",2.0],["Qd4s","BB","BB",156.1,1,7,3,"f","CO","CO",2.0],["9hKd","UTG","EP",122.7,1,8,7,"f"],["4h6d","HJ","HJ",124.5,1,7,4,"f"],["TdJd","CO","CO",124.7,1,7,5,"c","MP","EP",2.0],["QsKh","BTN","BTN",124.8,1,7,2,"r"],["Jc7s","UTG","EP",156.5,1,8,7,"f"],["5c4h","UTG1","EP",157.2,1,8,6,"f"],["Jh7c","MP","EP",158.3,1,8,5,"f"],["9d4c","HJ","HJ",158.5,1,8,4,"f"],["8dKd","CO","CO",158.6,1,8,3,"r"],["8h3h","UTG","EP",151.8,1,8,7,"f"],["7h3h","UTG1","EP",152.4,1,8,6,"f"],["Jh5h","HJ","HJ",147.0,1,8,4,"f"],["2s6h","CO","CO",147.1,1,8,3,"f"],["Ks8s","BTN","BTN",147.3,1,8,7,"f","UTG","EP",2.1],["8dTh","SB","SB",144.7,1,8,4,"f","HJ","HJ",2.1],["4sQd","UTG","EP",117.1,1,7,6,"f"],["Ks6h","MP","EP",117.3,1,8,5,"f"],["QsJd","HJ","HJ",134.2,1,8,4,"r"],["9sAh","BTN","BTN",65.5,1,8,4,"c","HJ","HJ",2.0],["5hQd","SB","SB",65.7,1,8,1,"c"],["6hQc","BB","BB",66.3,1,8,5,"f","MP","EP",2.0],["5s8h","UTG","EP",67.4,1,8,7,"f"],["JdJs","UTG1","EP",67.6,1,8,6,"r"],["7cQd","MP","EP",67.7,1,8,5,"f"],["TdAs","HJ","HJ",67.9,1,8,4,"r"],["Jh6h","CO","CO",68.0,1,8,5,"f","MP","EP",2.0],["Jh4c","BTN","BTN",68.2,1,8,6,"f","UTG1","EP",2.0],["AhJd","SB","SB",68.3,1,8,1,"r"],["4c7c","BB","BB",68.9,1,7,2,"c","BTN","BTN",2.0],["8s4c","UTG","EP",81.6,1,7,6,"f"],["QhTc","MP","EP",81.7,1,7,5,"r"],["Ts3h","HJ","HJ",81.9,1,7,4,"f"],["Jc2c","CO","CO",82.0,1,8,3,"r"],["5c3s","BTN","BTN",82.2,1,8,4,"f","HJ","HJ",2.0],["8d7s","SB","SB",82.3,1,8,3,"f","CO","CO",2.0],["2d5d","UTG","EP",85.1,1,8,7,"f"],["5c7h","UTG1","EP",85.3,1,8,6,"f"],["9sJs","MP","EP",85.4,1,8,5,"r"],["AdKd","HJ","HJ",85.6,1,8,4,"r"],["Ks5c","CO","CO",85.7,1,8,3,"f"],["7s7c","BTN","BTN",75.3,1,8,3,"c","CO","CO",4.0],["JhKs","SB","SB",75.5,1,8,4,"c","HJ","HJ",2.0],["3s4d","UTG","EP",81.2,1,8,7,"f"],["Qd2s","UTG1","EP",81.3,1,8,6,"f"],["Qd9d","MP","EP",81.5,1,8,7,"f","UTG","EP",2.0],["Qc4d","HJ","HJ",97.9,1,8,4,"f"],["7d9d","CO","CO",98.0,1,8,5,"f","MP","EP",2.0],["Jd6s","BTN","BTN",98.2,1,8,4,"f","HJ","HJ",2.0],["4c2s","UTG","EP",102.2,1,8,7,"f"],["7sAh","UTG1","EP",102.3,1,8,6,"f"],["9d5d","MP","EP",103.0,1,8,6,"f","UTG1","EP",2.0],["9c6c","HJ","HJ",104.1,1,8,4,"r"],["Ad7d","UTG","EP",89.6,1,8,7,"r"],["Ks7d","UTG1","EP",89.8,1,8,6,"f"],["2c9c","HJ","HJ",108.1,1,8,4,"f"],["Kc9c","CO","CO",135.3,1,8,3,"r"],["9c9s","BTN","BTN",139.5,1,8,3,"r","CO","CO",4.0],["2c3s","SB","SB",139.6,1,7,1,"f"],["Tc5s","UTG","EP",141.4,1,8,7,"f"],["8hTc","UTG1","EP",141.6,1,8,6,"f"],["3h6c","HJ","HJ",141.9,1,8,4,"f"],["3sAs","CO","CO",142.0,1,7,3,"r"],["Th9h","BTN","BTN",142.2,1,7,6,"c","UTG","EP",2.0],["Jc2h","SB","SB",142.3,1,7,4,"f","HJ","HJ",2.2],["5h7d","UTG","EP",108.8,1,8,7,"f"],["Ad9s","UTG1","EP",108.9,1,8,6,"r"],["2hTh","MP","EP",111.2,1,8,5,"f"],["QcKd","BTN","BTN",101.9,1,8,2,"r"],["Qc2d","UTG","EP",106.9,1,7,6,"f"],["Ts2d","MP","EP",109.3,1,7,5,"f"],["Tc4d","HJ","HJ",109.9,1,7,4,"f"],["7cQs","CO","CO",111.1,1,7,3,"f"],["6c2c","UTG","EP",111.8,1,8,7,"f"],["Td2d","UTG","EP",116.1,1,7,6,"f"],["7dQh","HJ","HJ",118.4,1,8,4,"f"],["KdJd","MP","EP",170.4,1,7,5,"r"],["3h7c","UTG","EP",251.9,1,7,6,"f"],["5d8d","MP","EP",252.1,1,7,5,"r"],["3s7s","HJ","HJ",252.2,1,7,6,"f","UTG","EP",4.55],["Jh6c","BTN","BTN",121.0,1,8,3,"f","CO","CO",2.0],["TcAs","SB","SB",122.2,1,7,6,"r","UTG","EP",2.2],["Js2h","UTG","EP",122.5,1,8,7,"f"],["QdJd","UTG1","EP",122.6,1,8,6,"r"],["AcQd","CO","CO",131.8,1,6,3,"r"],["6cQd","UTG","EP",160.4,1,7,6,"f"],["Ad5s","MP","EP",160.5,1,8,6,"f","UTG1","EP",2.0],["AsQc","HJ","HJ",160.7,1,8,5,"r","MP","EP",2.0],["4sQd","CO","CO",160.8,1,8,3,"f"],["9hAc","SB","SB",165.8,1,8,1,"r"],["8d4h","UTG","EP",166.1,1,8,7,"f"],["Qs6s","UTG1","EP",166.3,1,8,6,"f"],["JdQc","MP","EP",166.4,1,8,5,"r"],["2sQc","SB","SB",150.8,1,8,1,"j"],["JdAh","UTG","EP",151.6,1,8,7,"r"],["7hAd","UTG1","EP",152.7,1,8,6,"f"],["8d2h","MP","EP",152.9,1,8,5,"f"],["Th6c","CO","CO",153.2,1,8,7,"f","UTG","EP",2.0],["AdKc","MP","EP",158.3,1,8,5,"r"],["6s5c","HJ","HJ",211.2,1,8,4,"f"],["8d5h","CO","CO",211.3,1,7,3,"f"],["6c4d","SB","SB",101.3,1,8,6,"f","UTG1","EP",2.2],["5dQs","UTG","EP",102.6,1,8,7,"f"],["QcQd","UTG1","EP",86.0,1,8,6,"r"],["5c9s","MP","EP",86.2,1,8,5,"f"],["2dQs","HJ","HJ",86.3,1,8,7,"f","UTG","EP",2.5],["Ts5c","BB","BB",105.7,1,8,7,"f","UTG","EP",2.0],["Ks6d","UTG","EP",105.9,1,8,7,"f"],["2s3s","UTG1","EP",106.0,1,8,6,"f"],["2cKd","MP","EP",106.2,1,8,5,"f"],["3s5d","CO","CO",106.3,1,7,6,"f","UTG","EP",2.5],["Qs6s","SB","SB",107.1,1,8,2,"f","BTN","BTN",2.0],["As8s","UTG","EP",115.4,1,8,7,"r"],["TcKh","UTG1","EP",112.9,1,8,6,"r"],["4hTd","MP","EP",141.2,1,8,5,"f"],["Kh3h","HJ","HJ",141.4,1,8,4,"f"],["9d4c","CO","CO",141.6,1,8,7,"f","UTG","EP",2.0],["2c8s","SB","SB",141.9,1,7,3,"f","CO","CO",2.5],["Jc7c","BB","BB",136.8,1,7,4,"c","HJ","HJ",2.2],["6sJc","UTG1","EP",136.9,1,8,6,"f"],["3hJc","MP","EP",137.1,1,8,5,"f"],["4d2c","HJ","HJ",137.2,1,8,5,"f","MP","EP",2.0],["8h4d","CO","CO",137.3,1,8,3,"f"],["7dTs","BTN","BTN",137.5,1,8,4,"f","HJ","HJ",2.2]];

// grade a real spot against the same models the coach uses: Nash push/fold up to 15BB, Nash + opening table at 15-25BB, range tables deeper
const RCAT = { EP: "EP", HJ: "HJ", CO: "CO", BTN: "BTN", SB: "SB", BB: "BB" };
function realSpot(r) {
  const [cc, pos, cat, eff, an, n, bh, hero, op, ocat, osz] = r;
  const c = [cc.slice(0, 2), cc.slice(2, 4)], k = DR.key(c[0][0], c[1][0], c[0][1] === c[1][1]), i = S.idxOf[k];
  const w = { fold: 0, call: 0, raise: 0, jam: 0 };
  let model, opts, extra = "";
  if (!op) {
    let tab = DR.RFI[cat === "EP" && bh >= 6 ? "EP9" : cat] || DR.RFI.EP;
    let rw = wIn(tab, k);
    if (an && cat !== "SB") rw = wIn(LIVE.open(Math.max(2, bh), eff).m, k);
    if (an && cat === "SB" && eff > 18 && eff <= 100) {
      const x = SBM.mix(eff).m[k];
      model = "sbm"; w.fold = x.fold; w.call = x.call; w.raise = x.raise; w.jam = x.jam;
      if (eff <= 25 && w.jam < 0.25 && S.inPush(an, Math.max(1, Math.min(8, bh)), i, Math.round(eff))) { const sc = 0.75 / (1 - w.jam); w.fold *= sc; w.call *= sc; w.raise *= sc; w.jam = 0.25; } // all-in is +EV by Nash (chip EV) here
      opts = [["fold", "פולד"], ["call", "לימפ"], ["raise", `רייז ${SBM.mix(eff).size}BB`]].concat(eff <= 35 ? [["jam", "אול-אין"]] : []);
    } else if (eff <= 15) {
      const st = Math.max(2, Math.round(eff)), vd = S.pushVerdict(i, Math.max(1, Math.min(8, bh)), st, an, CLOSE), ev = vd.r, diff = vd.d;
      model = "nash"; extra = { ev, diff, st, oc: vd.oc };
      if (vd.both) { w.jam = 0.5; w.fold = 0.5; } else if (vd.right === "jam") w.jam = 1; else w.fold = 1;
      // a small raise is fine with the strongest hands even short
      if (w.jam === 1 && eff > 10 && rw >= 0.9 && /^(AA|KK|QQ|AKs|AKo)$/.test(k)) w.raise = 0.5;
      opts = [["fold", "פולד"], ["raise", "רייז 2BB"], ["jam", "אול-אין"]];
    } else if (eff <= 25) {
      model = "mid";
      const jam = S.inPush(an, Math.max(1, Math.min(8, bh)), i, Math.round(eff));
      w.raise = rw; if (jam && rw < 0.9) w.jam = Math.max(0.5, 1 - rw); w.fold = Math.max(0, 1 - Math.max(w.raise, w.jam));
      opts = [["fold", "פולד"], ["raise", "רייז 2BB"], ["jam", "אול-אין"]];
    } else {
      model = "deep";
      w.raise = rw; if (cat === "SB" && an && rw < 0.9) w.call = Math.min(1 - rw, wIn(DR.SBL, k));
      w.fold = Math.max(0, 1 - w.raise - w.call);
      opts = cat === "SB" ? [["fold", "פולד"], ["call", "לימפ"], ["raise", "רייז"]] : [["fold", "פולד"], ["raise", eff < 60 ? "רייז 2BB" : `רייז ${cat === "BTN" ? "2.2" : "2.3"}BB`]];
    }
  } else {
    model = "vs";
    const grp = ["EP", "HJ", "CO", "BTN"].includes(ocat) ? ocat : "SB";
    const tk = cat === "BB" ? "BB:" + grp : cat === "SB" ? "SB:" + (grp === "SB" ? "BTN" : grp) : "IP:" + (grp === "SB" ? "BTN" : grp);
    const T = DR.VS[tk] || DR.VS["IP:CO"];
    const B = !an || (cat === "BB" && grp === "SB") || eff > 150 ? null : cat === "BB" ? BBD.weights(grp, osz, eff) : eff > 25 && ocat !== "SB" ? T3.open(cat, grp, osz, eff) : null;
    if (B) { const x = B.w[i]; w.raise = x.raise; w.call = x.call; w.jam = x.jam; model = "bbd"; extra = B; }
    else {
    w.raise = wIn(T[0], k); w.call = wIn(T[1], k);
    if (cat === "BB" && an && osz <= 2.6) w.call = Math.max(w.call, wIn(DR.BBA[["EP", "HJ"].includes(grp) ? "early" : "late"], k) * (osz <= 2.2 ? 1 : 0.8));
    w.call = Math.min(w.call, 1 - Math.min(1, w.raise));
    if (osz > 3.2) w.call *= Math.max(0.35, 3 / osz);
    }
    w.fold = Math.max(0, 1 - w.raise - w.call - w.jam);
    opts = [["fold", "פולד"], ["call", cat === "BB" ? "משלם (הגנה)" : "משלם"], ["raise", "3-bet"]];
    if (B ? B.jam > 1 : w.jam > 0.005) opts.push(["jam", "אול-אין"]); // the button depends on the spot, not on the hand
  }
  const best = Object.keys(w).sort((x, y) => w[y] - w[x])[0];
  return { c, k, i, pos, cat, eff, an, n, bh, hero, op, ocat, osz, w, best, model, extra, opts };
}
// real tournament postflop spots: hero (heads-up) facing a bet. [hole, board, pot before bet (BB), bet (BB), stack behind (BB), hero pos, villain pos, hero preflop role, villain preflop role, action taken]
function eqVsRange(hole, board, cut, keep, N, rnd) {
  const known = new Set([...hole, ...board]);
  const rest = []; for (const su of "shdc") for (const r of GTO.RK) { const c = r + su; if (!known.has(c)) rest.push(c); }
  let pool = GTO.combos.filter((c) => c.p <= cut && !known.has(c.a) && !known.has(c.b));
  if (keep) { const f = pool.filter((c) => keep([c.a, c.b])); if (f.length > 10) pool = f; }
  let win = 0;
  for (let it = 0; it < N; it++) {
    const cb = pool[(rnd() * pool.length) | 0], used = new Set([cb.a, cb.b]), run = [];
    while (run.length < 5 - board.length) { const c = rest[(rnd() * rest.length) | 0]; if (!used.has(c)) { used.add(c); run.push(c); } }
    const full = board.concat(run), d = cmp(best7(hole.concat(full)), best7([cb.a, cb.b].concat(full)));
    win += d > 0 ? 1 : d === 0 ? 0.5 : 0;
  }
  return win / N;
}
// does a hand continue vs a flop bet: any pair or better, or a flush / open-ended straight draw, or two overcards with an ace
function continues(h, board) {
  if (GTO.made(h, board) >= 0.26) return true;
  const all = h.concat(board), suits = {}; all.forEach((c) => (suits[c[1]] = (suits[c[1]] || 0) + 1));
  if (h.some((c) => suits[c[1]] >= 4)) return true;
  const RK = "23456789TJQKA", v = [...new Set(all.map((c) => RK.indexOf(c[0])))].sort((a, b) => a - b);
  for (let i = 0; i + 3 < v.length; i++) if (v[i + 3] - v[i] === 3 && v[i] > 0 && v[i + 3] < 12) return true;
  return h.some((c) => c[0] === "A");
}
function whySpot(seed) {
  const rnd = rng(seed);
  const RKS = "23456789TJQKA", deal = (n, used) => { const u = new Set(used), o = []; while (o.length < n) { const c = RKS[(rnd() * 13) | 0] + "shdc"[(rnd() * 4) | 0]; if (!u.has(c)) { u.add(c); o.push(c); } } return o; };
  let hole, board, k = 0;
  do { hole = deal(2, []); k++; } while (GTO.pct[GTO.key(hole[0], hole[1])] > 0.45 && k < 200); // a hand the button opens
  board = deal(3, hole);
  const all = eqVsRange(hole, board, 0.6, null, 700, rnd), call = eqVsRange(hole, board, 0.6, (h) => continues(h, board), 700, rnd);
  const right = call >= 0.5 ? "value" : all < 0.4 ? "bluff" : "check";
  return { hole, board, all, call, right };
}
// whybet mixes: value line at call-equity >= 50%, bluff line under 40% vs the whole range; near those lines both actions are played
function whyLvl(x, c) {
  if (c === x.right) return "best";
  if (x.right === "value") return c === "check" ? (x.call < 0.56 ? "good" : "inacc") : "mistake";
  if (x.right === "bluff") return c === "check" ? (x.all >= 0.35 ? "good" : "inacc") : "mistake";
  if (c === "value") return x.call >= 0.45 ? "good" : x.call >= 0.35 ? "inacc" : "mistake";
  return x.all < 0.44 ? "good" : "mistake";
}
function realPick() {
  // prefer spots where the decision is not trivial (a mixed or borderline hand)
  let best = 0, bw = -1;
  for (let t = 0; t < 30; t++) {
    const j = Math.floor(R() * REAL.length), x = realSpot(REAL[j]);
    // best: a clear answer that is not "fold trash" (the student must find the action); some mixed spots too
    const mx = Math.max(...Object.values(x.w)), trash = x.w.fold > 0.97 && !/^(\w)\1$|^A|^K.s|s$/.test(x.k);
    const prem = /^(AA|KK|QQ|JJ|TT|AKs|AKo|AQs)$/.test(x.k);
    const sc = (trash ? 0.15 : prem ? 0.2 : mx >= 0.7 ? (x.best === "fold" ? 0.8 : 1) : 0.55) * (0.5 + R());
    if (sc > bw) { bw = sc; best = j; }
  }
  return best;
}
GYM._real = () => REAL.map(realSpot); // used by tests / analysis (GYM._realp comes with the level 2 lab file)
GYM.state = LS.get("op_gym", null) || { v: 1, level: 1, xp: 0, streak: 0, lastDay: "", days: {}, mods: {}, review: [], goal: 20 };
GYM.save = () => { LS.set("op_gym", GYM.state); GYM.sync(); };
let syncT = null;
GYM.sync = () => {
  clearTimeout(syncT);
  syncT = setTimeout(() => { fetch("/api/me/gym", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ data: GYM.state }) }).catch(() => {}); }, 1500);
};
GYM.pull = async () => {
  try {
    const r = await fetch("/api/me/gym", { credentials: "same-origin" }); if (!r.ok) return;
    const j = await r.json(); if (!j || !j.ok || !j.data) return;
    const a = GYM.state, b = j.data;
    if ((b.xp || 0) > (a.xp || 0)) { GYM.state = b; LS.set("op_gym", b); }
  } catch (e) {}
};
const today = () => new Date().toISOString().slice(0, 10);
GYM.addReview = (item) => {
  const st = GYM.state;
  const id = item.mod + ":" + JSON.stringify(item.p);
  if (st.review.some((r) => r.id === id)) return;
  st.review.push({ id, mod: item.mod, p: item.p, box: 0, due: Date.now(), src: item.src || "gym" });
  if (st.review.length > 200) st.review.shift();
  GYM.save();
};
GYM.dueReviews = () => GYM.state.review.filter((r) => r.due <= Date.now());

/* ---- seeded random (shareable challenges) ---- */
function rng(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
let R = Math.random;
const ri = (a, b) => a + Math.floor(R() * (b - a + 1));
const pick = (arr) => arr[Math.floor(R() * arr.length)];

const GEN = {
  push(lv) {
    const behind = lv === 1 ? pick([1, 1, 2, 3]) : ri(1, 8);
    const ante = lv === 1 ? 0 : (R() < 0.6 ? 1 : 0);
    const stArr = S.stacks.filter((x) => x >= (lv === 1 ? 5 : 2) && x <= (lv === 1 ? 15 : lv === 3 ? 25 : 20));
    const st = pick(stArr);
    // prefer hands near the edge of the range: that is where students learn
    let best = null, bw = -1;
    for (let k = 0; k < 24; k++) {
      const i = ri(0, 168), t = S.pushMax(ante, behind, i);
      const w = (t === 0 ? 0.15 : 1 / (1 + Math.abs(t - st))) * (0.5 + R());
      if (w > bw) { bw = w; best = i; }
    }
    return { mod: "push", p: { behind, ante, st, i: best } };
  },
  call(lv) {
    const behind = lv === 1 ? 1 : pick([1, 2, 3, 4]);
    const ante = lv === 1 ? 0 : (R() < 0.6 ? 1 : 0);
    const st = pick(S.stacks.filter((x) => x >= 5 && x <= (lv === 1 ? 15 : 20)));
    let best = null, bw = -1;
    for (let k = 0; k < 24; k++) {
      const i = ri(0, 168), t = S.callMax(ante, behind, 1, i);
      const w = (t === 0 ? 0.2 : 1 / (1 + Math.abs(t - st))) * (0.5 + R());
      if (w > bw) { bw = w; best = i; }
    }
    return { mod: "call", p: { behind, ante, st, i: best, cb: 1 } };
  },
  odds(lv) {
    const pot = pick([4, 6, 8, 10, 12, 15, 20, 24, 30]);
    const frac = pick(lv === 1 ? [0.33, 0.5, 0.75, 1] : [0.25, 0.33, 0.5, 0.66, 0.75, 1, 1.5, 2]);
    const kind = lv === 1 ? "need" : lv === 3 ? pick(["need", "mdf", "bluff", "bluff"]) : pick(["need", "need", "mdf"]);
    return { mod: "odds", p: { pot, bet: Math.round(pot * frac * 10) / 10, kind } };
  },
  equity(lv) {
    // level 2+: half the questions are a hand against a push range (Nash, by position and depth)
    if (lv >= 2 && R() < 0.5) return { mod: "equity", p: { a: ri(0, 168), behind: pick([1, 2, 3, 5, 7]), st: pick([6, 8, 10, 12, 15]), vr: 1 } };
    let a, b, k = 0;
    do { a = ri(0, 168); b = ri(0, 168); k++; } while ((a === b || S.W[a * 169 + b] === 0) && k < 50);
    return { mod: "equity", p: { a, b } };
  },
  whybet(lv) { return { mod: "whybet", p: { s: ri(1, 1e9) } }; },
  pro(lv) {
    const fresh = (i) => !PRO_SEEN.includes(i), all = PROH.map((h, i) => i);
    let own = all.filter((i) => PROH[i].lv === lv && fresh(i)), low = all.filter((i) => PROH[i].lv < lv && fresh(i));
    if (!own.length && !low.length) { PRO_SEEN.length = 0; own = all.filter((i) => PROH[i].lv === lv); low = all.filter((i) => PROH[i].lv < lv); }
    const i = pick(own.length && (!low.length || R() < 0.75) ? own : low);
    PRO_SEEN.push(i); if (PRO_SEEN.length > 9) PRO_SEEN.shift();
    return { mod: "pro", p: { i } };
  },
  real(lv) { return { mod: "real", p: { j: realPick() } }; },
  cash(lv) {
    // a hand near the edge of the range teaches more than an obvious one: trash only now and then
    const pickI = (wf) => {
      let best = 0, bw = -1;
      for (let k = 0; k < 30; k++) {
        const i = ri(0, 168), key = S.classes[i], w = wf(key), wide = DR.CASH.RFI.BTN[key] || 0;
        const sc = (w > 0 && w < 1 ? 3 : w >= 1 ? 1.2 : wide > 0 ? 1 : 0.15) * (0.5 + R());
        if (sc > bw) { bw = sc; best = i; }
      }
      return best;
    };
    if (lv < 2 || R() < 0.5) {
      const pos = pick(["EP", "HJ", "CO", "BTN", "SB"]);
      return { mod: "cash", p: { t: "open", pos, i: pickI((k) => DR.CASH.RFI[pos][k] || 0) } };
    }
    const AFTER = { EP: ["HJ", "CO", "BTN"], HJ: ["CO", "BTN"], CO: ["BTN"] };
    const op = pick(["EP", "HJ", "CO", "BTN", "SB"]);
    const seats = (op === "SB" ? ["BB"] : op === "BTN" ? ["SB", "BB"] : ["SB", "BB"].concat(AFTER[op], AFTER[op]));
    const me = pick(seats), g = me === "BB" || me === "SB" ? me : "IP";
    const V = DR.CASH.VS[g + ":" + op];
    return { mod: "cash", p: { t: "vs", op, me, g, i: pickI((k) => Math.min(1, (V[0][k] || 0) + (V[1][k] || 0))) } };
  },
};

// level 2-3 lab modules are not in the page: the server sends /api/content/gym/2.js and 3.js only to accounts
// whose tier opens that level, and they plug into GEN / BUILDX here
const BUILDX = {};
const GYMX = (OPRO._gym = { have: {}, asked: {} });
GYMX.add = (lv, f) => {
  try {
    const x = f({ S, DR, ICM, BX, GYM, R: () => R, setR: (f) => { R = f; }, pick, ri, wIn, sampleCards, ISO, pct, posName, rng, gridHTML, SRC, BBD, RS, T3, drillGrade, cashSplit });
    Object.assign(GEN, x.GEN); Object.assign(BUILDX, x.BUILD); GYMX.have[lv] = true;
    try { if (!RUN.list.length) GYM.render(); } catch (e) {}
  } catch (e) { console.warn("gym level " + lv, e); }
};
GYMX.load = (tier) => {
  for (let lv = 2; lv <= Math.min(3, tier || 1); lv++) {
    if (GYMX.have[lv] || GYMX.asked[lv]) continue;
    GYMX.asked[lv] = true;
    const sc = document.createElement("script");
    sc.src = "/api/content/gym/" + lv + ".js"; sc.async = true;
    sc.onerror = () => { GYMX.asked[lv] = false; };
    document.head.appendChild(sc);
  }
};
const hasMod = (m) => !!GEN[m];
/* ---- build a playable question from params ---- */
function build(sp) {
  if (BUILDX[sp.mod]) return BUILDX[sp.mod](sp);
  const p = sp.p;
  if (sp.mod === "push") {
    const key = S.classes[p.i], cards = sampleCards(key), pos = posName(p.behind, p.behind >= 5 ? 9 : 6);
    const vd = S.pushVerdict(p.i, p.behind, p.st, p.ante, CLOSE), r = vd.r, right = vd.right, out = vd.oc === "out";
    return {
      sp, title: "פוש או פולד?",
      ctx: `${p.ante ? "טורניר עם אנטה BB. " : "טורניר בלי אנטה. "}כולם קיפלו אליך ב-<b>${pos}</b>. נשארו <b>${p.behind}</b> שחקנים אחריך. הערימה האפקטיבית <b>${p.st}BB</b>.`,
      cards, opts: [["jam", "אול-אין"], ["fold", "פולד"]], right,
      explain(choice) {
        const thr = S.pushMax(p.ante, p.behind, p.i), diff = r.ev - r.fold, oc = vd.oc === "cut", close = vd.both;
        return {
          ok: choice === right || close, close: close && choice !== right, loss: choice === right || close || out ? 0 : Math.abs(diff), src: "chip",
          html: `<p>${key} מ-${pos}: ${thr ? `בטווח הפוש עד <b>${thr}BB</b>` : "<b>לא בטווח הפוש</b> בשום עומק"}. ב-${p.st}BB ${right === "jam" ? "עושים פוש" : "מקפלים"}.${out ? " " + S.OC_OUT : oc ? " " + S.OC_TXT : close ? " <b>שתי הפעולות כמעט שוות</b>, אז שתיהן נחשבות נכונות." : ""}</p>
                 <p>אול-אין: <b>${bbf(r.ev)}</b>. פולד: <b>${bbf(r.fold)}</b>. ההפרש ${Math.abs(diff).toFixed(2)}BB.</p>
                 <p class="opr-note">משלמים לך ב-${pct(r.pCall)} מהפעמים, ועם תשלום יש לך ${pct(r.eqCalled)} אקוויטי. מודל: נאש, chip EV, בלי ICM.</p>
                 <div class="opr-grid">${gridHTML((i) => ({ cls: (S.inPush(p.ante, p.behind, i, p.st) ? "in" : "") + (i === p.i ? " me" : "") }))}</div>`,
        };
      },
    };
  }
  if (sp.mod === "call") {
    const key = S.classes[p.i], cards = sampleCards(key), pos = posName(p.behind, p.behind >= 5 ? 9 : 6);
    const r = S.evCall(p.i, p.behind, p.st, p.ante, p.cb), right = r.ev > r.fold ? "call" : "fold";
    return {
      sp, title: "משלם או פולד?",
      ctx: `${p.ante ? "טורניר עם אנטה BB.\u200f " : ""}<b>${pos}</b> עושה פוש ראשון לקופה, <b>${p.st}BB</b> אפקטיבי. כולם קיפלו ואתה ב-<b>BB</b>.`,
      cards, opts: [["call", "משלם"], ["fold", "פולד"]], right,
      explain(choice) {
        const close = Math.abs(r.ev - r.fold) < CLOSE;
        return {
          ok: choice === right || close, close: close && choice !== right, loss: choice === right || close ? 0 : Math.abs(r.ev - r.fold), src: "chip",
          html: `${close ? "<p><b>שתי הפעולות כמעט שוות</b>, אז שתיהן נחשבות נכונות.</p>" : ""}<p>הטווח של ${pos} ב-${p.st}BB לפי נאש: <b>${pct(r.rangePct)}</b> מהידיים. ל-${key} יש מולו <b>${pct(r.eq)}</b>.</p>
                 <p>מחיר הקופה דורש <b>${pct(r.need)}</b>. ה-EV של תשלום ${bbf(r.ev)} לעומת ${bbf(r.fold)} בפולד.</p>
                 <div class="opr-grid"><div class="opc-t">טווח הפוש של היריב</div>${gridHTML((i) => ({ cls: (S.inPush(p.ante, p.behind, i, p.st) ? "in" : "") + (i === p.i ? " me" : "") }))}</div>`,
        };
      },
    };
  }
  if (sp.mod === "odds") {
    const need = p.bet / (p.pot + 2 * p.bet), mdf = p.pot / (p.pot + p.bet);
    const val = p.kind === "mdf" ? mdf : need; // bluff share on the river = the caller's needed equity
    const ans = Math.round(val * 100);
    const set = new Set([ans]); const cand = [ans - 15, ans - 10, ans - 7, ans + 7, ans + 10, ans + 15, ans - 20, ans + 20].filter((x) => x > 2 && x < 98);
    while (set.size < 4 && cand.length) set.add(cand.splice(Math.floor(R() * cand.length), 1)[0]);
    const opts = [...set].sort((a, b) => a - b).map((x) => [String(x), x + "%"]);
    return {
      sp, title: p.kind === "need" ? "כמה אקוויטי צריך?" : p.kind === "bluff" ? "כמה בלופים בהימור הזה?" : "כמה צריך להגן (MDF)?",
      ctx: p.kind === "bluff" ? `ריבר. בקופה <b>${p.pot}BB</b> ואתה מהמר <b>${p.bet}BB</b> עם טווח פולרייזד. איזה אחוז מטווח ההימור יכול להיות בלופים כדי שהיריב יהיה אדיש לתשלום?` : p.kind === "need" ? `בקופה <b>${p.pot}BB</b>. היריב מהמר <b>${p.bet}BB</b>. כמה אקוויטי צריך כדי ששילום יהיה רווחי?` : `בקופה <b>${p.pot}BB</b>. היריב מהמר <b>${p.bet}BB</b>. באיזה חלק מהטווח צריך להמשיך כדי שבלוף שלו לא ירוויח אוטומטית?`,
      cards: null, opts, right: String(ans),
      explain(choice) {
        return {
          ok: choice === String(ans), loss: 0, src: "math", lvl: choice === String(ans) ? "best" : Math.abs(+choice - ans) <= 7 ? "inacc" : "mistake",
          html: p.kind === "bluff" ? `<p>היריב משלם ${p.bet} כדי לזכות ב-${(p.pot + 2 * p.bet).toFixed(1)}, אז הוא צריך ${pct(need)} כדי לשלם. כשהבלופים הם <b>${pct(need)}</b> מהטווח שלך, התשלום שלו לא מרוויח ולא מפסיד.</p><p class="opr-note">זה אותו מספר כמו "כמה אקוויטי צריך" מהצד של המשלם. הימור קטן = מעט בלופים, הימור גדול = יותר בלופים.</p>`
            : p.kind === "need"
            ? `<p>משלמים ${p.bet} כדי לזכות בקופה של ${p.pot} + ${p.bet} + ${p.bet} = ${(p.pot + 2 * p.bet).toFixed(1)}. ${p.bet} חלקי ${(p.pot + 2 * p.bet).toFixed(1)} = <b>${pct(need)}</b>.</p><p class="opr-note">כלל אצבע: הימור חצי קופה דורש 25%, הימור קופה מלאה דורש 33%.</p>`
            : `<p>MDF = קופה חלקי (קופה + הימור) = ${p.pot} / ${(p.pot + p.bet).toFixed(1)} = <b>${pct(mdf)}</b>.</p><p class="opr-note">אם מקפלים יותר מזה, היריב מרוויח בבלוף עם כל שני קלפים.</p>`,
        };
      },
    };
  }
  if (sp.mod === "equity" && p.vr) {
    const ka = S.classes[p.a], pos = posName(p.behind, p.behind >= 5 ? 9 : 6), Rg = S.rangeOf((j) => S.inPush(0, p.behind, j, p.st)), e = S.eqVs(p.a, Rg).eq, rp = S.rangePct(Rg);
    const buckets = [[0, 0.3, "פחות מ-30%"], [0.3, 0.45, "30% עד 45%"], [0.45, 0.55, "45% עד 55%"], [0.55, 0.7, "55% עד 70%"], [0.7, 1.01, "יותר מ-70%"]];
    const bi = buckets.findIndex((b) => e >= b[0] && e < b[1]);
    return {
      sp, title: "אקוויטי מול טווח",
      ctx: `<b>${pos}</b> עושה פוש ב-<b>${p.st}BB</b> עם הטווח של נאש (${pct(rp)} מהידיים). כמה אקוויטי יש ל-<b>${ka}</b> מול כל הטווח שלו?`,
      cards: sampleCards(ka), opts: buckets.map((b, k) => [String(k), b[2]]), right: String(bi),
      explain(choice) {
        return { ok: choice === String(bi), loss: 0, src: "math", lvl: choice === String(bi) ? "best" : Math.abs(+choice - bi) === 1 ? "inacc" : "mistake",
          html: `<p>${ka} מול הטווח של ${pos} ב-${p.st}BB: <b>${pct(e, 1)}</b>.</p><p class="opr-note">מול טווח רחב, אפילו יד בינונית מחזיקה הרבה אקוויטי, כי הטווח מלא בידיים חלשות. מול יד אחת חזקה אתה רואה רק את המקרה הגרוע. ככה מחשבים תשלום מול פוש: מול הטווח, לא מול היד שאתה מפחד ממנה.</p>
            <div class="opr-grid"><div class="opc-t">טווח הפוש של ${pos}</div>${gridHTML((i) => ({ cls: (Rg[i] ? "in" : "") + (i === p.a ? " me" : "") }))}</div>` };
      },
    };
  }
  if (sp.mod === "equity") {
    const ka = S.classes[p.a], kb = S.classes[p.b], e = S.E[p.a * 169 + p.b];
    const buckets = [[0, 0.3, "פחות מ-30%"], [0.3, 0.45, "30% עד 45%"], [0.45, 0.55, "45% עד 55%"], [0.55, 0.7, "55% עד 70%"], [0.7, 1.01, "יותר מ-70%"]];
    const bi = buckets.findIndex((b) => e >= b[0] && e < b[1]);
    return {
      sp, title: "כמה אקוויטי יש לך?",
      ctx: `לפני הפלופ, אול-אין: <b>${ka}</b> מול <b>${kb}</b>. כמה אחוז מהפעמים ${ka} מנצחת?`,
      cards: sampleCards(ka), vs: sampleCards(kb), opts: buckets.map((b, k) => [String(k), b[2]]), right: String(bi),
      explain(choice) {
        return { ok: choice === String(bi), loss: 0, src: "math", lvl: choice === String(bi) ? "best" : Math.abs(+choice - bi) === 1 ? "inacc" : "mistake", html: `<p>${ka} מול ${kb}: <b>${pct(e, 1)}</b>.</p><p class="opr-note">${e > 0.75 ? "יד שולטת: אותו קלף גבוה עם קיקר טוב יותר, או זוג גדול מול זוג קטן." : e > 0.6 ? "יתרון ברור, אבל רחוק מבטוח." : e > 0.4 ? "בערך 50-50 (קוין פליפ): לרוב זוג מול שני קלפים גבוהים." : "את היד הזו כדאי לקפל מול טווח צר."}</p>` };
      },
    };
  }
  if (sp.mod === "real") {
    const x = realSpot(REAL[p.j % REAL.length]);
    const HE = { fold: "פולד", call: x.op ? "משלם" : "לימפ", raise: x.op ? "3-bet" : "רייז", jam: "אול-אין" };
    const ctx = `<span class="opb info">${x.an ? "טורניר עם אנטה" : "טורניר"} · ${x.n} שחקנים</span> אתה ב-<b>${x.pos === "UTG1" ? "UTG+1" : x.pos}</b>, ערימה אפקטיבית <b>${x.eff}BB</b>. ` +
      (x.op ? `<b>${x.op}</b> פותח ל-<b>${x.osz}BB</b> וכולם קיפלו אליך.` : `כולם קיפלו אליך, נשארו <b>${x.bh}</b> שחקנים אחריך.`);
    const right = x.best;
    return {
      sp, title: "מה עושים?", ctx, cards: x.c, opts: x.opts, right,
      explain(choice) {
        const mine = x.w[choice] || 0, ok = mine >= 0.25 || choice === right;
        const mix = Object.keys(x.w).filter((a) => x.w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(x.w[a] * 100)}%`).join(" · ") || "פולד 100%";
        let why = "";
        if (x.model === "nash") { const e = x.extra; why = `<p>ב-${x.eff}BB משחקים פוש/פולד לפי נאש. ה-EV של אול-אין <b>${bbf(e.ev.ev)}</b> מול <b>${bbf(e.ev.fold)}</b> בפולד (משלמים לך ב-${pct(e.ev.pCall)} מהפעמים).</p>`; }
        else if (x.model === "mid") why = `<p>בטווח 15-25BB פותחים במינימום עם הידיים החזקות ובידיים שמשחקות טוב, ועושים פוש עם ידיים שלא אוהבות לקבל 3-bet (זוגות בינוניים, אסים חלשים).</p>`;
        else if (x.model === "deep") why = `<p>לפי טבלת הפתיחה מ-${x.pos}${x.an ? " עם אנטה (קופה גדולה יותר, פותחים רחב יותר)" : ""}. בטורנירים פותחים לרוב ל-2BB עד עומק 60BB.</p>`;
        else if (x.model === "sbm") { const Z = SBM.mix(x.eff), f = Z.f; why = `<p>מה-SB עם אנטה ב-${Math.round(x.eff)}BB הסולבר משחק: לימפ ${Math.round(f.limp)}%, רייז ל-${Z.size}BB ${Math.round(f.raise)}%${f.jam >= 0.5 ? `, אול-אין ${Math.round(f.jam)}%` : ""}, פולד ${Math.round(f.fold)}% מהידיים (8-max, אנטה 12.5%). החלוקה לידיים היא קירוב.</p>`; }
        else why = `<p>מול פתיחה מ-${x.op}: ${x.cat === "BB" ? (x.an && x.osz <= 2.6 ? `ב-BB עם אנטה מול פתיחה ל-${x.osz}BB אתה משלם ${(x.osz - 1).toFixed(1)}BB כדי לזכות בקופה של כ-${(x.osz * 2 + 1.5).toFixed(1)}BB, צריך רק כ-${Math.round(100 * (x.osz - 1) / (x.osz * 2 + 1.5))}% אקוויטי. לכן מגינים רחב מאוד.` : "ב-BB כבר שמת 1BB, אז המחיר זול ומגינים רחב.") : x.cat === "SB" ? "מה-SB תשחק בלי עמדה מול הפותח וגם ה-BB עוד אחריך, אז מקפלים הרבה, ואת מה שנשאר מחלקים בין 3-bet לתשלום." : "יש לך עמדה על הפותח: תשלום עם ידיים שמשחקות טוב אחרי הפלופ, 3-bet עם החזקות ועם חלק מהאסים החלשים סוטד."}${["EP", "HJ"].includes(x.ocat) ? " פותח מעמדה מוקדמת = טווח חזק, אז נזהרים עם ידיים שנשלטות (כמו AJo, KQo)." : ""}</p>`;
        if (x.model === "bbd") { const B = x.extra; why += `<p>מ-${x.cat === "BB" || x.cat === "SB" ? x.cat : x.pos === "UTG1" ? "UTG+1" : x.pos} מקפלים כאן בערך ${Math.round(B.fold)}% מהידיים, משלמים עם ${Math.round(B.call)}%${B.raise > 0.5 ? `, ${x.eff > 25 ? "3-bet" : "רייז"} ${Math.round(B.raise)}%` : ""}${B.jam > 0.5 ? `, אול-אין ${Math.round(B.jam)}%` : ""}. החלוקה לידיים היא קירוב.</p>`; }
        const pl = { f: "fold", c: "call", r: "raise", j: "jam" }[x.hero];
        return {
          ok, loss: 0, freq: mine, top: Math.max(...Object.values(x.w)), src: x.model === "nash" ? "chip" : "range", lvl: x.model === "bbd" ? drillGrade(x.w, choice, right, { deep: x.eff > 25 ? x.eff : 0 }) : undefined,
          html: `<p>${x.k} מ-${x.pos}. לפי המודל: <b>${mix}</b>.${!ok ? ` הפעולה המועדפת: <b>${HE[right]}</b>.` : mine < 0.95 && mine > 0 ? " את היד הזו משחקים בכמה דרכים, והבחירה שלך אחת מהן." : ""}</p>${why}
                 <p class="opr-note">ביד האמיתית השחקן בחר: <b>${HE[pl] || pl}</b>.</p>`,
        };
      },
    };
  }
  if (sp.mod === "cash") {
    const key = S.classes[p.i], PN = { EP: "UTG", HJ: "HJ", CO: "CO", BTN: "BTN", SB: "SB", BB: "BB" };
    const head = `<span class="opb info">קאש · 6 שחקנים · 100BB</span> `;
    let w, opts, ctx, grid, why;
    if (p.t === "open") {
      const T = DR.CASH.RFI[p.pos], o = T[key] || 0;
      w = { raise: o, fold: 1 - o };
      opts = [["raise", p.pos === "SB" ? "רייז ל-3BB" : "רייז ל-2.5BB"], ["fold", "פולד"]];
      ctx = head + `כולם קיפלו אליך ב-<b>${PN[p.pos]}</b>. פותחים או מקפלים?`;
      grid = gridHTML((i) => ({ cls: ((T[S.classes[i]] || 0) >= 0.5 ? "in" : "") + (i === p.i ? " me" : "") }));
      const n = { EP: 5, HJ: 4, CO: 3, BTN: 2, SB: 1 }[p.pos];
      why = `<p>מ-${PN[p.pos]} נשארו <b>${n}</b> שחקנים אחריך${p.pos === "SB" ? " (רק ה-BB)" : ""}. ככל שיש פחות שחקנים אחריך, פחות סיכוי שמישהו מתעורר עם יד חזקה, והטווח נפתח. בקאש אין אנטה, אז הטווחים צרים יותר מבטורניר.</p>`;
    } else {
      const V = DR.CASH.VS[p.g + ":" + p.op];
      let t = V[0][key] || 0, c = V[1][key] || 0;
      t = Math.min(1, t); c = Math.min(c, 1 - t); // same reading as the bots
      w = { raise: t, call: c, fold: Math.max(0, 1 - t - c) };
      const sz = p.g === "IP" ? "7.5" : "9";
      opts = [["fold", "פולד"], ["call", "משלם"], ["raise", `\u20663-bet\u2069 ל-${sz}BB`]];
      ctx = head + `<b>${PN[p.op]}</b> פותח ל-${p.op === "SB" ? "3" : "2.5"}BB, כולם קיפלו ואתה ב-<b>${PN[p.me]}</b>.`;
      grid = `<div class="opc-t">ירוק: \u20663-bet\u2069 לרוב. מסומן: משלם לרוב</div>` + gridHTML((i) => { const k = S.classes[i], a = V[0][k] || 0, b = V[1][k] || 0; return { cls: (a >= 0.5 ? "in" : "") + (i === p.i ? " me" : ""), txt: !(a >= 0.5) && b >= 0.5 ? k + "•" : null }; });
      why = p.g === "IP" ? `<p>בעמדה אחרי הפותח אפשר לשלם עם ידיים שמשחקות טוב אחרי הפלופ (זוגות, סוטד). ה-\u20663-bet\u2069 בנוי מידיים חזקות ומבלופים סוטד עם בלוקרים (אס או קינג קטן).</p>`
        : p.g === "BB" && p.op === "SB" ? `<p>ה-SB פתח ל-3BB, אז אתה משלם 2BB כדי לזכות בקופה של 6BB (צריך כ-33% אקוויטי). כאן אתה בעמדה אחרי הפלופ, לכן מגנים רחב ועושים הרבה \u20663-bet\u2069 ל-9BB.</p>`
        : p.g === "BB" ? `<p>ב-BB כבר שמת 1BB, אז אתה משלם 1.5BB כדי לזכות בקופה של 5.5BB (צריך כ-27% אקוויטי). לכן מגנים רחב, אבל בלי עמדה אחרי הפלופ.</p>`
        : `<p>מה-SB תשחק בלי עמדה מול הפותח וה-BB עוד אחריך, אז משלמים מעט ומעדיפים \u20663-bet\u2069 או פולד.</p>`;
    }
    const right = Object.keys(w).sort((a, b) => w[b] - w[a])[0];
    const HE = { raise: p.t === "open" ? "רייז" : "\u20663-bet\u2069", call: "משלם", fold: "פולד" };
    return {
      sp, title: p.t === "open" ? "פותחים או מקפלים?" : "מה עושים מול הפתיחה?", ctx, cards: sampleCards(key), opts, right,
      explain(choice) {
        const mine = w[choice] || 0, ok = mine >= 0.25 || choice === right;
        const mix = Object.keys(w).filter((a) => w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(w[a] * 100)}%`).join(" · ");
        return {
          ok, loss: 0, freq: mine, top: Math.max(...Object.values(w)), src: "range",
          html: `<p>${key} ${p.t === "open" ? "מ-" + PN[p.pos] : "מ-" + PN[p.me] + " מול פתיחה מ-" + PN[p.op]}: <b>${mix}</b>.${!ok ? ` הפעולה המועדפת: <b>${HE[right]}</b>.` : mine < 0.95 && mine > 0 ? " כאן משחקים בכמה דרכים, והבחירה שלך חלק ממנה." : ""}</p>${why}
                 <p class="opr-src">קאש 6 שחקנים ב-100BB: פתיחה ל-2.5BB, \u20663-bet\u2069 ל-3x בעמדה ו-3.5x בלי עמדה, ה-SB פותח ל-3BB.</p>
                 <div class="opr-grid">${grid}</div>`,
        };
      },
    };
  }
  if (sp.mod === "pro") {
    const h = PROH[p.i], good = [h.right].concat(h.ok || []), lab = Object.fromEntries(h.opts);
    return {
      sp, title: "ידיים של מקצוענים", cards: h.cards, board: h.board, right: h.right, opts: h.opts,
      ctx: `<span class="opr-note">${h.src}, יד אמיתית בלי שמות</span><br>${h.ctx}<br><b>${h.q}</b>`,
      explain(choice) {
        const ok = good.includes(choice);
        return { ok, loss: 0, src: "pro", lvl: choice === h.right ? "best" : ok ? "good" : "mistake", html: `<p>${ok && choice !== h.right ? `גם זו בחירה טובה. הבחירה המועדפת: <b>${lab[h.right]}</b>.` : !ok ? `הבחירה המועדפת: <b>${lab[h.right]}</b>${h.ok ? ` (גם ${h.ok.map((x) => lab[x]).join(", ")} בסדר)` : ""}.` : ""}</p><p>${h.exp}</p><p class="opr-note"><b>מה קרה ביד:</b> ${h.res}</p>` };
      },
    };
  }
  if (sp.mod === "whybet") {
    const x = whySpot(p.s), L = { value: "הימור לוואליו", bluff: "הימור כבלוף", check: "צ'ק" };
    return {
      sp, title: "למה מהמרים?", cards: x.hole, board: x.board, right: x.right, opts: [["value", L.value], ["bluff", L.bluff], ["check", L.check]],
      ctx: `פתחת מה-BTN וה-BB שילם. בפלופ ה-BB עשה צ'ק אליך. מה המטרה הנכונה כאן?`,
      explain(choice) {
        const why = x.right === "value" ? `מול הידיים שימשיכו (זוג ומעלה, דרואים) יש לך <b>${pct(x.call)}</b>. ידיים חלשות יותר משלמות לך, אז מהמרים כדי להרוויח.`
          : x.right === "bluff" ? `יש לך רק <b>${pct(x.all)}</b> מול כל הטווח שלו. בצ'ק כמעט לא תנצח, אבל הימור מקפל ידיים טובות משלך. זה בלוף.`
          : `יש לך <b>${pct(x.all)}</b> מול כל הטווח, אבל רק <b>${pct(x.call)}</b> מול הידיים שימשיכו. הימור מקפל ידיים חלשות ומקבל תשלום מחזקות. יד בינונית עושה צ'ק ומגיעה לשואודאון.`;
        // hands near a line play a mix: the second line counts as good, a far line as a mistake
        const lv = whyLvl(x, choice), alt = lv === "good" && choice !== x.right;
        return { ok: lv === "best" || lv === "good", lvl: lv, loss: 0, src: "approx", html: `<p>${why}</p>${alt ? `<p><b>יד על הגבול:</b> כאן גם ${L[choice]} הוא חלק מהתמהיל, אז הבחירה שלך נכונה. הקו המרכזי: ${L[x.right]}.</p>` : lv === "inacc" ? `<p>${L[choice]} כאן לא רחוק מהקו, אבל ${L[x.right]} עדיף.</p>` : ""}<p class="opr-note">הכלל: מהמרים עם ידיים שמרוויחות מתשלום (ואליו) ועם ידיים שלא מנצחות בלי הימור (בלוף). ידיים באמצע עושות צ'ק. האחוזים הם אומדן מסימולציה מול טווח הגנה של ה-BB.</p>` };
      },
    };
  }
}

/* ---- gym UI ---- */
const RUN = { list: [], k: 0, res: [], answered: false, cur: null, seed: 0 };
function lvlName(l) { return l === 1 ? "בסיסי" : l === 3 ? "טופ" : "מתקדם"; }
/* ---- learning path per level (units unlock in order: 80% to pass) ---- */
const PATH = {
  1: [
    { id: "b1", he: "מחיר קופה", desc: "כמה אקוויטי צריך כדי לשלם", mods: [["odds", 10]] },
    { id: "b2", he: "פוש/פולד", desc: "אול-אין או פולד עם ערימה קצרה", mods: [["push", 10]] },
    { id: "b3", he: "תשלום מול אול-אין", desc: "מתי משלמים פוש", mods: [["call", 10]] },
    { id: "b4", he: "למה מהמרים", desc: "ואליו, בלוף או צ'ק", mods: [["whybet", 10]] },
    { id: "b5", he: "פתיחה מכל עמדה", desc: "החלטות פריפלופ מידיים אמיתיות", mods: [["real", 10]] },
    { id: "b7", he: "קאש 100BB: פתיחה מכל עמדה", desc: "רייז או פולד כשכולם קיפלו אליך", mods: [["cash", 10]] },
    { id: "b6", he: "מבחן רמת בסיס", desc: "15 תרגילים מכל הנושאים", mods: [["odds", 3], ["push", 3], ["call", 3], ["whybet", 3], ["real", 3]], exam: true },
  ],
  2: [
    { id: "a1", he: "הגנה מה-BB", desc: "פולד, משלם או 3-bet מול פתיחה", mods: [["bbdef", 10]] },
    { id: "a2", he: "מול 3-bet", desc: "פולד, משלם, 4-bet או אול-אין", mods: [["vs3bet", 10]] },
    { id: "a3", he: "MDF ומחיר קופה", desc: "כמה להגן מול הימור", mods: [["odds", 10]] },
    { id: "a4", he: "למה מהמרים - מתקדם", desc: "ידיים בינוניות וצ'ק", mods: [["whybet", 10]] },
    { id: "a5", he: "אחרי הפלופ מידיים אמיתיות", desc: "פולד, משלם או רייז מול הימור", mods: [["realp", 10]] },
    { id: "a8", he: "ריסטיל ב-12-25BB", desc: "אול-אין מה-BB מול פתיחה, עם אנטה BB", mods: [["resteal", 10]] },
    { id: "a9", he: "קאש 100BB: פתיחה ומול פתיחה", desc: "פולד, משלם או \u20663-bet\u2069 ב-6 שחקנים", mods: [["cash", 10]] },
    { id: "a6", he: "מבחן רמה מתקדמת", desc: "15 תרגילים מכל הנושאים", mods: [["bbdef", 2], ["vs3bet", 3], ["odds", 2], ["realp", 2], ["real", 2], ["realp", 1], ["resteal", 3]], exam: true },
  ],
  3: [
    { id: "t1", he: "ICM ופוסטפלופ בטורנירים", desc: "שולחן גמר, באבל, ופלופים בערימות של טורניר", mods: [["icm", 5], ["mttp", 5]] },
    { id: "t2", he: "קומבינטוריקה", desc: "בלוקרים ויחס ואליו-בלוף", mods: [["combo", 10]] },
    { id: "t3", he: "פוש/פולד וריסטיל", desc: "כל העומקים עד 25BB, ואול-אין מול פתיחה עם ICM", mods: [["push", 5], ["resteal", 5]] },
    { id: "t4", he: "מול 3-bet ו-4-bet בלופים", desc: "מתי 4-bet ועם מה", mods: [["vs3bet", 10]] },
    { id: "t5", he: "פוסטפלופ אמיתי", desc: "החלטות קשות מול הימור", mods: [["realp", 10]] },
    { id: "t8", he: "קאש 100BB פריפלופ", desc: "פתיחה, הגנה מהבליינדים ו-\u20663-bet\u2069 בעמדה", mods: [["cash", 10]] },
    { id: "t6", he: "מבחן רמת טופ", desc: "15 תרגילים מכל הנושאים", mods: [["icm", 2], ["mttp", 1], ["combo", 2], ["push", 2], ["resteal", 1], ["vs3bet", 3], ["realp", 3], ["icm", 1]], exam: true },
  ],
};
const PASS = 0.8;
function unitOf(id) { for (const l of [1, 2, 3]) { const u = PATH[l].find((x) => x.id === id); if (u) return { u, l }; } return null; }
function unitOpen(l, i) { if (i === 0) return true; const prev = PATH[l][i - 1]; return ((GYM.state.units || {})[prev.id] || 0) >= PASS; }

/* ---- subscription access: tier 1 = basic, 2 = advanced, 3 = top. A tier opens its level and the ones below it.
   The server decides the tier (/api/content/pro, SUBS_ON on the server) and sends level 2-3 content only to those tiers.
   The lock here is only the UI side of that check. ---- */
const ACCESS = { tier: 3 };
OPRO.setTier = (t) => { const n = Math.max(1, Math.min(3, +t || 1)); if (n === ACCESS.tier) return; ACCESS.tier = n; try { GYM.render(); } catch (e) {} };
const canLevel = (l) => l <= ACCESS.tier;
OPRO.canLevel = canLevel;
/* the student's plan: trial or subscription state, and the 3 topics from the site quiz. When a trial or a subscription
   has ended (SUBS_ON on the server), the library tab, gym included, shows a lock card instead. */
const PLAN = { acc: null, plan: null, site: "https://outplaylab.co.il", key: "", opens: "" }; // opens: how the bots and the report open with a purchase (the server's line)
const dayHe = (t) => new Date(t).toLocaleDateString("he-IL");
// the practice lab's tab for a student without it: first what is open (the bots and the report), and how it opens when it is not
function lockHTML(a) {
  const b = a.bots || {}, was = a.until > 0 && a.until <= Date.now() ? "ב-" + dayHe(a.until) : "";
  if (!b.open) return botsLockHTML(b);
  return `<div class="op-lock"><div class="op-lock-ic">♠</div><b>פתוחים לך המשחק מול הבוטים ודוח הניתוח</b>
  <p>${b.noEnd || !b.until ? "" : (b.trial ? "ימי הניסיון שלך עד " : "הם פתוחים עד ") + dayHe(b.until) + ". "}משחקים מול הבוטים, או מדביקים ידיים שלך ומקבלים דוח עם הליקים והטעויות.</p>
  <div class="op-lock-go"><button type="button" class="btn gold" onclick="switchTab('free')">למשחק מול הבוטים</button><button type="button" class="btn ghost" onclick="OPRO.hh.open()">לניתוח ידיים</button></div>
  <span>${was ? `הגישה שלך למעבדת התרגול הסתיימה ${was}.` : "מעבדת התרגול לא כלולה בגישה שלך כרגע."} <a href="/lab">${was ? "לדף המעבדה" : "5 ידיים לתרגול חינם"}</a></span></div>`;
}
// the bots and the hand report open together (with a punch card, a trial from a purchase, or a subscription):
// without them the "vs bots" mode and the report are closed (playing all seats by hand stays open)
function botsLockHTML(b) {
  const was = b && b.until > 0 && b.until <= Date.now() ? `הגישה שלך הסתיימה ב-${dayHe(b.until)}. ` : "";
  return `<div class="op-lock"><div class="op-lock-ic">🔒</div><b>המשחק מול הבוטים ודוח הניתוח סגורים כרגע</b>
  <p>${was}${esc(PLAN.opens || "הפרטים באתר.")}</p>
  <a class="btn gold" href="${esc(PLAN.site)}" target="_blank" rel="noopener">לאימונים ולכרטיסיות באתר</a>
  <span>האימונים עם המאמן פתוחים כרגיל.</span></div>`;
}
function applyBots(acc) {
  const closed = !!(isStudent() && acc && acc.bots && acc.bots.open === false);
  document.body.classList.toggle("nobots", closed);
  const sel = document.getElementById("soloBots"), tf = document.getElementById("tabFree");
  if (sel) { const o = [...sel.options].find((x) => x.value === "1"); if (o) o.disabled = closed; if (closed && sel.value === "1") { sel.value = "0"; try { renderPlayers(); } catch (e) {} } }
  let lk = document.getElementById("opBotsLock");
  if (closed && tf) { if (!lk) { lk = document.createElement("div"); lk.id = "opBotsLock"; tf.prepend(lk); } lk.innerHTML = botsLockHTML(acc.bots); }
  else if (lk) lk.remove();
  // the hand report opens with the bots: a short card on the bots table, for students
  let hc = document.getElementById("opHhCard");
  if (isStudent() && acc && acc.bots && acc.bots.open && tf) {
    if (!hc) { hc = document.createElement("div"); hc.id = "opHhCard"; hc.className = "op-hh-card"; tf.prepend(hc); }
    hc.innerHTML = `<div><b>דוח ניתוח לידיים שלך</b><span>מדביקים ידיים מ-GGPoker או מ-ClubGG. המאמן בודק כל החלטה ומראה ליקים, סגנון וטעויות לפי עמדה ועומק.</span></div><button type="button" class="btn gold sm" onclick="OPRO.hh.open()">לניתוח</button>`;
  } else if (hc) hc.remove();
  // a student without the lab: open on the bots table, not on the closed lab
  if (!applyBots.moved && isStudent() && acc && acc.locked && document.body.classList.contains("student")) { applyBots.moved = 1; try { switchTab("free"); } catch (e) {} }
}
OPRO.setAccess = (acc, plan, site, opens) => {
  if (site) PLAN.site = site;
  const key = JSON.stringify([acc || null, plan || null, opens || ""]); if (key === PLAN.key) return; PLAN.opens = opens || "";
  PLAN.key = key; PLAN.acc = acc || null; PLAN.plan = plan || null;
  try { applyBots(acc); } catch (e) {}
  // first time the server tells the student's level: the gym opens there
  const lv = acc && acc.level; if (lv && !acc.locked && GYM.state && GYM.state.planLv !== lv && canLevel(lv)) { GYM.state.planLv = lv; GYM.state.level = lv; try { GYM.save(); } catch (e) {} }
  const tl = document.getElementById("tabLibrary"), locked = !!(acc && acc.locked);
  if (tl) {
    let lk = document.getElementById("opLock");
    tl.classList.toggle("op-locked", locked);
    if (locked) { if (!lk) { lk = document.createElement("div"); lk.id = "opLock"; tl.prepend(lk); } lk.innerHTML = lockHTML(acc); }
    else if (lk) lk.remove();
  }
  const root = document.getElementById("gymRoot"); // redraw only the gym home, never a running exercise
  if (root && (!root.firstElementChild || root.querySelector(".gym-top"))) try { GYM.render(); } catch (e) {}
};
/* ---- league: answers go to the server in small batches; the gym home shows the student's division ---- */
const LGQ = [], LGS = { d: null, at: 0, key: "" };
const lgHash = (x) => { let h = 5381; for (let i = 0; i < x.length; i++) h = ((h << 5) + h + x.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const isStudent = () => !!(window.CFG && CFG.me && CFG.me.kind === "player");
let lgT = null;
function lgPush(k, ok, d, extra) {
  if (!isStudent() || (PLAN.acc && PLAN.acc.locked)) return;
  LGQ.push(Object.assign({ k, ok: !!ok, d }, extra || {})); clearTimeout(lgT); lgT = setTimeout(lgFlush, LGQ.length >= 10 ? 0 : 2500);
}
OPRO.lgPush = lgPush;
async function lgFlush() {
  const items = LGQ.splice(0, 30); if (!items.length) return;
  try { const r = await fetch("/api/me/league", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) }); if (r.ok) LGS.at = 0; } catch (e) { LGQ.unshift(...items); }
  if (LGQ.length) lgT = setTimeout(lgFlush, 3000);
}
window.addEventListener("pagehide", () => { if (LGQ.length && navigator.sendBeacon) navigator.sendBeacon("/api/me/league", new Blob([JSON.stringify({ items: LGQ.splice(0, 30) })], { type: "application/json" })); });
OPRO.loadLeague = async () => {
  if (!isStudent() || Date.now() - LGS.at < 30000) return; LGS.at = Date.now();
  try { const r = await fetch("/api/me/league", { credentials: "same-origin" }); const d = r.ok ? await r.json() : null; if (!d || !d.ok || d.none) return;
    const key = JSON.stringify(d); if (key === LGS.key) return; LGS.key = key; LGS.d = d;
    const root = document.getElementById("gymRoot"); if (root && root.querySelector(".gym-top")) GYM.render();
  } catch (e) {}
};
function leagueHTML() {
  const d = LGS.d; if (!d || !isStudent() || (PLAN.acc && PLAN.acc.locked)) return "";
  const moved = d.moved === "up" ? `<div class="gym-lg-note">עלית למחלקת ${esc(d.divHe)} בסוף החודש הקודם. כל הכבוד.</div>` : d.moved === "down" ? `<div class="gym-lg-note">ירדת למחלקת ${esc(d.divHe)}. חודש חדש, הזדמנות לעלות.</div>` : "";
  return `<div class="gym-lg"><div class="gym-lg-h"><b>ליגת ${esc(d.levelHe)} · מחלקת ${esc(d.divHe)}</b><span>${d.daysLeft === 1 ? "היום האחרון בחודש" : `עוד ${d.daysLeft} ימים לסוף החודש`}</span></div>
  ${moved}<div class="gym-lg-kpi"><div><b>${d.rank ? d.rank + "/" + d.of : "-"}</b><span>מקום במחלקה</span></div><div><b>${d.pts}</b><span>נקודות</span></div><div><b>${d.acc == null ? "-" : d.acc + "%"}</b><span>דיוק</span></div><div><b>${d.streak || 0}</b><span>ימים ברצף</span></div></div>
  ${d.top.length ? `<ol class="gym-lg-top">${d.top.map((x) => `<li class="${x.me ? "me" : ""}"><span>${esc(x.name)}${x.me ? " (אתה)" : ""}</span><b>${x.pts}</b></li>`).join("")}</ol>` : `<div class="gym-lg-note">עוד אין נקודות במחלקה החודש. התשובה הנכונה הראשונה שלך פותחת את הטבלה.</div>`}
  ${d.play ? `<div class="gym-lg-note">משחק נגד הבוטים החודש: ${d.play.n} ${d.play.n === 1 ? "בלוק" : "בלוקים"} של החלטות, ציון ממוצע <b>${d.play.avg}</b></div>` : ""}
  ${d.improve ? `<div class="gym-lg-note">השיפור הגדול של החודש: <b>${esc(d.improve.name)}</b> (+${d.improve.delta}% דיוק)</div>` : ""}
  <div class="gym-lg-rule">נקודות רק על תשובות נכונות, לפי הקושי והרצף, עד ${d.cap} ביום${d.today ? ` (היום: ${d.today})` : ""}. תרגיל שחוזר לא נותן נקודות שוב. גם משחק נגד הבוטים נותן נקודות: כל 10 החלטות שנבדקו, לפי הציון שלהן. בסוף החודש 2 הראשונים עולים מחלקה ו-2 האחרונים יורדים.</div></div>`;
}
function planHTML() {
  const a = PLAN.acc, p = PLAN.plan, now = Date.now(); let h = "";
  const join = `<a href="${esc(PLAN.site)}" target="_blank" rel="noopener">`;
  if (a && a.trial && a.until) { const d = Math.max(1, Math.ceil((a.until - now) / 864e5)); h += `<div class="gym-plan-bar">תקופת ניסיון: ${d === 1 ? "נשאר יום אחד" : `נשארו ${d} ימים`}. ${join}להצטרפות למנוי</a></div>`; }
  else if (a && a.sub && a.until && !a.noEnd && a.until - now < 5 * 864e5) h += `<div class="gym-plan-bar">המנוי שלך מסתיים ב-${dayHe(a.until)}. ${join}לחידוש המנוי</a></div>`;
  if (p && p.topics && p.topics.length) {
    const c = p.challenge && MODS[p.challenge.mod] ? p.challenge : null;
    h += `<div class="gym-plan"><div class="gym-plan-h"><b>התוכנית שלך מהשאלון</b><span>קבוצת ${esc(p.levelHe || "")}</span></div>
    <ol>${p.topics.map((t) => `<li>${esc(t.he).replace(/[A-Za-z0-9][A-Za-z0-9+\-.%/]*/g, (m) => ISO(m))}</li>`).join("")}</ol>
    ${c ? `<button type="button" class="btn gold" onclick="OPRO.gym.plan()">לאתגר שלך: ${esc(MODS[c.mod].he)}</button>` : ""}</div>`;
  }
  return h;
}
setTimeout(() => OPRO.loadContent(), 0);

function modStats(m) { const s = GYM.state.mods[m] || { n: 0, ok: 0, loss: 0 }; return s; }
function pathHTML(l) {
  const U = PATH[l] || [], done = U.filter((u) => ((GYM.state.units || {})[u.id] || 0) >= PASS).length;
  return `<div class="gym-path"><div class="gym-path-h"><b>המסלול שלך - רמת ${lvlName(l)}</b><span>${done}/${U.length} יחידות הושלמו</span></div>
  <div class="gym-path-bar"><i style="width:${Math.round(100 * done / Math.max(1, U.length))}%"></i></div>
  <div class="gym-units">${U.map((u, i) => {
    const sc = (GYM.state.units || {})[u.id], open = unitOpen(l, i), passed = (sc || 0) >= PASS;
    return `<button type="button" class="gym-unit${passed ? " done" : ""}${open ? "" : " locked"}${u.exam ? " exam" : ""}" ${open ? `onclick="OPRO.gym.start('unit:${u.id}')"` : "disabled"}>
      <span class="gym-unit-n">${passed ? "✓" : open ? i + 1 : "🔒"}</span><b>${u.he}</b><span>${u.desc}</span>
      <em>${sc != null ? `הכי טוב: ${Math.round(sc * 100)}%${passed ? "" : " · צריך 80%"}` : open ? "פתוח" : "נפתח אחרי היחידה הקודמת"}</em></button>`;
  }).join("")}</div></div>`;
}
// read-only hooks for checks: the pro hands and the spot builder
OPRO.proHands = () => PROH; OPRO.proSpot = (i) => build({ mod: "pro", p: { i } });
GYM.render = function () {
  const root = document.getElementById("gymRoot"); if (!root) return;
  OPRO.loadContent();
  if (!canLevel(GYM.state.level)) GYM.state.level = ACCESS.tier; // a subscription below the saved level
  const st = GYM.state, d = st.days[today()] || { n: 0, ok: 0 }, due = GYM.dueReviews().length;
  const car = LS.get("op_leaks", newProfile()), leaks = OPRO.leaks(car);
  const goalPct = Math.min(100, Math.round((d.n / st.goal) * 100));
  OPRO.loadLeague();
  root.innerHTML = `${planHTML()}${leagueHTML()}
  <div class="gym-top">
    <div class="gym-goal"><div class="gym-ring" style="--p:${goalPct}"><b>${d.n}</b><span>/${st.goal}</span></div><div><b>היעד היומי</b><span>${goalPct >= 100 ? "הושלם. כל הכבוד." : `עוד ${st.goal - d.n} תרגילים להיום`}</span></div></div>
    <div class="gym-kpi"><b>${st.streak || 0}</b><span>ימים ברצף</span></div>
    <div class="gym-kpi"><b>${st.xp || 0}</b><span>נקודות</span></div>
    <div class="gym-lv"><span>רמה</span><div class="gym-seg">${[1, 2, 3].map((l) => `<button type="button" class="${st.level === l ? "active" : ""}${canLevel(l) ? "" : " locked"}" onclick="OPRO.gym.setLevel(${l})">${canLevel(l) ? "" : "🔒 "}${lvlName(l)}</button>`).join("")}</div></div>
  </div>
  <div class="gym-cta">
    <button type="button" class="btn gold" onclick="OPRO.gym.start()">התחל אימון יומי (15 תרגילים)</button>
    ${due ? `<button type="button" class="btn" onclick="OPRO.gym.start('review')">חזרה על טעויות (${due})</button>` : ""}
  </div>
  ${pathHTML(st.level)}
  <div class="opc-t gym-sec">כל המודולים ברמה ${lvlName(st.level)}</div>
  <div class="gym-mods">${Object.keys(MODS).filter((m) => MODS[m].lv.includes(st.level)).map((m) => { const s = modStats(m); return `<button type="button" class="gym-mod" onclick="OPRO.gym.start('${m}')"><div class="gym-ic">${MODS[m].icon}</div><b>${MODS[m].he}</b><span>${MODS[m].desc}</span><em>${s.n ? `${pct(s.ok / s.n)} הצלחה · ${s.n} תרגילים` : "עוד לא התחלת"}</em></button>`; }).join("")}</div>
  <div class="gym-leaks"><div class="opc-t">הליקים שלך מהמשחק מול הבוטים</div>${leaks.length ? leaks.map((l) => `<div class="opc-leak"><b>${esc(l.he)}</b> (${pct(l.rate)} מ-${l.n} פעמים). ${esc(l.fix)}</div>`).join("") : `<div class="opc-empty">${car.hands ? `שיחקת ${car.hands} ידיים מול הבוטים ולא נמצא ליק מובהק.` : "שחק מול הבוטים במצב חזקים, והמערכת תזהה כאן את הדפוסים שעולים לך כסף."}</div>`}</div>
  <div class="gym-foot">התשובות בפוש/פולד ובתשלום מול אול-אין מחושבות מטבלאות נאש שנבנו אצלנו (chip EV). בתרגילי ה-ICM הטווחים נפתרים לכל שולחן לפי הערימות ומבנה הפרסים. האקוויטי מחושב מסימולציה של כל יד מול כל יד. "ידיים מטורנירים אמיתיים" לקוחות מידיים ששוחקו בפועל, בלי שמות.</div>`;
};
// the challenge from the quiz: its module, at the highest level the module has that the subscription opens
GYM.plan = () => {
  const c = PLAN.plan && PLAN.plan.challenge; if (!c || !MODS[c.mod]) return;
  const ok = MODS[c.mod].lv.filter((l) => canLevel(l) && l <= c.lv), l = ok.length ? ok[ok.length - 1] : MODS[c.mod].lv.find(canLevel);
  if (!l) { say("האתגר הזה פתוח במנוי ברמה גבוהה יותר."); return; }
  GYM.state.level = l; GYM.save(); GYM.start(c.mod);
};
GYM.setLevel = (l) => {
  if (!canLevel(l)) { say(`רמת ${lvlName(l)} פתוחה במנוי ${lvlName(l)}.`); return; }
  GYM.state.level = l; GYM.save(); GYM.render();
};
GYM.start = function (what, seed) {
  RUN.seed = seed || ((Math.random() * 1e9) | 0); R = rng(RUN.seed);
  const lv = GYM.state.level, list = [];
  // a module whose level file has not arrived (or is not open for this account) is skipped
  if (what && MODS[what] && !hasMod(what)) { R = Math.random; GYMX.load(ACCESS.tier); say(canLevel(Math.min(...MODS[what].lv)) ? "המודול עוד נטען, נסה שוב בעוד רגע" : "המודול הזה פתוח במנוי של רמה גבוהה יותר"); return; }
  if (what === "review") GYM.dueReviews().filter((r) => hasMod(r.mod) && MODS[r.mod] && MODS[r.mod].lv.length).slice(0, 15).forEach((r) => list.push({ mod: r.mod, p: r.p, rid: r.id }));
  else if (what && what.startsWith("unit:")) { const f = unitOf(what.slice(5)); if (f) f.u.mods.forEach(([m, n]) => { if (hasMod(m)) for (let k = 0; k < n; k++) list.push(GEN[m](f.l)); }); if (f && f.u.exam) for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } }
  else if (what && MODS[what]) for (let k = 0; k < (what === "range" ? 3 : 10); k++) list.push(GEN[what](lv));
  else {
    GYM.dueReviews().filter((r) => hasMod(r.mod) && MODS[r.mod] && MODS[r.mod].lv.length).slice(0, 4).forEach((r) => list.push({ mod: r.mod, p: r.p, rid: r.id }));
    const mix = lv === 1 ? ["push", "push", "call", "odds", "equity", "real", "real", "whybet", "whybet", "call"] : lv === 3 ? ["push", "call", "icm", "mttp", "odds", "icm", "mttp", "resteal", "combo", "combo", "vs3bet", "realp", "realp", "icm", "push"] : ["push", "call", "icm", "mttp", "odds", "bbdef", "bbdef", "vs3bet", "vs3bet", "resteal", "real", "realp", "whybet", "bbdef", "realp"];
    const mixOk = mix.filter(hasMod);
    while (list.length < 15) list.push(GEN[pick(mixOk)](lv));
  }
  R = Math.random;
  if (!list.length) { GYMX.load(ACCESS.tier); say("התרגילים של הרמה הזו עוד נטענים, נסה שוב בעוד רגע"); return; }
  RUN.list = list; RUN.k = 0; RUN.res = []; RUN.what = what || "daily";
  show();
};
function show() {
  const root = document.getElementById("gymRoot"); if (!root) return;
  if (RUN.k >= RUN.list.length) return finish();
  const sp = RUN.list[RUN.k], Q = build(sp); if (Q.opts) Q.opts = actSort(Q.opts); RUN.cur = Q; RUN.answered = false;
  const prog = `<div class="gym-prog"><div style="width:${(RUN.k / RUN.list.length) * 100}%"></div></div>`;
  if (Q.range) { return showRange(root, Q, prog); }
  root.innerHTML = `${prog}<div class="gym-q">
    <div class="gym-qh"><span class="opb ${sp.rid ? "warn" : "info"}">${sp.rid ? "חזרה" : MODS[sp.mod].he}</span><span class="gym-n">${RUN.k + 1}/${RUN.list.length}</span><button type="button" class="opm-x" onclick="OPRO.gym.quit()">✕</button></div>
    <h3>${Q.title}</h3><p class="gym-ctx">${Q.ctx}</p>
    ${Q.cards || Q.board ? `<div class="gym-cards ltr">${(Q.cards || []).map(cardHTML).join("")}${Q.vs ? `<span class="gym-vs">מול</span>${Q.vs.map(cardHTML).join("")}` : ""}${Q.board ? `<span class="gym-vs">בורד</span><span class="gym-board">${Q.board.map(cardHTML).join("")}</span>` : ""}</div>` : ""}
    <div class="gym-opts">${Q.opts.map(([k, l]) => `<button type="button" class="gym-opt" data-k="${esc(k)}" onclick="OPRO.gym.answer(this.dataset.k)">${esc(actEn(l))}</button>`).join("")}</div>
    <div id="gymFb"></div></div>`; rdDom(root);
}
GYM._why = (sd) => whySpot(sd);
GYM._right = () => (RUN.cur ? RUN.cur.right : null); // used by tests
/* ---- lab grading: the same levels as the session review (best / good / inaccuracy / mistake / blunder), by how sure the answer is ---- */
const MSRC = { push: "chip", call: "chip", range: "chip", resteal: "chip", icm: "icm", odds: "math", equity: "math", combo: "math", whybet: "approx", realp: "approx", bbdef: "range", vs3bet: "range", real: "range", cash: "range", mttp: "theory", pro: "pro" };
const EXACT = { chip: 1, icm: 1, math: 1 };
function labRate(sp, ex) {
  const src = ex.src || MSRC[sp.mod] || "approx", exact = !!EXACT[src];
  let lvl = ex.lvl;
  if (!lvl) {
    if (ex.freq != null) { const t = ex.top == null ? 1 : ex.top; lvl = ex.freq >= t - 1e-9 ? "best" : ex.freq >= 0.25 ? "good" : ex.freq > 0.05 ? "inacc" : t >= 0.85 ? "mistake" : "inacc"; }
    else if (ex.ok) lvl = ex.close ? "good" : "best";
    else if (src === "icm" && ex.lossPct != null) lvl = ex.lossPct < 0.5 ? "inacc" : ex.lossPct < 1.5 ? "mistake" : "blunder";
    else if (src === "chip" && ex.loss) lvl = ex.loss <= 0.3 ? "inacc" : ex.loss <= 1.5 ? "mistake" : "blunder";
    else lvl = "mistake";
  }
  if (!exact && lvl === "blunder") lvl = "mistake"; // no "blunder" when the answer itself is an approximation
  const score = !exact && lvl === "inacc" ? 75 : !exact && lvl === "mistake" ? 50 : LV[lvl].s;
  return { lvl, score, w: exact ? 1 : 0.6, src, ok: lvl === "best" || lvl === "good", loss: src === "icm" ? 0 : ex.loss || 0, lossPct: src === "icm" ? ex.lossPct || 0 : 0 };
}
GYM._rate = labRate; // used by tests
function costTxt(rt) { return rt.lossPct ? ISO("-" + rt.lossPct.toFixed(2) + "%") + " מקופת הפרסים" : rt.loss ? ISO("-" + rt.loss.toFixed(2) + "BB") : ""; }
GYM.answer = function (k) {
  if (RUN.answered) return; RUN.answered = true;
  const Q = RUN.cur, ex = Q.explain(k), rt = labRate(Q.sp, ex), L = LV[rt.lvl];
  document.querySelectorAll(".gym-opt").forEach((b) => { b.disabled = true; if (b.dataset.k === Q.right || (rt.ok && b.dataset.k === k)) b.classList.add("right"); else if (b.dataset.k === k) b.classList.add(rt.lvl === "inacc" ? "near" : "wrong"); });
  record(Q.sp, rt.ok, rt.loss, rt);
  const src = "";
  const cost = costTxt(rt);
  document.getElementById("gymFb").innerHTML = `<div class="gym-fb ${rt.ok ? "ok" : rt.lvl === "inacc" ? "mid" : "bad"}"><div class="gym-fbh"><span class="opb ${L.cls}">${L.he}</span>${cost ? `<b>${cost}</b>` : ""}</div>${ex.html}${src}</div><div class="gym-next"><button type="button" class="btn gold" onclick="OPRO.gym.next()">${RUN.k + 1 < RUN.list.length ? "הבא" : "לסיכום"}</button></div>`;
  const fb = document.getElementById("gymFb"); rdDom(fb); if (fb && fb.scrollIntoView) fb.scrollIntoView({ block: "nearest", behavior: "smooth" });
  try { if (typeof sfx === "function") sfx(rt.ok ? "right" : "wrong"); } catch (e) {}
};
function record(sp, ok, loss, rt) {
  const st = GYM.state, d = today();
  st.days[d] = st.days[d] || { n: 0, ok: 0 }; st.days[d].n++; if (ok) st.days[d].ok++;
  const m = (st.mods[sp.mod] = st.mods[sp.mod] || { n: 0, ok: 0, loss: 0 }); m.n++; if (ok) m.ok++; m.loss += loss || 0;
  st.xp = (st.xp || 0) + (ok ? 10 : rt && rt.lvl === "inacc" ? 5 : 2);
  if (st.lastDay !== d) { const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10); st.streak = st.lastDay === y ? (st.streak || 0) + 1 : 1; st.lastDay = d; }
  // spaced repetition
  const id = sp.mod + ":" + JSON.stringify(sp.p);
  const r = st.review.find((x) => x.id === (sp.rid || id));
  const gaps = [0, 1, 3, 7, 21];
  if (r) { if (ok) { r.box++; if (r.box >= gaps.length) st.review.splice(st.review.indexOf(r), 1); else r.due = Date.now() + gaps[r.box] * 86400000; } else { r.box = 0; r.due = Date.now() + 600000; } }
  else if (!ok && sp.mod !== "range") st.review.push({ id, mod: sp.mod, p: sp.p, box: 0, due: Date.now() + 600000, src: "gym" });
  if (st.review.length > 200) st.review.shift();
  rt = rt || labRate(sp, { ok, loss });
  RUN.res.push({ mod: sp.mod, ok, loss: rt.loss, lossPct: rt.lossPct, lvl: rt.lvl, score: rt.score, w: rt.w, src: rt.src });
  // league: the same exercise counts once a month (challenge-link runs count like any other exercise)
  lgPush(sp.mod + ":" + lgHash(sp.rid || id), ok, GYM.state.level);
  GYM.save();
}
GYM.next = () => { RUN.k++; show(); };
GYM.quit = () => { RUN.list = []; GYM.render(); };
// what to work on, by module: one short tip each
const LTIP = {
  push: "תחזור על טווחי הפוש לפי עמדה. ככל שיש יותר שחקנים אחריך, הטווח צר יותר, ובאנטה הוא רחב יותר.",
  call: "תחשב מחיר קופה מול הטווח של מי שעשה פוש, לא מול הידיים החזקות שבו. מעמדה מאוחרת הטווח שלו רחב.",
  icm: "ב-ICM צ'יפים שמפסידים שווים יותר מצ'יפים שמרוויחים. תשלום צריך להיות צר יותר מפוש, ובבאבל צר עוד יותר.",
  odds: "הנוסחה: מה שמשלמים חלקי הקופה הסופית. חצי קופה = 25%, קופה מלאה = 33%.",
  equity: "זוג מול שני קלפים גבוהים בערך 50-50, יד שולטת בערך 70%, זוג גדול מול זוג קטן בערך 80%.",
  combo: "זוג = 6 קומבינציות, יד לא זוג = 16 (4 סוטד, 12 אופסוט). כל קלף שרואים מוריד קומבינציות.",
  whybet: "שאלה אחת לפני כל הימור: אילו ידיים חלשות משלמות לי, ואילו ידיים חזקות מקפלות. אם אין אף אחד מהשניים, צ'ק.",
  bbdef: "מה-BB עם אנטה מול פתיחה קטנה מגנים רחב מאוד, כי המחיר זול. מול עמדה מוקדמת מגנים צר יותר.",
  vs3bet: "בטורניר עם אנטה מקבלים מחיר טוב מול 3-bet קטן, אז ממשיכים עם בערך חצי מהידיים שפתחת. בקאש ב-100BB אין אנטה, ועל ידיים אופסוט כמו KJo ו-ATo הפתרונות חלוקים, אז שם גם פולד סביר. בשניהם משלמים קודם עם ידיים סוטד וזוגות.",
  mttp: "בטורנירים ה-SPR נמוך: בבורד יבש c-bet קטן ותדיר, בבורד מחובר יותר צ'קים, ומה-BB כמעט לא עושים דונק.",
  realp: "מול הימור תשווה את האקוויטי מול הטווח שמהמר כאן למחיר הקופה. הימור גדול בטרן ובריבר מכיל פחות בלופים.",
  cash: "בקאש 100BB אין אנטה: מ-UTG פותחים בערך 15-18% מהידיים, מה-BTN בערך 40%. מול פתיחה בעמדה משלמים עם זוגות וסוטד, ובלי עמדה מעדיפים \u20663-bet\u2069 או פולד.",
  real: "פתיחה לפי עמדה ועומק: עד 15BB פוש/פולד, 15-25BB פתיחה קטנה או פוש, ומעל זה טבלאות הפתיחה.",
  pro: "בידיים של מקצוענים תחפש את הסיבה: מה הטווח של היריב, ומה כל קו משיג מולו.",
  range: "תתחיל מהידיים החזקות ותרחיב לפי עמדה. ב-BTN וב-SB הטווח רחב בהרבה ממה שנדמה.",
  resteal: "ריסטיל טוב בא עם ידיים שלא אוהבות לשלם אבל יש להן אקוויטי מול התשלום: אסים, זוגות וקלפים גבוהים. מול פתיחה מ-BTN ו-SB עושים יותר.",
};
function labCoach(sc, leaks, n) {
  if (n < 5) return "עוד מעט תרגילים. תעשה עוד כמה כדי שהציון יהיה אמין.";
  const L = leaks[0], first = L ? ` הדבר הראשון לעבוד עליו: ${MODS[L.mod].he}.` : "";
  return sc >= 90 ? "אימון חזק מאוד. כמעט כל התשובות הן הקו החזק." + (L ? ` נשארה נקודה אחת: ${MODS[L.mod].he}.` : "")
    : sc >= 78 ? "אימון טוב. רוב התשובות נכונות, ויש מקום אחד שחוזר." + first
    : sc >= 62 ? "אימון סביר. יש ליק ברור, תתמקד בו ולא בהכול ביחד." + first
    : "אימון קשה. שווה לחזור על ההסברים של התרגילים שטעית בהם לפני האימון הבא." + first;
}
function finish() {
  const root = document.getElementById("gymRoot"); if (!root) return;
  const res = RUN.res, n = res.length, ok = res.filter((r) => r.ok).length;
  const loss = res.reduce((a, r) => a + (r.loss || 0), 0), lossPct = res.reduce((a, r) => a + (r.lossPct || 0), 0);
  const sw = res.reduce((a, r) => a + (r.w || 1), 0), sc = n ? Math.round(res.reduce((a, r) => a + (r.score == null ? (r.ok ? 100 : 30) : r.score) * (r.w || 1), 0) / sw) : null;
  const lv = { best: 0, good: 0, inacc: 0, mistake: 0, blunder: 0 }; res.forEach((r) => { if (r.lvl && lv[r.lvl] != null) lv[r.lvl]++; });
  let unitMsg = "";
  if (RUN.what && RUN.what.startsWith("unit:") && n) {
    const id = RUN.what.slice(5), sc0 = ok / n, st = GYM.state; st.units = st.units || {};
    const was = st.units[id] || 0; st.units[id] = Math.max(was, sc0); GYM.save();
    const f = unitOf(id), nxt = f && PATH[f.l][PATH[f.l].findIndex((u) => u.id === id) + 1];
    unitMsg = sc0 >= PASS ? `<p class="gym-unit-msg ok">עברת את היחידה "${f.u.he}".${nxt && was < PASS ? ` נפתחה היחידה הבאה: "${nxt.he}".` : ""}${f.u.exam && was < PASS ? " סיימת את המסלול של הרמה הזו." : ""}</p>` : `<p class="gym-unit-msg">כדי לעבור צריך 80% תשובות "טוב" ומעלה. נסה שוב, והתרגילים שטעית בהם יחזרו אליך.</p>`;
  }
  const by = {};
  res.forEach((r) => { const m = (by[r.mod] = by[r.mod] || { mod: r.mod, n: 0, ok: 0, ss: 0, sw: 0, lost: 0, bb: 0, pc: 0 }); m.n++; if (r.ok) m.ok++; const w = r.w || 1, s0 = r.score == null ? (r.ok ? 100 : 30) : r.score; m.ss += s0 * w; m.sw += w; m.lost += (100 - s0) * w; m.bb += r.loss || 0; m.pc += r.lossPct || 0; });
  const leaks = Object.values(by).filter((m) => m.ok < m.n).sort((a, b) => b.lost - a.lost).slice(0, 3);
  const K = ["best", "good", "inacc", "mistake", "blunder"];
  const bar = K.map((k) => (lv[k] ? `<i class="${LV[k].cls}" style="flex:${lv[k]}" title="${LV[k].he}"></i>` : "")).join("");
  const legend = K.map((k) => `<span><span class="opb ${LV[k].cls}">${LV[k].he}</span> ${lv[k]}</span>`).join("");
  const cost = [lossPct ? ISO("-" + lossPct.toFixed(2) + "%") + " מקופת הפרסים" : "", loss ? ISO("-" + loss.toFixed(1) + "BB") : ""].filter(Boolean).join(" · ");
  root.innerHTML = `<div class="gym-q gym-end"><h3>סיכום האימון</h3>
    <div class="opv-top"><div class="opv-score ${scoreCls(sc)}"><b>${sc == null ? "-" : sc}</b><span>מתוך 100</span></div>
     <div class="opv-kpi"><div><b>${ok}/${n}</b><span>טוב ומעלה</span></div><div><b>${lv.mistake + lv.blunder}</b><span>טעויות</span></div><div><b>${cost || "0"}</b><span>מה עלו הטעויות</span></div></div></div>
    ${n ? `<div class="opv-bar">${bar}</div><div class="opv-leg">${legend}</div>` : ""}
    <div class="opv-fb"><div class="opc-t">משוב מהמאמן</div><p>${bidi(labCoach(sc, leaks, n))}</p></div>
    ${unitMsg}
    ${leaks.length ? `<div class="opc-t">הליקים הגדולים באימון</div>${leaks.map((m, i) => `<div class="opv-leak"><div class="opv-lh"><b>${i + 1}. ${bidi(MODS[m.mod].he)}</b><span>${m.n - m.ok} מתוך ${m.n} לא מדויקות · ציון ${Math.round(m.ss / m.sw)}${m.pc ? " · " + ISO("-" + m.pc.toFixed(2) + "%") : m.bb ? " · " + ISO("-" + m.bb.toFixed(1) + "BB") : ""}</span></div>${LTIP[m.mod] ? `<p>${bidi(LTIP[m.mod])}</p>` : ""}</div>`).join("")}` : ""}
    <div class="opc-t">לפי נושא</div>${Object.values(by).map((m) => `<div class="gym-row"><span>${MODS[m.mod].he}</span><b>${m.ok}/${m.n} · <span class="${scoreCls(Math.round(m.ss / m.sw))}">${Math.round(m.ss / m.sw)}</span></b></div>`).join("")}
    <p class="opr-note">${n - ok ? `${n - ok} תרגילים שלא היו "טוב" ומעלה נכנסו לחזרה. הם יחזרו בעוד 10 דקות, ואחר כך במרווחים הולכים וגדלים.` : "אין טעויות. כל הכבוד."} הציון: "הכי טוב" 100, "טוב" 90, "אי-דיוק" 65, "טעות" 30, "טעות חמורה" 0. תשובות שנבדקו לפי קירוב נשקלות פחות ומקבלות ציון רך יותר (אי-דיוק 75, טעות 50).</p>
    <div class="gym-cta"><button type="button" class="btn gold" onclick="OPRO.gym.start()">עוד אימון</button><button type="button" class="btn ghost" onclick="OPRO.gym.shareResult(${ok},${n},${sc == null ? "null" : sc})">שתף תוצאה</button><button type="button" class="btn ghost" onclick="OPRO.gym.render()">חזרה</button></div></div>`;
}
GYM.shareResult = (ok, n, sc) => {
  const t = `OUTPLAY - אימון ${lvlName(GYM.state.level)}: ${sc != null ? `ציון ${sc}, ` : ""}${ok}/${n} נכונות${RUN.seed && RUN.what === "challenge" ? ` (אתגר ${RUN.seed})` : ""}`;
  if (navigator.share) navigator.share({ text: t }).catch(() => {}); else { try { navigator.clipboard.writeText(t); say("הועתק"); } catch (e) {} }
};
GYM.challenge = () => {
  const seed = (Math.random() * 1e9) | 0, url = `${location.origin}${location.pathname}?gym=${GYM.state.level}-${seed}`;
  const t = `אתגר OUTPLAY: 15 תרגילים ברמה ${lvlName(GYM.state.level)}. כולם מקבלים את אותם תרגילים.\n${url}`;
  if (navigator.share) navigator.share({ text: t }).catch(() => {}); else { try { navigator.clipboard.writeText(t); say("קישור האתגר הועתק"); } catch (e) { say(url); } }
};
/* ---- range painter ---- */
function showRange(root, Q, prog) {
  const p = Q.sp.p, sel = new Uint8Array(169);
  root.innerHTML = `${prog}<div class="gym-q"><div class="gym-qh"><span class="opb info">${MODS.range.he}</span><span class="gym-n">${RUN.k + 1}/${RUN.list.length}</span><button type="button" class="opm-x" onclick="OPRO.gym.quit()">✕</button></div>
   <h3>${Q.title}</h3><p class="gym-ctx">${Q.ctx}</p><p class="opr-note">לחץ או גרור על התאים. זוגות באלכסון, סוטד מעל, אופסוט מתחת.</p>
   ${gridHTML(() => ({}), { paint: true, id: "gymPaint" })}<div class="gym-next"><span id="gymPct" class="gym-pct">0% מהידיים</span><button type="button" class="btn gold" id="gymRangeGo">בדוק</button></div><div id="gymFb"></div></div>`; rdDom(root);
  const g = document.getElementById("gymPaint"); let down = false, mode = 1;
  const upd = () => { document.getElementById("gymPct").textContent = pct(S.rangePct(sel)) + " מהידיים"; };
  const hit = (el) => { if (!el || !el.dataset || el.dataset.i == null || RUN.answered) return; const i = +el.dataset.i; sel[i] = mode; el.classList.toggle("in", !!mode); upd(); };
  g.addEventListener("pointerdown", (e) => { const el = e.target.closest(".opcell"); if (!el) return; down = true; mode = sel[+el.dataset.i] ? 0 : 1; hit(el); e.preventDefault(); });
  g.addEventListener("pointermove", (e) => { if (!down) return; hit(document.elementFromPoint(e.clientX, e.clientY)); });
  window.addEventListener("pointerup", () => (down = false));
  document.getElementById("gymRangeGo").onclick = () => {
    if (RUN.answered) return; RUN.answered = true;
    let miss = 0, extra = 0, tot = 0;
    const cells = g.querySelectorAll(".opcell");
    for (let i = 0; i < 169; i++) {
      const inR = S.inPush(p.ante, p.behind, i, p.st), w = S.nCombos[i];
      if (inR) tot += w;
      if (inR && !sel[i]) { miss += w; cells[i].classList.add("miss"); }
      else if (!inR && sel[i]) { extra += w; cells[i].classList.add("extra"); }
      else if (inR) cells[i].classList.add("hit");
    }
    const score = Math.max(0, 1 - (miss + extra) / Math.max(1, tot));
    const rt = labRate(Q.sp, { src: "chip", lvl: score >= 0.95 ? "best" : score >= 0.85 ? "good" : score >= 0.7 ? "inacc" : "mistake" }), ok = rt.ok;
    record(Q.sp, ok, 0, rt);
    document.getElementById("gymFb").innerHTML = `<div class="gym-fb ${ok ? "ok" : rt.lvl === "inacc" ? "mid" : "bad"}"><div class="gym-fbh"><span class="opb ${LV[rt.lvl].cls}">${LV[rt.lvl].he}</span><b>דיוק ${pct(score)}</b></div><p>הטווח הנכון: ${pct(tot / 1326)} מהידיים. <span class="lg hit">ירוק</span> נכון, <span class="lg miss">כתום</span> חסר, <span class="lg extra">אדום</span> מיותר.</p></div><div class="gym-next"><button type="button" class="btn gold" onclick="OPRO.gym.next()">${RUN.k + 1 < RUN.list.length ? "הבא" : "לסיכום"}</button></div>`;
  };
}

/* ---- mount the gym as the first tab of the library ---- */
function mountGym() {
  const seg = document.querySelector("#tabLibrary .libseg");
  if (!seg || document.getElementById("libSeg_gym")) return;
  const b = document.createElement("button"); b.type = "button"; b.id = "libSeg_gym"; b.textContent = "מעבדת תרגול"; b.onclick = () => libPane("gym");
  seg.insertBefore(b, seg.firstChild);
  const pane = document.createElement("div"); pane.id = "libPane_gym"; pane.className = "hidden"; pane.innerHTML = '<div id="gymRoot"></div>';
  seg.parentNode.insertBefore(pane, seg.nextSibling);
  const tb = document.getElementById("tabbtnLib"); if (tb) { const sp = tb.querySelector(".tx b"); if (sp) sp.textContent = "מעבדת תרגול"; const s2 = tb.querySelector(".tx span"); if (s2) s2.textContent = "אימון יומי, פוש/פולד, טווחים וחזרה על טעויות"; }
  const _lp = libPane;
  window.libPane = libPane = function (name) {
    const g = document.getElementById("libPane_gym"), bt = document.getElementById("libSeg_gym");
    if (name === "gym") {
      ["hands", "spot", "table"].forEach((k) => { const e = document.getElementById("libPane_" + k); if (e) e.classList.add("hidden"); const x = document.getElementById("libSeg_" + k); if (x) x.classList.remove("active"); });
      g.classList.remove("hidden"); bt.classList.add("active"); if (!RUN.list.length) GYM.render(); return;
    }
    g.classList.add("hidden"); bt.classList.remove("active"); return _lp.apply(this, arguments);
  };
  // make the gym the default pane
  ["hands", "spot", "table"].forEach((k) => { const x = document.getElementById("libSeg_" + k); if (x) x.classList.remove("active"); });
  b.classList.add("active");
}
function deepLink() {
  const m = /[?&]gym=(\d)-(\d+)/.exec(location.search); if (!m) return;
  setTimeout(() => { try { switchTab("library"); libPane("gym"); GYM.state.level = +m[1]; RUN.what = "challenge"; GYM.start(null, +m[2]); RUN.what = "challenge"; } catch (e) { console.warn(e); } }, 600);
}


/* =====================================================================
   6. REMOTE TABLE  (chat, emoji reactions, your-turn alerts, host handoff)
   ===================================================================== */
const RT = (OPRO.remote = { ver: 0, seen: LS.get("op_chat_seen", {}), msgs: [], open: false, polling: false, room: null, unread: 0, lastTurn: null });
const EMOJI = ["👏", "🔥", "😂", "😮", "😬", "🤔", "💪", "🙈"];
const PHRASES = ["יד יפה", "ניס", "GG", "רגע, חושב", "וואו", "בהצלחה"];
function inRoom() { return typeof remoteMode !== "undefined" && remoteMode && myRoom && G && !G.ended; }
async function rtPoll() {
  if (RT.polling) return; RT.polling = true;
  try {
    while (inRoom()) {
      if (RT.room !== myRoom) { RT.room = myRoom; RT.ver = 0; RT.msgs = []; }
      let r;
      try { r = await fetch(`/api/kv/get?key=${encodeURIComponent(`room_${myRoom}_chat`)}&since=${RT.ver}&wait=20000`, { headers: authHdr() }); } catch (e) { await new Promise((x) => setTimeout(x, 3000)); continue; }
      if (!r.ok) { await new Promise((x) => setTimeout(x, 5000)); continue; }
      const j = await r.json().catch(() => null); if (!j || !j.ok) { await new Promise((x) => setTimeout(x, 3000)); continue; }
      const changed = j.ver !== RT.ver; RT.ver = j.ver;
      if (changed && j.value) { let arr = []; try { arr = JSON.parse(j.value); } catch (e) {} onChat(arr); }
      else if (!changed) await new Promise((x) => setTimeout(x, 300));
    }
  } finally { RT.polling = false; }
}
function onChat(arr) {
  const seen = RT.seen[myRoom] || 0, first = !RT.msgs.length;
  const fresh = arr.filter((m) => m.ts > seen && !RT.msgs.some((x) => x.id === m.id));
  RT.msgs = arr.filter((m) => m.kind === "msg").slice(-60);
  fresh.forEach((m) => {
    if (m.kind === "react") { if (Date.now() - m.ts < 15000) floatReact(m); }
    else if (!RT.open && m.seat !== mySeat) RT.unread++;
  });
  if (!first || fresh.length) renderChat();
  if (RT.open) markSeen();
}
function markSeen() { const last = RT.msgs.length ? RT.msgs[RT.msgs.length - 1].ts : 0; RT.seen[myRoom] = Math.max(RT.seen[myRoom] || 0, last, Date.now() - 1000); LS.set("op_chat_seen", RT.seen); RT.unread = 0; }
function floatReact(m) {
  const el = document.createElement("div"); el.className = "op-react"; el.innerHTML = `<b>${esc(m.text)}</b><span>${esc(m.name || "")}</span>`;
  const seatEl = document.querySelector(`.seat[data-k="${m.seat}"]`);
  if (seatEl) { const r = seatEl.getBoundingClientRect(); el.style.left = r.left + r.width / 2 + "px"; el.style.top = r.top + r.height * 0.2 + "px"; }
  else { el.style.left = "50%"; el.style.top = "30%"; }
  document.body.appendChild(el); setTimeout(() => el.remove(), 2400);
}
async function rtSend(kind, text) {
  if (!inRoom()) return;
  try {
    const r = await fetch("/api/room/chat", { method: "POST", headers: authHdr(), body: JSON.stringify({ code: myRoom, kind, text }) });
    if (r.status === 429) say("לאט יותר");
  } catch (e) { say("ההודעה לא נשלחה"); }
}
OPRO.chatSend = () => { const i = document.getElementById("opChatIn"); if (!i || !i.value.trim()) return; rtSend("msg", i.value.trim()); i.value = ""; };
OPRO.react = (e) => rtSend("react", e);
OPRO.say = (t) => rtSend("msg", t);
OPRO.toggleChat = () => { RT.open = !RT.open; if (RT.open) markSeen(); renderChat(); if (RT.open) setTimeout(() => { const i = document.getElementById("opChatIn"); if (i && window.innerWidth > 760) i.focus(); }, 50); };
function renderChat() {
  let w = document.getElementById("opChatW");
  if (!inRoom()) { if (w) w.remove(); return; }
  if (!w) { w = document.createElement("div"); w.id = "opChatW"; document.body.appendChild(w); }
  const me = mySeat;
  w.className = RT.open ? "open" : "";
  w.innerHTML = `<button type="button" class="op-chatbtn" onclick="OPRO.toggleChat()" aria-label="צ'אט">💬${RT.unread ? `<i>${RT.unread}</i>` : ""}</button>
   ${RT.open ? `<div class="op-chat"><div class="op-chat-h"><b>צ'אט השולחן</b>${isHost ? '<button type="button" class="op-lnk" onclick="OPRO.handoff()">העבר ניהול למכשיר אחר</button>' : ""}<button type="button" class="opm-x" onclick="OPRO.toggleChat()">✕</button></div>
    <div class="op-emo">${EMOJI.map((e) => `<button type="button" onclick="OPRO.react('${e}')">${e}</button>`).join("")}</div>
    <div class="op-msgs" id="opMsgs">${RT.msgs.length ? RT.msgs.map((m) => `<div class="op-m ${m.seat === me ? "me" : ""}"><span>${esc(m.name || "שחקן")}${m.host ? " · מאמן" : ""}</span><p>${esc(m.text)}</p></div>`).join("") : '<div class="opc-empty">עוד אין הודעות. אפשר לשלוח תגובה מהירה.</div>'}</div>
    <div class="op-ph">${PHRASES.map((t) => `<button type="button" onclick="OPRO.say('${t}')">${t}</button>`).join("")}</div>
    <form class="op-in" onsubmit="event.preventDefault();OPRO.chatSend()"><input id="opChatIn" maxlength="200" placeholder="כתוב הודעה" autocomplete="off"><button type="submit" class="btn gold sm">שלח</button></form></div>` : ""}`;
  const box = document.getElementById("opMsgs"); if (box) box.scrollTop = box.scrollHeight;
}
/* your-turn alert: tab title, vibration and a soft chime when the page is in the background */
let blink = null; const baseTitle = document.title;
function turnWatch() {
  const mine = inRoom() && G.current === mySeat && G.street !== "SHOWDOWN" && !G.paused;
  const key = mine ? G.hand + "_" + G.street + "_" + (G.log ? G.log.length : 0) : null;
  if (mine && key !== RT.lastTurn) {
    RT.lastTurn = key;
    if (RT.open && window.innerWidth < 760) { RT.open = false; renderChat(); } // never cover the action buttons on a phone
    try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate([120, 60, 120]); } catch (e) {}
    if (document.hidden) {
      clearInterval(blink); let on = false; blink = setInterval(() => { on = !on; document.title = on ? "● התור שלך" : baseTitle; }, 900);
      try { const a = new (window.AudioContext || window.webkitAudioContext)(), o = a.createOscillator(), g = a.createGain(); o.frequency.value = 880; g.gain.value = 0.06; o.connect(g); g.connect(a.destination); o.start(); o.stop(a.currentTime + 0.18); } catch (e) {}
    }
  }
  if (!mine && blink) { clearInterval(blink); blink = null; document.title = baseTitle; }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && blink) { clearInterval(blink); blink = null; document.title = baseTitle; } });
/* host handoff: continue running the room from another device if the laptop dies */
OPRO.handoff = () => {
  let saved = null; try { saved = JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) {}
  if (!saved || !saved.isHost || !saved.hostToken) { say("אין כאן חדר פעיל לניהול"); return; }
  const url = `${location.origin}${location.pathname}#hosthand=${btoa(unescape(encodeURIComponent(JSON.stringify(saved))))}`;
  modal(`<div class="opm-h"><h3>העברת ניהול החדר</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>
    <p class="gym-ctx">פתח את הקישור במכשיר אחר (למשל בטלפון), והחדר ימשיך מאותה יד בדיוק. סגור את המכשיר הזה אחרי המעבר, כדי ששני מכשירים לא ינהלו את החדר יחד.</p>
    <p class="opr-note">הקישור נותן שליטה מלאה בחדר. אל תשלח אותו לשחקנים.</p>
    <input class="op-url" readonly value="${esc(url)}" onclick="this.select()">
    <div class="opm-f"><button type="button" class="btn gold" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.querySelector('.op-url').value).then(()=>OPRO.closeModal())">העתק קישור</button></div>`);
};
function handoffBoot() {
  const m = /#hosthand=([^&]+)/.exec(location.hash); if (!m) return false;
  try {
    const saved = JSON.parse(decodeURIComponent(escape(atob(m[1]))));
    if (saved && saved.isHost && saved.hostToken && saved.myRoom) { localStorage.setItem(SESSION_KEY, JSON.stringify(saved)); location.replace(location.pathname); return true; }
  } catch (e) { console.warn("handoff", e); }
  window.history.replaceState(null, "", location.pathname); return false;
}
setInterval(() => {
  try {
    if (inRoom()) { if (!document.getElementById("opChatW")) renderChat(); if (!RT.polling) rtPoll(); turnWatch(); }
    else { const w = document.getElementById("opChatW"); if (w) w.remove(); }
    if (!soloHero()) { const c = document.getElementById("opCoach"); if (c && (!G || G.ended || soloHero() == null)) c.remove(); }
  } catch (e) {}
}, 700);


/* =====================================================================
   7. RECORDING HELPERS  (star a hand for the highlights reel, memory guard, wake lock)
   ===================================================================== */
const REC = (OPRO.rec = { stars: new Set(), warned: false });
function recOn() { try { return typeof screenRec !== "undefined" && screenRec && screenRec.rec; } catch (e) { return false; } }
OPRO.star = (quiet) => {
  if (!recOn() || !G) return;
  REC.stars.add(G.hand);
  // recording started in the middle of this hand: open a mark for it so the star is not lost
  try { if (screenRec.cur == null && G.street !== "SHOWDOWN") screenRec.cur = Math.max(0, (Date.now() - screenRec.t0) / 1000 - 15); } catch (e) {}
  // hand already finished: patch its mark directly
  try { const m = (screenRec.marks || []).find((x) => x.h === G.hand); if (m) m.star = true; } catch (e) {}
  if (quiet === true) return; // the star on the top line, which says its own line
  say(`יד #${G.hand} סומנה לסרטון ההיילייטס`);
  const b = document.getElementById("opStar"); if (b) { b.classList.add("on"); setTimeout(() => b.classList.remove("on"), 900); }
};
function recTick() {
  if (!recOn()) { REC.warned = false; if (!document.getElementById("recChip")) REC.stars.clear(); return; }
  const chip = document.getElementById("recChip");
  if (chip && !document.getElementById("opStar")) {
    const b = document.createElement("button"); b.type = "button"; b.id = "opStar"; b.title = "סמן את היד להיילייטס (מקש B)"; b.textContent = "★";
    b.onclick = OPRO.star; chip.insertBefore(b, chip.lastChild);
  }
  // in-memory recording (no folder, no Drive) grows in RAM until the tab dies
  if (!REC.warned && !screenRec.writer && !screenRec.drv && screenRec.bytes > 700 * 1048576) {
    REC.warned = true;
    modal(`<div class="opm-h"><h3>ההקלטה נשמרת בזיכרון</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>
      <p class="gym-ctx">ההקלטה הגיעה ל-${Math.round(screenRec.bytes / 1048576)}MB ונשמרת בזיכרון הדפדפן, כי לא נבחרה תיקייה. מעבר לכ-1.5GB הלשונית עלולה לקרוס והסרטון יאבד.</p>
      <p class="opr-note">מומלץ לעצור עכשיו (הקובץ יירד), ולהתחיל הקלטה חדשה עם בחירת תיקייה.</p>
      <div class="opm-f"><button type="button" class="btn gold" onclick="OPRO.closeModal();stopScreenRec()">עצור ושמור</button><button type="button" class="btn ghost" onclick="OPRO.closeModal()">המשך להקליט</button></div>`);
  }
}
setInterval(() => { try { recTick(); } catch (e) {} }, 1000);
document.addEventListener("keydown", (e) => { if ((e.key === "b" || e.key === "B" || e.key === "נ") && recOn() && !(e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) OPRO.star(); });
// the screen must not sleep during a lesson or a recording (the lock drops whenever the tab is hidden)
document.addEventListener("visibilitychange", () => { try { if (!document.hidden && ((G && !G.ended) || (typeof myRoom !== "undefined" && myRoom)) && "wakeLock" in navigator) navigator.wakeLock.request("screen").catch(() => {}); } catch (e) {} });
function starAfterHand(hadMistake) {
  if (!recOn() || !G) return;
  if (hadMistake) REC.stars.add(G.hand); // teaching moments go into the highlights
  try { (screenRec.marks || []).forEach((m) => { if (REC.stars.has(m.h)) m.star = true; }); } catch (e) {}
}

/* ---- boot ---- */
function boot() {
  if (hhBoot()) return;
  if (handoffBoot()) return;
  try { lobby(); } catch (e) { console.warn(e); }
  try { mountGym(); } catch (e) { console.warn(e); }
  wrap(); hookStart(); GYM.pull(); deepLink();
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") OPRO.closeModal();
    const pane = document.getElementById("libPane_gym");
    if (!pane || pane.classList.contains("hidden") || !RUN.list.length) return;
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if (RUN.answered && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); GYM.next(); return; }
    const n = +e.key; if (!RUN.answered && n >= 1 && RUN.cur && RUN.cur.opts && n <= RUN.cur.opts.length) GYM.answer(RUN.cur.opts[n - 1][0]);
  });
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
