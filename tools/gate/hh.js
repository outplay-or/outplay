// The hand-history analyzer: the player's own GGPoker hands and hands in the PokerStars layout, rebuilt on the table engine
// and graded by the coach. ClubGG's own files are checked in tools/gate/hhclub.js.
// Part of the quality gate (tools/gate/run.sh). usage: node tools/gate/hh.js [repo dir] [port]
// Starts its own server on its own port with a temporary data file; never point it at the live site.
// The hands below are made up (made-up names and hand numbers), written in the two sites' text formats.
// Checks: reading (counts, skipped hands and why), the seats and blinds rebuilt right (9-max, 6-max, heads-up, cash and
// tournaments), grades with a clear answer, the review screens, and privacy: no request carries the text, nothing of the
// page's saved data changes, no live room is rejoined, and the hidden copy of the page is gone at the end.
// The deeper report: the play-style numbers counted exactly on hands made for it, the tables by position, stack depth
// and street, the costliest decisions, where most was lost, and the text the player copies for the coach.
const cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || path.join(__dirname, "..", "..")), PORT = +process.argv[3] || 8264;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "op-gate-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const srv = cp.spawn("node", ["./server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "acc.json") }), stdio: "ignore" });
let fails = 0; const ok = (c, m, info) => { if (!c) { fails++; console.log("FAIL", m, info || ""); } else console.log("ok  ", m, info || ""); };

const N8 = ["Zorvan", "Pelko", "Quist", "Ravid", "Sumla", "Tobru", "Ulmer", "Vasko", "Wendo"];
const seatsOf = (names, stacks, fmt) => names.map((n, i) => `Seat ${i + 1}: ${n} (${fmt(stacks[i] != null ? stacks[i] : stacks[0])} in chips)`).join("\n");
const c = (v) => v.toLocaleString("en-US");
const usd = (v) => "$" + (Math.round(v * 100) / 100);
const ggT = (id, lvl, btn, names, stacks, posts, hero, cards, lines) =>
  `Poker Hand #TM91000${id}: Tournament #9100001, Sample Series $10 Hold'em No Limit - Level${lvl} - 2026/12/01 20:${id}:00
Table '7' ${names.length}-max Seat #${btn} is the button
${seatsOf(names, stacks, c)}
${posts.join("\n")}
*** HOLE CARDS ***
${names.map((n) => (n === hero ? `Dealt to ${n} [${cards}]` : `Dealt to ${n} `)).join("\n")}
${lines.join("\n")}
*** SUMMARY ***
Total pot 0 | Rake 0
`;
const antes = (names, a) => names.map((n) => `${n}: posts the ante ${c(a)}`);
// A: 8-max 20BB, Hero first in UTG with 7-2 offsuit and opens: a clear mistake
const A8 = ["Zorvan", "Pelko", "Hero", "Quist", "Ravid", "Sumla", "Tobru", "Ulmer"];
const hA = ggT("01", "10(400/800(100))", 8, A8, [16000], [...antes(A8, 100), "Zorvan: posts small blind 400", "Pelko: posts big blind 800"], "Hero", "7h 2c",
  ["Hero: raises 800 to 1,600", "Quist: folds", "Ravid: folds", "Sumla: folds", "Tobru: folds", "Ulmer: folds", "Zorvan: folds", "Pelko: folds", "Uncalled bet (800) returned to Hero"]);
// B: 6-max 15BB, the SB goes all-in, Hero in the BB folds aces: a blunder
const B6 = ["Zorvan", "Pelko", "Quist", "Ravid", "Sumla", "Hero"];
const hB = ggT("02", "10(400/800(100))", 4, B6, [12000], [...antes(B6, 100), "Sumla: posts small blind 400", "Hero: posts big blind 800"], "Hero", "As Ad",
  ["Zorvan: folds", "Pelko: folds", "Quist: folds", "Ravid: folds", "Sumla: raises 11,100 to 11,900 and is all-in", "Hero: folds", "Uncalled bet (11,100) returned to Sumla"]);
// C: the same spot, Hero calls with aces: right
const hC = hB.replace("TM9100002", "TM9100003").replace("20:02:00", "20:03:00").replace("Hero: folds\nUncalled bet (11,100) returned to Sumla", "Hero: calls 11,100 and is all-in\n*** FLOP *** [Kd 7s 2c]\n*** TURN *** [Kd 7s 2c] [5h]\n*** RIVER *** [Kd 7s 2c 5h] [9d]\n*** SHOWDOWN ***");
// D: 8-max 10BB, folded to Hero in the SB with A-K offsuit, all-in: right
const D8 = ["Zorvan", "Pelko", "Hero", "Quist", "Ravid", "Sumla", "Tobru", "Ulmer"];
const hD = ggT("04", "12(500/1,000(125))", 2, D8, [10000], [...antes(D8, 125), "Hero: posts small blind 500", "Quist: posts big blind 1,000"], "Hero", "Ac Kd",
  ["Ravid: folds", "Sumla: folds", "Tobru: folds", "Ulmer: folds", "Zorvan: folds", "Pelko: folds", "Hero: raises 8,875 to 9,875 and is all-in", "Quist: folds", "Uncalled bet (8,875) returned to Hero"]);
// E: heads-up 12BB, Hero on the button (posts the SB) all-in with K-9 offsuit: right
const hE = ggT("05", "14(600/1,200(150))", 1, ["Hero", "Zorvan"], [14400], ["Hero: posts the ante 150", "Zorvan: posts the ante 150", "Hero: posts small blind 600", "Zorvan: posts big blind 1,200"], "Hero", "Kh 9c",
  ["Hero: raises 13,050 to 14,250 and is all-in", "Zorvan: folds", "Uncalled bet (13,050) returned to Hero"]);
// F: 8-max 25BB, Hero opens the CO with A-Q suited, the BTN goes all-in, Hero calls: two decisions, both right
const F8 = ["Zorvan", "Pelko", "Quist", "Ravid", "Sumla", "Hero", "Tobru", "Ulmer"];
const hF = ggT("06", "10(400/800(100))", 7, F8, [20000], [...antes(F8, 100), "Ulmer: posts small blind 400", "Zorvan: posts big blind 800"], "Hero", "Ah Qh",
  ["Pelko: folds", "Quist: folds", "Ravid: folds", "Sumla: folds", "Hero: raises 880 to 1,680", "Tobru: raises 18,220 to 19,900 and is all-in", "Ulmer: folds", "Zorvan: folds", "Hero: calls 18,220 and is all-in",
    "*** FLOP *** [Jd 8s 3c]", "*** TURN *** [Jd 8s 3c] [2h]", "*** RIVER *** [Jd 8s 3c 2h] [6d]", "*** SHOWDOWN ***"]);
// G: PokerStars cash 6-max $0.05/$0.10, Hero opens the BTN with A-K suited and plays to the river: 4 decisions on 4 streets
const hG = `PokerStars Hand #250000000001:  Hold'em No Limit ($0.05/$0.10 USD) - 2026/12/01 20:00:00 ET
Table 'Sample II' 6-max Seat #4 is the button
Seat 1: Aldren ($10 in chips)
Seat 2: Bexley ($10.50 in chips)
Seat 3: Corvin ($9.80 in chips)
Seat 4: Hero ($10 in chips)
Seat 5: Dunmar ($12.40 in chips)
Seat 6: Elstow ($10 in chips)
Seat 7: Fenwick ($10 in chips) is sitting out
Dunmar: posts small blind $0.05
Elstow: posts big blind $0.10
*** HOLE CARDS ***
Dealt to Hero [Ah Kh]
Aldren: folds
Bexley: folds
Corvin: folds
Hero: raises $0.15 to $0.25
Dunmar: folds
Elstow: calls $0.15
*** FLOP *** [Kd 7s 2c]
Elstow: checks
Hero: bets $0.20
Elstow: calls $0.20
*** TURN *** [Kd 7s 2c] [5h]
Elstow: checks
Hero: checks
*** RIVER *** [Kd 7s 2c 5h] [9d]
Elstow: bets $0.50
Hero: calls $0.50
*** SHOW DOWN ***
Elstow: shows [Qc Jc] (high card King)
Hero: shows [Ah Kh] (a pair of Kings)
Hero collected $1.88 from pot
*** SUMMARY ***
Total pot $1.95 | Rake $0.07
Board [Kd 7s 2c 5h 9d]
`;
// H: PokerStars tournament 9-max, antes from every player, Hero UTG+1 on the last seat with kings opens: right
const H9 = ["Aldren", "Bexley", "Corvin", "Dunmar", "Elstow", "Fenwick", "Garrow", "Halbin", "Hero"];
const hH = `PokerStars Hand #250000000002: Tournament #3300000001, $10+$1 USD Hold'em No Limit - Level VIII (150/300) - 2026/12/01 21:00:00 ET
Table '3300000001 12' 9-max Seat #5 is the button
${seatsOf(H9, [9000], (v) => String(v))}
${H9.map((n) => `${n}: posts the ante 40`).join("\n")}
Fenwick: posts small blind 150
Garrow: posts big blind 300
*** HOLE CARDS ***
Dealt to Hero [Kc Ks]
Halbin: folds
Hero: raises 330 to 630
Aldren: folds
Bexley: folds
Corvin: folds
Dunmar: folds
Elstow: folds
Fenwick: folds
Garrow: folds
Uncalled bet (330) returned to Hero
*** SUMMARY ***
`;
// I: GG cash 6-max, Hero in the BB folds 7-2 offsuit to an open: right
const hI = `Poker Hand #RC9100000009: Hold'em No Limit ($0.25/$0.5) - 2026/12/01 22:00:00
Table 'RushAndCash9' 6-max Seat #3 is the button
${seatsOf(["Zorvan", "Pelko", "Quist", "Ravid", "Hero", "Sumla"], [50, 61.25, 50, 48.5, 50, 50], usd)}
Ravid: posts small blind $0.25
Hero: posts big blind $0.5
*** HOLE CARDS ***
Dealt to Hero [7d 2s]
Sumla: raises $0.75 to $1.25
Zorvan: folds
Pelko: folds
Quist: folds
Ravid: folds
Hero: folds
Uncalled bet ($0.75) returned to Sumla
*** SUMMARY ***
`;
// skipped: Omaha, a hand without the player's cards, a straddle, and hand A a second time
const sOmaha = hG.replace("250000000001", "250000000011").replace("Hold'em No Limit", "Omaha Pot Limit").replace("[Ah Kh]", "[Ah Kh Qd 2c]");
const sNoHero = hA.replace("TM9100001", "TM9100012").replace("Dealt to Hero [7h 2c]", "Dealt to Hero ");
const sStraddle = hG.replace("250000000001", "250000000013").replace("Elstow: posts big blind $0.10", "Elstow: posts big blind $0.10\nAldren: posts straddle $0.20");
const ALL = [hA, hB, hC, hD, hE, hF, hG, hH, hI, sOmaha, sNoHero, sStraddle, hA].join("\n\n\n");
// five cash hands for the style numbers, each with a known answer
const cashHand = (id, btn, names, sb, bb, cards, lines) => `Poker Hand #RC91000002${id}: Hold'em No Limit ($0.25/$0.5) - 2026/12/01 23:${id}:00
Table 'RushAndCash9' 6-max Seat #${btn} is the button
${seatsOf(names, [50], usd)}
${sb}: posts small blind $0.25
${bb}: posts big blind $0.5
*** HOLE CARDS ***
Dealt to Hero [${cards}]
${lines.join("\n")}
*** SUMMARY ***
`;
const N6 = ["Zorvan", "Pelko", "Quist", "Ravid", "Hero", "Sumla"], U6 = ["Zorvan", "Pelko", "Quist", "Ravid", "Sumla", "Hero"];
const STYLE = [
  // 1. BB: the BTN opens, Hero calls, checks the flop and folds to the c-bet
  cashHand("01", 3, N6, "Ravid", "Hero", "Qd 9s", ["Sumla: folds", "Zorvan: folds", "Pelko: folds", "Quist: raises $0.75 to $1.25", "Ravid: folds", "Hero: calls $0.75", "*** FLOP *** [Ah 7c 2d]", "Hero: checks", "Quist: bets $0.85", "Hero: folds", "Uncalled bet ($0.85) returned to Quist"]),
  // 2. BB: the BTN opens, Hero folds
  cashHand("02", 3, N6, "Ravid", "Hero", "8d 3s", ["Sumla: folds", "Zorvan: folds", "Pelko: folds", "Quist: raises $0.75 to $1.25", "Ravid: folds", "Hero: folds", "Uncalled bet ($0.75) returned to Quist"]),
  // 3. UTG: Hero limps, the BB checks, check-check on the flop
  cashHand("03", 3, U6, "Ravid", "Sumla", "8s 7s", ["Hero: calls $0.5", "Zorvan: folds", "Pelko: folds", "Quist: folds", "Ravid: folds", "Sumla: checks", "*** FLOP *** [Kc 9d 4h]", "Sumla: checks", "Hero: checks"]),
  // 4. BTN: the CO opens, Hero 3-bets, everyone folds
  cashHand("04", 6, U6, "Zorvan", "Pelko", "Ah Qs", ["Quist: folds", "Ravid: folds", "Sumla: raises $0.75 to $1.25", "Hero: raises $2.75 to $4", "Zorvan: folds", "Pelko: folds", "Sumla: folds", "Uncalled bet ($2.75) returned to Hero"]),
  // 5. CO: folded to Hero, Hero opens, the BTN 3-bets, Hero folds
  cashHand("05", 6, N6, "Zorvan", "Pelko", "Kh Ts", ["Quist: folds", "Ravid: folds", "Hero: raises $0.75 to $1.25", "Sumla: raises $2.75 to $4", "Zorvan: folds", "Pelko: folds", "Hero: folds", "Uncalled bet ($2.75) returned to Sumla"]),
].join("\n\n\n");
const MARKS = ["Zorvan", "Elstow", "Garrow", "TM91000", "250000000001", "Dealt to"];

(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage(), errs = [], reqs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    ctx.on("request", (r) => reqs.push({ url: r.url(), body: r.postData() || "", frame: (() => { try { return r.frame().url(); } catch (e) { return ""; } })() }));
    await p.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
    await p.goto(`http://127.0.0.1:${PORT}/`); await p.waitForTimeout(900);

    // reading
    const P = await p.evaluate((t) => { const r = OPRO.hh.parse(t); return { total: r.total, n: r.hands.length, skip: r.skip, h: r.hands.map((x) => ({ g: x.game, n: x.seats.length, bb: x.bb, sb: x.sb, ante: x.ante, hero: x.hero, cards: x.cards, acts: x.acts.length, board: x.board.length })) }; }, ALL);
    ok(P.total === 13 && P.n === 9, "reads 13 hands, 9 to analyze", JSON.stringify({ total: P.total, n: P.n }));
    ok(P.skip.game === 1 && P.skip.nohero === 1 && P.skip.blinds === 1 && P.skip.dup === 1, "skips Omaha, a hand without the player's cards, a straddle and a repeat", JSON.stringify(P.skip));
    ok(P.h[6] && P.h[6].g === "cash" && P.h[6].bb === 10 && P.h[6].sb === 5 && P.h[6].n === 6, "cash in cents, a player sitting out is not in the hand", JSON.stringify(P.h[6]));
    ok(P.h[7] && P.h[7].g === "mtt" && P.h[7].n === 9 && P.h[7].ante === 360 && P.h[7].bb === 300, "PokerStars tournament: 9 seats, every player's ante", JSON.stringify(P.h[7]));
    ok(P.h[0] && P.h[0].ante === 800 && P.h[0].bb === 800 && P.h[0].cards.join(" ") === "7h 2c", "GG tournament: blinds, antes, the player's cards", JSON.stringify(P.h[0]));

    // what the page holds before: a saved solo game and a live-room seat must stay exactly as they are
    await p.evaluate(() => { localStorage.setItem("outplay_solo_v1", '{"keep":1}'); localStorage.setItem("outplay_remote_session", JSON.stringify({ myRoom: "QZQZQZ", mySeat: 2, myName: "x", isHost: false })); });
    const before = await p.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return { ls: o, G: typeof G === "undefined" ? "u" : G === null ? "null" : "obj" }; });
    const nReq0 = reqs.length;

    // the button in the library and the analyzer window
    const btn = await p.evaluate(() => [...document.querySelectorAll("button")].some((x) => x.textContent.trim() === "ניתוח עם המאמן" && /OPRO\.hh\.open/.test(x.getAttribute("onclick") || "")));
    ok(btn, "the library has the button");
    await p.evaluate(() => OPRO.hh.open());
    ok(await p.isVisible("#hhText"), "the analyzer window opens");
    await p.fill("#hhText", ALL);
    const t0 = Date.now();
    await p.click("#hhGo");
    await p.waitForFunction(() => { const h = document.querySelector("#opModal h3"); return h && h.textContent.includes("הניתוח של הידיים שלך"); }, null, { timeout: 60000 });
    const ms = Date.now() - t0;
    const L = await p.evaluate(() => { const L = OPRO.hh.last; return { skip: L.skip, recs: L.recs.map((r) => ({ i: r.i, game: r.game, n: r.n, pos: r.pos, posName: r.posName, effBB: r.effBB, ds: r.decisions.map((d) => ({ st: d.street, type: d.type, lvl: d.lvl || null, label: d.label, board: d.board.length, text: String(d.text || "").slice(0, 90) })) })) }; });
    const R = {}; L.recs.forEach((r) => (R[r.i] = r));
    ok(L.recs.length === 9 && !Object.keys(L.skip).some((k) => !["game", "nohero", "blinds", "dup"].includes(k)), "all 9 hands rebuilt on the table engine in " + ms + "ms", JSON.stringify(L.skip));
    const lv = (i, k) => (R[i] && R[i].ds[k] ? R[i].ds[k].lvl : "none"), bad = (x) => x === "mistake" || x === "blunder", good = (x) => x === "best" || x === "good";
    const show = (i) => JSON.stringify(R[i] ? { pos: R[i].posName, effBB: R[i].effBB, ds: R[i].ds } : null);
    ok(R[1] && R[1].posName === "UTG" && R[1].effBB === 20 && R[1].ds.length === 1 && bad(lv(1, 0)), "UTG 7-2 offsuit open at 20BB is a mistake", show(1));
    ok(R[2] && R[2].pos === "BB" && R[2].ds.length === 1 && R[2].ds[0].type === "fold" && bad(lv(2, 0)), "folding aces in the BB to an SB all-in is a mistake", show(2));
    ok(R[3] && R[3].ds.length === 1 && R[3].ds[0].type === "call" && good(lv(3, 0)), "calling the all-in with aces is right", show(3));
    ok(R[4] && R[4].pos === "SB" && R[4].effBB === 10 && R[4].ds[0].type === "jam" && good(lv(4, 0)), "SB all-in with A-K offsuit at 10BB is right", show(4));
    ok(R[5] && R[5].n === 2 && R[5].ds[0].type === "jam" && !bad(lv(5, 0)), "heads-up: the button posts the small blind, K-9 offsuit all-in at 12BB is not a mistake", show(5));
    ok(R[6] && R[6].posName === "CO" && R[6].ds.length === 2 && good(lv(6, 0)) && R[6].ds[1].type === "call" && good(lv(6, 1)), "CO open with A-Q suited and the call vs the BTN all-in: two decisions, both right", show(6));
    ok(R[7] && R[7].game === "cash" && R[7].pos === "BTN" && R[7].ds.map((d) => d.st).join(",") === "PREFLOP,FLOP,TURN,RIVER" && good(lv(7, 0)) && R[7].ds[3].board === 5, "cash: BTN open with A-K suited, then the flop, turn and river decisions on the real board", show(7));
    ok(R[8] && R[8].n === 9 && R[8].posName === "UTG+1" && good(lv(8, 0)), "9-max tournament: the player on the last seat is UTG+1, kings open is right", show(8));
    ok(R[9] && R[9].game === "cash" && R[9].pos === "BB" && R[9].ds[0].type === "fold" && good(lv(9, 0)), "cash: folding 7-2 offsuit in the BB to an open is right", show(9));

    // the review screen and one hand's detail
    const rv = await p.evaluate(() => ({ score: !!document.querySelector("#opModal .opv-score b"), rows: document.querySelectorAll("#opModal .opv-h").length, txt: document.querySelector("#opModal").innerText }));
    const why = ["לא הולדם ללא הגבלה", "בלי הקלפים שלך", "סטראדל", "הופיעו פעמיים"].filter((w) => !rv.txt.includes(w));
    ok(rv.score && rv.rows >= 8 && rv.txt.includes("דילגתי על") && !why.length, "the review: score, a row per hand, the skipped hands and why", "rows " + rv.rows + (why.length ? " missing: " + why.join(", ") : ""));
    ok(!/סשן|בוט/.test(rv.txt), "the review speaks of hands, not of a session or bots");
    // the deeper report: style numbers on these 9 hands, the tables, the costliest decisions, where most was lost
    const D = await p.evaluate(() => {
      const M = document.querySelector("#opModal"), tt = (e) => (e ? e.innerText.replace(/[\u2066-\u2069]/g, "").trim() : "");
      const tiles = {}; M.querySelectorAll(".opv-st > div").forEach((d) => (tiles[tt(d.querySelector("span"))] = { v: tt(d.querySelector("b")), i: tt(d.querySelector("i")) }));
      const tabs = [...M.querySelectorAll(".opv-tb")].map((t) => [...t.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map(tt)));
      const heads = [...M.querySelectorAll(".opc-t")].map(tt), costly = [...M.querySelectorAll(".opv-costly .opv-h > b")].map(tt);
      const kn = [...M.querySelectorAll(".opv-kpi:not(.opv-st) > div")].find((d) => /החלטות שנבדקו/.test(d.innerText));
      return { tiles, tabs, heads, costly, fb: tt(M.querySelector(".opv-fb")), n: kn ? +tt(kn.querySelector("b")) : -1 };
    });
    const T = D.tiles;
    ok(T.VPIP && T.VPIP.v === "78%" && /7 מתוך 9/.test(T.VPIP.i) && T.PFR && T.PFR.v === "67%" && /6 מתוך 9/.test(T.PFR.i), "style: VPIP 7 of 9, PFR 6 of 9", JSON.stringify([T.VPIP, T.PFR]));
    ok(T["סטיל"] && T["סטיל"].v === "100%" && /4 מתוך 4/.test(T["סטיל"].i) && T["c-bet בפלופ"] && /1 מתוך 1/.test(T["c-bet בפלופ"].i) && T["3-bet"] && /0 מתוך 1/.test(T["3-bet"].i), "style: steals 4 of 4, c-bet 1 of 1, 3-bet 0 of 1", JSON.stringify([T["סטיל"], T["c-bet בפלופ"], T["3-bet"]]));
    ok(T["פולד ב-BB מול סטיל"] && T["פולד ב-BB מול סטיל"].v === "-" && /אין מקרים/.test(T["פולד ב-BB מול סטיל"].i) && T["לימפ"] && /0 מתוך 4/.test(T["לימפ"].i), "style: no BB-vs-steal case shows a dash, no limps in 4 chances", JSON.stringify([T["פולד ב-BB מול סטיל"], T["לימפ"]]));
    const [tPos, tDep, tSt] = D.tabs;
    const sumHands = (tPos || []).reduce((a, r) => a + (+r[1] || 0), 0), bbRow = (tPos || []).find((r) => r[0] === "BB") || [], utg = (tPos || []).find((r) => r[0] === "UTG") || [];
    ok(sumHands === 9 && bbRow[1] === "3" && bbRow[5] === "33% / 0%" && utg[5] === "100% / 100%" && +utg[3] >= 1, "by position: 9 hands, the BB 3 hands (VPIP 33%, PFR 0%), the UTG open counted as a mistake", JSON.stringify(tPos));
    ok(tDep && tDep.length >= 2 && tDep.reduce((a, r) => a + (+r[1] || 0), 0) === 9 && tDep.some((r) => /^עד\s12BB$/.test(r[0])), "by stack depth: every hand in a row", JSON.stringify(tDep));
    const sumN = (t) => (t || []).reduce((a, r) => a + (+r[6] || 0), 0), sumSt = (tSt || []).reduce((a, r) => a + (+r[4] || 0), 0);
    ok(tSt && tSt[0][0] === "לפני הפלופ" && tSt.some((r) => r[0] === "ריבר") && sumSt === D.n && sumN(tPos) === D.n, "by street: the graded decisions add up, the same as by position and on top (" + D.n + ")", JSON.stringify(tSt));
    ok(D.costly.includes("#1") && D.costly.includes("#2") && D.costly.length <= 5, "the costliest decisions include the UTG open and the folded aces", JSON.stringify(D.costly));
    ok(/(כל|רוב) ההפסד בטעויות היה ב-BB/.test(D.fb), "the coach says where most of the loss was", D.fb.slice(-160));
    ok(utg[4] === "-" && bbRow[4] && /BB$/.test(bbRow[4]), "a mistake with no price in BB shows \"-\" for the loss, the BB shows its loss", JSON.stringify([utg[4], bbRow[4]]));
    ok(D.heads.indexOf("הטעויות הכי גדולות") >= 0 && D.heads.indexOf("הטעויות הכי גדולות") < D.heads.indexOf("יד אחרי יד (לחיצה לניתוח המלא)"), "the parts are in order", JSON.stringify(D.heads));
    // the copy for the coach
    await p.evaluate(() => { window.__copied = null; try { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } }); } catch (e) {} });
    await p.click("#opModal .opm-f button:first-child"); await p.waitForTimeout(300);
    const cp = await p.evaluate(() => window.__copied || "");
    ok(/^ניתוח ידיים - OUTPLAY POKER LAB/.test(cp) && cp.includes("VPIP 78%") && cp.includes("לפי עמדה (ציון): ") && /יד #2 /.test(cp) && !cp.includes("Zorvan"), "copy for the coach: the score, the style, by position, the costliest hands, no names", cp.slice(0, 200));
    // the style numbers on five hands made for it, each count known
    const SN = await p.evaluate((t) => { const S = OPRO.hh.style(OPRO.hh.parse(t).hands); delete S.pos; return S; }, STYLE);
    const want = { hands: 5, vpip: 4, pfr: 2, tbOpp: 3, tb: 1, f3Opp: 1, f3: 1, stOpp: 1, st: 1, bbsOpp: 2, bbs: 1, cbOpp: 0, cb: 0, fcbOpp: 1, fcb: 1, lpOpp: 2, lp: 1 };
    const bad5 = Object.keys(want).filter((k) => SN[k] !== want[k]);
    ok(!bad5.length, "style numbers on 5 made-up hands: BB defence and fold to a steal, fold to a c-bet, a limp, a 3-bet, fold to a 3-bet", bad5.map((k) => k + "=" + SN[k] + " want " + want[k]).join(", "));
    await p.click("#opModal .opv-h");
    const det = await p.evaluate(() => ({ h: document.querySelector("#opModal h3").textContent, blocks: document.querySelectorAll("#opModal .opr-d, #opModal .opd, #opModal [class*='opr-dec']").length, txt: document.querySelector("#opModal").innerText.length }));
    ok(/יד #\d/.test(det.h) && det.txt > 80, "a hand opens with the coach's words for each decision", JSON.stringify(det));
    await p.click("#opModal .opm-f .btn:not(.gold)");
    ok(await p.evaluate(() => document.querySelector("#opModal h3").textContent.includes("הניתוח של הידיים שלך")), "back to the list");

    // privacy and the page itself
    const after = await p.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return { ls: o, G: typeof G === "undefined" ? "u" : G === null ? "null" : "obj", frames: document.querySelectorAll("iframe[src*='hh=1']").length }; });
    const chg = Object.keys(Object.assign({}, before.ls, after.ls)).filter((k) => k !== "op_hh_opt" && before.ls[k] !== after.ls[k]);
    ok(!chg.length, "nothing the page had saved changed (a saved game, a live-room seat)", chg.join(","));
    ok(after.G === before.G, "the page's own game was not touched", before.G + " -> " + after.G);
    ok(after.frames === 0, "the hidden copy of the page is gone at the end");
    const leak = reqs.filter((r) => MARKS.some((m) => r.url.includes(m) || r.body.includes(m)));
    ok(!leak.length, "no request carries the hands (" + reqs.length + " requests checked)", leak.map((r) => r.url).join(" "));
    const room = reqs.slice(nReq0).filter((r) => r.url.includes("QZQZQZ") || r.body.includes("QZQZQZ"));
    ok(!room.length, "the hidden copy does not rejoin the live room", room.map((r) => r.url).join(" "));
    ok(!errs.length, "no page errors", errs.slice(0, 3).join(" | "));

    // a long file: the limit and the note
    await p.evaluate(() => OPRO.closeModal());
    const big = await p.evaluate((t) => { const P = OPRO.hh.parse(t); return P.hands.length; }, Array.from({ length: 450 }, (_, k) => hA.replace("TM9100001", "TM8" + String(k).padStart(6, "0"))).join("\n\n"));
    ok(big === 450, "reads 450 hands");

    // a game against the bots: the same deeper report. First the style numbers from the table's own record of a hand
    // (seat 0 is the player), then a game of 48 hands at 4 depths and a look at the review
    const q = await ctx.newPage(), errs2 = []; q.on("pageerror", (e) => errs2.push(e.message));
    await q.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
    await q.goto(`http://127.0.0.1:${PORT}/`); await q.waitForTimeout(800);
    const EN = await q.evaluate(() => {
      const S = OPRO.hh.newStyle(), P = (st, i, t) => ({ st, i, t, ai: false }), F4 = [2000, 2000, 2000, 2000], F6 = [2000, 2000, 2000, 2000, 2000, 2000];
      const hands = [
        // 4 players, the player on the BTN: UTG folds, the player opens, SB folds, BB pays; the flop: BB checks, the player bets, BB folds
        [{ start: F4, inHand: [1, 1, 1, 1], button: 0, sbSeat: 1, bbSeat: 2, acts: [P("PREFLOP", 3, "fold"), P("PREFLOP", 0, "raise"), P("PREFLOP", 1, "fold"), P("PREFLOP", 2, "call"), P("FLOP", 2, "check"), P("FLOP", 0, "bet"), P("FLOP", 2, "fold")] }, "BTN"],
        // the player in the BB: UTG folds, the BTN opens, SB folds, the player folds
        [{ start: F4, inHand: [1, 1, 1, 1], button: 2, sbSeat: 3, bbSeat: 0, acts: [P("PREFLOP", 1, "fold"), P("PREFLOP", 2, "raise"), P("PREFLOP", 3, "fold"), P("PREFLOP", 0, "fold")] }, "BB"],
        // 6 players, the player UTG opens, the BTN raises again, the blinds fold, the player folds
        [{ start: F6, inHand: [1, 1, 1, 1, 1, 1], button: 3, sbSeat: 4, bbSeat: 5, acts: [P("PREFLOP", 0, "raise"), P("PREFLOP", 1, "fold"), P("PREFLOP", 2, "fold"), P("PREFLOP", 3, "raise"), P("PREFLOP", 4, "fold"), P("PREFLOP", 5, "fold"), P("PREFLOP", 0, "fold")] }, "UTG"],
        // 6 players, the player limps from the HJ, the BB raises, the player pays; the flop: the BB bets, the player folds
        [{ start: F6, inHand: [1, 1, 1, 1, 1, 1], button: 4, sbSeat: 5, bbSeat: 0, acts: [P("PREFLOP", 1, "fold"), P("PREFLOP", 2, "call"), P("PREFLOP", 3, "fold"), P("PREFLOP", 4, "fold"), P("PREFLOP", 5, "fold"), P("PREFLOP", 0, "raise"), P("PREFLOP", 2, "call"), P("FLOP", 0, "bet"), P("FLOP", 2, "fold")] }, "HJ", 2],
      ];
      hands.forEach(([H, pos, hero]) => OPRO.hh.styleAdd(S, OPRO.hh.fromEngine(H, hero || 0), pos));
      return S;
    });
    const wantE = { hands: 4, vpip: 3, pfr: 2, tbOpp: 1, tb: 0, f3Opp: 1, f3: 1, stOpp: 1, st: 1, bbsOpp: 1, bbs: 1, cbOpp: 1, cb: 1, fcbOpp: 1, fcb: 1, lpOpp: 3, lp: 1 };
    const badE = Object.keys(wantE).filter((k) => EN[k] !== wantE[k]);
    const posE = EN.pos || {}, posOk = posE.BTN && posE.BTN.pfr === 1 && posE.BB && posE.BB.vpip === 0 && posE.UTG && posE.UTG.pfr === 1 && posE.HJ && posE.HJ.vpip === 1 && posE.HJ.pfr === 0;
    ok(!badE.length && posOk, "style numbers from the table's own record: a steal and a c-bet, the BB folds to a steal, fold to a 3-bet, a limp and fold to a c-bet", badE.map((k) => k + "=" + EN[k] + " want " + wantE[k]).join(", ") + (posOk ? "" : " pos " + JSON.stringify(posE)));

    // where the loss was: "most" only for more than half, "the biggest part" from 30%, nothing below
    const WW = await q.evaluate(() => {
      const w = (sh, dep) => OPRO.hh.whereWords({ n: 10, bb: 10 }, { posRows: sh.map((x, k) => [["SB", "BTN", "CO"][k], { n: 3, bb: x * 10 }]), depRows: (dep || []).map((x, k) => [String(k), { n: 3, bb: x * 10 }]) }).join(" ");
      return [w([0.4, 0.3, 0.3]), w([0.6, 0.4]), w([0.2, 0.2, 0.2]), w([1], [0.5, 0.5]), w([1], [0.6, 0.4])];
    });
    ok(/^החלק הכי גדול של ההפסד בטעויות היה ב-SB/.test(WW[0]) && /^רוב ההפסד בטעויות היה ב-SB/.test(WW[1]) && WW[2] === "" && /^כל ההפסד/.test(WW[3]) && !/עומק/.test(WW[3]) && /לפי עומק הערימה, רוב ההפסד היה בעומק של/.test(WW[4]),
      "the coach's words say \"most\" only for more than half", JSON.stringify(WW));

    const GM = await q.evaluate(() => {
      OPRO.coach.cfg.pauseOnMistake = false;
      $("soloBots").value = "0"; { const N = $("num"); if (![...N.options].some((x) => x.value === "6")) { const x = document.createElement("option"); x.textContent = "6"; N.appendChild(x); } N.value = "6"; } renderPlayers(); sel = "d20"; $("ante").value = "0"; if ($("tourneyFormat")) $("tourneyFormat").value = "0";
      startSession(); clearInterval(timer); clearTimeout(nextTimer); G.auto = false; G.botLevel = "pro"; G.botSeats = [1, 2, 3, 4, 5];
      const DEP = [10, 20, 40, 80]; let hands = 0, err = "";
      for (let h = 0; h < 48; h++) {
        G.p.forEach((x, i) => { x.stack = DEP[(h + i) % 4] * G.bb; x.busted = false; });
        G.street = "SHOWDOWN"; G.ended = false; G.button = nextSeat(G.button);
        try { newHand(); } catch (e) { err = String(e); break; }
        let g = 0;
        while (G.current != null && G.street !== "SHOWDOWN" && g++ < 120) {
          const i = G.current;
          try {
            // the player: half the hands as the bot would play them, half paying everything (mistakes with a price)
            if (i === 0) { const d = h % 2 ? { type: "call" } : botDecide(0); revealSeat = 0; act(d.type, d.amount); }
            else { const d = botDecide(i); revealSeat = i; act(d.type, d.amount); }
          } catch (e) { err = String(e); break; }
        }
        hands++;
      }
      const ss = OPRO.coach.session;
      return { hands, err, ss: ss ? { hands: ss.hands, n: ss.agg.n, bb: ss.agg.bb, log: ss.log.length, style: ss.style.hands, top: ss.top.length, dep: Object.keys(ss.by.dep).length } : null };
    });
    ok(GM.ss && !GM.err && GM.ss.hands >= 40 && GM.ss.style === GM.ss.hands && GM.ss.dep >= 2 && GM.ss.top >= 1, "a game of " + GM.hands + " hands against the bots keeps the style numbers, the tables and the costliest decisions", JSON.stringify(GM));
    await q.evaluate(() => OPRO.sessionReview());
    const SR = await q.evaluate(() => {
      const M = document.querySelector("#opModal"), clean = (t) => t.replace(/[\u2066-\u2069\u2060]/g, "").trim();
      const tbl = (t) => { const h = [...M.querySelectorAll(".opc-t")].find((x) => x.textContent === t), w = h && h.nextElementSibling; return w && w.querySelector("table") ? [...w.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => clean(td.textContent))) : null; };
      const kpi = {}; M.querySelectorAll(".opv-top .opv-kpi > div").forEach((d) => { kpi[d.querySelector("span").textContent] = clean(d.querySelector("b").textContent); });
      const c0 = M.querySelector(".opv-costly .opv-h > b");
      return { h: M.querySelector("h3").textContent, kpi, pos: tbl("לפי עמדה"), dep: tbl("לפי עומק הערימה"), st: tbl("לפי שלב ביד"), tiles: M.querySelectorAll(".opv-st > div").length,
        vpip: clean((M.querySelector(".opv-st > div i") || {}).textContent || ""), costly: M.querySelectorAll(".opv-costly .opv-h").length, c0: c0 ? c0.textContent : "",
        titles: [...M.querySelectorAll(".opc-t")].map((x) => x.textContent), copyBtn: !!M.querySelector('.opm-f [onclick="OPRO.sessionCopy()"]'), fb: clean(M.querySelector(".opv-fb").textContent) };
    });
    const sumC = (t, c) => (t || []).reduce((a, r) => a + (+r[c] || 0), 0), POS = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "MP", "CO", "BTN", "SB", "BB"];
    ok(SR.h === "סיכום הסשן" && +SR.kpi["ידיים"] === GM.ss.hands && +SR.kpi["החלטות שנבדקו"] === GM.ss.n, "the review of the game opens with the same counts", JSON.stringify(SR.kpi));
    ok(SR.pos && sumC(SR.pos, 1) === GM.ss.hands && sumC(SR.pos, 6) === GM.ss.n && SR.pos.every((r) => POS.includes(r[0])), "by position: every hand and every decision of the whole game, real seat names", JSON.stringify(SR.pos));
    ok(SR.dep && SR.dep.length >= 2 && sumC(SR.dep, 1) === GM.ss.hands && sumC(SR.dep, 5) === GM.ss.n, "by stack depth: every hand, at least 2 depths", JSON.stringify(SR.dep));
    ok(!SR.st || sumC(SR.st, 4) === GM.ss.n, "by street: the decisions add up", JSON.stringify(SR.st));
    ok(SR.tiles === 9 && SR.vpip.endsWith("מתוך " + GM.ss.hands), "the style tiles count every hand of the game", SR.vpip);
    const wantT = ["משוב מהמאמן", "הטעויות הכי גדולות", "הסגנון שלך במשחק הזה", "לפי עמדה", "לפי עומק הערימה", "יד אחרי יד (לחיצה לניתוח המלא)"];
    const at = wantT.map((t) => SR.titles.indexOf(t));
    ok(at.every((x, k) => x >= 0 && (k === 0 || x > at[k - 1])) && SR.costly >= 1 && SR.copyBtn, "the sections in order, the costliest decisions and the copy button", JSON.stringify(SR.titles));
    ok(!/ההפסד בטעויות היה ב-\?/.test(SR.fb), "the coach's words never name an unknown seat", SR.fb.slice(0, 200));
    await q.evaluate(() => { window.__copied = null; try { Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } }); } catch (e) {} });
    await q.click('#opModal .opm-f [onclick="OPRO.sessionCopy()"]'); await q.waitForTimeout(200);
    const CP = await q.evaluate(() => window.__copied || "");
    ok(CP.startsWith("משחק מול בוטים - OUTPLAY POKER LAB") && CP.includes(GM.ss.hands + " ידיים · ") && CP.includes("VPIP ") && CP.includes("לפי עמדה (ציון): ") && CP.includes("יד #"), "copy for the coach from a game against the bots", CP.slice(0, 160));
    await q.click("#opModal .opv-costly .opv-h");
    const H1 = await q.evaluate(() => document.querySelector("#opModal h3").textContent);
    ok(H1.includes("יד " + SR.c0), "a costly decision opens its hand", H1 + " / " + SR.c0);
    ok(!errs2.length, "no page errors in the game against the bots", errs2.slice(0, 3).join(" | "));
    await b.close();
  } catch (e) { fails++; console.log("FAIL", e && e.stack); }
  srv.kill();
  console.log(fails ? `FAILED (${fails})` : "ALL OK");
  process.exit(fails ? 1 : 0);
})();
