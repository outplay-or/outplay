// usage: node tools/gate/coach.js <repo>
// Live coach audit: builds preflop spots in the solo game (seat, stacks, cards, who acted before) and checks what the coach
// says about the hero's action: seat names as the table shows them, push/fold and call/fold against a shove in clear cases
// (Nash, chip EV), the amount to call, a big raise read as all-in, deep first-in opens. Spots: tools/gate/coach-spots.json
const cp = require("child_process"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const REPO = path.resolve(process.argv[2] || "."), PORT = 8073, RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "opcoach-"));
const SPOTS = require(path.join(REPO, "tools/gate/coach-spots.json"));
const srv = cp.spawn("node", ["server.js"], { cwd: REPO, env: Object.assign({}, process.env, { PORT, DATA_FILE: RUN + "/a.json" }), stdio: "ignore" });
(async () => {
  await new Promise((r) => setTimeout(r, 1500));
  const b = await chromium.launch(); const out = [];
  try {
    for (const sp of SPOTS) {
      const p = await b.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (/coach/.test(m.text())) errs.push(m.text()); });
      await p.goto("http://127.0.0.1:" + PORT + "/"); await p.waitForTimeout(900);
      const r = await p.evaluate((sp) => {
        if (sp.n) { $("num").value = String(sp.n); renderPlayers(); }
        if (sp.ante === false) $("ante").value = "0";
        window.botThinkMs = botThinkMs = () => 1e9; startSession();
        const h = heroSeat();
        const at = () => (sp.seat ? posLabels(G.n, G.hs.inHand, G.hs.sbSeat, G.hs.bbSeat)[h] === sp.seat : GTO.pos(h).cat === sp.pos);
        for (let k = 0; k < 20 && !at(); k++) newHand();
        if (!at()) return { err: "pos " + GTO.pos(h).cat };
        const bb = G.bb, set = sp.stacks || {}; const trace = [], USED = {};
        G.p.forEach((q, i) => { const want = (i === h ? sp.eff : set[GTO.pos(i).cat] || sp.others || sp.eff) * bb; q.stack = Math.max(0, want - q.total); });
        G.p[h].hole = sp.hole;
        // actions before the hero: by position name; anyone not listed folds
        for (let g = 0; g < 30 && G.current !== h && G.street === "PREFLOP"; g++) {
          const i = G.current, nm = posLabels(G.n, G.hs.inHand, G.hs.sbSeat, G.hs.bbSeat)[i], cat = (sp.before || {})[nm] ? nm : GTO.pos(i).cat, a = USED[cat] ? null : (sp.before || {})[cat]; if (a) USED[cat] = 1; revealSeat = i; trace.push(i + ":" + GTO.pos(i).cat + ":" + (a || "f") + ":" + G.p[i].stack / bb);
          if (!a) act("fold"); else if (a === "jam") act("raise", G.p[i].bet + G.p[i].stack); else if (a === "call") act("call"); else act("raise", a * bb);
        }
        if (G.current !== h) return { err: "hero not to act", street: G.street, cur: G.current, h, trace, log: G.log.slice(-5), paused: G.paused, rs: revealSeat };
        revealSeat = h; const q = G.p[h];
        const t = sp.act === "jam" ? q.bet + q.stack : sp.act === "raise" ? sp.to * bb : null;
        act(sp.act === "jam" ? "raise" : sp.act, t);
        const HH = [OPRO.coach.hand, OPRO.coach.last].find((x) => x && x.hand === G.hand && x.decisions && x.decisions.length); const dd = HH && HH.decisions; const d = dd && dd[dd.length - 1];
        if (!d) return { err: "no decision", cur: G.current, h, street: G.street, rs: revealSeat, paused: G.paused, maxBet: G.maxBet / bb, heroFold: G.p[h].fold, log: G.log.slice(-6) };
        return d ? { grade: d.grade, pos: d.pos, best: d.best, type: d.type, c: d.c / bb, allIn: !!d.allIn, src: d.src, est: !!d.estimate, text: d.text } : { err: "no decision" };
      }, sp);
      const okG = r.grade && (Array.isArray(sp.want) ? sp.want.includes(r.grade) : r.grade === sp.want);
      const okC = sp.c == null || Math.abs((r.c || 0) - sp.c) < 0.05;
      const okT = !sp.text || (r.text || "").includes(sp.text);
      out.push({ id: sp.id, pass: !!(okG && okC && okT && !errs.length), r, errs });
      await p.close();
    }
  } finally { await b.close(); srv.kill(); }
  for (const o of out) console.log((o.pass ? "ok   " : "FAIL ") + o.id + " | " + JSON.stringify(Object.assign({}, o.r, { text: (o.r.text || "").slice(0, 260) })) + (o.errs.length ? " ERR " + o.errs.join(";") : ""));
  const bad = out.filter((o) => !o.pass).length;
  console.log(bad ? bad + " FAILED" : "ALL OK (" + out.length + " spots)");
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("ERR", e.message); try { srv.kill(); } catch {} process.exit(1); });
