// cash v2: Uri style persona (tier >= 2 only), Uri-like line graded as exploit (tier 3) and not at tier 1, uri bots play without errors
// usage: node tools/cash-research/uri-style-test.js <repo dir> [port]
const { chromium } = require("playwright"), cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
const DIR = process.argv[2], PORT = +process.argv[3] || 8075;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "op-v2-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const srv = cp.spawn("node", ["./server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "acc.json") }), stdio: "ignore" });
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    const b = await chromium.launch(), p = await b.newPage(), errs = [];
    p.on("pageerror", (e) => errs.push(e.message)); await p.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
    await p.goto(`http://127.0.0.1:${PORT}/`); await p.waitForTimeout(1200);
    const R = await p.evaluate(() => {
      const out = {};
      const start = (tier) => {
        OPRO.setTier(tier); setModeCat("c"); sel = "c100"; const S = $("num"); if (![...S.options].some((o) => o.value == "6")) { const o = document.createElement("option"); o.textContent = "6"; S.appendChild(o); } S.value = "6"; renderPlayers();
        $("soloBots").value = "5"; renderModes && renderModes(); sel = "c100"; startSession(); clearInterval(timer); clearTimeout(nextTimer); G.auto = false; G.botLevel = "live"; G.persona = {}; G.personaBase = null;
      };
      // personas
      start(3); out.p3 = []; for (let k = 0; k < 12; k++) { G.persona = {}; G.personaBase = k; for (let i = 0; i < G.n; i++) out.p3.push(OPRO.personaOf(i)); }
      start(1); out.p1 = []; for (let k = 0; k < 12; k++) { G.persona = {}; G.personaBase = k; for (let i = 0; i < G.n; i++) out.p1.push(OPRO.personaOf(i)); }
      // Uri line: BB 3-bets the BTN with a hand outside the solver's 3-bet range
      const tryLine = (tier) => {
        start(tier); G.botLevel = "pro"; const hero = heroSeat(); const seatCat = (i) => G._opPos.map[i];
        for (let t = 0; t < 60; t++) {
          G.p.forEach((q) => { q.stack = 100 * G.bb; q.busted = false; }); G.street = "SHOWDOWN"; G.ended = false; G.lastBB = null; G.button = (G.button + 1) % G.n;
          newHand(); if (seatCat(hero) !== "BB") continue;
          let g = 0; while (G.current !== hero && G.current != null && g++ < 10) { const i = G.current; revealSeat = i; if (seatCat(i) === "BTN") act("raise", 2.5 * G.bb); else act("fold"); }
          if (G.current !== hero) continue;
          const q = G.p[hero], h0 = q.hole[0], suitOf = (c) => (typeof c === "string" ? c[1] : c.s), rk = "23456789TJQKA";
          // find a hand: Uri's 3-bet share (p < .29), solver 3-bet weight under 5%
          let pick = null;
          for (const k of ["K9o", "QTo", "Q9o", "J9o", "KTo", "A8o", "A7o", "K8s", "QJo", "JTo", "T9o", "A9o"]) {
            if (!(GTO.p(k) < 0.29)) continue;
            const mk = (r, s) => (typeof h0 === "string" ? r + s : Object.assign({}, h0, { r: rk.indexOf(r), s }));
            const s1 = typeof h0 === "string" ? "h" : suitOf(h0), s2 = k[2] === "s" ? s1 : (typeof h0 === "string" ? "c" : (s1 + 1) % 4);
            const save = q.hole; q.hole = [mk(k[0], s1), mk(k[1], s2)];
            
            const sp = OPRO.deepSpot(hero); if (sp && sp.agg < 0.05) { pick = k; break; } q.hole = save;
          }
          if (!pick) return { err: "no hand" };
          revealSeat = hero; act("raise", Math.round(3.5 * 2.5 * G.bb));
          const dd = OPRO.coach.hand && OPRO.coach.hand.decisions; const d = dd && dd[dd.length - 1];
          return d ? { hole: JSON.stringify(q.hole), key: d.key, k: pick, lvl: d.lvl, uri: !!d.uri, ex: d.exploit || "", spot: d.spotId } : { err: "no decision" };
        }
        return { err: "no BB hand" };
      };
      out.t3 = tryLine(3); out.t1 = tryLine(1);
      // uri bots play 150 hands
      start(3); G.botLevel = "live"; G.botSeats = [0, 1, 2, 3, 4, 5]; G.persona = { 0: "uri", 1: "uri", 2: "uri", 3: "uri", 4: "uri", 5: "uri" };
      let err = 0, done = 0;
      for (let h = 0; h < 150; h++) {
        G.p.forEach((q) => { q.stack = 100 * G.bb; q.busted = false; }); G.street = "SHOWDOWN"; G.ended = false; G.button = (G.button + 1) % 6; G.lastBB = null;
        try { newHand(); } catch (e) { err++; continue; }
        let g = 0; while (G.current != null && G.street !== "SHOWDOWN" && g++ < 80) { const i = G.current; let d; try { d = botDecide(i); } catch (e) { err++; break; } revealSeat = i; act(d.type, d.amount); }
        done++;
      }
      out.bots = { err, done };
      return out;
    });
    const c3 = R.p3.filter(Boolean), c1 = R.p1.filter(Boolean);
    ok(c3.includes("uri"), "advanced/top cash table can seat the Uri style bot");
    ok(!c1.includes("uri"), "basic cash table has no Uri style bot");
    console.log("tier3", JSON.stringify(R.t3)); console.log("tier1", JSON.stringify(R.t1));
    ok(R.t3 && R.t3.uri && R.t3.lvl === "good" && /ניצול מודע, לא טעות/.test(R.t3.ex), "tier 3: Uri-like BB 3-bet is explained as an exploit");
    ok(R.t1 && !R.t1.err && !R.t1.uri && (R.t1.lvl === "inacc" || R.t1.lvl === "mistake"), "tier 1: same line graded vs the solver");
    ok(!/קול|—/.test(R.t3.ex || ""), "exploit text wording");
    ok(R.bots.err === 0 && R.bots.done === 150, "Uri style bots play 150 hands " + JSON.stringify(R.bots));
    ok(errs.length === 0, "no page errors " + JSON.stringify(errs.slice(0, 3)));
    await b.close();
  } catch (e) { fails++; console.log("ERR", e.message); }
  srv.kill(); console.log(fails ? `${fails} FAILED` : "ALL OK"); process.exit(fails ? 1 : 0);
})();
