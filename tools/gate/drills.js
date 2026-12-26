// usage: node tools/gate/drills.js <repo> [port] [questions per drill, 120]
// Every drill of the practice lab with random questions (the same ones on each run), and every hand of the two content drills:
// the table is one that can happen (no stack below zero, the pot is the bets plus the ante, no card twice, no price above what
// the player has), exactly the answers on the buttons can be right, the best one gets the best grade, and no text is broken.
// Every text is also drawn and its words read in the right order (order.js), and so are the homework (as the lab and the mail
// draw it) and the hands of the platform's own hands screen.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process"), os = require("os");
const { chromium } = require("playwright"), ORDER = require("./order.js").toString();
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8288), N = +(process.argv[4] || 120), B = "http://127.0.0.1:" + PORT;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opdrl-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
// a top-level student with everything open
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify({ g103: { user: "g103", name: "חן", google: "g103@x.com", avV: 0, created: 1, stats: { base: {}, sessions: {} }, tier: 3, subUntil: 0 } }));
const SECRET = "s3cret", x = `pl|g103|${Date.now() + 86400000}`, cookie = encodeURIComponent(x + "." + crypto.createHmac("sha256", SECRET).update(x).digest("base64url"));
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", SUBS_ON: "1", LAB_TEST: "1" }), stdio: "ignore" });
process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
// runs in the page: one drill, its questions and every answer to them
async function check([m, N]) {
  const { DRILLS, mulberry, GRADE_HE, content, S } = window.__D, D = DRILLS[m], r = mulberry(20261225), out = {};
  const add = (k, ex) => { (out[k] = out[k] || { n: 0, ex: [] }).n++; if (out[k].ex.length < 2) out[k].ex.push(ex); };
  const box = (h) => { const d = document.createElement("div"); d.innerHTML = String(h == null ? "" : h); return d; }, txt = (h) => box(h).textContent;
  const junk = /NaN|undefined|Infinity|null|\[object|--\d|-0BB|(^|[^\d.])-0%/;
  const list = D.content === "hq" ? content.hq.flatMap((h) => h.steps.map((s, i) => ({ h: h.id, s: i }))) : null;
  let n = 0, tables = 0; const H = new Set(), keep = (...a) => a.forEach((t) => t && H.add(String(t)));
  for (let q = 0; q < (list ? list.length : N); q++) {
    const p = list ? list[q] : D.gen(r), id = JSON.stringify(p).slice(0, 120); let Q;
    try { Q = D.build(p); } catch (e) { add("the question does not build: " + e.message.slice(0, 80), id); continue; }
    n++; const T = Q.T, twice = (a) => new Set(a).size !== a.length;
    if (T) {
      tables++; const me = T.seats[T.hero] || {}, bets = T.seats.reduce((a, s) => a + (s.bet || 0), 0), cards = (T.cards || []).concat(T.board || []);
      T.seats.forEach((s, i) => { if (s.st < -1e-6) add("a stack below zero", `${id} seat ${i}: ${s.st}`); else if (s.st != null && !(s.st >= -1e-6)) add("a stack that is not a number", id + " " + s.st); if (s.bet && !(s.bet > 0)) add("a bad bet", id); });
      if (!(T.pot > 0)) add("no pot", id); if (!T.board && Math.abs(T.pot - bets) > 1.01) add("the pot is not the bets plus the ante", `${id} pot ${T.pot} bets ${bets}`);
      if (cards.length !== (T.board ? 7 : 2) || twice(cards)) add("a missing card, or one card twice", id + " " + cards.join(" "));
      Q.opts.forEach((o) => { const v = parseFloat(txt(o[2]).replace(/[^\d.]/g, "")), has = me.st + (o[0] === "call" ? 0 : me.bet || 0); if (o[2] && (o[0] === "call" || o[0] === "raise") && v > has + 1e-6) add(`a ${o[0]} for more than the player has`, `${id} ${v} of ${has}`); });
      if (T.board && Math.max(...T.seats.map((s, i) => (i === T.hero ? 0 : s.bet || 0))) > me.st + 1e-6) add("a bet above the player's stack, priced in full", id);
    } else if (Q.view) { const c = [...box(Q.view).querySelectorAll(".cd")].map((e) => e.className + e.textContent); if (list && (!c.length || twice(c))) add("a missing card, or one card twice", id + " " + c.length); }
    keep(Q.q, Q.sub, ...(Q.tags || []), ...Q.opts.map((o) => o[1]), T ? "" : Q.view);
    [Q.q, Q.sub, ...(Q.tags || []), ...Q.opts.map((o) => o[1] + " " + (o[2] || ""))].forEach((t) => { if (junk.test(txt(t))) add("broken text in the question", txt(t).slice(0, 90)); });
    const keys = Q.opts.map((o) => o[0]), names = Q.opts.map((o) => txt(o[1]));
    if (twice(keys) || twice(names)) add("two answers alike", id + " " + names.join(" | "));
    let best = 0;
    if (m === "paint") { // nothing painted is not a good answer; painting what the answer shows as missing or mixed is
      const a = Q.answer("done"), cells = [...box(a.det).querySelectorAll(".grid13 > div")], want = cells.filter((c) => /\b(miss|mx)\b/.test(c.className)).map((c) => S.idxOf[c.textContent]);
      if (cells.length !== 169) add("the painted grid is not 169 hands", id + " " + cells.length); if (a.grade === "best" || a.grade === "good") add("an empty painting gets a good grade", id);
      window.__D.paint(want); const b = Q.answer("done"); keep(a.why, a.det, b.why, b.det); if (b.grade !== "best" && b.grade !== "good") add("the full range does not get a good grade", `${id} ${b.grade}`); [a.why, a.det, b.why, b.det].forEach((t) => { if (junk.test(txt(t))) add("broken text in the explanation", id); }); continue;
    }
    for (const k of keys) {
      let R; try { R = Q.answer(k); } catch (e) { add("the answer does not build: " + e.message.slice(0, 80), id); continue; }
      if (!GRADE_HE[R.grade]) add("no such grade", id + " " + R.grade); if (R.grade === "best") best++;
      if (!keys.includes(R.right)) add("the best answer is not on the buttons", `${id} ${R.right}`); else if (k === R.right && R.grade !== "best") add("the best answer does not get the best grade", id + " " + R.grade);
      if (R.loss && !(R.loss > 0)) add("a bad loss", id + " " + R.loss); if (!txt(R.why).trim()) add("no explanation", id);
      keep(R.why, R.det, R.rightTxt, R.src);
      [R.why, R.det, R.rightTxt, R.src].forEach((t) => { const x = txt(t), at = x.search(junk); if (at >= 0) add("broken text in the explanation", id + ": " + x.slice(Math.max(0, at - 40), at + 40)); });
    }
    if (best !== 1 && !(m === "hq" && best === 2)) add("not exactly one best answer", `${id} ${best}`); // "hand by hand" has mixed spots where two answers are right
  }
  // the texts drawn on a phone's width, the same sentence with other numbers once
  const D2 = document.createElement("div"), all = [...new Map([...H].map((t) => [t.replace(/\d+(\.\d+)?/g, "#"), t])).values()]; D2.style.cssText = "position:absolute;top:0;right:0;width:360px;direction:rtl"; document.body.appendChild(D2);
  for (let i = 0; i < all.length; i += 60) { D2.innerHTML = all.slice(i, i + 60).map((t) => `<div>${t}</div>`).join(""); await new Promise((r) => setTimeout(r, 0)); /* the page's own watcher (WATCH) sees the new text first */ window.__order(D2).forEach((x) => add("words in the wrong order", x.join(" | "))); } D2.remove();
  return { n, tables, texts: all.length, out };
}
// the homework as the lab and the mail draw it, and the hands as the platform's own screen draws them: with the code that draws them
function writtenTexts() {
  const rf = (f) => fs.readFileSync(path.join(DIR, f), "utf8"), lab = rf("src/lab/app.js"), srv = rf("server.js"), esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"), fn = (src, name, arg, val) => new Function(arg || "_", src + `; return ${name};`)(val);
  const rd = fn(lab.match(/^const rd = .*$/m)[0], "rd"), tqMath = fn(lab.match(/^const tqMath = .*$/m)[0], "tqMath"), a = srv.indexOf("const ltrRuns = "), hwText = fn(srv.slice(a, srv.indexOf("// one key hand in words", a)), "hwText", "escH", esc), rdTxt = fn(rf("src/pro.js").match(/^const rdTxt = .*$/m)[0], "rdTxt");
  const texts = (o, out = new Set()) => { if (typeof o === "string") { if (/[A-Za-z0-9♠♥♦♣]/.test(o)) out.add(o); } else if (o && typeof o === "object") Object.values(o).forEach((x) => texts(x, out)); return out; };
  const hw = JSON.parse(rf("content/homework.json")), W = [...texts([hw.topics, hw.spots])], own = rf("index.html").match(/const HQ_HANDS=\[[^\n]*\n([\s\S]*?)\n\];/)[1].split("\n").map((l) => { try { return JSON.parse(l.replace(/,\s*$/, "")); } catch { return null; } }).filter(Boolean);
  const hands = [...texts(JSON.parse(rf("content/hq-hands.json")).concat(own).map((h) => [h.setup, h.t, h.lesson, h.live, h.steps.map((s) => [s.q, s.opts.map((o) => [o[0], o[2]])])]))];
  // the watcher that every page of the platform runs over its texts (a mail has none)
  const watch = rf("index.html").match(/<script>\/\* keep "מה-BB"[^\n]*<\/script>/)[0];
  return [["homework in the lab", W.map((t) => tqMath(rd(esc(t)))), watch], ["homework in the mail", W.map(hwText), ""], ["hands on the platform", hands.map(rdTxt), watch]];
}
(async () => {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + "/api/config")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
  const br = await chromium.launch(), ctx = await br.newContext(); await ctx.addCookies([{ name: "op_access", value: cookie, url: B }]);
  // the page as the server sends it, with its drills open to this check
  await ctx.route("**/lab", async (rt) => { const r = await rt.fetch(), t = await r.text(), k = t.lastIndexOf("})();"); await rt.fulfill({ response: r, body: t.slice(0, k) + "window.__D={DRILLS,mulberry,loadContent,GRADE_HE,S,paint:(a)=>{PAINT=new Set(a);}};\n" + t.slice(k) }); });
  const open = async () => { const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message)); await p.goto(B + "/lab"); await p.waitForFunction(() => window.__D, null, { timeout: 20000 }); await p.evaluate(async () => { window.__D.content = await window.__D.loadContent(); }); await p.evaluate("window.__order = " + ORDER); return p; };
  const errs = [], pages = [await open(), await open()], mods = await pages[0].evaluate(() => Object.keys(window.__D.DRILLS).filter((m) => !/^tq/.test(m) && m !== "prohand")); // the topics are the topic step's; "prohand" is not offered to anyone
  let bad = 0, total = 0, tables = 0; const left = mods.slice(), rows = {};
  await Promise.all(pages.map(async (p) => { while (left.length) { const m = left.shift(); rows[m] = await p.evaluate(check, [m, N]); } }));
  for (const m of mods) { const r = rows[m], ks = Object.keys(r.out); total += r.n; tables += r.tables; if (!r.n) { bad++; console.log("FAIL", m + ": no questions"); } console.log(ks.length ? "FAIL" : "ok  ", `${m}: ${r.n} questions, ${r.tables} tables, ${r.texts} texts`); ks.forEach((k) => { bad++; console.log(`FAIL   ${m}: ${k}, ${r.out[k].n} times, e.g. ${r.out[k].ex.join("  ||  ")}`); }); }
  const w = await br.newPage({ viewport: { width: 700, height: 900 } });
  for (const [name, list, watch] of writtenTexts()) { await w.setContent(`<body dir="rtl" style="font:16px Heebo,Arial">${list.map((t) => `<p>${t}</p>`).join("")}${watch}</body>`); const r = await w.evaluate("(" + ORDER + ")()"); if (r.length || list.length < 100) bad++; console.log(r.length || list.length < 100 ? "FAIL" : "ok  ", `${name}: ${list.length} texts, words in the wrong order ${r.length}`, r.length ? JSON.stringify(r.slice(0, 3)) : ""); }
  if (errs.length) { bad++; console.log("FAIL page errors:", [...new Set(errs)].slice(0, 4).join(" | ")); }
  await br.close(); console.log(bad ? `FAIL (${bad})` : `ALL OK (${mods.length} drills, ${total} questions, ${tables} tables)`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error("ERR", e); process.exit(1); });
