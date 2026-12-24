// Language check for user-facing text. Usage: node tools/lang-check.js
// Fails (exit 1) on banned words; prints counts of soft words to review.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const FILES = ["index.html", "lab.html", "src/pro.js", "src/lab/app.js", "src/gym-2.js", "src/gym-3.js", "server.js", "lab.js", "booking.js", "admin-crm.js", "static-send.js", "content/pro-hands.json", "content/hq-hands.json", "content/homework.json"];
// translated words that players don't say (Or, 24.12: "סטאק", never "הון"): the board is "בורד", a leak "ליק", the live field "לייב" or "הפילד",
// a pot "פוט", value "ואליו", the donk bet "דונק", the main pot "מיין פוט", an exploit "אקספלויט"
const BANNED = ["קולים", "קולינג", "קורא", "קרא ל", "מתקפל", "דוחף", "דחף", "פוזיציה", "שתי זוגות", "גניבה", "גונב", "חוסם", "ערימה", "שלישיי", "נזר", "\u2014", "\u2013", "חשוב לציין", "באופן כללי",
  "דליפ", "השדה החי", "בשדה החי", "שחקנים חיים", "שחקן חי ", "על לוח", "על הלוח", "קלפי הלוח", "לוח רטוב", "לוח יבש", "בלוח 3", "ניצול נכון", "סטייה מנצלת", "סטיות מנצלות", "קלים לניצול",
  "הימור לתוך", "מהמר לתוך", "קופה ראשית", "קופה צדדית", "קופות צדדיות", "יחס סטאק", "ערך בשואודאון", "אגרוף העליון", "שליטה בקופה", "שולט בקופה", "זוג עליון", "קיקר עליון", "חלק מהאסטרטגיה",
  // Or, 24.12: "פולרייזד", "קאפד", "הדס-אפ" and "פלאש" (the hand and the draw; a card's suit is still "צבע")
  "מקוטב", "ראש בראש", "ראש-בראש", "הטווח שלו מוגבל", "הטווח מוגבל", "טווח מוגבל", "דרואו צבע", "דרואו לצבע", "דרואים לצבע",
  "הצבע נכנס", "הצבע לא נכנס", "אאוטים לצבע", "משלים צבע", "השלים צבע"];
// whole words only: "קול" (call) is "משלם" / "תשלום"; the word for sound in the recording screen is allowed
const BANNED_RE = [[/(^|[^\u05d0-\u05ea])[והלמבכ]{0,2}קול(?![\u05d0-\u05ea])/g, "קול"], [/(^|[^\u05d0-\u05ea])ש?ה?קול(?![\u05d0-\u05ea])/g, "קול"],
  // positions are written in English: "מה-BTN", "ב-BB" (Or, 23.12). "ביג סטאק" is a stack, not a seat.
  [/(^|[^\u05d0-\u05ea])[והמבלשכ]{0,3}(באטן|באטון)(?![\u05d0-\u05ea])/g, "BTN בעברית"], [/(^|[^\u05d0-\u05ea])[והמבלשכ]{1,3}ביג(?![\u05d0-\u05ea])(?! ?סטאק)/g, "BB בעברית"],
  [/(^|[^\u05d0-\u05ea])[והמבלשכ]{0,3}(קאטאוף|קטאוף|סמול בליינד|ביג בליינד)(?![\u05d0-\u05ea])/g, "עמדה בעברית"],
  // whole words, with a one- to three-letter prefix: "הון" and "ערימה" are "סטאק", "בועה" is "באבל", "רחוב" is a "שלב" of the hand,
  // "סיר" is "פוט", "לערך" is "לוואליו" ("בערך", about, is fine)
  [/(^|[^\u05d0-\u05ea])[והמבלשכ]{0,3}הון(?![\u05d0-\u05ea])/g, "הון (סטאק)"], [/(^|[^\u05d0-\u05ea])[והמבלכ]{0,3}(בועה|בועות|בועת)(?![\u05d0-\u05ea])/g, "בועה (באבל)"],
  [/(^|[^\u05d0-\u05ea])[והמבלשכ]{0,3}(רחוב|רחובות)(?![\u05d0-\u05ea])/g, "רחוב (שלב)"], [/(^|[^\u05d0-\u05ea])[ובל]?(סיר|סירים|סירי)(?![\u05d0-\u05ea])/g, "סיר (פוט)"],
  [/(^|[^\u05d0-\u05ea])ו?לערך(?![\u05d0-\u05ea])/g, "לערך (לוואליו)"],
  // a hand is "סוטד" or "אופסוט", not "A9 בצבע"
  [/[AKQJT0-9]{2,3} (בצבע|בלי צבע)(?! אחד)/g, "בצבע (סוטד / אופסוט)"],
  // one spelling across the platform: "ואליו", not "וליו", and "דרואו", not "דרו"
  [/(^|[^\u05d0-\u05ea])[והבלמכ]{0,3}וליו(?![\u05d0-\u05ea])/g, "וליו (ואליו)"], [/(^|[^\u05d0-\u05ea])[והבלמכ]{0,3}דרו(?![\u05d0-\u05ea])/g, "דרו (דרואו)"]];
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
