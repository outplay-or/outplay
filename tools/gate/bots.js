// Bot play against the verified research, so a bot leak cannot come back. Part of the quality gate (tools/gate/run.sh).
// usage: node tools/gate/bots.js [repo dir] [port]
// Starts its own server on its own port with a temporary data file; never point it at the live site.
// Each spot deals every one of the 169 hands to the bot (8-max tournament, BB ante, chip EV; cash spots: 6-max 100BB, no ante),
// plays the actions before it,
// and runs the bot's decision several times. Shares are combo-weighted; "reach" weights each hand by how often the bot
// gets to the spot (its own limp or open). Ranges come from the research rows verified by 2+ sources (docs/sources.md);
// the SB-after-limp checks are price checks (a raise or all-in with any two hands must not win by itself).
const cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || path.join(__dirname, "..", "..")), PORT = +process.argv[3] || 8260;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "op-gate-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const srv = cp.spawn("node", ["./server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "acc.json") }), stdio: "ignore" });
let fails = 0; const ok = (c, m, info) => { if (!c) { fails++; console.log("FAIL", m, info || ""); } else console.log("ok  ", m, info || ""); };
const inR = (x, lo, hi) => x >= lo && x <= hi;

const SPOTS = [
  // first in at 20BB: open % (Simple GTO, ThinkGTO, GTO Wizard/Carter, Brokos)
  { id: "UTG first in 20BB", bot: "UTG", eff: 20, seq: [], chk: (o) => [inR(o.raise, 15.5, 19.5), "raise " + o.raise + "% (research 17.4-17.6)"] },
  { id: "HJ first in 20BB", bot: "HJ", eff: 20, seq: [], chk: (o) => [inR(o.raise, 24, 29), "raise " + o.raise + "% (research 25.9-27.1)"] },
  { id: "CO first in 20BB", bot: "CO", eff: 20, seq: [], chk: (o) => [inR(o.raise, 30, 35.5), "raise " + o.raise + "% (research 31.8-33.3)"] },
  { id: "BTN first in 20BB", bot: "BTN", eff: 20, seq: [], chk: (o) => [inR(o.raise + o.jam, 39, 45), "raise+all-in " + (o.raise + o.jam) + "% (research 41.2-42.6)"] },
  { id: "UTG first in 40BB", bot: "UTG", eff: 40, seq: [], chk: (o) => [inR(o.raise, 16, 20.5), "raise " + o.raise + "% (research 17-18.1)"] },
  // the SB first in at 20BB (Simple GTO, GTO Preflop, BBZ, Brokos)
  { id: "SB first in 20BB", bot: "SB", eff: 20, seq: [], chk: (o) => [inR(o.fold, 11, 17) && inR(o.limp, 50, 62) && inR(o.raise, 14, 21) && inR(o.jam, 9, 16), `fold ${o.fold} limp ${o.limp} raise ${o.raise} all-in ${o.jam} (research 13.2-15.8 / 52.9-58 / 16.9-18 / 11-14.3)`] },
  // the BB after an SB limp (Brokos, BBZ): raises 44-45% at 40BB
  { id: "BB after an SB limp 40BB", R: 24, bot: "BB", hero: "SB", eff: 40, seq: [["SB", "call"]], chk: (o) => [inR(o.raise, 40, 48), "raise " + o.raise + "% (research 44-45)"] },
  // the SB after its own limp: a raise or all-in with any two hands must not win by itself
  { id: "SB limps 20BB, BB raises to 3BB", bot: "SB", eff: 20, seq: [["SB", "call"], ["BB", 3]], reach: "sbm:call", chk: (o) => [o.fold <= 43, "folds " + o.fold + "% of its limps (the price allows at most 40%)"] },
  { id: "SB limps 40BB, BB raises to 3.25BB", bot: "SB", eff: 40, seq: [["SB", "call"], ["BB", 3.25]], reach: "sbm:call", chk: (o) => [o.fold <= 46, "folds " + o.fold + "% of its limps (the price allows at most 43%)"] },
  { id: "SB limps 100BB, BB raises to 3.5BB", bot: "SB", eff: 100, seq: [["SB", "call"], ["BB", 3.5]], reach: "sbm:call", chk: (o) => [o.fold <= 48, "folds " + o.fold + "% of its limps (the price allows at most 45%)"] },
  { id: "SB limps 20BB, BB goes all-in", bot: "SB", eff: 20, seq: [["SB", "call"], ["BB", "jam"]], reach: "sbm:call", hands: ["AA", "KK", "QQ"], chk: (o, h) => [o.call >= 12 && h.every((x) => x.call === 1), "calls " + o.call + "% of its limps (the price needs 13.6%), AA/KK/QQ: " + h.map((x) => x.call).join("/")] },
  // an opener facing an all-in: calls with the opener range of our re-steal solve, never folds the top
  { id: "UTG opens 20BB, BTN all-in", bot: "UTG", hero: "BTN", eff: 20, seq: [["UTG", 2], ["BTN", "jam"]], reach: "live:7", hands: ["AA", "KK", "AKs", "T9s"], chk: (o, h) => [h[0].call === 1 && h[1].call === 1 && h[2].call === 1 && h[3].call === 0 && inR(o.call, 35, 70), "calls " + o.call + "% of its opens; AA/KK/AKs/T9s: " + h.map((x) => x.call).join("/")] },
  { id: "BTN opens 20BB, BB all-in", bot: "BTN", eff: 20, seq: [["BTN", 2], ["BB", "jam"]], reach: "live:2", hands: ["AA", "TT", "AJo", "T7s"], chk: (o, h) => [h[0].call === 1 && h[1].call === 1 && h[2].call === 1 && h[3].call === 0, "calls " + o.call + "% of its opens; AA/TT/AJo/T7s: " + h.map((x) => x.call).join("/")] },
  // cash, 6-max 100BB without ante (rows verified by 2+ sources; docs/cash-research.md). Each bound is the research range
  // plus room for the noise left after 24 decisions a hand (under 0.5 points), so a real leak fails and a fair run does not
  ...[
    ["UTG", 16.5, 19, "17.5-18.3"], ["HJ", 20, 23.5, "21.6"], ["CO", 26.5, 30.5, "27.7"], ["BTN", 40, 45, "40.5-43.4"],
  ].map(([s, lo, hi, r]) => ({ id: "cash " + s + " first in", bot: s, hero: s === "UTG" ? "HJ" : "UTG", n: 6, mode: "c100", R: 24, eff: 100, seq: [], chk: (o) => [inR(o.raise, lo, hi), "raise " + o.raise + "% (research " + r + ")"] })),
  { id: "cash SB first in", bot: "SB", hero: "UTG", n: 6, mode: "c100", R: 24, eff: 100, seq: [], chk: (o) => [inR(o.raise, 36, 45) && o.limp <= 3, `raise ${o.raise} limp ${o.limp} (research raise-or-fold 43.4)`] },
  ...[
    ["UTG", 2.5, 71, 76, 4.5, 7.5, "72.5-73.5 / 5.1-6.0"], ["HJ", 2.5, 68, 74.5, 6, 9, "69.4-71.0 / 7.5"], ["CO", 2.5, 62, 68.5, 8, 11.5, "63.3-66.3 / 9.5-10.4"],
    ["BTN", 2.5, 53, 61, 11, 15.5, "54.9-59.5 / 11.5-14"], ["SB", 3, 41, 52, 14.5, 18.5, "42.0-50.0 / 16.2-16.9"],
  ].map(([s, x, flo, fhi, rlo, rhi, r]) => ({ id: "cash BB vs " + s + " open " + x + "BB", bot: "BB", hero: s === "UTG" ? "HJ" : s === "SB" ? "BTN" : "UTG", n: 6, mode: "c100", R: 24, eff: 100, seq: [[s, x]],
    chk: (o) => [inR(o.fold, flo, fhi) && inR(o.raise, rlo, rhi), `fold ${o.fold} call ${o.call} 3-bet ${o.raise} (research fold / 3-bet ${r})`] })),
  { id: "cash SB vs BTN open 2.5BB", bot: "SB", hero: "UTG", n: 6, mode: "c100", R: 24, eff: 100, seq: [["BTN", 2.5]], chk: (o) => [inR(o.fold, 80, 88) && inR(o.raise, 12, 16), `fold ${o.fold} call ${o.call} 3-bet ${o.raise} (research 84 / 2 / 14)`] },
];

(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    const b = await chromium.launch();
    for (const level of ["pro", "std"]) {
      for (const sp of SPOTS) {
        const p = await b.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
        await p.goto(`http://127.0.0.1:${PORT}/`); await p.waitForTimeout(700);
        const r = await p.evaluate(({ sp, level }) => {
          window.render = function () {}; window._renderImpl = function () {};
          $("num").value = String(sp.n || 8); if (sp.mode) { sel = sp.mode; $("ante").value = "0"; } renderPlayers();
          window.botThinkMs = botThinkMs = () => 1e9; startSession(); G.botLevel = level;
          const S = OPRO.solver, h = heroSeat(), heroLbl = sp.hero || "BB";
          const labs = () => posLabels(G.n, G.hs.inHand, G.hs.sbSeat, G.hs.bbSeat);
          const rep = (k) => k.length === 2 ? [k[0] + "h", k[1] + "d"] : k[2] === "s" ? [k[0] + "s", k[1] + "s"] : [k[0] + "h", k[1] + "d"];
          const reach = (k) => { if (!sp.reach) return 1; const [kind, a] = sp.reach.split(":"); if (kind === "sbm") return OPRO.sbm.mix(sp.eff).m[k][a] || 0; if (kind === "live") return OPRO.live.open(+a, sp.eff).m[k] || 0; return 1; };
          function setup(k) {
            G.p.forEach((q) => { q.stack = Math.max(q.stack, 300 * G.bb); q.allin = false; q.out = false; q.inGame = true; });
            G.lastBB = (G.hs.bbSeat - 1 + G.n) % G.n; newHand();
            if (labs()[h] !== heroLbl) { const L = labs(), j = L.indexOf(heroLbl); G.lastBB = (G.hs.bbSeat + ((h - j + G.n) % G.n) - 1 + G.n) % G.n; newHand(); }
            if (labs()[h] !== heroLbl) return "hero seat " + labs()[h];
            const bb = G.bb; G.p.forEach((q) => { q.stack = Math.max(0, sp.eff * bb - q.total); });
            const bot = labs().indexOf(sp.bot), hk = rep(k), used = new Set(hk); G.p[bot].hole = hk.slice();
            G.p.forEach((q, i) => { if (i === bot || !q.hole) return; q.hole = q.hole.map((c) => { if (!used.has(c)) { used.add(c); return c; } for (const r of "23456789TJQKA") for (const s of "cdhs") { const n = r + s; if (!used.has(n)) { used.add(n); return n; } } return c; }); });
            let si = 0;
            for (let s = 0; s < 40 && G.street === "PREFLOP"; s++) {
              const i = G.current, nm = labs()[i];
              if (si >= sp.seq.length && nm === sp.bot) return null;
              const x = si < sp.seq.length && sp.seq[si][0] === nm ? sp.seq[si++][1] : null;
              revealSeat = i;
              if (!x) act("fold"); else if (x === "jam") act("raise", G.p[i].bet + G.p[i].stack); else if (x === "call") act("call"); else act("raise", x * bb);
            }
            return "the bot never got to act";
          }
          const R = sp.R || 6, t = { fold: 0, limp: 0, call: 0, check: 0, raise: 0, jam: 0 }, per = {}; let T = 0;
          for (const k of S.classes) {
            const w = reach(k); if (w <= 0) continue;
            const e = setup(k); if (e) return { err: k + ": " + e };
            const cur = G.current, q = G.p[cur], c = callAmt(cur), n = (k.length === 2 ? 6 : k[2] === "s" ? 4 : 12) * w; T += n; const mine = { call: 0 };
            for (let r = 0; r < R; r++) {
              const d = window.botDecide(cur); let a;
              if (!d || d.type === "fold") a = "fold";
              else if (d.type === "call") a = c > 0 ? (G.maxBet <= G.bb ? "limp" : "call") : "check";
              else if (d.type === "jam" || (d.type === "raise" && d.amount >= q.bet + q.stack)) a = G.maxBet >= q.bet + q.stack || sp.seq.some((x) => x[1] === "jam") ? "call" : "jam";
              else a = "raise";
              t[a] += n / R; if (a === "call") mine.call += 1 / R;
            }
            per[k] = mine;
          }
          const o = {}; for (const a in t) o[a] = +(100 * t[a] / T).toFixed(1);
          return { o, per };
        }, { sp: Object.fromEntries(Object.entries(sp).filter(([k]) => k !== "chk")), level });
        if (r.err) { ok(false, level + ": " + sp.id, r.err); await p.close(); continue; }
        const hands = (sp.hands || []).map((k) => ({ call: +((r.per[k] || {}).call || 0).toFixed(2) }));
        const [c, info] = sp.chk(r.o, hands);
        ok(c && !errs.length, level + ": " + sp.id, info + (errs.length ? " | page error: " + errs[0] : ""));
        await p.close();
      }
    }
    await b.close();
  } catch (e) { fails++; console.log("ERR", e.message); }
  srv.kill();
  console.log(fails ? fails + " FAILED" : "ALL OK (" + SPOTS.length * 2 + " bot spots)");
  process.exit(fails ? 1 : 0);
})();
