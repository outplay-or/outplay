// In a Hebrew line the next word stands to the left of the one before it. A piece written left to right (an amount, a position)
// keeps its own order inside, but two such pieces with nothing Hebrew between them can melt into one run and swap places:
// "BTN: raises to 2.2 BB, SB: folds" was read as "BTN: raises to SB, 2.2 BB: folds". And a sentence that ends with a number
// has its period to the left of the number, not between the number and the word before it. Runs inside a page (page.evaluate).
// Returns the problems: [text before, text after, the line].
module.exports = function wrongOrder(root) {
  const R = root || document.body, out = [], W = document.createTreeWalker(R, NodeFilter.SHOW_TEXT), toks = [], rtl = (e) => getComputedStyle(e).direction === "rtl", seen = new Set();
  const ltrOf = (e) => { let t = null; for (; e && e !== document.documentElement && !rtl(e); e = e.parentElement) t = e; return t && e && e !== document.documentElement ? t : null; };
  const blockOf = (e) => { while (e && /^inline/.test(getComputedStyle(e).display) && e.parentElement) e = e.parentElement; return e; };
  const line = (B) => (B.innerText || "").replace(/\s+/g, " ").slice(0, 110);
  let gap = "", last = null;
  while (W.nextNode()) {
    const n = W.currentNode, el = n.parentElement; if (!el || !n.nodeValue.trim() || /^(SCRIPT|STYLE|TITLE|OPTION|TEXTAREA)$/.test(el.tagName)) { gap += n.nodeValue; continue; }
    const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden") continue;
    const L = ltrOf(el), B = blockOf(L ? L.parentElement : el); if (!rtl(B)) continue;
    if (L && !seen.has(L)) { seen.add(L); const t = L.textContent.replace(/[\u2066-\u2069\u200e\u200f]/g, "").trim(); if (/^inline/.test(getComputedStyle(L).display) && t.length < 40 && /[A-Za-z0-9%+][.,;:!?]$/.test(t) && /[\u0590-\u05ff]/.test(B.textContent) && L.getBoundingClientRect().width) out.push([t, "(its last sign)", line(B)]); }
    let at = 0;
    for (const m of n.nodeValue.matchAll(/[\u0590-\u05ff"'׳״]+|[A-Za-z0-9#$+\-](?:[A-Za-z0-9.,%+\-/$#:]*[A-Za-z0-9%+$#])?/g)) {
      gap += n.nodeValue.slice(at, m.index); at = m.index + m[0].length;
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, at); const q = r.getBoundingClientRect(); if (!q.width || !q.height) continue;
      const c = { t: m[0], L, B, l: q.left, r: q.right, y: q.top, b: q.bottom, he: /[\u0590-\u05ff]/.test(m[0]) }, a = last, g = gap; last = c; gap = "";
      if (!a || a.B !== B || (a.L && a.L === L)) continue;
      // two plain words with no mark: English in a row ("Pot Control") keeps its own order, unless a sentence or a list goes on between them
      if (!a.L && !L && !a.he && !c.he && !/[,.;:)]\s|\s[(·|]/.test(g)) continue;
      if (Math.min(a.b, c.b) - Math.max(a.y, c.y) < Math.min(a.b - a.y, c.b - c.y) * .5) continue; // another line
      if (c.l >= a.r - 1) out.push([a.t, c.t, line(B)]);
    }
    gap += n.nodeValue.slice(at);
  }
  return out;
};
