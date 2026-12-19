"use strict";
/* OUTPLAY practice lab - level 3 modules.
   The server sends this file only to accounts whose tier opens level 3 (/api/content/gym/3.js).
   It runs inside pro.js through OPRO._gym.add: X carries the shared helpers. */
OPRO._gym.add(3, (X) => {
const { S, DR, ICM, BX, GYM, pick, ri, wIn, sampleCards, ISO, pct, posName, rng, gridHTML, SRC } = X;
const R = (...a) => X.R()(...a);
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
};
const BUILD = {
  mix(sp) {
    const p = sp.p;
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
        return { ok: choice === String(bi), loss: 0, html: `<p>${p.k}: <b>${Math.round(W * 100)}%</b> ${act}.</p><p class="opr-note">ידיים בגבול הטווח משוחקות באסטרטגיה מעורבת: לפעמים כך ולפעמים אחרת, כדי שהיריב לא יוכל לנצל אותך. ידיים עם בלוקרים טובים (A או K) או עם יכולת לשחק אחרי הפלופ (סוטד, מחוברות) הן המועמדות הטבעיות. הטבלאות הן קירוב, לא פלט של סולבר.</p>` };
      },
    };
  },
  combo(sp) {
    const p = sp.p;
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
  },
};

return { GEN, BUILD };
});
