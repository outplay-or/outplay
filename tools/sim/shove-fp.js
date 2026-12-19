// usage: node tools/sim/shove-fp.js <players behind> <stack BB> [trials per hand] [rounds]  (BB ante, chip EV)
// The OCB table in src/pro.js (S.OCB) comes from this script: the share of the Nash table it keeps, mean of the last 4 of 8 rounds.
// a few rounds of best responses: callers call what beats the shove range at their price (an overcaller needs 3-way odds),
// then the shove range is every hand whose all-in beats folding against those callers (real dealing, multiway pots)
const { evShove } = require("./shove-mc.js"), S = require("./engines.js")().S;
const [behind, st, trials, rounds] = process.argv.slice(2).map(Number);
const blinds = S.blindsBehind(behind), own = behind === 1 ? 0.5 : 0, dead = 2.5;
let R = S.rangeOf((i) => S.inPush(1, behind, i, st)); const hist = [+(100 * S.rangePct(R)).toFixed(1)];
for (let it = 0; it < (rounds || 3); it++) {
  const eq = new Float64Array(S.N); for (let j = 0; j < S.N; j++) eq[j] = S.eqVs(j, R).eq;
  const call = blinds.map((cb) => { const need = (st - cb) / (2 * st + dead - own - cb); return S.rangeOf((j) => eq[j] >= need); });
  // overcall: three players in, about a third of a pot of 3 stacks; equity vs the shove range must be well above the heads-up price
  const over = blinds.map((cb) => { const need = Math.min(0.62, (st - cb) / (3 * st + dead - own - cb) + 0.22); return S.rangeOf((j) => eq[j] >= need); });
  const N = new Float32Array(S.N);
  for (let i = 0; i < S.N; i++) { const ev = evShove(S.classes[i], behind, st, trials || 3000, true, { call, over }); N[i] = ev > -own ? 1 : 0; }
  // fictitious play: the range the callers face is the average of all rounds so far
  for (let i = 0; i < S.N; i++) R[i] = (R[i] * (it + 1) + N[i]) / (it + 2);
  hist.push(+(100 * S.rangePct(N)).toFixed(1));
}
const list = S.classes.filter((k, i) => R[i] >= 0.5);
const avgPct = +(100 * S.rangePct(R)).toFixed(1), half = +(100 * S.rangePct(S.rangeOf((i) => R[i] >= 0.5))).toFixed(1);
console.log(JSON.stringify({ behind, st, model: +(100 * S.rangePct(S.rangeOf((i) => S.inPush(1, behind, i, st)))).toFixed(1), rounds: hist, avg: avgPct, half, final: list.join(" ") }));
