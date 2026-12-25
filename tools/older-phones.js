// Older iPhones: a look-behind in a regular expression ((?<=...) or (?<!...)) stops every script around it on iOS before 16.4,
// so the whole page does not load there. None may stand in the code that a browser gets. Usage: node tools/older-phones.js [repo dir]
const fs = require("fs"), path = require("path"), D = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const ls = (d) => (fs.existsSync(path.join(D, d)) ? fs.readdirSync(path.join(D, d)).map((f) => path.join(d, f)) : []);
const files = ["index.html", "lab.html", ...ls("content"), ...ls("src"), ...ls("src/lab")].filter((f) => /\.(html|js)$/.test(f) && fs.existsSync(path.join(D, f)));
let bad = 0;
for (const f of files) fs.readFileSync(path.join(D, f), "utf8").split("\n").forEach((t, i) => { const k = t.search(/\(\?<[=!]/); if (k >= 0) { bad++; console.log(`FAIL ${f}:${i + 1}  ${t.slice(Math.max(0, k - 30), k + 60).trim()}`); } });
console.log(bad ? `FAIL: ${bad} look-behind patterns in the page code` : `ALL OK (${files.length} files, no look-behind patterns)`);
process.exit(bad ? 1 : 0);
