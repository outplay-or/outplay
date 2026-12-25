// usage: node tools/gate/board.js <repo> [port] [shots dir]   env SIZES=390x844 NS=3,6 SEED=1
// The table on phones, 2-9 players: a seat never covers the board, the pot, the result line or your own cards - on your turn, on
// another player's turn, at the end of the hand and at every step of the hand replay; the board does not move and the seats keep
// one size through the hand; the table has one height whatever stands over the buttons; the number of players and the average
// stack stay right through all-ins and the run-out, and every word of the table stands in the order of reading (order.js), with
// Hebrew and English names, side pots and split pots. (Before: the first and last board cards were covered by up to 93%.)
const fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os"); const { chromium } = require("playwright"), ORDER = require("./order.js").toString();
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8298), OUT = process.argv[4] && path.resolve(process.argv[4]), SEED = +(process.env.SEED || 1), B = "http://127.0.0.1:" + PORT;
const SZ = (process.env.SIZES || "360x640,390x844,412x915").split(",").map((x) => x.split("x").map(Number)), NS = (process.env.NS || "2,3,4,5,6,7,8,9").split(",").map(Number), MAX = 5; // percent
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opbrd-")); if (OUT) fs.mkdirSync(OUT, { recursive: true });
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "a.json") }), stdio: "ignore" }); process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
const wait = (ms) => new Promise((r) => setTimeout(r, ms)); let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log((c ? "ok   " : "FAIL ") + m); return c; };
// runs inside the page
const LIB = () => {
  const box = (e) => { const q = e.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom, w: q.width, h: q.height }; }, cut = (a, b) => { const x = Math.min(a.r, b.r) - Math.max(a.l, b.l), y = Math.min(a.b, b.b) - Math.max(a.t, b.t); return x > 1 && y > 1 ? (100 * x * y) / (b.w * b.h) : 0; };
  const vis = (e) => { for (let x = e; x; x = x.parentElement) if (+getComputedStyle(x).opacity < 0.2) return false; return true; };
  // what covers the board, the pot, the result line and the hero's own cards on the table T; percent
  window.brdLook = (T) => {
    const board = [...T.querySelectorAll(".board .card")].map(box), parts = [], hit = {}; T.querySelectorAll(".seat").forEach((s) => s.querySelectorAll(".plate,.av,.hole .card,.dbtn,.postag,.secs").forEach((e) => { const q = box(e); if (q.w && vis(e)) parts.push([(s.classList.contains("heroseat") ? "hero " : "") + (e.classList.contains("back") ? "back" : e.className.split(" ")[0]), q]); }));
    const see = (name, q, list) => list.forEach(([c, o]) => { const v = Math.round(cut(o, q)); if (v > (hit[name] || [0])[0]) hit[name] = [v, c]; }), BB = board.map((q) => ["board", q]), pot = T.querySelector(".potpill"), rs = T.querySelector(".resultbar");
    board.forEach((q, i) => see("card " + (i + 1), q, parts)); if (pot) see("pot", box(pot), parts.concat(BB)); if (rs) see("result", box(rs), parts.concat(BB));
    const hero = T.querySelector(".seat.heroseat"); if (hero) { const oth = parts.filter((x) => !/^hero/.test(x[0])).concat(pot ? [["pot", box(pot)]] : []).concat(rs ? [["result", box(rs)]] : []); [...hero.querySelectorAll(".hole .card")].forEach((e, i) => see("own card " + (i + 1), box(e), oth)); }
    T.querySelectorAll(".seat:not(.heroseat) .hole .card").forEach((e) => { if (!e.classList.contains("back")) see("an open card", box(e), (pot ? [["pot", box(pot)]] : []).concat(rs ? [["result", box(rs)]] : [])); });
    const t = T.getBoundingClientRect(), bd = T.querySelector(".board"); return { hit, top: bd ? Math.round(bd.getBoundingClientRect().top - t.top) : null, size: T.style.getPropertyValue("--avs"), h: Math.round(t.height), n: board.length };
  };
  window.brdStart = (n, seed) => {
    let x = seed * 7919 + n * 104729; Math.random = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
    const s = $("num"); if (![...s.options].some((o) => +o.value === n)) { const o = document.createElement("option"); o.value = o.textContent = String(n); s.appendChild(o); } s.value = String(n); renderPlayers(); $("soloBots").value = "1"; startSession(); clearInterval(timer); window.maybeBotAct = () => {}; window.sweepToWinners = () => {}; if (window.OPRO && OPRO.coach) OPRO.coach.cfg.on = false;
  };
};
(async () => {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(B + "/api/config")).ok) break; } catch {} await wait(150); }
  const br = await chromium.launch(), errs = [];
  const open = async (w, h, phone) => { const ctx = await br.newContext({ viewport: { width: w, height: h }, isMobile: !!phone, hasTouch: !!phone, deviceScaleFactor: 1 }); await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => r.abort()); const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message)); await p.goto(B + "/"); await wait(600); await p.evaluate(LIB); await p.evaluate("window.brdOrder=" + ORDER); return p; };
  const name = (hit) => Object.entries(hit).filter(([, v]) => v[0] > MAX).map(([k, v]) => `${k} ${v[0]}% (${v[1]})`).join(", ");
  // 1. one hand per number of players and per phone: the river on your turn and on another's turn, the end, and the replay of it
  const board = async ([w, h]) => {
    const p = await open(w, h, true), z = w + "x" + h, bad = [], hs = new Set(); let looks = 0;
    for (const n of NS) {
      const r = await p.evaluate(async ([n, seed]) => {
        const zz = (ms) => new Promise((q) => setTimeout(q, ms)), T = $("table"), out = [], hero = () => heroSeat(), draw = async () => { render(); await zz(380); }; brdStart(n, seed); const seen = {};
        const see = (k) => out.push([k, brdLook(T)]);
        for (let g = 0; g < 90 && G.current != null && G.street !== "SHOWDOWN"; g++) { const mine = G.current === hero(), k = G.street + (mine ? ", your turn" : ", another's turn"); if (!seen[k] && (G.street === "RIVER" || G.street === "FLOP")) { seen[k] = 1; await draw(); see(k); } revealSeat = G.current; act("call"); }
        clearTimeout(nextTimer); G.pendingReveal = false; await draw(); clearTimeout(nextTimer); see("the end"); return out; }, [n, SEED]);
      if (OUT) await p.screenshot({ path: path.join(OUT, `${z}-${n}-end.png`) });
      r.forEach(([k, m]) => { looks++; hs.add(n + ": " + m.h); const x = name(m.hit); if (x) bad.push(`${n} players, ${k}: ${x}`); if (m.n !== (/^FLOP/.test(k) ? 3 : 5)) bad.push(`${n} players, ${k}: ${m.n} board cards`); });
      const five = r.filter((x) => !/^FLOP/.test(x[0])), tops = five.map((x) => x[1].top), sizes = [...new Set(r.map((x) => x[1].size))]; if (Math.max(...tops) - Math.min(...tops) > 3) bad.push(`${n} players: the board moves ${tops.join(" to ")}`); if (sizes.length > 1) bad.push(`${n} players: the seats change their size ${sizes.join(" to ")}`);
      const q = await p.evaluate(async () => { showHandAt(history.length - 1); await new Promise((z) => setTimeout(z, 200)); const out = [], N = rp.H.events.length, size = new Set(); for (let i = -1; i < N; i++) { rpGo(i); const m = brdLook($("rpTbl")); size.add(m.size); out.push([i + 1, m.hit]); } $("historyModal").classList.remove("open"); return { out, size: [...size] }; });
      q.out.forEach(([k, hit]) => { looks++; const x = name(hit); if (x) bad.push(`${n} players, replay step ${k}: ${x}`); }); if (q.size.length > 1) bad.push(`${n} players: the seats change their size in the replay`);
      await p.evaluate(() => { try { backToLobby(); } catch (e) {} });
    }
    ok(!bad.length, `${z}, ${NS[0]}-${NS[NS.length - 1]} players: nothing covers the board, the pot, the result or your cards (${looks} looks)${bad.length ? ": " + bad.length + " faults: " + bad.slice(0, 4).join("; ") : ""}`); ok(hs.size === NS.length, `${z}: one table height through the hand (${[...hs].join(", ")})`); await p.context().close();
  };
  // 1b. the closed coach button: beside the table, on no player, card, pot or action button (once it grew over half of a phone)
  const pill = async ([w, h]) => {
    const p = await open(w, h, w < 700 || h < 500), z = w + "x" + h, bad = []; let looks = 0;
    for (const n of NS) {
      const r = await p.evaluate(async (n) => { brdStart(n, 7); Object.assign(OPRO.coach.cfg, { on: true, open: false, pauseOnMistake: false }); newHand(); for (let g = 0; g < 60 && !(G.street !== "PREFLOP" && G.current === heroSeat()); g++) { revealSeat = G.current; act("call"); } render(); await new Promise((q) => setTimeout(q, 420));
        const c = document.getElementById("opCoach"), b = (e) => { const q = e.getBoundingClientRect(); return { l: q.left, t: q.top, r: q.right, b: q.bottom, w: q.width, h: q.height }; }; if (!c || getComputedStyle(c).display === "none") return { none: 1 };
        const a = b(c), cut = (o) => { const x = Math.min(a.r, o.r) - Math.max(a.l, o.l), y = Math.min(a.b, o.b) - Math.max(a.t, o.t); return x > 2 && y > 2 ? Math.round((100 * x * y) / (o.w * o.h)) : 0; };
        return { w: Math.round(a.w), h: Math.round(a.h), out: a.l < -1 || a.t < -1 || a.r > innerWidth + 1 || a.b > innerHeight + 1, hit: [...document.querySelectorAll("#table .seat .plate,#table .seat .av,#table .seat .hole .card,#table .board .card,#table .potpill,#actionbar button")].map((e) => [e.className.split(" ")[0] || e.id, b(e)]).filter((x) => x[1].w).map((x) => [x[0], cut(x[1])]).filter((x) => x[1] > 0) }; }, n);
      looks++; if (r.none) bad.push(`${n} players: no button`); else { if (r.h > 60 || r.w > 230) bad.push(`${n} players: it is ${r.w}x${r.h}`); if (r.out) bad.push(`${n} players: outside the screen`); if (r.hit.length) bad.push(`${n} players: on ${r.hit.map((x) => x.join(" ")).join("%, ")}%`); }
      await p.evaluate(() => { try { backToLobby(); } catch (e) {} });
    }
    ok(!bad.length, `${z}, ${NS[0]}-${NS[NS.length - 1]} players: the coach button stands beside the table (${looks} looks)${bad.length ? ": " + bad.slice(0, 5).join("; ") : ""}`); await p.context().close();
  };
  // 2. the number of players and the average stack, in 13 hands with all-ins and side pots
  const count = async ([w, h], phone) => {
    const p = await open(w, h, phone); const o = await p.evaluate(async (phone) => { const st0 = window.setTimeout; window.setTimeout = (f, ms, ...a) => st0(f, ms > 100 ? ms / 15 : ms, ...a); const zz = (ms) => new Promise((z) => st0(z, ms)), bad = [], words = new Set(); let checks = 0, hands = 0, outs = 0, sides = 0;
      for (const n of [2, 6, 9]) { brdStart(n, n); G.p.forEach((q, i) => (q.name = ["דנה", "Noam", "יוני", "Maya"][i % 4] + (i > 3 ? " " + i : ""))); const chips = G.p.reduce((a, q) => a + q.stack + (q.total || 0), 0);
        for (let h = 0; h < 6 && !G.ended; h++) { hands++; const now0 = G.p.filter((q) => q.stack + (q.total || 0) > 0).length;
          const see = (k) => { render(); checks++; for (const e of [$("table"), $("actionbar"), $("logbody")]) if (e) brdOrder(e).forEach((x) => words.add(`${n} players, ${k}: ${x.join(" | ")}`)); if (/סייד פוט/.test($("table").textContent + $("actionbar").textContent)) sides++; if (phone) return; const c = +(document.querySelector(".pk-pl b") || {}).textContent, av = ((document.querySelector("#statspanel") || {}).textContent || "").match(/ממוצע([\d.]+)/), left = k === "the end" ? G.p.filter((q) => q.stack > 0).length : now0, want = (chips / left / G.bb).toFixed(1); if (c !== left) bad.push(`${n} players, hand ${h}, ${k}: count ${c}, should be ${left}`); if (!av || av[1] !== want) bad.push(`${n} players, hand ${h}, ${k}: average ${av && av[1]}, should be ${want}`); };
          for (let g = 0; g < 90 && G.current != null && G.street !== "SHOWDOWN"; g++) { see(G.street); const i = G.current, q = G.p[i]; revealSeat = i; const r = Math.random(); if (r < 0.12 && canRaise(i)) act("raise", q.bet + q.stack); else if (r < 0.3 && callAmt(i) > 0) act("fold"); else act("call"); }
          for (let w = 0; w < 300 && G.street === "SHOWDOWN" && (G.pendingReveal || G.preStacks); w++) { if (w % 6 === 0) { see("the run-out"); outs++; } await zz(20); } clearTimeout(nextTimer); see("the end"); if (G.p.filter((q) => q.stack > 0).length < 2) break; nextManual(); }
        try { backToLobby(); } catch (e) {} } return { hands, checks, outs, sides, bad, words: [...words] }; }, !!phone);
    ok(!o.words.length && o.sides > 1, `${w}x${h}: every word of the table stands in the order of reading (${o.checks} looks, ${o.sides} of them with side pots)${o.words.length ? ": " + o.words.length + " faults: " + o.words.slice(0, 4).join("; ") : ""}`);
    if (!phone) ok(!o.bad.length && o.outs > 5, `the number of players and the average stack are right in ${o.hands} hands (${o.checks} looks, ${o.outs} of them in a run-out)${o.bad.length ? ": " + o.bad.length + " faults: " + o.bad.slice(0, 3).join("; ") : ""}`); await p.context().close();
  };
  await Promise.all(SZ.map(board).concat([count([1366, 768]), count([390, 844], true)])); await Promise.all(SZ.concat([[844, 390], [1366, 650], [1440, 900]]).map(pill)); ok(!errs.length, "no page errors " + errs.slice(0, 3).join(" | "));
  await br.close(); console.log(fails ? fails + " FAILED" : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("ERR", e.message); process.exit(1); });
