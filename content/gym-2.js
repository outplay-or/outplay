"use strict";
/* OUTPLAY practice lab - level 2 modules.
   The server sends this file only to accounts whose tier opens level 2 (/api/content/gym/2.js).
   It runs inside pro.js through OPRO._gym.add: X carries the shared helpers. */
OPRO._gym.add(2, (X) => {
const { S, DR, ICM, BX, GYM, pick, ri, wIn, sampleCards, ISO, pct, posName, rng, gridHTML, SRC, T3, drillGrade, cashSplit } = X;
const R = (...a) => X.R()(...a);
const REALP = [["Js8s","2d6c4d",4.6,1.5,12.1,"BB","EP","call","open","f"],["2cAd","7cKh9h",4.6,1.4,19.8,"BB","EP","call","open","f"],["8h9h","Ac6c6dKs3c",4.6,1.5,24.8,"BB","EP","call","open","f"],["TsTh","4hQc8sAs",9.9,2.3,26.9,"EP","CO","open","call","f"],["Kc3c","Td4c4s",4.8,1.3,23.5,"BB","CO","call","open","c"],["Kh3s","6h8c7d",4.6,1.8,30.4,"BB","BTN","call","open","f"],["TsTh","KcAhJs3c",21.3,4.5,48.3,"EP","BTN","3bet","call","c"],["TsTh","KcAhJs3c6d",30.3,13.6,43.8,"EP","BTN","3bet","call","f"],["4d4s","3d6s7d8d",8.1,2.2,42.0,"CO","BB","call","call","c"],["8cAs","6h9h9d3s",5.0,4.0,12.9,"EP","BB","open","call","f"],["Tc9d","5d6cJc",4.6,1.4,26.8,"BB","BTN","call","open","f"],["Ts7d","6sKd4d",4.7,1.5,30.9,"BB","EP","call","open","r"],["7hJd","Ts5d6c",4.7,3.6,3.8,"HJ","BB","open","call","c"],["7s7h","ThJh6d2h",6.2,7.5,7.6,"SB","BB","call","call","c"],["Tc4c","7d8c2hQd",4.7,4.6,23.3,"BB","CO","call","open","f"],["9c6s","9s4c2d",4.7,1.8,23.5,"BB","HJ","call","open","c"],["TcTh","8hJcKcKsQh",5.0,3.0,15.4,"HJ","BB","open","call","f"],["9s9h","9c3h4h",15.6,4.2,38.1,"HJ","BTN","open","3bet","c"],["2h2d","8hQs4d5s",5.0,6.5,44.4,"BTN","BB","open","call","f"],["8sQh","9dKhTs5h",5.2,2.0,41.5,"HJ","SB","open","call","f"],["AhJh","Jc9s3c",15.7,9.2,37.5,"EP","CO","open","3bet","r"],["Qc7h","3dKd6dAh",2.1,1.5,22.4,"BB","SB","call","call","f"],["8s3s","8c2cAh",4.7,2.0,64.0,"BB","EP","call","open","c"],["8s3s","8c2cAhKs",8.7,5.0,62.0,"BB","EP","call","open","f"],["2s2h","5cAh8d7cJh",8.1,6.0,36.9,"EP","BB","open","call","f"],["Kd3d","Tc9dQd",2.1,1.1,21.3,"BB","SB","call","call","r"],["QdAd","8c9dAh",17.6,9.3,28.4,"HJ","CO","open","3bet","r"],["TcTd","4cJc6s",5.0,2.0,41.6,"BB","EP","call","open","c"],["As2c","Kh3h7s",4.5,1.0,26.9,"BB","SB","call","open","c"],["As2c","Kh3h7sQhKc",6.5,2.4,25.9,"BB","SB","call","open","f"],["KhQs","4h6dJc",6.0,3.0,36.8,"EP","CO","open","call","r"],["8c5c","3cAdKcQc",16.6,6.5,25.9,"BTN","EP","call","open","r"],["6d4d","6s2s6c4s",7.2,4.2,12.6,"BB","CO","call","open","c"],["6d4d","6s2s6c4s8s",15.6,66.5,8.4,"BB","CO","call","open","c"],["KsQh","Th5s7d4h",11.9,3.7,24.6,"CO","BB","open","call","f"],["7c9s","Jh8c5d",4.7,2.0,35.2,"BB","EP","call","open","c"],["7c9s","Jh8c5dTs",8.7,4.8,33.2,"BB","EP","call","open","r"],["Qd8h","9h8sKh",2.6,2.0,30.5,"BB","EP","call","call","c"],["Qd8h","9h8sKhAh",6.6,5.7,28.5,"BB","EP","call","call","f"],["JdJh","ThKc9s",22.1,6.8,59.4,"SB","BTN","3bet","open","r"],["9dTs","8sJh5s",2.2,2.0,72.9,"BB","SB","call","call","c"],["9dTs","8sJh5s6d",6.2,8.8,70.9,"BB","SB","call","call","c"],["9dTs","8sJh5s6dKh",23.7,26.2,62.1,"BB","SB","call","call","f"],["KdQd","Qh5h4d7h",15.9,8.8,77.2,"BB","SB","open","call","f"],["Jd9d","9s3d6h",5.7,2.2,132.7,"BTN","EP","call","open","r"],["9dKc","9c2dAs2c",8.4,3.1,194.8,"BB","HJ","call","open","f"],["8hQh","6s9sJd",4.7,1.2,10.5,"BB","EP","call","open","f"],["2h7h","KcQh4s",4.7,1.6,24.6,"BB","CO","call","open","f"],["ThAd","Qs2d7c",4.6,1.5,16.1,"BB","CO","call","open","c"],["ThAd","Qs2d7c4d",7.6,4.9,14.6,"BB","CO","call","open","f"],["9sQh","8dTcAs",4.7,2.3,19.1,"BB","HJ","call","open","c"],["9sQh","8dTcAs7c",9.2,5.0,16.8,"BB","HJ","call","open","f"],["8dQs","Td4dKs",4.7,1.9,11.8,"BB","CO","call","open","f"],["5c5d","Qs5hTc",4.7,1.7,45.2,"BB","BTN","call","open","c"],["2h2d","4h4cKsTh",7.2,3.0,34.0,"BB","SB","call","open","c"],["7hKh","3d2c6c5c",12.1,4.3,17.9,"EP","BTN","open","call","f"],["6c3c","AcTs4d",5.7,2.2,16.5,"BTN","EP","call","open","f"],["Ac7c","AhQs9s3h3s",14.6,7.8,51.4,"BB","SB","call","call","c"],["QsJd","8hQc9cTd",5.6,2.5,58.3,"HJ","BB","open","call","c"],["QsJd","8hQc9cTd6c",10.6,6.0,55.8,"HJ","BB","open","call","c"],["JdJs","As4d3c6h8c",13.1,10.0,40.6,"EP","BB","open","call","f"],["TdAs","Jc3dJd7c3s",9.0,8.5,28.2,"HJ","BB","open","call","c"],["4c7c","5h5s8hKd",4.6,2.9,39.6,"BB","BTN","call","open","f"],["9sJs","Th6cQh9c",8.2,3.5,31.3,"EP","BTN","open","call","c"],["5d3d","8sTsKd5s",8.6,5.0,53.9,"SB","BB","call","call","f"],["4c7c","9c6hTc3c",16.6,9.0,53.4,"BTN","EP","call","call","r"],["KsAs","Js4s8c6s",10.7,3.9,103.4,"EP","EP","call","call","r"],["QcKd","5h6d6h",16.1,6.0,94.4,"BTN","SB","open","3bet","f"],["KdJd","3h6d4d",6.7,3.0,60.4,"EP","CO","open","call","r"],["9sJs","2sKcTc",3.1,4.0,85.6,"BB","BTN","call","call","c"],["JdQc","Jc6sTh9hQs",10.1,11.1,61.8,"EP","BB","open","call","f"],["6dAd","4sAsQh",6.2,3.5,68.2,"BB","CO","call","open","c"],["6dAd","4sAsQhJh7h",13.2,7.0,64.7,"BB","CO","call","open","f"],["Jc7c","4cTd2d",5.0,2.0,134.6,"BB","HJ","call","open","c"]];
// villain's range by preflop role (top x% of hands), then narrowed by "would he bet this?" on this board
const PCUT = { open: { EP: 0.18, HJ: 0.25, CO: 0.32, BTN: 0.45, SB: 0.45, BB: 0.45 }, call: 0.4, bbcall: 0.6, "3bet": 0.09, "4bet+": 0.05 };
function eqVsBettor(hole, board, cut, street, s, N) {
  const known = new Set([...hole, ...board]);
  const rest = []; for (const su of "shdc") for (const r of GTO.RK) { const c = r + su; if (!known.has(c)) rest.push(c); }
  const pool = GTO.combos.filter((c) => c.p <= cut && !known.has(c.a) && !known.has(c.b));
  let win = 0, tot = 0;
  for (let it = 0; it < N; it++) {
    let cb = pool[(R() * pool.length) | 0];
    for (let t = 0; t < 14; t++) { const sc = GTO.made([cb.a, cb.b], board); if (R() < GTO.betWeight(sc, street, s)) break; cb = pool[(R() * pool.length) | 0]; }
    const used = new Set([cb.a, cb.b]), run = [];
    while (run.length < 5 - board.length) { const c = rest[(R() * rest.length) | 0]; if (!used.has(c)) { used.add(c); run.push(c); } }
    const full = board.concat(run), d = cmp(best7(hole.concat(full)), best7([cb.a, cb.b].concat(full)));
    win += d > 0 ? 1 : d === 0 ? 0.5 : 0; tot++;
  }
  return win / tot;
}
function realPostSpot(r) {
  const [cc, bs, pot, bet, stk, hp, vp, hr, vr, act] = r;
  const hole = [cc.slice(0, 2), cc.slice(2, 4)], board = bs.match(/../g);
  const street = board.length === 3 ? "FLOP" : board.length === 4 ? "TURN" : "RIVER";
  const cut = vr === "open" ? PCUT.open[vp] || 0.3 : vr === "call" ? (vp === "BB" ? PCUT.bbcall : PCUT.call) : PCUT[vr] || 0.4;
  const s = bet / Math.max(0.5, pot);
  const saved = X.R(); X.setR(rng(1 + [...(cc + bs)].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7))); // same equity every time for the same spot
  let eq; try { eq = eqVsBettor(hole, board, cut, street, s, 1200); } finally { X.setR(saved); }
  const call = Math.min(bet, stk), need = call / (pot + bet + call);
  // the equity runs to the river; a small extra allowance before the river for implied odds (minus realization out of position)
  const margin = street === "RIVER" ? 0 : street === "TURN" ? 0.02 : 0.03;
  const canRaise = stk > bet * 1.2;
  const w = { fold: 0, call: 0, raise: 0 };
  if (eq >= 0.68 && canRaise) { w.raise = 0.6; w.call = 0.4; }
  else if (eq >= need - margin) { w.call = 1; if (eq >= 0.58 && canRaise) { w.call = 0.6; w.raise = 0.4; } }
  else { w.fold = 1; if (eq >= need - margin - 0.03) { w.fold = 0.6; w.call = 0.4; } }
  const best = Object.keys(w).sort((a, b) => w[b] - w[a])[0];
  return { hole, board, street, pot, bet, stk, hp, vp, hr, vr, act, eq, need, margin, w, best, canRaise, cut };
}
// BB vs one open: weights from the range tables (+ the wide ante defence vs a small open)
function bbW(grp, ante, osz, k, eff) {
  const B = ante && grp !== "SB" && X.BBD ? X.BBD.weights(grp, osz, eff || 40) : null;
  if (B) { const x = B.w[S.idxOf[k]]; return { fold: x.fold, call: x.call, raise: x.raise, jam: x.jam, B }; }
  const T = DR.VS["BB:" + grp] || DR.VS["BB:CO"], w = { fold: 0, call: 0, raise: wIn(T[0], k) };
  w.call = wIn(T[1], k);
  if (ante && osz <= 2.6) w.call = Math.max(w.call, wIn(DR.BBA[["EP", "HJ"].includes(grp) ? "early" : "late"], k) * (osz <= 2.2 ? 1 : 0.8));
  if (osz > 3.2) w.call *= Math.max(0.35, 3 / osz);
  w.call = Math.min(w.call, 1 - Math.min(1, w.raise)); w.fold = Math.max(0, 1 - w.raise - w.call);
  return w;
}
// the opener facing a 3-bet in a tournament with an ante, 20-40BB (T3.face, as the bots): sizes the shares were published for
const V3 = { open: 2.2, left: { EP: 8, HJ: 4, CO: 3, BTN: 2 }, IP: { 20: 5, 25: 5.5, 30: 6, 40: 7 }, BB: { 20: 6, 25: 6.5, 30: 7, 40: 9 } };
const v3Size = (p) => (V3[p.three] || V3.IP)[p.e], v3T = (p) => T3.face(p.me, p.three, v3Size(p), V3.open, p.e, V3.left[p.me]);
// opener vs a 3-bet in cash at 100BB: same logic as the bots (deepSpot)
const ORD6 = { EP: 0, HJ: 1, CO: 2, BTN: 3, SB: 4, BB: 5 };
function v3W(me, three, k) {
  const ip = !["SB", "BB"].includes(three) ? false : true; // the opener is in position vs the blinds
  const T = DR.F3[ip ? "IP" : "OOP"];
  let wv = wIn(T[0], k), wb = wIn(T[1], k), wc = wIn(T[2], k);
  if (["SB", "BB", "BTN"].includes(three) || ["BTN", "CO", "SB"].includes(me)) { wc = Math.max(wc, wIn(DR.F3wide, k)); if (/^(JJ|AQs)$/.test(k)) wv = Math.max(wv, 0.4); }
  const raise = Math.min(1, wv + wb), call = Math.min(wc, 1 - raise);
  return { raise, call, fold: Math.max(0, 1 - raise - call), value: wv, bluff: wb };
}
// equity vs a range (top `cut` of hands), optionally only the part that passes `keep`

// boards for the tournament postflop drills (drawn with the lab's seeded random)
function mttDeal(n, used) { const RR = "23456789TJQKA", o = [], u = new Set(used || []); while (o.length < n) { const c = RR[(R() * 13) | 0] + "shdc"[(R() * 4) | 0]; if (!u.has(c)) { u.add(c); o.push(c); } } return o; }
function mttBoard(want) {
  for (let t = 0; t < 600; t++) {
    const b = mttDeal(3), x = BX.info(b), c = BX.cls(b);
    if (want === "any") return b;
    if (want === "pairlow" && x.paired && x.hi <= 8 && x.hi >= 3) return b;
    if (want === c) return b;
  }
  return mttDeal(3);
}
// flop that checked through (dry-ish, two-tone) + a turn of the asked type
function mttProbeBoard(type) {
  for (let t = 0; t < 2000; t++) {
    const b = mttDeal(4), f = b.slice(0, 3), x = BX.info(f), tr = b[3], RR = "23456789TJQKA";
    if (x.paired || x.mono || x.straight) continue;
    const fs = f.map((c) => c[1]), two = fs.filter((z) => z === fs.find((y) => fs.filter((w) => w === y).length === 2)).length === 2;
    const tx = BX.info(b), tr0 = RR.indexOf(tr[0]);
    if (type === "flush" && two && f.filter((c) => c[1] === tr[1]).length === 2 && !tx.paired) return b;
    if (type === "straight" && !tx.paired && tx.straight && f.filter((c) => c[1] === tr[1]).length < 2 && !BX.info(f).straight) return b;
    if (type === "blank" && !tx.paired && !tx.straight && tr0 <= 5 && tr0 < Math.min(...x.r) && f.filter((c) => c[1] === tr[1]).length < 2) return b;
    if (type === "over" && !tx.paired && !tx.straight && tr0 >= 10 && tr0 > x.hi && f.filter((c) => c[1] === tr[1]).length < 2) return b;
  }
  return mttDeal(4);
}
// ICM practice table: seats in acting order, last two are SB and BB (BB posts the ante)
function icmGymTable(p) {
  const n = p.n, c = Array(n).fill(0); c[n - 2] = 0.5; c[n - 1] = 2;
  const T = p.stacks.slice(), r = T.map((x, i) => x - c[i]);
  return { r, c, T, pot: 2.5 };
}
// payout structures (relative to 1st place). Older saved questions have no pz: they keep the standard final table / bubble.
const PZ = {
  ft: { he: "שולחן גמר רגיל", t: ICM.FT },
  flat: { he: "שולחן גמר עם פרסים שטוחים", t: [100, 70, 52, 40, 31, 24, 19, 15.5, 13] },
  steep: { he: "שולחן גמר עם פרס ראשון גבוה", t: [100, 55, 35, 25, 19, 15, 12, 10, 8.5] },
};
function icmGymPrizes(p) {
  if (p.kind === "sat") return Array(p.n - 1).fill(100).concat([0]); // satellite: every seat left but one wins the same ticket
  if (p.kind === "ft") return (PZ[p.pz] || PZ.ft).t.slice(0, p.n);
  return ICM.BUBBLE.slice(0, p.n - 1).concat([0]);
}
function icmGymSolve(p, linear) {
  const behind = []; for (let x = p.sh + 1; x < p.n; x++) behind.push(x);
  return ICM.solve(p.sh, behind, { tb: icmGymTable(p), prizes: icmGymPrizes(p), linear, bbSeat: p.n - 1, iters: 120 });
}

/* ---- resteal: a first-in open from CO/BTN/SB at 12-25BB with a BB ante, and the BB answers all-in or fold.
   The opener's open range comes from the range tables (an assumption); from there the jam range and the opener's call range
   are solved together (fictitious play), in chip EV or with ICM over the outcomes of the hand. ---- */
// the solve itself lives in pro.js (OPRO.rs), shared with the bots' BB defence under 25BB
const rsTable = (p) => X.RS.table(p);
const rsSolve = (p) => X.RS.solve(p, p.icm ? icmGymPrizes(p) : null);
GYM._rs = (p) => rsSolve(p); // used by tests

const GEN = {
  mttp(lv) {
    const kinds = lv >= 3 ? ["cbet", "cbet", "donk", "facecb", "spr", "probe", "probe", "tbp", "cover"] : ["cbet", "cbet", "donk", "facecb", "spr", "spr"];
    const kind = pick(kinds), p = { kind };
    const want = { cbet: pick(["dry", "dry", "low", "wet", "wet"]), donk: pick(["dry", "low", "mid", "wet"]), facecb: "any", spr: pick(["low", "mid", "wet"]), probe: "any", tbp: pick(["dry", "low"]), cover: "pairlow" }[kind];
    p.board = mttBoard(want);
    if (kind === "cbet" || kind === "donk") p.bb = pick([20, 25, 30, 40, 50]);
    if (kind === "facecb") p.q = pick(["raise", "fold"]);
    if (kind === "spr") { p.deep = pick([40, 40, 60, 100]); p.three = R() < 0.7; }
    if (kind === "probe") { p.turn = pick(["flush", "straight", "blank", "blank", "over"]); p.board = mttProbeBoard(p.turn); }
    if (kind === "tbp") p.q = pick(["flop", "turn"]);
    return { mod: "mttp", p };
  },
  icm(lv) {
    // a synthetic table in acting order (blinds last): stacks in BB, a payout preset, hero first in or facing a first-in shove
    const u = R(), kind = u < 0.5 ? "ft" : u < 0.85 ? "bubble" : "sat", n = kind === "ft" ? pick([6, 7, 8, 9]) : kind === "sat" ? pick([5, 6, 7]) : pick([7, 8, 9]);
    const stacks = Array.from({ length: n }, () => pick([5, 7, 8, 10, 12, 14, 16, 18, 20, 24, 30, 38]));
    const mode = R() < 0.55 ? "push" : "call";
    let sh, hero;
    if (mode === "push") { hero = ri(Math.max(0, n - 6), n - 2); sh = hero; }
    else { hero = R() < 0.65 ? n - 1 : n - 2; sh = ri(Math.max(0, n - 6), hero - 1); }
    stacks[hero] = Math.min(stacks[hero], pick([7, 9, 10, 12, 14, 16, 18]));
    const p = { kind, n, stacks, sh, hero, mode, i: 0 };
    if (kind === "ft") p.pz = pick(["ft", "ft", "flat", "steep"]);
    const sol = icmGymSolve(p), chip = icmGymSolve(p, true), a = sol.behind.indexOf(hero);
    const vI = (sl, i) => (mode === "push" ? sl.push[i] : sl.call[a][i]);
    // half the questions have "play" as the answer; skip near-equal spots; prefer hands where chip EV says otherwise
    const wantPlay = R() < 0.5, pool = sol.pool;
    let best = 0, bw = -1;
    for (let k = 0; k < 40; k++) {
      const i = ri(0, 168), v = vI(sol, i), c = vI(chip, i);
      if (Math.abs(v - 0.5) < 0.3 && k < 36) continue;
      const cards = sampleCards(S.classes[i]);
      const r = mode === "push" ? ICM.evShove(sol, cards, true) : ICM.evCall(sol, a, cards, true), gap = (100 * (r.ev - r.fold)) / pool;
      const w = (gap > 0 === wantPlay ? 3 : 1) * (Math.abs(gap) >= 0.08 ? 2 : 0.3) * ((v >= 0.5) !== (c >= 0.5) ? 2 : 1) * (Math.abs(gap) < 1.5 ? 1.5 : 1) * (0.5 + R());
      if (w > bw) { bw = w; best = i; }
    }
    p.i = best;
    return { mod: "icm", p };
  },
  bbdef(lv) {
    const grp = pick(["EP", "HJ", "CO", "BTN", "BTN", "SB"]), ante = R() < 0.7 ? 1 : 0, osz = grp === "SB" ? 3 : pick([2, 2, 2.2, 2.3, 2.5]);
    const eff = ante && grp !== "SB" ? pick([20, 25, 40, 40, 60]) : 40;
    let best = null, bw = -1;
    for (let t = 0; t < 30; t++) { const k = S.classes[ri(0, 168)], w = bbW(grp, ante, osz, k, eff), mx = Math.max(w.fold, w.call, w.raise, w.jam || 0); const sc = (mx < 0.9 ? 1 : w.fold > 0.97 ? 0.25 : 0.6) * (0.5 + R()); if (sc > bw) { bw = sc; best = k; } }
    return { mod: "bbdef", p: { grp, ante, osz, eff, k: best } };
  },
  vs3bet(lv) {
    const me = pick(["EP", "HJ", "CO", "BTN"]), ip = R() < 0.5 && me !== "BTN";
    const three = ip ? pick(["HJ", "CO", "BTN"].filter((x) => ["EP", "HJ", "CO", "BTN"].indexOf(x) > ["EP", "HJ", "CO", "BTN"].indexOf(me))) : pick(["SB", "BB"]);
    let best = null, bw = -1;
    if (T3 && R() < 0.67) { // two of three questions: a tournament
      const q = { me, three: three && three !== "SB" ? three : "BB", e: pick([20, 25, 30, 40, 40]) }, F = v3T(q); // the published numbers against the SB come from one place only
      for (let t = 0; t < 40; t++) { const i = ri(0, 168); if (!(F.O[i] > 0.3)) continue; const w = F.w[i], mx = Math.max(w.fold, w.call, w.jam), sc = (mx < 0.9 ? 1 : 0.5) * (0.5 + R()); if (sc > bw) { bw = sc; best = S.classes[i]; } }
      return { mod: "vs3bet", p: Object.assign(q, { k: best || "AQs" }) };
    }
    for (let t = 0; t < 30; t++) { const k = S.classes[ri(0, 168)]; if (!wIn(DR.RFI[me], k)) continue; const w = v3W(me, three, k), mx = Math.max(w.fold, w.call, w.raise); const sc = (mx < 0.9 ? 1 : 0.6) * (0.5 + R()); if (sc > bw) { bw = sc; best = k; } }
    return { mod: "vs3bet", p: { me, three: three || "BB", k: best || "AQs" } };
  },
  resteal(lv) {
    const op = pick(["CO", "BTN", "BTN", "SB"]), o = op === "SB" ? pick([2, 2.5]) : pick([2, 2, 2.2]), eff = pick([12, 14, 16, 18, 20, 22, 25]);
    const icm = R() < (lv >= 3 ? 0.4 : 0.25);
    let p;
    if (!icm) p = { op, o, n: 4, stacks: [eff, eff, eff, eff], icm: 0 };
    else {
      const kind = R() < 0.6 ? "ft" : "bubble", n = kind === "ft" ? pick([6, 7, 8]) : pick([7, 8, 9]);
      const stacks = Array.from({ length: n }, () => pick([8, 12, 16, 20, 25, 30, 40]));
      stacks[n - 1] = eff; const a = { CO: n - 4, BTN: n - 3, SB: n - 2 }[op]; stacks[a] = pick([eff, eff + 8, eff + 20, Math.max(o + 6, eff - 4)]);
      p = { op, o, n, stacks, icm: 1, kind };
    }
    const sol = rsSolve(p);
    // a hand near the edge of the jam range, half of them jams
    const wantJam = R() < 0.5, scale = p.icm ? sol.pool / 100 : 1;
    let best = 0, bw = -1;
    for (let k = 0; k < 60; k++) {
      const i = ri(0, 168), d = sol.ev[i] / scale;
      const w = ((d > 0) === wantJam ? 3 : 1) * (Math.abs(d) < (p.icm ? 0.03 : 0.05) ? 0.2 : Math.abs(d) < (p.icm ? 1.5 : 1.5) ? 2 : 0.4) * (0.5 + R());
      if (w > bw) { bw = w; best = i; }
    }
    p.i = best;
    return { mod: "resteal", p };
  },
  // level 3: guess the frequency of a mixed hand in the range tables
  realp(lv) { return { mod: "realp", p: { j: Math.floor(R() * REALP.length) } }; },
  range(lv) {
    return { mod: "range", p: { behind: pick([1, 2, 3, 5]), ante: 0, st: pick([6, 8, 10, 12, 15]) } };
  },
};
const BUILD = {
  mttp(sp) {
    const p = sp.p;
    const L = (t) => `<span dir="ltr" class="gym-num">${t}</span>`;
    // the answers follow published solver studies of the GTO Wizard blog: "Flop Heuristics: IP C-Betting in MTTs" (BTN against BB at 40BB; at 20BB
    // a flop report of poker.academy), "Flop Heuristics for Defending the Blinds in MTTs", "Is Donk Betting for Donkeys?", "Donk Betting As the
    // Covering Stack in MTTs", "The Turn Probe Bet", "Probe Betting", "Mastering Three-Bet Pots in MTTs", "Stack-to-pot ratio". A player sees no source names
    const HOW = "לפי פתרונות סולבר שפורסמו";
    // keep "3-bet", "40BB", "25-33%" readable inside Hebrew lines
    const FX = (t) => String(t).replace(/(\d+-bet|c-bet|\d+(?:\.\d+)?BB|\d+(?:-\d+)?%\+?|SPR [^()]*×SPR)/g, (m) => ISO(m.replace("-", "-\u2060")));
    // part: the other lines that are part of the mix ("good") or close to it ("inacc"); any other line is a mistake
    const LN = { good: "גם הקו הזה הוא חלק מהתמהיל כאן, אז הבחירה שלך נכונה.", inacc: "הקו הזה קיים בתמהיל, אבל בתדירות קטנה. עם רוב הטווח עדיף הקו המרכזי." };
    const ex = (right, opts, why, part, how) => ({ right, opts: opts.map(([k, l]) => [k, FX(l)]), explain: (k) => {
      const lvl = k === right ? "best" : (part && part[k]) || "mistake", lab = Object.fromEntries(opts);
      const note = lvl === "good" || lvl === "inacc" ? `<p><b>${LN[lvl]}</b> הקו המרכזי: ${FX(lab[right])}.</p>` : lvl === "mistake" ? `<p>הקו המרכזי: <b>${FX(lab[right])}</b>.</p>` : "";
      return { ok: lvl === "best" || lvl === "good", lvl, loss: 0, src: "theory", html: `${note}<p>${FX(why)}</p><p class="opr-src">${how || HOW}. ההסבר והתרגיל בניסוח שלנו.</p>` };
    } });
    let title = "", ctx = "", Q;
    if (p.kind === "cbet") {
      const c = BX.cls(p.board);
      title = "c-bet: מה עושים ברוב הטווח?";
      ctx = `טורניר עם אנטה, ${p.bb}BB אפקטיבי. פתחת מ-BTN ל-2BB, ה-BB שילם ועשה צ'ק. מה האסטרטגיה עם רוב הטווח שלך?`;
      const why = {
        dry: "בבורד יבש (זוג על הבורד, או קלף גבוה בלי חיבורים) לטווח שפתח מ-BTN יש הרבה יותר ידיים חזקות מלטווח שהגן מה-BB. ל-BB יש הרבה ידיים עם קצת אקוויטי שקשה לו לממש. הימור קטן ותדיר לוקח את הקופה הרבה פעמים ומכריח אותו להחליט עם ידיים חלשות. בבורד עם A הסולבר מהמר כמעט עם כל הטווח.",
        low: "בבורד נמוך ולא מחובר ה-BB פוגע יותר מבבורד גבוה, אבל ל-BTN עדיין יש את הזוגות הגבוהים. התשובה עדיין הימור קטן עם רוב הטווח, רק עם יותר צ'קים מאשר בבורד עם A או K (בערך שלושה רבעים הימור).",
        wet: "בבורד בצבע אחד או בבורד שכבר מאפשר סטרייט, ה-BB פוגע הרבה, יש לו הרבה דרואים ואיום של צ'ק-רייז. היתרון של הטווח שלך קטן, אז עושים הרבה יותר צ'קים, ומהמרים בעיקר עם ידיים חזקות ועם דרואים טובים.",
        mid: "בבורד בינוני ולא מחובר עדיין מהמרים קטן ברוב הטווח.",
      }[c];
      Q = ex(c === "wet" ? "check" : "small", [["small", "c-bet קטן (25-33%) עם רוב הטווח"], ["big", "c-bet גדול (75%+) עם רוב הטווח"], ["check", "הרבה צ'קים, הימור רק עם חלק מהטווח"]], why,
        c === "wet" ? { small: "inacc" } : c === "low" ? { check: "good" } : { check: "inacc" });
    } else if (p.kind === "donk") {
      title = "דונק או צ'ק?";
      ctx = `טורניר עם אנטה, ${p.bb}BB. BTN פתח ל-2BB ואתה ב-BB שילמת. הפלופ נפתח ואתה ראשון לפעול. מה עושים עם רוב הטווח?`;
      Q = ex("check", [["check", "צ'ק לפותח עם כמעט כל הטווח"], ["small", "דונק קטן עם רוב הטווח"], ["big", "דונק גדול עם הידיים החזקות"]],
        "אחרי שהגנת מה-BB הטווח של הפותח חזק יותר כמעט בכל פלופ. האקוויטי של ה-BB הוא בדרך כלל מתחת ל-45%, ובפלופים הגרועים בערך 35%. לכן משאירים את ההימור לפותח, ומשתמשים בצ'ק-רייז עם הידיים החזקות. בממוצע הסולבר עושה דונק רק בערך ב-2% מהמקרים, בעיקר בפלופים נמוכים ומחוברים. מול שחקן שכמעט לא עושה c-bet, כדאי לעשות יותר דונק.",
        { big: "inacc" });
    } else if (p.kind === "cover") {
      title = "דונק כשאתה מכסה";
      ctx = `שולחן גמר, ICM. BTN עם 20BB פתח, ואתה ב-BB עם ערימה שמכסה אותו בהרבה. שילמת. אתה ראשון לפעול. מה משתנה?`;
      Q = ex("lead", [["lead", "דונק בחלק גדול מהטווח"], ["check", "צ'ק עם כל הטווח, כמו תמיד"], ["shove", "אול-אין עם כל הטווח"]],
        "כשאתה מכסה בהרבה, הסיכון שלך ושל היריב לא סימטרי: הוא בסכנת הדחה ואתה לא. שחקן מכוסה מקפל יותר ועושה פחות רייזים, ולכן כדאי לך לקחת את ההובלה ולהמר. בבורד זוג נמוך אתה יכול לייצג טריפס, ובאחת הסימולציות ב-20BB ה-BB עשה דונק בערך עם 38% מהטווח. ב-chip EV, בלי ICM, כמעט לא היה דונק.",
        { check: "inacc" });
    } else if (p.kind === "facecb") {
      title = "מול c-bet מה-BB";
      ctx = p.q === "raise" ? "אתה ב-BB אחרי שהגנת מול BTN. מול איזה גודל c-bet עושים יותר צ'ק-רייז?" : "אתה ב-BB אחרי שהגנת מול BTN. מול איזה גודל c-bet מקפלים יותר?";
      Q = p.q === "raise"
        ? ex("small", [["small", "מול הימור קטן (33%)"], ["big", "מול הימור גדול (75%)"], ["same", "אותו דבר בשני המקרים"]], "כשה-BTN מהמר קטן הטווח שלו כולל הרבה ידיים בינוניות, והן לא אוהבות לקבל רייז. לכן מול הימור קטן ה-BB עושה יותר צ'ק-רייז. מול הימור גדול ה-BB מקפל יותר ועושה פחות רייזים, וכשהוא עושה רייז, הרייז קטן יותר.", { same: "inacc" })
        : ex("big", [["big", "מול הימור גדול (75%)"], ["small", "מול הימור קטן (33%)"], ["same", "אותו דבר בשני המקרים"]], "מחיר הקופה: מול 33% צריך בערך 20% אקוויטי כדי לשלם, ומול 75% צריך בערך 30%. לכן מול הימור גדול ה-BB מקפל הרבה יותר ידיים חלשות.", { same: "inacc" });
    } else if (p.kind === "spr") {
      const pot = p.three ? (p.deep >= 100 ? 21 : p.deep >= 60 ? 19 : 17) : 5.5, inv = p.three ? (pot - 1.5) / 2 : 2, stack = p.deep - inv, spr = stack / pot;
      const commit = spr <= 3.2;
      title = "SPR: כמה שווה זוג אחד?";
      ctx = `${p.three ? "קופת 3-bet" : "קופה עם רייז אחד"}, ${p.deep}BB לפני היד. בפלופ הקופה ${L(pot + "BB")} ונשארו לך ${L(stack.toFixed(1) + "BB")}, כלומר SPR בערך ${L(spr.toFixed(1))}. יש לך טופ פייר עם קיקר טוב. מה התוכנית?`;
      const need = spr / (1 + 2 * spr);
      Q = ex(commit ? "stack" : "control", [["stack", "מוכן להכניס את כל הערימה"], ["control", "לשחק זהיר יותר, לא בהכרח כל הערימה עם זוג אחד"]],
        `כדי לשלם אול-אין של כל הערימה כאן צריך בערך ${L((100 * need).toFixed(0) + "%")} אקוויטי (הנוסחה: ${L("SPR / (1 + 2×SPR)")}). ` + (commit ? "ב-SPR נמוך כמו כאן, טופ פייר טוב ואוברפייר הם כמעט הנאטס: רוב הידיים שימשיכו איתך חלשות יותר, ונכנסים עם כל הערימה." : "מעל SPR של 4 בערך, להכניס את כל הערימה עם זוג אחד מתחיל להיות מסוכן: כשהכסף נכנס עד הריבר, היריב בדרך כלל מראה יד חזקה יותר. שומרים על הקופה בגודל שמתאים ליד."),
        spr > 2.6 && spr < 4.2 ? { stack: "good", control: "good" } : null, "האקוויטי מחושב מהקופה ומהערימה");
    } else if (p.kind === "probe") {
      const t = p.turn;
      title = "פרוב בטרן";
      ctx = `BTN פתח ואתה ב-BB שילמת. בפלופ עשית צ'ק וה-BTN עשה צ'ק אחריך. הטרן נפתח, ואתה ראשון. מה עושים?`;
      const right = t === "flush" || t === "straight" ? "polar" : "check";
      const why = (right === "polar" ? (t === "flush" ? "הטרן משלים פלאש." : "הטרן משלים סטרייט אפשרי.") + " ה-BTN שעשה צ'ק בפלופ מחזיק פחות ידיים כאלה, כי עם דרואים חזקים הוא היה מהמר הרבה פעמים. לך יש יותר ידיים חזקות, אז מהמרים גדול ופולרייזד: ידיים חזקות ובלופים, ולא ידיים בינוניות." : (t === "over" ? "קלף גבוה בטרן משפר ידיים בינוניות של ה-BTN (קלפים גבוהים שעשו צ'ק)." : "קלף נמוך שלא מתחבר לכלום לא משנה את היחסים בין הטווחים.") + " בקלפים כאלה ה-BB עושה פרוב לעיתים רחוקות, ואם כן, בהימור קטן. גם בטרן הכי טוב ל-BB הוא לא מהמר יותר מבערך חצי מהטווח.");
      Q = ex(right, [["polar", "הימור גדול ופולרייזד בחלק מהטווח"], ["check", "בעיקר צ'ק, הימור קטן לפעמים"], ["all", "הימור קטן עם כל הטווח"]], why, right === "polar" ? { check: "inacc" } : { all: "inacc" });
    } else if (p.kind === "tbp") {
      title = "קופת 3-bet ב-40BB";
      if (p.q === "flop") {
        ctx = "40BB. CO פתח, עשית 3-bet מה-BTN וה-CO שילם. הפלופ יבש ולא מחובר. ה-CO עשה צ'ק. מה עושים ברוב הטווח?";
        Q = ex("small", [["small", "c-bet קטן עם כל הטווח כמעט"], ["big", "c-bet גדול עם טווח פולרייזד"], ["check", "הרבה צ'קים"]], "ה-3-bet הוריד את ה-SPR מתחת ל-4. ככה זוגות חזקים כמעט שווים כמו הנאטס, והעמדה פחות חשובה. בבורד יבש מהמרים עם כל הטווח בגודל קטן, כי הערימות קצרות והקופה כבר גדולה.", { check: "inacc" });
      } else {
        ctx = "40BB. עשית 3-bet מה-BTN, ה-CO שילם, הימרת בפלופ והוא שילם. בטרן הוא עשה צ'ק. יש לך יד חזקה. איך ממשיכים?";
        Q = ex("geo", [["geo", "הימור של 25-50% מהקופה, ואול-אין בריבר"], ["shove", "אול-אין עכשיו"], ["check", "צ'ק כדי לא להפחיד"]], "בעומק 40BB ובעמדה, מי שעשה 3-bet כמעט אף פעם לא עושה אול-אין בטרן. הוא מהמר 25-50% כדי שהערימות ייכנסו בצורה הדרגתית עד הריבר (גדילה גאומטרית של הקופה). ככה הוא מקבל תשלום גם מידיים חלשות יותר.", { shove: "inacc" });
      }
    }
    return { sp, title: FX(title), ctx: FX(ctx), cards: null, board: p.board, opts: Q.opts, right: Q.right, explain: Q.explain };
  },
  icm(sp) {
    const p = sp.p;
    const L = (t) => `<span dir="ltr" class="gym-num">${t}</span>`, P = (x, d) => L(pct(x, d)), key = S.classes[p.i], cards = sampleCards(key), n = p.n;
    const nm = (x) => (x === n - 1 ? "BB" : posName(n - 1 - x, n));
    const sol = icmGymSolve(p), chip = icmGymSolve(p, true), a = sol.behind.indexOf(p.hero), pool = sol.pool;
    const isPush = p.mode === "push";
    const r = isPush ? ICM.evShove(sol, cards) : ICM.evCall(sol, a, cards);
    const diff = r.ev - r.fold, right = diff > 0 ? (isPush ? "jam" : "call") : "fold";
    const cv = isPush ? chip.push[p.i] : chip.call[chip.behind.indexOf(p.hero)][p.i], chipRight = cv >= 0.5 ? (isPush ? "jam" : "call") : "fold";
    const close = (100 * Math.abs(diff)) / pool < 0.03;
    const he = p.kind === "ft" ? (p.pz && p.pz !== "ft" ? PZ[p.pz].he : "שולחן גמר") : p.kind === "sat" ? "באבל של סאטלייט" : "באבל";
    const stk = p.stacks.map((x, i) => (i === p.hero ? `<b><span dir="ltr">${nm(i)} ${x}BB</span> (אתה)</b>` : `<span dir="ltr">${nm(i)} ${x}BB</span>`)).join(" · ");
    const pz = icmGymPrizes(p), pzTxt = p.kind === "ft" ? `פרסים (יחסית למקום ראשון): <span dir="ltr">${pz.join(" / ")}</span>` : p.kind === "sat" ? `${n - 1} כרטיסים שווים, ומקום ${n} יוצא בלי כלום. אין יתרון למקום ראשון: רק לא לצאת.` : `${n - 1} מקומות משלמים ומקום ${n} יוצא בלי כלום (באבל)`;
    const ctx = `${he}, ${n} שחקנים, אנטה BB.\u200f ${isPush ? `כולם קיפלו אליך ב-<b>${nm(p.hero)}</b>.` : `<b>${nm(p.sh)}</b> עושה אול-אין ראשון לקופה עם ${p.stacks[p.sh]}BB, כולם קיפלו אליך ב-<b>${nm(p.hero)}</b>.`}<br><span class="gym-stk">${stk}</span><br><span class="gym-stk">${pzTxt}</span>`;
    const lbl = (x) => (x === "jam" ? "אול-אין" : x === "call" ? "משלם" : "פולד");
    return {
      sp, title: isPush ? "ICM: פוש או פולד?" : "ICM: משלם או פולד?",
      ctx, cards, opts: isPush ? [["jam", "אול-אין"], ["fold", "פולד"]] : [["call", "משלם"], ["fold", "פולד"]], right,
      explain(choice) {
        const ok = choice === right || close, lossPct = choice === right || close ? 0 : (100 * Math.abs(diff)) / pool;
        const evTxt = `${lbl(isPush ? "jam" : "call")} ${L((diff >= 0 ? "+" : "") + ((100 * diff) / pool).toFixed(2) + "%")} מקופת הפרסים לעומת פולד.`;
        const why = isPush
          ? `<p>${key} מ-${nm(p.hero)}: לפי ICM ${right === "jam" ? "עושים פוש" : "מקפלים"}. ${evTxt} משלמים לך ב-${P(r.pCall)} מהפעמים${r.pOver > 0.005 ? `, ובחלק מהן נכנס גם שחקן שני (${P(r.pOver, 1)})` : ""}.</p>`
          : `<p>הטווח של ${nm(p.sh)} לפי ICM: <b>${P(r.rangePct)}</b> מהידיים, ול-${key} יש מולו <b>${P(r.eq)}</b>. ב-chip EV היית צריך ${P(ICM.chipNeed(sol, a))}, עם ICM צריך <b>${P(r.need)}</b> (פרמיית סיכון של ${P(Math.max(0, r.need - ICM.chipNeed(sol, a)))}). ${evTxt}${r.pOver > 0.005 ? ` כולל ${P(r.pOver)} ששחקן אחריך ייכנס גם.` : ""}</p>`;
        const cmpTxt = chipRight !== right
          ? `<p>בלי ICM \u200f(chip EV) התשובה הייתה <b>${lbl(chipRight)}</b>. ${right === "fold" ? "ההבדל: צ'יפים שמפסידים שווים יותר מצ'יפים שמרוויחים, כי ההדחה עולה בכסף." : "ההבדל: היריבים לא יכולים לשלם רחב בגלל הלחץ של ה-ICM, וזה עובד לטובתך."}</p>`
          : `<p>גם בלי ICM \u200f(chip EV) זו אותה תשובה.</p>`;
        const grid = isPush ? (i) => ({ cls: (sol.push[i] >= 0.5 ? "in" : "") + (i === p.i ? " me" : "") }) : (i) => ({ cls: (sol.call[a][i] >= 0.5 ? "in" : "") + (i === p.i ? " me" : "") });
        return {
          ok, close: close && choice !== right, loss: 0, lossPct, src: "icm",
          html: `${close ? "<p><b>שתי הפעולות כמעט שוות</b>, אז שתיהן נחשבות נכונות.</p>" : ""}${lossPct ? `<p>הבחירה שלך עולה <b>${L(lossPct.toFixed(2) + "%")}</b> מקופת הפרסים לעומת ${lbl(right)}.${p.kind === "sat" ? " בסאטלייט כל הדחה עולה כרטיס שלם, אז גם טעות קטנה בצ'יפים יקרה מאוד." : ""}</p>` : ""}${why}${cmpTxt}
                 <p class="opr-src">מקור התשובה: <b>${SRC.icm}</b> (Malmuth-Harville). הטווחים נפתרו לשולחן הזה בדיוק, עם הערימות והפרסים שלו.</p>
                 <div class="opr-grid"><div class="opc-t">${isPush ? "טווח הפוש שלך לפי ICM" : "טווח התשלום שלך לפי ICM"}</div>${gridHTML(grid)}</div>`,
        };
      },
    };
  },
  realp(sp) {
    const p = sp.p;
    const x = realPostSpot(REALP[p.j % REALP.length]);
    const SN = { FLOP: "פלופ", TURN: "טרן", RIVER: "ריבר" }[x.street];
    const RL = { open: "פתח", call: "שילם", "3bet": "עשה " + ISO("3-bet"), "4bet+": "עשה " + ISO("4-bet"), "?": "שיחק" };
    const HE = { fold: "פולד", call: x.bet >= x.stk ? "משלם (אול-אין)" : "משלם", raise: "רייז" };
    const opts = [["fold", "פולד"], ["call", HE.call]]; if (x.canRaise) opts.push(["raise", "רייז"]);
    const ctx = `<span class="opb info">טורניר · ${SN} · הדס-אפ</span> לפני הפלופ ה-${x.vp} ${RL[x.vr] || "שיחק"} ואתה ב-${x.hp}. ` +
      `בקופה <b>${x.pot}BB</b> והיריב מהמר <b>${x.bet}BB</b> (${Math.round(100 * x.bet / Math.max(0.5, x.pot))}% מהקופה). נשארו לך <b>${x.stk}BB</b>.`;
    return {
      sp, title: "פולד, משלם או רייז?", ctx, cards: x.hole, board: x.board, opts, right: x.best,
      explain(choice) {
        const mine = x.w[choice] || 0, ok = mine >= 0.25 || choice === x.best;
        const mix = Object.keys(x.w).filter((a) => x.w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(x.w[a] * 100)}%`).join(" · ");
        const pl = { f: "fold", c: "call", r: "raise" }[x.act];
        return {
          ok, loss: 0, freq: mine, top: Math.max(...Object.values(x.w)), src: "approx",
          html: `<p>אקוויטי משוער מול הטווח שמהמר כאן: <b>${pct(x.eq)}</b>. מחיר הקופה דורש <b>${pct(x.need)}</b>${x.street !== "RIVER" ? ` (לפני הריבר מספיק בערך ${Math.round(x.margin * 100)}% פחות, כי עוד יש קלפים לבוא)` : ""}. לכן: <b>${mix}</b>.</p>
                 <p>${x.eq >= 0.68 ? "יד חזקה מול הטווח: רייז לוואליו בונה קופה, תשלום משאיר בפנים את הבלופים שלו." : x.eq >= x.need - x.margin ? "יש מספיק אקוויטי כדי להמשיך במחיר הזה." : "אין מספיק אקוויטי מול הטווח שמהמר כאן. תשלום כאן מפסיד לאורך זמן."}</p>
                 <p class="opr-note">ביד האמיתית השחקן בחר: <b>${HE[pl] || pl}</b>. הטווח של היריב: ${Math.round(x.cut * 100)}% הידיים הטובות לפי מה שעשה לפני הפלופ, מסונן לפי הידיים שמהמרות על הבורד הזה. זה אומדן, לא פלט של סולבר.</p>`,
        };
      },
    };
  },
  bbdef(sp) {
    const p = sp.p, eff = p.eff || 40;
    const w = bbW(p.grp, p.ante, p.osz, p.k, eff), B = w.B, acts = ["fold", "call", "raise", "jam"].filter((a) => a !== "jam" || (B && B.jam > 1));
    const best = acts.slice().sort((a, b) => (w[b] || 0) - (w[a] || 0))[0];
    const HE = { fold: "פולד", call: "משלם", raise: eff <= 25 ? "רייז קטן" : "3-bet", jam: "אול-אין" }, pot = p.osz + 1.5 + (p.ante ? 1 : 0), need = (p.osz - 1) / (pot + p.osz - 1);
    return {
      sp, title: "מגנים מה-BB?", cards: sampleCards(p.k), right: best, opts: acts.map((a) => [a, HE[a]]),
      ctx: `${p.ante ? "טורניר עם אנטה. " : "בלי אנטה. "}${p.grp === "EP" ? "שחקן מ<b>עמדה מוקדמת</b>" : `<b>${p.grp}</b>`} פותח ל-<b>${p.osz}BB</b>, כולם קיפלו ואתה ב-<b>BB</b>, ${B ? `עומק <b>${eff}BB</b>` : "עומק 40BB ומעלה"}.`,
      explain(choice) {
        const mine = w[choice] || 0, ok = mine >= 0.25 || choice === best;
        const mix = acts.filter((a) => w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(w[a] * 100)}%`).join(" · ");
        const freq = B ? `<p>מול פתיחה כזו ה-BB מקפל בערך <b>${Math.round(B.fold)}%</b> מהידיים, משלם ${Math.round(B.call)}%${B.raise > 0.5 ? `, ${eff <= 25 ? "רייז קטן" : "3-bet"} ${Math.round(B.raise)}%` : ""}${B.jam > 0.5 ? `, אול-אין ${Math.round(B.jam)}%` : ""}.${eff <= 25 ? " בעומק כזה רוב ה-3-bet הוא אול-אין: ידיים חזקות שלא רוצות לשחק בלי עמדה, אסים וזוגות." : ""}</p>` : "";
        const note = B ? `<p class="opr-src">התדירויות לפי פתרונות סולבר שפורסמו. החלוקה לידיים היא קירוב.</p>` : `<p class="opr-note">3-bet: ידיים חזקות, ובלופים עם בלוקרים (כמו A5s). טבלאות הטווחים הן קירוב, לא פלט של סולבר.</p>`;
        return { ok, loss: 0, freq: mine, top: Math.max(...acts.map((a) => w[a] || 0)), src: "range", lvl: drillGrade(w, choice, best, { deep: B && eff > 25 ? eff : 0 }), html: `<p>${p.k} מול פתיחה ${p.grp === "EP" ? "מעמדה מוקדמת" : "מ-" + p.grp}: <b>${mix}</b>.</p>${freq}<p>כדי לשלם אתה משקיע ${(p.osz - 1).toFixed(1)}BB בקופה של ${(pot + p.osz - 1).toFixed(1)}BB, צריך רק כ-<b>${Math.round(need * 100)}%</b> אקוויטי.${p.ante && p.osz <= 2.2 ? " עם אנטה ופתיחה קטנה זה מחיר מצוין, ולכן ה-BB מגן רחב מאוד." : ""}${["EP", "HJ"].includes(p.grp) ? " מול עמדה מוקדמת הטווח שלו חזק יותר, אז מקפלים קצת יותר." : ""}</p>${note}` };
      },
    };
  },
  vs3bet(sp) {
    const p = sp.p;
    if (p.e && T3) {
      const F = v3T(p), x = F.w[S.idxOf[p.k]], w = { fold: x.fold, call: x.call, jam: x.jam }, best = ["fold", "call", "jam"].sort((a, b) => w[b] - w[a])[0], to = v3Size(p), ip = p.three === "BB";
      const HE = { fold: "פולד", call: "משלם", jam: "אול-אין" }, c = to - V3.open, pot = V3.open + to + 1 + (ip ? 0.5 : 1.5) + c, K = (a) => (a === "jam" ? "raise" : a), num = (v) => +v.toFixed(1);
      return {
        sp, title: "מה עושים מול 3-bet?", cards: sampleCards(p.k), right: best, opts: [["fold", "פולד"], ["call", "משלם"], ["jam", "אול-אין"]],
        ctx: `טורניר עם אנטה, עומק <b>${p.e}BB</b>. פתחת מ${p.me === "EP" ? "<b>עמדה מוקדמת</b>" : `-<b>${p.me}</b>`} ל-${V3.open}BB, ו-<b>${p.three}</b> עשה ${ISO("3-bet")} ל-<b>${to}BB</b>. כולם קיפלו אליך${ip ? " - תשחק אחרי הפלופ בעמדה" : " - תשחק אחרי הפלופ בלי עמדה"}.`,
        explain(choice) {
          const mine = w[choice] || 0, lvl = drillGrade({ fold: x.fold, call: x.call, raise: x.jam }, K(choice), K(best));
          const mix = ["fold", "call", "jam"].filter((a) => w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(w[a] * 100)}%`).join(" · ");
          return { ok: lvl === "best" || lvl === "good", loss: 0, freq: mine, top: Math.max(w.fold, w.call, w.jam), src: "range", lvl, html: `<p>${p.k}: <b>${mix}</b>.</p><p>מתוך הידיים שפתחת מקפלים כאן בערך <b>${Math.round(F.fold)}%</b>, משלמים עם ${Math.round(F.call)}%, ואול-אין עם ${Math.round(F.jam)}%. בעומק הזה ה-${ISO("4-bet")} הוא אול-אין.</p><p>כדי לשלם משקיעים ${num(c)}BB בקופה של ${num(pot)}BB: צריך כ-<b>${Math.round((100 * c) / pot)}%</b> אקוויטי. ${ip ? "אתה בעמדה אחרי הפלופ, אז ידיים סוטד וזוגות מממשים טוב את האקוויטי." : "בלי עמדה קשה יותר לממש אקוויטי, אז קודם כל מקפלים ידיים אופסוט חלשות, כמו A7o ו-K9o."}</p><p class="opr-src">התדירויות לפי פתרונות סולבר שפורסמו. החלוקה לידיים היא קירוב.</p>` };
        },
      };
    }
    const w = v3W(p.me, p.three, p.k), best = Object.keys(w).filter((a) => ["fold", "call", "raise"].includes(a)).sort((a, b) => w[b] - w[a])[0];
    const HE = { fold: "פולד", call: "משלם", raise: "4-bet" }, ip = ["SB", "BB"].includes(p.three);
    return {
      sp, title: "מה עושים מול 3-bet?", cards: sampleCards(p.k), right: best, opts: [["fold", "פולד"], ["call", "משלם"], ["raise", "4-bet"]],
      ctx: `קאש, עומק 100BB. פתחת מ${p.me === "EP" ? "<b>עמדה מוקדמת</b>" : `-<b>${p.me}</b>`} ל-2.5BB, ו-<b>${p.three}</b> עשה ${ISO("3-bet")}. כולם קיפלו אליך${ip ? " - תשחק אחרי הפלופ בעמדה" : " - תשחק אחרי הפלופ בלי עמדה"}.`,
      explain(choice) {
        const split = cashSplit(p.me, p.k) && w.fold < 0.25, lvl = drillGrade(w, choice, best, { split }), mine = w[choice] || 0, ok = lvl === "best" || lvl === "good";
        const mix = ["fold", "call", "raise"].filter((a) => w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(w[a] * 100)}%`).join(" · ");
        return { ok, loss: 0, freq: mine, top: Math.max(w.fold, w.call, w.raise), src: "range", lvl, html: `<p>${p.k}: <b>${mix}</b>${w.bluff > 0.05 ? ` (ה-4-bet כאן הוא בלוף עם בלוקר)` : ""}.${split ? " על היד הזו הפתרונות שפורסמו חלוקים, אז גם פולד סביר." : ""}</p><p>${ip ? "בעמדה אפשר לשלם רחב יותר: ידיים סוטד וזוגות מממשים טוב את האקוויטי." : "בלי עמדה קשה לממש אקוויטי, אז משלמים צר ומעדיפים 4-bet או פולד."}${["SB", "BB", "BTN"].includes(p.three) ? " 3-bet מהבליינדים או מה-BTN רחב יותר, אז מגנים יותר." : ""}</p><p class="opr-note">טבלאות הטווחים הן קירוב, לא פלט של סולבר.</p>` };
      },
    };
  },
  resteal(sp) {
    const p = sp.p, sol = rsSolve(p), t = rsTable(p), key = S.classes[p.i], cards = sampleCards(key);
    const L = (x) => `<span dir="ltr" class="gym-num">${x}</span>`, P = (x) => L(pct(x));
    const d = sol.ev[p.i], right = d > 0 ? "jam" : "fold", icm = !!p.icm;
    const val = (x) => (icm ? (100 * x) / sol.pool : x), close = Math.abs(val(d)) < (icm ? 0.03 : 0.05);
    const nm = (x) => (x === t.n - 1 ? "BB" : posName(t.n - 1 - x, t.n));
    const jamPct = S.rangePct(sol.J.map((x) => (x >= 0.5 ? 1 : 0))), openPct = S.rangePct(sol.O), callPct = S.rangePct(sol.O.map((x, b) => x * sol.C[b]));
    const stk = icm ? `<br><span class="gym-stk">${p.stacks.map((x, i) => (i === t.h ? `<b><span dir="ltr">${nm(i)} ${x}BB</span> (אתה)</b>` : `<span dir="ltr">${nm(i)} ${x}BB</span>`)).join(" · ")}</span><br><span class="gym-stk">${p.kind === "ft" ? `שולחן גמר, פרסים: <span dir="ltr">${icmGymPrizes(p).join(" / ")}</span>` : `באבל: ${p.n - 1} מקומות משלמים`}</span>` : "";
    const ctx = `${icm ? "טורניר עם ICM" : "טורניר בלי ICM \u200f(chip EV)"}, אנטה BB.\u200f <b>${nm(t.a)}</b> פותח ראשון ל-<b>${p.o}BB</b>${t.sb !== t.a ? ", ה-SB מקפל" : ""}, ואתה ב-<b>BB</b>. הערימה האפקטיבית <b>${Math.min(p.stacks[t.h], p.stacks[t.a])}BB</b>. ריסטיל: אול-אין או פולד?${stk}`;
    return {
      sp, title: icm ? "ריסטיל עם ICM" : "ריסטיל: אול-אין מה-BB?", ctx, cards, opts: [["jam", "אול-אין (ריסטיל)"], ["fold", "פולד"]], right,
      explain(choice) {
        const wrong = choice !== right && !close, cost = wrong ? Math.abs(val(d)) : 0;
        const evTxt = icm ? `${L((d >= 0 ? "+" : "") + val(d).toFixed(2) + "%")} מקופת הפרסים לעומת פולד` : `${L((d >= 0 ? "+" : "") + d.toFixed(2) + "BB")} לעומת פולד`;
        const html = `${close ? "<p><b>שתי הפעולות כמעט שוות</b>, אז שתיהן נחשבות נכונות.</p>" : ""}
          <p>${key} מה-BB מול פתיחה מ-${nm(t.a)}: ${right === "jam" ? "עושים ריסטיל" : "מקפלים"}. אול-אין: ${evTxt}.</p>
          <p>${nm(t.a)} פותח כאן בערך ${P(openPct)} מהידיים, ומשלם את האול-אין שלך רק עם ${P(callPct)} (החלק של הטווח שיש לו מספיק אקוויטי מול טווח הריסטיל). מול היד שלך הוא מקפל ב-<b>${P(sol.pf[p.i])}</b> מהפעמים, וכשהוא משלם יש לך <b>${P(sol.eqC[p.i])}</b>.</p>
          <p>${icm ? `עם ICM הפותח צריך <b>${P(sol.needO)}</b> אקוויטי כדי לשלם, לעומת ${P(sol.chipNeedO)} בלי ICM. ` : `הפותח צריך <b>${P(sol.needO)}</b> אקוויטי כדי לשלם. `}טווח הריסטיל המלא כאן: <b>${P(jamPct)}</b> מהידיים.</p>
          <p class="opr-note">ידיים טובות לריסטיל: כאלה שמרוויחות הרבה מהפולד שלו ועדיין יש להן אקוויטי כשהוא משלם (אסים, K עם קיקר, זוגות). בתרגיל משווים רק אול-אין מול פולד: עם חלק מהידיים יש גם תשלום, וזה נושא של הגנה מה-BB.</p>
          <p class="opr-src">מקור התשובה: <b>${icm ? SRC.icm : SRC.chip}</b>. טווח הפתיחה של היריב לקוח מטבלאות הפתיחה (קירוב). מכאן החישוב מלא: טווח הריסטיל שלך וטווח התשלום שלו נפתרו יחד${icm ? ", עם ICM על התוצאות של היד" : ""}.</p>
          <div class="opr-grid"><div class="opc-t">טווח הריסטיל מה-BB</div>${gridHTML((i) => ({ cls: (sol.J[i] >= 0.5 ? "in" : "") + (i === p.i ? " me" : "") }))}</div>`;
        return icm ? { ok: !wrong, close: close && choice !== right, loss: 0, lossPct: cost, src: "icm", html } : { ok: !wrong, close: close && choice !== right, loss: cost, src: "chip", html };
      },
    };
  },
  range(sp) {
    const p = sp.p;
    const pos = posName(p.behind, 6);
    return { sp, title: "צבע את טווח הפוש", ctx: `<b>${pos}</b>, ${p.st}BB, כולם קיפלו אליך. סמן את כל הידיים שעושים איתן פוש לפי נאש (בלי אנטה).`, range: true, right: null };
  },
};
GYM._realp = () => REALP.map(realPostSpot); // used by tests / analysis
return { GEN, BUILD };
});
