// In a Hebrew line the next word stands to the left of the one before it. A piece written left to right (an amount, a position)
// keeps its own order inside, but two such pieces with nothing Hebrew between them can melt into one run and swap places:
// "BTN: raises to 2.2 BB, SB: folds" was read as "BTN: raises to SB, 2.2 BB: folds". And a sentence that ends with a number
// has its period to the left of the number, not between the number and the word before it. A card's suit stays next to its
// own rank. Runs inside a page (page.evaluate).
// Returns the problems: [text before, text after, the line].
module.exports = function wrongOrder(root) {
  const R = root || document.body, out = [], W = document.createTreeWalker(R, NodeFilter.SHOW_TEXT), toks = [], rtl = (e) => getComputedStyle(e).direction === "rtl", seen = new Set();
  const ltrOf = (e) => { let t = null; for (; e && e !== document.documentElement && !rtl(e); e = e.parentElement) t = e; return t && e && e !== document.documentElement ? t : null; };
  const blockOf = (e) => { while (e && /^inline/.test(getComputedStyle(e).display) && e.parentElement) e = e.parentElement; return e; };
  const line = (B) => (B.innerText || "").replace(/\s+/g, " ").slice(0, 110);
  let gap = "", last = null, iso = 0, isoN = 0; // iso: inside a piece between LRI and PDI marks, which is written left to right
  while (W.nextNode()) {
    const n = W.currentNode, el = n.parentElement; if (!el || !n.nodeValue.trim() || /^(SCRIPT|STYLE|TITLE|OPTION|TEXTAREA)$/.test(el.tagName)) { gap += n.nodeValue; continue; }
    const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden") continue;
    const L = ltrOf(el), B = blockOf(L ? L.parentElement : el); if (!rtl(B)) continue;
    if (L && !seen.has(L)) { seen.add(L); const t = L.textContent.replace(/[\u2066-\u2069\u200e\u200f]/g, "").trim(); if (/^inline/.test(getComputedStyle(L).display) && t.length < 40 && /[A-Za-z0-9%+][.,;:!?]$/.test(t) && /[\u0590-\u05ff]/.test(B.textContent) && L.getBoundingClientRect().width) out.push([t, "(its last sign)", line(B)]); }
    // signs that belong to the piece next to them: a suit stands to the right of its own rank ("A♠J♥" was read as the heart, A, the
    // spade, J), the plus of "QQ+" to the right of the hand, and the sign of "-0.5BB" to the left of the number
    for (const [re, what] of [[/([2-9TJQKA]|10)([♠♥♦♣])/g, "(its suit)"], [/([A-Za-z0-9])(\+)(?![A-Za-z0-9.])/g, "(its plus)"], [/(?<![^\s(\u2066\u200f])([+\-])(\d)/g, "(its sign)"]]) for (const m of n.nodeValue.matchAll(re)) {
      const box = (x, y) => { const r = document.createRange(); r.setStart(n, x); r.setEnd(n, y); return r.getBoundingClientRect(); }, k = m.index + m[1].length, a = box(k - 1, k), c = box(k, k + 1);
      if (a.width && c.width && Math.abs(a.top - c.top) < 6 && c.left < a.right - 1) out.push([m[0], what, line(B)]);
    }
    // "3-bet", "4-bet", "6-max": in a Hebrew line the number, the hyphen and the word are three pieces, and the screen shows "bet-3"
    for (const m of n.nodeValue.matchAll(/(?<![A-Za-z0-9])(\d+)-[A-Za-z]+/g)) {
      const box = (x, y) => { const r = document.createRange(); r.setStart(n, x); r.setEnd(n, y); return r.getBoundingClientRect(); }, a = box(m.index, m.index + 1), c = box(m.index + m[1].length + 1, m.index + m[1].length + 2);
      if (a.width && c.width && Math.abs(a.top - c.top) < 6 && c.left < a.left) out.push([m[0], "(shown backwards)", line(B)]);
    }
    let at = 0;
    for (const m of n.nodeValue.matchAll(/[\u0590-\u05ff"'׳״]+|[A-Za-z0-9#$+\-](?:[A-Za-z0-9.,%+\-/$#:]*[A-Za-z0-9%+$#])?/g)) {
      const before = n.nodeValue.slice(at, m.index); for (const ch of before) { if (ch === "\u2066") iso = ++isoN; else if (ch === "\u2069") iso = 0; }
      gap += before; at = m.index + m[0].length;
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, at); const q = r.getBoundingClientRect(); if (!q.width || !q.height) continue;
      const c = { t: m[0], L, B, iso, l: q.left, r: q.right, y: q.top, b: q.bottom, he: /[\u0590-\u05ff]/.test(m[0]) }, a = last, g = gap; last = c; gap = "";
      if (!a || a.B !== B || (a.L && a.L === L) || (a.iso && a.iso === iso)) continue;
      if (/^[+\-]$/.test(a.t) && !g.replace(/[\u2066-\u2069\u200e\u200f]/g, "")) continue; // the sign of the number after it
      // two plain words with no mark: English in a row ("Pot Control") keeps its own order, unless a sentence or a list goes on between them
      if (!a.L && !L && !a.he && !c.he && !/[,.;:)]\s|\s[(·|]/.test(g)) continue;
      if (Math.min(a.b, c.b) - Math.max(a.y, c.y) < Math.min(a.b - a.y, c.b - c.y) * .5) continue; // another line
      if (c.l >= a.r - 1) out.push([a.t, c.t, line(B)]);
    }
    const rest = n.nodeValue.slice(at); for (const ch of rest) { if (ch === "\u2066") iso = ++isoN; else if (ch === "\u2069") iso = 0; } gap += rest;
  }
  return out;
};
