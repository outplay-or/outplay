/* =====================================================================
   OUTPLAY - the new practice lab (/lab): home, sign-in, drill links, the table screen, grading and progress.
   Built into lab.html by tools/build-index.js, after the engines taken from src/pro.js (@engine blocks):
   S (Nash push/fold + equity), DR (range tables), LIVE (live MTT opening), RS (re-steal), BBD (BB defence).
   ===================================================================== */
const $ = (id) => document.getElementById(id);
// keep "מה-BB" and the like on one line (no line break right after the hyphen), and "3-bet" from being shown as "bet-3" in a
// Hebrew line: a left-to-right mark before the number makes it one English word, like "c-bet"
(function(){var re=/([\u0590-\u05FF])-(?=[A-Za-z0-9])/g,nb=/(^|[^A-Za-z0-9.,\u200E\u2066])(?=\d+-[A-Za-z])/g,skip={SCRIPT:1,STYLE:1,TEXTAREA:1};function t(n){var v=n.nodeValue,w;if(v&&v.indexOf('-')>=0){w=v.replace(re,'$1-\u2060').replace(nb,'$1\u200E');if(w!==v)n.nodeValue=w}}function f(r){if(!r)return;if(r.nodeType===3){if(!(r.parentNode&&skip[r.parentNode.nodeName]))t(r);return}if(r.nodeType!==1||skip[r.nodeName])return;var w=document.createTreeWalker(r,NodeFilter.SHOW_TEXT,{acceptNode:function(n){return n.parentNode&&skip[n.parentNode.nodeName]?2:1}}),n;while((n=w.nextNode()))t(n)}function go(){f(document.body);new MutationObserver(function(ms){for(var i=0;i<ms.length;i++){var m=ms[i];if(m.type==='characterData')t(m.target);else for(var j=0;j<m.addedNodes.length;j++)f(m.addedNodes[j])}}).observe(document.body,{childList:true,subtree:true,characterData:true})}if(document.body)go();else document.addEventListener('DOMContentLoaded',go)})();
const APP = $("app");
const POS9 = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO", "BTN", "SB", "BB"], POS6 = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
const GRADE_HE = { best: "הכי טוב", good: "טוב", inacc: "אי-דיוק", mistake: "טעות", blunder: "טעות חמורה" };
const PTS = { best: 100, good: 90, inacc: 65, mistake: 30, blunder: 0 };
const LV_HE = { 1: "בסיס", 2: "מתקדמים", 3: "טופ" };
const L = (t) => `<span class="ltr">${t}</span>`;
// a Hebrew text as people write it: a card keeps its suit next to its own rank ("A♠J♥"), "QQ+" its plus, "-2" its sign, and two
// English pieces in a row ("BTN, BB שילם") the order of reading. What is already between LRI and PDI marks stays as it is
const rd = (t) => String(t).split(/(\u2066[^\u2069]*\u2069)/).map((x, i) => { if (i % 2) return x; x = x.replace(/(?:10|[2-9TJQKA])[♠♥♦♣](?:,? ?(?:10|[2-9TJQKA])[♠♥♦♣])*|[0-9A-Za-z]+\+(?![0-9A-Za-z])/g, "\u2066$&\u2069").replace(/(^|[ (])([+\-]\d(?:[\d.]*\d)?(?:BB|bb|%)?)/g, "$1\u2066$2\u2069"); return /[\u0590-\u05ff]/.test(t) ? x.replace(/([A-Za-z0-9%+)\u2069])([,.;:] +| +[·|] +| +(?=\())(?=[A-Za-z0-9\u2066(])/g, "$1$2\u200f") : x; }).join("");
const nf = (x) => (Math.round(x * 10) / 10).toString();
const bbTxt = (x) => L(nf(x) + "BB");
const noCut = (h) => String(h).replace(/\u2066([345]-bet)\u2069/g, (m, t) => L(t)); // "3-bet" never breaks at its hyphen at the end of a line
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
  const names = NAMES_N[T.n] || ["SB", "BB"];
  const cx = 50, cy = 45, rx = 41, ry = 39;
  let h = '<div class="tbl"><div class="felt"></div>';
  h += `<div class="pot" style="top:${T.board ? 37 : 42}%"><b>${bbTxt(T.pot)}</b><span>${T.potSub || "בקופה"}</span></div>`;
  for (let k = 0; k < T.n; k++) {
    const a = (T.hero + k) % T.n, s = T.seats[a] || {}, th = Math.PI / 2 + (k * 2 * Math.PI) / T.n;
    const x = cx + rx * Math.cos(th), y = cy + ry * Math.sin(th) + (k === 0 ? 3 : 0);
    const bx = k === 0 ? x - 22 : cx + (x - cx) * 0.55, by = k === 0 ? y - 3 : cy + (y - cy) * 0.55;
    const cls = ["seat", s.f ? "fold" : "", k === 0 ? "hero" : "", s.act ? "act" : ""].join(" ");
    h += `<div class="${cls}" style="left:${x}%;top:${y}%">${names[a] === "BTN" ? `<span class="dl${x >= 50 ? " r" : ""}${y > cy ? " b" : ""}${x < 20 || x > 80 ? " e" : ""}">D</span>` : ""}<div class="bx"><div class="ps">${names[a]}${k === 0 ? " · אתה" : ""}</div><div class="st">${s.f && !s.show ? "Fold" : bbTxt(s.st)}</div></div></div>`;
    if (s.bet) h += `<div class="seat chipw" data-k="${k}" data-sx="${x}" data-sy="${y}" style="left:${bx}%;top:${by}%;width:auto"><span class="bt ${s.bk || ""}" style="position:static;transform:none;display:inline-block">${s.bk === "ai" ? "All-in " : ""}${bbTxt(s.bet)}</span></div>`;
  }
  if (T.board) h += `<div class="brd" style="position:absolute;left:50%;top:53%;transform:translate(-50%,-50%) scale(.58);display:flex;gap:6px;z-index:2">${T.board.map(cardHTML).join("")}</div>`;
  h += `<div class="hero-cards" style="bottom:23%">${T.cards.map(cardHTML).join("")}</div></div>`;
  return h;
}
// a bet chip that would sit under the player's cards, the board, the pot or a seat moves to the nearest clear spot:
// along its line from the seat to the middle (the table's centre is 50%/45%, as in tableHTML), a little higher or lower,
// a little to the side. A chip that is clear stays where tableHTML put it. If no spot is clear, the one that covers the
// least, where a folded seat counts least. The dealer button counts as taken too. A chip never moves to where it looks like another seat's bet: it stays nearer
// its own seat than any other. Each chip is measured once; the spots are tried as numbers, not on the page.
// Runs after a table is on the page, and again on resize.
function placeChips(root) {
  if (!root) return;
  root.querySelectorAll(".tbl").forEach((tb) => {
    const R = (e) => e.getBoundingClientRect(), T = R(tb);
    if (!T.width) return;
    const txt = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); };
    const hit = (a, b) => a.left < b.right + 2 && a.right > b.left - 2 && a.top < b.bottom + 2 && a.bottom > b.top - 2;
    const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    const taken = [...tb.querySelectorAll(".hero-cards .cd, .brd .cd")].map((e) => [R(e), 3]).concat([...tb.querySelectorAll(".seat .dl")].map((e) => [R(e), 2]))
      .concat([...tb.querySelectorAll(".seat:not(.chipw)")].map((e) => [R(e.querySelector(".bx")), e.classList.contains("fold") ? 0.5 : 2]))
      .concat([...tb.querySelectorAll(".pot b")].map((e) => [txt(e), 2]), [...tb.querySelectorAll(".pot span")].map((e) => [txt(e), 1]));
    const at = (x, y) => [T.left + (T.width * x) / 100, T.top + (T.height * y) / 100];
    const seats = [...tb.querySelectorAll(".seat:not(.chipw)")].map((e) => at(parseFloat(e.style.left), parseFloat(e.style.top)));
    [...tb.querySelectorAll(".chipw")].forEach((c) => {
      const sx = +c.dataset.sx, sy = +c.dataset.sy, own = c.dataset.k === "0", r0 = R(c.firstElementChild);
      // the usual spot, as tableHTML puts it (also after a resize, when the chip may have moved before)
      const x0 = own ? sx - 22 : 50 + (sx - 50) * 0.55, y0 = own ? sy - 3 : 45 + (sy - 45) * 0.55;
      const ox = (r0.left + r0.right) / 2 - (T.left + (T.width * parseFloat(c.style.left)) / 100), oy = (r0.top + r0.bottom) / 2 - (T.top + (T.height * parseFloat(c.style.top)) / 100);
      const rect = ([x, y]) => { const cx = T.left + (T.width * x) / 100 + ox, cy = T.top + (T.height * y) / 100 + oy; return { left: cx - r0.width / 2, right: cx + r0.width / 2, top: cy - r0.height / 2, bottom: cy + r0.height / 2 }; };
      // the player's own chip sits beside their seat, left first; the others go to the nearest spot around the usual one,
      // where a step toward the middle (away from the seat) counts more than a step to the side
      const tries = [], [mx, my] = at(sx, sy), p0 = at(x0, y0), d0 = Math.hypot(p0[0] - mx, p0[1] - my);
      if (own) [[-22, -3], [22, -3], [-22, 3], [22, 3], [-26, -8], [26, -8]].forEach(([dx, dy], j) => tries.push([sx + dx, sy + dy, j]));
      else [0.55, 0.65, 0.45, 0.75, 0.35, 0.85, 0.25].forEach((f) => [0, -4, 4, -8, 8, -12, 12, -16].forEach((dy) => [0, -4, 4, -8, 8, -12, 12].forEach((dx) => {
        const x = 50 + (sx - 50) * f + dx, y = 45 + (sy - 45) * f + dy, [qx, qy] = at(x, y);
        tries.push([x, y, Math.hypot(qx - p0[0], qy - p0[1]) + 0.75 * Math.max(0, Math.hypot(qx - mx, qy - my) - d0)]);
      })));
      tries.sort((a, b) => a[2] - b[2]);
      // a moved chip stays clearly nearer its own seat than any other (the player's own chip keeps its place beside them)
      const mine = ([x, y]) => {
        if (own || (x === x0 && y === y0)) return true;
        const [px, py] = at(x, y), d = Math.hypot(px + ox - mx, py + oy - my);
        return seats.every(([qx, qy]) => (Math.abs(qx - mx) < 1 && Math.abs(qy - my) < 1) || 0.9 * Math.hypot(px + ox - qx, py + oy - qy) > d);
      };
      let best = null, least = Infinity;
      for (const t of tries) {
        const r = rect(t); if (r.left < T.left || r.right > T.right || r.top < T.top || r.bottom > T.bottom || !mine(t)) continue;
        if (!taken.some(([b]) => hit(r, b))) { best = t; break; }
        const a = taken.reduce((n, [b, w]) => n + area(r, b) * w, 0); if (a < least) { least = a; best = t; }
      }
      const b = best || [x0, y0];
      c.style.left = b[0] + "%"; c.style.top = b[1] + "%";
      taken.push([rect(b), 3]);
    });
  });
}
// a preflop table: everyone `st`, blinds posted, the given actions. The BB pays the ante; `after` = st is the stack after
// the ante, as the push and call tables count it (the ante is dead money there)
function preTable(n, hero, st, ante, acts, cards, after) {
  const seats = []; for (let a = 0; a < n; a++) seats.push({ st, f: false, bet: 0 });
  const sb = n - 2, bb = n - 1;
  seats[sb].bet = 0.5; seats[sb].st = st - 0.5; seats[bb].bet = 1; seats[bb].st = st - 1 - (ante && !after ? 1 : 0);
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
// the same rule the coach uses for range tables (drillGrade in the engine): paying or re-raising with a hand that goes on either
// way is an inaccuracy at most, and a fold is weighed against every way of going on
const gradeWay = (w, chosen, best, o) => ({ grade: drillGrade(w, chosen, best, o), loss: 0 });
const mixTxt = (w, names) => Object.keys(names).filter((a) => (w[a] || 0) > 0.02).sort((a, b) => w[b] - w[a]).map((a) => `${names[a]} ${Math.round(w[a] * 100)}%`).join(" · ");
// pick a hand: score(i) -> weight, a few tries
function pickHand(r, score, tries) { let best = 0, bw = -1; for (let t = 0; t < (tries || 40); t++) { const i = ri(r, 0, S.N - 1), w = score(i) * (0.5 + r()); if (w > bw) { bw = w; best = i; } } return best; }

/* ---------- drills ---------- */
const DRILLS = {
  push: {
    he: "פוש או פולד", prod: "icm", desc: "ערימה קצרה, כולם קיפלו אליך",
    gen(r) {
      const b = pick(r, [1, 2, 3, 4, 5, 6, 7, 8]), st = pick(r, [4, 5, 6, 7, 8, 9, 10, 12, 14]), ante = r() < 0.8 ? 1 : 0, want = r() < 0.5;
      const i = pickHand(r, (i) => { const v = S.pushVerdict(i, b, st, ante), d = v.oc === "out" ? -0.3 : v.d; return ((d > 0) === want ? 3 : 1) * (Math.abs(d) < 0.03 || v.both ? 0.2 : Math.abs(d) < 1.2 ? 2 : 0.3); });
      return { b, st, ante, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = p.b >= 5 ? 9 : 6, hero = n - 1 - p.b, k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const T = preTable(n, hero, p.st, p.ante, foldsUpTo(0, hero), cards, true);
      if (hero === n - 2) T.seats[hero].st = p.st - 0.5;
      return {
        T, tags: [p.ante ? "טורניר עם אנטה" : "טורניר בלי אנטה", `ערימה ${p.st}BB`],
        q: "פוש או פולד?", sub: hero === 0 ? "אתה ראשון לדבר" : `כולם קיפלו אליך ב-${posName(n, hero)}, נשארו ${p.b} אחריך`,
        opts: [["fold", "פולד"], ["jam", "אול-אין", bbTxt(p.st)]],
        answer(a) {
          const v = S.pushVerdict(p.i, p.b, p.st, p.ante, CLOSE), e = v.r, d = v.d, right = v.right, out = v.oc === "out";
          const oc = v.oc === "cut", close = v.both, g = out ? (a === right ? { grade: "best", loss: 0 } : { grade: "inacc", loss: 0 }) : gradeEV(a, right, Math.abs(d), close);
          const thr = S.pushMax(p.ante, p.b, p.i);
          return Object.assign(g, {
            right, rightTxt: right === "jam" ? "אול-אין" : "פולד", unit: out ? "none" : "bb",
            why: out ? S.OC_OUT : oc ? "יד גבולית: עם כמה שחקנים אחריך יש גם סיכוי לשני משלמים, אז גם פוש וגם פולד נחשבים נכונים." : close ? `שתי הפעולות כמעט שוות (${evTxt(d)}).` : right === "jam" ? `${k} מרוויחה באול-אין: ${evTxt(d)} לעומת פולד.` : `אול-אין עם ${k} מפסיד ${bbTxt2(Math.abs(d))} לעומת פולד. מקפלים.`,
            det: `<p>${out || oc ? "מול משלם אחד בלבד: " : ""}אול-אין: <b>${evTxt(e.ev)}</b>, פולד: <b>${evTxt(e.fold)}</b>. משלמים לך ב-${L(pct(e.pCall))} מהפעמים, ועם תשלום יש לך ${L(pct(e.eqCalled))} אקוויטי.${out || oc ? " עם שני משלמים ה-EV של האול-אין נמוך יותר." : ""}</p>
              <p>${thr ? `בטבלת הנאש היד הזו בטווח הפוש עד ${bbTxt(thr)}.` : "בטבלת הנאש היד הזו לא בטווח הפוש בשום עומק."} טווח הפוש כאן: ${L(pct(pctR((i) => (S.inPush(p.ante, p.b, i, p.st) ? 1 : 0))))} מהידיים.</p>
              ${grid13((i) => (S.inPush(p.ante, p.b, i, p.st) ? "in" : ""), p.i)}`,
            src: oc || out ? "נאש ב-chip EV, עם תיקון לשני משלמים מסימולציה שלנו (קירוב)" : S.ocSet(p.ante, p.b, p.st) ? "נאש ב-chip EV, והטווח עם תיקון לשני משלמים מסימולציה שלנו (קירוב)" : "נאש ב-chip EV - חישוב מדויק",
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
      const T = preTable(n, hero, p.st, p.ante, acts, cards, true);
      const toCall = p.st - p.cb;
      return {
        T, tags: [p.ante ? "טורניר עם אנטה" : "טורניר בלי אנטה", `ערימה ${p.st}BB`],
        q: "משלמים?", sub: `${posName(n, sh)} עשה אול-אין ${p.st}BB${sh < hero - 1 ? ", כל השאר קיפלו" : ""}`,
        opts: [["fold", "פולד"], ["call", "משלם", bbTxt(toCall)]],
        answer(a) {
          const e = S.evCall(p.i, p.b, p.st, p.ante, p.cb), d = e.ev - e.fold, right = d > 0 ? "call" : "fold", close = Math.abs(d) < CLOSE;
          const g = gradeEV(a, right, Math.abs(d), close);
          return Object.assign(g, {
            right, rightTxt: right === "call" ? "משלם" : "פולד", unit: "bb",
            why: close ? `שתי הפעולות כמעט שוות (${evTxt(d)}).` : `יש לך ${L(pct(e.eq))} מול הטווח שלו, וצריך ${L(pct(e.need))}. ${right === "call" ? "משלמים." : "מקפלים."}`,
            det: `<p>${posName(n, sh)} עושה כאן אול-אין עם בערך ${L(pct(e.rangePct))} מהידיים (טווח נאש). מול הטווח הזה ל-${k} יש ${L(pct(e.eq))} אקוויטי.</p>
              <p>המחיר: משלמים ${bbTxt(toCall)} כדי לזכות בקופה, אז צריך ${L(pct(e.need))}. ה-EV של תשלום: <b>${evTxt(e.ev)}</b>, פולד: <b>${evTxt(e.fold)}</b>.</p>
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
        T, tags: ["טורניר עם אנטה", `ערימה אפקטיבית ${p.e}BB`],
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
              <p>טווח הריסטיל המלא: ${L(pct(jamPct))} מהידיים. ידיים טובות לריסטיל: כאלה שמרוויחות מהפולד שלו ועדיין יש להן אקוויטי כשהוא משלם (אסים, K עם קיקר, זוגות). כאן משווים רק אול-אין מול פולד - עם חלק מהידיים יש גם תשלום, וזה תרגיל ההגנה מה-BB.</p>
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
      const T = preTable(n, hero, p.e, 1, acts, cards), short = p.e <= 25, ai = short || BBD.weights(p.g, p.o, p.e).jam > 1, to = Math.round(p.o * (short ? 2.75 : 4) * 10) / 10;
      const names = { fold: "פולד", call: "משלם", raise: short ? "רייז קטן" : "\u20663-bet\u2069", jam: "אול-אין" };
      const opts = [["fold", "פולד"], ["call", "משלם", bbTxt(p.o - 1)], ["raise", short ? "רייז" : "\u20663-bet\u2069", "ל-" + bbTxt(to)]];
      if (ai) opts.push(["jam", "אול-אין", bbTxt(p.e)]);
      return {
        T, tags: ["טורניר עם אנטה", `ערימה ${p.e}BB`],
        q: "מה עושים מה-BB?", sub: `${posName(n, a)} פתח ל-${p.o}BB, כולם קיפלו`,
        opts,
        answer(ch) {
          const B = BBD.weights(p.g, p.o, p.e), w = B.w[p.i], acts2 = opts.map((x) => x[0]);
          const best = acts2.slice().sort((x, y) => (w[y] || 0) - (w[x] || 0))[0], g = gradeWay(w, ch, best, { deep: short ? 0 : p.e });
          const need = (p.o - 1) / (p.o * 2 + 1.5);
          return Object.assign(g, {
            right: best, rightTxt: names[best], unit: "freq",
            why: `${k} כאן: ${mixTxt(w, names)}.`,
            det: `<p>מול פתיחה כזו ה-BB מקפל בערך <b>${Math.round(B.fold)}%</b> מהידיים, משלם ${Math.round(B.call)}%${B.raise > 0.5 ? `, ${names.raise} ${Math.round(B.raise)}%` : ""}${B.jam > 0.5 ? `, אול-אין ${Math.round(B.jam)}%` : ""}.</p>
              <p>כדי לשלם משקיעים ${bbTxt(p.o - 1)} בקופה של ${bbTxt(p.o * 2 + 1.5)}: צריך רק כ-${L(Math.round(need * 100) + "%")} אקוויטי. לכן עם אנטה ופתיחה קטנה מגנים רחב.${short ? " בעומק כזה רוב ה-3-bet הוא אול-אין." : ai ? " בעומק כזה חלק מה-3-bet הוא אול-אין, בעיקר עם זוגות ועם אסים." : ""}</p>
              <div class="legend">ירוק: ממשיכים תמיד · ירוק כהה: לפעמים</div>${grid13((i) => { const x = B.w[i], c = 1 - x.fold; return c >= 0.9 ? "in" : c > 0.1 ? "mx" : ""; }, p.i)}`,
            src: "החלוקה לידיים היא קירוב",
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
        T, tags: ["טורניר עם אנטה", "9 שחקנים", `ערימה ${p.e}BB`],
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
      const deep = Math.max(40, Math.ceil((p.bet + 10) / 10) * 10); // both players have more than the bet
      const T = { n: 2, hero: 0, seats: [{ st: deep, bet: 0 }, { st: deep - p.bet, bet: p.bet, bk: "rz", act: true }], pot: p.pot, potSub: "בקופה לפני ההימור", cards, board };
      return {
        T, tags: ["ריבר", "הדס-אפ"], opts,
        q: p.m ? "באיזו תדירות צריך להמשיך?" : "כמה אקוויטי צריך כדי לשלם?", sub: `היריב מהמר ${p.bet}BB לקופה של ${p.pot}BB`,
        answer(ch) {
          const v = +ch.slice(1), off = Math.abs(v - right);
          const g = v === right ? { grade: "best", loss: 0 } : { grade: off <= 3 ? "good" : off <= 8 ? "inacc" : "mistake", loss: 0 };
          return Object.assign(g, {
            right: "v" + right, rightTxt: right + "%", unit: "none",
            why: p.m ? `ממשיכים בערך ${L(right + "%")} מהפעמים: קופה חלקי (קופה + הימור) = ${L(`${p.pot} / ${p.pot + p.bet}`)}.` : `צריך ${L(right + "%")}: התשלום חלקי הקופה הסופית = ${L(`${p.bet} / ${p.pot + 2 * p.bet}`)}.`,
            det: p.m ? `<p>זו תדירות ההגנה המינימלית (MDF): אם תמשיך פחות מזה, כל בלוף שלו ירוויח אוטומטית. בפועל מגינים קצת פחות מול שחקנים שלא מבלפים מספיק.</p>` : `<p>הקופה הסופית אם תשלם: ${L(`${p.pot} + ${p.bet} + ${p.bet} = ${p.pot + 2 * p.bet}BB`)}. אתה שם ${bbTxt(p.bet)} מתוכה, אז צריך לנצח לפחות ${L(right + "%")} מהפעמים כדי שהתשלום לא יפסיד.</p><p>טעות נפוצה: לחלק את ההימור בקופה שלפני התשלום (${L(wrong1 + "%")}).</p>`,
            src: "חישוב מדויק",
          });
        },
      };
    },
  },
};
/* ---------- ICM: payouts and Malmuth-Harville equity ---------- */
// final-table payouts, % of the prize money still to be paid (a typical live MTT final table: 1st about 9x the 9th)
const FT_PAY = [100, 64, 46, 35, 27, 21, 16.5, 13.5, 11];
const payOf = (n) => { const a = FT_PAY.slice(0, n), t = a.reduce((x, y) => x + y, 0); return a.map((x) => (100 * x) / t); };
// Malmuth-Harville: the chance of each finish from stacks; returns each player's share of the prizes
function icmEq(stacks, prizes) {
  const n = stacks.length, out = new Array(n).fill(0), tot0 = stacks.reduce((a, b) => a + b, 0);
  const rec = (left, tot, place, p) => {
    if (place >= prizes.length || p < 1e-12) return;
    for (const k of left) {
      if (stacks[k] <= 0) continue;
      const q = p * (stacks[k] / tot);
      out[k] += q * prizes[place];
      rec(left.filter((x) => x !== k), tot - stacks[k], place + 1, q);
    }
  };
  rec([...Array(n).keys()], tot0, 0, 1);
  return out;
}
// the prize equity after a hand: a player left with 0 chips takes the lowest place still unpaid
function icmAfter(stacks, prizes) {
  const live = [], dead = [];
  stacks.forEach((s, k) => (s > 1e-9 ? live : dead).push(k));
  const out = new Array(stacks.length).fill(0);
  dead.forEach((k, j) => (out[k] = prizes[live.length + j] || 0));
  const eq = icmEq(live.map((k) => stacks[k]), prizes.slice(0, live.length));
  live.forEach((k, j) => (out[k] = eq[j]));
  return out;
}
const NAMES_N = { 2: ["SB", "BB"], 4: ["CO", "BTN", "SB", "BB"], 5: ["HJ", "CO", "BTN", "SB", "BB"], 6: POS6, 9: POS9 };

/* ---------- hand content (play like a pro, hand by hand) ---------- */
let CONTENT = null;
async function loadContent() { if (CONTENT) return CONTENT; const d = await api("/api/lab/content"); CONTENT = d.ok ? { pro: d.pro || [], hq: d.hq || [] } : { pro: [], hq: [] }; return CONTENT; }
const miniCard = (c) => `<span class="mc ${c[1] === "h" ? "red" : c[1] === "d" ? "dia" : c[1] === "c" ? "clb" : ""}">${c[0] === "T" ? "10" : c[0]}${SUIT[c[1]]}</span>`;
const hydrate = (x) => String(x || "").replace(/\{\{c:([^}]+)\}\}/g, (m, c) => `<span class="mcs">${c.trim().split(/\s+/).map(miniCard).join("")}</span>`).replace(/\{\{i:([^}]+)\}\}/g, (m, t) => L(t));
// a hand view instead of the table: the hero's cards, the board and the story
function handView(cards, board, ctx, extra) {
  return `<div class="hview"><div class="hv-row">${board && board.length ? `<div><div class="hv-l">הבורד</div><div class="hv-cards">${board.map(cardHTML).join("")}</div></div>` : ""}${cards && cards.length ? `<div><div class="hv-l">היד שלך</div><div class="hv-cards">${cards.map(cardHTML).join("")}</div></div>` : ""}</div>${extra || ""}<div class="hv-ctx">${ctx}</div></div>`;
}

Object.assign(DRILLS, {
  ftcall: {
    he: "תשלום בשולחן גמר (ICM)", prod: "icm", desc: "4-6 שחקנים בשולחן הגמר, מישהו עושה אול-אין ואתה ב-BB", lv: 2,
    gen(r) {
      const n = pick(r, [4, 5, 6]), st = []; for (let k = 0; k < n; k++) st.push(pick(r, [6, 8, 10, 12, 14, 16, 18, 20, 25, 30, 35, 40]));
      const sh = ri(r, 0, n - 2); st[sh] = pick(r, [6, 7, 8, 9, 10, 12, 14, 16, 18, 20]);
      if (st[n - 1] < 8) st[n - 1] = 8;
      const want = r() < 0.5, p0 = { n, st, sh };
      const i = pickHand(r, (i) => { const x = ftSolve(Object.assign({ i }, p0)), d = x.evCall - x.evFold; return ((d > 0) === want ? 3 : 1) * (Math.abs(d) < 0.15 ? 0.4 : Math.abs(d) < 4 ? 2 : 0.3); }, 30);
      return { n, st, sh, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = p.n, hero = n - 1, sb = n - 2, k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c)), x = ftSolve(p);
      const seats = p.st.map((s) => ({ st: s, f: false, bet: 0 }));
      seats[sb].bet = 0.5; seats[sb].st -= 0.5; seats[hero].bet = 1; seats[hero].st -= 2;
      for (let a = 0; a < hero; a++) if (a !== p.sh && a !== sb) { seats[a].f = true; seats[a].show = true; }
      seats[p.sh].bet = p.st[p.sh]; seats[p.sh].st = 0; seats[p.sh].bk = "ai"; seats[p.sh].act = true;
      if (p.sh !== sb && sb !== hero) { seats[sb].f = true; seats[sb].show = true; }
      const T = { n, hero, seats, pot: 0.5 + 1 + 1 + p.st[p.sh] - (p.sh === sb ? 0.5 : 0), potSub: `בקופה (כולל אנטה ${L("1BB")})`, cards };
      const pays = payOf(n);
      return {
        T, tags: ["שולחן גמר", `${n} שחקנים`, "ICM"], extra: `<div class="pays"><span class="pl">הפרסים</span>${pays.map((v, j) => `<span><b>${j + 1}</b> ${L(Math.round(v) + "%")}</span>`).join("")}</div>`,
        q: "משלמים?", sub: `${NAMES_N[n][p.sh]} עשה אול-אין ${p.st[p.sh]}BB, כל השאר קיפלו`,
        opts: [["fold", "פולד"], ["call", "משלם", bbTxt(x.toCall)]],
        answer(a) {
          const d = x.evCall - x.evFold, right = d > 0 ? "call" : "fold", close = Math.abs(d) < 0.15;
          const g = a === right ? { grade: "best", loss: 0 } : close ? { grade: "good", loss: 0 } : { grade: Math.abs(d) < 0.6 ? "inacc" : Math.abs(d) < 1.5 ? "mistake" : "blunder", loss: 0 };
          const chipRight = x.eq > x.needChip ? "call" : "fold";
          return Object.assign(g, {
            right, rightTxt: right === "call" ? "משלם" : "פולד", unit: "none",
            why: close ? `כמעט שוויון בכסף (${L((d >= 0 ? "+" : "") + d.toFixed(2) + "%")} מהפרסים).` : `יש לך ${L(pct(x.eq))} מול הטווח שלו. בצ'יפים צריך ${L(pct(x.needChip))}, אבל ב-ICM צריך ${L(pct(x.needIcm))}. ${right === "call" ? "משלמים." : "מקפלים."}`,
            det: `<p>${chipRight !== right ? `<b>כאן ICM הופך את ההחלטה:</b> לפי צ'יפים בלבד ${chipRight === "call" ? "משלמים" : "מקפלים"}. ` : ""}הפסד עולה לך יותר כסף ממה שזכייה מרוויחה, ולכן צריך יותר אקוויטי מהמחיר בצ'יפים (בבל פקטור ${L(x.bf.toFixed(2))}).</p>
              <p>כמה מהפרסים שווה כל תוצאה: פולד <b>${L(x.evFold.toFixed(1) + "%")}</b>, ניצחון ${L(x.win.toFixed(1) + "%")}, הפסד ${L(x.lose.toFixed(1) + "%")}. תשלום שווה בממוצע <b>${L(x.evCall.toFixed(1) + "%")}</b></p>
              <p>הטווח שלו: אול-אין לפי נאש ב-chip EV מ-${NAMES_N[n][p.sh]} בעומק ${L(x.effR + "BB")}, בערך ${L(pct(x.rangePct))} מהידיים.</p>
              <div class="legend">טווח האול-אין שלו:</div>${grid13((i) => (x.R[i] ? "in" : ""), p.i)}`,
            src: "ICM לפי Malmuth-Harville (חישוב מדויק על הערימות והפרסים). טווח האול-אין של היריב הוא נאש ב-chip EV, הנחה שלנו ולא פתרון ICM מלא",
          });
        },
      };
    },
  },
  prohand: {
    he: "ידיים של מקצוענים", prod: "pro", desc: "ההחלטה המרכזית מיד אמיתית, ומה המקצוען עשה", content: "pro",
    gen(r) { const L2 = (CONTENT && CONTENT.pro) || []; return { h: L2.length ? L2[Math.floor(r() * L2.length)].id : "" }; },
    build(p) {
      const H = ((CONTENT && CONTENT.pro) || []).find((x) => x.id === p.h); if (!H) return missingQ();
      const names = Object.fromEntries(H.opts);
      return {
        view: handView(H.cards, H.board, hydrate(H.ctx)), tags: [H.src || "יד אמיתית", LV_HE[H.lv] || ""].filter(Boolean),
        q: hydrate(H.q), sub: "", opts: H.opts.map(([k, t]) => [k, t === "משלם" ? "משלם" : t]),
        answer(a) {
          // the pro's line is one good answer; the alternatives the explanation also accepts (H.ok) count as good too
          const ok = (H.ok || []).includes(a), g = a === H.right ? { grade: "best", loss: 0 } : ok ? { grade: "good", loss: 0 } : { grade: "mistake", loss: 0 };
          return Object.assign(g, { right: H.right, rightTxt: names[H.right] === "משלם" ? "משלם" : names[H.right], unit: "none", why: a === H.right ? "זה מה שהמקצוען עשה." : ok ? `גם זה קו טוב. המקצוען בחר: ${names[H.right] === "משלם" ? "משלם" : names[H.right]} - זה מה שהוא בחר, לא הפעולה הנכונה היחידה.` : `המקצוען בחר: ${names[H.right] === "משלם" ? "משלם" : names[H.right]}.`, det: `<p>${hydrate(H.exp)}</p>${H.res ? `<p><b>מה קרה:</b> ${hydrate(H.res)}</p>` : ""}`, src: "יד אמיתית של שחקן חזק, עם ההסבר שלנו" });
        },
      };
    },
  },
  hq: {
    he: "יד אחרי יד", prod: "hand", desc: "יד שלמה, החלטה בכל שלב", content: "hq",
    // a run of hands: every street of a hand is one question
    items(r, n) {
      const L2 = ((CONTENT && CONTENT.hq) || []).slice(), out = [];
      for (let k = 0; k < n && L2.length; k++) { const H = L2.splice(Math.floor(r() * L2.length), 1)[0]; H.steps.forEach((s, j) => out.push({ mod: "hq", p: { h: H.id, s: j } })); }
      return out;
    },
    gen(r) { const L2 = (CONTENT && CONTENT.hq) || []; return L2.length ? { h: L2[Math.floor(r() * L2.length)].id, s: 0 } : { h: "", s: 0 }; },
    build(p) {
      const H = ((CONTENT && CONTENT.hq) || []).find((x) => x.id === p.h), st = H && H.steps[p.s]; if (!st) return missingQ();
      const extra = `<div class="hv-meta"><span class="tag">${esc(H.pos)}</span><span class="tag">${esc(H.vs)}</span><span class="tag">${esc(H.stack)}</span><span class="tag g">קופה ${esc(st.pot)}</span></div>`;
      return {
        view: handView(H.hero, st.board, p.s === 0 ? rd(esc(H.setup)) : rd(esc(st.ctx || H.setup)), extra), tags: [rd(esc(H.t)), `${p.s + 1}/${H.steps.length}`],
        q: rd(esc(st.q)), sub: "", opts: st.opts.map((o, j) => ["o" + j, rd(esc(o[0]))]),
        answer(a) {
          const j = +a.slice(1), o = st.opts[j], best = st.opts.reduce((b, x, k) => (x[1] > st.opts[b][1] ? k : b), 0);
          const g = { grade: o[1] >= 2 ? "best" : o[1] === 1 ? "inacc" : "mistake", loss: 0 };
          const last = p.s === H.steps.length - 1;
          return Object.assign(g, { right: "o" + best, rightTxt: rd(esc(st.opts[best][0])), unit: "none", why: rd(esc(o[2])),
            det: `${st.opts.filter((x, k) => k !== j).map((x) => `<p><b>${rd(esc(x[0]))}:</b>\u200f ${rd(esc(x[2]))}</p>`).join("")}${last && H.live ? `<p><b>בלייב:</b> ${rd(esc(H.live))}</p>` : ""}${last && H.lesson ? `<p><b>השיעור:</b> ${rd(esc(H.lesson))}</p>` : ""}`,
            src: "ידיים לדוגמה שלנו, עם ציון לכל אפשרות" });
        },
      };
    },
  },
});
/* ---------- topic homework: the coaching topics, a short question and an explanation after each answer ----------
   "tq" and the topic number. The questions come from the server (/api/lab/topic/<n>, or with an item of the review queue),
   and the server grades the answer. The order of the answers is shuffled every time a question is shown. */
const TQM = (m) => { const x = /^tq(\d{1,2})$/.exec(String(m || "")); return x ? +x[1] : 0; };
const TQX = {}, TQS = {};
// the math in a homework text sits between LRI and PDI marks: keep an expression with spaces on one line, and let a
// long one break only before "=" (17px bold on a small phone); "9BB" alone stays as it is, so the actions keep their English
const tqMath = (h) => String(h).replace(/\u2066([^\u2069]*)\u2069/g, (m, x) => !x.includes(" ") ? m : "\u2066" + (x.length > 22 ? x.split(/ (?==)/) : [x]).map((y) => `<span style="white-space:nowrap">${y}</span>`).join(" ") + "\u2069");
let PEND_TP = 0;
const tqTitle = (tid) => { const t = (CFG.topics || []).find((x) => x.id === tid); return t ? t.title : "נושא " + tid; };
function regTopics() {
  for (const t of CFG.topics || []) if (!DRILLS["tq" + t.id]) DRILLS["tq" + t.id] = {
    he: t.title, prod: "topics", desc: "שאלות על נושא האימון, עם הסבר אחרי כל תשובה", content: "tq", tq: t.id,
    gen() { return { t: t.id, id: "" }; },
    build(p) { return tqBuild(t.id, p); },
  };
}
const splitCards = (x) => String(x || "").match(/[2-9TJQKA][shdc]/g) || [];
const revList = (list) => { (list || []).forEach((r) => { if (r.x && r.x.id) TQX[r.x.id] = r.x; }); return list; };
function tqBuild(tid, p) {
  const S = TQX[p && p.id]; if (!S) return missingQ();
  const ord = S.opts.map((x, j) => j);
  for (let k = ord.length - 1; k > 0; k--) { const r = Math.floor(Math.random() * (k + 1)); [ord[k], ord[r]] = [ord[r], ord[k]]; }
  const cards = splitCards(S.cards), board = splitCards(S.board);
  const felt = cards.length || board.length ? `<div class="hview tqf"><div class="hv-row">${board.length ? `<div><div class="hv-l">הבורד</div><div class="hv-cards">${board.map(cardHTML).join("")}</div></div>` : ""}${cards.length ? `<div><div class="hv-l">${cards.length === 1 ? "הקלף שלך" : "היד שלך"}</div><div class="hv-cards">${cards.map(cardHTML).join("")}</div></div>` : ""}</div></div>` : "";
  return {
    view: `${felt}<div class="card tqq">${tqMath(rd(esc(S.q)))}</div>`, tags: ["נושא " + tid], q: "", sub: "",
    list: S.opts.length > 4 || S.opts.some((o) => String(o).length > 12), opts: ord.map((j) => ["o" + j, tqMath(rd(esc(S.opts[j])))]),
    answer(a) {
      const j = +String(a).slice(1), right = j === S.ans;
      return { grade: right ? "best" : "mistake", loss: 0, choice: j, label: right ? "נכון" : "לא נכון", ansLbl: "התשובה הנכונה", right: "o" + S.ans, rightTxt: tqMath(rd(esc(S.opts[S.ans]))), unit: "none", why: tqMath(rd(esc(S.why))), det: "", src: "" };
    },
  };
}
// the server's answer to a topic question: the homework count and the student's answers on the topic page
function tqGot(it, d) {
  const tid = TQM(it.mod), T = tid && TQS[tid]; if (!T || !d || !d.ok) return;
  if (d.hw) T.hw = d.hw;
  if (it.p && it.p.id) (T.mine = T.mine || {})[it.p.id] = d.right ? 1 : 0;
}
const bindOut = () => { if ($("out")) $("out").onclick = async () => { await api("/api/lab/logout", {}); ME = { signedIn: false }; history.pushState({}, "", "/lab"); route(); }; };
const lvList = (L2) => L2.map((l) => LV_HE[l]).join(", ").replace(/, ([^,]+)$/, " ו$1");
async function openTopic(tid, lv) {
  regTopics();
  if (location.pathname !== "/lab/hw/" + tid) history.pushState({}, "", "/lab/hw/" + tid);
  APP.innerHTML = '<div class="spin"></div>';
  const d = await api("/api/lab/topic/" + tid + (lv ? "?lv=" + lv : ""));
  if (!d.ok && d._status === 401) { ME = { signedIn: false }; PEND_TP = tid; return loginView(null); }
  if (!d.ok) return topicLocked(tid, d);
  d.spots.forEach((x) => (TQX[x.id] = x));
  TQS[tid] = d; topicView(tid);
}
function topicView(tid) {
  const d = TQS[tid], T = d.topic, co = !!d.coach, mine = d.mine || {}, hw = d.hw, ids = d.spots.map((x) => x.id);
  const done = co ? 0 : ids.filter((x) => x in mine).length, right = co ? 0 : ids.filter((x) => mine[x] === 1).length;
  const hwOpen = !co && hw && !hw.fin, pend = co ? ids : hwOpen ? ids.filter((x) => !hw.ids.includes(x)) : ids.filter((x) => !(x in mine));
  const started = hwOpen ? hw.k > 0 : done > 0, coTop = ME.coach && !practiceOn(), lvs = !co && d.lvs && d.lvs.length > 1 ? d.lvs : null;
  APP.innerHTML = (coTop ? coachTop() : topBar()) + `<div class="wrap"><div class="card tqp">
    <div class="tqtags"><span class="tag g">נושא ${T.id}</span><span class="tag">${co ? "רמת " : ""}${LV_HE[d.lv] || ""}</span>${co && d.hidden ? '<span class="tag y">מוסתר מהתלמידים</span>' : ""}</div>
    <h1>${esc(T.title)}</h1><p class="mu">${esc(T.sub)}</p>
    <div class="tqk"><b>המשימה אחרי האימון</b>${esc(T.task)}</div>
    <div class="tqk"><b>היעד לאימון הבא</b>${esc(T.kpi)}</div>
    ${co ? `<div class="chips" style="margin-top:14px">${T.levels.map((l) => `<button class="chip ${l === d.lv ? "on" : ""}" data-lv="${l}">${LV_HE[l]}</button>`).join("")}</div><p class="mu sm">תצוגה מקדימה: ${ids.length} שאלות ברמה הזאת, כמו שהתלמידים רואים אותן. התשובות לא נשמרות.</p>`
      : `${lvs ? `<div class="chips" style="margin-top:14px">${lvs.map((l) => `<button class="chip ${l === d.lv ? "on" : ""}" data-lv="${l}">שאלות ${LV_HE[l]}</button>`).join("")}</div>` : ""}<div class="tqst">${hw ? `<div><b>${hw.fin ? "הוגש" : L(hw.k + "/" + hw.n)}</b><span>שיעורי בית${hw.by ? " מאת " + esc(hw.by) : ""}${hw.fin ? "" : " · להגיש עד " + dateTxt(hw.due)}</span></div>` : ""}<div><b>${L(done + "/" + ids.length)}</b><span>שאלות שענית</span></div><div><b>${right}</b><span>תשובות נכונות</span></div></div>`}
    <div style="display:grid;gap:10px;margin-top:16px"><button class="btn pri full" id="tqGo">${co ? "לתצוגה מקדימה" : pend.length ? (started ? "להמשיך" : "להתחיל") : "לתרגל שוב"}</button><button class="btn full" id="tqHome">${coTop ? "לבית המאמן" : "לדף הבית"}</button></div>
  </div></div>`;
  if (coTop) bindTop(); else bindOut();
  APP.querySelectorAll("[data-lv]").forEach((b) => (b.onclick = () => openTopic(tid, +b.dataset.lv)));
  const runIds = pend.length ? pend : ids;
  $("tqGo").onclick = () => startRun({ tq: tid, title: T.title, preview: co, hw: hwOpen ? hw.id : "", list: runIds.map((id) => ({ mod: "tq" + tid, p: { t: tid, id } })) });
  $("tqHome").onclick = () => { history.pushState({}, "", "/lab"); route(); };
}
function topicLocked(tid, d) {
  const T = d.topic, why = d.locked;
  const msg = why === "hidden" ? "הנושא הזה לא זמין כרגע." : why === "level" && T ? `הנושא הזה נלמד ${T.levels.length > 1 ? "ברמות" : "ברמת"} ${lvList(T.levels)}.`
    : why === "buy" ? "הנושא הזה נפתח עם כרטיסיית אימונים. עם כרטיסייה, אחרי כל אימון חי מקבלים את השאלות של הנושא, וכל הנושאים של הרמה שלך פתוחים לתרגול." : d.error || "הנושא לא נמצא.";
  APP.innerHTML = topBar() + `<div class="wrap"><div class="card tqp">
    <div class="tqtags"><span class="tag">נושא ${tid}</span><span class="tag">נעול</span></div>
    <h1>${esc(T ? T.title : "שיעורי בית לפי נושא")}</h1>${T ? `<p class="mu">${esc(T.sub)}</p>` : ""}<p>${esc(msg)}</p>
    <div style="display:grid;gap:10px;margin-top:16px">${why === "buy" ? `<a class="btn pri full" style="text-decoration:none" href="${esc(d.buy || CFG.site || "#")}">לרכישת כרטיסייה</a>` : ""}<button class="btn full" id="tqHome">לדף הבית</button></div></div></div>`;
  bindOut(); $("tqHome").onclick = () => { history.pushState({}, "", "/lab"); route(); };
}
// the end of a topic run: the score, what to go over again, the task after the session
async function tqSummary() {
  const o = RUN.o, tid = o.tq, res = RUN.res, n = res.length;
  if (RUN.post) { APP.innerHTML = '<div class="spin"></div>'; await Promise.race([RUN.post, new Promise((r) => setTimeout(r, 2500))]); }
  if (!RUN) return;
  const d = TQS[tid] || {}, T = d.topic || { title: o.title || tqTitle(tid), task: "", kpi: "" }, hw = d.hw;
  const ok = res.filter((r) => r.grade === "best").length, pct = n ? Math.round((100 * ok) / n) : 0;
  const bad = res.filter((r) => r.grade !== "best").map((r) => TQX[r.p && r.p.id]).filter(Boolean);
  APP.innerHTML = `<div class="sum">
    <div class="mu">${esc(T.title)}${o.preview ? " · תצוגה מקדימה" : ""}</div>
    <div class="big">${pct}</div><div class="mu">ציון: ${ok} מתוך ${n} תשובות נכונות</div>
    <p>${pct >= 90 ? "שליטה טובה בנושא." : pct >= 70 ? "בסיס טוב בנושא, עם כמה דברים לחזק." : "כדאי לעבור שוב על ההסברים ולנסות שוב."}</p>
    ${o.preview || !hw ? "" : hw.fin ? `<p><b>שיעורי הבית הוגשו.</b></p>` : o.hw ? `<p class="mu sm">בשיעורי הבית ענית על ${L(hw.k + "/" + hw.n)} שאלות. להגיש עד ${dateTxt(hw.due)}.</p>` : ""}
    ${bad.length ? `<div class="card tqr"><h2>מה לחזור עליו</h2>${bad.map((S) => `<div class="tqri"><div>${esc(S.q)}</div><div class="mu sm">התשובה הנכונה: <b>${esc(S.opts[S.ans])}</b></div></div>`).join("")}${!o.preview && ME && ME.signedIn ? `<p class="mu sm" style="margin:8px 0 0">השאלות האלה נכנסו לחזרה על טעויות. הן יחזרו בעוד 10 דקות, ואחר כך במרווחים הולכים וגדלים.</p>` : ""}</div>` : ""}
    ${T.task ? `<div class="card tqr"><h2>המשימה אחרי האימון</h2><div>${esc(T.task)}</div>${T.kpi ? `<div class="mu sm" style="margin-top:6px">היעד לאימון הבא: ${esc(T.kpi)}</div>` : ""}</div>` : ""}
    <div style="display:grid;gap:10px;margin-top:18px"><button class="btn pri full" id="sTopic">חזרה לנושא</button><button class="btn full" id="sHome">${ME && ME.coach && !practiceOn() ? "לבית המאמן" : "לדף הבית"}</button></div></div>`;
  $("sTopic").onclick = () => { RUN = null; openTopic(tid, o.preview || (d.lvs && d.lvs.length > 1) ? d.lv : 0); };
  $("sHome").onclick = () => { RUN = null; history.pushState({}, "", "/lab"); route(); };
}
// the topics on the student's home: open ones with progress, the rest locked (with the way to open them)
async function loadTopics() {
  const d = await api("/api/lab/topics"), el = $("topics"); if (!el) return;
  if (!d.ok || !d.topics || !d.topics.length) { const sec = $("topicsSec"); if (sec) sec.remove(); el.remove(); return; }
  const co = !!d.coach;
  el.innerHTML = d.topics.map((t) => {
    const open = co || t.open, pg = t.prog || { n: 0, done: 0, right: 0 }, hwo = t.hw && !t.hw.fin;
    const st = co ? "ברמות " + lvList(t.levels) : !open ? (t.why === "level" ? `נלמד ${t.levels.length > 1 ? "ברמות" : "ברמת"} ${lvList(t.levels)}` : "נפתח עם כרטיסיית אימונים")
      : hwo ? `שיעורי בית: ${L(t.hw.k + "/" + t.hw.n)} · להגיש עד ${dateTxt(t.hw.due)}` : pg.done ? `${L(pg.done + "/" + pg.n)} שאלות · ${pg.right} נכונות` : `${pg.n} שאלות`;
    // a top student: the advanced questions of the topic too
    const mr = !co && open ? (t.more || []).map((m) => ` · ${m.done ? L(m.done + "/" + m.n) + " שאלות" : "ועוד " + m.n + " שאלות"} של ${LV_HE[m.lv]}`).join("") : "";
    return `<div class="card tqc ${open ? "" : "locked"}"><div><div class="t"><span class="tqn">${t.id}</span><span>${esc(t.title)}</span></div><div class="s">${st}${mr}</div></div>${open ? `<button class="btn ${hwo ? "pri" : ""}" data-tp="${t.id}">${hwo ? (t.hw.k ? "להמשיך" : "להתחיל") : pg.done ? "לנושא" : "להתחיל"}</button>` : `<span class="tag">נעול</span>`}</div>`;
  }).join("") + (d.mode === "teaser" && d.topics.some((t) => !t.open && t.why === "buy") ? `<div class="card tqbuy"><div><b>כל הנושאים נפתחים עם כרטיסיית אימונים</b><div class="mu sm">אחרי כל אימון חי מקבלים את השאלות של הנושא, וכל הנושאים של הרמה שלך פתוחים לתרגול.</div></div><a class="btn pri" style="text-decoration:none" href="${esc(d.buy || CFG.site || "#")}">לרכישת כרטיסייה</a></div>` : "");
  el.querySelectorAll("[data-tp]").forEach((b) => (b.onclick = () => openTopic(+b.dataset.tp)));
}
function missingQ() { return { view: handView([], [], "היד לא נמצאה"), tags: [], q: "", sub: "", opts: [["skip", "הבא"]], answer() { return { grade: "good", loss: 0, right: "skip", rightTxt: "", unit: "none", why: "", det: "", src: "" }; } }; }
/* ---------- more drills: equity vs a range, combinatorics, painting a range, facing a \u20663-bet\u2069 ---------- */
// every concrete two-card combo of a class like "AKs", "AKo", "AK", "QQ"
function comboList(cls) {
  const a = cls[0], b = cls[1], t = cls[2] || "", out = [];
  for (const x of "shdc") for (const y of "shdc") {
    if (a === b) { if (x < y) out.push([a + x, b + y]); continue; }
    if (t === "s" && x !== y) continue; if (t === "o" && x === y) continue;
    out.push([a + x, b + y]);
  }
  return out;
}
const comboLeft = (cls, dead) => comboList(cls).filter(([x, y]) => !dead.includes(x) && !dead.includes(y)).length;
function dealCards(r, n, used) { const u = new Set(used || []), out = []; while (out.length < n) { const c = RK[Math.floor(r() * 13)] + "shdc"[Math.floor(r() * 4)]; if (!u.has(c)) { u.add(c); out.push(c); } } return out; }
const COMBO_CLS = ["AA", "KK", "QQ", "JJ", "TT", "99", "AKo", "AKs", "AQo", "AQs", "KQo", "KQs", "AJs", "KJs", "QJs", "JTs", "AK", "AQ", "KQ"];
// answer options around the right number, distinct and in range
function numOpts(right, cands, lo, hi, gap) { const set = [right]; for (const v of cands) if (v >= lo && v <= hi && set.every((x) => Math.abs(x - v) >= gap) && set.length < 4) set.push(v); return set.sort((a, b) => a - b); }
// the opener facing a \u20663-bet\u2069 at 100BB: weights from the range tables (DR.F3), wider vs a blind or late \u20663-bet\u2069
function v3W(me, three, k) {
  const ip = three === "SB" || three === "BB", T = DR.F3[ip ? "IP" : "OOP"];
  let wv = wIn(T[0], k), wb = wIn(T[1], k), wc = wIn(T[2], k);
  if (three === "SB" || three === "BB" || three === "BTN" || me === "BTN" || me === "CO") { wc = Math.max(wc, wIn(DR.F3wide, k)); if (/^(JJ|AQs)$/.test(k)) wv = Math.max(wv, 0.4); }
  const raise = Math.min(1, wv + wb), call = Math.min(wc, 1 - raise);
  return { raise, call, fold: Math.max(0, 1 - raise - call), value: wv, bluff: wb };
}
// the same spot in a tournament with an ante, 20-40BB (T3.face in the engine): the sizes are the ones the shares were published for
const V3 = { seat: { EP: 0, HJ: 4, CO: 5, BTN: 6, BB: 8 }, open: 2.2, IP: { 20: 5, 25: 5.5, 30: 6, 40: 7 }, BB: { 20: 6, 25: 6.5, 30: 7, 40: 9 } };
const v3Size = (p) => (V3[p.three] || V3.IP)[p.e];
const v3T = (p) => T3.face(p.me, p.three, v3Size(p), V3.open, p.e, 8 - V3.seat[p.me]);
function v3Tour(p) {
  const n = 9, a = V3.seat[p.me], t = V3.seat[p.three], k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c)), blind = p.three === "BB", to = v3Size(p);
  const acts = foldsUpTo(0, a).concat([[a, "r", V3.open]]).concat(foldsUpTo(a + 1, t)).concat([[t, "r", to]]).concat(foldsUpTo(t + 1, n));
  const T = preTable(n, a, p.e, 1, acts, cards); T.seats[a].act = false; T.seats[a].bk = "";
  const HE = { fold: "פולד", call: "משלם", jam: "אול-אין" };
  return {
    T, tags: ["טורניר עם אנטה", `ערימה ${p.e}BB`, blind ? "תשחק בעמדה" : "תשחק בלי עמדה"],
    q: "מה עושים מול \u20663-bet\u2069?", sub: `פתחת מ-${posName(n, a)} ל-${bbTxt(V3.open)}, ${posName(n, t)} עשה \u20663-bet\u2069 ל-${bbTxt(to)}`,
    opts: [["fold", "פולד"], ["call", "משלם", bbTxt(to - V3.open)], ["jam", "אול-אין", bbTxt(p.e)]],
    answer(ch) {
      const F = v3T(p), x = F.w[p.i], w = { fold: x.fold, call: x.call, raise: x.jam }, W = { fold: x.fold, call: x.call, jam: x.jam };
      const best = ["fold", "call", "jam"].sort((u, v) => W[v] - W[u])[0], g = gradeWay(w, ch === "jam" ? "raise" : ch, best === "jam" ? "raise" : best), need = (to - V3.open) / (T.pot + to - V3.open);
      return Object.assign(g, {
        right: best, rightTxt: HE[best], unit: "freq", why: `${k} כאן: ${mixTxt(W, HE)}.`,
        det: `<p>מתוך הידיים שפתחת מקפלים כאן בערך <b>${Math.round(F.fold)}%</b>, משלמים עם ${Math.round(F.call)}%, ואול-אין עם ${Math.round(F.jam)}%. בעומק הזה ה-\u20664-bet\u2069 הוא אול-אין.</p>
          <p>כדי לשלם משקיעים ${bbTxt(to - V3.open)} בקופה של ${bbTxt(T.pot + to - V3.open)}: צריך כ-${L(Math.round(need * 100) + "%")} אקוויטי. ${blind ? "אתה בעמדה אחרי הפלופ, אז ידיים סוטד וזוגות מממשים טוב את האקוויטי." : "בלי עמדה קשה יותר לממש אקוויטי, אז קודם כל מקפלים ידיים אופסוט חלשות, כמו A7o ו-K9o."}</p>
          <div class="legend">ירוק: ממשיכים תמיד · ירוק כהה: לפעמים</div>${grid13((j) => { if (!(F.O[j] > 0.05)) return ""; const c = 1 - F.w[j].fold; return c >= 0.9 ? "in" : c > 0.1 ? "mx" : ""; }, p.i)}`,
        src: "התדירויות לפי פתרונות סולבר שפורסמו. החלוקה לידיים היא קירוב",
      });
    },
  };
}
// painting: the painted cells live here while the question is open
let PAINT = null;
function paintGrid(sel) {
  let h = '<div class="grid13 paint" id="pg">';
  for (let r = 12; r >= 0; r--) for (let c = 12; c >= 0; c--) { const k = r === c ? RK[r] + RK[r] : r > c ? RK[r] + RK[c] + "s" : RK[c] + RK[r] + "o", i = S.idxOf[k]; h += `<div data-i="${i}" class="${sel.has(i) ? "in" : ""}">${k}</div>`; }
  return h + "</div>";
}
function paintMount() {
  const g = $("pg"); if (!g) return;
  let down = false, mode = true;
  const cnt = () => { const el = $("pgc"); if (el) el.textContent = Math.round(pctR((i) => (PAINT.has(i) ? 1 : 0)) * 100) + "%"; };
  const set = (el) => { if (!el || el.dataset.i == null || (RUN && RUN.done)) return; const i = +el.dataset.i; if (mode) PAINT.add(i); else PAINT.delete(i); el.classList.toggle("in", mode); cnt(); };
  g.addEventListener("pointerdown", (e) => { const el = e.target.closest("[data-i]"); if (!el) return; e.preventDefault(); down = true; mode = !PAINT.has(+el.dataset.i); set(el); });
  g.addEventListener("pointermove", (e) => { if (!down) return; set(document.elementFromPoint(e.clientX, e.clientY)?.closest?.("#pg [data-i]")); });
  window.addEventListener("pointerup", () => (down = false));
  const clr = $("pgclr"); if (clr) clr.onclick = () => { if (RUN && RUN.done) return; PAINT.clear(); g.querySelectorAll(".in").forEach((x) => x.classList.remove("in")); cnt(); };
}

Object.assign(DRILLS, {
  eqrange: {
    he: "אקוויטי מול טווח", prod: "odds", tier: 2, desc: "כמה אקוויטי יש ליד שלך מול טווח האול-אין שלו",
    gen(r) {
      const b = pick(r, [1, 2, 3, 4, 5, 6, 7, 8]), st = pick(r, [6, 8, 10, 12, 15, 20]);
      const i = pickHand(r, (i) => { const e = S.eqVs(i, S.rangeOf((j) => S.inPush(1, b, j, st))).eq; return e > 0.28 && e < 0.72 ? 2 : 0.4; });
      return { b, st, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = p.b >= 5 ? 9 : 6, sh = n - 1 - p.b, hero = n - 1, k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const T = preTable(n, hero, p.st, 1, foldsUpTo(0, sh).concat([[sh, "j", p.st]]).concat(foldsUpTo(sh + 1, hero)), cards, true);
      const e = S.evCall(p.i, p.b, p.st, 1, 1), right = Math.round(e.eq * 100);
      const opts = numOpts(right, [right + 10, right - 10, right + 18, right - 18, right + 25, right - 25], 3, 97, 7).map((v) => ["v" + v, L(v + "%")]);
      return {
        T, tags: ["טורניר עם אנטה", `ערימה ${p.st}BB`],
        q: "כמה אקוויטי יש לך מול הטווח שלו?", sub: `${posName(n, sh)} עשה אול-אין ${p.st}BB${sh < hero - 1 ? ", כל השאר קיפלו" : ""}`, opts,
        answer(a) {
          const v = +a.slice(1), off = Math.abs(v - right);
          const g = { grade: v === right ? "best" : off <= 5 ? "good" : off <= 12 ? "inacc" : "mistake", loss: 0 };
          const call = e.ev > e.fold;
          return Object.assign(g, {
            right: "v" + right, rightTxt: right + "%", unit: "none",
            why: `ל-${k} יש ${L(right + "%")} מול הטווח שלו. צריך ${L(pct(e.need))} כדי לשלם, אז ${call ? "משלמים" : "מקפלים"}.`,
            det: `<p>${posName(n, sh)} עושה אול-אין ב-${p.st}BB עם בערך ${L(pct(e.rangePct))} מהידיים (טווח נאש). אקוויטי מול טווח הוא הממוצע מול כל היד שהוא יכול להחזיק, לפי מספר הקומבינציות של כל יד.</p>
              <p>מה זה אומר: משלמים ${bbTxt(p.st - 1)}, צריך ${L(pct(e.need))}, ויש ${L(pct(e.eq))}. ${L("EV")} של תשלום: <b>${evTxt(e.ev)}</b>, פולד: <b>${evTxt(e.fold)}</b>.</p>
              <div class="legend">טווח האול-אין שלו:</div>${grid13((i) => (S.inPush(1, p.b, i, p.st) ? "in" : ""), p.i)}`,
            src: "חישוב מדויק מול טווח נאש (chip EV)",
          });
        },
      };
    },
  },
  combos: {
    he: "קומבינטוריקה", prod: "odds", tier: 3, desc: "לספור קומבינציות עם בלוקרים, ויחס ואליו מול בלופים",
    gen(r) {
      if (r() < 0.65) for (let t = 0; t < 40; t++) {
        const board = dealCards(r, 3), hero = dealCards(r, 2, board), cls = pick(r, COMBO_CLS);
        if (comboLeft(cls, board.concat(hero)) !== comboList(cls).length || r() < 0.2) return { kd: "n", board, hero, cls };
      }
      return { kd: "b", board: dealCards(r, 5), pot: pick(r, [10, 12, 16, 20, 24]), f: pick(r, [0.5, 0.75, 1, 1.5]) };
    },
    build(p) {
      if (p.kd === "n") {
        const full = comboList(p.cls).length, n = comboLeft(p.cls, p.board.concat(p.hero));
        const nm = p.cls.length === 2 && p.cls[0] !== p.cls[1] ? `${L(p.cls)} (סוטד ואופסוט)` : L(p.cls);
        const opts = numOpts(n, [n - 1, n + 1, n - 2, n + 2, n - 3, n + 3, full], 0, 16, 1).map((x) => ["v" + x, L(String(x))]);
        return {
          view: handView(p.hero, p.board, `אתה מחזיק את הקלפים שלך ובבורד 3 קלפים. כמה קומבינציות של ${nm} יכולות להיות ליריב?`), tags: ["פלופ", "בלוקרים"],
          q: "כמה קומבינציות?", sub: "", opts,
          answer(a) {
            const v = +a.slice(1), g = { grade: v === n ? "best" : Math.abs(v - n) === 1 ? "inacc" : "mistake", loss: 0 };
            return Object.assign(g, {
              right: "v" + n, rightTxt: String(n), unit: "none",
              why: `בלי בלוקרים יש ל-${L(p.cls)} ${L(String(full))} קומבינציות. אחרי הקלפים שרואים (שלך ושל הבורד) נשארו ${L(String(n))}.`,
              det: `<p>זוג: 6 קומבינציות. כל קלף שרואים מהדרגה שלו משאיר 3, ושני קלפים משאירים 1. יד לא זוג: 16 (4 סוטד, 12 אופסוט). קלף שרואים מאחת הדרגות משאיר 12.</p>`,
              src: "חישוב מדויק",
            });
          },
        };
      }
      const bet = Math.round(p.pot * p.f), right = Math.round((100 * bet) / (p.pot + 2 * bet));
      const opts = numOpts(right, [right - 10, right + 10, right - 17, right + 17, right + 25], 3, 70, 6).map((x) => ["v" + x, L(x + "%")]);
      return {
        view: handView([], p.board, `ריבר. בקופה ${bbTxt(p.pot)} ואתה מהמר ${bbTxt(bet)} עם טווח פולרייזד: ידיים חזקות ובלופים.`), tags: ["ריבר", "יחס ואליו מול בלופים"],
        q: "איזה חלק מהטווח צריך להיות בלופים?", sub: "כדי שליריב לא ישנה אם הוא משלם או מקפל", opts,
        answer(a) {
          const v = +a.slice(1), g = { grade: v === right ? "best" : Math.abs(v - right) <= 6 ? "good" : Math.abs(v - right) <= 12 ? "inacc" : "mistake", loss: 0 };
          const value = 12, bl = Math.round((value * right) / (100 - right));
          return Object.assign(g, {
            right: "v" + right, rightTxt: right + "%", unit: "none",
            why: `היריב משלם ${bbTxt(bet)} כדי לזכות ב-${bbTxt(p.pot + 2 * bet)}, אז הוא צריך ${L(right + "%")}. כשהבלופים הם בדיוק ${L(right + "%")} מהטווח, התשלום שלו לא מרוויח ולא מפסיד.`,
            det: `<p>בפועל: על כל ${L(String(value))} קומבינציות של ואליו אפשר להוסיף בערך ${L(String(bl))} קומבינציות של בלוף. ככל שההימור גדול יותר, המחיר שלו גרוע יותר, ואפשר לבלף יותר.</p><p>מול שחקן שמשלם יותר מדי מורידים בלופים. מול שחקן שמקפל יותר מדי מוסיפים.</p>`,
            src: "חישוב מדויק",
          });
        },
      };
    },
  },
  paint: {
    he: "צביעת טווחים", prod: "ranges", desc: "צובעים את כל הטווח על הגריד ומקבלים ציון",
    gen(r) {
      if (r() < 0.5) return { kd: "push", b: pick(r, [1, 2, 3, 4, 5, 6, 7, 8]), st: pick(r, [6, 8, 10, 12, 15]) };
      return { kd: "open", b: pick(r, [2, 3, 4, 5, 6, 7, 8]), e: pick(r, [25, 30, 40, 50, 60]) };
    },
    build(p) {
      const n = 9, hero = n - 1 - p.b, push = p.kd === "push";
      const tw = (i) => (push ? (S.inPush(1, p.b, i, p.st) ? 1 : 0) : LIVE.open(p.b, p.e).m[S.classes[i]] || 0);
      PAINT = new Set();
      const sub = rd(push ? `${posName(n, hero)}, ${p.st}BB, כולם קיפלו אליך. צבע את כל הידיים שעושים איתן אול-אין.` : `${posName(n, hero)}, ${p.e}BB, כולם קיפלו אליך. צבע את כל הידיים שפותחים איתן.`);
      return {
        view: `<div class="pwrap"><div class="pbar"><span>צבעת <b id="pgc" class="ltr">0%</b> מהידיים</span><button class="btn sm2" id="pgclr">ניקוי</button></div>${paintGrid(PAINT)}</div>`,
        mount: paintMount, tags: ["טורניר עם אנטה", "9 שחקנים", `ערימה ${push ? p.st : p.e}BB`],
        q: push ? "צבע את טווח האול-אין" : "צבע את טווח הפתיחה", sub, opts: [["done", "בדיקה"]],
        answer() {
          let inter = 0, uni = 0, miss = 0, extra = 0;
          for (let i = 0; i < S.N; i++) { const w = tw(i), x = PAINT.has(i) ? 1 : 0, c = S.nCombos[i]; inter += c * Math.min(w, x); uni += c * Math.max(w, x); if (w >= 0.5 && !x) miss++; if (w < 0.5 && x) extra++; }
          const acc = uni ? inter / uni : 1, sc = Math.round(acc * 100);
          const g = { grade: acc >= 0.9 ? "best" : acc >= 0.8 ? "good" : acc >= 0.65 ? "inacc" : acc >= 0.45 ? "mistake" : "blunder", loss: 0 };
          const tp = Math.round(pctR(tw) * 100), mp = Math.round(pctR((i) => (PAINT.has(i) ? 1 : 0)) * 100);
          return Object.assign(g, {
            right: "done", rightTxt: "", unit: "none",
            why: `התאמה של ${L(sc + "%")} לטווח. הטווח הנכון הוא בערך ${L(tp + "%")} מהידיים, וצבעת ${L(mp + "%")}.${miss ? ` חסרות ${L(String(miss))} ידיים.` : ""}${extra ? ` ${L(String(extra))} ידיים מיותרות.` : ""}`,
            det: `<div class="legend"><span class="lg-k in"></span>צבעת ונכון <span class="lg-k miss"></span>חסר <span class="lg-k ext"></span>מיותר <span class="lg-k mx"></span>יד מעורבת</div>${grid13((i) => { const w = tw(i), x = PAINT.has(i); return w > 0.05 && w < 0.95 ? "mx" : w >= 0.95 ? (x ? "in" : "miss") : x ? "ext" : ""; })}
              <p>${push ? "בטווח פוש לפי נאש ידיים עם אס וזוגות נכנסות ראשונות, ואחריהן ידיים סוטד מחוברות. ככל שיש פחות שחקנים אחריך, הטווח רחב יותר." : "ככל שהעמדה מאוחרת יותר, הטווח רחב יותר: ידיים סוטד וידיים עם אס נכנסות קודם, ואופסוט חלשות אחרונות."} ידיים מעורבות נספרות לפי התדירות שלהן.</p>`,
            src: push ? "נאש ב-chip EV - חישוב מדויק" : "טבלאות פתיחה מפורסמות לטורנירים עם אנטה (8-9 שחקנים), בעיבוד שלנו - קירוב",
          });
        },
      };
    },
  },
  cashopen: {
    he: "קאש: פתיחה לפי עמדה", prod: "ranges", desc: "קאש 6 שחקנים, 100BB, בלי אנטה, כולם קיפלו אליך",
    gen(r) {
      const pos = pick(r, ["EP", "HJ", "CO", "BTN", "SB"]), T = DR.RFI[pos];
      const i = pickHand(r, (i) => { const k = S.classes[i], w = T[k] || 0; return w > 0 && w < 1 ? 3 : w >= 1 ? 1.2 : (DR.RFI.BTN[k] || 0) > 0 ? 1 : 0.15; });
      return { pos, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = 6, hero = { EP: 0, HJ: 1, CO: 2, BTN: 3, SB: 4 }[p.pos], k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const T = preTable(n, hero, 100, 0, foldsUpTo(0, hero), cards);
      return {
        T, tags: ["קאש", "6 שחקנים", "100BB"],
        q: "פותחים?", sub: hero === 0 ? "אתה ראשון לדבר" : `כולם קיפלו אליך ב-${posName(n, hero)}`,
        opts: [["fold", "פולד"], ["raise", "רייז", "ל-" + bbTxt(hero === 4 ? 3 : 2.5)]],
        answer(ch) {
          const M = DR.RFI[p.pos], wr = M[k] || 0, w = { raise: wr, fold: 1 - wr }, best = wr >= 0.5 ? "raise" : "fold", g = gradeFreq(w, ch, best);
          let tot = 0, inR = 0; for (let j = 0; j < S.N; j++) { const kk = S.classes[j], c = kk.length === 2 ? 6 : kk[2] === "s" ? 4 : 12; tot += c; inR += c * (M[kk] || 0); }
          return Object.assign(g, {
            right: best, rightTxt: best === "raise" ? "רייז" : "פולד", unit: "freq",
            why: wr >= 0.95 ? `${k} בטווח הפתיחה מ-${posName(n, hero)}.` : wr <= 0.05 ? `${k} מחוץ לטווח הפתיחה מ-${posName(n, hero)}.` : `${k} על הגבול: פותחים בערך ${Math.round(wr * 100)}% מהפעמים.`,
            det: `<p>מ-${posName(n, hero)} בקאש 100BB פותחים בערך <b>${L(Math.round((100 * inR) / tot) + "%")}</b> מהידיים. נשארו ${5 - hero} שחקנים אחריך: ככל שיש פחות, הטווח רחב יותר. בלי אנטה הקופה קטנה יותר מבטורניר, אז הטווחים צרים יותר.</p>
              <div class="legend">ירוק: פותחים תמיד · ירוק כהה: לפעמים</div>${grid13((j) => { const x = M[S.classes[j]] || 0; return x >= 0.9 ? "in" : x > 0.1 ? "mx" : ""; }, p.i)}`,
            src: "טבלאות טווחים מפורסמות לקאש 6 שחקנים ב-100BB, בעיבוד שלנו - קירוב",
          });
        },
      };
    },
  },
  cashvs: {
    he: "קאש: מול פתיחה", prod: "ranges", desc: "קאש 100BB: פולד, משלם או \u20663-bet\u2069 מול פתיחה", tier: 2,
    gen(r) {
      const op = pick(r, ["EP", "HJ", "CO", "BTN", "SB"]), AFTER = { EP: ["HJ", "CO", "BTN"], HJ: ["CO", "BTN"], CO: ["BTN"], BTN: [], SB: [] };
      const me = pick(r, (op === "SB" ? ["BB"] : ["SB", "BB"]).concat(AFTER[op], AFTER[op]).filter((x) => !(op === "SB" && x === "SB")));
      const g = me === "BB" || me === "SB" ? me : "IP", V = DR.VS[g + ":" + op];
      const i = pickHand(r, (i) => { const k = S.classes[i], a = (V[0][k] || 0) + (V[1][k] || 0); return a > 0 && a < 1 ? 3 : a >= 1 ? 1.2 : (DR.RFI.BTN[k] || 0) > 0 ? 1 : 0.15; });
      return { op, me, g, i, c: ri(r, 1, 1e6) };
    },
    build(p) {
      const n = 6, IX = { EP: 0, HJ: 1, CO: 2, BTN: 3, SB: 4, BB: 5 }, a = IX[p.op], hero = IX[p.me], k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const open = a === 4 ? 3 : 2.5, to = p.g === "IP" ? 7.5 : a === 4 ? 9 : 11;
      const T = preTable(n, hero, 100, 0, foldsUpTo(0, a).concat([[a, "r", open]]).concat(foldsUpTo(a + 1, hero)), cards);
      const HE = { fold: "פולד", call: "משלם", raise: "\u20663-bet\u2069" };
      const wOf = (kk) => { const V = DR.VS[p.g + ":" + p.op]; let t = V[0][kk] || 0, c = V[1][kk] || 0; if (t + c > 1) { const z = t + c; t /= z; c /= z; } return { raise: t, call: c, fold: Math.max(0, 1 - t - c) }; };
      const paid = hero === 5 ? 1 : hero === 4 ? 0.5 : 0, need = (open - paid) / (1.5 + open + open - paid);
      return {
        T, tags: ["קאש", "6 שחקנים", "100BB", p.g === "IP" ? "תשחק בעמדה" : "תשחק בלי עמדה"],
        q: "מה עושים מול הפתיחה?", sub: `${posName(n, a)} פתח ל-${bbTxt(open)}, כולם קיפלו אליך ב-${posName(n, hero)}`,
        opts: [["fold", "פולד"], ["call", "משלם", bbTxt(open - paid)], ["raise", "\u20663-bet\u2069", "ל-" + bbTxt(to)]],
        answer(ch) {
          const w = wOf(k), best = ["fold", "call", "raise"].sort((x, y) => w[y] - w[x])[0], g = gradeFreq(w, ch, best);
          return Object.assign(g, {
            right: best, rightTxt: HE[best], unit: "freq",
            why: `${k} כאן: ${mixTxt(w, HE)}.`,
            det: `<p>${p.g === "IP" ? "בעמדה אחרי הפותח אפשר לשלם עם ידיים שמממשות טוב אחרי הפלופ (זוגות, סוטד מחוברים). ה-\u20663-bet\u2069 בנוי מידיים חזקות ומעט בלופים עם אס קטן סוטד." : p.g === "BB" ? `ב-BB כבר שמת ${L("1BB")}: משלמים ${bbTxt(open - paid)} כדי לזכות בקופה של ${bbTxt(1.5 + open + open - paid)}, צריך כ-${L(Math.round(need * 100) + "%")} אקוויטי. לכן מגנים רחב, אבל בלי עמדה אחרי הפלופ.` : "מה-SB תשחק בלי עמדה וה-BB עוד מדבר אחריך, אז משלמים מעט ומעדיפים \u20663-bet\u2069 או פולד."}</p>
              <div class="legend">ירוק: \u20663-bet\u2069 לרוב · ירוק כהה: משלמים לרוב</div>${grid13((j) => { const x = wOf(S.classes[j]); return x.raise >= 0.5 ? "in" : x.call >= 0.5 ? "mx" : ""; }, p.i)}`,
            src: "טבלאות טווחים מפורסמות לקאש 6 שחקנים ב-100BB (פתיחה ל-2.5BB, \u20663-bet\u2069 ל-3x בעמדה ו-4x בלי עמדה), בעיבוד שלנו - קירוב",
          });
        },
      };
    },
  },
  vs3bet: {
    he: "מול \u20663-bet\u2069", prod: "ranges", tier: 2, desc: "פתחת וקיבלת \u20663-bet\u2069, בטורניר ובקאש",
    gen(r) {
      const ev = ["EP", "HJ", "CO", "BTN"], me = pick(r, ev), toBlind = me === "BTN" || r() < 0.5, tour = r() < 0.67;
      // two of three questions: a tournament with an ante (e = the depth), against the BB or a seat behind the opener (the
      // published numbers against the SB come from one place only); the rest cash at 100BB
      const three = toBlind ? (tour ? "BB" : pick(r, ["SB", "BB"])) : pick(r, ["HJ", "CO", "BTN"].filter((x) => ev.indexOf(x) > ev.indexOf(me)));
      if (tour) {
        const e = pick(r, [20, 25, 30, 40, 40]), F = v3T({ me, three, e });
        const i = pickHand(r, (i) => { if (!(F.O[i] > 0.3)) return 0; const w = F.w[i], mx = Math.max(w.fold, w.call, w.jam); return mx < 0.9 ? 1 : 0.5; });
        return { me, three, e, i, c: ri(r, 1, 1e6) };
      }
      let best = S.idxOf.AQs, bw = -1;
      for (let t = 0; t < 40; t++) { const i = ri(r, 0, S.N - 1), k = S.classes[i]; if (!wIn(DR.RFI[me], k)) continue; const w = v3W(me, three, k), mx = Math.max(w.fold, w.call, w.raise), sc = (mx < 0.9 ? 1 : 0.6) * (0.5 + r()); if (sc > bw) { bw = sc; best = i; } }
      return { me, three, i: best, c: ri(r, 1, 1e6) };
    },
    build(p) {
      if (p.e) return v3Tour(p);
      const n = 6, a = { EP: 0, HJ: 1, CO: 2, BTN: 3 }[p.me], t = { HJ: 1, CO: 2, BTN: 3, SB: 4, BB: 5 }[p.three], k = S.classes[p.i], cards = cardsOf(k, mulberry(p.c));
      const blind = p.three === "SB" || p.three === "BB", to = blind ? 10 : 7.5, f4 = blind ? 22 : 20;
      const acts = foldsUpTo(0, a).concat([[a, "r", 2.5]]).concat(foldsUpTo(a + 1, t)).concat([[t, "r", to]]).concat(foldsUpTo(t + 1, n).filter((x) => x[0] !== a));
      const T = preTable(n, a, 100, 0, acts, cards); T.seats[a].act = false; T.seats[a].bk = "";
      const HE = { fold: "פולד", call: "משלם", raise: "\u20664-bet\u2069" };
      return {
        T, tags: ["קאש 100BB", "6 שחקנים", blind ? "תשחק בעמדה" : "תשחק בלי עמדה"],
        q: "מה עושים מול \u20663-bet\u2069?", sub: `פתחת מ-${posName(n, a)} ל-${L("2.5BB")}, ${p.three} עשה \u20663-bet\u2069 ל-${bbTxt(to)}`,
        opts: [["fold", "פולד"], ["call", "משלם", bbTxt(to - 2.5)], ["raise", "\u20664-bet\u2069", "ל-" + bbTxt(f4)]],
        answer(ch) {
          const w = v3W(p.me, p.three, k), best = ["fold", "call", "raise"].sort((x, y) => w[y] - w[x])[0], split = cashSplit(p.me, k) && w.fold < 0.25, g = gradeWay(w, ch, best, { split });
          return Object.assign(g, {
            right: best, rightTxt: HE[best], unit: "freq",
            why: `${k} כאן: ${mixTxt(w, HE)}.${w.bluff > 0.05 ? " ה-\u20664-bet\u2069 כאן הוא בלוף עם בלוקר." : ""}${split ? " על היד הזו הפתרונות שפורסמו חלוקים, אז גם פולד סביר." : ""}`,
            det: `<p>${blind ? "מול \u20663-bet\u2069 מהבליינדים אתה בעמדה אחרי הפלופ, אז אפשר לשלם רחב יותר: ידיים סוטד וזוגות מממשים טוב את האקוויטי." : "בלי עמדה קשה לממש אקוויטי, אז משלמים צר יותר ומעדיפים \u20664-bet\u2069 או פולד."} מול \u20663-bet\u2069 מעמדה מאוחרת הטווח שלו רחב יותר, ולכן ממשיכים יותר.</p>
              <p>ה-\u20664-bet\u2069 בנוי מידיים חזקות (${rd("QQ+")} ו-AK) ומעט בלופים עם אס קטן סוטד, שהוא בלוקר ל-AA ול-AK שלו.</p>
              <div class="legend">ירוק: ממשיכים תמיד · ירוק כהה: לפעמים</div>${grid13((j) => { if (!wIn(DR.RFI[p.me], S.classes[j])) return ""; const x = v3W(p.me, p.three, S.classes[j]), c = 1 - x.fold; return c >= 0.9 ? "in" : c > 0.1 ? "mx" : ""; }, p.i)}`,
            src: "טבלאות טווחים מפורסמות ל-100BB, בעיבוד שלנו - קירוב",
          });
        },
      };
    },
  },
});
// the numbers of a final-table call: stacks before the blinds, BB ante paid by the BB (hero)
function ftSolve(p) {
  const n = p.n, hero = n - 1, sb = n - 2, st = p.st.slice(), A = st[p.sh], pays = payOf(n);
  const sbDead = p.sh !== sb ? 0.5 : 0, matched = Math.min(A, st[hero] - 1), toCall = Math.max(0, matched - 1);
  const fold = st.slice(); fold[hero] -= 2; if (sbDead) fold[sb] -= 0.5; fold[p.sh] += 2 + sbDead;
  const win = st.slice(); win[hero] = st[hero] + matched + sbDead; win[p.sh] = st[p.sh] - matched; if (sbDead) win[sb] -= 0.5;
  const lose = st.slice(); lose[hero] = st[hero] - 1 - matched; lose[p.sh] = st[p.sh] + matched + 1 + sbDead; if (sbDead) lose[sb] -= 0.5;
  const eF = icmAfter(fold, pays)[hero], eW = icmAfter(win, pays)[hero], eL = icmAfter(lose, pays)[hero];
  const behind = n - 1 - p.sh, effR = Math.max(1, Math.min(25, Math.round(Math.min(A, st[hero]))));
  const R = S.rangeOf((i) => S.inPush(1, behind, i, effR)), eq = S.eqVs(p.i, R).eq;
  const potWin = 2 * matched + 1 + sbDead;
  return { toCall, eq, evFold: eF, evCall: eq * eW + (1 - eq) * eL, win: eW, lose: eL, needIcm: (eF - eL) / (eW - eL), needChip: toCall / potWin, R, rangePct: S.rangePct(R), effR,
    // bubble factor: prize equity lost per chip lost, over prize equity won per chip won
    bf: (() => { const lost = fold[hero] - lose[hero], won = win[hero] - fold[hero]; return lost > 0 && eW > eF ? ((eF - eL) / lost) / ((eW - eF) / won) : 1; })() };
}

// a short label of the spot, sent with each answer so the coach sees which spots repeat
const SK = {
  push: (p) => { const n = p.b >= 5 ? 9 : 6; return `${posName(n, n - 1 - p.b)} · ${p.st}BB`; },
  call: (p) => { const n = p.b >= 5 ? 9 : 6; return `מול ${posName(n, n - 1 - p.b)} · ${p.st}BB`; },
  resteal: (p) => `מול ${p.op} · ${p.e}BB`,
  bbdef: (p) => `מול ${p.g} · ${p.e}BB`,
  open: (p) => `${posName(9, 8 - p.b)} · ${p.e}BB`,
  odds: (p) => `הימור ${Math.round((100 * p.bet) / p.pot)}% מהקופה`,
  ftcall: (p) => `${p.n} שחקנים · מול ${NAMES_N[p.n][p.sh]} ${p.st[p.sh]}BB`,
  prohand: (p) => p.h, hq: (p) => p.h,
  eqrange: (p) => { const n = p.b >= 5 ? 9 : 6; return `מול ${posName(n, n - 1 - p.b)} · ${p.st}BB`; },
  combos: (p) => (p.kd === "n" ? `קומבינציות ${p.cls}` : `בלופים בריבר ${Math.round(p.f * 100)}%`),
  paint: (p) => `${p.kd === "push" ? "פוש" : "פתיחה"} ${posName(9, 8 - p.b)} · ${p.kd === "push" ? p.st : p.e}BB`,
  vs3bet: (p) => `${p.me} מול ${p.three} · ${p.e || 100}BB`,
  cashopen: (p) => `קאש ${p.pos === "EP" ? "UTG" : p.pos} · 100BB`,
  cashvs: (p) => `קאש ${p.me === "EP" ? "UTG" : p.me} מול ${p.op === "EP" ? "UTG" : p.op}`,
};
const skOf = (mod, p) => { try { return SK[mod] ? SK[mod](p) : ""; } catch { return ""; } };
const PROD = {
  spot: { he: "אתגר ספוט", desc: "המאמן בונה ספוט, כולם משחקים אותו ונכנסים לטבלה. כל שבוע יש גם אתגר לכולם.", drills: [], soon: "" },
  icm: { he: "מאמן ICM וערימות קצרות", desc: "פוש, משלם וריסטיל לפי נאש, ותשלום בשולחן גמר לפי ICM.", drills: ["push", "call", "resteal", "ftcall"], soon: "" },
  hand: { he: "יד אחרי יד", desc: "יד שלמה עם שאלה: מה עושים כאן ולמה?", drills: ["hq"], soon: "" },
  odds: { he: "מחיר קופה ואקוויטי", desc: "כמה צריך כדי לשלם, אקוויטי מול טווח, וספירת קומבינציות.", drills: ["odds", "eqrange", "combos"], soon: "" },
  ranges: { he: "בניית טווחים בפריפלופ", desc: "פתיחה לפי עמדה, צביעת טווחים, הגנה מה-BB ומול 3-bet.", drills: ["open", "paint", "bbdef", "vs3bet", "cashopen", "cashvs"], soon: "" },
};

/* ---------- a run of questions ---------- */
let RUN = null;
// the weekly challenge: its spots come from the week's seed, the same for everyone
function prepCh(c) { if (c.weekly && !c.spots.length) { const r = mulberry(c.weekly.seed); for (let k = 0; k < c.weekly.n; k++) c.spots.push(DRILLS[c.mod].gen(r)); } return c; }
async function go(o) { const D2 = DRILLS[o.mod]; if (D2 && D2.content) await loadContent(); startRun(o); }
function startRun(o) {
  // o: { mod, n, seed, link, title } or { review: [{id, mod, p}] }
  const list = [];
  if (o.review) o.review.forEach((x) => list.push({ mod: x.mod, p: x.p, rid: x.id }));
  else if (o.ch) prepCh(o.ch).spots.forEach((p, j) => { if (!(o.skip || []).includes(j)) list.push({ mod: o.ch.mod, p, chi: j }); });
  else if (o.list) list.push(...o.list);
  else { const r = o.seed != null ? mulberry(o.seed) : Math.random; if (DRILLS[o.mod].items) list.push(...DRILLS[o.mod].items(r, o.n)); else for (let k = 0; k < o.n; k++) list.push({ mod: o.mod, p: DRILLS[o.mod].gen(r) }); }
  const fr = ME && ME.access && ME.access.free;
  if (fr && !o.hw && !o.tq) { let left = fr.left; const keep = list.filter((x) => TQM(x.mod) || left-- > 0); if (!keep.length) { toast("סיימת את 5 הידיים החינמיות"); RUN = null; return; } list.splice(0, list.length, ...keep); }
  if (!list.length) { toast("אין כרגע שאלות בתרגיל הזה"); RUN = null; return; }
  RUN = { o, list, k: 0, res: [] };
  history.pushState({ v: "drill" }, "", location.pathname + location.search);
  showQ();
}
function showQ() {
  const it = RUN.list[RUN.k], D = DRILLS[it.mod], Q = D.build(it.p);
  if (!TQM(it.mod)) Q.opts = actSort(Q.opts); // a homework question comes with its own mixed order
  RUN.q = Q; RUN.done = false;
  const title = RUN.o.review ? "חזרה על טעויות" : RUN.o.ch ? RUN.o.ch.title || "אתגר ספוט" : RUN.o.title || D.he;
  APP.innerHTML = `<div class="drillv">
    <div class="dbar"><button class="x" id="qx" aria-label="יציאה">✕</button><div class="tt"><b>${esc(title)}</b><div class="prog"><i style="width:${(100 * RUN.k) / RUN.list.length}%"></i></div></div><span class="mu sm">${L(RUN.k + 1 + "/" + RUN.list.length)}</span></div>
    <div class="ctx">${Q.tags.map((t) => `<span class="tag">${t}</span>`).join("")}${RUN.o.review ? `<span class="tag y">${esc(D.he)}</span>` : ""}${RUN.o.preview ? '<span class="tag y">תצוגה מקדימה</span>' : ""}</div>
    ${Q.view || tableHTML(Q.T) + (Q.extra || "")}
    <div class="prompt"><div class="q">${noCut(Q.q)}</div><div class="a">${noCut(Q.sub)}</div></div>
    <div class="acts${Q.list ? " list" : ""}" style="--n:${Q.opts.length}">${Q.opts.map((o, j) => `<button class="btn ${({ fold: "f", call: "c", raise: "r", jam: "j" })[o[0]] || "o"}" data-a="${o[0]}" data-k="${j + 1}">${actEn(o[1])}${o[2] ? `<small>${String(o[2]).replace(/^ל-/, "")}</small>` : ""}</button>`).join("")}</div>
  </div><div class="sheet" id="sheet"><div class="in" id="sheetIn"></div></div>`;
  $("qx").onclick = () => { RUN = null; route(); };
  APP.querySelectorAll(".acts .btn").forEach((b) => (b.onclick = () => answer(b.dataset.a)));
  if (Q.mount) Q.mount();
  placeChips(APP);
}
function answer(a) {
  if (!RUN || RUN.done) return;
  RUN.done = true;
  const it = RUN.list[RUN.k], R = RUN.q.answer(a);
  RUN.res.push({ mod: it.mod, grade: R.grade, loss: R.loss || 0, p: it.p });
  APP.querySelectorAll(".acts .btn").forEach((b) => { b.disabled = true; if (b.dataset.a === R.right) b.style.outline = "2px solid #22D160"; });
  const cost = R.unit === "bb" && R.loss > 0 ? `עלה לך ${L(R.loss.toFixed(2) + "BB")}` : R.unit === "freq" ? "לפי תדירויות (קירוב)" : "";
  const last = RUN.k + 1 >= RUN.list.length;
  $("sheetIn").innerHTML = `<div class="gr"><span class="gchip g-${R.grade}">${R.label || GRADE_HE[R.grade]}</span><span class="cost">${cost}</span></div>
    <div class="why">${noCut(R.why)}</div>
    ${R.grade !== "best" && R.rightTxt ? `<div class="ansl">${R.ansLbl || "התשובה הכי טובה"}: <b>${R.rightTxt}</b></div>` : ""}
    ${R.det || (R.src && /קירוב|הערכה|הנחה/.test(R.src)) ? `<details class="more"><summary>עוד פרטים</summary><div class="det">${noCut(R.det)}${R.src && /קירוב|הערכה|הנחה/.test(R.src) ? `<div class="src">${R.src}</div>` : ""}</div></details>` : ""}
    <button class="btn pri full" id="qn">${last ? "לסיכום" : "הבא"}</button>`;
  requestAnimationFrame(() => $("sheet").classList.add("on"));
  $("qn").onclick = next;
  if (ME && ME.signedIn && !ME.noPlay && !RUN.o.preview) RUN.post = api("/api/lab/answer", { mod: it.mod, choice: R.choice, grade: R.grade, loss: R.loss || 0, spot: it.p, sk: skOf(it.mod, it.p), rid: it.rid || "", link: (RUN.o.link && RUN.o.link.id) || "", hw: RUN.o.hw || "", ch: RUN.o.ch ? RUN.o.ch.id : "", chi: it.chi == null ? -1 : it.chi, daily: RUN.o.daily || "" }).then((d) => { tqGot(it, d); if (d && d.free && ME.access) ME.access.free = d.free; if (d && d.freeDone && ME.access && ME.access.free) ME.access.free.left = 0; if (d && d.progress) ME.progress = d.progress; if (d && d.daily) ME.daily = d.daily; if (d && d.league && RUN) RUN.lgGot = (RUN.lgGot || 0) + (d.league.got || 0); });
}
const freeOut = () => !!(ME && ME.access && ME.access.free && ME.access.free.left <= 0);
function next() { if (!RUN) return; RUN.k++; if (RUN.k >= RUN.list.length || (freeOut() && !RUN.o.hw && !RUN.o.tq && !TQM(RUN.list[RUN.k].mod))) return summaryView(); showQ(); }
function summaryView() {
  if (RUN.o.tq) return tqSummary();
  const res = RUN.res, n = res.length, score = n ? Math.round(res.reduce((a, r) => a + PTS[r.grade], 0) / n) : 0;
  const cnt = { best: 0, good: 0, inacc: 0, mistake: 0, blunder: 0 }; res.forEach((r) => cnt[r.grade]++);
  const lossBB = res.reduce((a, r) => a + (r.loss || 0), 0), bad = cnt.inacc + cnt.mistake + cnt.blunder;
  const o = RUN.o;
  APP.innerHTML = `<div class="sum">
    <div class="mu">${esc(o.review ? "חזרה על טעויות" : o.ch ? o.ch.title || "אתגר ספוט" : o.title || DRILLS[o.mod].he)}</div>
    <div class="big">${score}</div><div class="mu">ציון הסבב</div>
    <div class="bars">${Object.keys(cnt).map((g) => `<div><b>${cnt[g]}</b>${GRADE_HE[g]}</div>`).join("")}</div>
    <p>${score >= 90 ? "סבב חזק. השחקן שמחליט ככה לאורך זמן מרוויח." : score >= 70 ? "סבב טוב, עם כמה החלטות לשפר." : "יש כאן ליק ברור. כדאי לעבור על הטעויות ולחזור לתרגיל."}${lossBB > 0.05 ? ` הטעויות עלו ${L(lossBB.toFixed(2) + "BB")}.` : ""}</p>
    ${o.daily && ME && ME.daily && ME.daily.fin ? `<p><b>התרגיל היומי הושלם.</b>${ME.daily.streak > 1 ? ` ${ME.daily.streak} ימים ברצף.` : ""} מחר מחכה לך תרגיל חדש.</p>` : ""}
    ${RUN.lgGot ? `<p class="mu sm">${RUN.lgGot} נקודות לליגה החודשית</p>` : ""}
    ${bad && ME && ME.signedIn ? `<p class="mu sm">${bad} החלטות שלא היו "טוב" ומעלה נכנסו לחזרה על טעויות. הן יחזרו בעוד 10 דקות, ואחר כך במרווחים הולכים וגדלים.</p>` : ""}
    ${o.ch ? `<div class="card" id="chBoard" style="text-align:right;margin-top:14px"><div class="spin"></div></div>` : ""}
    <div style="display:grid;gap:10px;margin-top:18px">${o.review || o.ch || o.hw || o.daily ? "" : `<button class="btn pri full" id="sAgain">עוד סבב</button>`}<button class="btn full" id="sHome">${ME && ME.coach && !practiceOn() ? "לבית המאמן" : "לדף הבית"}</button></div></div>`;
  if (o.ch) setTimeout(async () => { const d = await api("/api/lab/c/" + o.ch.id), el = $("chBoard"); if (el) el.innerHTML = d.ok ? boardHTML(d.ch) : '<span class="mu sm">הטבלה לא נטענה</span>'; }, 700);
  if ($("sAgain")) $("sAgain").onclick = () => startRun(o.link ? Object.assign({}, o, { seed: (o.seed || 1) + 7919 * (RUN.res.length + Math.floor(Math.random() * 1000)) }) : o);
  $("sHome").onclick = () => { RUN = null; history.pushState({}, "", "/lab"); route(); };
}

/* ---------- sign in ---------- */
function loginView(link, ch) {
  APP.innerHTML = `<div class="login">${logo()}<div class="card">
    <h1>מעבדת התרגול</h1>
    ${link ? `<div class="linkbox"><span class="mu sm">שלחו לך תרגיל</span><b>${esc(link.title || DRILLS[link.mod].he)}</b><span class="mu sm">${link.n} שאלות${link.by ? " · מאת " + esc(link.by) : ""}</span></div>` : ""}
    ${ch ? `<div class="linkbox"><span class="mu sm">אתגר ספוט</span><b>${esc(ch.title || DRILLS[ch.mod].he)}</b><span class="mu sm">${ch.spots.length} ${ch.spots.length > 1 ? "ספוטים" : "ספוט"}${ch.by ? " · מאת " + esc(ch.by) : ""}${ch.players ? ` · ${ch.players} כבר בטבלה` : ""}</span></div>` : ""}
    ${!link && !ch && PEND_TP ? `<div class="linkbox"><span class="mu sm">שיעורי בית לפי נושא</span><b>${esc(tqTitle(PEND_TP))}</b><span class="mu sm">שאלות קצרות עם הסבר אחרי כל תשובה</span></div>` : ""}
    <p>${link || ch || PEND_TP ? "נכנסים עם Google ומתחילים מיד." : "החלטות פוקר על שולחן אמיתי, משוב מיד אחרי כל החלטה, והתקדמות שנשמרת."}</p>
    <div class="gbtn" id="gbtn"></div>
    <div class="err" id="lerr"></div>
    ${CFG.test ? `<div class="testlog"><input id="tsub" placeholder="שרת בדיקות: מזהה" value="1"><button class="btn" id="tgo">כניסה לבדיקה</button></div>` : ""}
    </div><p class="mu sm" style="margin-top:16px">${link || ch || PEND_TP ? "" : `עוד אין לך מנוי? <a href="${esc(CFG.site || "#")}">לפרטים באתר</a>`}</p></div>`;
  const done = (d) => { if (d.ok) { ME = d; if (ch) startRun({ ch }); else afterLogin(link); } else if (d.noAccount && /^https?:\/\//.test(d.quiz || "")) $("lerr").innerHTML = `${esc(d.error)}<br><a class="btn pri" style="display:inline-block;margin-top:10px;text-decoration:none" href="${esc(d.quiz)}">לשאלון הרמות</a>`; else $("lerr").textContent = d.error || "הכניסה נכשלה"; };
  if (CFG.google) {
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client?hl=he"; s.async = true;
    s.onload = () => { google.accounts.id.initialize({ client_id: CFG.google, callback: async (r) => done(await api("/api/lab/google", { credential: r.credential, link: link ? link.id : "", ch: ch ? ch.id : "" })) }); google.accounts.id.renderButton($("gbtn"), { theme: "filled_black", size: "large", text: "continue_with", locale: "he", shape: "pill", width: Math.max(200, Math.min(320, ($("gbtn").clientWidth || 300) - 8)) }); };
    document.head.appendChild(s);
  }
  if ($("tgo")) $("tgo").onclick = async () => done(await api("/api/lab/testlogin", { sub: $("tsub").value, name: "בודק " + $("tsub").value, link: link ? link.id : "", ch: ch ? ch.id : "" }));
}
function afterLogin(link) { if (link) startRun({ mod: link.mod, n: link.n, seed: link.seed, link, title: link.title }); else if (PEND_TP) { const t = PEND_TP; PEND_TP = 0; openTopic(t); } else homeView(); }

/* ---------- home ---------- */
function topBar() {
  const av = ME.av ? `<img src="/api/avatar?id=${encodeURIComponent(ME.av)}" alt="">` : `<span class="av">${esc((ME.name || "?").slice(0, 1))}</span>`;
  return `<div class="top">${logo()}<div class="who">${av}<span>${esc(ME.name || "")}</span><button class="lnk" id="out">יציאה</button></div></div>`;
}
function ring(score) { return score == null ? "" : `<div class="ring" style="--p:${score}"><span>${score}</span></div>`; }
function homeView() {
  if (ME.coach && (!practiceOn() || ME.noPlay)) return coachHome();
  const A = ME.access, P = ME.progress || {}, prods = CFG.products || {};
  const wk = P.weak, rv = P.review || { due: 0, total: 0 };
  const links = A.links || [];
  let h = topBar() + `<div class="wrap">`;
  if (ME.coach) h += `<div class="pracbar"><span class="tag g">מצב תרגול</span><button class="btn" id="pracOff">לבית המאמן</button></div>`;
  if (A.free) h += A.free.left > 0
    ? `<div class="card freebar"><b>${A.free.left === A.free.n ? A.free.n + " ידיים ראשונות חינם" : "נשארו לך " + (A.free.left === 1 ? "יד אחת" : A.free.left + " ידיים") + " חינם"}</b><div class="mu sm">אחרי ${A.free.n} הידיים ממשיכים עם מנוי למעבדה. <a href="${esc(CFG.site || "#")}">לפרטים ולמנוי</a></div></div>`
    : `<div class="card freebar done"><b>סיימת את ${A.free.n} הידיים החינמיות</b><div class="mu sm">כדי להמשיך להתאמן, בוחרים מנוי למעבדה לפי הרמה שלך.</div><a class="btn pri" style="margin-top:10px;display:inline-block;text-decoration:none" href="${esc(CFG.site || "#")}">לבחירת מנוי</a></div>`;
  h += `<div class="hello"><div class="card"><h1>שלום, ${esc(ME.name || "")}</h1><div class="mu">${A.free ? (A.free.left > 0 ? "בוחרים תרגיל ומתחילים." : "המעבדה נפתחת שוב עם מנוי.") : A.linkOnly ? "יש לך גישה לתרגילים ששלחו לך בקישור." : "מה מתאמנים היום?"}</div>
    <div class="stats"><div class="stat"><b>${P.streak || 0}</b><span>ימים ברצף</span></div><div class="stat"><b>${P.today || 0}</b><span>החלטות היום</span></div><div class="stat"><b>${P.total || 0}</b><span>החלטות בסך הכול</span></div></div></div>
    <div class="card focus"><h2>להיום</h2>
      ${dailyRow()}
      ${rv.due ? `<div class="row"><div><div class="t">חזרה על טעויות</div><div class="s">${rv.due} החלטות מחכות לך</div></div><button class="btn pri" id="goRev">לחזור עליהן</button></div>` : `<div class="row"><div><div class="t">חזרה על טעויות</div><div class="s">${rv.total ? "אין עכשיו. הבאות יחזרו מאוחר יותר." : "טעויות מהתרגילים יחזרו לכאן אוטומטית."}</div></div></div>`}
      ${wk && DRILLS[wk.m] ? `<div class="row"><div><div class="t">החולשה שלך השבוע: ${DRILLS[wk.m].he}</div><div class="s">ציון ${wk.score} ב-${wk.n} החלטות</div></div><button class="btn" data-go="${wk.m}">לתרגל</button></div>` : `<div class="row"><div><div class="t">החולשה שלך השבוע</div><div class="s">אחרי כמה סבבים נראה כאן במה כדאי להתמקד.</div></div></div>`}
    </div></div>`;
  if (!A.linkOnly && ME.kind === "player") h += `<div class="sec">הליגה החודשית</div><div class="card lgc" id="league"><span class="mu sm">טוען...</span></div>`;
  const hws = A.hw || [];
  if (hws.length) {
    h += `<div class="sec">שיעורי בית</div><div class="hwl">${hws.map((x, j) => `<div class="card hwi ${x.fin ? "fin" : ""}"><div><div class="t">${esc(x.title || DRILLS[x.mod].he)}</div>
      <div class="s">${x.by ? "מאת " + esc(x.by) + " · " : ""}${TQM(x.mod) ? "שאלות על נושא האימון" : DRILLS[x.mod].he} · ${x.fin ? `הוגש${x.score != null ? ", ציון " + x.score : ""}` : `${x.k ? L(x.k + "/" + x.n) + " · " : ""}להגיש עד ${dateTxt(x.due)}`}</div>${x.note ? `<div class="s">${esc(x.note)}</div>` : ""}</div>
      ${x.fin ? '<span class="tag g">הוגש</span>' : `<button class="btn pri" data-hw="${j}">${x.k ? "להמשיך" : "להתחיל"}</button>`}</div>`).join("")}</div>`;
  }
  if (links.length) {
    h += `<div class="sec">תרגילים ששלחו לך</div><div class="drills" id="links"><span class="mu sm">טוען...</span></div>`;
  }
  if ((CFG.topics || []).length) h += `<div class="sec" id="topicsSec">שיעורי בית לפי נושא</div><div class="tql" id="topics"><span class="mu sm">טוען...</span></div>`;
  h += `<div class="sec">המעבדה</div><div class="prods">`;
  for (const k of Object.keys(PROD)) {
    const pd = PROD[k], open = !!A.products[k], sc = P.prod && P.prod[k] ? P.prod[k].score : null, lv = (prods[k] && prods[k].lv) || [];
    h += `<div class="card prod ${open ? "" : "locked"}"><div class="ph"><div><h3>${pd.he}</h3><div style="margin-top:4px">${lv.map((x) => `<span class="tag">${LV_HE[x]}</span>`).join(" ")}</div></div>${open ? ring(sc) : ""}</div><p class="ds">${pd.desc}</p>`;
    if (open) {
      if (k === "spot") h += `<div id="weekly" class="wkbox"><span class="mu sm">טוען...</span></div>`;
      if (k === "spot") { const cs = (A.ch || []).filter((c) => c.by !== "OUTPLAY"); h += cs.length ? `<div class="drills">${cs.map((c) => `<a class="drill" style="display:inline-flex;align-items:center;text-decoration:none;color:inherit" href="/lab/c/${esc(c.id)}">${esc(c.title || DRILLS[c.mod].he)}${c.done ? " · בטבלה" : ""}</a>`).join("")}</div>` : ""; }
      const dl = pd.drills.filter((d) => !DRILLS[d].tier || DRILLS[d].tier <= (A.tier || 1));
      h += dl.length ? `<div class="drills">${dl.map((d) => `<button class="drill" data-go="${d}">${DRILLS[d].he}</button>`).join("")}</div>` : "";
      if (pd.soon) h += `<div class="mu sm">${pd.soon}</div>`;
    } else {
      h += `<div class="lock">${A.free ? `פתוח למנויים. <a href="${esc(CFG.site || "#")}">לבחירת מנוי</a>` : A.linkOnly ? `המעבדה המלאה פתוחה למנויים. <a href="${esc(CFG.site || "#")}">איך מצטרפים</a>` : `פתוח ברמת ${lv.map((x) => LV_HE[x]).join(" ו")}.`}</div>`;
    }
    h += `</div>`;
  }
  h += `</div>`;
  h += `<p class="mu sm" style="text-align:center;margin-top:30px">${CFG.whatsapp ? `צריך עזרה? <a href="${esc(CFG.whatsapp)}" target="_blank" rel="noopener">כתבו לנו בוואטסאפ</a> · ` : ""}<a href="/">לבית שלי</a></p></div>`;
  APP.innerHTML = h;
  $("out").onclick = async () => { await api("/api/lab/logout", {}); ME = { signedIn: false }; history.pushState({}, "", "/lab"); route(); };
  APP.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => (TQM(b.dataset.go) ? openTopic(TQM(b.dataset.go)) : go({ mod: b.dataset.go, n: DRILLS[b.dataset.go].content ? 5 : 10 }))));
  if ($("goRev")) $("goRev").onclick = async () => { const d = await api("/api/lab/review"); if (d.ok && d.list.length) startRun({ review: revList(d.list) }); else toast("אין כרגע טעויות לחזור עליהן"); };
  if (links.length) loadLinks(links);
  APP.querySelectorAll("[data-hw]").forEach((b) => (b.onclick = () => { const x = hws[+b.dataset.hw]; if (TQM(x.mod)) return openTopic(TQM(x.mod)); go({ mod: x.mod, n: Math.max(1, x.n - x.k), seed: x.seed + x.k, hw: x.id, title: x.title || DRILLS[x.mod].he }); }));
  if ($("pracOff")) $("pracOff").onclick = () => { practiceSet(false); homeView(); };
  if ($("weekly")) loadWeekly();
  if ($("goDaily")) $("goDaily").onclick = () => { const x = ME.daily; go({ mod: x.mod, n: Math.max(1, x.n - x.k), seed: x.seed + x.k, daily: x.dk, title: "התרגיל היומי" }); };
  if ($("league")) loadLeague();
  if ($("topics")) loadTopics();
}
// today's daily drill: 5 questions the server picked (the weakness of the week, or the day's drill)
function dailyRow() { if (freeOut()) return `<div class="row dly"><div><div class="t">התרגיל היומי</div><div class="s">נפתח עם מנוי למעבדה</div></div><span class="tag">נעול</span></div>`;
  const x = ME.daily; if (!x || !DRILLS[x.mod]) return "";
  const st = x.streak ? (x.streak === 1 ? " · יום ראשון ברצף" : ` · ${x.streak} ימים ברצף`) : "";
  if (x.fin) return `<div class="row dly fin"><div><div class="t">התרגיל היומי הושלם</div><div class="s">${DRILLS[x.mod].he} · ציון ${x.score}${st}</div></div><span class="tag g">הושלם</span></div>`;
  return `<div class="row dly"><div><div class="t">התרגיל היומי: ${DRILLS[x.mod].he}</div><div class="s">${x.why === "weak" ? "על החולשה שלך השבוע" : "התרגיל של היום"} · ${x.k ? L(x.k + "/" + x.n) : x.n + " שאלות"}${st}</div></div><button class="btn pri" id="goDaily">${x.k ? "להמשיך" : "להתחיל"}</button></div>`;
}
const DIV_HE = { gold: "זהב", silver: "כסף", bronze: "ארד" };
async function loadLeague() {
  const d = await api("/api/lab/league"), el = $("league"); if (!el) return;
  if (!d.ok || d.none) { el.remove(); return; }
  const moved = d.moved === "up" ? `<div class="s">עלית ליגה בחודש שעבר</div>` : d.moved === "down" ? `<div class="s">ירדת ליגה בחודש שעבר. החודש אפשר לחזור</div>` : "";
  el.innerHTML = `<div class="lgh"><div><div class="t">ליגת ${esc(d.divHe)} · ${esc(d.levelHe)}</div><div class="s">${d.rank ? `מקום ${d.rank} מתוך ${d.of}` : "עוד אין לך נקודות החודש"} · ${d.pts} נקודות · נשארו ${d.daysLeft} ימים</div>${moved}</div>
    <div class="lgt"><b>${d.today}</b><span>היום, מתוך ${d.cap}</span></div></div>
    ${d.top && d.top.length ? `<div class="board">${d.top.map((r) => `<div class="br ${r.me ? "me" : ""}"><span class="ps">${r.rank}</span><span class="nm">${esc(r.name)}</span><b>${r.pts}</b></div>`).join("")}</div>` : ""}
    <div class="mu sm" style="margin-top:8px">נקודות רק על תשובה נכונה, לפי קושי התרגיל. ספוט שכבר נספר החודש לא נותן נקודות שוב. בסוף החודש שני הראשונים עולים ליגה.</div>`;
}
async function loadWeekly() {
  const d = await api("/api/lab/weekly"), el = $("weekly"); if (!el) return;
  if (!d.ok) { el.innerHTML = ""; return; }
  const c = prepCh(d.ch), done = c.mine.length >= c.spots.length, me = c.board.find((r) => r.me);
  el.innerHTML = `<div class="wkh"><div><b>${esc(c.title)}</b><div class="mu sm">${DRILLS[c.mod].he} · ${c.spots.length} ספוטים · ${c.players} ${c.players === 1 ? "שחקן" : "שחקנים"} בטבלה</div></div>${done ? `<span class="tag g">${me ? "מקום " + me.pos : "שיחקת"}</span>` : ""}</div>
    ${c.board.length ? `<div class="board">${c.board.slice(0, 3).map((r) => `<div class="br ${r.me ? "me" : ""}"><span class="ps">${r.pos}</span><span class="nm">${esc(r.name)}</span><b>${r.score}</b></div>`).join("")}</div>` : ""}
    <button class="btn ${done ? "" : "pri"} full" id="wkGo" style="margin-top:10px">${done ? "לטבלה המלאה" : c.mine.length ? "להמשיך" : "לשחק"}</button>`;
  $("wkGo").onclick = () => { if (done) sumChallenge(c); else startRun({ ch: c, skip: c.mine }); };
}
async function loadLinks(ids) {
  const out = []; for (const id of ids.slice(-8).reverse()) { const d = await api("/api/lab/link/" + id); if (d.ok) out.push(d.link); }
  const el = $("links"); if (!el) return;
  el.innerHTML = out.length ? out.map((l, j) => `<button class="drill" data-l="${j}">${esc(l.title || DRILLS[l.mod].he)} · ${l.n}</button>`).join("") : '<span class="mu sm">לא נמצאו</span>';
  el.querySelectorAll("[data-l]").forEach((b) => (b.onclick = () => { const l = out[+b.dataset.l]; startRun({ mod: l.mod, n: l.n, seed: l.seed, link: l, title: l.title }); }));
}
/* ---------- the coach home: students, the group, create and send, homework ---------- */
const practiceOn = () => { try { return sessionStorage.getItem("op_prac") === "1"; } catch { return false; } };
const practiceSet = (on) => { try { on ? sessionStorage.setItem("op_prac", "1") : sessionStorage.removeItem("op_prac"); } catch {} };
const dateTxt = (ms) => { const d = new Date(ms); return L(d.getDate() + "." + (d.getMonth() + 1)); };
function agoTxt(ms) {
  if (!ms) return "עוד לא התאמן";
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 60) return "לפני פחות משעה";
  const h = Math.floor(m / 60); if (h < 24) return h === 1 ? "לפני שעה" : h === 2 ? "לפני שעתיים" : `לפני ${h} שעות`;
  const d = Math.floor(h / 24); return d === 1 ? "אתמול" : d === 2 ? "לפני יומיים" : `לפני ${d} ימים`;
}
const SRC_HE = { book: "נרשם לאימון", room: "שיחק בחדר", link: "מקישור", ch: "מאתגר", hw: "שיעורי בית" };
const drillHe = (m) => (DRILLS[m] ? DRILLS[m].he : m);
// a drill and its spot, each isolated so the positions and stacks read in order
const tqKey = (m, k) => { const x = TQM(m) && /^t\d+-l(\d)-(\d+)$/.exec(String(k)); return x ? `${LV_HE[+x[1]]}, שאלה ${x[2]}` : k; };
const spotTxt = (m, k) => `<bdi>${drillHe(m)}</bdi>${k ? ` · <bdi>${esc(tqKey(m, k))}</bdi>` : ""}`;
function boardHTML(c) {
  prepCh(c);
  if (!c.board.length) return `<h2>הטבלה</h2><div class="mu sm">עוד אף אחד לא שיחק.</div>`;
  return `<h2>הטבלה</h2><div class="board">${c.board.map((r) => `<div class="br ${r.me ? "me" : ""}"><span class="ps">${r.pos}</span><span class="nm">${esc(r.name)}</span><span class="mu sm">${L(r.k + "/" + c.spots.length)}</span><b>${r.score}</b></div>`).join("")}</div>`;
}
let CO = null, CTAB = "st", CFILTER = { lv: 0, q: "" }, CB = null;
async function coachHome(keepTab) {
  if (!keepTab) APP.innerHTML = coachTop() + `<div class="wrap"><div class="spin"></div></div>`;
  if (!CO && ME.admin) { const pc = new URLSearchParams(location.search).get("coach"); if (pc) CO = { admin: true, pick: pc }; }
  const q = CO && CO.admin && CO.pick ? "?coach=" + encodeURIComponent(CO.pick) : "";
  const d = await api("/api/lab/coach/home" + q);
  if (!d.ok) { APP.innerHTML = coachTop() + `<div class="wrap"><div class="card">${esc(d.error || "הנתונים לא נטענו")}</div></div>`; bindTop(); return; }
  const pick = CO && CO.pick; CO = d; CO.pick = pick;
  const sp = new URLSearchParams(location.search);
  if (sp.get("hw")) { CTAB = "hw"; CO.preSess = sp.get("hw"); history.replaceState({}, "", "/lab"); }
  drawCoach();
}
function coachTop() {
  const av = ME.av ? `<img src="/api/avatar?id=${encodeURIComponent(ME.av)}" alt="">` : `<span class="av">${esc((ME.name || "?").slice(0, 1))}</span>`;
  return `<div class="top">${logo()}<div class="who">${ME.noPlay ? "" : `<button class="btn ghost sm2" id="pracOn">מצב תרגול</button>`}${av}<span>${esc(ME.name || "")}</span><button class="lnk" id="out">יציאה</button></div></div>`;
}
function bindTop() {
  $("out").onclick = async () => { await api("/api/lab/logout", {}); ME = { signedIn: false }; history.pushState({}, "", "/lab"); route(); };
  if ($("pracOn")) $("pracOn").onclick = () => { practiceSet(true); homeView(); };
}
function drawCoach() {
  const d = CO, st = d.students, g = d.group, openHw = d.homework.reduce((a, h) => a + h.to.filter((x) => !x.fin).length, 0);
  let h = coachTop() + `<div class="wrap coach">`;
  h += `<div class="card chead"><div class="chh"><div><h1>${d.admin && !d.coach ? "כל הקבוצות" : "שלום, " + esc(d.coachName || ME.name || "")}</h1><div class="mu">${d.admin && !d.coach ? "כל המאמנים והתלמידים שלהם" : "התלמידים שלך והתרגול שלהם"}</div></div>
    ${d.admin ? `<select id="coPick" class="inp"><option value="">כל המאמנים</option>${(d.coaches || []).map((c) => `<option value="${esc(c.ck)}" ${CO.pick === c.ck ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select>` : ""}</div>
    <div class="stats s4"><div class="stat"><b>${st.length}</b><span>תלמידים</span></div><div class="stat"><b>${g.active}</b><span>התאמנו השבוע</span></div><div class="stat"><b>${g.answers}</b><span>החלטות השבוע</span></div><div class="stat"><b>${openHw}</b><span>שיעורי בית פתוחים</span></div></div></div>`;
  const tabs = [["st", "התלמידים שלי"], ["gr", "הקבוצה"], ["mk", "יצירה ושליחה"], ["hw", "שיעורי בית"]];
  h += `<div class="ctabs" role="tablist">${tabs.map(([k, t]) => `<button role="tab" class="${CTAB === k ? "on" : ""}" data-t="${k}">${t}</button>`).join("")}</div><div id="cbody"></div>`;
  h += `<p class="mu sm" style="text-align:center;margin-top:30px"><a href="/coach/sessions">לוח האימונים</a> · <a href="/">לשולחן ולחדרים</a></p></div>`;
  APP.innerHTML = h; bindTop();
  if ($("coPick")) $("coPick").onchange = (e) => { CO.pick = e.target.value; coachHome(true); };
  APP.querySelectorAll(".ctabs button").forEach((b) => (b.onclick = () => { CTAB = b.dataset.t; drawCoach(); }));
  ({ st: tabStudents, gr: tabGroup, mk: tabMake, hw: tabHw })[CTAB]();
}
const mini = (sc) => (sc == null ? '<span class="mu">-</span>' : `<b class="${sc >= 85 ? "ok" : sc >= 70 ? "mid" : "low"}">${sc}</b>`);
function stRow(s) {
  const prods = Object.keys(PROD).filter((k) => s.prod[k] && s.prod[k].n);
  return `<button class="card strow" data-uid="${esc(s.uid)}"><div class="sth"><span class="av">${esc((s.name || "?").slice(0, 1))}</span><div class="nm"><b>${esc(s.name)}</b><div class="mu sm">${agoTxt(s.played || s.last)}${s.nextSess ? " · אימון הבא " + esc(s.nextSess.when) : ""}</div></div>${s.lv ? `<span class="tag">${LV_HE[s.lv]}</span>` : ""}</div>
    <div class="stm"><span><b>${s.streak}</b> ימים ברצף</span><span><b>${s.week}</b> החלטות השבוע</span>${s.hw.open || s.hw.done ? `<span>שיעורי בית <b>${L(s.hw.done + "/" + (s.hw.open + s.hw.done))}</b></span>` : ""}<span>תרגיל יומי <b>${s.daily ? (s.daily.fin ? "הושלם" : L(s.daily.k + "/" + s.daily.n)) : "-"}</b></span>${s.league && s.league.pts ? `<span>ליגה <b>${s.league.pts}</b> (${DIV_HE[s.league.div] || ""})</span>` : ""}</div>
    ${prods.length ? `<div class="stp">${prods.map((k) => `<span>${PROD[k].he} ${mini(s.prod[k].score)}</span>`).join("")}</div>` : ""}
    ${s.weak && DRILLS[s.weak.m] ? `<div class="stw">החולשה השבוע: <b>${drillHe(s.weak.m)}</b> (ציון ${s.weak.score})</div>` : ""}
    ${s.repeat.length ? `<div class="str">טעויות שחוזרות: ${s.repeat.map((r) => `<span class="tag y">${spotTxt(r.m, r.k)} <bdi>×${r.n}</bdi></span>`).join(" ")}</div>` : ""}</button>`;
}
function tabStudents() {
  const all = CO.students, lvs = [1, 2, 3].filter((l) => all.some((s) => s.lv === l));
  const f = all.filter((s) => (!CFILTER.lv || s.lv === CFILTER.lv) && (!CFILTER.q || s.name.toLowerCase().includes(CFILTER.q.toLowerCase())));
  let h = `<div class="cfil"><div class="chips"><button class="chip ${!CFILTER.lv ? "on" : ""}" data-lv="0">כולם (${all.length})</button>${lvs.map((l) => `<button class="chip ${CFILTER.lv === l ? "on" : ""}" data-lv="${l}">${LV_HE[l]} (${all.filter((s) => s.lv === l).length})</button>`).join("")}</div>
    <input class="inp" id="stq" placeholder="חיפוש לפי שם" value="${esc(CFILTER.q)}"></div>`;
  if (!all.length) h += `<div class="card empty"><h2>עוד אין תלמידים בקבוצה</h2><div class="mu">תלמיד נכנס לכאן כשהוא נרשם לאימון שלך, משחק בחדר שלך, או נכנס מקישור או אתגר ששלחת.</div><button class="btn pri" id="goMk">ליצירת קישור</button></div>`;
  else h += `<div class="stl">${f.map(stRow).join("") || '<div class="mu">לא נמצאו תלמידים</div>'}</div>`;
  $("cbody").innerHTML = h;
  $("cbody").querySelectorAll(".chip[data-lv]").forEach((b) => (b.onclick = () => { CFILTER.lv = +b.dataset.lv; tabStudents(); }));
  if ($("stq")) $("stq").oninput = (e) => { CFILTER.q = e.target.value; const pos = e.target.selectionStart; tabStudents(); const i = $("stq"); i.focus(); i.setSelectionRange(pos, pos); };
  if ($("goMk")) $("goMk").onclick = () => { CTAB = "mk"; drawCoach(); };
  $("cbody").querySelectorAll(".strow").forEach((b) => (b.onclick = () => studentSheet(b.dataset.uid)));
}
function sheetOpen(html) {
  let sh = $("csheet"); if (!sh) { sh = document.createElement("div"); sh.id = "csheet"; sh.className = "cmodal"; document.body.appendChild(sh); }
  sh.innerHTML = `<div class="cm-bg"></div><div class="cm-in"><button class="x cm-x" aria-label="סגירה">✕</button>${html}</div>`;
  sh.classList.add("on");
  const close = () => sh.classList.remove("on");
  sh.querySelector(".cm-bg").onclick = close; sh.querySelector(".cm-x").onclick = close;
  return sh;
}
async function studentSheet(uid) {
  const sh = sheetOpen('<div class="spin"></div>');
  const q = CO.admin && CO.pick ? "&coach=" + encodeURIComponent(CO.pick) : "";
  const d = await api("/api/lab/coach/student?uid=" + encodeURIComponent(uid) + q);
  if (!d.ok) { sh.querySelector(".cm-in").innerHTML = `<div class="card">${esc(d.error || "לא נטען")}</div>`; return; }
  const s = d.st, mx = Math.max(1, ...d.days.map((x) => x.n));
  let h = `<div class="sth big"><span class="av">${esc((s.name || "?").slice(0, 1))}</span><div class="nm"><h2 style="margin:0">${esc(s.name)}</h2><div class="mu sm">${s.lv ? LV_HE[s.lv] + " · " : ""}${s.src.map((x) => SRC_HE[x]).filter(Boolean).join(" · ")}</div></div></div>
    <div class="stats s4"><div class="stat"><b>${s.streak}</b><span>ימים ברצף</span></div><div class="stat"><b>${s.week}</b><span>החלטות השבוע</span></div><div class="stat"><b>${s.total}</b><span>החלטות בסך הכול</span></div><div class="stat"><b>${s.sessions}</b><span>אימונים איתך</span></div></div>
    <div class="sec">14 הימים האחרונים</div><div class="days">${d.days.map((x) => `<div title="${x.d}"><i style="height:${Math.round((100 * x.n) / mx)}%"></i><span>${x.d.slice(0, 2)}</span></div>`).join("")}</div>`;
  const prods = Object.keys(PROD).filter((k) => s.prod[k] && s.prod[k].n);
  if (prods.length) h += `<div class="sec">ציון לפי מוצר</div><div class="pgrid">${prods.map((k) => `<div class="card pg"><span>${PROD[k].he}</span>${ring(s.prod[k].score)}<span class="mu sm">${s.prod[k].n} החלטות</span></div>`).join("")}</div>`;
  if (d.topics.length) h += `<div class="sec">לפי תרגיל</div><div class="tlist">${d.topics.map((t) => `<div><span>${drillHe(t.m)}</span><span class="mu sm">${t.n} החלטות</span><span class="bar"><i style="width:${t.rate}%"></i></span><b>${t.rate}% טעויות</b></div>`).join("")}</div>`;
  if (s.repeat.length) h += `<div class="sec">טעויות שחוזרות (שבועיים)</div><div class="drills">${s.repeat.map((r) => `<span class="tag y">${spotTxt(r.m, r.k)} <bdi>×${r.n}</bdi></span>`).join("")}</div>`;
  if (d.hw.length) h += `<div class="sec">שיעורי בית</div>${d.hw.map((x) => `<div class="hwrow"><span>${esc(x.title || drillHe(x.mod))}</span><span class="mu sm">עד ${dateTxt(x.due)}</span>${x.fin ? `<span class="tag g">הוגש${x.score != null ? " · " + x.score : ""}</span>` : `<span class="tag">${L(x.k + "/" + x.n)}</span>`}</div>`).join("")}`;
  if (d.sess.length || d.rooms.length) h += `<div class="sec">אימונים וסיכומים</div>${d.sess.map((x) => `<div class="hwrow"><span>${esc(x.title)}</span><span class="mu sm">${esc(x.when)}</span></div>`).join("")}${d.rooms.map((r) => `<div class="hwrow"><span>סיכום חדר${r.hands ? ` · ${r.hands} ידיים` : ""}</span><span class="mu sm">${dateTxt(r.ts)}</span><a href="${esc(r.url)}" target="_blank" rel="noopener">לסיכום</a></div>`).join("")}`;
  if (d.recent.length) h += `<div class="sec">החלטות אחרונות</div><div class="recent">${d.recent.slice(0, 12).map((r) => `<div><span class="gchip g-${r.g}">${GRADE_HE[r.g]}</span><span>${spotTxt(r.m, r.k)}</span><span class="mu sm">${agoTxt(r.t)}</span></div>`).join("")}</div>`;
  if (!CO.admin || CO.coach) h += `<div style="margin-top:18px"><button class="btn pri full" id="stHw">שיעורי בית ל${esc(s.name)}</button></div>`;
  sh.querySelector(".cm-in").insertAdjacentHTML("beforeend", "");
  sh.querySelector(".cm-in").innerHTML = `<button class="x cm-x" aria-label="סגירה">✕</button>` + h;
  sh.querySelector(".cm-x").onclick = () => sh.classList.remove("on");
  if ($("stHw")) $("stHw").onclick = () => { sh.classList.remove("on"); CTAB = "hw"; CO.preTo = [s.uid]; CO.preMod = s.weak ? s.weak.m : null; drawCoach(); };
}
function tabGroup() {
  const g = CO.group;
  let h = "";
  if (!g.answers) { $("cbody").innerHTML = `<div class="card empty"><h2>השבוע עוד אין החלטות בקבוצה</h2><div class="mu">אחרי שהתלמידים יתאמנו, נראה כאן במה הקבוצה טועה הכי הרבה.</div></div>`; return; }
  h += `<div class="card"><h2>הספוטים שהקבוצה טועה בהם השבוע</h2>${g.spots.length ? `<div class="spl">${g.spots.map((x, j) => `<div class="sp"><div><b>${spotTxt(x.m, x.k)}</b><div class="mu sm">${x.players} ${x.players === 1 ? "שחקן" : "שחקנים"} · ${x.bad} טעויות מתוך ${x.n} (${x.rate}%)</div></div><div class="spa"><button class="btn" data-ch="${j}">אתגר</button><button class="btn" data-hw="${j}">שיעורי בית</button></div></div>`).join("")}</div>` : '<div class="mu sm">אין ספוט שחזר על עצמו עם טעויות השבוע.</div>'}</div>`;
  h += `<div class="card" style="margin-top:14px"><h2>לפי תרגיל</h2><div class="tlist">${g.drills.map((t) => `<div><span>${drillHe(t.m)}</span><span class="mu sm">${t.players} שחקנים · ${t.n} החלטות</span><span class="bar ok"><i style="width:${t.score}%"></i></span><b>ציון ${t.score}</b></div>`).join("")}</div></div>`;
  $("cbody").innerHTML = h;
  $("cbody").querySelectorAll("[data-ch]").forEach((b) => (b.onclick = () => { CB = { mod: g.spots[+b.dataset.ch].m, spots: [], cur: null }; CTAB = "mk"; drawCoach(); }));
  $("cbody").querySelectorAll("[data-hw]").forEach((b) => (b.onclick = () => { const x = g.spots[+b.dataset.hw]; CO.preMod = x.m; CO.preTo = null; CTAB = "hw"; drawCoach(); }));
}
const drillOpts = (sel) => Object.keys(DRILLS).filter((d) => !DRILLS[d].content).map((d) => `<option value="${d}" ${d === sel ? "selected" : ""}>${DRILLS[d].he}</option>`).join("");
function shareBox(url, text) {
  const wa = "https://wa.me/?text=" + encodeURIComponent(text + " " + url);
  return `<div class="out">${esc(url)}</div><div class="shr"><button class="btn" data-copy="${esc(url)}">העתקה</button><a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">שליחה בוואטסאפ</a></div>`;
}
function bindCopy(root) { root.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(b.dataset.copy).then(() => toast("הקישור הועתק")); })); }
function tabMake() {
  if (!CB) CB = { mod: "push", spots: [], cur: null };
  if (!CB.cur || CB.cur.mod !== CB.mod) CB.cur = { mod: CB.mod, p: DRILLS[CB.mod].gen(Math.random) };
  const canMake = !CO.admin || CO.coach;
  let h = `<div class="mk2">`;
  if (canMake) {
    const Q = DRILLS[CB.cur.mod].build(CB.cur.p);
    h += `<div class="card"><h2>אתגר ספוט</h2>
      <div class="frm"><select id="chMod" class="inp">${drillOpts(CB.mod)}</select><input class="inp" id="chT" maxlength="60" placeholder="שם האתגר" value="${esc(CB.title || "")}"></div>
      <div class="chprev"><div class="ctx">${Q.tags.map((t) => `<span class="tag">${t}</span>`).join("")}<span class="tag y"><bdi>${esc(skOf(CB.cur.mod, CB.cur.p))}</bdi></span></div>${Q.view || tableHTML(Q.T)}${Q.extra || ""}<div class="prompt"><div class="q">${noCut(Q.q)}</div><div class="a">${noCut(Q.sub)}</div></div></div>
      <div class="shr"><button class="btn" id="chNew">ספוט אחר</button><button class="btn" id="chAdd" ${CB.spots.length >= 5 ? "disabled" : ""}>הוספה לאתגר</button></div>
      ${CB.spots.length ? `<div class="chsel">${CB.spots.map((x, j) => `<span class="tag g">${j + 1}. <bdi>${esc(skOf(x.mod, x.p))}</bdi> <button class="xx" data-rm="${j}" aria-label="הסרה">✕</button></span>`).join("")}</div>` : ""}
      <button class="btn pri full" id="chGo" ${CB.spots.length ? "" : "disabled"}>יצירת אתגר${CB.spots.length ? ` (${CB.spots.length} ${CB.spots.length > 1 ? "ספוטים" : "ספוט"})` : ""}</button><div id="chOut"></div></div>`;
    h += `<div class="card"><h2>קישור לתרגיל</h2><div class="frm"><select id="cbMod" class="inp">${drillOpts("push")}</select><select id="cbN" class="inp">${[5, 10, 15, 20].map((n) => `<option ${n === 10 ? "selected" : ""} value="${n}">${n} שאלות</option>`).join("")}</select><input class="inp" id="cbT" maxlength="60" placeholder="כותרת"></div>
      <button class="btn pri full" id="cbGo">יצירת קישור</button><div id="cbOut"></div></div>`;
  }
  h += `</div><div class="sec">האתגרים שלך</div>`;
  h += CO.challenges.length ? `<div class="mkl">${CO.challenges.map((c) => `<div class="card"><div class="mkh"><div><b>${esc(c.title || drillHe(c.mod))}</b><div class="mu sm">${drillHe(c.mod)} · ${c.spots.length} ${c.spots.length > 1 ? "ספוטים" : "ספוט"} · ${dateTxt(c.ts)}${c.coach ? " · " + esc(c.coach) : ""}</div></div><span class="tag g">${c.players} שיחקו</span></div>
    ${c.board.length ? `<div class="board">${c.board.slice(0, 5).map((r) => `<div class="br"><span class="ps">${r.pos}</span><span class="nm">${esc(r.name)}</span><span class="mu sm">${L(r.k + "/" + c.spots.length)}</span><b>${r.score}</b></div>`).join("")}</div>` : ""}
    <details class="more"><summary>קישור לשליחה</summary>${shareBox(c.url, (c.title || "אתגר ספוט") + " - אתגר ב-OUTPLAY:")}</details></div>`).join("")}</div>` : `<div class="mu sm">עוד לא יצרת אתגר.</div>`;
  h += `<div class="sec">הקישורים שלך</div>`;
  h += CO.links.length ? `<div class="mkl">${CO.links.map((l) => `<div class="card"><div class="mkh"><div><b>${esc(l.title || drillHe(l.mod))}</b><div class="mu sm">${drillHe(l.mod)} · ${l.n} שאלות · ${dateTxt(l.ts)}${l.coach ? " · " + esc(l.coach) : ""}</div></div><span class="tag g">${l.uses} נכנסו</span></div>
    ${l.res.length ? `<div class="board">${l.res.slice(0, 6).map((r) => `<div class="br"><span class="nm">${esc(r.name)}</span><span class="mu sm">${r.k} החלטות</span><b>${r.score}</b></div>`).join("")}</div>` : ""}
    <details class="more"><summary>קישור לשליחה</summary>${shareBox(l.url, (l.title || drillHe(l.mod)) + " - תרגיל ב-OUTPLAY:")}</details></div>`).join("")}</div>` : `<div class="mu sm">עוד לא יצרת קישור.</div>`;
  $("cbody").innerHTML = h; bindCopy($("cbody")); placeChips($("cbody"));
  if (!canMake) return;
  $("chMod").onchange = (e) => { CB = { mod: e.target.value, spots: CB.mod === e.target.value ? CB.spots : [], cur: null, title: $("chT").value }; tabMake(); };
  $("chT").oninput = (e) => (CB.title = e.target.value);
  $("chNew").onclick = () => { CB.cur = null; tabMake(); };
  $("chAdd").onclick = () => { if (CB.spots.length < 5) { CB.spots.push(CB.cur); CB.cur = null; tabMake(); } };
  $("cbody").querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { CB.spots.splice(+b.dataset.rm, 1); tabMake(); }));
  $("chGo").onclick = async () => {
    const d = await api("/api/lab/challenge", { mod: CB.mod, title: $("chT").value, spots: CB.spots.map((x) => x.p) });
    if (!d.ok) return toast(d.error || "יצירת האתגר נכשלה");
    CB = { mod: CB.mod, spots: [], cur: null }; CO.challenges.unshift(Object.assign(d.ch, { url: d.url }));
    tabMake(); $("chOut").innerHTML = shareBox(d.url, (d.ch.title || "אתגר ספוט") + " - אתגר ב-OUTPLAY:"); bindCopy($("chOut"));
  };
  $("cbGo").onclick = async () => {
    const d = await api("/api/lab/link", { mod: $("cbMod").value, n: +$("cbN").value, title: $("cbT").value });
    if (!d.ok) return toast(d.error || "יצירת הקישור נכשלה");
    $("cbOut").innerHTML = shareBox(d.url, (d.link.title || drillHe(d.link.mod)) + " - תרגיל ב-OUTPLAY:"); bindCopy($("cbOut"));
    CO.links.unshift(Object.assign(d.link, { url: d.url, ts: Date.now(), uses: 0, res: [] }));
  };
}
function tabHw() {
  const canMake = !CO.admin || CO.coach, st = CO.students;
  const sessions = (CO.sessions || []).filter((x) => x.players.length);
  const tqOn = (tid) => (CO.topics || []).some((t) => t.id === tid && !t.hidden);
  if (CO.preSess) { const ss = sessions.find((x) => x.id === CO.preSess); if (ss) { CO.preTo = ss.players.map((p) => p.uid); CO.hwSess = ss.id; if (ss.topic && tqOn(ss.topic)) CO.preMod = "tq" + ss.topic; } CO.preSess = null; }
  const sel = new Set(CO.preTo || []);
  const due = new Date(Date.now() + 7 * 86400000), dueV = due.getFullYear() + "-" + String(due.getMonth() + 1).padStart(2, "0") + "-" + String(due.getDate()).padStart(2, "0");
  let h = "";
  if ((CO.topics || []).length) h += `<div class="card"><h2>שיעורי בית לפי נושא</h2><div class="mu sm">אחרי אימון עם נושא, מי שישב באימון מקבל את השאלות של הנושא ברמה שלו, עם 7 ימים להגשה. אפשר גם לשלוח נושא מכאן לקבוצה של אימון.</div>
    <div class="tql" style="margin-top:10px">${CO.topics.map((t) => `<div class="tqc in"><div><div class="t"><span class="tqn">${t.id}</span><span>${esc(t.title)}</span>${t.hidden ? '<span class="tag y">מוסתר</span>' : ""}</div><div class="s">שאלות: ${t.levels.map((l) => LV_HE[l] + " " + (t.n[l] || 0)).join(" · ")}</div></div><div class="tqb"><button class="btn sm2" data-pv="${t.id}">תצוגה מקדימה</button>${canMake && !t.hidden ? `<button class="btn sm2 pri" data-tqs="${t.id}">לשליחה</button>` : ""}</div></div>`).join("")}</div></div>`;
  if (canMake) {
    h += `<div class="card"><h2>שיעורי בית חדשים</h2>
      <div class="frm"><select id="hwMod" class="inp">${drillOpts(CO.preMod || "push")}${(CO.topics || []).length ? `<optgroup label="נושאי האימונים">${CO.topics.map((t) => `<option value="tq${t.id}" ${"tq" + t.id === CO.preMod ? "selected" : ""} ${t.hidden ? "disabled" : ""}>${t.id}. ${esc(t.title)}${t.hidden ? " (מוסתר)" : ""}</option>`).join("")}</optgroup>` : ""}</select><select id="hwN" class="inp">${[5, 10, 15, 20, 30].map((n) => `<option value="${n}" ${n === 10 ? "selected" : ""}>${n} החלטות</option>`).join("")}</select><label class="dl2"><span class="mu sm">להגיש עד</span><input type="date" class="inp" id="hwDue" value="${dueV}"></label></div>
      <div class="frm"><input class="inp" id="hwT" maxlength="60" placeholder="כותרת"><input class="inp" id="hwNote" maxlength="200" placeholder="הערה לתלמידים"></div><div class="mu sm" id="hwTq" style="display:none"></div>
      ${sessions.length ? `<div class="sec" style="margin-top:12px">מאימון</div><div class="chips">${sessions.slice(0, 8).map((x) => `<button class="chip ${CO.hwSess === x.id ? "on" : ""}" data-ss="${esc(x.id)}">${esc(x.title)} · ${esc(x.when)}</button>`).join("")}</div>` : ""}
      <div class="sec" style="margin-top:12px">למי</div>
      <div class="chips"><button class="chip" data-all="0">כל התלמידים</button>${[1, 2, 3].filter((l) => st.some((s) => s.lv === l)).map((l) => `<button class="chip" data-all="${l}">קבוצת ${LV_HE[l]}</button>`).join("")}<button class="chip" data-all="-1">ניקוי</button></div>
      <div class="pick">${st.map((s) => `<label class="pk"><input type="checkbox" value="${esc(s.uid)}" ${sel.has(s.uid) ? "checked" : ""}><span>${esc(s.name)}</span>${s.lv ? `<span class="tag">${LV_HE[s.lv]}</span>` : ""}</label>`).join("") || '<span class="mu sm">עוד אין תלמידים בקבוצה</span>'}</div>
      <button class="btn pri full" id="hwGo">שליחה</button></div>`;
  }
  h += `<div class="sec">שיעורי בית ששלחת</div>`;
  h += CO.homework.length ? `<div class="mkl">${CO.homework.map((x) => { const fin = x.to.filter((t) => t.fin).length; return `<div class="card"><div class="mkh"><div><b>${esc(x.title || drillHe(x.mod))}</b><div class="mu sm">${TQM(x.mod) ? `נושא ${TQM(x.mod)}${x.lv ? " · רמת " + LV_HE[x.lv] : ""} · ${x.n} שאלות${x.auto ? " · נשלח אחרי האימון" : ""}` : `${drillHe(x.mod)} · ${x.n} החלטות`} · עד ${dateTxt(x.due)}${x.sessTitle ? " · " + esc(x.sessTitle) : ""}${x.coach ? " · " + esc(x.coach) : ""}</div></div><span class="tag ${fin === x.to.length ? "g" : ""}">${L(fin + "/" + x.to.length)} הגישו</span></div>
    <div class="who2">${x.to.map((t) => `<span class="tag ${t.fin ? "g" : t.k ? "y" : ""}">${esc(t.name)}${t.fin ? (t.score != null ? " · " + t.score : "") : t.k ? " · " + L(t.k + "/" + x.n) : ""}</span>`).join("")}</div>
    ${canMake ? `<button class="lnk" data-off="${esc(x.id)}">הסרה</button>` : ""}</div>`; }).join("")}</div>` : `<div class="mu sm">עוד לא שלחת שיעורי בית.</div>`;
  $("cbody").innerHTML = h;
  CO.preTo = null; CO.preMod = null;
  $("cbody").querySelectorAll("[data-pv]").forEach((b) => (b.onclick = () => openTopic(+b.dataset.pv)));
  if (!canMake) return;
  const syncHw = () => {
    const tq = TQM($("hwMod").value), T = tq && (CO.topics || []).find((t) => t.id === tq), e = $("hwTq");
    $("hwN").style.display = tq ? "none" : ""; $("hwT").style.display = tq ? "none" : ""; e.style.display = tq ? "" : "none";
    if (T) e.textContent = "כל תלמיד מקבל את השאלות של הנושא ברמה שלו (" + T.levels.map((l) => LV_HE[l] + ": " + (T.n[l] || 0)).join(", ") + "), עם הסבר אחרי כל תשובה.";
  };
  syncHw(); $("hwMod").onchange = syncHw;
  $("cbody").querySelectorAll("[data-tqs]").forEach((b) => (b.onclick = () => { $("hwMod").value = "tq" + b.dataset.tqs; syncHw(); $("hwMod").scrollIntoView({ behavior: "smooth", block: "center" }); }));
  const boxes = () => [...$("cbody").querySelectorAll(".pick input")];
  $("cbody").querySelectorAll("[data-all]").forEach((b) => (b.onclick = () => { const l = +b.dataset.all; boxes().forEach((i) => { const s = st.find((x) => x.uid === i.value); i.checked = l === -1 ? false : !l || (s && s.lv === l); }); }));
  $("cbody").querySelectorAll("[data-ss]").forEach((b) => (b.onclick = () => { const ss = sessions.find((x) => x.id === b.dataset.ss); CO.hwSess = CO.hwSess === ss.id ? null : ss.id; const u = new Set(ss.players.map((p) => p.uid)); $("cbody").querySelectorAll("[data-ss]").forEach((c) => c.classList.toggle("on", c.dataset.ss === CO.hwSess)); if (CO.hwSess) { boxes().forEach((i) => (i.checked = u.has(i.value))); if (!$("hwT").value) $("hwT").value = "אחרי " + ss.title; if (ss.topic && tqOn(ss.topic)) { $("hwMod").value = "tq" + ss.topic; syncHw(); } } }));
  $("cbody").querySelectorAll("[data-off]").forEach((b) => (b.onclick = async () => { if (!confirm("להסיר את שיעורי הבית?")) return; const d = await api("/api/lab/hw/off", { id: b.dataset.off }); if (d.ok) { CO.homework = CO.homework.filter((x) => x.id !== b.dataset.off); tabHw(); } }));
  $("hwGo").onclick = async () => {
    const to = boxes().filter((i) => i.checked).map((i) => i.value);
    if (!to.length) return toast("צריך לבחור לפחות שחקן אחד");
    const dv = $("hwDue").value.split("-").map(Number), dueMs = new Date(dv[0], dv[1] - 1, dv[2], 23, 59).getTime();
    const d = await api("/api/lab/hw", { mod: $("hwMod").value, n: +$("hwN").value, due: dueMs, title: $("hwT").value, note: $("hwNote").value, to, sess: CO.hwSess || "" });
    if (!d.ok) return toast(d.error || "השליחה נכשלה");
    CO.homework.unshift(...(d.hws || [d.hw])); CO.hwSess = null;
    toast(d.mailed ? `נשלח ל-${to.length} שחקנים, ${d.mailed === to.length ? "גם במייל" : d.mailed + " מהם גם במייל"}` : `נשלח ל-${to.length} שחקנים`);
    tabHw();
  };
}
// a challenge already played: straight to the leaderboard
function sumChallenge(c) {
  APP.innerHTML = `<div class="sum"><div class="mu">${esc(c.title || "אתגר ספוט")}</div><h1 style="margin-top:8px">כבר שיחקת באתגר הזה</h1><div class="card" style="text-align:right;margin-top:14px">${boardHTML(c)}</div><div style="display:grid;gap:10px;margin-top:18px"><button class="btn full" id="sHome">לדף הבית</button></div></div>`;
  $("sHome").onclick = () => { history.pushState({}, "", "/lab"); route(); };
}
/* ---------- routing ---------- */
async function route() {
  const m = location.pathname.match(/^\/lab\/x\/([a-f0-9]{8,16})$/);
  if (!ME) { APP.innerHTML = '<div class="spin"></div>'; const d = await api("/api/lab/me"); CFG = d; ME = d.signedIn ? d : { signedIn: false }; }
  regTopics();
  if (m) {
    const d = await api("/api/lab/link/" + m[1]);
    if (!d.ok) { history.replaceState({}, "", "/lab"); toast("הקישור לא נמצא"); return route(); }
    if (!ME.signedIn) return loginView(d.link);
    history.replaceState({}, "", "/lab");
    const me = await api("/api/lab/me"); if (me.signedIn) ME = me;
    return startRun({ mod: d.link.mod, n: d.link.n, seed: d.link.seed, link: d.link, title: d.link.title });
  }
  const cm = location.pathname.match(/^\/lab\/c\/([a-f0-9]{8,16})$/);
  if (cm) {
    const d = await api("/api/lab/c/" + cm[1]);
    if (!d.ok) { history.replaceState({}, "", "/lab"); toast("האתגר לא נמצא"); return route(); }
    if (!ME.signedIn) return loginView(null, d.ch);
    history.replaceState({}, "", "/lab");
    if (d.ch.mine.length >= d.ch.spots.length) { sumChallenge(d.ch); return; }
    return startRun({ ch: d.ch, skip: d.ch.mine });
  }
  const hm = location.pathname.match(/^\/lab\/hw\/(\d{1,2})$/);
  if (!ME.signedIn) { if (hm) PEND_TP = +hm[1]; return loginView(null); }
  const me = await api("/api/lab/me"); if (me.signedIn) ME = me;
  if (hm) return openTopic(+hm[1]);
  if (location.pathname === "/lab/review") { history.replaceState({}, "", "/lab"); const d = await api("/api/lab/review"); if (d.ok && d.list.length) return startRun({ review: revList(d.list) }); }
  homeView();
}
window.addEventListener("popstate", () => { if (RUN) { RUN = null; } route(); });
let chipsRaf = 0;
window.addEventListener("resize", () => { cancelAnimationFrame(chipsRaf); chipsRaf = requestAnimationFrame(() => placeChips(APP)); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => placeChips(APP));
document.addEventListener("keydown", (e) => {
  if (!RUN) return;
  if (!RUN.done) { const b = APP.querySelector(`.acts .btn[data-k="${e.key}"]`); if (b) b.click(); }
  else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); next(); }
});
OPRO.lab = { DRILLS, startRun, gradeEV, gradeFreq, icmEq, icmAfter, ftSolve, payOf, _paint: () => PAINT, _eng: { S, DR, LIVE } };
route();
