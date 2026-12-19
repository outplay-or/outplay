"use strict";
/* Injects the OUTPLAY Pro module (src/pro.js + src/pro.css + encoded solver data)
   into index.html, between the OP-PRO markers. Idempotent: run it after every change.
     node tools/build-index.js                                                     */
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const D = JSON.parse(fs.readFileSync(path.join(__dirname, "solver-data.json"), "utf8"));
const N = D.classes.length;

// equity: upper triangle (i<j), one byte each (0..255)
const tri = [];
for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) tri.push(Math.round((D.equity[i * N + j] / 1000) * 255));
const eqB64 = Buffer.from(Uint8Array.from(tri)).toString("base64");

// thresholds: one char per hand, index into stacks (+1), 0 = never in range
const enc = (arr) => arr.map((v) => String.fromCharCode(48 + (v ? D.stacks.indexOf(v) + 1 : 0))).join("");
const push = {}, call = {};
for (const k of Object.keys(D.push)) push[k] = enc(D.push[k]);
for (const k of Object.keys(D.call)) call[k] = enc(D.call[k]);
const data = { v: D.version, built: D.built, classes: D.classes.join(","), stacks: D.stacks, eq: eqB64, push, call };

const js = fs.readFileSync(path.join(root, "src", "pro.js"), "utf8");
const css = fs.readFileSync(path.join(root, "src", "pro.css"), "utf8");
if (/<\/script/i.test(js)) throw new Error("src/pro.js must not contain a closing script tag");
const block = `<!--OP-PRO-START-->\n<style id="opProCss">\n${css}\n</style>\n<script id="opProData">window.OP_SOLVER_DATA=${JSON.stringify(data)};</script>\n<script id="opPro">\n${js}\n</script>\n<!--OP-PRO-END-->\n`;

const file = path.join(root, "index.html");
let html = fs.readFileSync(file, "utf8");
const s = html.indexOf("<!--OP-PRO-START-->"), e = html.indexOf("<!--OP-PRO-END-->");
if (s >= 0 && e > s) html = html.slice(0, s) + block + html.slice(e + "<!--OP-PRO-END-->\n".length);
else {
  const end = html.lastIndexOf("</body></html>");
  if (end < 0) throw new Error("closing body tag not found");
  html = html.slice(0, end) + block + html.slice(end);
}
fs.writeFileSync(file, html);
// level 2-3 lab modules: not in the page; the server serves them by tier from content/
for (const lv of [2, 3]) {
  const src = fs.readFileSync(path.join(root, "src", `gym-${lv}.js`), "utf8");
  fs.writeFileSync(path.join(root, "content", `gym-${lv}.js`), src);
}
console.log(`index.html updated: pro module ${(js.length / 1024).toFixed(0)}KB, data ${(JSON.stringify(data).length / 1024).toFixed(0)}KB, total ${(html.length / 1024).toFixed(0)}KB`);

// the new practice lab (/lab): shell + css + the engine blocks of src/pro.js (@engine:start .. @engine:end) + the app
{
  const re = /\/\* @engine:start[^\n]*\n([\s\S]*?)\n\/\* @engine:end \*\//g;
  let m, engine = "";
  while ((m = re.exec(js))) engine += m[1] + "\n";
  if (!engine) throw new Error("no @engine blocks in src/pro.js");
  const app = fs.readFileSync(path.join(root, "src", "lab", "app.js"), "utf8");
  const lcss = fs.readFileSync(path.join(root, "src", "lab", "lab.css"), "utf8");
  if (/<\/script/i.test(app + engine)) throw new Error("the lab code must not contain a closing script tag");
  const shell = fs.readFileSync(path.join(root, "src", "lab", "shell.html"), "utf8");
  const out = shell.replace("/*@CSS*/", () => lcss).replace("/*@DATA*/", () => JSON.stringify(data)).replace("/*@ENGINE*/", () => engine).replace("/*@APP*/", () => app);
  fs.writeFileSync(path.join(root, "lab.html"), out);
}
