// usage: node tools/gate/library.js <repo> [port] [rounds of ten questions, 3]
// The practice library of the main page, as a player sees it on a phone: every exercise at every level, the hands screen and the table
// exercises. The words of every question, answer and summary stand in the order of reading (order.js; "3-bet" is not shown as "bet-3"),
// no text is broken, no name of a source stands on the screen, and the best answer is on the buttons and gets the best grade.
const cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
const { chromium } = require("playwright"), ORDER = require("./order.js").toString();
const DIR = path.resolve(process.argv[2] || "."), PORT = +(process.argv[3] || 8302), N = +(process.argv[4] || 3), B = "http://127.0.0.1:" + PORT;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "oplibr-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "acc.json") }), stdio: "ignore" });
process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
// runs in the page: the lines on one part of the screen that are wrong
function look(root) {
  const out = window.__order(root).filter((x) => /[\u0590-\u05ff]/.test(x[2])).map((x) => ["words in the wrong order: " + x[0] + ", " + x[1], x[2]]), t = root.innerText.replace(/\s+/g, " ");
  for (const [re, what] of [[/NaN|undefined|Infinity|\bnull\b|\[object/, "broken text"], [/GTO ?Wizard|GTO ?Preflop|poker\.?academy|Upswing|Poker ?Coaching|\bBBZ\b|Simple ?GTO|Run It Once|\bBlog\b|בלוג/i, "the name of a source"]]) { const at = t.search(re); if (at >= 0) out.push([what, t.slice(Math.max(0, at - 50), at + 60)]); }
  return out;
}
// ten questions of one exercise at one level, N times, and the summary after them
async function round([lv, m, N]) {
  const root = document.getElementById("gymRoot"), z = () => new Promise((r) => setTimeout(r, 0)), out = []; let n = 0; OPRO.gym.state.level = lv;
  for (let t = 0; t < N; t++) {
    OPRO.gym.start(m, 1000 + 77 * t + lv);
    for (let k = 0; k < 10; k++) {
      const go = document.getElementById("gymRangeGo"); if (go) { await z(); out.push(...window.__look(root)); n++; go.click(); await z(); out.push(...window.__look(document.getElementById("gymFb"))); OPRO.gym.next(); continue; } // painting a range
      const op = [...root.querySelectorAll(".gym-opt")]; if (!op.length) break; await z(); out.push(...window.__look(root)); n++;
      const right = OPRO.gym._right(), a = op.find((b) => b.dataset.k === right); if (!a) out.push(["the best answer is not on the buttons", m + " " + right]);
      const pick = a && k % 2 ? a : op[(k + t) % op.length]; pick.click(); await z(); const fb = document.getElementById("gymFb"); out.push(...window.__look(fb));
      const got = (fb.querySelector(".opb") || {}).textContent; if (pick === a && got !== "הכי טוב" && got !== "טוב") out.push(["the best answer gets another grade", m + ": " + got]);
      OPRO.gym.next();
    }
    await z(); out.push(...window.__look(root));
  }
  OPRO.gym.quit(); await z(); out.push(...window.__look(root)); return { n, out };
}
async function handsScreen() {
  libPane("hands"); const root = document.getElementById("hqRoot"), z = () => new Promise((r) => setTimeout(r, 0)), out = []; let n = 0; await z(); out.push(...window.__look(root));
  for (const h of hqAll()) {
    hqStart(h.id);
    for (let s = 0; s < h.steps.length; s++) { await z(); out.push(...window.__look(root)); root.querySelector(".hq-opts button").click(); await z(); out.push(...window.__look(root)); n++; hqNext(); }
    await z(); out.push(...window.__look(root));
  }
  libPane("table"); await z(); const T = document.getElementById("libPane_table"); out.push(...window.__look(T)); return { n, tables: T.querySelectorAll(".spotcard-desc").length, out };
}
(async () => {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(B + "/api/config")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
  const br = await chromium.launch(), errs = [], bad = new Map(); let n = 0; const count = {};
  const open = async () => { const p = await br.newPage({ viewport: { width: 390, height: 844 } }); p.on("pageerror", (e) => errs.push(e.message)); await p.route(/googleapis|accounts\.google/, (x) => x.abort()); await p.goto(B + "/"); await p.waitForFunction(() => window.OPRO && OPRO.gym && OPRO.gym._right, null, { timeout: 20000 }); await p.waitForTimeout(900); await p.evaluate(`window.__order=${ORDER};window.__look=${look}`); await p.evaluate(() => { switchTab("library"); libPane("gym"); }); return p; };
  const add = (w, xs) => xs.forEach((x) => { const k = w + "|" + x[0].replace(/\d+(\.\d+)?/g, "#").replace(/(order: ).*/, "$1") + "|" + x[1].replace(/\d+(\.\d+)?/g, "#").slice(0, 60), o = bad.get(k) || { w, x, n: 0 }; o.n++; bad.set(k, o); });
  const pages = await Promise.all([open(), open(), open()]), mods = ["push", "call", "icm", "mttp", "odds", "equity", "combo", "whybet", "bbdef", "vs3bet", "resteal", "real", "realp", "cash", "range", "pro"];
  const jobs = [1, 2, 3].flatMap((lv) => mods.map((m) => [lv, m])); let H = null;
  await Promise.all(pages.map(async (p, i) => { if (!i) { H = await p.evaluate(handsScreen); add("hands", H.out); await p.evaluate(() => libPane("gym")); } while (jobs.length) { const [lv, m] = jobs.shift(), r = await p.evaluate(round, [lv, m, N]); n += r.n; count[m] = (count[m] || 0) + r.n; add(m, r.out); } }));
  const none = mods.filter((m) => !count[m]); if (none.length) bad.set("none", { w: none.join(), x: ["no questions", ""], n: 1 });
  if (!H.n || !H.tables) bad.set("hands", { w: "hands screen", x: ["empty", ""], n: 1 }); if (errs.length) bad.set("err", { w: "page", x: ["errors", [...new Set(errs)].slice(0, 3).join(" | ")], n: errs.length });
  for (const o of bad.values()) console.log("FAIL", o.w + ":", o.x[0] + ",", o.n, "times |", o.x[1]);
  console.log(bad.size ? `FAIL (${bad.size})` : `ALL OK (${n} questions in ${mods.length} exercises, ${H.n} steps of the hands screen, ${H.tables} table exercises)`);
  await br.close(); srv.kill(); process.exit(bad.size ? 1 : 0);
})().catch((e) => { console.log("ERR", e.message); process.exit(1); });
