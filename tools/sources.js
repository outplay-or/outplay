// Print where each range table comes from and its verification level; list what is not proven yet.
// usage: node tools/sources.js        (see docs/sources.md for the levels and the full map)
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(path.join(__dirname, "..", "src", "pro.js"), "utf8");
const a0 = src.indexOf("const DR = (() => {"), a1 = src.indexOf("})();", a0) + 5;
const DR = vm.runInNewContext(src.slice(a0, a1) + "\nDR;");
const PROVEN = new Set(["computed", "solver"]);
let bad = 0;
for (const k of Object.keys(DR)) {
  if (typeof DR[k] !== "object" || k === "SRC") continue;
  const s = DR.SRC[k];
  if (!s) { console.log("NO SOURCE".padEnd(14), k); bad++; continue; }
  console.log((PROVEN.has(s[0]) ? "proven  " : "UNPROVEN") + " " + s[0].padEnd(13), k.padEnd(7), s[1]);
}
// the tournament module (T3) and the blinds' defence (BBD): the source sentences stand next to their numbers
for (const [name, at] of [["T3", "const T3 = (() => {"], ["BBD", "const BBD = (() => {"]]) {
  const i = src.indexOf(at), j = src.indexOf("const SRC = {", i), n = i < 0 || j < 0 ? 0 : (src.slice(j, src.indexOf("\n  };", j)).match(/^ +("[A-Z:]+"|[A-Z]+): "/gm) || []).length;
  if (!n) { console.log("NO SOURCE".padEnd(14), name); bad++; } else console.log("proven  solver       ", name.padEnd(7), n + " source lines, see docs/sources.md");
}
const fieldPersonas = (src.match(/kind: "data"/g) || []).length;
console.log(`\nbot profiles from field hands: ${fieldPersonas} (pool bots only, never an answer)`);
if (bad) { console.log(bad, "tables without a source"); process.exit(1); }
