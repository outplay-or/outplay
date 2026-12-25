// The answers of a practice question stand in the order of a table (fold, check, call, bets by size, raises, all-in), so the place
// of a button never gives the best answer away. Usage: node tools/answer-order.js [repo dir]
const fs = require("fs"), path = require("path"), D = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const src = fs.readFileSync(path.join(D, "src/pro.js"), "utf8"), a = src.indexOf("const ACT_RANK = "), b = src.indexOf("\ntry {", a);
let bad = 0; const fail = (m) => { bad++; console.log("FAIL", m); };
if (a < 0 || b < 0) { fail("the order of the answers is missing in src/pro.js"); process.exit(1); }
const actSort = new Function(src.slice(a, b) + "; return actSort;")(), J = (f) => JSON.parse(fs.readFileSync(path.join(D, f), "utf8"));
const same = (got, want, m) => { if (got.join(" | ") !== want.join(" | ")) fail(`${m}: ${got.join(" | ")}`); };
const T = (l) => actSort(l.map((x, i) => ["k" + i, x])).map((o) => o[1]);
same(T(["אול-אין", "משלם", "פולד"]), ["פולד", "משלם", "אול-אין"], "facing a bet");
same(T(["אוברבט 125%", "הימור 66%", "צ׳ק"]), ["צ׳ק", "הימור 66%", "אוברבט 125%"], "bets by size");
same(T(["צ׳ק-רייז ל-3.5x", "פולד", "משלם"]), ["פולד", "משלם", "צ׳ק-רייז ל-3.5x"], "check-raise after call");
same(T(["משלם", "4-bet ל-20bb", "פולד"]), ["פולד", "משלם", "4-bet ל-20bb"], "4-bet last");
same(T(["20", "30", "10"]), ["10", "20", "30"], "numbers");
same(T(["כי הוא חזק", "פולד", "משלם"]), ["כי הוא חזק", "פולד", "משלם"], "a set with another kind of answer keeps its order");
// the hands of level 1 stand in index.html, levels 2-3 in content/hq-hands.json
const page = fs.readFileSync(path.join(D, "index.html"), "utf8"), i = page.indexOf("const HQ_HANDS=["), lv1 = new Function("return " + page.slice(page.indexOf("[", i), page.indexOf("\n];", i)) + "\n]")();
let n = 0, first = 0, was = 0;
for (const h of lv1.concat(J("content/hq-hands.json"))) for (const s of h.steps) { const r = actSort(s.opts, (o) => o[0]), top = Math.max(...s.opts.map((o) => o[1])); n++; if (r[0][1] === top) first++; if (s.opts[0][1] === top) was++; if (r === s.opts) fail(`${h.id}: an answer that the order does not know: ${s.opts.map((o) => o[0]).join(" | ")}`); }
if (first > n * 0.4) fail(`the best answer stands first in ${first} of ${n} questions`);
for (const h of J("content/pro-hands.json")) same(actSort(h.opts).map((o) => o[0]), h.opts.map((o) => o[0]), "a pro hand changed its order, " + h.id);
console.log(bad ? `FAIL: ${bad}` : `ALL OK (${n} questions, the best answer stands first in ${first}, in the source in ${was})`);
process.exit(bad ? 1 : 0);
