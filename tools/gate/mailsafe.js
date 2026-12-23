// A mail stays readable in every mail app: some apps drop a background that is set on a div, a span or a link and keep
// its light text, which then sits on white (seen on an iPhone, 23.12). So in a student mail:
// - it is a whole document marked dark (color-scheme), with the dark background on the body and on an outer table;
// - only table cells carry a background, each one also as bgcolor (the attribute every mail app keeps);
// - nothing is placed with CSS position (mail apps drop it).
// Returns the list of problems (empty = fine).
module.exports = function mailProblems(html) {
  const h = String(html || ""), out = [];
  if (!/^<!DOCTYPE html>/i.test(h.trim())) out.push("not a whole document");
  if (!/<meta name="color-scheme" content="dark">/.test(h)) out.push("no dark color-scheme");
  if (!/<body bgcolor="#060807"/.test(h)) out.push("the body has no dark bgcolor");
  if (!/<table[^>]*width="100%"[^>]*bgcolor="#060807"/.test(h)) out.push("no outer dark table");
  const tags = h.match(/<[a-z][a-z0-9]*\b[^>]*>/gi) || [];
  for (const t of tags) {
    const name = t.match(/^<([a-z0-9]+)/i)[1].toLowerCase(), st = (t.match(/style="([^"]*)"/) || [])[1] || "";
    const bg = (st.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i) || [])[1];
    if (/(?:^|;)\s*position\s*:/i.test(st)) out.push("CSS position in <" + name + ">");
    if (!bg) continue;
    if (!["table", "td", "th", "body"].includes(name)) { out.push("a background on <" + name + ">: " + t.slice(0, 90)); continue; }
    const attr = (t.match(/bgcolor="([^"]*)"/i) || [])[1];
    if (!attr || attr.toLowerCase() !== bg.trim().toLowerCase()) out.push("a background without the same bgcolor on <" + name + ">: " + t.slice(0, 90));
  }
  return out;
};
