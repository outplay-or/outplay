// Language check for user-facing text. Usage: node tools/lang-check.js
// Fails (exit 1) on banned words; prints counts of soft words to review.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const FILES = ["index.html", "lab.html", "src/pro.js", "src/lab/app.js", "src/gym-2.js", "src/gym-3.js", "server.js", "lab.js", "booking.js", "content/pro-hands.json", "content/hq-hands.json", "content/homework.json"];
const BANNED = ["קולים", "קולינג", "קורא", "קרא ל", "מתקפל", "דוחף", "דחף", "פוזיציה", "שתי זוגות", "גניבה", "גונב", "חוסם", "ערימה", "שלישיי", "נזר", "\u2014", "\u2013", "חשוב לציין", "באופן כללי"];
// whole words only: "קול" (call) is "משלם" / "תשלום"; the word for sound in the recording screen is allowed
const BANNED_RE = [[/(^|[^\u05d0-\u05ea])[והלמבכ]{0,2}קול(?![\u05d0-\u05ea])/g, "קול"], [/(^|[^\u05d0-\u05ea])ש?ה?קול(?![\u05d0-\u05ea])/g, "קול"],
  // positions are written in English: "מה-BTN", "ב-BB" (Or, 23.12). "ביג סטאק" is a stack, not a seat.
  [/(^|[^\u05d0-\u05ea])[והמבלשכ]{0,3}(באטן|באטון)(?![\u05d0-\u05ea])/g, "BTN בעברית"], [/(^|[^\u05d0-\u05ea])[והמבלשכ]{1,3}ביג(?![\u05d0-\u05ea])(?! ?סטאק)/g, "BB בעברית"],
  [/(^|[^\u05d0-\u05ea])[והמבלשכ]{0,3}(קאטאוף|קטאוף|סמול בליינד|ביג בליינד)(?![\u05d0-\u05ea])/g, "עמדה בעברית"]];
const SOUND = /מיקרופון|הקלט|ACT_EN/;
const SOFT = ["אסטרטגיה מעורבת", "מאפשר", "ממקסם", "אופטימלי", "פוטנציאל", "בנוסף", "כלומר", "רצף"];
let bad = 0;
for (const f of FILES) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  const lines = fs.readFileSync(p, "utf8").split("\n");
  lines.forEach((l, i) => {
    if (!SOUND.test(l)) for (const [re, w] of BANNED_RE) for (const m of l.matchAll(re)) {
      bad++; console.log(`BANNED ${f}:${i + 1} "${w}" ... ${l.slice(Math.max(0, m.index - 30), m.index + 30).trim()}`);
    }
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
