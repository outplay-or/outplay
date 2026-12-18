"use strict";
/* =====================================================================
   OUTPLAY PRO  -  solver data, live coach, pro bots, training gym
   Built into index.html by tools/build-index.js. Everything here sits on
   top of the existing engine (act / botDecide / finishHand / newHand are
   wrapped, never replaced), so turning it off is one line: OPRO.off=true.
   ===================================================================== */
(function () {
const OPRO = (window.OPRO = { off: false });
const RK = "23456789TJQKA";
const SUITS = { s: "♠", h: "♥", d: "♦", c: "♣" };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pct = (x, d = 0) => (x * 100).toFixed(d) + "%";
const ISO = (t) => "\u2066" + t + "\u2069"; // keep "-0.31BB" readable inside Hebrew text
const bbf = (x) => ISO((x >= 0 ? "+" : "") + x.toFixed(2) + "BB");
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const CLOSE = 0.05; // EV gap (bb) under which both actions count as correct
const say = (m) => { try { toast(m); } catch (e) {} };

/* =====================================================================
   1. SOLVER DATA  (equity matrix + push/fold Nash, built offline)
   ===================================================================== */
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
S.inPush = (ante, behind, i, st) => S.pushMax(ante, behind, i) >= st - 1e-9;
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
S.evShove = (i, behind, st, ante) => {
  const shoverBlind = behind === 1 ? 0.5 : 0, dead = 1.5 + (ante ? 1 : 0);
  let pAllFold = 1, ev = 0, pCalled = 0, eqCalledSum = 0;
  for (const cb of S.blindsBehind(behind)) {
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
  foldCbet:   { he: "מתקפל ל-c-bet", stat: ["cbetFold", "cbetFaced"], min: 4, test: (r) => r >= 0.6, fix: "הגן יותר מול c-bet: עם זוג, דרואו או שני אוברקארדס כדאי להמשיך. מול הימור של שליש קופה צריך להמשיך עם כ-75% מהטווח." },
  foldBarrel: { he: "מתקפל להימורים בטרן ובריבר", stat: ["barrelFold", "barrelFaced"], min: 4, test: (r) => r >= 0.6, fix: "בדוק את מחיר הקופה לפני כל קיפול. מול הימור חצי קופה צריך לנצח רק 25% מהפעמים." },
  station:    { he: "משלם יותר מדי (קולר)", stat: ["barrelFold", "barrelFaced"], min: 5, test: (r) => r <= 0.25, fix: "מול שחקנים שמהמרים בטרן ובריבר רוב הטווח הוא ואליו. קפל ידיים חלשות, ותזכור שבלופים בריבר נדירים יותר מבטרן." },
  foldSteal:  { he: "מוותר על הבליינדים מול גניבה", stat: ["stealFold", "stealFaced"], min: 4, test: (r) => r >= 0.7, fix: "מול פתיחה מה-BTN או מה-SB, ה-BB צריך להגן עם כ-40% עד 50% מהידיים." },
  fold3bet:   { he: "מתקפל ל-3-bet", stat: ["f3Fold", "f3Faced"], min: 3, test: (r) => r >= 0.65, fix: "אחרי פתיחה, אם מתקפלים ליותר מ-60% מה-3-bet, הבוטים מרוויחים עם כל יד. המשך עם ידיים חזקות ועם ידיים עם פוטנציאל בפוזיציה." },
  loose:      { he: "משחק יותר מדי ידיים", stat: ["vpip", "hands"], min: 12, test: (r) => r >= 0.42, fix: "צמצם את הידיים שאתה נכנס איתן, בעיקר ממיקום מוקדם." },
  nit:        { he: "משחק מעט מדי ידיים", stat: ["vpip", "hands"], min: 15, test: (r) => r <= 0.13, fix: "הבוטים גונבים ממך יותר כי אתה כמעט לא נכנס לקופות. פתח רחב יותר מה-BTN ומה-CO." },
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

function capture(type, target) {
  const hero = soloHero();
  if (hero == null || !G || G.paused || G.ended || G.current !== hero || revealSeat !== G.current) return;
  const q = G.p[hero], c = callAmt(hero), bb = G.bb;
  if (!q.hole || q.hole.length !== 2) return;
  if (type === "check") type = "call";
  if (type === "fold" && c === 0) type = "call";
  if (type === "raise" && target >= q.bet + q.stack) type = "jam";
  const label = type === "fold" ? "פולד" : type === "call" ? (c ? "קול" : "צ'ק") : type === "jam" ? "אול-אין" : (G.maxBet > 0 ? "רייז" : "הימור");
  const d = { hand: G.hand, street: G.street, type, label, c, pot: G.pot, key: S.key(q.hole[0], q.hole[1]), hole: q.hole.slice(), board: G.board.slice(), pos: GTO.pos(hero).cat };
  try { grade(d, hero, q, c, bb, type, target); } catch (e) { console.warn("coach grade", e); d.grade = "info"; d.text = "לא הצלחתי לנתח את ההחלטה הזו."; }
  try { trackShove(d); } catch (e) {}
  if (!C.hand || C.hand.hand !== G.hand) C.hand = { hand: G.hand, decisions: [], exploits: [] };
  C.hand.decisions.push(d);
}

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
    // ---- deep stacks (>25bb): grade against the solver-style range tables
    if (effBB > 25) {
      const sp = deepSpot(hero);
      if (sp) {
        const fw = Math.max(0, 1 - sp.agg - sp.call);
        const cls = type === "fold" ? "fold" : (type === "call" ? "call" : "agg");
        const wOf = { agg: sp.agg, call: sp.call, fold: fw };
        const names = { agg: sp.aggName + (sp.sizeTxt ? " ל-" + sp.sizeTxt : ""), call: sp.spot === "open" ? "לימפ" : c ? "קול" : "צ'ק", fold: "פולד" };
        const best = Object.keys(wOf).sort((x, y) => wOf[y] - wOf[x])[0];
        const mine = wOf[cls];
        const spotTxt = { open: "פתיחה ראשונה", vsOpen: "מול רייז פתיחה", vs3bet: "מול 3-bet", vs4bet: "מול 4-bet", vs5bet: "מול 5-bet", cold: "קופה עם כמה רייזים" }[sp.spot];
        const mix = ["agg", "call", "fold"].filter((x) => wOf[x] > 0.005).map((x) => `${names[x]} ${Math.round(wOf[x] * 100)}%`).join(" · ");
        d.best = names[best]; d.estimate = true; d.range = { spot: sp.spot, w: wOf };
        d.grade = mine >= 0.25 ? "good" : mine > 0.05 ? "inaccuracy" : wOf[best] >= 0.85 ? "mistake" : "inaccuracy";
        d.text = `${spotTxt}, ${d.key} מ-${d.pos}, עומק ${effBB.toFixed(0)}BB. לפי טבלת הטווחים: ${mix || "פולד 100%"}.` +
          (d.grade === "good" ? (mine < 0.95 ? " זו אסטרטגיה מעורבת, וההחלטה שלך חלק ממנה." : " ההחלטה תואמת את הטווח.") : ` הפעולה המועדפת כאן: ${names[best]}.`) +
          (sp.spot === "vs4bet" && effBB >= 120 && cls === "fold" && sp.call > 0.3 ? " בעומק כזה ומול 4-bet קטן, המחיר טוב והעמדה שווה הרבה - מגינים רחב." : "") +
          (sp.spot === "open" && effBB >= 150 && cls === "agg" && /o$/.test(d.key) && mine < 0.25 ? " בעומק גדול ידיים אופסוט חלשות נשלטות ומפסידות קופות גדולות." : "");
        return;
      }
    }
    // ---- first in
    if (!raises.length && !calls.length && !heroActed && d.pos !== "BB") {
      const behind = others.length;
      if (effBB <= 25 && (type === "fold" || type === "jam" || (type === "raise" && target >= (q.bet + q.stack) * 0.5))) {
        const i = S.idxOf[d.key], st = Math.max(1, effBB), r = S.evShove(i, behind, st, ante);
        const diff = r.ev - r.fold, thr = S.pushMax(ante, behind, i), shove = type !== "fold";
        const right = diff > 0 ? "jam" : "fold";
        d.exact = true; d.ev = { shove: r.ev, fold: r.fold };
        d.best = right === "jam" ? "אול-אין" : "פולד";
        d.loss = (shove ? right === "fold" : right === "jam") && Math.abs(diff) >= CLOSE ? Math.abs(diff) : 0;
        d.grade = d.loss > 0.3 ? "mistake" : d.loss > 0 ? "inaccuracy" : "good";
        d.spot = { kind: "push", behind, st, ante, i };
        d.text = `${d.key} מ-${d.pos} עם ${st.toFixed(1)}BB ו-${behind} שחקנים אחריך. לפי נאש: ${thr ? `דוחפים את היד הזו עד ${thr}BB` : "היד הזו לא בטווח הפוש בשום עומק"}. ` +
          `EV של אול-אין ${bbf(r.ev)} לעומת ${bbf(r.fold)} בפולד (מקבלים קול ב-${pct(r.pCall)} מהפעמים, ועם קול יש לך ${pct(r.eqCalled)}).`;
        if (type === "raise") d.text += " ההימור שלך גדול מחצי מהסטאק, אז נחשב אותו כמו אול-אין.";
        return;
      }
      if (effBB <= 12 && type === "raise") {
        d.grade = "warn"; d.text = `ב-${effBB.toFixed(1)}BB המשחק הוא בעיקר פוש או פולד. רייז קטן משאיר אותך מחויב לקופה בלי fold equity מלא.`; return;
      }
      const p = GTO.p(q.hole), open = GTO.openPct(d.pos, GTO.pos(hero).m);
      if (type === "fold" && p < open - 0.04) { d.grade = "warn"; d.text = `${d.key} נמצאת בטווח הפתיחה של ${d.pos} (בערך ${pct(open)} מהידיים). קיפול כאן מוותר על ערך.`; return; }
      if ((type === "raise" || type === "jam") && p > open + 0.1) { d.grade = "warn"; d.text = `${d.key} מחוץ לטווח הפתיחה של ${d.pos}, שהוא בערך ${pct(open)} מהידיים. פתיחה רחבה מדי מול בוטים שמגיבים ב-3-bet עולה כסף.`; return; }
      if (type === "call" && c > 0) { d.grade = "warn"; d.text = "לימפ ראשון לקופה מפסיד בדרך כלל. עדיף לפתוח ברייז או לקפל."; return; }
      d.grade = "good"; d.text = `${d.key} מ-${d.pos}: ההחלטה מתאימה לטווח הפתיחה (בערך ${pct(open)}).`; return;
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
        if (st <= 25) {
          const cb = d.pos === "BB" ? 1 : d.pos === "SB" ? 0.5 : 0;
          const r = S.evCall(S.idxOf[d.key], behind, st, ante, cb);
          const diff = r.ev - r.fold, right = diff > 0 ? "call" : "fold";
          d.exact = true; d.best = right === "call" ? "קול" : "פולד";
          d.loss = type !== right && Math.abs(diff) >= CLOSE ? Math.abs(diff) : 0;
          d.grade = d.loss > 0.3 ? "mistake" : d.loss > 0 ? "inaccuracy" : "good";
          d.spot = { kind: "call", behind, st, ante, i: S.idxOf[d.key], cb };
          d.text = `אול-אין של ${st.toFixed(1)}BB מ-${GTO.pos(sh).cat}. אם הוא דוחף לפי נאש, הטווח שלו הוא ${pct(r.rangePct)} מהידיים, ול-${d.key} יש ${pct(r.eq)} מולו. ` +
            `צריך ${pct(r.need)} כדי לשלם. EV של קול ${bbf(r.ev)} לעומת ${bbf(r.fold)} בפולד.`;
          return;
        }
      }
    }
    d.grade = "info";
    const jams = raises.filter((a) => G.p[a.i].allin).length;
    d.text = jams > 1 ? "יותר משחקן אחד באול-אין. לקופה מרובת שחקנים אין טבלה מחושבת, אז ההחלטה לא נבדקה."
      : raises.length > 1 ? "קופה עם כמה רייזים לפני הפלופ. למצב הזה אין טבלה מחושבת, אז ההחלטה לא נבדקה."
      : effBB > 25 ? `סטאק עמוק (${effBB.toFixed(0)}BB) מול רייז. כאן אין טבלת נאש, אז ההחלטה לא נבדקה.`
      : "מצב שאין לו טבלה מחושבת, אז ההחלטה לא נבדקה.";
    return;
  }
  // ---- postflop
  const opps = others.length;
  if (c > 0) {
    const potBefore = Math.max(bb, G.pot - c), s = c / potBefore;
    const eq = GTO.equity(hero, opps, 500, -Math.min(0.1, 0.05 * s), Math.max(0.2, s));
    const need = c / (G.pot + c);
    const margin = G.street === "RIVER" ? 0.06 : G.street === "TURN" ? 0.08 : 0.1;
    d.eq = eq; d.need = need;
    const evCall = eq * (G.pot + c) - c;
    if (type === "fold" && eq > need + margin) { d.grade = "mistake"; d.loss = evCall / bb; d.best = "קול"; d.text = `קיפלת עם בערך ${pct(eq)} אקוויטי מול הטווח המשוער של היריב, כשמחיר הקופה דורש ${pct(need)}.`; }
    else if (type === "call" && eq < need - margin) { d.grade = "mistake"; d.loss = -evCall / bb; d.best = "פולד"; d.text = `שילמת עם בערך ${pct(eq)} אקוויטי, ומחיר הקופה דורש ${pct(need)}. בלי סיכוי לשפר בהמשך, הקול הזה מפסיד.`; }
    else if (type === "fold" || type === "call") { d.grade = "good"; d.text = `אקוויטי משוער ${pct(eq)} מול ${pct(need)} שמחיר הקופה דורש. ההחלטה בכיוון הנכון.`; }
    else { d.grade = "info"; d.text = `העלית עם אקוויטי משוער של ${pct(eq)} (מחיר הקופה לקול: ${pct(need)}).`; }
    d.estimate = true;
    return;
  }
  const eq = GTO.equity(hero, opps, 400, 0, 0);
  d.eq = eq; d.estimate = true;
  if (type === "call") { d.grade = "info"; d.text = `צ'ק עם אקוויטי משוער של ${pct(eq)}.` + (eq > 0.7 && G.street === "RIVER" ? " ביד חזקה כזו בריבר כדאי בדרך כלל להמר לואליו." : ""); }
  else { d.grade = "info"; d.text = eq >= 0.6 ? `הימור לואליו (${pct(eq)} אקוויטי משוער).` : eq <= 0.33 ? `בלוף או סמי-בלוף (${pct(eq)} אקוויטי משוער). מול בוט שמשלם הרבה, בלופים צריכים להיות נדירים.` : `הימור עם יד בינונית (${pct(eq)}). לשקול צ'ק כדי לשלוט בגודל הקופה.`; }
}

/* ---- session bookkeeping & UI ---- */
function sess() {
  if (!G) return null;
  if (!C.session || C.session.sid !== G.sessionId) C.session = { sid: G.sessionId, hands: 0, graded: 0, mistakes: 0, loss: 0, prof: newProfile(), log: [] };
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
  ss.hands++;
  rec.decisions.forEach((d) => { if (d.grade === "mistake" || d.grade === "inaccuracy" || d.grade === "good") ss.graded++; if (d.grade === "mistake") ss.mistakes++; if (d.loss) ss.loss += d.loss; });
  ss.log.push(rec); if (ss.log.length > 60) ss.log.shift();
  C.last = rec; C.hand = null;
  // mistakes become review drills in the gym
  rec.decisions.forEach((d) => { if (d.spot && d.grade === "mistake") GYM.addReview({ mod: d.spot.kind === "push" ? "push" : "call", p: d.spot, src: "live" }); });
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
  const label = type === "fold" ? "פולד" : type === "call" ? (c ? "קול" : "צ'ק") : type === "jam" ? "אול-אין" : (G.maxBet > 0 ? "רייז" : "הימור");
  const d = { hand: G.hand, street: G.street, type, label, c, pot: G.pot, key: S.key(q.hole[0], q.hole[1]), hole: q.hole.slice(), board: G.board.slice(), pos: GTO.pos(seat).cat };
  try { grade(d, seat, q, c, bb, type, target); } catch (e) { return; }
  const g = d.grade === "warn" ? "inaccuracy" : d.grade;
  if (g !== "good" && g !== "inaccuracy" && g !== "mistake") return;
  const r = stuOf(q.name), pre = G.street === "PREFLOP";
  r.n++; if (g === "good") r.good++; else if (g === "inaccuracy") r.inacc++; else r.mist++;
  r.loss += d.loss || 0;
  const pp = pre ? r.pre : r.post; pp[0]++; if (g === "good") pp[1]++;
  if (g !== "good") { r.log.push({ h: G.hand, st: G.street, k: d.key, hole: d.hole, pos: d.pos, lab: label, best: d.best || "", txt: String(d.text || "").replace(/[\u2066-\u2069]/g, ""), loss: Math.round((d.loss || 0) * 100) / 100, g: g === "mistake" ? "m" : "i" }); if (r.log.length > 80) r.log.shift(); }
}
OPRO.studentReport = function (name) {
  const r = STU.sid === (G && G.sessionId) ? STU.d[name] : null; if (!r || !r.n) return null;
  const score = Math.round(100 * (r.good + 0.5 * r.inacc) / r.n);
  const top = r.log.slice().sort((a, b) => (a.g === b.g ? b.loss - a.loss : a.g === "m" ? -1 : 1)).slice(0, 6);
  return { score, n: r.n, good: r.good, inacc: r.inacc, mist: r.mist, loss: Math.round(r.loss * 10) / 10, pre: r.pre, post: r.post, top };
};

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
  const lvl = G.botLevel === "pro" ? '<span class="opb pro">בוטים: מקצוען</span>' : '<span class="opb info">בוטים: רגיל</span>';
  let body = "";
  if (C.cfg.open) {
    body = `<div class="opc-sum"><div><b>${ss.hands}</b><span>ידיים</span></div><div><b>${ss.mistakes}</b><span>טעויות</span></div><div><b>${ss.loss.toFixed(1)}</b><span>BB שהפסדת בטעויות</span></div></div>` +
      (rec ? `<div class="opc-last" onclick="OPRO.closeModal();OPRO.openReview()"><div class="opc-lh">יד #${rec.hand} <span class="ltr">${rec.hole && rec.hole.length ? rec.hole.map(cardHTML).join("") : ""}</span></div><div>${handSummary(rec)}</div>${rec.decisions.slice(0, 3).map((d) => `<div class="opc-d">${gradeBadge(d.grade)} <span>${d.street === "PREFLOP" ? "פרה-פלופ" : d.street === "FLOP" ? "פלופ" : d.street === "TURN" ? "טרן" : "ריבר"}: ${esc(d.label)}</span>${d.loss ? ` <em>${ISO("-" + d.loss.toFixed(2) + "BB")}</em>` : ""}</div>`).join("")}<div class="opc-more">לניתוח המלא</div></div>` : '<div class="opc-empty">אחרי כל יד יופיע כאן ניתוח של ההחלטות שלך.</div>') +
      (G.botLevel === "pro" ? `<div class="opc-leaks"><div class="opc-t">מה הבוטים למדו עליך</div>${leaks.length ? leaks.map((l) => `<div class="opc-leak">${esc(l.he)} <em>${pct(l.rate)} מ-${l.n}</em></div>`).join("") : '<div class="opc-empty">עדיין אין מספיק ידיים. הבוטים עוקבים אחרי הדפוסים שלך.</div>'}</div>` : "") +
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
  let h = `<div class="opr-d ${d.grade}"><div class="opr-dh">${gradeBadge(d.grade)} <b>${d.street === "PREFLOP" ? "פרה-פלופ" : d.street === "FLOP" ? "פלופ" : d.street === "TURN" ? "טרן" : "ריבר"}</b> <span>${esc(d.pos)} · ${esc(d.label)}${d.c ? ` (${(d.c / G.bb).toFixed(1)}BB לקול)` : ""}</span>${d.loss ? `<em>${ISO("-" + d.loss.toFixed(2) + "BB")}</em>` : ""}</div>`;
  if (d.board && d.board.length) h += `<div class="opr-board ltr">${d.board.map(cardHTML).join("")}</div>`;
  h += `<p>${esc(d.text || "")}</p>`;
  if (d.best && d.grade !== "good") h += `<p class="opr-best">הפעולה הטובה יותר: <b>${esc(d.best)}</b></p>`;
  if (d.estimate) h += '<p class="opr-note">האקוויטי מחושב מול טווח משוער של היריב, לא מול הקלפים שלו בפועל.</p>';
  if (d.spot) {
    const sp = d.spot;
    const inR = (i) => sp.kind === "push" ? S.inPush(sp.ante, sp.behind, i, sp.st) : S.inCall(sp.ante, sp.behind, sp.cb, i, sp.st);
    h += `<div class="opr-grid"><div class="opc-t">${sp.kind === "push" ? `טווח הפוש לפי נאש ב-${sp.st.toFixed(1)}BB` : `טווח הקול לפי נאש ב-${sp.st.toFixed(1)}BB`}</div>${gridHTML((i) => ({ cls: (inR(i) ? "in" : "") + (i === sp.i ? " me" : "") }))}</div>`;
  }
  return h + "</div>";
}
function exploitBlock(tags) {
  if (!tags || !tags.length) return "";
  const T = { cbet: "ה-c-bet הגיע עם יד חלשה, כי אתה מתקפל ל-c-bet הרבה.", barrel: "הימור בטרן או בריבר בלי יד, כי אתה מתקפל הרבה מול הימורים מאוחרים.", value: "הימור ואליו עם יד בינונית, כי אתה משלם הרבה.", nobluff: "הבוט ויתר על בלוף, כי אתה משלם הרבה.", steal: "גניבה עם יד חלשה, כי אתה מוותר על הבליינדים.", "3bet": "3-bet בלוף, כי אתה מתקפל ל-3-bet הרבה.", widen: "הבוט נכנס עם טווח רחב יותר, כי אתה פותח הרבה ידיים.", nash: "הפוש או הקול של הבוט מבוסס על טבלת נאש מחושבת." };
  const uniq = [...new Set(tags)];
  return `<div class="opr-x"><div class="opc-t">איך הבוטים שיחקו נגדך ביד הזו</div>${uniq.map((t) => `<div class="opc-leak">${esc(T[t] || t)}</div>`).join("")}</div>`;
}
function openReview(rec) {
  rec = rec || C.last; if (!rec) return;
  const ss = sess(), leaks = ss ? OPRO.leaks(ss.prof) : [];
  const html = `<div class="opm-h"><h3>ניתוח יד #${rec.hand}</h3><button type="button" class="opm-x" onclick="OPRO.closeModal()">✕</button></div>
   <div class="opr-top"><div><span>היד שלך</span><div class="ltr">${(rec.hole || []).map(cardHTML).join("")}</div></div>${(rec.board || []).length ? `<div><span>בורד</span><div class="ltr">${rec.board.map(cardHTML).join("")}</div></div>` : ""}</div>
   ${rec.decisions.length ? rec.decisions.map(decisionBlock).join("") : '<p class="opc-empty">לא קיבלת החלטות ביד הזו.</p>'}
   ${exploitBlock(rec.exploits)}
   ${leaks.length ? `<div class="opr-x"><div class="opc-t">מה לתקן</div>${leaks.map((l) => `<div class="opc-leak"><b>${esc(l.he)}</b> (${pct(l.rate)} מ-${l.n} פעמים). ${esc(l.fix)}</div>`).join("")}</div>` : ""}
   <div class="opm-f">${G && G.paused ? '<button type="button" class="btn gold" onclick="OPRO.closeModal();togglePause()">המשך לשחק</button>' : '<button type="button" class="btn gold" onclick="OPRO.closeModal()">סגור</button>'}${rec.decisions.some((d) => d.spot) ? '<span class="opr-note">הטעויות המחושבות נשמרו לחזרה במעבדת התרגול.</span>' : ""}</div>`;
  modal(html, "wide");
}
OPRO.openReview = () => openReview();
function modal(html, cls) {
  let m = document.getElementById("opModal");
  if (!m) { m = document.createElement("div"); m.id = "opModal"; m.addEventListener("click", (e) => { if (e.target === m) OPRO.closeModal(); }); document.body.appendChild(m); }
  m.innerHTML = `<div class="opm ${cls || ""}">${html}</div>`; m.classList.add("open");
}
OPRO.closeModal = () => { const m = document.getElementById("opModal"); if (m) m.classList.remove("open"); };

/* =====================================================================
   4. PRO BOTS  (Nash push/fold + exploitation of the hero's leaks)
   ===================================================================== */
function proOn() { return !OPRO.off && G && G.botLevel === "pro" && !(typeof remoteMode !== "undefined" && remoteMode); }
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
/* ---- 4b. DEEP-STACK PREFLOP: solver-style range tables by position and depth ----
   Ranges approximate published 6-max 100bb solutions (2.5x opens, 3x IP / 4x OOP 3-bets)
   and are adjusted for depth: <=40bb (jam-or-fold re-raises, fewer set-mines),
   100bb (baseline), 150bb+ (more suited/pair calls, fewer light 4-bets/5-bets, 5-bet = AA/KK). */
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
  // tournaments with a BB ante: the pot is bigger, so every position opens a bit wider (real-hand data: UTG ~19%, HJ ~30%, CO ~35%, BTN ~41%)
  const RFIA = {
    EP9: P("55-44:0.5,A8s-A6s:0.5,A5s,A4s:0.5,K9s:0.5,Q9s:0.4,J9s:0.4,T9s:0.7,98s:0.4,ATo:0.6,KJo:0.6"),
    EP: P("22+,A2s+,K7s:0.5,Q8s:0.4,J8s:0.4,T8s:0.5,97s:0.4,87s,76s:0.6,65s:0.5,A9o:0.4,KTo:0.4,QJo"),
    HJ: P("K5s+:0.6,Q8s,J8s,T7s:0.5,97s,86s:0.5,75s:0.4,64s:0.4,54s:0.5,A8o:0.5,A5o:0.4,KTo,K9o:0.3,QTo:0.6,JTo:0.6"),
    CO: P("K2s+,Q6s+:0.7,J7s:0.6,T7s,96s:0.5,85s:0.5,74s:0.3,64s:0.5,53s:0.4,43s:0.3,A4o-A2o:0.4,K9o,K8o:0.3,Q9o:0.5,J9o:0.5,T9o:0.5,98o:0.3"),
    BTN: P("Q2s+,J4s+:0.7,T5s:0.6,95s:0.5,84s:0.5,73s:0.4,63s:0.4,52s:0.3,42s:0.3,K5o+:0.6,Q8o:0.6,J8o:0.5,T8o,97o:0.5,87o,76o:0.4"),
    SB: P("")
  };
  // small blind with antes: a limp range under the raises (real-hand data: SB limps ~28% of the time it is first in)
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
  return { key, parse, RFI, RFIA, SBL, BBA, VS, F3, F3wide, F4, F4deep, C4, F5 };
})();
OPRO.ranges = DR;
function wIn(m, k) { return m && m[k] ? m[k] : 0; }
function roll(w) { return w >= 1 || Math.random() < w; }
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
  if (effBB <= 25) return null;
  const pos = GTO.pos(seat), cat = pos.cat, m = pos.m;
  const k = DR.key(q.hole[0][0], q.hole[1][0], q.hole[0][1] === q.hole[1][1]);
  const raises = acts.filter((a) => a.t === "raise" || a.t === "bet");
  const calls = acts.filter((a) => a.t === "call");
  const deep = effBB >= 150, mid = effBB < 60;
  const catOf = (i) => (G._opPos && G._opPos.hand === G.hand && G._opPos.map[i]) || GTO.pos(i).cat;
  const ord = { EP: 0, HJ: 1, CO: 2, BTN: 3, SB: 4, BB: 5 };
  const ipVs = (i) => { const a = catOf(i); if (cat === "BB") return a === "SB"; if (cat === "SB") return false; if (a === "SB" || a === "BB") return true; return ord[cat] > ord[a]; };
  const R = (t) => GTO.raiseTo(seat, t);
  const jamOr = (t, frac) => (t >= (q.bet + q.stack) * (frac || 0.4) ? { type: "jam" } : R(t));
  const xb = (t) => (t / bb).toFixed(1).replace(/\.0$/, "") + "BB";
  const base = { k, cat, effBB };
  if (!raises.length) {
    if (calls.length || cat === "BB") return null;
    let tab = DR.RFI[cat] || DR.RFI.EP;
    if (cat === "EP" && m >= 8) {
      let n = 0, s = seat; for (let g = 0; g < 12; g++) { s = (s + 1) % G.n; if (!G.p[s].fold && G.p[s].hole && G.p[s].hole.length === 2) { n++; if (catOf(s) === "HJ") break; } }
      if (n > 1) tab = DR.RFI.EP9;
    }
    let w = wIn(tab, k);
    if (anteOn()) w = Math.max(w, wIn(DR.RFIA[tab === DR.RFI.EP9 ? "EP9" : cat] || DR.RFIA.EP, k));
    if (mid && /^([2-6])\1$|^[2-6][2-6]s$/.test(k)) w *= 0.7;
    if (deep && !w && /^(\w)(\w)s$/.test(k) && Math.abs(DR_R.indexOf(k[0]) - DR_R.indexOf(k[1])) <= 2 && cat !== "EP") w = 0.35;
    const ante = anteOn();
    const mult = cat === "SB" ? (ante ? 2.5 : 3) : ante ? (effBB < 60 ? 2 : effBB < 150 ? (cat === "BTN" ? 2.2 : 2.3) : 2.5) : mid ? 2.2 : deep ? (cat === "BTN" ? 2.5 : 3) : (cat === "BTN" ? 2.3 : 2.5);
    // SB with antes: raise the top, limp a wide middle
    let limp = 0; if (cat === "SB" && ante && w < 0.9) { const l = wIn(DR.SBL, k); if (l) { limp = Math.min(1 - w, l); } }
    return Object.assign(base, { spot: "open", agg: w, call: limp, aggAct: () => R(bb * mult), aggName: "רייז", sizeTxt: xb(bb * mult) });
  }
  const nR = raises.length, lastR = raises[nR - 1], opener = raises[0].i;
  const myRaises = raises.filter((a) => a.i === seat).length;
  if (G.p[lastR.i].allin) return null;
  if (nR === 1 && !myRaises) {
    if (calls.length > 1) return null;
    const oc = catOf(opener);
    const grp = oc === "EP" ? "EP" : oc === "HJ" ? "HJ" : oc === "CO" ? "CO" : oc === "BTN" ? "BTN" : "SB";
    const tk = cat === "BB" ? "BB:" + grp : cat === "SB" ? "SB:" + (grp === "SB" ? "BTN" : grp) : "IP:" + (grp === "SB" ? "BTN" : grp);
    const T = DR.VS[tk] || DR.VS["IP:CO"];
    const openX = G.maxBet / bb;
    let w3 = wIn(T[0], k), wc = wIn(T[1], k);
    if (cat === "BB" && anteOn() && openX <= 2.6 && !calls.length) wc = Math.max(wc, wIn(DR.BBA[["EP", "HJ"].includes(grp) ? "early" : "late"], k) * (openX <= 2.2 ? 1 : 0.8));
    if (calls.length === 1) { if (w3 < 1) w3 *= 0.5; wc *= 0.8; }
    if (openX > 3.2) wc *= Math.max(0.35, 3 / openX);
    if (mid) { if (/^(22|33|44|55)$/.test(k)) wc *= 0.5; if (/^[2-7][2-7]s$/.test(k)) wc *= 0.6; }
    if (deep) { if ((/^(22|33|44|55|66)$/.test(k) || /^(\w)(\w)s$/.test(k)) && wc > 0) wc = Math.min(1, wc + 0.3); if (/o$/.test(k)) wc *= 0.8; }
    wc = Math.min(wc, 1 - Math.min(1, w3));
    let mult = ipVs(opener) ? 3 : (cat === "BB" && grp === "SB" ? 3 : 4);
    if (deep) mult += 0.5;
    const t = G.maxBet * mult + calls.length * G.maxBet;
    const premium = /^(QQ|KK|AA|AKs|AKo|JJ)$/.test(k);
    return Object.assign(base, { spot: "vsOpen", agg: w3, call: wc, aggAct: () => (mid ? (premium ? { type: "jam" } : jamOr(t, 0.33)) : jamOr(t, 0.4)), aggName: "3-bet", sizeTxt: xb(t) });
  }
  const iOpened = raises[0].i === seat;
  if (nR === 2 && iOpened && myRaises === 1) {
    const three = raises[1].i, ip = ipVs(three);
    const T = DR.F3[ip ? "IP" : "OOP"], tc = catOf(three);
    let wv = wIn(T[0], k), wb = wIn(T[1], k), wc = wIn(T[2], k);
    if (["SB", "BB", "BTN"].includes(tc) || ["BTN", "CO", "SB"].includes(cat)) { wc = Math.max(wc, wIn(DR.F3wide, k)); if (/^(JJ|AQs)$/.test(k)) wv = Math.max(wv, 0.4); }
    if (G.maxBet / Math.max(bb, raises[0].to) > 4.5) wc *= 0.7;
    if (mid) wc *= /^([2-6])\1$|[2-8]s$/.test(k) ? 0.5 : 0.9;
    if (deep) { if (/^(22|33|44|55|66|77)$|^(\w)(\w)s$/.test(k)) wc = Math.min(1, wc + 0.25); if (k === "AKo") { wv = 0.6; wc = 1; } if (k === "QQ") { wv = 0.5; wc = 1; } wb *= 0.5; }
    if (others.length > 1) { wb = 0; wc *= 0.7; }
    const agg = Math.min(1, wv + wb);
    wc = Math.min(wc, 1 - agg);
    const t = G.maxBet * (ip ? 2.2 : 2.5), shove = mid || t >= (q.bet + q.stack) * 0.4;
    return Object.assign(base, { spot: "vs3bet", agg, call: wc, valueShare: agg ? wv / agg : 0, aggAct: () => (shove ? (Math.random() < (agg ? wv / agg : 0) ? { type: "jam" } : { type: c0(seat) }) : R(t)), aggName: shove ? "אול-אין" : "4-bet", sizeTxt: shove ? "" : xb(t) });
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
function c0(seat) { return callAmt(seat) > 0 ? "fold" : "call"; }
function deepPre(seat, base) {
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
  return d;
}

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
  note.innerHTML = `<div class="oplv"><label for="botLevel">רמת הבוטים</label><select id="botLevel"><option value="pro"${lv === "pro" ? " selected" : ""}>מקצוען: נאש בפוש/פולד ומנצלים את הדליפות שלך</option><option value="std"${lv === "std" ? " selected" : ""}>רגיל: משחק סטנדרטי לתרגול קצב</option></select></div>
   <div class="oplv-t">במצב מקצוען הבוטים משחקים פוש/פולד לפי טבלאות נאש מחושבות, עוקבים אחרי הדפוסים שלך ומנצלים אותם. אחרי כל יד המאמן מראה לך איפה טעית ובכמה BB.</div>`;
  document.getElementById("botLevel").addEventListener("change", (e) => LS.set("op_bot_level", e.target.value));
}
function hookStart() {
  if (typeof startSession !== "function") { setTimeout(hookStart, 200); return; }
  const _st = startSession;
  window.startSession = startSession = function () {
    const r = _st.apply(this, arguments);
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
  call:   { he: "קול מול אול-אין", icon: "↺", desc: "לשלם או לקפל מול פוש, לפי EV", lv: [1, 2, 3] },
  odds:   { he: "מחיר קופה ו-MDF", icon: "%", desc: "כמה אקוויטי צריך, וכמה צריך להגן", lv: [1, 2, 3] },
  equity: { he: "אקוויטי יד מול יד", icon: "≈", desc: "להרגיש מי מוביל ובכמה", lv: [1, 2] },
  whybet: { he: "למה מהמרים?", icon: "?", desc: "ואליו, בלוף או צ'ק: מה המטרה של ההימור", lv: [1, 2] },
  bbdef:  { he: "הגנה מה-BB", icon: "⛨", desc: "פולד, קול או 3-bet מול פתיחה", lv: [2, 3] },
  vs3bet: { he: "מול 3-bet", icon: "⇅", desc: "פתחת וקיבלת 3-bet: פולד, קול או 4-bet", lv: [2, 3] },
  mix:    { he: "תדירויות של סולבר", icon: "◐", desc: "באיזו תדירות משחקים יד באסטרטגיה מעורבת", lv: [3] },
  combo:  { he: "קומבינטוריקה", icon: "∑", desc: "לספור קומבינציות עם בלוקרים, ויחס ואליו מול בלופים", lv: [3] },
  range:  { he: "בניית טווח", icon: "▦", desc: "לצבוע את טווח הפוש על הטבלה", lv: [2, 3] },
  realp:  { he: "פלופ, טרן וריבר מידיים אמיתיות", icon: "♦", desc: "מול הימור אחרי הפלופ: פולד, קול או רייז", lv: [2, 3] },
  pro:    { he: "ידיים של מקצוענים", icon: "★", desc: "ההחלטה המרכזית מיד אמיתית של שחקן חזק, ומה הוא עשה", lv: [1, 2, 3] },
  real:   { he: "ידיים מטורנירים אמיתיים", icon: "♠", desc: "החלטות פריפלופ מתוך ידיים ששוחקו בטורנירים", lv: [1, 2, 3] },
};
// pro hands: real hands played by strong players (anonymized, positions only). Each stops at the key decision.
const PC = (s) => ISO(s.replace(/([2-9TJQKA])([shdc])/g, (m, r, x) => (r === "T" ? "10" : r) + SUITS[x]));
const PRO_SEEN = [];
const PROH = [
  { lv: 1, src: "טורניר", cards: ["As", "8c"], board: ["6h", "7c", "Ah", "Ts"], ctx: `פתחת מ-CO ל-2BB וה-BB שילם. פלופ ${PC("6h 7c Ah")} (קופה 5.7BB): הימרת 28% וה-BB שילם. טרן ${PC("Ts")} (קופה 8.9BB) וה-BB עשה צ'ק.`, q: "מה עושים עם זוג אסים וקיקר חלש?", opts: [["check", "צ'ק"], ["b50", "הימור 50%"], ["b100", "הימור 100%"]], right: "check",
    exp: `זוג עליון עם קיקר חלש הוא יד של <b>שליטה בקופה</b>. אם תהמר שוב, ידיים חלשות יותר (6x, 7x, דרואים) יקפלו, וידיים חזקות יותר (A עם קיקר טוב, שתי זוגות) ישלמו או יעשו רייז. צ'ק משאיר בטווח שלו את הבלופים ומביא את היד לשואודאון בזול.`, res: `בריבר ${PC("2c")} ה-BB עשה צ'ק שוב, המקצוען הימר 53% (ואליו דק אחרי שהיריב הראה חולשה פעמיים) וה-BB קיפל.` },
  { lv: 1, src: "קאש", cards: ["Ac", "Qc"], board: ["Ts", "8c", "As"], ctx: `קאש עם סטראדל (2BB). פתחה מ-HJ ל-8.9BB, ה-SB שילם, ואתה בסטראדל עשית ${ISO("3-bet")} ל-31.7BB. ה-SB קיפל וה-HJ שילם. פלופ ${PC("Ts 8c As")} (קופה 74.7BB): עשית צ'ק, וה-HJ הלך אול-אין ב-56.9BB.`, q: "זוג אסים עם קיקר מלכה מול אול-אין. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"]], right: "call",
    exp: `אתה משלם 56.9BB כדי לזכות בקופה של 188.5BB, צריך רק כ-<b>30%</b> אקוויטי. מול טווח שמשלם ${ISO("3-bet")} ומכניס הכל (AK, AJ, AT, דרואים לצבע ולסטרייט, זוגות שמנסים להגן) יש ל-AQ הרבה יותר מזה. זה קול קל.`, res: `ה-HJ הראה AK והמקצוען הפסיד. <b>ההחלטה נכונה גם כשהתוצאה רעה</b>: בטווח הארוך הקול הזה מרוויח.` },
  { lv: 2, src: "טורניר", cards: ["Ks", "Kh"], board: ["Jc", "3c", "4d", "Tc"], ctx: `טורניר עם אנטה, עומק כ-190BB. פתחת מ-UTG+1 ל-2.5BB עם ${PC("Ks Kh")} ו-CO שילם. פלופ ${PC("Jc 3c 4d")} (קופה 7.6BB): הימרת 25% ו-CO שילם. טרן ${PC("Tc")} (קופה 11.4BB): עשית צ'ק ו-CO הימר 8.5BB (75%).`, q: "הצבע השלישי נפל. מה עושים עם KK?", opts: [["fold", "פולד"], ["call", "קול"], ["raise", "רייז"]], right: "call",
    exp: `צריך כ-<b>30%</b> אקוויטי לקול. KK עדיין מוביל על Jx, על דרואים לסטרייט ועל ידיים כמו TT ו-99. רייז מקפל את כל הידיים שאתה מנצח ומקבל קול רק מצבע וסטים, אז הוא מיותר. פולד קל מדי מול יריב שמהמר גם עם דרואים וזוגות.`, res: `בריבר ${PC("3d")} שניהם עשו צ'ק, ו-KK ניצח את K10 של היריב.` },
  { lv: 2, src: "טורניר", cards: ["Ts", "Th"], board: ["Tc", "Ad", "8d", "5c", "6h"], ctx: `פתחת מ-UTG+1 ל-2BB, CO וה-BB שילמו. פלופ ${PC("Tc Ad 8d")}: הימרת 2.5BB, CO קיפל וה-BB שילם. טרן ${PC("5c")}: הימרת בגודל הקופה (12.5BB) וה-BB שילם. ריבר ${PC("6h")} (קופה 37.4BB): ה-BB עשה צ'ק. נשארו לך 49.7BB.`, q: "יש לך סט. כמה מהמרים?", opts: [["check", "צ'ק"], ["b50", "50%"], ["b75", "75%"], ["jam", "אול-אין"]], right: "jam", ok: ["b75"],
    exp: `ה-BB שילם פלופ וטרן גדול: יש לו הרבה Ax ודרואים שהשלימו (79, 97). עם A הוא לא יודע לקפל, ואם 79 השלים סטרייט הוא ישלם הכל ממילא. ההימור הגדול מוציא את המקסימום מכל הידיים האלה. 75% גם טוב, צ'ק מפסיד את הכסף שהוא מוכן לשים.`, res: `המקצוען הלך אול-אין וה-BB שילם עם A10.` },
  { lv: 2, src: "טורניר", cards: ["Ad", "6h"], board: null, ctx: `טורניר עם אנטה. אתה ב-SB עם 40.7BB. שחקן ב-MP עם <b>15.8BB</b> פתח ל-2BB, וכולם קיפלו אליך.`, q: "מה עושים עם A6 בלי צבע?", opts: [["fold", "פולד"], ["call", "קול"], ["jam", "אול-אין"]], right: "jam",
    exp: `העומק האפקטיבי הוא 15.8BB, כי היריב לא יכול להפסיד יותר. בעומק כזה ${ISO("3-bet")} קטן או קול מה-SB בלי עמדה הם החלטות גרועות. אול-אין (resteal) לוקח את הקופה עם האנטות בהרבה מקרים, וכשמשלמים לך יש ל-A6 אקוויטי סביר. פולד מוותר על spot רווחי.`, res: `המקצוען הלך אול-אין וה-MP קיפל.` },
  { lv: 2, src: "טורניר", cards: ["6h", "2d"], board: ["Kd", "5d", "Js"], ctx: `טורניר עם אנטה. ה-SB עשה לימפ, ואתה ב-BB עשית רייז ל-3BB עם ${PC("6h 2d")}. ה-SB שילם. פלופ ${PC("Kd 5d Js")} (קופה 7BB), ה-SB עשה צ'ק.`, q: "מה גודל ההימור?", opts: [["check", "צ'ק"], ["b25", "25%"], ["b75", "75%"]], right: "b25",
    exp: `אחרי לימפ מה-SB, לטווח שלך יש הרבה יותר ידיים חזקות (K, J, זוגות גדולים). כשהיתרון הזה כל כך גדול, מהמרים <b>קטן ועם כל הטווח</b>: זה זול כבלוף, ויריב עם יד חלשה עדיין יקפל הרבה. 75% מסכן הרבה בשביל אותה תוצאה.`, res: `המקצוען הימר 25% וזכה בקופה.` },
  { lv: 2, src: "קאש", cards: ["Js", "Jh"], board: ["2d", "5d", "4c"], ctx: `קאש עם סטראדל. CO פתח ל-11BB אחרי קולר, ואתה ב-BTN עשית ${ISO("3-bet")} ל-34.5BB. CO שילם. פלופ ${PC("2d 5d 4c")} (קופה 76.1BB), CO עשה צ'ק. נשארו לך כ-169BB.`, q: "זוג עליון על לוח נמוך, יחס סטאק לקופה בערך 2. מה עושים?", opts: [["check", "צ'ק"], ["b33", "33%"], ["jam", "אול-אין"]], right: "jam", ok: ["b33"],
    exp: `כשהסטאק בערך פי 2 מהקופה (SPR נמוך), עם זוג עליון חזק פשוט מכניסים את הכסף. הלוח נמוך ורטוב: לטווח של CO יש זוגות 66-TT, A עם דרואים ודרואים לצבע, וכולם ישלמו או ימצאו קלף. אול-אין לוקח מהם את האקוויטי עכשיו. גם 33% טוב (ותגיע לאול-אין בטרן).`, res: `המקצוען הלך אול-אין ו-CO שילם עם 88.` },
  { lv: 2, src: "קאש", cards: ["4c", "4h"], board: ["7c", "4s", "9c"], ctx: `קאש. אתה בסטראדל (2BB) עם ${PC("4c 4h")}. BTN וה-SB שילמו ועשית צ'ק. פלופ ${PC("7c 4s 9c")} (קופה 8.4BB): ה-SB עשה צ'ק, עשית צ'ק, וה-BTN הימר בגודל הקופה. ה-SB קיפל.`, q: "יש לך סט על לוח רטוב. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"], ["raise", "צ'ק-רייז"]], right: "raise",
    exp: `על לוח עם שני קלפי קלאב ורצף 7-9, הרבה קלפים בטרן יהרסו לך את היד (קלאב, 8, 6, 10). <b>צ'ק-רייז</b> בונה קופה עכשיו, כשאתה הכי חזק, ומחייב את הדרואים לשלם ביוקר. גם זוגות עליונים וטופ פייר ישלמו. קול נותן לו לראות קלף בזול.`, res: `המקצוען עשה צ'ק-רייז ל-30BB, ה-BTN הלך אול-אין עם K10 (גאטשוט), והסט ניצח.` },
  { lv: 2, src: "קאש", cards: ["Qc", "Qh"], board: ["8h", "6h", "5d", "7d"], ctx: `קאש. ה-SB פתח ל-7.3BB, ה-BB שילם, ואתה בסטראדל עשית ${ISO("4-bet")} ל-32BB. ה-BB שילם. פלופ ${PC("8h 6h 5d")} (קופה 73BB): הימרת 50% ושילמו לך. טרן ${PC("7d")} (קופה 147BB), ה-BB עשה צ'ק.`, q: "ארבעה קלפים ברצף על הלוח. מה עושים עם QQ?", opts: [["check", "צ'ק"], ["b33", "33%"], ["b75", "75%"]], right: "check",
    exp: `ה-BB שילם ${ISO("4-bet")} ואז פלופ ${PC("8h 6h 5d")}: יש בטווח שלו 9x, 44, 99, A9 בצבע ודרואים לצבע. הטרן ${PC("7d")} משלים הרבה מהן. אם תהמר, ידיים חלשות יקפלו וחזקות יעשו רייז. צ'ק <b>שולט בקופה</b> ומשאיר אותך עם יד שיכולה לשלם הימור קטן בריבר.`, res: `בריבר ${PC("Jh")} שניהם עשו צ'ק, וה-BB ניצח עם A9 בצבע. הצ'ק בטרן חסך הרבה כסף.` },
  { lv: 2, src: "קאש", cards: ["Ac", "Jc"], board: ["5s", "8d", "Js", "9d", "3c"], ctx: `קאש. BTN פתח ל-6.7BB ואתה ב-SB עשית ${ISO("3-bet")} ל-24.2BB. BTN שילם. פלופ ${PC("5s 8d Js")}: הימרת 34% ו-BTN שילם. טרן ${PC("9d")}: שניכם עשיתם צ'ק. ריבר ${PC("3c")} (קופה 88.8BB): עשית צ'ק ו-BTN הימר <b>89BB</b>, בגודל הקופה.`, q: "זוג עליון וקיקר עליון מול הימור בגודל הקופה. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"]], right: "call",
    exp: `צריך <b>33%</b> אקוויטי. היריב עשה צ'ק בטרן, אז הוא כנראה לא מחזיק סט או סטרייט (איתם הוא היה מהמר). הדרואים בלוח הזה רבים: 10x, Q10, KQ, דרואים לצבע שהחטיאו. עם AJ אתה מנצח את כל הבלופים ואת רוב הידיים עם J. פולד כאן מזמין יריבים לבלף אותך.`, res: `המקצוען שילם, ו-BTN הראה K10 שהחטיא.` },
  { lv: 2, src: "קאש", cards: ["5c", "4c"], board: ["Td", "2c", "9d", "Kc"], ctx: `קאש. קופה עם לימפים, השלמת מה-SB ל-2BB עם ${PC("5c 4c")}. פלופ ${PC("Td 2c 9d")}: כולם עשו צ'ק. טרן ${PC("Kc")} (קופה 12.5BB), אתה ראשון לדבר מול שלושה יריבים.`, q: "יש לך דרו לצבע. מה עושים?", opts: [["check", "צ'ק"], ["bet", "הימור 75%"]], right: "bet",
    exp: `זה <b>בלוף למחצה</b>: כולם עשו צ'ק בפלופ, אז לאף אחד אין יד חזקה במיוחד. הימור יכול לקחת את הקופה עכשיו, וגם כשמשלמים לך יש לך כ-9 אאוטים לצבע. בצ'ק אתה מוותר על הסיכוי לנצח בלי להשלים.`, res: `המקצוען הימר, שחקן אחד שילם, הצבע השלים בריבר ${PC("3c")}, והמקצוען הימר שוב ושילמו לו.` },
  { lv: 2, src: "קאש", cards: ["Jd", "9c"], board: ["Jc", "4c", "4s", "9d", "2h"], ctx: `קאש. קופה עם לימפים, השלמת מה-SB עם ${PC("Jd 9c")}. פלופ ${PC("Jc 4c 4s")}: HJ הימר 5.4BB, שילמת ו-MP שילם. טרן ${PC("9d")}: כולם עשו צ'ק. ריבר ${PC("2h")} (קופה 26.8BB), אתה ראשון.`, q: "שיפרת לשתי זוגות. מה עושים?", opts: [["check", "צ'ק"], ["b50", "50%"], ["b110", "110%"]], right: "b110", ok: ["b50"],
    exp: `כולם עשו צ'ק בטרן, אז כנראה לאף אחד אין 4 (טריפס). לך יש JJ99 וקשה ליריבים להחזיק יד שמנצחת אותך. מהמרים לוואליו נגד Jx, זוגות כמו QQ ו-TT ו-Ax. מקצוענים בוחרים כאן לפעמים הימור גדול מהקופה, כי הוא נראה כמו בלוף ומוציא קול מזוגות טובים.`, res: `המקצוען הימר 29BB (כ-110%) ושני היריבים קיפלו (QQ ו-A5).` },
  { lv: 3, src: "טורניר", cards: ["As", "7s"], board: ["3s", "3c", "7d", "Td", "Jh"], ctx: `טורניר. UTG פתח ל-2BB, MP שילם ואתה שילמת מה-BB עם ${PC("As 7s")}. פלופ ${PC("3s 3c 7d")}: UTG הימר 1.8BB ושניכם שילמתם. טרן ${PC("Td")}: UTG הימר 8.4BB, MP קיפל ושילמת. ריבר ${PC("Jh")} (קופה 29.6BB): UTG הלך אול-אין ב-<b>30.4BB</b>.`, q: "שתי זוגות (7 ו-3) מול אול-אין בגודל הקופה. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"]], right: "call",
    exp: `צריך כ-<b>34%</b> אקוויטי. הימור קטן בפלופ ואז גדול בטרן ואול-אין בריבר: הקו הזה מקוטב, ו-UTG מגיע אליו הרבה עם AK, AQ ו-KQ שהחטיאו. ה-A שלך חוסם חלק מהבלופים, אבל ידיים כמו TT ו-JJ נשארות בקול. מספיק שהוא מבלף שליש מהפעמים.`, res: `המקצוען שילם ו-UTG הראה AK.` },
  { lv: 3, src: "קאש", cards: ["Qs", "8h"], board: ["Qc", "Ts", "5c", "8d", "6h"], ctx: `100BB. CO פתח ל-2BB ושילמת מה-BB עם ${PC("Qs 8h")}. פלופ ${PC("Qc Ts 5c")}: CO הימר 1.83BB ושילמת. טרן ${PC("8d")}: CO הימר 6.9BB ושילמת. ריבר ${PC("6h")} (קופה 23BB): CO הימר 12.5BB.`, q: "שיפרת לשתי זוגות בטרן. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"], ["raise", "רייז"]], right: "raise", ok: ["call"],
    exp: `Q8 נראה ליריב כמו יד שמשלמת: זוג Q. CO ממשיך להמר עם הרבה Qx (KQ, AQ, QJ) שמשלמים רייז, ושתי זוגות מנצחות את כולן. רייז לכ-36BB מוציא מהן עוד כסף. קול גם בסדר, אבל משאיר כסף על השולחן. שים לב: צבע (A-K קלאב) ו-J9 כן מנצחים אותך.`, res: `המקצוען עשה רייז ל-36.5BB, CO שילם ולא הראה.` },
  { lv: 3, src: "קאש", cards: ["Kd", "Qd"], board: ["8c", "5h", "2s", "Ac", "As"], ctx: `CO פתח ל-2BB ושילמת מה-BTN עם ${PC("Kd Qd")}. פלופ ${PC("8c 5h 2s")}: צ'ק-צ'ק. טרן ${PC("Ac")}: צ'ק-צ'ק. ריבר ${PC("As")} (קופה 6.55BB): CO הימר 3.6BB.`, q: "יש לך רק K גבוה. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"], ["raise", "רייז"]], right: "call",
    exp: `צריך רק כ-<b>26%</b>. CO עשה צ'ק פעמיים, כולל על A בטרן: עם A הוא היה מהמר בטרן. זה טווח של ידיים חלשות שמנסות לגנוב: QJ, JT, דרואים שהחטיאו. K גבוה מנצח את רובן. זה <b>bluff catcher</b> קלאסי.`, res: `המקצוען שילם ו-CO הראה QJ.` },
  { lv: 3, src: "טורניר", cards: ["As", "Kh"], board: ["Ks", "2s", "Jh", "6s", "Ad"], ctx: `טורניר, 4-bet pot. CO פתח ל-3BB, עשית ${ISO("3-bet")} מה-BTN עם ${PC("As Kh")} ל-10BB, CO עשה ${ISO("4-bet")} ל-31BB ושילמת. פלופ ${PC("Ks 2s Jh")}: CO הימר 20% ושילמת. טרן ${PC("6s")}: CO הימר 50% ושילמת. ריבר ${PC("Ad")} (קופה 180.7BB): CO עשה צ'ק. נשארו לך כ-81BB.`, q: `יש לך צבע עם ${PC("As")}, הצבע הכי חזק האפשרי. כמה מהמרים?`, opts: [["check", "צ'ק"], ["b33", "33%"], ["jam", "אול-אין"]], right: "jam", ok: ["b33"],
    exp: `ב-${ISO("4-bet pot")} הטווח של CO מלא ב-AA, KK, QQ, AK ו-AQ. עם ${PC("As")} ושלושה ספיידים על הלוח יש לך את <b>הצבע הכי חזק</b>, אז השאלה רק איך להוציא הכי הרבה. הצ'ק שלו מראה יד שמחפשת שואודאון: סטים (KK, JJ), שתי זוגות וצבעים קטנים יותר (KQ, QJ בספייד) ישלמו גם אול-אין, כי ב-4-bet pot קשה להם לקפל. הימור של 33% מוציא קול מיותר ידיים, אבל משאיר הרבה כסף מאחור.`, res: `המקצוען הלך אול-אין ו-CO קיפל.` },
  { lv: 3, src: "קאש", cards: ["Kc", "Ks"], board: ["5c", "4c", "Qc"], ctx: `קאש. שלושה שחקנים עשו לימפ לסטראדל, ועשית רייז ל-13BB עם ${PC("Kc Ks")}. UTG+1 ו-HJ שילמו. פלופ ${PC("5c 4c Qc")} (קופה 44BB): עשית צ'ק, UTG+1 עשה צ'ק, ו-HJ הימר <b>53BB</b> (120% מהקופה).`, q: `לוח של שלושה קלאבים, ויש לך ${PC("Kc")}. מה עושים?`, opts: [["fold", "פולד"], ["call", "קול"], ["jam", "אול-אין"]], right: "jam", ok: ["call"],
    exp: `ה-${PC("Kc")} חוסם הרבה צבעים עליונים (K קלאב), ונותן לך דרו לצבע השני בגובהו. הימור-יתר של HJ מקוטב: צבעים קטנים, סטים, אבל גם הרבה ידיים עם קלאב אחד שרוצות לקחת את הקופה עכשיו. מול זה KK + דרו חזק מספיק לאול-אין, שמוציא אותו מהקופה עם הדרואים ומשאיר אותך בחזקה. קול לגיטימי, אבל בטרן קלאב רביעי יקשה עליך מאוד.`, res: `המקצוען הלך אול-אין, UTG+1 קיפל, HJ שילם עם A9 (קלאב אחד), ו-KK ניצח.` },
  { lv: 3, src: "קאש", cards: ["Kd", "Kc"], board: ["Qc", "2d", "Th", "3d", "2c"], ctx: `קאש, עומק כ-350BB. פתחת מה-BTN ל-6.5BB, ה-BB עשה ${ISO("3-bet")} ל-25.5BB, עשית ${ISO("4-bet")} ל-61BB וה-BB שילם. פלופ ${PC("Qc 2d Th")}: צ'ק-צ'ק. טרן ${PC("3d")}: ה-BB הימר 64BB (50%) ושילמת. ריבר ${PC("2c")} (קופה 256BB): ה-BB הימר 128BB.`, q: "זוג KK מול הימור שני של חצי קופה. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"], ["raise", "אול-אין"]], right: "call", ok: ["raise"],
    exp: `ה-BB שילם ${ISO("4-bet")} ועשה צ'ק בפלופ: אין לו הרבה AA (איתו הוא היה עושה ${ISO("5-bet")}). הוא מהמר טרן וריבר עם AQ, KQ, QJ ודרואים שהחטיאו. KK מנצח את כל אלה, אז <b>קול</b> ברור. רייז מקפל את הבלופים ומקבל קול רק מידיים כמו AQ שמתקשות לקפל. זה רייז אגרסיבי שעובד מול יריבים שלא מקפלים.`, res: `המקצוען עשה אול-אין וה-BB שילם עם AQ (זוג Q). רייז שעבד כי היריב לא ידע לקפל.` },
  { lv: 3, src: "קאש", cards: ["Ks", "Ts"], board: ["Kh", "Qd", "8h", "8c", "3c"], ctx: `קאש. פתחת מה-BTN ל-5.5BB, והסטראדל עשה ${ISO("3-bet")} ל-22BB. שילמת. פלופ ${PC("Kh Qd 8h")}: צ'ק-צ'ק. טרן ${PC("8c")}: צ'ק-צ'ק. ריבר ${PC("3c")} (קופה 47BB): היריב עשה צ'ק שוב. נשארו לו כ-83BB.`, q: "יש לך זוג K. מה עושים?", opts: [["check", "צ'ק"], ["b50", "50%"], ["over", "הימור כפול מהקופה"]], right: "over", ok: ["b50"],
    exp: `מי שעשה ${ISO("3-bet")} ועשה צ'ק שלוש פעמים, כמעט אף פעם לא מחזיק AA, KK או AK (איתן הוא מהמר). הטווח שלו <b>מוגבל</b>: QQ-77, AQ, JJ, TT. זוג K מנצח את כולן. כשהיריב מוגבל, הימור גדול מאוד (overbet) מוציא את המקסימום: ידיים כמו JJ ו-TT יראו בו בלוף וישלמו.`, res: `המקצוען הימר 96BB (אול-אין של היריב) והיריב שילם עם 77.` },
  { lv: 3, src: "קאש", cards: ["9h", "8h"], board: ["Ac", "2h", "4d", "4h", "8c"], ctx: `קאש. CO פתח ל-8BB, שילמת מה-BTN עם ${PC("9h 8h")} וה-BB שילם. פלופ ${PC("Ac 2h 4d")}: כולם עשו צ'ק. טרן ${PC("4h")}: הימרת 9.9BB, ה-BB עשה צ'ק-רייז ל-27BB, CO קיפל ושילמת עם דרו לצבע. ריבר ${PC("8c")} (קופה 84BB): ה-BB הימר 36BB.`, q: "פגעת זוג 8. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"]], right: "call",
    exp: `צריך רק כ-<b>23%</b>. ה-BB עשה צ'ק בפלופ עם A על הלוח ואז צ'ק-רייז בטרן: זה מתאים לבלוף למחצה עם גאטשוטים (73, 63, 65) ופחות ל-A חזק. הדרואים שלו החטיאו, וזוג 8 מנצח אותם. מול טווח כזה עם הרבה בלופים, זה קול.`, res: `המקצוען שילם וה-BB הראה 73 בקלאב (בלוף).` },
  { lv: 3, src: "קאש", cards: ["As", "3s"], board: ["Ks", "3d", "9d", "Ad", "5c"], ctx: `קאש. פתחת מה-BTN ל-5.4BB, ה-SB שילם, והסטראדל עשה ${ISO("3-bet")} ל-24BB. ה-SB קיפל ושילמת. פלופ ${PC("Ks 3d 9d")}: הוא הימר 19BB ושילמת. טרן ${PC("Ad")}: הוא עשה צ'ק, הימרת 18BB (20%) והוא שילם. ריבר ${PC("5c")} (קופה 130BB): הוא הלך אול-אין ב-<b>88.8BB</b>.`, q: "שתי זוגות (A ו-3). מה עושים?", opts: [["fold", "פולד"], ["call", "קול"]], right: "call",
    exp: `צריך כ-<b>29%</b>. היריב עשה צ'ק בטרן ושילם הימור קטן: זה לא נראה כמו צבע או סט שהיו מהמרים. אחרי צ'ק-קול, אול-אין בריבר הוא לעיתים קרובות דרו שהחטיא או יד שהפכה לבלוף. ה-A שלך חוסם AK ו-AA. שתי זוגות כאן הן bluff catcher חזק.`, res: `המקצוען שילם, והיריב הראה 9-4 (בלוף).` },
  { lv: 3, src: "קאש", cards: ["Kc", "Jc"], board: ["Js", "2d", "8d", "3h", "Th"], ctx: `קאש. פתחת מ-UTG+1 ל-6.5BB, והסטראדל עשה ${ISO("3-bet")} ל-28BB. שילמת. פלופ ${PC("Js 2d 8d")}: הוא הימר 20BB ושילמת. טרן ${PC("3h")}: הוא הימר 34BB ושילמת. ריבר ${PC("Th")} (קופה 169BB): הוא עשה צ'ק. נשארו לך כ-230BB.`, q: "זוג J עם קיקר K. מה עושים?", opts: [["check", "צ'ק"], ["b50", "50%"], ["jam", "אול-אין"]], right: "check",
    exp: `היריב עשה ${ISO("3-bet")} והימר פלופ וטרן: בטווח שלו הרבה QQ, KK, AA, AJ וסטים. רוב הידיים האלה מנצחות אותך או משלמות רק כשהן חזקות. מי יקפל לך? רק דרואים לצבע שהחטיאו, שגם ככה מפסידים לך. מי ישלם? ידיים שמנצחות. <b>אין ואליו בהימור</b>, וגם יש סכנה של צ'ק-רייז. צ'ק ומגיעים לשואודאון.`, res: `המקצוען הימר 84.5BB, היריב עשה צ'ק-רייז אול-אין עם סט 10, והמקצוען שילם והפסיד 314BB. גם מקצוענים טועים, וזו בדיוק הטעות שהמודול מלמד.` },
  { lv: 3, src: "קאש", cards: ["Ad", "Jd"], board: ["3c", "6c", "2d", "As", "2s"], ctx: `קאש. פתחת מ-HJ ל-5.5BB וה-BB שילם. פלופ ${PC("3c 6c 2d")}: ה-BB הימר 5BB (33%) ושילמת. טרן ${PC("As")}: ה-BB הימר <b>33BB</b> (130% מהקופה!) ושילמת. ריבר ${PC("2s")} (קופה 91BB): ה-BB הימר 75BB.`, q: "זוג A עם קיקר J. מה עושים?", opts: [["fold", "פולד"], ["call", "קול"]], right: "call",
    exp: `צריך כ-<b>31%</b>. ה-BB הימר קטן מראש בפלופ ואז הימור-יתר על A: עם A חזק הוא בדרך כלל לא היה מקדים להמר בפלופ. ה-A שלך גם חוסם הרבה ידיים חזקות שלו. הקו הזה מלא בדרואים שהחטיאו: צבע בקלאב, גאטשוטים כמו 75, ובלופים כמו T9. מול הימורים גדולים מאוד עם טווח מקוטב, AJ הוא קול.`, res: `המקצוען שילם וה-BB הראה T9 בהארט (בלוף).` },
];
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
    if (an) rw = Math.max(rw, wIn(DR.RFIA[cat === "EP" && bh >= 6 ? "EP9" : cat] || DR.RFIA.EP, k));
    if (eff <= 15) {
      const st = Math.max(2, Math.round(eff)), ev = S.evShove(i, Math.max(1, Math.min(8, bh)), st, an), diff = ev.ev - ev.fold;
      model = "nash"; extra = { ev, diff, st };
      if (Math.abs(diff) < CLOSE) { w.jam = 0.5; w.fold = 0.5; } else if (diff > 0) w.jam = 1; else w.fold = 1;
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
    w.raise = wIn(T[0], k); w.call = wIn(T[1], k);
    if (cat === "BB" && an && osz <= 2.6) w.call = Math.max(w.call, wIn(DR.BBA[["EP", "HJ"].includes(grp) ? "early" : "late"], k) * (osz <= 2.2 ? 1 : 0.8));
    w.call = Math.min(w.call, 1 - Math.min(1, w.raise));
    if (osz > 3.2) w.call *= Math.max(0.35, 3 / osz);
    w.fold = Math.max(0, 1 - w.raise - w.call);
    opts = [["fold", "פולד"], ["call", cat === "BB" ? "קול (הגנה)" : "קול"], ["raise", "3-bet"]];
  }
  const best = Object.keys(w).sort((x, y) => w[y] - w[x])[0];
  return { c, k, i, pos, cat, eff, an, n, bh, hero, op, ocat, osz, w, best, model, extra, opts };
}
// real tournament postflop spots: hero (heads-up) facing a bet. [hole, board, pot before bet (BB), bet (BB), stack behind (BB), hero pos, villain pos, hero preflop role, villain preflop role, action taken]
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
  const saved = R; R = rng(1 + [...(cc + bs)].reduce((a, ch) => a * 31 + ch.charCodeAt(0), 7)); // same equity every time for the same spot
  const eq = eqVsBettor(hole, board, cut, street, s, 1200); R = saved;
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
function bbW(grp, ante, osz, k) {
  const T = DR.VS["BB:" + grp] || DR.VS["BB:CO"], w = { fold: 0, call: 0, raise: wIn(T[0], k) };
  w.call = wIn(T[1], k);
  if (ante && osz <= 2.6) w.call = Math.max(w.call, wIn(DR.BBA[["EP", "HJ"].includes(grp) ? "early" : "late"], k) * (osz <= 2.2 ? 1 : 0.8));
  if (osz > 3.2) w.call *= Math.max(0.35, 3 / osz);
  w.call = Math.min(w.call, 1 - Math.min(1, w.raise)); w.fold = Math.max(0, 1 - w.raise - w.call);
  return w;
}
// opener vs a 3-bet: same logic as the bots (deepSpot)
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
GYM._real = () => REAL.map(realSpot); GYM._realp = () => REALP.map(realPostSpot); // used by tests / analysis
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

/* ---- combinatorics helpers (level 3) ---- */
const COMBO_CLS = ["AA", "KK", "QQ", "JJ", "TT", "99", "AKo", "AKs", "AQo", "AQs", "KQo", "KQs", "AJs", "KJs", "QJs", "JTs", "AK", "AQ", "KQ"];
function comboDeal(n, used) {
  const u = new Set(used || []), out = [];
  while (out.length < n) { const c = "23456789TJQKA"[ri(0, 12)] + "shdc"[ri(0, 3)]; if (!u.has(c)) { u.add(c); out.push(c); } }
  return out;
}
function comboList(cls) { // every concrete two-card combo of a class like "AKs", "AKo", "AK", "QQ"
  const a = cls[0], b = cls[1], t = cls[2] || "", S4 = "shdc", out = [];
  for (const x of S4) for (const y of S4) {
    if (a === b) { if (x < y) out.push([a + x, b + y]); continue; }
    if (t === "s" && x !== y) continue; if (t === "o" && x === y) continue;
    out.push([a + x, b + y]);
  }
  return out;
}
const comboFull = (cls) => comboList(cls).length;
const comboCount = (cls, dead) => comboList(cls).filter(([x, y]) => !dead.includes(x) && !dead.includes(y)).length;

/* ---- spot generators: each returns {mod, p} (params only, so reviews can be rebuilt) ---- */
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
  bbdef(lv) {
    const grp = pick(["EP", "HJ", "CO", "BTN", "BTN", "SB"]), ante = R() < 0.7 ? 1 : 0, osz = grp === "SB" ? 3 : pick([2, 2, 2.2, 2.5]);
    let best = null, bw = -1;
    for (let t = 0; t < 30; t++) { const k = S.classes[ri(0, 168)], w = bbW(grp, ante, osz, k), mx = Math.max(w.fold, w.call, w.raise); const sc = (mx < 0.9 ? 1 : w.fold > 0.97 ? 0.25 : 0.6) * (0.5 + R()); if (sc > bw) { bw = sc; best = k; } }
    return { mod: "bbdef", p: { grp, ante, osz, k: best } };
  },
  vs3bet(lv) {
    const me = pick(["EP", "HJ", "CO", "BTN"]), ip = R() < 0.5 && me !== "BTN";
    const three = ip ? pick(["HJ", "CO", "BTN"].filter((x) => ["EP", "HJ", "CO", "BTN"].indexOf(x) > ["EP", "HJ", "CO", "BTN"].indexOf(me))) : pick(["SB", "BB"]);
    let best = null, bw = -1;
    for (let t = 0; t < 30; t++) { const k = S.classes[ri(0, 168)]; if (!wIn(DR.RFI[me], k)) continue; const w = v3W(me, three, k), mx = Math.max(w.fold, w.call, w.raise); const sc = (mx < 0.9 ? 1 : 0.6) * (0.5 + R()); if (sc > bw) { bw = sc; best = k; } }
    return { mod: "vs3bet", p: { me, three: three || "BB", k: best || "AQs" } };
  },
  // level 3: guess the frequency of a mixed hand in the range tables
  mix(lv) {
    const spots = [];
    Object.keys(DR.VS).forEach((tk) => { const [a, c] = DR.VS[tk]; Object.keys(a).forEach((k) => { if (a[k] > 0.15 && a[k] < 0.9) spots.push({ t: "vs", tk, k, a: 0 }); }); Object.keys(c).forEach((k) => { if (c[k] > 0.15 && c[k] < 0.9 && !(a[k] > 0)) spots.push({ t: "vs", tk, k, a: 1 }); }); });
    Object.keys(DR.RFI).forEach((pz) => Object.keys(DR.RFI[pz]).forEach((k) => { const w = DR.RFI[pz][k]; if (w > 0.15 && w < 0.9) spots.push({ t: "rfi", tk: pz, k }); }));
    return { mod: "mix", p: pick(spots) };
  },
  // level 3: combinatorics with blockers
  combo(lv) {
    const kind = pick(["count", "count", "ratio"]);
    if (kind === "count") {
      for (let t = 0; t < 40; t++) {
        const board = comboDeal(3), hero = comboDeal(2, board), cls = pick(COMBO_CLS);
        const n = comboCount(cls, board.concat(hero));
        if (n !== comboFull(cls) || R() < 0.2) return { mod: "combo", p: { kind, board, hero, cls } };
      }
    }
    // value : bluff on the river - a small polarized range on a given board
    const board = comboDeal(5);
    return { mod: "combo", p: { kind: "ratio", board, pot: pick([10, 12, 16, 20]), bet: pick([0.5, 0.75, 1]) } };
  },
  real(lv) { return { mod: "real", p: { j: realPick() } }; },
  realp(lv) { return { mod: "realp", p: { j: Math.floor(R() * REALP.length) } }; },
  range(lv) {
    return { mod: "range", p: { behind: pick([1, 2, 3, 5]), ante: 0, st: pick([6, 8, 10, 12, 15]) } };
  },
};

/* ---- build a playable question from params ---- */
function build(sp) {
  const p = sp.p;
  if (sp.mod === "push") {
    const key = S.classes[p.i], cards = sampleCards(key), pos = posName(p.behind, p.behind >= 5 ? 9 : 6);
    const r = S.evShove(p.i, p.behind, p.st, p.ante), right = r.ev > r.fold ? "jam" : "fold";
    return {
      sp, title: "פוש או פולד?",
      ctx: `${p.ante ? "טורניר עם אנטה BB. " : "טורניר בלי אנטה. "}כולם קיפלו אליך ב-<b>${pos}</b>. נשארו <b>${p.behind}</b> שחקנים אחריך. הסטאק האפקטיבי <b>${p.st}BB</b>.`,
      cards, opts: [["jam", "אול-אין"], ["fold", "פולד"]], right,
      explain(choice) {
        const thr = S.pushMax(p.ante, p.behind, p.i), diff = r.ev - r.fold, close = Math.abs(diff) < CLOSE;
        return {
          ok: choice === right || close, loss: choice === right || close ? 0 : Math.abs(diff),
          html: `<p>${key} מ-${pos}: ${thr ? `בטווח הפוש עד <b>${thr}BB</b>` : "<b>לא בטווח הפוש</b> בשום עומק"}. ב-${p.st}BB ${right === "jam" ? "דוחפים" : "מקפלים"}.${close ? " <b>שתי הפעולות כמעט שוות</b>, אז שתיהן נחשבות נכונות." : ""}</p>
                 <p>אול-אין: <b>${bbf(r.ev)}</b>. פולד: <b>${bbf(r.fold)}</b>. ההפרש ${Math.abs(diff).toFixed(2)}BB.</p>
                 <p class="opr-note">מקבלים קול ב-${pct(r.pCall)} מהפעמים, ועם קול יש לך ${pct(r.eqCalled)} אקוויטי. מודל: נאש, chip EV, בלי ICM.</p>
                 <div class="opr-grid">${gridHTML((i) => ({ cls: (S.inPush(p.ante, p.behind, i, p.st) ? "in" : "") + (i === p.i ? " me" : "") }))}</div>`,
        };
      },
    };
  }
  if (sp.mod === "call") {
    const key = S.classes[p.i], cards = sampleCards(key), pos = posName(p.behind, p.behind >= 5 ? 9 : 6);
    const r = S.evCall(p.i, p.behind, p.st, p.ante, p.cb), right = r.ev > r.fold ? "call" : "fold";
    return {
      sp, title: "קול או פולד?",
      ctx: `${p.ante ? "טורניר עם אנטה BB. " : ""}<b>${pos}</b> דוחף אול-אין ראשון לקופה, <b>${p.st}BB</b> אפקטיבי. כולם קיפלו ואתה ב-<b>BB</b>.`,
      cards, opts: [["call", "קול"], ["fold", "פולד"]], right,
      explain(choice) {
        const close = Math.abs(r.ev - r.fold) < CLOSE;
        return {
          ok: choice === right || close, loss: choice === right || close ? 0 : Math.abs(r.ev - r.fold),
          html: `${close ? "<p><b>שתי הפעולות כמעט שוות</b>, אז שתיהן נחשבות נכונות.</p>" : ""}<p>הטווח של ${pos} ב-${p.st}BB לפי נאש: <b>${pct(r.rangePct)}</b> מהידיים. ל-${key} יש מולו <b>${pct(r.eq)}</b>.</p>
                 <p>מחיר הקופה דורש <b>${pct(r.need)}</b>. EV של קול ${bbf(r.ev)} לעומת ${bbf(r.fold)} בפולד.</p>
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
      ctx: p.kind === "bluff" ? `ריבר. בקופה <b>${p.pot}BB</b> ואתה מהמר <b>${p.bet}BB</b> עם טווח מקוטב. איזה אחוז מטווח ההימור יכול להיות בלופים כדי שהיריב יהיה אדיש לקול?` : p.kind === "need" ? `בקופה <b>${p.pot}BB</b>. היריב מהמר <b>${p.bet}BB</b>. כמה אקוויטי צריך כדי ששילום יהיה רווחי?` : `בקופה <b>${p.pot}BB</b>. היריב מהמר <b>${p.bet}BB</b>. באיזה חלק מהטווח צריך להמשיך כדי שבלוף שלו לא ירוויח אוטומטית?`,
      cards: null, opts, right: String(ans),
      explain(choice) {
        return {
          ok: choice === String(ans), loss: 0,
          html: p.kind === "bluff" ? `<p>היריב משלם ${p.bet} כדי לזכות ב-${(p.pot + 2 * p.bet).toFixed(1)}, אז הוא צריך ${pct(need)} כדי לשלם. כשהבלופים הם <b>${pct(need)}</b> מהטווח שלך, הקול שלו לא מרוויח ולא מפסיד.</p><p class="opr-note">זה אותו מספר כמו "כמה אקוויטי צריך" מהצד של המשלם. הימור קטן = מעט בלופים, הימור גדול = יותר בלופים.</p>`
            : p.kind === "need"
            ? `<p>משלמים ${p.bet} כדי לזכות בקופה של ${p.pot} + ${p.bet} + ${p.bet} = ${(p.pot + 2 * p.bet).toFixed(1)}. ${p.bet} חלקי ${(p.pot + 2 * p.bet).toFixed(1)} = <b>${pct(need)}</b>.</p><p class="opr-note">כלל אצבע: הימור חצי קופה דורש 25%, הימור קופה מלאה דורש 33%.</p>`
            : `<p>MDF = קופה חלקי (קופה + הימור) = ${p.pot} / ${(p.pot + p.bet).toFixed(1)} = <b>${pct(mdf)}</b>.</p><p class="opr-note">אם מקפלים יותר מזה, היריב מרוויח בבלוף עם כל שני קלפים.</p>`,
        };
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
        return { ok: choice === String(bi), loss: 0, html: `<p>${ka} מול ${kb}: <b>${pct(e, 1)}</b>.</p><p class="opr-note">${e > 0.75 ? "יד שולטת: אותו קלף גבוה עם קיקר טוב יותר, או זוג גדול מול זוג קטן." : e > 0.6 ? "יתרון ברור, אבל רחוק מבטוח." : e > 0.4 ? "כמעט מטבע: לרוב זוג מול שני קלפים גבוהים." : "את היד הזו כדאי לקפל מול טווח צר."}</p>` };
      },
    };
  }
  if (sp.mod === "realp") {
    const x = realPostSpot(REALP[p.j % REALP.length]);
    const SN = { FLOP: "פלופ", TURN: "טרן", RIVER: "ריבר" }[x.street];
    const RL = { open: "פתח", call: "שילם", "3bet": "עשה " + ISO("3-bet"), "4bet+": "עשה " + ISO("4-bet"), "?": "שיחק" };
    const HE = { fold: "פולד", call: x.bet >= x.stk ? "קול (אול-אין)" : "קול", raise: "רייז" };
    const opts = [["fold", "פולד"], ["call", HE.call]]; if (x.canRaise) opts.push(["raise", "רייז"]);
    const ctx = `<span class="opb info">טורניר · ${SN} · ראש בראש</span> לפני הפלופ ה-${x.vp} ${RL[x.vr] || "שיחק"} ואתה ב-${x.hp}. ` +
      `בקופה <b>${x.pot}BB</b> והיריב מהמר <b>${x.bet}BB</b> (${Math.round(100 * x.bet / Math.max(0.5, x.pot))}% מהקופה). נשארו לך <b>${x.stk}BB</b>.`;
    return {
      sp, title: "פולד, קול או רייז?", ctx, cards: x.hole, board: x.board, opts, right: x.best,
      explain(choice) {
        const mine = x.w[choice] || 0, ok = mine >= 0.25 || choice === x.best;
        const mix = Object.keys(x.w).filter((a) => x.w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(x.w[a] * 100)}%`).join(" · ");
        const pl = { f: "fold", c: "call", r: "raise" }[x.act];
        return {
          ok, loss: 0,
          html: `<p>אקוויטי משוער מול הטווח שמהמר כאן: <b>${pct(x.eq)}</b>. מחיר הקופה דורש <b>${pct(x.need)}</b>${x.street !== "RIVER" ? ` (לפני הריבר יש עוד הנחה קטנה של כ-${Math.round(x.margin * 100)}% בזכות ההמשך)` : ""}. לכן: <b>${mix}</b>.</p>
                 <p>${x.eq >= 0.68 ? "יד חזקה מול הטווח: רייז לוואליו בונה קופה, קול משאיר בפנים את הבלופים שלו." : x.eq >= x.need - x.margin ? "יש מספיק אקוויטי כדי להמשיך במחיר הזה." : "אין מספיק אקוויטי מול הטווח שמהמר כאן. קול כאן מפסיד לאורך זמן."}</p>
                 <p class="opr-note">ביד האמיתית השחקן בחר: <b>${HE[pl] || pl}</b>. הטווח של היריב: ${Math.round(x.cut * 100)}% הידיים הטובות לפי מה שעשה לפני הפלופ, מסונן לפי הידיים שמהמרות על הלוח הזה. זה אומדן, לא פלט של סולבר.</p>`,
        };
      },
    };
  }
  if (sp.mod === "real") {
    const x = realSpot(REAL[p.j % REAL.length]);
    const HE = { fold: "פולד", call: x.op ? "קול" : "לימפ", raise: x.op ? "3-bet" : "רייז", jam: "אול-אין" };
    const ctx = `<span class="opb info">${x.an ? "טורניר עם אנטה" : "טורניר"} · ${x.n} שחקנים</span> אתה ב-<b>${x.pos}</b>, סטאק אפקטיבי <b>${x.eff}BB</b>. ` +
      (x.op ? `<b>${x.op}</b> פותח ל-<b>${x.osz}BB</b> וכולם קיפלו אליך.` : `כולם קיפלו אליך, נשארו <b>${x.bh}</b> שחקנים אחריך.`);
    const right = x.best;
    return {
      sp, title: "מה עושים?", ctx, cards: x.c, opts: x.opts, right,
      explain(choice) {
        const mine = x.w[choice] || 0, ok = mine >= 0.25 || choice === right;
        const mix = Object.keys(x.w).filter((a) => x.w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(x.w[a] * 100)}%`).join(" · ") || "פולד 100%";
        let why = "";
        if (x.model === "nash") { const e = x.extra; why = `<p>ב-${x.eff}BB משחקים פוש/פולד לפי נאש. EV של אול-אין <b>${bbf(e.ev.ev)}</b> מול <b>${bbf(e.ev.fold)}</b> בפולד (מקבלים קול ב-${pct(e.ev.pCall)} מהפעמים).</p>`; }
        else if (x.model === "mid") why = `<p>בטווח 15-25BB פותחים במינימום עם הידיים החזקות ובידיים שמשחקות טוב, ודוחפים ידיים שלא אוהבות לקבל 3-bet (זוגות בינוניים, אסים חלשים).</p>`;
        else if (x.model === "deep") why = `<p>לפי טבלת הפתיחה מ-${x.pos}${x.an ? " עם אנטה (קופה גדולה יותר, פותחים רחב יותר)" : ""}. בטורנירים פותחים לרוב ל-2BB עד עומק 60BB.</p>`;
        else why = `<p>מול פתיחה מ-${x.op}: ${x.cat === "BB" ? (x.an && x.osz <= 2.6 ? `ב-BB עם אנטה מול פתיחה ל-${x.osz}BB אתה משלם ${(x.osz - 1).toFixed(1)}BB כדי לזכות בקופה של כ-${(x.osz * 2 + 1.5).toFixed(1)}BB, צריך רק כ-${Math.round(100 * (x.osz - 1) / (x.osz * 2 + 1.5))}% אקוויטי. לכן מגינים רחב מאוד.` : "ב-BB כבר שמת 1BB, אז המחיר זול ומגינים רחב.") : x.cat === "SB" ? "מה-SB תשחק בלי עמדה מול הפותח וגם ה-BB עוד אחריך, אז מעדיפים 3-bet או פולד ומעט קול." : "יש לך עמדה על הפותח: קול עם ידיים שמשחקות טוב אחרי הפלופ, 3-bet עם החזקות ועם חלק מהאסים החלשים בצבע."}${["EP", "HJ"].includes(x.ocat) ? " פותח מעמדה מוקדמת = טווח חזק, אז נזהרים עם ידיים שנשלטות (כמו AJo, KQo)." : ""}</p>`;
        const pl = { f: "fold", c: "call", r: "raise", j: "jam" }[x.hero];
        return {
          ok, loss: 0,
          html: `<p>${x.k} מ-${x.pos}. לפי המודל: <b>${mix}</b>.${!ok ? ` הפעולה המועדפת: <b>${HE[right]}</b>.` : mine < 0.95 && mine > 0 ? " זו אסטרטגיה מעורבת, והבחירה שלך חלק ממנה." : ""}</p>${why}
                 <p class="opr-note">ביד האמיתית השחקן בחר: <b>${HE[pl] || pl}</b>. מקור: ידיים אמיתיות מטורנירים, בלי שמות. המודל: נאש עד 25BB, טבלאות טווחים מעל 25BB (קירוב).</p>`,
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
        return { ok, loss: 0, html: `<p>${ok && choice !== h.right ? `גם זו בחירה טובה. הבחירה המועדפת: <b>${lab[h.right]}</b>.` : !ok ? `הבחירה המועדפת: <b>${lab[h.right]}</b>${h.ok ? ` (גם ${h.ok.map((x) => lab[x]).join(", ")} בסדר)` : ""}.` : ""}</p><p>${h.exp}</p><p class="opr-note"><b>מה קרה ביד:</b> ${h.res}</p>` };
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
          : `יש לך <b>${pct(x.all)}</b> מול כל הטווח, אבל רק <b>${pct(x.call)}</b> מול הידיים שימשיכו. הימור מקפל ידיים חלשות ומקבל קול מחזקות. יד בינונית עושה צ'ק ומגיעה לשואודאון.`;
        return { ok: choice === x.right, loss: 0, html: `<p>${why}</p><p class="opr-note">הכלל: מהמרים עם ידיים שמרוויחות מקול (ואליו) ועם ידיים שלא מנצחות בלי הימור (בלוף). ידיים באמצע עושות צ'ק. האחוזים הם אומדן מסימולציה מול טווח הגנה של ה-BB.</p>` };
      },
    };
  }
  if (sp.mod === "bbdef") {
    const w = bbW(p.grp, p.ante, p.osz, p.k), best = Object.keys(w).sort((a, b) => w[b] - w[a])[0];
    const HE = { fold: "פולד", call: "קול", raise: "3-bet" }, pot = p.osz + 1.5 + (p.ante ? 1 : 0), need = (p.osz - 1) / (pot + p.osz - 1);
    return {
      sp, title: "מגנים מה-BB?", cards: sampleCards(p.k), right: best, opts: [["fold", "פולד"], ["call", "קול"], ["raise", "3-bet"]],
      ctx: `${p.ante ? "טורניר עם אנטה. " : "בלי אנטה. "}<b>${p.grp === "EP" ? "עמדה מוקדמת" : p.grp}</b> פותח ל-<b>${p.osz}BB</b>, כולם קיפלו ואתה ב-<b>BB</b>, עומק 40BB ומעלה.`,
      explain(choice) {
        const mine = w[choice] || 0, ok = mine >= 0.25 || choice === best;
        const mix = Object.keys(w).filter((a) => w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(w[a] * 100)}%`).join(" · ");
        return { ok, loss: 0, html: `<p>${p.k} מול פתיחה מ-${p.grp}: <b>${mix}</b>.</p><p>כדי לשלם אתה משקיע ${(p.osz - 1).toFixed(1)}BB בקופה של ${(pot + p.osz - 1).toFixed(1)}BB, צריך רק כ-<b>${Math.round(need * 100)}%</b> אקוויטי.${p.ante && p.osz <= 2.2 ? " עם אנטה ופתיחה קטנה זה מחיר מצוין, ולכן ה-BB מגן רחב מאוד." : ""}${["EP", "HJ"].includes(p.grp) ? " מול עמדה מוקדמת הטווח שלו חזק, אז מגנים צר יותר." : ""}</p><p class="opr-note">3-bet: ידיים חזקות, ובלופים עם בלוקרים (כמו A5s). טבלאות הטווחים הן קירוב, לא פלט של סולבר.</p>` };
      },
    };
  }
  if (sp.mod === "vs3bet") {
    const w = v3W(p.me, p.three, p.k), best = Object.keys(w).filter((a) => ["fold", "call", "raise"].includes(a)).sort((a, b) => w[b] - w[a])[0];
    const HE = { fold: "פולד", call: "קול", raise: "4-bet" }, ip = ["SB", "BB"].includes(p.three);
    return {
      sp, title: "מה עושים מול 3-bet?", cards: sampleCards(p.k), right: best, opts: [["fold", "פולד"], ["call", "קול"], ["raise", "4-bet"]],
      ctx: `עומק 100BB. פתחת מ-<b>${p.me === "EP" ? "עמדה מוקדמת" : p.me}</b> ל-2.5BB, ו-<b>${p.three}</b> עשה ${ISO("3-bet")}. כולם קיפלו אליך${ip ? " - תשחק אחרי הפלופ בעמדה" : " - תשחק אחרי הפלופ בלי עמדה"}.`,
      explain(choice) {
        const mine = w[choice] || 0, ok = mine >= 0.25 || choice === best;
        const mix = ["fold", "call", "raise"].filter((a) => w[a] > 0.02).map((a) => `${HE[a]} ${Math.round(w[a] * 100)}%`).join(" · ");
        return { ok, loss: 0, html: `<p>${p.k}: <b>${mix}</b>${w.bluff > 0.05 ? ` (ה-4-bet כאן הוא בלוף עם בלוקר)` : ""}.</p><p>${ip ? "בעמדה אפשר לשלם רחב יותר: ידיים סוטד וזוגות מממשים טוב את האקוויטי." : "בלי עמדה קשה לממש אקוויטי, אז משלמים צר ומעדיפים 4-bet או פולד."}${["SB", "BB", "BTN"].includes(p.three) ? " 3-bet מהבליינדים או מה-BTN רחב יותר, אז מגנים יותר." : ""}</p><p class="opr-note">טבלאות הטווחים הן קירוב, לא פלט של סולבר.</p>` };
      },
    };
  }
  if (sp.mod === "mix") {
    const W = p.t === "rfi" ? DR.RFI[p.tk][p.k] : DR.VS[p.tk][p.a][p.k];
    const buckets = [[0, 0.3, "פחות מ-30%"], [0.3, 0.5, "30%-50%"], [0.5, 0.7, "50%-70%"], [0.7, 1.01, "יותר מ-70%"]];
    const bi = buckets.findIndex((b) => W >= b[0] && W < b[1]);
    const [me, op] = p.t === "vs" ? p.tk.split(":") : [p.tk, ""];
    const PN = { EP: "עמדה מוקדמת", EP9: "UTG בשולחן מלא", HJ: "HJ", CO: "CO", BTN: "BTN", SB: "SB", BB: "BB", IP: "עמדה אחרי הפותח" };
    const act = p.t === "rfi" ? "פותח ברייז" : p.a === 0 ? "עושה " + ISO("3-bet") : "משלם";
    return {
      sp, title: "באיזו תדירות?", cards: sampleCards(p.k), opts: buckets.map((b, k) => [String(k), b[2]]), right: String(bi),
      ctx: p.t === "rfi" ? `כולם קיפלו אליך ב-<b>${PN[me] || me}</b>, עומק 100BB. באיזה אחוז מהפעמים הטבלה <b>${act}</b> עם <b>${p.k}</b>?` : `<b>${op}</b> פותח ואתה ב-<b>${PN[me] || me}</b>, עומק 100BB. באיזה אחוז מהפעמים הטבלה <b>${act}</b> עם <b>${p.k}</b>?`,
      explain(choice) {
        return { ok: choice === String(bi), loss: 0, html: `<p>${p.k}: <b>${Math.round(W * 100)}%</b> ${act}.</p><p class="opr-note">ידיים בגבול הטווח משוחקות באסטרטגיה מעורבת: לפעמים כך ולפעמים אחרת, כדי שהיריב לא יוכל לנצל אותך. ידיים עם בלוקרים טובים (אס או מלך) או עם יכולת לשחק אחרי הפלופ (סוטד, מחוברות) הן המועמדות הטבעיות. הטבלאות הן קירוב, לא פלט של סולבר.</p>` };
      },
    };
  }
  if (sp.mod === "combo") {
    const cardsTxt = (arr) => arr.map((c) => (c[0] === "T" ? "10" : c[0]) + SUIT_CH[c[1]]).join(" ");
    if (p.kind === "count") {
      const full = comboFull(p.cls), n = comboCount(p.cls, p.board.concat(p.hero));
      const set = new Set([n]); [n - 1, n + 1, n - 2, n + 2, n - 3, n + 3, full].filter((x) => x >= 0 && x <= 16).forEach((x) => { if (set.size < 4) set.add(x); });
      const nm = p.cls.length === 2 && p.cls[0] !== p.cls[1] ? p.cls + " (סוטד ואופסוט)" : p.cls;
      return {
        sp, title: "כמה קומבינציות?", cards: p.hero, board: p.board, opts: [...set].sort((a, b) => a - b).map((x) => [String(x), String(x)]), right: String(n),
        ctx: `אתה מחזיק את הקלפים שלך, ובלוח 3 קלפים. כמה קומבינציות של <b>${ISO(nm)}</b> יכולות להיות ליריב?`,
        explain(choice) {
          return { ok: choice === String(n), loss: 0, html: `<p>בלי בלוקרים יש ל-${ISO(p.cls)} <b>${full}</b> קומבינציות. אחרי הקלפים שרואים (שלך ושל הלוח) נשארו <b>${n}</b>.</p><p class="opr-note">זוג: 6 קומבינציות (כל קלף שרואים מאותה דרגה מוריד ל-3, ושניים ל-1). סוטד: 4. אופסוט: 12. כל קלף שרואים מוריד קומבינציות, וזה בדיוק מה שהופך בלוקרים לחשובים בבלוף ובקול.</p>` };
        },
      };
    }
    // ratio: optimal bluff share for a polarized river bet
    const bet = Math.round(p.pot * p.bet), share = bet / (p.pot + 2 * bet), ans = Math.round(share * 100);
    const value = 12, bl = Math.round(value * share / (1 - share));
    const set = new Set([ans]); [ans - 10, ans + 10, ans - 17, ans + 17, ans + 25].filter((x) => x > 3 && x < 70).forEach((x) => { if (set.size < 4) set.add(x); });
    return {
      sp, title: "כמה בלופים בטווח?", cards: null, board: p.board, opts: [...set].sort((a, b) => a - b).map((x) => [String(x), x + "%"]), right: String(ans),
      ctx: `ריבר. בקופה <b>${p.pot}BB</b> ואתה מהמר <b>${bet}BB</b> עם טווח מקוטב (ידיים חזקות ובלופים). איזה חלק מטווח ההימור צריך להיות בלופים כדי שהיריב יהיה אדיש בין קול לפולד?`,
      explain(choice) {
        return { ok: choice === String(ans), loss: 0, html: `<p>היריב משלם ${bet} כדי לזכות ב-${p.pot + 2 * bet}, אז הוא צריך ${ans}% כדי לשלם. כשהבלופים הם בדיוק <b>${ans}%</b> מהטווח, הקול שלו לא מרוויח ולא מפסיד.</p><p>לדוגמה: עם ${value} קומבינציות של ואליו, מוסיפים בערך <b>${bl}</b> קומבינציות של בלוף.</p><p class="opr-note">הימור קטן = מעט בלופים. הימור בגודל הקופה = שליש בלופים. אוברבט = יותר בלופים. בוחרים בלופים עם בלוקרים לידיים שהיריב משלם איתן.</p>` };
      },
    };
  }
  if (sp.mod === "range") {
    const pos = posName(p.behind, 6);
    return { sp, title: "צבע את טווח הפוש", ctx: `<b>${pos}</b>, ${p.st}BB, כולם קיפלו אליך. סמן את כל הידיים שדוחפים לפי נאש (בלי אנטה).`, range: true, right: null };
  }
}

/* ---- gym UI ---- */
const RUN = { list: [], k: 0, res: [], answered: false, cur: null, seed: 0 };
function lvlName(l) { return l === 1 ? "בסיסי" : l === 3 ? "טופ" : "מתקדם"; }
/* ---- learning path per level (units unlock in order: 80% to pass) ---- */
const PATH = {
  1: [
    { id: "b1", he: "מחיר קופה", desc: "כמה אקוויטי צריך כדי לשלם", mods: [["odds", 10]] },
    { id: "b2", he: "פוש/פולד", desc: "אול-אין או פולד בסטאק קצר", mods: [["push", 10]] },
    { id: "b3", he: "קול מול אול-אין", desc: "מתי משלמים פוש", mods: [["call", 10]] },
    { id: "b4", he: "למה מהמרים", desc: "ואליו, בלוף או צ'ק", mods: [["whybet", 10]] },
    { id: "b5", he: "פתיחה מכל עמדה", desc: "החלטות פריפלופ מידיים אמיתיות", mods: [["real", 10]] },
    { id: "b6", he: "מבחן רמת בסיס", desc: "15 תרגילים מכל הנושאים", mods: [["odds", 3], ["push", 3], ["call", 3], ["whybet", 3], ["real", 3]], exam: true },
  ],
  2: [
    { id: "a1", he: "הגנה מה-BB", desc: "פולד, קול או 3-bet מול פתיחה", mods: [["bbdef", 10]] },
    { id: "a2", he: "מול 3-bet", desc: "פולד, קול או 4-bet", mods: [["vs3bet", 10]] },
    { id: "a3", he: "MDF ומחיר קופה", desc: "כמה להגן מול הימור", mods: [["odds", 10]] },
    { id: "a4", he: "למה מהמרים - מתקדם", desc: "ידיים בינוניות וצ'ק", mods: [["whybet", 10]] },
    { id: "a5", he: "אחרי הפלופ מידיים אמיתיות", desc: "פולד, קול או רייז מול הימור", mods: [["realp", 10]] },
    { id: "a7", he: "ידיים של מקצוענים", desc: "החלטות מפתח מידיים אמיתיות", mods: [["pro", 8]] },
    { id: "a6", he: "מבחן רמה מתקדמת", desc: "15 תרגילים מכל הנושאים", mods: [["bbdef", 3], ["vs3bet", 3], ["odds", 2], ["realp", 2], ["real", 2], ["pro", 3]], exam: true },
  ],
  3: [
    { id: "t1", he: "תדירויות של סולבר", desc: "אסטרטגיות מעורבות", mods: [["mix", 10]] },
    { id: "t2", he: "קומבינטוריקה", desc: "בלוקרים ויחס ואליו-בלוף", mods: [["combo", 10]] },
    { id: "t3", he: "פוש/פולד מלא", desc: "כל העומקים עד 25BB", mods: [["push", 10]] },
    { id: "t4", he: "מול 3-bet ו-4-bet בלופים", desc: "מתי 4-bet ועם מה", mods: [["vs3bet", 10]] },
    { id: "t5", he: "פוסטפלופ אמיתי", desc: "החלטות קשות מול הימור", mods: [["realp", 10]] },
    { id: "t7", he: "ידיים של מקצוענים - טופ", desc: "ריברים קשים, ואליו דק ו-bluff catching", mods: [["pro", 8]] },
    { id: "t6", he: "מבחן רמת טופ", desc: "15 תרגילים מכל הנושאים", mods: [["mix", 3], ["combo", 3], ["push", 2], ["vs3bet", 2], ["realp", 2], ["pro", 3]], exam: true },
  ],
};
const PASS = 0.8;
function unitOf(id) { for (const l of [1, 2, 3]) { const u = PATH[l].find((x) => x.id === id); if (u) return { u, l }; } return null; }
function unitOpen(l, i) { if (i === 0) return true; const prev = PATH[l][i - 1]; return ((GYM.state.units || {})[prev.id] || 0) >= PASS; }

/* ---- subscription access: tier 1 = basic, 2 = advanced, 3 = top. A tier opens its level and the ones below it.
   Until subscriptions go live everything is open (tier 3). Later the server sets window.OUTPLAY_TIER per user. ---- */
const ACCESS = { tier: 3 };
OPRO.setTier = (t) => { ACCESS.tier = Math.max(1, Math.min(3, +t || 1)); try { GYM.render(); } catch (e) {} };
const canLevel = (l) => l <= ACCESS.tier;
OPRO.canLevel = canLevel;
try { if (window.OUTPLAY_TIER) ACCESS.tier = +window.OUTPLAY_TIER; } catch (e) {}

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
GYM.render = function () {
  const root = document.getElementById("gymRoot"); if (!root) return;
  if (!canLevel(GYM.state.level)) GYM.state.level = ACCESS.tier; // a subscription below the saved level
  const st = GYM.state, d = st.days[today()] || { n: 0, ok: 0 }, due = GYM.dueReviews().length;
  const car = LS.get("op_leaks", newProfile()), leaks = OPRO.leaks(car);
  const goalPct = Math.min(100, Math.round((d.n / st.goal) * 100));
  root.innerHTML = `
  <div class="gym-top">
    <div class="gym-goal"><div class="gym-ring" style="--p:${goalPct}"><b>${d.n}</b><span>/${st.goal}</span></div><div><b>היעד היומי</b><span>${goalPct >= 100 ? "הושלם. כל הכבוד." : `עוד ${st.goal - d.n} תרגילים להיום`}</span></div></div>
    <div class="gym-kpi"><b>${st.streak || 0}</b><span>ימים ברצף</span></div>
    <div class="gym-kpi"><b>${st.xp || 0}</b><span>נקודות</span></div>
    <div class="gym-lv"><span>רמה</span><div class="gym-seg">${[1, 2, 3].map((l) => `<button type="button" class="${st.level === l ? "active" : ""}${canLevel(l) ? "" : " locked"}" onclick="OPRO.gym.setLevel(${l})">${canLevel(l) ? "" : "🔒 "}${lvlName(l)}</button>`).join("")}</div></div>
  </div>
  <div class="gym-cta">
    <button type="button" class="btn gold" onclick="OPRO.gym.start()">התחל אימון יומי (15 תרגילים)</button>
    ${due ? `<button type="button" class="btn" onclick="OPRO.gym.start('review')">חזרה על טעויות (${due})</button>` : ""}
    <button type="button" class="btn ghost" onclick="OPRO.gym.challenge()">אתגר לתלמיד (קישור)</button>
  </div>
  ${pathHTML(st.level)}
  <div class="opc-t gym-sec">כל המודולים ברמה ${lvlName(st.level)}</div>
  <div class="gym-mods">${Object.keys(MODS).filter((m) => MODS[m].lv.includes(st.level)).map((m) => { const s = modStats(m); return `<button type="button" class="gym-mod" onclick="OPRO.gym.start('${m}')"><div class="gym-ic">${MODS[m].icon}</div><b>${MODS[m].he}</b><span>${MODS[m].desc}</span><em>${s.n ? `${pct(s.ok / s.n)} הצלחה · ${s.n} תרגילים` : "עוד לא התחלת"}</em></button>`; }).join("")}</div>
  <div class="gym-leaks"><div class="opc-t">הדליפות שלך מהמשחק מול הבוטים</div>${leaks.length ? leaks.map((l) => `<div class="opc-leak"><b>${esc(l.he)}</b> (${pct(l.rate)} מ-${l.n} פעמים). ${esc(l.fix)}</div>`).join("") : `<div class="opc-empty">${car.hands ? `שיחקת ${car.hands} ידיים מול הבוטים ולא נמצאה דליפה מובהקת.` : "שחק מול הבוטים במצב מקצוען, והמערכת תזהה כאן את הדפוסים שעולים לך כסף."}</div>`}</div>
  <div class="gym-foot">התשובות בפוש/פולד ובקול מול אול-אין מחושבות מטבלאות נאש שנבנו אצלנו (chip EV, בלי ICM). האקוויטי מחושב מסימולציה של כל יד מול כל יד. "ידיים מטורנירים אמיתיים" לקוחות מידיים ששוחקו בפועל, בלי שמות.</div>`;
};
GYM.setLevel = (l) => {
  if (!canLevel(l)) { say(`רמת ${lvlName(l)} פתוחה במנוי ${lvlName(l)}.`); return; }
  GYM.state.level = l; GYM.save(); GYM.render();
};
GYM.start = function (what, seed) {
  RUN.seed = seed || ((Math.random() * 1e9) | 0); R = rng(RUN.seed);
  const lv = GYM.state.level, list = [];
  if (what === "review") GYM.dueReviews().slice(0, 15).forEach((r) => list.push({ mod: r.mod, p: r.p, rid: r.id }));
  else if (what && what.startsWith("unit:")) { const f = unitOf(what.slice(5)); if (f) f.u.mods.forEach(([m, n]) => { for (let k = 0; k < n; k++) list.push(GEN[m](f.l)); }); if (f && f.u.exam) for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } }
  else if (what && MODS[what]) for (let k = 0; k < (what === "range" ? 3 : 10); k++) list.push(GEN[what](lv));
  else {
    GYM.dueReviews().slice(0, 4).forEach((r) => list.push({ mod: r.mod, p: r.p, rid: r.id }));
    const mix = lv === 1 ? ["push", "push", "call", "odds", "equity", "real", "real", "whybet", "whybet", "pro"] : lv === 3 ? ["push", "call", "odds", "mix", "mix", "combo", "combo", "vs3bet", "realp", "realp", "pro", "pro"] : ["push", "call", "odds", "bbdef", "bbdef", "vs3bet", "vs3bet", "real", "realp", "whybet", "pro", "pro"];
    while (list.length < 15) list.push(GEN[pick(mix)](lv));
  }
  R = Math.random;
  RUN.list = list; RUN.k = 0; RUN.res = []; RUN.what = what || "daily";
  show();
};
function show() {
  const root = document.getElementById("gymRoot"); if (!root) return;
  if (RUN.k >= RUN.list.length) return finish();
  const sp = RUN.list[RUN.k], Q = build(sp); RUN.cur = Q; RUN.answered = false;
  const prog = `<div class="gym-prog"><div style="width:${(RUN.k / RUN.list.length) * 100}%"></div></div>`;
  if (Q.range) { return showRange(root, Q, prog); }
  root.innerHTML = `${prog}<div class="gym-q">
    <div class="gym-qh"><span class="opb ${sp.rid ? "warn" : "info"}">${sp.rid ? "חזרה" : MODS[sp.mod].he}</span><span class="gym-n">${RUN.k + 1}/${RUN.list.length}</span><button type="button" class="opm-x" onclick="OPRO.gym.quit()">✕</button></div>
    <h3>${Q.title}</h3><p class="gym-ctx">${Q.ctx}</p>
    ${Q.cards || Q.board ? `<div class="gym-cards ltr">${(Q.cards || []).map(cardHTML).join("")}${Q.vs ? `<span class="gym-vs">מול</span>${Q.vs.map(cardHTML).join("")}` : ""}${Q.board ? `<span class="gym-vs">לוח</span><span class="gym-board">${Q.board.map(cardHTML).join("")}</span>` : ""}</div>` : ""}
    <div class="gym-opts">${Q.opts.map(([k, l]) => `<button type="button" class="gym-opt" data-k="${esc(k)}" onclick="OPRO.gym.answer(this.dataset.k)">${esc(l)}</button>`).join("")}</div>
    <div id="gymFb"></div></div>`;
}
GYM._why = (sd) => whySpot(sd);
GYM._right = () => (RUN.cur ? RUN.cur.right : null); // used by tests
GYM.answer = function (k) {
  if (RUN.answered) return; RUN.answered = true;
  const Q = RUN.cur, ex = Q.explain(k);
  document.querySelectorAll(".gym-opt").forEach((b) => { b.disabled = true; if (b.dataset.k === Q.right || (ex.ok && b.dataset.k === k)) b.classList.add("right"); else if (b.dataset.k === k) b.classList.add("wrong"); });
  record(Q.sp, ex.ok, ex.loss);
  document.getElementById("gymFb").innerHTML = `<div class="gym-fb ${ex.ok ? "ok" : "bad"}"><b>${ex.ok ? "נכון" : "לא נכון"}${ex.loss ? ` · ${ex.loss.toFixed(2)}BB` : ""}</b>${ex.html}</div><div class="gym-next"><button type="button" class="btn gold" onclick="OPRO.gym.next()">${RUN.k + 1 < RUN.list.length ? "הבא" : "לסיכום"}</button></div>`;
  const fb = document.getElementById("gymFb"); if (fb && fb.scrollIntoView) fb.scrollIntoView({ block: "nearest", behavior: "smooth" });
};
function record(sp, ok, loss) {
  const st = GYM.state, d = today();
  st.days[d] = st.days[d] || { n: 0, ok: 0 }; st.days[d].n++; if (ok) st.days[d].ok++;
  const m = (st.mods[sp.mod] = st.mods[sp.mod] || { n: 0, ok: 0, loss: 0 }); m.n++; if (ok) m.ok++; m.loss += loss || 0;
  st.xp = (st.xp || 0) + (ok ? 10 : 2);
  if (st.lastDay !== d) { const y = new Date(Date.now() - 86400000).toISOString().slice(0, 10); st.streak = st.lastDay === y ? (st.streak || 0) + 1 : 1; st.lastDay = d; }
  // spaced repetition
  const id = sp.mod + ":" + JSON.stringify(sp.p);
  const r = st.review.find((x) => x.id === (sp.rid || id));
  const gaps = [0, 1, 3, 7, 21];
  if (r) { if (ok) { r.box++; if (r.box >= gaps.length) st.review.splice(st.review.indexOf(r), 1); else r.due = Date.now() + gaps[r.box] * 86400000; } else { r.box = 0; r.due = Date.now() + 600000; } }
  else if (!ok && sp.mod !== "range") st.review.push({ id, mod: sp.mod, p: sp.p, box: 0, due: Date.now() + 600000, src: "gym" });
  if (st.review.length > 200) st.review.shift();
  RUN.res.push({ mod: sp.mod, ok, loss: loss || 0 });
  GYM.save();
}
GYM.next = () => { RUN.k++; show(); };
GYM.quit = () => { RUN.list = []; GYM.render(); };
function finish() {
  const root = document.getElementById("gymRoot"); if (!root) return;
  const n = RUN.res.length, ok = RUN.res.filter((r) => r.ok).length, loss = RUN.res.reduce((a, r) => a + r.loss, 0);
  let unitMsg = "";
  if (RUN.what && RUN.what.startsWith("unit:") && n) {
    const id = RUN.what.slice(5), sc = ok / n, st = GYM.state; st.units = st.units || {};
    const was = st.units[id] || 0; st.units[id] = Math.max(was, sc); GYM.save();
    const f = unitOf(id), nxt = f && PATH[f.l][PATH[f.l].findIndex((u) => u.id === id) + 1];
    unitMsg = sc >= PASS ? `<p class="gym-unit-msg ok">עברת את היחידה "${f.u.he}".${nxt && was < PASS ? ` נפתחה היחידה הבאה: "${nxt.he}".` : ""}${f.u.exam && was < PASS ? " סיימת את המסלול של הרמה הזו." : ""}</p>` : `<p class="gym-unit-msg">כדי לעבור צריך 80%. נסה שוב, והתרגילים שטעית בהם יחזרו אליך.</p>`;
  }
  const by = {}; RUN.res.forEach((r) => { by[r.mod] = by[r.mod] || { n: 0, ok: 0 }; by[r.mod].n++; if (r.ok) by[r.mod].ok++; });
  root.innerHTML = `<div class="gym-q gym-end"><h3>סיכום האימון</h3>
    <div class="opc-sum"><div><b>${n ? pct(ok / n) : "0%"}</b><span>הצלחה</span></div><div><b>${ok}/${n}</b><span>תשובות נכונות</span></div><div><b>${loss.toFixed(1)}</b><span>BB שהפסדת בטעויות</span></div></div>
    ${unitMsg}${Object.keys(by).map((m) => `<div class="gym-row"><span>${MODS[m].he}</span><b>${by[m].ok}/${by[m].n}</b></div>`).join("")}
    <p class="opr-note">${n - ok ? `${n - ok} תרגילים שטעית בהם נכנסו לחזרה. הם יחזרו בעוד 10 דקות, ואחר כך במרווחים הולכים וגדלים.` : "אין טעויות. כל הכבוד."}</p>
    <div class="gym-cta"><button type="button" class="btn gold" onclick="OPRO.gym.start()">עוד אימון</button><button type="button" class="btn ghost" onclick="OPRO.gym.shareResult(${ok},${n})">שתף תוצאה</button><button type="button" class="btn ghost" onclick="OPRO.gym.render()">חזרה</button></div></div>`;
}
GYM.shareResult = (ok, n) => {
  const t = `OUTPLAY - אימון ${lvlName(GYM.state.level)}: ${ok}/${n} נכונות${RUN.seed && RUN.what === "challenge" ? ` (אתגר ${RUN.seed})` : ""}`;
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
   ${gridHTML(() => ({}), { paint: true, id: "gymPaint" })}<div class="gym-next"><span id="gymPct" class="gym-pct">0% מהידיים</span><button type="button" class="btn gold" id="gymRangeGo">בדוק</button></div><div id="gymFb"></div></div>`;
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
    const ok = score >= 0.85;
    record(Q.sp, ok, 0);
    document.getElementById("gymFb").innerHTML = `<div class="gym-fb ${ok ? "ok" : "bad"}"><b>דיוק ${pct(score)}</b><p>הטווח הנכון: ${pct(tot / 1326)} מהידיים. <span class="lg hit">ירוק</span> נכון, <span class="lg miss">כתום</span> חסר, <span class="lg extra">אדום</span> מיותר.</p></div><div class="gym-next"><button type="button" class="btn gold" onclick="OPRO.gym.next()">${RUN.k + 1 < RUN.list.length ? "הבא" : "לסיכום"}</button></div>`;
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
    try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) {}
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
OPRO.star = () => {
  if (!recOn() || !G) return;
  REC.stars.add(G.hand);
  // recording started in the middle of this hand: open a mark for it so the star is not lost
  try { if (screenRec.cur == null && G.street !== "SHOWDOWN") screenRec.cur = Math.max(0, (Date.now() - screenRec.t0) / 1000 - 15); } catch (e) {}
  // hand already finished: patch its mark directly
  try { const m = (screenRec.marks || []).find((x) => x.h === G.hand); if (m) m.star = true; } catch (e) {}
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
document.addEventListener("visibilitychange", () => { try { if (!document.hidden && G && !G.ended && "wakeLock" in navigator) navigator.wakeLock.request("screen").catch(() => {}); } catch (e) {} });
function starAfterHand(hadMistake) {
  if (!recOn() || !G) return;
  if (hadMistake) REC.stars.add(G.hand); // teaching moments go into the highlights
  try { (screenRec.marks || []).forEach((m) => { if (REC.stars.has(m.h)) m.star = true; }); } catch (e) {}
}

/* ---- boot ---- */
function boot() {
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
