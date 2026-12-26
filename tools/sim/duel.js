// The new bots against the ones before them, both as real code: the two builds run side by side in one page (two frames), get the
// same cards and the same actions, and each seat's decision comes from the build it plays for.
// usage: node tools/sim/duel.js <repo with the new build> <old index.html> <port> <jobs.json> [seconds per job]     env PAR = jobs at once
//        the old build: git show <commit>:index.html > old.html
// a job: { id, n, mode, depth | stacks: [[..],..], ante, who: "pro@new", base: "pro@old", field: "pro@old", seed, quick, prize }
//   who and base sit in the same seat on the same deals against the same field; the result is the difference, +- one standard error.
//   quick: 1 = the two differ only before the flop, so a hand they play the same is dealt once. prize: 1 = counted in prize money.
// starts its own server on the given port with a temporary data file; never point it at the live site.
const cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os"), { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2]), OLD = fs.readFileSync(process.argv[3], "utf8"), PORT = +process.argv[4], JOBS = JSON.parse(fs.readFileSync(process.argv[5], "utf8")), SEC = +process.argv[6] || 45, PAR = +process.env.PAR || 4;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opduel-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const srv = cp.spawn("node", ["./server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "acc.json") }), stdio: "ignore" });
process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
// installed in both frames, in their own global scope
const HARNESS = String(function install(job) {
  const mul = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let deal = mul(1), dec = mul(2); ri = function (n) { return n <= 1 ? 0 : Math.floor(deal() * n); }; Math.random = () => dec();
  window.render = render = function () {}; try { _renderImpl = function () {}; } catch (e) {}
  animateReveal = function () {}; maybeBotAct = function () {}; openTurn = function () {}; computeEquitySnapshot = function () { return {}; }; toast = function () {}; armNext = function () {}; try { soloSave = function () {}; } catch (e) {}
  { const R = {}, N = new Uint8Array(15), M = new Int32Array(4), K = new Uint8Array(4); "23456789TJQKA".split("").forEach((c, i) => (R[c] = i + 2)); const SU = { s: 0, h: 1, d: 2, c: 3 };
    const top = (m) => 31 - Math.clz32(m), str = (m) => { if (m & 16384) m |= 2; const x = m & (m >> 1) & (m >> 2) & (m >> 3) & (m >> 4); return x ? top(x) + 4 : 0; };
    best7 = (cs) => {
      const n = cs.length; if (n < 5) return null; N.fill(0); M.fill(0); K.fill(0); let m = 0;
      for (let i = 0; i < n; i++) { const c = cs[i], r = R[c[0]], s = SU[c[1]]; N[r]++; M[s] |= 1 << r; K[s]++; m |= 1 << r; }
      let f = 0; for (let s = 0; s < 4; s++) if (K[s] >= 5) f = M[s];
      if (f) { const h = str(f); if (h) return [8, h]; }
      let q = 0, t = 0, t2 = 0, p1 = 0, p2 = 0; for (let r = 14; r > 1; r--) { const k = N[r]; if (k === 4) { if (!q) q = r; } else if (k === 3) { if (!t) t = r; else if (!t2) t2 = r; } else if (k === 2) { if (!p1) p1 = r; else if (!p2) p2 = r; } }
      if (q) return [7, q, top(m & ~(1 << q))];
      if (t && (t2 || p1)) return [6, t, Math.max(t2, p1)];
      if (f) { const o = [5]; for (let k = 0; k < 5; k++) { const h = top(f); o.push(h); f &= ~(1 << h); } return o; }
      const h = str(m); if (h) return [4, h];
      const o = t ? [3, t] : p2 ? [2, p1, p2] : p1 ? [1, p1] : [0], w = t ? 2 : p2 ? 1 : p1 ? 3 : 5; if (t) m &= ~(1 << t); else { if (p1) m &= ~(1 << p1); if (p2) m &= ~(1 << p2); }
      for (let k = 0; k < w; k++) { const x = top(m); o.push(x); m &= ~(1 << x); } return o;
    }; }
  const quiet = (fn) => { const o = OPRO.off; OPRO.off = true; try { return fn(); } finally { OPRO.off = o; } };
  $("num").value = String(job.n); if (job.mode) sel = job.mode; $("ante").value = job.ante ? "1" : "0"; if ($("levelMin")) $("levelMin").value = "0"; if ($("auto")) $("auto").value = "0"; if ($("soloBots")) $("soloBots").value = "1"; renderPlayers();
  window.botThinkMs = botThinkMs = () => 1e9; startSession(); clearInterval(timer); G.auto = 0;
  const PF = () => G.street === "PREFLOP", bot = (l) => (i) => { G.botLevel = l; return botDecide(i); }, pro = bot("pro"), raises = (st) => G.hs.acts.filter((a) => a.st === st && (a.t === "raise" || a.t === "bet")).length;
  const POL = {
    pro, std: bot("std"), live: bot("live"),
    open100: (i) => (PF() && G.fullSeq === 0 && G.maxBet <= G.bb && !G.p.some((q, k) => k !== i && !q.fold && q.bet === G.bb && k !== G.hs.bbSeat) && i !== G.hs.bbSeat && canRaise(i) ? { type: "raise", amount: Math.round(2.2 * G.bb) } : pro(i)), // opens any two
    threeb: (i) => (PF() && raises("PREFLOP") === 1 && canRaise(i) && !G.hs.acts.some((a) => a.i === i && a.t !== "fold") ? { type: "raise", amount: Math.round(G.maxBet * 3.2) } : pro(i)), // 3-bets any two
    value3: (i) => (PF() && raises("PREFLOP") === 1 && canRaise(i) && !G.hs.acts.some((a) => a.i === i && a.t !== "fold") && GTO.p(G.p[i].hole) < 0.13 ? { type: "raise", amount: Math.round(G.maxBet * (GTO.pos(i).cat === "SB" || GTO.pos(i).cat === "BB" ? 4 : 3)) } : pro(i)), // 3-bets the best 13%, for value only
    jam100: (i) => (PF() && raises("PREFLOP") === 1 && canRaise(i) && !G.hs.acts.some((a) => a.i === i && a.t !== "fold") ? { type: "jam" } : pro(i)), // goes all-in over every open with any two
  };
  const ST = (h) => (job.stacks ? job.stacks[h % job.stacks.length] : null);
  let start = [], cnt = {};
  return {
    deal(h) {
      const st = ST(h);
      G.p.forEach((q, i) => { q.stack = Math.round((st ? st[(i + h) % st.length] : job.depth) * G.bb); q.busted = false; q.allin = false; q.removed = false; q.inGame = true; q.fold = false; }); start = G.p.map((q) => q.stack);
      G.ended = false; G.pendingReveal = false; G.street = "SHOWDOWN"; history.length = 0; G.log = []; G.button = h % G.n; G.lastBB = null; deal = mul(1e6 + job.seed * 7919 + h); dec = mul(77 + h * 31 + job.seed); quiet(() => newHand());
    },
    cur: () => (G.current != null && G.street !== "SHOWDOWN" ? G.current : -1), out0: () => G.p[0].fold,
    key: () => G.current + "|" + G.street + "|" + G.pot + "|" + G.maxBet + "|" + (G.board || []).join(""),
    decide(pol, i, h, g) { dec = mul(77 + h * 2654435 + g * 7919 + job.seed * 104729); const c = callAmt(i); try { return POL[pol](i); } catch (e) { window.__lastErr = String(e && e.stack).slice(0, 400); return { type: c > 0 ? "fold" : "call", err: 1 }; } },
    apply(i, d) { const st = G.street, na = G.hs.acts.length, c = callAmt(i); revealSeat = i; quiet(() => (d.type === "raise" ? act("raise", d.amount) : act(d.type))); if (G.hs.acts.length === na && G.current === i && G.street === st) { revealSeat = i; quiet(() => act(c > 0 ? "fold" : "call")); return 1; } return 0; },
    end() {
      let v = (G.p[0].stack - start[0]) / G.bb;
      if (job.prize) { const P = OPRO.icm.structure().prizes, T = start.slice(), now = G.p.map((q) => q.stack); if (G.p[0].fold) { const live = G.p.map((q, i) => i).filter((i) => !G.p[i].fold), pot = G.pot; now[live[0]] += pot; } const e = (x) => (OPRO.icm.eqAt ? OPRO.icm.eqAt(T, x, P) : OPRO.icm.eq(x, P))[0]; v = (100 * (e(now) - e(T))) / P.reduce((a, b) => a + b, 0); }
      if (G.p[0].fold) { G.current = null; revealSeat = null; } G.pendingReveal = false; return v;
    },
    err: () => window.__lastErr || null,
  };
});
const PAGE = "<!doctype html><body><iframe id=a src=/new.html width=1200 height=800></iframe><iframe id=b src=/old.html width=1200 height=800></iframe></body>";
const run = ({ job, SEC, H }) => {
  const W = { new: document.getElementById("a").contentWindow, old: document.getElementById("b").contentWindow }, X = {};
  for (const k of ["new", "old"]) X[k] = W[k].eval("(" + H + ")")(job);
  const F = [X.new, X.old], T0 = performance.now(); let split = 0, refused = 0, errs = 0, h = 0; const sum = [0, 0, 0, 0, 0, 0];
  const P = (s) => { const [p, v] = s.split("@"); return [p, X[v]]; }, field = P(job.field);
  // job.quick: the two policies differ only before the flop; when every decision of seat 0 is the same in both, so is the hand
  let same = false, dealt = 0, diffs = 0, late = 0;
  const play = (h, me, other) => {
    F.forEach((f) => f.deal(h)); let g = 0; same = true; dealt++;
    for (; g < 200; g++) { const i = F[0].cur(); if (i < 0 || F[0].out0()) break; if (F[0].key() !== F[1].key()) { split++; break; } const [p, f] = i === 0 ? me : field, d = f.decide(p, i, h, g); if (d.err) errs++; if (i === 0 && other && (same || job.late)) { const pre = F[0].key().split("|")[1] === "PREFLOP"; if (pre || job.late) { const o = other[1].decide(other[0], i, h, g), eq = o.type === d.type && Math.abs((o.amount || 0) - (d.amount || 0)) < 1; if (!eq) { if (pre) same = false; else if (same) late++; } } } const c = { type: d.type, amount: d.amount }; F.forEach((x) => (refused += x.apply(i, c))); }
    const v = F.map((f) => f.end()); return v[0];
  };
  const who = P(job.who), base = P(job.base);
  while (performance.now() - T0 < SEC * 1000) { const x = play(h, who, job.quick ? base : null), y = job.quick && same ? x : (diffs++, play(h, base)), d = x - y; sum[0] += x; sum[1] += x * x; sum[2] += y; sum[3] += y * y; sum[4] += d; sum[5] += d * d; h++; }
  const st = (a, b) => { const m = a / h, sd = Math.sqrt(Math.max(0, b / h - m * m)); return [+(m * 100).toFixed(2), +((100 * sd) / Math.sqrt(h)).toFixed(2)]; };
  return { hands: h, who: st(sum[0], sum[1]), base: st(sum[2], sum[3]), diff: st(sum[4], sum[5]), split, refused, errs, played: diffs, late, err: F[0].err() || F[1].err() };
};
(async () => {
  for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  const NEW = fs.readFileSync(path.join(DIR, "index.html"), "utf8"), br = await chromium.launch(), out = []; let k = 0;
  await Promise.all(Array.from({ length: PAR }, async () => { while (k < JOBS.length) {
    const job = Object.assign({ seed: 1, ante: 1, n: 6 }, JOBS[k++]), p = await br.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.setDefaultTimeout(0);
    await p.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
    for (const [u, b] of [["new", NEW], ["old", OLD], ["duel", PAGE]]) await p.route("**/" + u + ".html", (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: b }));
    await p.goto(`http://127.0.0.1:${PORT}/duel.html`); await p.waitForTimeout(2500);
    let r; try { r = await p.evaluate(run, { job, SEC, H: HARNESS }); } catch (e) { r = { fail: e.message.slice(0, 400) }; } out.push(Object.assign({ job }, r)); await p.close();
    const u = job.prize ? "% of the prizes /100" : "BB/100"; console.log(job.id.padEnd(30), r.fail || `${r.hands} hands | ${job.who} ${r.who.join(" ±")} | ${job.base} ${r.base.join(" ±")} | difference ${r.diff.join(" ±")} ${u}` + (r.played != null ? ` (played twice: ${r.played})` : "") + (r.late ? ` LATE ${r.late}` : "") + (r.split ? ` SPLIT ${r.split}` : "") + (r.refused ? ` refused ${r.refused}` : "") + (r.errs ? ` errors ${r.errs} ${r.err}` : "") + (errs.length ? " page error " + errs[0] : ""));
  } }));
  fs.writeFileSync(process.argv[5].replace(/\.json$/, ".out.json"), JSON.stringify(out)); await br.close(); process.exit(0);
})().catch((e) => { console.log("ERR", e.message); process.exit(1); });
