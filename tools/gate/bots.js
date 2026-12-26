// Bot play against the verified research, so a bot leak cannot come back. Part of the quality gate (tools/gate/run.sh).
// usage: node tools/gate/bots.js [repo dir] [port]    (env ONLY="text" runs the spots whose name holds the text; LEVELS="pro")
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
  { id: "UTG opens 20BB, BTN all-in", bot: "UTG", hero: "BTN", R: 24, eff: 20, seq: [["UTG", 2], ["BTN", "jam"]], reach: "live:7", hands: ["AA", "KK", "AKs", "T9s"], chk: (o, h) => [h[0].call === 1 && h[1].call === 1 && h[2].call === 1 && h[3].call === 0 && inR(o.call, 32, 70), "calls " + o.call + "% of its opens; AA/KK/AKs/T9s: " + h.map((x) => x.call).join("/")] },
  { id: "BTN opens 20BB, BB all-in", bot: "BTN", eff: 20, seq: [["BTN", 2], ["BB", "jam"]], reach: "live:2", hands: ["AA", "TT", "AJo", "T7s"], chk: (o, h) => [h[0].call === 1 && h[1].call === 1 && h[2].call === 1 && h[3].call === 0, "calls " + o.call + "% of its opens; AA/TT/AJo/T7s: " + h.map((x) => x.call).join("/")] },
  // tournaments with a BB ante, facing one open (small 3-bet and all-in are counted apart): Poker Academy, GTO Wizard, Laplante, AceSolver
  ...[
    ["BB", "BTN", 40, 2.3, [18, 26], [55, 65], [15, 21], [2, 7], "20.8-22.8 / 59.2-62.9 / 17.2-17.9, all-in 4.6-5.6 of them"],
    ["BB", "CO", 40, 2.3, [25, 33], [53, 63], [10.5, 15.5], [0.5, 3.5], "3-bet 12.7-12.8, all-in 1.7 of them"],
    ["BB", "BTN", 30, 2, [9, 18], [65, 75], [13, 20], [5, 13], "about 13 / 68-71 / 16-18.6, all-in 9.5-11.6 of them"],
    ["SB", "BTN", 40, 2.3, [66, 74], [10, 17], [14.5, 20], [2.5, 6], "71.4 / 11.6 / 17.1-17.9, all-in 4.1-4.5 of them"],
    ["SB", "CO", 40, 2.3, [69, 76], [12, 18], [11, 15.5], [0.5, 3.5], "72.6 / 14.4 / 13.1, all-in 1.8 of them"],
    ["BTN", "CO", 40, 2.3, [72, 79], [13, 18.5], [7.5, 11], [0, 1.5], "75.1 / 15.1 / 8-9.8"],
    ["BTN", "UTG", 40, 2.3, [75, 82], [14, 20], [3.3, 6], [0, 1.5], "78.7 / 16.9 / 4.4"],
  ].map(([b, op, e, x, f, c, r3, j, r]) => ({ id: `${b} vs ${op} open ${x}BB, ${e}BB`, bot: b, hero: op === "UTG" ? "HJ" : "UTG", R: 24, eff: e, seq: [[op, x]],
    chk: (o) => { const t = +(o.raise + o.jam).toFixed(1); return [inR(o.fold, ...f) && inR(o.call, ...c) && inR(t, ...r3) && inR(o.jam, ...j), `fold ${o.fold} pays ${o.call} 3-bet ${t}, all-in ${o.jam} of them (research ${r})`]; } })),
  // the opener facing a 3-bet, shares of the hands it opened: Poker Academy, GTO Wizard, GTO Preflop
  ...[
    ["CO", "BTN", 40, 2.3, 6.8, 3, [36, 47], [34, 46], [15, 24], "40.2 / 40.2 / 19.6"],
    ["BTN", "BB", 40, 2.3, 9.1, 2, [43, 55], [34, 46], [8, 16], "49.6 / 38.4 / 12.1"],
    ["HJ", "BB", 40, 2.3, 9.3, 4, [44, 56], [34, 47], [6, 13], "47.6 / 43.3 / 9.1"],
    ["BTN", "BB", 20, 2, 6, 2, [38, 50], [27, 40], [18, 28], "44.3 / 33.8 / 21.8"],
    ["CO", "SB", 50, 2.3, 8, 3, [29, 40], [52, 66], [4, 11], "fold 35, 4-bet 6.7"],
  ].map(([b, th, e, x, x3, nb, f, c, j, r]) => ({ id: `${b} opens ${e}BB, ${th} 3-bets to ${x3}BB`, bot: b, hero: th === "BB" ? "UTG" : "BB", R: 24, eff: e, seq: [[b, x], [th, x3]], reach: "live:" + nb,
    chk: (o) => { const t = +(o.raise + o.jam).toFixed(1); return [inR(o.fold, ...f) && inR(o.call, ...c) && inR(t, ...j), `fold ${o.fold} pays ${o.call} re-raise ${t}, small ${o.raise} of them (research ${r})`]; } })),
  // an open that somebody already paid. The BB: 40BB (GTO Wizard) and 80BB (Poker Academy) against the CO and a BTN call, and against
  // the BTN and an SB call (GTO Wizard)
  ...[
    [[["CO", 2.3], ["BTN", "call"]], 40, [34, 44], [44, 55], [9.5, 15], [4, 8.5], "38.8 / 49.1 / 12.1, all-in 5.9 of them"],
    [[["CO", 2.3], ["BTN", "call"]], 80, [34, 45], [43, 55], [9, 14.5], [0.3, 3], "39.4 / 48.9 / 11.6, all-in 1.5 of them"],
    [[["BTN", 2.3], ["SB", "call"]], 40, [21, 34], [53, 66], [10.5, 17], [6, 12], "pays 57.9-70.8, 3-bet 7.4-13.6, all-in 9.2"],
  ].map(([seq, e, f, c, r3, j, r]) => ({ id: `BB vs ${seq[0][0]} open and ${seq[1][0]} call, ${e}BB`, bot: "BB", hero: "UTG", R: 24, eff: e, seq,
    chk: (o) => { const t = +(o.raise + o.jam).toFixed(1); return [inR(o.fold, ...f) && inR(o.call, ...c) && inR(t, ...r3) && inR(o.jam, ...j), `fold ${o.fold} pays ${o.call} 3-bet ${t}, all-in ${o.jam} of them (research ${r})`]; } })),
  // the answer to a 3-bet after that call: the opener (80BB Poker Academy, 100BB GTO Wizard), and the player who paid once the opener
  // folded (GTO Wizard: pays 54 at 100BB). Together they may not fold so much that a 3-bet with any two hands wins by itself
  ...[
    ["CO", "live:3", 80, 12.3, [64, 76], [8, 19], [11, 21], "70 / 14 / 16"],
    ["CO", "live:3", 100, 12.5, [58, 72], [19, 32], [5, 14], "re-raises 9"],
    ["BTN", "call:BTN:CO", 100, 12.5, [35, 48], [47, 60], [1, 9], "pays 54"],
    ["CO", "live:3", 40, 9.8, [64, 77], [3, 13], [16, 27], "all-in 25 at 30BB"],
    ["BTN", "call:BTN:CO", 40, 9.8, [53, 66], [14, 28], [13, 24], "pays 11 at 30BB, 54 at 100BB; together the two may fold up to 55, so about 74 each"],
  ].map(([b, reach, e, x, f, c, j, r]) => ({ id: `CO open, BTN call, BB to ${x}BB, ${e}BB: ${b === "CO" ? "the CO" : "the BTN after the CO folds"}`, bot: b, hero: "UTG", R: 24, eff: e, seq: [["CO", 2.3], ["BTN", "call"], ["BB", x]], reach,
    chk: (o) => { const t = +(o.raise + o.jam).toFixed(1); return [inR(o.fold, ...f) && inR(o.call, ...c) && inR(t, ...j), `fold ${o.fold} pays ${o.call} re-raise ${t} (research ${r})`]; } })),
  { id: "CO open, BTN call, BB all-in, 40BB: the CO", bot: "CO", hero: "UTG", R: 24, eff: 40, seq: [["CO", 2.3], ["BTN", "call"], ["BB", "jam"]], reach: "live:3", hands: ["AA", "AKs", "A5s", "T8s"], chk: (o, h) => [inR(o.call, 9, 20) && h[0].call === 1 && h[1].call >= 0.95 && h[2].call < 0.1 && h[3].call < 0.1, `pays ${o.call}% of its opens (the price shared with the BTN); AA/AKs/A5s/T8s: ` + h.map((x) => x.call).join("/")] },
  { id: "CO open, BTN call, BB all-in, 40BB: the BTN after the CO folds", bot: "BTN", hero: "UTG", R: 24, eff: 40, seq: [["CO", 2.3], ["BTN", "call"], ["BB", "jam"]], reach: "call:BTN:CO", hands: ["AQs", "AJs", "76s", "KTo"], chk: (o, h) => [inR(o.call, 13, 30) && h[0].call >= 0.95 && h[1].call >= 0.8 && h[2].call < 0.1 && h[3].call < 0.1, `pays ${o.call}% of the hands it paid the open with; AQs/AJs/76s/KTo: ` + h.map((x) => x.call).join("/")] },
  // the opener facing an all-in over the open: 40BB from the SB (Poker Academy: 21.7% of the CO's opens pay, 21.0% of the BTN's)
  { id: "CO opens 40BB, SB all-in", bot: "CO", R: 24, eff: 40, seq: [["CO", 2.3], ["SB", "jam"]], reach: "live:3", hands: ["AA", "AKo", "KTs", "A5s"], chk: (o, h) => [inR(o.call, 16, 26) && h[0].call === 1 && h[1].call >= 0.95 && h[2].call < 0.2 && h[3].call < 0.2, `pays ${o.call}% of its opens (research 21.7); AA/AKo/KTs/A5s: ` + h.map((x) => x.call).join("/")] },
  { id: "BTN opens 40BB, SB all-in", bot: "BTN", R: 24, eff: 40, seq: [["BTN", 2.3], ["SB", "jam"]], reach: "live:2", hands: ["AA", "AKo", "K9s"], chk: (o, h) => [inR(o.call, 15, 25) && h[0].call === 1 && h[1].call >= 0.95 && h[2].call < 0.2, `pays ${o.call}% of its opens (research 21.0); AA/AKo/K9s: ` + h.map((x) => x.call).join("/")] },
  // the opener goes all-in over the bot's 3-bet: never folds the top, never pays with the bottom of its 3-bets
  { id: "CO opens 40BB, BTN 3-bets, CO all-in", bot: "BTN", R: 24, eff: 40, seq: [["CO", 2.3], ["BTN", 6.8], ["CO", "jam"]], hands: ["AA", "KK", "AKs", "Q7s", "K9o"], chk: (o, h) => [h[0].call === 1 && h[1].call === 1 && h[2].call >= 0.95 && h[3].call < 0.3 && h[4].call < 0.05, "AA/KK/AKs/Q7s/K9o pay: " + h.map((x) => x.call).join("/")] },
  // final table: the prize money makes a call of an all-in much tighter than in chips, also above 15BB
  { id: "final table, 6 left: BB vs a BTN all-in of 25BB", bot: "BB", hero: "UTG", n: 6, mode: "ft40", R: 12, eff: 25, seq: [["BTN", "jam"]], hands: ["AA", "TT", "KTs", "A7o"], chk: (o, h) => [inR(o.call, 3, 12) && h[0].call === 1 && h[1].call >= 0.9 && h[2].call < 0.1 && h[3].call < 0.1, `pays ${o.call}% (in chips about 15%); AA/TT/KTs/A7o: ` + h.map((x) => x.call).join("/")] },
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
    const only = process.env.ONLY || "", jobs = []; for (const level of (process.env.LEVELS || "pro,std").split(",")) for (const sp of SPOTS) if (sp.id.includes(only)) jobs.push([level, sp]);
    // two pages side by side; the lines come out in the order of the list
    const out = [], work = async () => {
      for (let q; (q = jobs.findIndex((x) => !x[2])) >= 0;) {
        jobs[q][2] = 1; const [level, sp] = jobs[q], ok = (c, m, info) => (out[q] = [c, m, info]);
        const p = await b.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); await p.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
        await p.goto(`http://127.0.0.1:${PORT}/`); await p.waitForTimeout(700);
        const r = await p.evaluate(({ sp, level }) => {
          window.render = function () {}; window._renderImpl = function () {};
          $("num").value = String(sp.n || 8); if (sp.mode) { sel = sp.mode; $("ante").value = "0"; } renderPlayers();
          window.botThinkMs = botThinkMs = () => 1e9; startSession(); G.botLevel = level;
          const S = OPRO.solver, h = heroSeat(), heroLbl = sp.hero || "BB";
          const labs = () => posLabels(G.n, G.hs.inHand, G.hs.sbSeat, G.hs.bbSeat);
          const rep = (k) => k.length === 2 ? [k[0] + "h", k[1] + "d"] : k[2] === "s" ? [k[0] + "s", k[1] + "s"] : [k[0] + "h", k[1] + "d"];
          const reach = (k) => { if (!sp.reach) return 1; const [kind, a] = sp.reach.split(":"); if (kind === "sbm") return OPRO.sbm.mix(sp.eff).m[k][a] || 0; if (kind === "call") { const F = OPRO.t3.open(a, sp.reach.split(":")[2], 2.3, sp.eff); return F.w[S.idxOf[k]].call; } if (kind === "live") return OPRO.live.open(+a, sp.eff).m[k] || 0; return 1; };
          function setup(k) {
            G.p.forEach((q) => { q.stack = Math.max(q.stack, 300 * G.bb); q.allin = false; q.out = false; q.inGame = true; });
            G.lastBB = (G.hs.bbSeat - 1 + G.n) % G.n; newHand();
            if (labs()[h] !== heroLbl) { const L = labs(), j = L.indexOf(heroLbl); G.lastBB = (G.hs.bbSeat + ((h - j + G.n) % G.n) - 1 + G.n) % G.n; newHand(); }
            if (labs()[h] !== heroLbl && sp.n !== 6) return "hero seat " + labs()[h];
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
    };
    await Promise.all([work(), work()]); out.forEach((x) => ok(...x));
    await b.close();
  } catch (e) { fails++; console.log("ERR", e.message); }
  srv.kill();
  console.log(fails ? fails + " FAILED" : "ALL OK (" + SPOTS.length * 2 + " bot spots)");
  process.exit(fails ? 1 : 0);
})();
