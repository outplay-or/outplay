// load the lab engines (src/pro.js @engine blocks + solver data) into node; returns the global scope
const fs = require("fs"), vm = require("vm"), path = require("path");
module.exports = function load() {
  const js = fs.readFileSync(path.join(__dirname, "../../src/pro.js"), "utf8"), re = /\/\* @engine:start[^\n]*\n([\s\S]*?)\n\/\* @engine:end \*\//g;
  let m, eng = ""; while ((m = re.exec(js))) eng += m[1] + "\n";
  const html = fs.readFileSync(path.join(__dirname, "../../lab.html"), "utf8");
  const a = html.indexOf("window.OP_SOLVER_DATA=") + "window.OP_SOLVER_DATA=".length, b = html.indexOf(";</script>", a);
  const ctx = { console, atob, Float32Array, Uint8Array, OPRO: {}, window: { OP_SOLVER_DATA: JSON.parse(html.slice(a, b)) } };
  vm.createContext(ctx);
  vm.runInContext(eng + "\nthis.S=S;this.DR=DR;this.LIVE=LIVE;this.RS=RS;this.BBD=BBD;this.RK=RK;", ctx);
  return ctx;
};
