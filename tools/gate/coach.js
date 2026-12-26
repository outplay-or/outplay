// usage: node tools/gate/coach.js <repo>
// Live coach audit: builds preflop spots in the solo game (seat, stacks, cards, who acted before) and checks what the coach
// says about the hero's action: seat names as the table shows them, push/fold and call/fold against a shove in clear cases
// (Nash, chip EV), the amount to call, a big raise read as all-in, deep first-in opens, the opener facing an all-in.
// Spots: tools/gate/coach-spots.json
const cp = require("child_process"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const REPO = path.resolve(process.argv[2] || "."), PORT = +(process.argv[4] || 8073), RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opcoach-"));
const SPOTS = require(process.argv[3] ? path.resolve(process.argv[3]) : path.join(REPO, "tools/gate/coach-spots.json"));
const srv = cp.spawn("node", ["server.js"], { cwd: REPO, env: Object.assign({}, process.env, { PORT, DATA_FILE: RUN + "/a.json" }), stdio: "ignore" });
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const b = await chromium.launch(); const out = [];
  try {
    // three pages side by side; the lines come out in the order of the list
    let nx = 0; const work = async () => { for (let q; (q = nx++) < SPOTS.length;) {
      const sp = SPOTS[q], p = await b.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (/coach/.test(m.text())) errs.push(m.text()); });
      await p.goto("http://127.0.0.1:" + PORT + "/"); await p.waitForTimeout(900);
      const r = await p.evaluate((sp) => {
        if (sp.n) { $("num").value = String(sp.n); renderPlayers(); }
        if (sp.ante === false) $("ante").value = "0";
        if (sp.mode) sel = sp.mode; // the game type (for example ft40, a final table)
        window.botThinkMs = botThinkMs = () => 1e9; startSession();
        // players who are already out before this hand (sp.out of them)
        if (sp.out) { let k = sp.out; for (let i = G.n - 1; i >= 0 && k; i--) if (i !== heroSeat()) { Object.assign(G.p[i], { stack: 0, bet: 0, total: 0, busted: true }); k--; } newHand(); }
        if (sp.live) { G.botLevel = "live"; G.persona = {}; }
        const h = heroSeat();
        const at = () => (sp.seat ? posLabels(G.n, G.hs.inHand, G.hs.sbSeat, G.hs.bbSeat)[h] === sp.seat : GTO.pos(h).cat === sp.pos);
        for (let k = 0; k < 20 && !at(); k++) newHand();
        if (!at()) return { err: "pos " + GTO.pos(h).cat };
        const bb = G.bb, set = sp.stacks || {}; const trace = [], USED = {};
        G.p.forEach((q, i) => { if (sp.out && !(q.hole && q.hole.length === 2)) return; const want = (i === h ? sp.eff : set[GTO.pos(i).cat] || sp.others || sp.eff) * bb; q.stack = Math.max(0, want - q.total); });
        G.p[h].hole = sp.hole;
        // live table: a bot profile by position name (for example the opener built to open too wide)
        if (sp.live && sp.persona) G.p.forEach((q, i) => { const nm = posLabels(G.n, G.hs.inHand, G.hs.sbSeat, G.hs.bbSeat)[i]; if (sp.persona[nm]) G.persona[i] = sp.persona[nm]; });
        // actions before the hero: by position name; anyone not listed folds
        for (let g = 0; g < 30 && G.current !== h && G.street === "PREFLOP"; g++) {
          const i = G.current, nm = posLabels(G.n, G.hs.inHand, G.hs.sbSeat, G.hs.bbSeat)[i], cat = (sp.before || {})[nm] ? nm : GTO.pos(i).cat, a = USED[cat] ? null : (sp.before || {})[cat]; if (a) USED[cat] = 1; revealSeat = i; trace.push(i + ":" + GTO.pos(i).cat + ":" + (a || "f") + ":" + G.p[i].stack / bb);
          if (!a) act("fold"); else if (a === "jam") act("raise", G.p[i].bet + G.p[i].stack); else if (a === "call") act("call"); else act("raise", a * bb);
        }
        if (G.current !== h) return { err: "hero not to act", street: G.street, cur: G.current, h, trace, log: G.log.slice(-5), paused: G.paused, rs: revealSeat };
        // the hero opens first (sp.open, in BB) or pays the open in front of it (sp.paid), then the players after act by position
        // name (sp.after), then the hero decides
        if (sp.open || sp.paid) {
          revealSeat = h; if (sp.paid) act("call"); else act("raise", sp.open * bb); const U2 = {};
          for (let g = 0; g < 30 && G.current !== h && G.street === "PREFLOP"; g++) {
            const i = G.current, nm = posLabels(G.n, G.hs.inHand, G.hs.sbSeat, G.hs.bbSeat)[i], cat = (sp.after || {})[nm] ? nm : GTO.pos(i).cat, a = U2[cat] ? null : (sp.after || {})[cat]; if (a) U2[cat] = 1; revealSeat = i;
            if (!a) act("fold"); else if (a === "jam") act("raise", G.p[i].bet + G.p[i].stack); else if (a === "call") act("call"); else act("raise", a * bb);
          }
          if (G.current !== h) return { err: "hero not to act after the open", street: G.street, cur: G.current, h, log: G.log.slice(-5) };
        }
        revealSeat = h; const q = G.p[h];
        const t = sp.act === "jam" ? q.bet + q.stack : sp.act === "raise" ? sp.to * bb : null;
        act(sp.act === "jam" ? "raise" : sp.act, t);
        // postflop: the board and the villain's cards are set, then the steps run in order (h = hero, v = the other player)
        if (sp.post) {
          if (G.street !== "FLOP") return { err: "no flop", street: G.street };
          const v = G.p.findIndex((x, i) => i !== h && !x.fold && x.hole && x.hole.length === 2);
          G.board = sp.board.slice(); if (sp.vhole) G.p[v].hole = sp.vhole.slice();
          for (const st of sp.post) {
            const who = st.w === "h" ? h : v; if (G.current !== who) return { err: "turn " + st.w, cur: G.current, h, v };
            revealSeat = who; if (st.a === "bet") act("raise", st.to * bb); else act(st.a);
          }
        }
        const HH = [OPRO.coach.hand, OPRO.coach.last].find((x) => x && x.hand === G.hand && x.decisions && x.decisions.length); const dd = HH && HH.decisions; const d = dd && dd[dd.length - 1];
        if (!d) return { err: "no decision", cur: G.current, h, street: G.street, rs: revealSeat, paused: G.paused, maxBet: G.maxBet / bb, heroFold: G.p[h].fold, log: G.log.slice(-6) };
        return d ? { carried: d.carried || null, lvl: d.lvl, sure: !!d.sure, exploit: !!d.exploit, grade: d.grade, pos: d.pos, best: d.best, type: d.type, c: d.c / bb, allIn: !!d.allIn, src: d.src, est: !!d.estimate, text: d.text } : { err: "no decision" };
      }, sp);
      const okG = sp.wantLvl ? (sp.wantLvl.includes(r.lvl) && (sp.sure == null || sp.sure === r.sure)) : r.grade && (Array.isArray(sp.want) ? sp.want.includes(r.grade) : r.grade === sp.want);
      const okK = sp.carried === undefined || (r.carried || null) === sp.carried;
      const okC = sp.c == null || Math.abs((r.c || 0) - sp.c) < 0.05;
      const okT = !sp.text || (r.text || "").includes(sp.text);
      out[q] = { tier: sp.tier, id: sp.id, pass: !!(okG && okC && okT && okK && !errs.length), r, errs };
      await p.close();
    } };
    await Promise.all([work(), work(), work()]);
    // the coach's sentences drawn in a Hebrew box: the words stand in the order of reading
    const T = [...new Map(out.map((o) => o.r.text || "").filter(Boolean).map((t) => [t.replace(/\d+(\.\d+)?/g, "#"), t])).values()], w = await b.newPage({ viewport: { width: 700, height: 900 } });
    const watch = fs.readFileSync(path.join(REPO, "index.html"), "utf8").match(/<script>\/\* keep "מה-BB"[^\n]*<\/script>/)[0]; // the watcher that every page of the platform runs over its texts
    await w.setContent(`<body dir="rtl" style="font:16px Heebo,Arial">${T.map((t) => `<p>${t.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("")}${watch}</body>`);
    const bad = await w.evaluate("(" + require("./order.js").toString() + ")()"); out.push({ id: `the words of ${T.length} sentences stand in the order of reading`, pass: !bad.length, r: { text: JSON.stringify(bad.slice(0, 3)) }, errs: [] });
  } finally { await b.close(); srv.kill(); }
  for (const o of out) console.log((o.pass ? "ok   " : "FAIL ") + o.id + " | " + JSON.stringify(Object.assign({}, o.r, { text: (o.r.text || "").slice(0, 260) })) + (o.errs.length ? " ERR " + o.errs.join(";") : ""));
  const bad = out.filter((o) => !o.pass).length;
  const tiers = [...new Set(out.map((o) => o.tier).filter(Boolean))];
  for (const t of tiers) { const xs = out.filter((o) => o.tier === t), ok = xs.filter((o) => o.pass).length; console.log(`ACCURACY ${t}: ${ok}/${xs.length} (${Math.round((100 * ok) / xs.length)}%)`); }
  console.log(bad ? bad + " FAILED" : "ALL OK (" + out.length + " spots)");
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("ERR", e.message); try { srv.kill(); } catch {} process.exit(1); });
