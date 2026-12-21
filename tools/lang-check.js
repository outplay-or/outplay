// Language check for user-facing text. Usage: node tools/lang-check.js
// Fails (exit 1) on banned words; prints counts of soft words to review.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const FILES = ["index.html", "lab.html", "src/pro.js", "src/lab/app.js", "server.js", "lab.js"];
const BANNED = ["קורא", "קרא ל", "מתקפל", "דוחף", "דחף", "פוזיציה", "שתי זוגות", "גניבה", "גונב", "חוסם", "ערימה", "\u2014", "\u2013", "חשוב לציין", "באופן כללי"];
const SOFT = ["אסטרטגיה מעורבת", "מאפשר", "ממקסם", "אופטימלי", "פוטנציאל", "בנוסף", "כלומר", "קול "];
let bad = 0;
for (const f of FILES) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  const lines = fs.readFileSync(p, "utf8").split("\n");
  lines.forEach((l, i) => {
    for (const w of BANNED) {
      let k = l.indexOf(w);
      while (k >= 0) {
        // skip words that are parts of longer allowed words (e.g. "קוראים" in code comments is still flagged on purpose)
        bad++;
        console.log(`BANNED ${f}:${i + 1} "${w}" ... ${l.slice(Math.max(0, k - 30), k + 30).trim()}`);
        k = l.indexOf(w, k + w.length);
      }
    }
  });
}
const soft = {};
for (const f of FILES) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  const t = fs.readFileSync(p, "utf8");
  for (const w of SOFT) soft[w] = (soft[w] || 0) + t.split(w).length - 1;
}
console.log("soft words (review):", JSON.stringify(soft));
console.log(bad ? `FAIL ${bad} banned` : "ALL OK");
process.exit(bad ? 1 : 0);
