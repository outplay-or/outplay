// Regression tests for bugs we already fixed, so they cannot come back. Part of the quality gate (tools/gate/run.sh).
// usage: node tools/gate/regress.js [repo dir] [port]
// Starts its own server on its own port with a temporary data file; never point it at the live site.
//  1. blind ladder: real levels only (no start multiples like 187/375), every jump 1.15-1.6x, levels change between hands only
//  2. cash games keep fixed blinds
//  3. cards: all 52 render with their own suit, 4 colours in the 4-colour deck, red/black in the 2-colour deck
//  4. TDA rules: dead button, BB never skipped, heads-up order, min raise, incomplete all-in, side pots, odd chip, BB ante
//  5. all-in from the blinds: the hand runs out and the next hand starts
//  6. long bot runs (tournament, PKO, cash): no hang, no page error, chips conserved every hand
const cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || path.join(__dirname, "..", "..")), PORT = +process.argv[3] || 8071;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "op-gate-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const srv = cp.spawn("node", ["./server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "acc.json") }), stdio: "ignore" });
let fails = 0; const ok = (c, m, info) => { if (!c) { fails++; console.log("FAIL", m, info || ""); } else console.log("ok  ", m); };

(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1280, height: 860 } }), errs = [];
    p.on("pageerror", (e) => errs.push(e.message)); await p.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
    await p.goto(`http://127.0.0.1:${PORT}/`); await p.waitForTimeout(1000);

    // ---- 1-2. blinds
    const BL = await p.evaluate(() => {
      const out = { bad: [], modes: 0 };
      const isPair = (l) => BLIND_PAIRS.some((x) => x[0] === l.sb && x[1] === l.bb);
      for (const [k, m] of Object.entries(MODES)) {
        if (k[0] === "c") continue; out.modes++;
        const L = buildLevels(m[1], m[2], m[2]);
        if (L[0].sb !== m[1] || L[0].bb !== m[2]) out.bad.push(k + " first level " + L[0].sb + "/" + L[0].bb);
        L.forEach((l, i) => { if (i && !isPair(l)) out.bad.push(k + " level " + (i + 1) + " " + l.sb + "/" + l.bb + " not a real level"); if (l.bba !== l.bb) out.bad.push(k + " ante"); });
        for (let i = 1; i < L.length; i++) { const j = L[i].bb / L[i - 1].bb; if (j < 1.15 || j > 1.6) out.bad.push(k + " jump " + L[i - 1].bb + "->" + L[i].bb); }
      }
      // custom starts that are not on the ladder: the next levels must be real levels
      for (const [sb, bb] of [[187, 375], [100, 200], [300, 500], [1, 2], [75, 150]]) {
        const L = buildLevels(sb, bb, 0);
        L.slice(1).forEach((l) => { if (!isPair(l)) out.bad.push("custom " + sb + "/" + bb + " -> " + l.sb + "/" + l.bb); });
        for (let i = 1; i < L.length; i++) if (L[i].bb <= L[i - 1].bb) out.bad.push("custom " + sb + "/" + bb + " not rising");
      }
      return out;
    });
    ok(BL.modes > 5 && BL.bad.length === 0, `blind ladder: ${BL.modes} tournament modes, real levels, 1.15-1.6x jumps`, JSON.stringify(BL.bad.slice(0, 5)));

    const start = async (o) => p.evaluate((o) => {
      $("soloBots").value = o.bots ? "5" : "0";
      { const S = $("num"); if (![...S.options].some((x) => x.value == String(o.n))) { const x = document.createElement("option"); x.textContent = String(o.n); S.appendChild(x); } S.value = String(o.n); renderPlayers(); }
      sel = o.mode; $("ante").value = "0"; if ($("tourneyFormat")) $("tourneyFormat").value = o.pko ? "1" : "0";
      startSession(); clearInterval(timer); clearTimeout(nextTimer); G.auto = false;
      return { bb: G.bb, sb: G.sb, n: G.n, bounty: !!G.bountyOn };
    }, o);

    // levels go up only between hands, and follow the ladder over a long session
    await start({ n: 6, mode: "d20" });
    const LV = await p.evaluate(() => {
      const seen = [G.bb], bad = [];
      G.levels = buildLevels(G.sb, G.bb, G.bba || 0); G.levelIdx = 0; G.levelMinutes = 10;
      for (let h = 0; h < 40; h++) {
        G.levelSeconds = 1; const before = G.bb; levelTick(); if (G.street !== "SHOWDOWN" && G.bb !== before) bad.push("mid-hand change at " + h);
        G.p.forEach((q) => { q.stack = 1e9; q.busted = false; }); G.street = "SHOWDOWN"; G.button = nextSeat(G.button); newHand();
        if (G.bb !== seen[seen.length - 1]) seen.push(G.bb);
      }
      const ladder = G.levels.map((l) => l.bb);
      seen.forEach((x, i) => { if (ladder[i] !== x) bad.push("level " + i + " is " + x + ", ladder " + ladder[i]); });
      return { seen: seen.slice(0, 8), bad };
    });
    ok(LV.bad.length === 0 && LV.seen.length > 3, "levels step up the ladder between hands only " + LV.seen.join(">"), JSON.stringify(LV.bad.slice(0, 4)));

    await start({ n: 6, mode: "c100" });
    const CB = await p.evaluate(() => { const b0 = G.bb; for (let k = 0; k < 20; k++) { G.levelSeconds = 1; try { levelTick(); } catch (e) {} G.street = "SHOWDOWN"; G.button = nextSeat(G.button); newHand(); } return [b0, G.bb]; });
    ok(CB[0] === CB[1], "cash: blinds stay fixed " + CB.join(" -> "));

    // ---- 3. cards, both decks
    const CD = await p.evaluate(() => {
      const box = document.createElement("div"); box.id = "gateCards"; document.body.appendChild(box);
      const all = []; for (const r of "23456789TJQKA") for (const s of "shdc") all.push(r + s);
      const read = () => { box.innerHTML = all.map((c) => card(c, true)).join(""); const els = [...box.children];
        const wrong = els.filter((e, i) => !e.className.includes("s-" + all[i][1]) || !e.textContent.includes({ s: "♠", h: "♥", d: "♦", c: "♣" }[all[i][1]])).length;
        const col = {}; els.forEach((e, i) => { const cs = getComputedStyle(e); col[all[i][1]] = cs.backgroundImage + "|" + cs.color; }); return { wrong, col }; };
      document.body.classList.remove("deck2"); const four = read();
      document.body.classList.add("deck2"); const two = read(); document.body.classList.remove("deck2");
      box.remove(); return { four, two };
    });
    const f = CD.four.col, t = CD.two.col;
    ok(CD.four.wrong === 0 && CD.two.wrong === 0, "all 52 cards render with their own rank and suit");
    ok(new Set([f.s, f.h, f.d, f.c]).size === 4, "4-colour deck: four different suit colours");
    ok(t.h === t.d && t.s === t.c && t.h !== t.s, "2-colour deck: hearts/diamonds red, spades/clubs dark");

    // ---- 4. TDA rules
    const TDA = await p.evaluate(() => {
      const R = []; const ok = (name, cond, info) => R.push([cond ? "PASS" : "FAIL", name, info || ""]);
      function start(n, stack, mode) {
        $("soloBots").value = "0"; { const S = $("num"); if (![...S.options].some((o) => o.value == String(n))) { const o = document.createElement("option"); o.textContent = String(n); S.appendChild(o); } S.value = String(n); renderPlayers(); }
        sel = mode || "d20"; $("ante").value = "0"; if ($("levelMin")) $("levelMin").value = "0"; if ($("tourneyFormat")) $("tourneyFormat").value = "0"; startSession(); clearInterval(timer); clearTimeout(nextTimer);
        G.auto = false; G.botSeats = []; G.p.forEach((q) => { q.stack = stack; }); G.button = 0; G.lastBB = null; G.hand = 0; G.places = null; G.street = "SHOWDOWN"; newHand();
      }
      function next() { G.p.forEach((q) => { if (q.stack <= 0) q.busted = true; }); G.button = nextSeat(G.button); newHand(); }
      function A(type, to) { revealSeat = G.current; act(type, to); }
      const seats = () => ({ btn: G.button, sb: G.hs.sbSeat, bb: G.hs.bbSeat, first: G.current });
      start(6, 10000); let h1 = seats(); G.p[h1.bb].stack = 0; next(); let h2 = seats();
      ok("BB moves forward one seat when the big blind busts", h2.bb === 3, JSON.stringify({ h1, h2 }));
      start(6, 10000); h1 = seats(); G.p[h1.sb].stack = 0; next(); h2 = seats();
      ok("SB busts: dead button, next BB is the next player", h2.bb === 3 && h2.sb === 2 && h2.btn === 0, JSON.stringify({ h1, h2 }));
      start(6, 10000); h1 = seats(); G.p[h1.btn].stack = 0; next(); h2 = seats();
      ok("Button busts: blinds move normally", h2.bb === 3 && h2.sb === 2, JSON.stringify({ h1, h2 }));
      start(6, 10000); const bbs = []; for (let k = 0; k < 12; k++) { bbs.push(G.hs.bbSeat); if (k === 3) G.p[G.hs.bbSeat === 5 ? 4 : 5].stack = 0; next(); }
      let gaps = true; for (let k = 1; k < bbs.length; k++) { const a = bbs[k - 1], c = bbs[k]; if ((c - a + 6) % 6 !== 1) { for (let j = (a + 1) % 6; j !== c; j = (j + 1) % 6) if (G.p[j].stack > 0) gaps = false; } }
      ok("Over 12 hands with a bust, no live player skips the BB", gaps, bbs.join(","));
      start(2, 10000); h1 = seats();
      ok("Heads-up: button is the small blind and acts first preflop", h1.btn === h1.sb && h1.first === h1.btn, JSON.stringify(h1));
      A("call"); A("call"); ok("Heads-up: BB acts first after the flop", G.current === h1.bb, "cur " + G.current);
      start(3, 10000); h1 = seats(); G.p[h1.bb].stack = 0; next(); h2 = seats();
      ok("3 to heads-up: nobody takes the BB twice", h2.bb !== h1.bb && G.p[h2.bb].stack > 0 && h2.btn === h2.sb, JSON.stringify({ h1, h2 }));
      start(4, 100000); let bb = G.bb; A("raise", 3 * bb);
      ok("Min raise after a raise to 3BB is to 5BB", minRaiseTo() === 5 * bb, "min " + minRaiseTo() / bb);
      ok("A raise smaller than the last raise is refused", !validateRaise(G.current, 4 * bb).ok);
      start(4, 100000); bb = G.bb; G.p[0].stack = 4 * bb; A("raise", 3 * bb); A("jam"); A("fold"); A("call");
      ok("Incomplete all-in does not reopen betting to the raiser", G.current === 3 && !canRaise(3), "cur " + G.current);
      start(5, 100000); bb = G.bb; G.p[4].stack = 4 * bb; G.p[0].stack = 5 * bb; A("raise", 3 * bb); A("jam"); A("jam"); A("fold"); A("fold");
      ok("Two short all-ins adding to a full raise reopen betting", G.current === 3 && canRaise(3), "cur " + G.current);
      start(3, 10000); G.p[0].stack = 1000; G.p[1].stack = 3000; G.p[2].stack = 6000; G.street = "SHOWDOWN"; G.lastBB = null; G.button = 0; newHand();
      G.p[0].hole = ["As", "Ah"]; G.p[1].hole = ["Ks", "Kh"]; G.p[2].hole = ["Qs", "Qh"]; G.deck = ["Td", "Jc", "5h", "8d", "4c", "3s", "9h", "7d", "2c"];
      while (G.current != null && G.street !== "SHOWDOWN") { const i = G.current; if (G.p[i].bet + G.p[i].stack > G.maxBet) A("jam"); else A("call"); }
      const won = G.p.map((q) => q.stack); ok("Side pots: main 3000, side 4000, 3000 back", won[0] === 3000 && won[1] === 4000 && won[2] === 3000, JSON.stringify(won));
      start(4, 10000); G.p.forEach((q) => (q.stack = 1001)); G.p[3].stack = 1000; G.street = "SHOWDOWN"; G.lastBB = null; G.button = 0; newHand();
      G.p[1].hole = ["As", "Kd"]; G.p[2].hole = ["Ah", "Kc"]; G.p[3].hole = ["2c", "3d"]; G.p[0].hole = ["4h", "6s"]; G.deck = ["9c", "Qs", "9d", "Jh", "8c", "Ts", "7s", "2d", "2h"];
      while (G.current != null && G.street !== "SHOWDOWN") A("jam");
      const pays = G.lastPay; ok("Split pot: odd chip to the first winner left of the button", pays && pays[1] - pays[2] === 1, JSON.stringify(pays));
      start(4, 10000); G.bba = G.bb; G.p.forEach((q) => (q.stack = 10000)); G.p[2].stack = Math.round(G.bb * 1.5); G.street = "SHOWDOWN"; G.lastBB = null; G.button = 0; newHand();
      ok("BB ante: blind before ante, the price stays one BB", G.p[2].bet === G.bb && callAmt(3) === G.bb);
      // PKO: the bounty of a busted short stack goes to the winner of his pot, not to the player who won the most chips
      start(4, 10000); $("tourneyFormat").value = "1"; startSession(); clearInterval(timer); clearTimeout(nextTimer); G.auto = false; G.botSeats = [];
      G.p[0].stack = 1000; G.p[1].stack = 1500; G.p[2].stack = 8000; G.p[3].stack = 9000; G.street = "SHOWDOWN"; G.lastBB = null; G.button = 0; G.hand = 0; newHand();
      G.p[0].hole = ["2c", "7d"]; G.p[1].hole = ["As", "Ah"]; G.p[2].hole = ["Ks", "Kh"]; G.p[3].hole = ["Qs", "Qh"]; G.deck = ["Td", "Jc", "5h", "8d", "4c", "3s", "9h", "6d", "2d"];
      const b0 = G.bounty[0];
      while (G.current != null && G.street !== "SHOWDOWN") A("jam");
      G.pendingReveal = false; settleBounties();
      ok("PKO: busted short stack's bounty goes to the winner of his pot (side pot won by someone else)", G.bountiesWon[1] === Math.ceil(b0 / 2) && !G.bountiesWon[2] && G.bounty[0] === 0, JSON.stringify({ b0, won: G.bountiesWon, pay: G.lastPay }));
      $("tourneyFormat").value = "0";
      start(5, 10000); A("call"); A("call"); A("call"); A("call"); A("call");
      ok("Postflop: first live player left of the button acts first", G.street === "FLOP" && G.current === 1, "cur " + G.current);
      return R;
    });
    TDA.forEach((r) => ok(r[0] === "PASS", "TDA: " + r[1], r[2]));

    // ---- 5. all-in from the blinds
    await start({ n: 4, mode: "d20" });
    const AB = await p.evaluate(() => {
      const res = [];
      for (const who of ["sb", "bb"]) {
        G.p.forEach((q) => { q.stack = 20 * G.bb; q.busted = false; q.fold = false; }); G.button = 0; G.lastBB = null; G.street = "SHOWDOWN"; G.ended = false;
        const sbSeat = 1, bbSeat = 2; G.p[who === "sb" ? sbSeat : bbSeat].stack = Math.max(1, Math.floor((who === "sb" ? G.sb : G.bb) / 2));
        newHand(); let g = 0; while (G.current != null && G.street !== "SHOWDOWN" && g++ < 40) { revealSeat = G.current; act("call"); }
        const h0 = G.hand; G.p.forEach((q) => { if (q.stack <= 0) q.busted = true; }); G.button = nextSeat(G.button); newHand();
        res.push({ who, done: G.street !== "PREFLOP" || G.hand > h0, next: G.hand > h0, guard: g });
      }
      return res;
    });
    ok(AB.every((x) => x.next && x.guard < 40), "all-in from the SB / BB: the hand runs out and the next one starts", JSON.stringify(AB));

    // ---- 6. long bot runs
    for (const o of [{ n: 6, mode: "d20", label: "tournament 20BB" }, { n: 6, mode: "d20", pko: true, label: "PKO" }, { n: 6, mode: "c100", label: "cash 100BB" }, { n: 9, mode: "d50", label: "9 players 50BB" }]) {
      await start(Object.assign({ bots: true }, o));
      const LR = await p.evaluate((label) => {
        G.botLevel = "pro"; G.botSeats = G.p.map((x, i) => i);
        const cash = label.startsWith("cash"); let hands = 0, stuck = 0, leak = 0, err = 0, last = "", total = null, added = 0;
        // every bet is already in G.pot (contrib and act add to both q.bet and G.pot), so stacks + pot. Counting q.bet too
        // counted the blinds twice, and a short blind looked like lost chips.
        const sum = () => G.p.reduce((a, q) => a + q.stack, 0) + (G.pot || 0);
        for (let h = 0; h < 150; h++) {
          const live = G.p.filter((q) => !q.busted && q.stack > 0).length; if (live < 2) break;
          if (cash) G.p.forEach((q) => { if (q.stack <= 0) { q.stack = 100 * G.bb; q.busted = false; added += 100 * G.bb; } });
          G.p.forEach((q) => { if (q.stack <= 0) q.busted = true; });
          G.street = "SHOWDOWN"; G.ended = false; G.button = nextSeat(G.button);
          try { newHand(); } catch (e) { err++; last = String(e); break; }
          // every chip at the table right after the deal: stacks + pot. Constant from hand to hand (cash: plus rebuys)
          const now = sum() - added; if (total == null) total = now; else if (Math.abs(now - total) > 0.5) { leak++; last = "hand " + h + ": chips " + total + " -> " + now; total = now; }
          let g = 0; while (G.current != null && G.street !== "SHOWDOWN" && g++ < 120) { const i = G.current; let d; try { d = botDecide(i); revealSeat = i; act(d.type, d.amount); } catch (e) { err++; last = String(e); break; } }
          if (g >= 120) stuck++;
          hands++;
        }
        return { hands, stuck, leak, err, last };
      }, o.label);
      ok(LR.hands >= 20 && LR.stuck === 0 && LR.leak === 0 && LR.err === 0, `bots, ${o.label}: ${LR.hands} hands, no hang, chips conserved`, JSON.stringify(LR));
    }
    ok(errs.length === 0, "no page errors", JSON.stringify(errs.slice(0, 3)));
    await b.close();
  } catch (e) { fails++; console.log("ERR", e.message); }
  srv.kill(); console.log(fails ? `${fails} FAILED` : "ALL OK"); process.exit(fails ? 1 : 0);
})();
