// In a Hebrew line the next word stands to the left of the one before it. A piece marked left-to-right (an amount, a position)
// keeps its own order inside, but two such pieces with nothing Hebrew between them can melt into one run and swap places:
// "BTN: raises to 2.2 BB, SB: folds" was read as "BTN: raises to SB, 2.2 BB: folds". Run inside a page (page.evaluate).
// Returns the pairs that stand in the wrong order: [text before, text after, the line].
module.exports = function wrongOrder(root) {
  const R = root || document.body, out = [], W = document.createTreeWalker(R, NodeFilter.SHOW_TEXT), toks = [];
  const ltrOf = (e) => { for (; e && e !== document.documentElement; e = e.parentElement) if (getComputedStyle(e).direction === "ltr") { let t = e; while (t.parentElement && getComputedStyle(t.parentElement).direction === "ltr") t = t.parentElement; return t; } else return null; return null; };
  const blockOf = (e) => { while (e && /^inline/.test(getComputedStyle(e).display) && e.parentElement) e = e.parentElement; return e; };
  while (W.nextNode()) {
    const n = W.currentNode, el = n.parentElement; if (!el || !n.nodeValue.trim() || /^(SCRIPT|STYLE|TITLE|OPTION|TEXTAREA)$/.test(el.tagName)) continue;
    const cs = getComputedStyle(el); if (cs.display === "none" || cs.visibility === "hidden") continue;
    const L = ltrOf(el), B = blockOf(el); if (getComputedStyle(B).direction !== "rtl") continue;
    for (const m of n.nodeValue.matchAll(/[\u0590-\u05ff"'׳״]+|[A-Za-z0-9#$+\-][A-Za-z0-9.,%+\-/$#]*/g)) {
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); const q = r.getBoundingClientRect(); if (!q.width || !q.height) continue;
      toks.push({ t: m[0], L, B, l: q.left, r: q.right, y: q.top, b: q.bottom, he: /[\u0590-\u05ff]/.test(m[0]) });
    }
  }
  for (let i = 1; i < toks.length; i++) {
    const a = toks[i - 1], c = toks[i]; if (a.B !== c.B || (a.L && a.L === c.L) || (!a.L && !c.L && !a.he && !c.he)) continue; // inside one piece, or plain English words in a row
    if (Math.min(a.b, c.b) - Math.max(a.y, c.y) < Math.min(a.b - a.y, c.b - c.y) * .5) continue; // another line
    if (c.l >= a.r - 1) out.push([a.t, c.t, (a.B.innerText || "").replace(/\s+/g, " ").slice(0, 110)]);
  }
  return out;
};
