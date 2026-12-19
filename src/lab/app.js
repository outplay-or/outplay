/* =====================================================================
   OUTPLAY - the new practice lab (/lab): home, sign-in, drill links, the table screen, grading and progress.
   Built into lab.html by tools/build-index.js, after the engines taken from src/pro.js (@engine blocks):
   S (Nash push/fold + equity), DR (range tables), LIVE (live MTT opening), RS (re-steal), BBD (BB defence).
   ===================================================================== */
const $ = (id) => document.getElementById(id);
const APP = $("app");
const POS9 = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO", "BTN", "SB", "BB"], POS6 = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
const GRADE_HE = { best: "הכי טוב", good: "טוב", inacc: "אי-דיוק", mistake: "טעות", blunder: "טעות חמורה" };
const PTS = { best: 100, good: 90, inacc: 65, mistake: 30, blunder: 0 };
const LV_HE = { 1: "בסיס", 2: "מתקדמים", 3: "טופ" };
const L = (t) => `<span class="ltr">${t}</span>`;
const nf = (x) => (Math.round(x * 10) / 10).toString();
const bbTxt = (x) => L(nf(x) + "BB");
const bbTxt2 = (x) => L(x.toFixed(2) + "BB");
const evTxt = (x) => L((x >= 0 ? "+" : "") + x.toFixed(2) + "BB");
let ME = null, CFG = {};

/* ---------- small helpers ---------- */
function mulberry(a) { return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = (r, a) => a[Math.floor(r() * a.length)];
const ri = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
async function api(path, body) {
  try {
    const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" } : { credentials: "same-origin" });
    const d = await r.json().catch(() => ({})); d._status = r.status; return d;
  } catch (e) { return { ok: false, error: "אין חיבור לשרת" }; }
}
function toast(m) { const t = document.createElement("div"); t.className = "toast"; t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }
// two concrete cards for a hand class, the same every time for the same spot
function cardsOf(key, r) {
  const ss = "shdc", a = key[0], b = key[1], s1 = ss[Math.floor(r() * 4)];
  if (key.length === 3 && key[2] === "s") return [a + s1, b + s1];
  let s2; do s2 = ss[Math.floor(r() * 4)]; while (s2 === s1); return [a + s1, b + s2];
}
const SUIT = { s: "♠", h: "♥", d: "♦", c: "♣" };
const cardHTML = (c) => `<div class="cd ${c[1] === "h" ? "red" : c[1] === "d" ? "dia" : c[1] === "c" ? "clb" : ""}"><span class="r">${c[0] === "T" ? "10" : c[0]}</span><span class="s">${SUIT[c[1]]}</span></div>`;
const logo = () => `<svg class="lg" viewBox="0 0 370 100" xmlns="http://www.w3.org/2000/svg" style="direction:ltr" role="img" aria-label="OUTPLAY"><g><circle cx="50" cy="50" r="48" fill="#17B84C"/><circle cx="50" cy="50" r="41" fill="none" stroke="#FFFFFF" stroke-width="14" stroke-dasharray="16.1 16.1" transform="rotate(-11 50 50)"/><circle cx="50" cy="50" r="41" fill="none" stroke="#0A0D0C" stroke-width="14" stroke-dasharray="3 29.2" stroke-dashoffset="-6.5" transform="rotate(-11 50 50)" opacity=".85"/><circle cx="50" cy="50" r="31" fill="#0A0D0C" stroke="#FFFFFF" stroke-width="3"/><path fill="#FFFFFF" d="M50 30C50 30 34 44 34 54c0 6 4.5 10 9.5 10 2.5 0 4.5-1 5.5-2.5-.4 4-2.5 7.5-6 9.5h14c-3.5-2-5.6-5.5-6-9.5 1 1.5 3 2.5 5.5 2.5C61.5 64 66 60 66 54 66 44 50 30 50 30Z"/></g><text direction="ltr" x="104" y="68" font-family="Montserrat,Heebo,sans-serif" font-weight="900" font-style="italic" font-size="62" letter-spacing="-1.2" fill="#F3F6F4">UT<tspan fill="#22D160">PLAY</tspan></text><text direction="ltr" x="108" y="94" font-family="Montserrat,Heebo,sans-serif" font-weight="700" font-size="14" letter-spacing="6" fill="#A3AFA9">POKER LAB</text></svg>`;
// 13x13 range grid: cls(i) -> "in" | "mx" | ""
function grid13(cls, me) {
  let h = '<div class="grid13">';
  for (let r = 12; r >= 0; r--) for (let c = 12; c >= 0; c--) {
    const k = r === c ? RK[r] + RK[r] : r > c ? RK[r] + RK[c] + "s" : RK[c] + RK[r] + "o", i = S.idxOf[k];
    h += `<div class="${cls(i)}${i === me ? " me" : ""}">${k}</div>`;
  }
  return h + "</div>";
}
const pctR = (fn) => { let t = 0; for (let i = 0; i < S.N; i++) t += fn(i) * S.nCombos[i]; return t / 1326; };

/* ---------- the table ---------- */
// T: { n, hero (acting index), seats: [{ st, f (folded), bet, bk ("ai"|"rz"|""), act }], pot, potSub, cards }
function tableHTML(T) {
  const names = T.n === 9 ? POS9 : T.n === 6 ? POS6 : ["SB", "BB"];
  const cx = 50, cy = 45, rx = 41, ry = 39;
  let h = '<div class="tbl"><div class="felt"></div>';
  h += `<div class="pot" style="top:${T.board ? 37 : 42}%"><b>${bbTxt(T.pot)}</b><span>${T.potSub || "בקופה"}</span></div>`;
  for (let k = 0; k < T.n; k++) {
    const a = (T.hero + k) % T.n, s = T.seats[a] || {}, th = Math.PI / 2 + (k * 2 * Math.PI) / T.n;
    const x = cx + rx * Math.cos(th), y = cy + ry * Math.sin(th) + (k === 0 ? 3 : 0);
    const bx = k === 0 ? x - 22 : cx + (x - cx) * 0.55, by = k === 0 ? y - 3 : cy + (y - cy) * 0.55;
    const cls = ["seat", s.f ? "fold" : "", k === 0 ? "hero" : "", s.act ? "act" : ""].join(" ");
    h += `<div class="${cls}" style="left:${x}%;top:${y}%">${names[a] === "BTN" ? '<span class="dl">D</span>' : ""}<div class="bx"><div class="ps">${names[a]}${k === 0 ? " · אתה" : ""}</div><div class="st">${s.f ? "פולד" : bbTxt(s.st)}</div></div></div>`;
    if (s.bet) h += `<div class="seat" style="left:${bx}%;top:${by}%;width:auto"><span class="bt ${s.bk || ""}" style="position:static;transform:none;display:inline-block">${s.bk === "ai" ? "אול-אין " : ""}${bbTxt(s.bet)}</span></div>`;
  }
  if (T.board) h += `<div style="position:absolute;left:50%;top:53%;transform:translate(-50%,-50%) scale(.58);display:flex;gap:6px;z-index:2">${T.board.map(cardHTML).join("")}</div>`;
  h += `<div class="hero-cards" style="bottom:23%">${T.cards.map(cardHTML).join("")}</div></div>`;
  return h;
}
// a preflop table: everyone `st`, blinds posted, the given actions
function preTable(n, hero, st, ante, acts, cards) {
  const seats = []; for (let a = 0; a < n; a++) seats.push({ st, f: false, bet: 0 });
  const sb = n - 2, bb = n - 1;
  seats[sb].bet = 0.5; seats[sb].st = st - 0.5; seats[bb].bet = 1; seats[bb].st = st - 1 - (ante ? 1 : 0);
  let pot = 1.5 + (ante ? 1 : 0);
  for (const [a, t, amt] of acts) {
    if (t === "f") { seats[a].f = true; continue; }
    const add = amt - (seats[a].bet || 0); pot += add; seats[a].st -= add; seats[a].bet = amt; seats[a].bk = t === "j" ? "ai" : "rz"; seats[a].act = true;
  }
  return { n, hero, seats, pot, potSub: ante ? `בקופה (כולל אנטה ${L("1BB")})` : "בקופה", cards };
}
const foldsUpTo = (from, to) => { const o = []; for (let a = from; a < to; a++) o.push([a, "f"]); return o; };
const posName = (n, a) => (n === 9 ? POS9 : POS6)[a];

/* ---------- grading ---------- */
// chip EV: the loss in BB of the answer against the best one
function gradeEV(chosen, right, loss, close) {
  if (chosen === right) return { grade: "best", loss: 0 };
  if (close) return { grade: "good", loss: 0 };
  return { grade: loss < 0.3 ? "inacc" : loss < 1 ? "mistake" : "blunder", loss };
}
// mixed strategies (approximate models): by how often the answer is played; never "blunder"
function gradeFreq(w, chosen, best) {
  const mine = w[chosen] || 0;
  if (chosen === best) return { grade: "best", loss: 0 };
  return { grade: mine >= 0.25 ? "good" : mine > 0.05 ? "inacc" : "mistake", loss: 0 };
}
const mixTxt = (w, names) => Object.keys(names).filter((a) => (w[a] || 0) > 0.02).sort((a, b) => w[b] - w[a]).map((a) => `${names[a]} ${Math.round(w[a] * 100)}%`).join(" · ");
// pick a hand: score(i) -> weight, a few tries
function pickHand(r, score, tries) { let best = 0, bw = -1; for (let t = 0; t < (tries || 40); t++) { const i = ri(r, 0, S.N - 1), w = score(i) * (0.5 + r()); if (w > bw) { bw = w; best = i; } } return best; }

/* ---------- drills ---------- */
const DRILLS = {
  push: {
    he: "פוש או פולד", prod: "icm", desc: "סטאק קצר, כולם קיפלו אליך",
    gen(r) {
      const b = pick(r, [1, 2, 3, 4, 5, 6, 7, 8]), st = pick(r, [4, 5, 6, 7, 8, 9, 10, 12, 14]), ante = r() < 0.8 ? 1 : 0, want = r() < 0.5;
      const i = pickHand(r, (i) => { const e = S.evShove(i, b, st, ante), d = e.ev - e.fold; return ((d > 0) === want ? 3 : 1) * (Math.abs(d) < 0.03 ? 0.2 : Math.abs(d) < 1.2 ? 2 : 0.3); });
      return { b, st, ante, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = p.b >= 5 ? 9 : 6, hero = n - 1 - p.b, k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const T = preTable(n, hero, p.st, p.ante, foldsUpTo(0, hero), cards);
      if (hero === n - 2) T.seats[hero].st = p.st - 0.5;
      return {
        T, tags: [p.ante ? "טורניר עם אנטה" : "טורניר בלי אנטה", `סטאק ${p.st}BB`],
        q: "פוש או פולד?", sub: hero === 0 ? "אתה ראשון לדבר" : `כולם קיפלו אליך ב-${posName(n, hero)}, נשארו ${p.b} אחריך`,
        opts: [["fold", "פולד"], ["jam", "אול-אין", bbTxt(p.st)]],
        answer(a) {
          const e = S.evShove(p.i, p.b, p.st, p.ante), d = e.ev - e.fold, right = d > 0 ? "jam" : "fold";
          const oc = S.ocCut(p.ante, p.b, p.i, p.st), close = Math.abs(d) < CLOSE || oc, g = gradeEV(a, right, Math.abs(d), close);
          const thr = S.pushMax(p.ante, p.b, p.i);
          return Object.assign(g, {
            right, rightTxt: right === "jam" ? "אול-אין" : "פולד", unit: "bb",
            why: oc ? "יד גבולית: עם 5 שחקנים ומעלה אחריך יש גם סיכוי לקול כפול, אז גם פוש וגם פולד נחשבים נכונים." : close ? `שתי הפעולות כמעט שוות (${evTxt(d)}).` : right === "jam" ? `${k} מרוויחה באול-אין: ${evTxt(d)} לעומת פולד.` : `אול-אין עם ${k} מפסיד ${bbTxt2(Math.abs(d))} לעומת פולד. מקפלים.`,
            det: `<p>אול-אין: <b>${evTxt(e.ev)}</b>, פולד: <b>${evTxt(e.fold)}</b>. מקבלים קול ב-${L(pct(e.pCall))} מהפעמים, ועם קול יש לך ${L(pct(e.eqCalled))} אקוויטי.</p>
              <p>${thr ? `בטבלת הנאש היד הזו בטווח הפוש עד ${bbTxt(thr)}.` : "בטבלת הנאש היד הזו לא בטווח הפוש בשום עומק."} טווח הפוש כאן: ${L(pct(pctR((i) => (S.inPush(p.ante, p.b, i, p.st) ? 1 : 0))))} מהידיים.</p>
              ${grid13((i) => (S.inPush(p.ante, p.b, i, p.st) ? "in" : ""), p.i)}`,
            src: oc ? "נאש ב-chip EV (חישוב מדויק), עם התיקון שלנו לקול כפול מהעמדות המוקדמות (קירוב)" : "נאש ב-chip EV - חישוב מדויק",
          });
        },
      };
    },
  },
  call: {
    he: "משלמים אול-אין?", prod: "icm", desc: "מישהו עשה אול-אין, אתה בבליינד",
    gen(r) {
      const bbHero = r() < 0.72, b = bbHero ? pick(r, [1, 2, 3, 4, 5, 6, 7, 8]) : pick(r, [2, 3, 4, 5, 6, 7, 8]), cb = bbHero ? 1 : 0.5;
      const st = pick(r, [5, 6, 8, 10, 12, 14, 16, 18, 20]), ante = r() < 0.8 ? 1 : 0, want = r() < 0.5;
      const i = pickHand(r, (i) => { const e = S.evCall(i, b, st, ante, cb), d = e.ev - e.fold; return ((d > 0) === want ? 3 : 1) * (Math.abs(d) < 0.03 ? 0.2 : Math.abs(d) < 1.5 ? 2 : 0.3); });
      return { b, cb, st, ante, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = p.b >= 5 ? 9 : 6, sh = n - 1 - p.b, hero = p.cb === 1 ? n - 1 : n - 2, k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const acts = foldsUpTo(0, sh).concat([[sh, "j", p.st]]).concat(foldsUpTo(sh + 1, hero));
      const T = preTable(n, hero, p.st, p.ante, acts, cards);
      const toCall = p.st - p.cb;
      return {
        T, tags: [p.ante ? "טורניר עם אנטה" : "טורניר בלי אנטה", `סטאק ${p.st}BB`],
        q: "משלמים?", sub: `${posName(n, sh)} עשה אול-אין ${p.st}BB${sh < hero - 1 ? ", כל השאר קיפלו" : ""}`,
        opts: [["fold", "פולד"], ["call", "משלם", bbTxt(toCall)]],
        answer(a) {
          const e = S.evCall(p.i, p.b, p.st, p.ante, p.cb), d = e.ev - e.fold, right = d > 0 ? "call" : "fold", close = Math.abs(d) < CLOSE;
          const g = gradeEV(a, right, Math.abs(d), close);
          return Object.assign(g, {
            right, rightTxt: right === "call" ? "משלם" : "פולד", unit: "bb",
            why: close ? `שתי הפעולות כמעט שוות (${evTxt(d)}).` : `יש לך ${L(pct(e.eq))} מול הטווח שלו, וצריך ${L(pct(e.need))}. ${right === "call" ? "משלמים." : "מקפלים."}`,
            det: `<p>${posName(n, sh)} עושה כאן אול-אין עם בערך ${L(pct(e.rangePct))} מהידיים (טווח נאש). מול הטווח הזה ל-${k} יש ${L(pct(e.eq))} אקוויטי.</p>
              <p>המחיר: משלמים ${bbTxt(toCall)} כדי לזכות בקופה, אז צריך ${L(pct(e.need))}. EV של תשלום: <b>${evTxt(e.ev)}</b>, פולד: <b>${evTxt(e.fold)}</b>.</p>
              <div class="legend">טווח האול-אין שלו:</div>${grid13((i) => (S.inPush(p.ante, p.b, i, p.st) ? "in" : ""), p.i)}`,
            src: "נאש ב-chip EV - חישוב מדויק",
          });
        },
      };
    },
  },
  resteal: {
    he: "ריסטיל מה-BB", prod: "icm", desc: "פתיחה מ-CO, BTN או SB, ואתה ב-BB עם 12-25BB",
    gen(r) {
      const op = pick(r, ["CO", "BTN", "BTN", "SB"]), o = op === "SB" ? pick(r, [2, 2.5]) : pick(r, [2, 2, 2.2]), eff = pick(r, [12, 14, 16, 18, 20, 22, 25]);
      const sol = RS.solve({ op, o, n: 6, stacks: Array(6).fill(eff) }, null), want = r() < 0.5;
      const i = pickHand(r, (i) => { const d = sol.ev[i]; return ((d > 0) === want ? 3 : 1) * (Math.abs(d) < 0.05 ? 0.2 : Math.abs(d) < 1.5 ? 2 : 0.4); }, 60);
      return { op, o, e: eff, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = 6, a = { CO: 2, BTN: 3, SB: 4 }[p.op], hero = 5, k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const acts = foldsUpTo(0, a).concat([[a, "r", p.o]]).concat(foldsUpTo(a + 1, hero));
      const T = preTable(n, hero, p.e, 1, acts, cards);
      return {
        T, tags: ["טורניר עם אנטה", `סטאק אפקטיבי ${p.e}BB`],
        q: "ריסטיל: אול-אין או פולד?", sub: `${p.op} פתח ל-${p.o}BB`,
        opts: [["fold", "פולד"], ["jam", "אול-אין", bbTxt(p.e)]],
        answer(ch) {
          const sol = RS.solve({ op: p.op, o: p.o, n: 6, stacks: Array(6).fill(p.e) }, null), d = sol.ev[p.i], right = d > 0 ? "jam" : "fold", close = Math.abs(d) < 0.05;
          const g = gradeEV(ch, right, Math.abs(d), close);
          const openPct = pctR((i) => sol.O[i]), callPct = pctR((i) => sol.O[i] * sol.C[i]), jamPct = pctR((i) => (sol.J[i] >= 0.5 ? 1 : 0));
          return Object.assign(g, {
            right, rightTxt: right === "jam" ? "אול-אין" : "פולד", unit: "bb",
            why: close ? `שתי הפעולות כמעט שוות (${evTxt(d)}).` : right === "jam" ? `הוא מקפל ב-${L(pct(sol.pf[p.i]))} מהפעמים, וכשמשלם יש לך ${L(pct(sol.eqC[p.i]))}: אול-אין מרוויח ${evTxt(d)}.` : `מול הטווח שמשלם לו, ${k} לא מספיקה: אול-אין מפסיד ${bbTxt2(Math.abs(d))} לעומת פולד.`,
            det: `<p>${p.op} פותח כאן בערך ${L(pct(openPct))} מהידיים, ומשלם אול-אין רק עם ${L(pct(callPct))}. הוא צריך ${L(pct(sol.needO))} אקוויטי כדי לשלם.</p>
              <p>טווח הריסטיל המלא: ${L(pct(jamPct))} מהידיים. ידיים טובות לריסטיל: כאלה שמרוויחות מהפולד שלו ועדיין יש להן אקוויטי כשהוא משלם (אסים, K עם קיקר, זוגות). כאן משווים רק אול-אין מול פולד - עם חלק מהידיים יש גם קול, וזה תרגיל ההגנה מה-BB.</p>
              ${grid13((i) => (sol.J[i] >= 0.5 ? "in" : ""), p.i)}`,
            src: "פתרון הריסטיל שלנו ב-chip EV. טווח הפתיחה של היריב לקוח מטבלאות הפתיחה (קירוב)",
          });
        },
      };
    },
  },
  bbdef: {
    he: "הגנה מה-BB", prod: "ranges", desc: "פתיחה אחת, אתה ב-BB עם אנטה", lv: 2,
    gen(r) {
      const g = pick(r, ["EP", "HJ", "CO", "BTN", "BTN"]), o = pick(r, [2, 2, 2.2, 2.3, 2.5]), e = pick(r, [20, 25, 30, 40, 40, 60]);
      const B = BBD.weights(g, o, e);
      const i = pickHand(r, (i) => { const w = B.w[i], mx = Math.max(w.fold, w.call, w.raise, w.jam); return mx < 0.9 ? 1 : w.fold > 0.97 ? 0.25 : 0.6; });
      return { g, o, e, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = 9, a = { EP: 0, HJ: 4, CO: 5, BTN: 6 }[p.g], hero = 8, k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const acts = foldsUpTo(0, a).concat([[a, "r", p.o]]).concat(foldsUpTo(a + 1, hero));
      const T = preTable(n, hero, p.e, 1, acts, cards), short = p.e <= 25, to = Math.round(p.o * (short ? 2.75 : 4) * 10) / 10;
      const names = { fold: "פולד", call: "משלם", raise: short ? "רייז קטן" : "3-bet", jam: "אול-אין" };
      const opts = [["fold", "פולד"], ["call", "משלם", bbTxt(p.o - 1)], ["raise", short ? "רייז" : "3-bet", "ל-" + bbTxt(to)]];
      if (short) opts.push(["jam", "אול-אין", bbTxt(p.e)]);
      return {
        T, tags: ["טורניר עם אנטה", `סטאק ${p.e}BB`],
        q: "מה עושים מה-BB?", sub: `${posName(n, a)} פתח ל-${p.o}BB, כולם קיפלו`,
        opts,
        answer(ch) {
          const B = BBD.weights(p.g, p.o, p.e), w = B.w[p.i], acts2 = opts.map((x) => x[0]);
          const best = acts2.slice().sort((x, y) => (w[y] || 0) - (w[x] || 0))[0], g = gradeFreq(w, ch, best);
          const need = (p.o - 1) / (p.o * 2 + 1.5);
          return Object.assign(g, {
            right: best, rightTxt: names[best], unit: "freq",
            why: `${k} כאן: ${mixTxt(w, names)}.`,
            det: `<p>מול פתיחה כזו ה-BB מקפל בערך <b>${Math.round(B.fold)}%</b> מהידיים, משלם ${Math.round(B.call)}%${B.raise > 0.5 ? `, ${names.raise} ${Math.round(B.raise)}%` : ""}${B.jam > 0.5 ? `, אול-אין ${Math.round(B.jam)}%` : ""}.</p>
              <p>כדי לשלם משקיעים ${bbTxt(p.o - 1)} בקופה של ${bbTxt(p.o * 2 + 1.5)}: צריך רק כ-${L(Math.round(need * 100) + "%")} אקוויטי. לכן עם אנטה ופתיחה קטנה מגנים רחב.${short ? " בעומק כזה רוב ה-3-bet הוא אול-אין." : ""}</p>
              <div class="legend">ירוק: ממשיכים תמיד · ירוק כהה: לפעמים</div>${grid13((i) => { const x = B.w[i], c = 1 - x.fold; return c >= 0.9 ? "in" : c > 0.1 ? "mx" : ""; }, p.i)}`,
            src: `מקור התדירויות: ${B.src}. אילו ידיים בכל חלק - החישוב שלנו (אקוויטי מול טווח הפתיחה ומימוש בלי עמדה), כקירוב`,
          });
        },
      };
    },
  },
  open: {
    he: "פתיחה לפי עמדה", prod: "ranges", desc: "טורניר עם אנטה, 25-60BB, כולם קיפלו אליך",
    gen(r) {
      const b = pick(r, [2, 3, 4, 5, 6, 7, 8]), e = pick(r, [25, 30, 40, 50, 60]), Lv = LIVE.open(b, e);
      const i = pickHand(r, (i) => { const w = Lv.m[S.classes[i]] || 0; const o = LIVE.order.indexOf(i), cut = LIVE.order.findIndex((j) => !(Lv.m[S.classes[j]] > 0)); return Math.abs(o - cut) < 18 ? 3 : w > 0 ? 0.6 : 0.4; });
      return { b, e, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = 9, hero = n - 1 - p.b, k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const T = preTable(n, hero, p.e, 1, foldsUpTo(0, hero), cards);
      return {
        T, tags: ["טורניר עם אנטה", "9 שחקנים", `סטאק ${p.e}BB`],
        q: "פותחים?", sub: hero === 0 ? "אתה ראשון לדבר" : `כולם קיפלו אליך ב-${posName(n, hero)}`,
        opts: [["fold", "פולד"], ["raise", "רייז", "ל-" + bbTxt(2)]],
        answer(ch) {
          const Lv = LIVE.open(p.b, p.e), wr = Lv.m[k] || 0, w = { raise: wr, fold: 1 - wr }, best = wr >= 0.5 ? "raise" : "fold", g = gradeFreq(w, ch, best);
          return Object.assign(g, {
            right: best, rightTxt: best === "raise" ? "רייז" : "פולד", unit: "freq",
            why: wr >= 0.95 ? `${k} בטווח הפתיחה מ-${posName(n, hero)}.` : wr <= 0.05 ? `${k} מחוץ לטווח הפתיחה מ-${posName(n, hero)}.` : `${k} על הגבול: פותחים בערך ${Math.round(wr * 100)}% מהפעמים.`,
            det: `<p>מ-${posName(n, hero)} פותחים בערך <b>${Lv.pct}%</b> מהידיים (${Lv.lbl}). בטורניר עם אנטה הקופה גדולה יותר, אז פותחים רחב יותר מאשר בלי אנטה, ולרוב ל-2BB.</p>${grid13((i) => { const x = Lv.m[S.classes[i]] || 0; return x >= 0.95 ? "in" : x > 0.05 ? "mx" : ""; }, p.i)}`,
            src: "טבלאות פתיחה מפורסמות לטורנירים עם אנטה (8-9 שחקנים), בעיבוד שלנו - קירוב",
          });
        },
      };
    },
  },
  odds: {
    he: "מחיר קופה", prod: "odds", desc: "כמה אקוויטי צריך כדי לשלם",
    gen(r) {
      const pot = pick(r, [4, 6, 8, 10, 12, 15, 20, 24, 30]), f = pick(r, [0.25, 0.33, 0.5, 0.66, 0.75, 1, 1.25, 1.5, 2]), bet = Math.max(1, Math.round(pot * f * 2) / 2);
      return { pot, bet, m: r() < 0.3 ? 1 : 0, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const r = mulberry(p.c), deck = []; for (const x of RK) for (const s of "shdc") deck.push(x + s);
      for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
      const cards = deck.slice(0, 2), board = deck.slice(2, 7);
      const right = p.m ? Math.round((100 * p.pot) / (p.pot + p.bet)) : Math.round((100 * p.bet) / (p.pot + 2 * p.bet));
      const wrong1 = p.m ? Math.round((100 * p.bet) / (p.pot + 2 * p.bet)) : Math.round((100 * p.bet) / (p.pot + p.bet));
      const set = [right]; for (const v of [wrong1, right + 9, right - 8, right + 15, right - 14]) if (v > 2 && v < 98 && set.every((x) => Math.abs(x - v) >= 4) && set.length < 4) set.push(v);
      const opts = set.sort((a, b) => a - b).map((v) => ["v" + v, L(v + "%")]);
      const T = { n: 2, hero: 0, seats: [{ st: 40, bet: 0 }, { st: 40 - p.bet, bet: p.bet, bk: "rz", act: true }], pot: p.pot, potSub: "בקופה לפני ההימור", cards, board };
      return {
        T, tags: ["ריבר", "ראש בראש"], opts,
        q: p.m ? "באיזו תדירות צריך להמשיך?" : "כמה אקוויטי צריך כדי לשלם?", sub: `היריב מהמר ${p.bet}BB לקופה של ${p.pot}BB`,
        answer(ch) {
          const v = +ch.slice(1), off = Math.abs(v - right);
          const g = v === right ? { grade: "best", loss: 0 } : { grade: off <= 3 ? "good" : off <= 8 ? "inacc" : "mistake", loss: 0 };
          return Object.assign(g, {
            right: "v" + right, rightTxt: right + "%", unit: "none",
            why: p.m ? `ממשיכים בערך ${L(right + "%")} מהפעמים: קופה חלקי (קופה + הימור) = ${L(`${p.pot} / ${p.pot + p.bet}`)}.` : `צריך ${L(right + "%")}: התשלום חלקי הקופה הסופית = ${L(`${p.bet} / ${p.pot + 2 * p.bet}`)}.`,
            det: p.m ? `<p>זו תדירות ההגנה המינימלית (MDF): אם תמשיך פחות מזה, כל בלוף שלו ירוויח אוטומטית. בפועל מגינים קצת פחות מול שחקנים שלא מבלפים מספיק.</p>` : `<p>הקופה הסופית אם תשלם: ${L(`${p.pot} + ${p.bet} + ${p.bet} = ${p.pot + 2 * p.bet}BB`)}. אתה שם ${bbTxt(p.bet)} מתוכה, אז צריך לנצח לפחות ${L(right + "%")} מהפעמים כדי שהקול לא יפסיד.</p><p>טעות נפוצה: לחלק את ההימור בקופה שלפני התשלום (${L(wrong1 + "%")}).</p>`,
            src: "חישוב מדויק",
          });
        },
      };
    },
  },
};
const PROD = {
  spot: { he: "אתגר ספוט", desc: "המאמן בונה ספוט, כולם משחקים אותו ונכנסים לטבלה.", drills: [], soon: "בקרוב: אתגר שבועי וטבלה לכל ספוט" },
  icm: { he: "מאמן ICM וסטאקים קצרים", desc: "פוש, קול וריסטיל לפי נאש, עם מקור לכל תשובה.", drills: ["push", "call", "resteal"], soon: "בקרוב: ICM ושולחן גמר רציף" },
  pro: { he: "משחק כמו מקצוען", desc: "יד אמיתית, החלטה בכל רחוב, ומה המקצוען עשה.", drills: [], soon: "בקרוב" },
  hand: { he: "יד אחרי יד", desc: "ידיים קצרות עם שאלה אחת: למה מהמרים כאן?", drills: [], soon: "בקרוב" },
  odds: { he: "מחיר קופה ואקוויטי", desc: "כמה צריך כדי לשלם, ובאיזו תדירות להמשיך.", drills: ["odds"], soon: "בקרוב: אקוויטי מול טווח וקומבינטוריקה" },
  ranges: { he: "בניית טווחים בפריפלופ", desc: "פתיחה לפי עמדה והגנה מה-BB, לפי עומק.", drills: ["open", "bbdef"], soon: "בקרוב: צביעת טווחים ומול 3-bet" },
};

/* ---------- a run of questions ---------- */
let RUN = null;
function startRun(o) {
  // o: { mod, n, seed, link, title } or { review: [{id, mod, p}] }
  const list = [];
  if (o.review) o.review.forEach((x) => list.push({ mod: x.mod, p: x.p, rid: x.id }));
  else { const r = o.seed != null ? mulberry(o.seed) : Math.random; for (let k = 0; k < o.n; k++) list.push({ mod: o.mod, p: DRILLS[o.mod].gen(r) }); }
  RUN = { o, list, k: 0, res: [] };
  history.pushState({ v: "drill" }, "", location.pathname + location.search);
  showQ();
}
function showQ() {
  const it = RUN.list[RUN.k], D = DRILLS[it.mod], Q = D.build(it.p);
  RUN.q = Q; RUN.done = false;
  const title = RUN.o.review ? "חזרה על טעויות" : RUN.o.title || D.he;
  APP.innerHTML = `<div class="drillv">
    <div class="dbar"><button class="x" id="qx" aria-label="יציאה">✕</button><div class="tt"><b>${esc(title)}</b><div class="prog"><i style="width:${(100 * RUN.k) / RUN.list.length}%"></i></div></div><span class="mu sm">${L(RUN.k + 1 + "/" + RUN.list.length)}</span></div>
    <div class="ctx">${Q.tags.map((t) => `<span class="tag">${t}</span>`).join("")}${RUN.o.review ? `<span class="tag y">${esc(D.he)}</span>` : ""}</div>
    ${tableHTML(Q.T)}
    <div class="prompt"><div class="q">${Q.q}</div><div class="a">${Q.sub}</div></div>
    <div class="acts" style="--n:${Q.opts.length}">${Q.opts.map((o, j) => `<button class="btn ${({ fold: "f", call: "c", raise: "r", jam: "j" })[o[0]] || "o"}" data-a="${o[0]}" data-k="${j + 1}">${o[1]}${o[2] ? `<small>${o[2]}</small>` : ""}</button>`).join("")}</div>
  </div><div class="sheet" id="sheet"><div class="in" id="sheetIn"></div></div>`;
  $("qx").onclick = () => { RUN = null; route(); };
  APP.querySelectorAll(".acts .btn").forEach((b) => (b.onclick = () => answer(b.dataset.a)));
}
function answer(a) {
  if (!RUN || RUN.done) return;
  RUN.done = true;
  const it = RUN.list[RUN.k], R = RUN.q.answer(a);
  RUN.res.push({ mod: it.mod, grade: R.grade, loss: R.loss || 0 });
  APP.querySelectorAll(".acts .btn").forEach((b) => { b.disabled = true; if (b.dataset.a === R.right) b.style.outline = "2px solid #22D160"; });
  const cost = R.unit === "bb" && R.loss > 0 ? `עלה לך ${L(R.loss.toFixed(2) + "BB")}` : R.unit === "freq" ? "לפי תדירויות (קירוב)" : "";
  const last = RUN.k + 1 >= RUN.list.length;
  $("sheetIn").innerHTML = `<div class="gr"><span class="gchip g-${R.grade}">${GRADE_HE[R.grade]}</span><span class="cost">${cost}</span></div>
    <div class="why">${R.why}</div>
    ${R.grade !== "best" ? `<div class="ansl">התשובה הכי טובה: <b>${R.rightTxt}</b></div>` : ""}
    <details class="more"><summary>עוד פרטים</summary><div class="det">${R.det}<div class="src">מקור התשובה: ${R.src}</div></div></details>
    <button class="btn pri full" id="qn">${last ? "לסיכום" : "הבא"}</button>`;
  requestAnimationFrame(() => $("sheet").classList.add("on"));
  $("qn").onclick = next;
  if (ME && ME.signedIn) api("/api/lab/answer", { mod: it.mod, grade: R.grade, loss: R.loss || 0, spot: it.p, rid: it.rid || "", link: (RUN.o.link && RUN.o.link.id) || "" }).then((d) => { if (d && d.progress) ME.progress = d.progress; });
}
function next() { if (!RUN) return; RUN.k++; if (RUN.k >= RUN.list.length) return summaryView(); showQ(); }
function summaryView() {
  const res = RUN.res, n = res.length, score = n ? Math.round(res.reduce((a, r) => a + PTS[r.grade], 0) / n) : 0;
  const cnt = { best: 0, good: 0, inacc: 0, mistake: 0, blunder: 0 }; res.forEach((r) => cnt[r.grade]++);
  const lossBB = res.reduce((a, r) => a + (r.loss || 0), 0), bad = cnt.inacc + cnt.mistake + cnt.blunder;
  const o = RUN.o;
  APP.innerHTML = `<div class="sum">
    <div class="mu">${esc(o.review ? "חזרה על טעויות" : o.title || DRILLS[o.mod].he)}</div>
    <div class="big">${score}</div><div class="mu">ציון הסבב</div>
    <div class="bars">${Object.keys(cnt).map((g) => `<div><b>${cnt[g]}</b>${GRADE_HE[g]}</div>`).join("")}</div>
    <p>${score >= 90 ? "סבב חזק. השחקן שמחליט ככה לאורך זמן מרוויח." : score >= 70 ? "סבב טוב, עם כמה החלטות לשפר." : "יש כאן דליפה ברורה. כדאי לעבור על הטעויות ולחזור לתרגיל."}${lossBB > 0.05 ? ` הטעויות עלו ${L(lossBB.toFixed(2) + "BB")}.` : ""}</p>
    ${bad && ME && ME.signedIn ? `<p class="mu sm">${bad} החלטות שלא היו "טוב" ומעלה נכנסו לחזרה על טעויות. הן יחזרו בעוד 10 דקות, ואחר כך במרווחים הולכים וגדלים.</p>` : ""}
    <div style="display:grid;gap:10px;margin-top:18px">${o.review ? "" : `<button class="btn pri full" id="sAgain">עוד סבב</button>`}<button class="btn full" id="sHome">לדף הבית</button></div></div>`;
  if ($("sAgain")) $("sAgain").onclick = () => startRun(o.link ? Object.assign({}, o, { seed: (o.seed || 1) + 7919 * (RUN.res.length + Math.floor(Math.random() * 1000)) }) : o);
  $("sHome").onclick = () => { RUN = null; history.pushState({}, "", "/lab"); route(); };
}

/* ---------- sign in ---------- */
function loginView(link) {
  APP.innerHTML = `<div class="login">${logo()}<div class="card">
    <h1>מעבדת התרגול</h1>
    ${link ? `<div class="linkbox"><span class="mu sm">שלחו לך תרגיל</span><b>${esc(link.title || DRILLS[link.mod].he)}</b><span class="mu sm">${link.n} שאלות${link.by ? " · מאת " + esc(link.by) : ""}</span></div>` : ""}
    <p>${link ? "נכנסים עם Google ומתחילים מיד." : "החלטות פוקר על שולחן אמיתי, משוב מיד אחרי כל החלטה, והתקדמות שנשמרת."}</p>
    <div class="gbtn" id="gbtn">${CFG.google ? "" : '<span class="mu sm">כניסה עם Google עוד לא הוגדרה בשרת.</span>'}</div>
    <div class="err" id="lerr"></div>
    ${CFG.test ? `<div class="testlog"><input id="tsub" placeholder="שרת בדיקות: מזהה" value="1"><button class="btn" id="tgo">כניסה לבדיקה</button></div>` : ""}
    </div><p class="mu sm" style="margin-top:16px">${link ? "" : `עוד אין לך מנוי? <a href="${esc(CFG.site || "#")}">לפרטים באתר</a>`}</p></div>`;
  const done = (d) => { if (d.ok) { ME = d; afterLogin(link); } else $("lerr").textContent = d.error || "הכניסה נכשלה"; };
  if (CFG.google) {
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = () => { google.accounts.id.initialize({ client_id: CFG.google, callback: async (r) => done(await api("/api/lab/google", { credential: r.credential, link: link ? link.id : "" })) }); google.accounts.id.renderButton($("gbtn"), { theme: "filled_black", size: "large", text: "continue_with", locale: "he", shape: "pill" }); };
    document.head.appendChild(s);
  }
  if ($("tgo")) $("tgo").onclick = async () => done(await api("/api/lab/testlogin", { sub: $("tsub").value, name: "בודק " + $("tsub").value, link: link ? link.id : "" }));
}
function afterLogin(link) { if (link) startRun({ mod: link.mod, n: link.n, seed: link.seed, link, title: link.title }); else homeView(); }

/* ---------- home ---------- */
function topBar() {
  const av = ME.av ? `<img src="/api/avatar?id=${encodeURIComponent(ME.av)}" alt="">` : `<span class="av">${esc((ME.name || "?").slice(0, 1))}</span>`;
  return `<div class="top">${logo()}<div class="who">${av}<span>${esc(ME.name || "")}</span><button class="lnk" id="out">יציאה</button></div></div>`;
}
function ring(score) { return score == null ? "" : `<div class="ring" style="--p:${score}"><span>${score}</span></div>`; }
function homeView() {
  const A = ME.access, P = ME.progress || {}, prods = CFG.products || {};
  const wk = P.weak, rv = P.review || { due: 0, total: 0 };
  const links = A.links || [];
  let h = topBar() + `<div class="wrap">`;
  h += `<div class="hello"><div class="card"><h1>שלום, ${esc(ME.name || "")}</h1><div class="mu">${A.linkOnly ? "יש לך גישה לתרגילים ששלחו לך בקישור." : "מה מתאמנים היום?"}</div>
    <div class="stats"><div class="stat"><b>${P.streak || 0}</b><span>ימים ברצף</span></div><div class="stat"><b>${P.today || 0}</b><span>החלטות היום</span></div><div class="stat"><b>${P.total || 0}</b><span>החלטות בסך הכול</span></div></div></div>
    <div class="card focus"><h2>להיום</h2>
      ${rv.due ? `<div class="row"><div><div class="t">חזרה על טעויות</div><div class="s">${rv.due} החלטות מחכות לך</div></div><button class="btn pri" id="goRev">לחזור עליהן</button></div>` : `<div class="row"><div><div class="t">חזרה על טעויות</div><div class="s">${rv.total ? "אין עכשיו. הבאות יחזרו מאוחר יותר." : "טעויות מהתרגילים יחזרו לכאן אוטומטית."}</div></div></div>`}
      ${wk && DRILLS[wk.m] ? `<div class="row"><div><div class="t">החולשה שלך השבוע: ${DRILLS[wk.m].he}</div><div class="s">ציון ${wk.score} ב-${wk.n} החלטות</div></div><button class="btn" data-go="${wk.m}">לתרגל</button></div>` : `<div class="row"><div><div class="t">החולשה שלך השבוע</div><div class="s">אחרי כמה סבבים נראה כאן במה כדאי להתמקד.</div></div></div>`}
    </div></div>`;
  if (links.length) {
    h += `<div class="sec">תרגילים ששלחו לך</div><div class="drills" id="links"><span class="mu sm">טוען...</span></div>`;
  }
  h += `<div class="sec">המעבדה</div><div class="prods">`;
  for (const k of Object.keys(PROD)) {
    const pd = PROD[k], open = !!A.products[k], sc = P.prod && P.prod[k] ? P.prod[k].score : null, lv = (prods[k] && prods[k].lv) || [];
    h += `<div class="card prod ${open ? "" : "locked"}"><div class="ph"><div><h3>${pd.he}</h3><div style="margin-top:4px">${lv.map((x) => `<span class="tag">${LV_HE[x]}</span>`).join(" ")}</div></div>${open ? ring(sc) : ""}</div><p class="ds">${pd.desc}</p>`;
    if (open) {
      h += pd.drills.length ? `<div class="drills">${pd.drills.map((d) => `<button class="drill" data-go="${d}">${DRILLS[d].he}</button>`).join("")}</div>` : "";
      if (pd.soon) h += `<div class="mu sm">${pd.soon}</div>`;
    } else {
      h += `<div class="lock">${A.linkOnly ? `המעבדה המלאה פתוחה למנויים. <a href="${esc(CFG.site || "#")}">איך מצטרפים</a>` : `פתוח ברמת ${lv.map((x) => LV_HE[x]).join(" ו")}.`}</div>`;
    }
    h += `</div>`;
  }
  h += `</div>`;
  if (ME.kind === "coach") h += coachBox();
  h += `<p class="mu sm" style="text-align:center;margin-top:30px">${CFG.whatsapp ? `צריך עזרה? <a href="${esc(CFG.whatsapp)}" target="_blank" rel="noopener">כתבו לנו בוואטסאפ</a> · ` : ""}<a href="/">למשחק ולמעבדה הקודמת</a></p></div>`;
  APP.innerHTML = h;
  $("out").onclick = async () => { await api("/api/lab/logout", {}); ME = { signedIn: false }; history.pushState({}, "", "/lab"); route(); };
  APP.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => startRun({ mod: b.dataset.go, n: 10 })));
  if ($("goRev")) $("goRev").onclick = async () => { const d = await api("/api/lab/review"); if (d.ok && d.list.length) startRun({ review: d.list }); else toast("אין כרגע טעויות לחזור עליהן"); };
  if (links.length) loadLinks(links);
  if (ME.kind === "coach") bindCoach();
}
async function loadLinks(ids) {
  const out = []; for (const id of ids.slice(-8).reverse()) { const d = await api("/api/lab/link/" + id); if (d.ok) out.push(d.link); }
  const el = $("links"); if (!el) return;
  el.innerHTML = out.length ? out.map((l, j) => `<button class="drill" data-l="${j}">${esc(l.title || DRILLS[l.mod].he)} · ${l.n}</button>`).join("") : '<span class="mu sm">לא נמצאו</span>';
  el.querySelectorAll("[data-l]").forEach((b) => (b.onclick = () => { const l = out[+b.dataset.l]; startRun({ mod: l.mod, n: l.n, seed: l.seed, link: l, title: l.title }); }));
}
function coachBox() {
  return `<div class="sec">למאמן: קישור לתרגיל</div><div class="card coachbox"><div class="mu sm">בוחרים תרגיל ומספר שאלות, ושולחים את הקישור. מי שנכנס מהקישור משחק בדיוק את אותן שאלות. שחקן חדש נכנס עם Google ומקבל גישה רק לתרגיל הזה.</div>
    <div class="grid"><select id="cbMod">${Object.keys(DRILLS).map((d) => `<option value="${d}">${DRILLS[d].he}</option>`).join("")}</select><select id="cbN">${[5, 10, 15, 20].map((n) => `<option ${n === 10 ? "selected" : ""}>${n}</option>`).join("")}</select><input id="cbT" maxlength="60" placeholder="כותרת (לא חובה)"><button class="btn pri" id="cbGo">יצירת קישור</button></div>
    <div id="cbOut"></div></div>`;
}
function bindCoach() {
  $("cbGo").onclick = async () => {
    const d = await api("/api/lab/link", { mod: $("cbMod").value, n: +$("cbN").value, title: $("cbT").value });
    if (!d.ok) return toast(d.error || "יצירת הקישור נכשלה");
    const wa = "https://wa.me/?text=" + encodeURIComponent((d.link.title || DRILLS[d.link.mod].he) + " - תרגיל ב-OUTPLAY: " + d.url);
    $("cbOut").innerHTML = `<div class="out" id="cbUrl">${esc(d.url)}</div><div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button class="btn" id="cbCopy">העתקה</button><a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">שליחה בוואטסאפ</a></div>`;
    $("cbCopy").onclick = () => { navigator.clipboard && navigator.clipboard.writeText(d.url).then(() => toast("הקישור הועתק")); };
  };
}

/* ---------- routing ---------- */
async function route() {
  const m = location.pathname.match(/^\/lab\/x\/([a-f0-9]{8,16})$/);
  if (!ME) { APP.innerHTML = '<div class="spin"></div>'; const d = await api("/api/lab/me"); CFG = d; ME = d.signedIn ? d : { signedIn: false }; }
  if (m) {
    const d = await api("/api/lab/link/" + m[1]);
    if (!d.ok) { history.replaceState({}, "", "/lab"); toast("הקישור לא נמצא"); return route(); }
    if (!ME.signedIn) return loginView(d.link);
    history.replaceState({}, "", "/lab");
    const me = await api("/api/lab/me"); if (me.signedIn) ME = me;
    return startRun({ mod: d.link.mod, n: d.link.n, seed: d.link.seed, link: d.link, title: d.link.title });
  }
  if (!ME.signedIn) return loginView(null);
  const me = await api("/api/lab/me"); if (me.signedIn) ME = me;
  if (location.pathname === "/lab/review") { history.replaceState({}, "", "/lab"); const d = await api("/api/lab/review"); if (d.ok && d.list.length) return startRun({ review: d.list }); }
  homeView();
}
window.addEventListener("popstate", () => { if (RUN) { RUN = null; } route(); });
document.addEventListener("keydown", (e) => {
  if (!RUN) return;
  if (!RUN.done) { const b = APP.querySelector(`.acts .btn[data-k="${e.key}"]`); if (b) b.click(); }
  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); next(); }
});
OPRO.lab = { DRILLS, startRun, gradeEV, gradeFreq };
route();
