"use strict";
/* the coaching topics and their homework spots (content/homework.json).
   Each topic is taught at some levels (1 basics, 2 advanced, 3 top); a student gets the spots of their own level
   in a topic, or the nearest level the topic has. A level opens every topic taught at it:
   basics topics 1-3, advanced 1-6, top 1-8.
   The file holds no sources and no notes for the screen: a spot's "kind" stays on the server. */
const fs = require("fs"), path = require("path");
const FILE = path.join(__dirname, "content", "homework.json");
const CARDS = /^([2-9TJQKA][shdc])+$/;

function load() {
  let d = null;
  try { d = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { console.error("topics: content/homework.json not loaded:", e.message); }
  if (!d || typeof d !== "object") return { topics: [], spots: [], teaser: {} };
  const topics = (Array.isArray(d.topics) ? d.topics : []).filter((t) => t && Number.isInteger(t.id) && t.id >= 1 && t.id <= 20 && typeof t.title === "string" && t.title
    && Array.isArray(t.levels) && t.levels.length && t.levels.every((l) => l === 1 || l === 2 || l === 3)).sort((a, b) => a.id - b.id);
  const byId = new Map(topics.map((t) => [t.id, t])), ids = new Set();
  const spots = (Array.isArray(d.spots) ? d.spots : []).filter((s) => {
    const t = s && byId.get(s.topic);
    const ok = !!t && typeof s.id === "string" && /^[\w.-]{1,16}$/.test(s.id) && !ids.has(s.id) && t.levels.includes(s.lv)
      && typeof s.q === "string" && s.q.trim() && Array.isArray(s.opts) && s.opts.length >= 2 && s.opts.length <= 6 && s.opts.every((o) => typeof o === "string" && o.trim())
      && Number.isInteger(s.ans) && s.ans >= 0 && s.ans < s.opts.length && typeof s.why === "string" && s.why.trim()
      && (s.cards == null || (CARDS.test(s.cards) && (s.cards.length === 2 || s.cards.length === 4))) && (s.board == null || (CARDS.test(s.board) && s.board.length >= 6 && s.board.length <= 10));
    if (ok) ids.add(s.id); else console.error("topics: spot skipped:", s && s.id);
    return ok;
  });
  return { topics, spots, teaser: d.teaser && typeof d.teaser === "object" ? d.teaser : {} };
}

const T = load();
const byId = new Map(T.topics.map((t) => [t.id, t])), spotById = new Map(T.spots.map((s) => [s.id, s]));
const get = (id) => byId.get(+id) || null;
// the depth a student gets in a topic: their own level when the topic is taught at it, else the nearest level it has
function depth(tid, lv) {
  const t = get(tid); if (!t) return 0;
  const L = t.levels.slice().sort((a, b) => a - b), l = Math.max(1, Math.min(3, Math.round(+lv) || 1));
  return L.includes(l) ? l : l < L[0] ? L[0] : L[L.length - 1];
}
// the depths a student practises in an open topic, their own first: a top student has the advanced questions of the topic too
function depths(tid, lv) { const t = get(tid), d = depth(tid, lv); return !d ? [] : d === 3 && +lv === 3 && t.levels.includes(2) ? [3, 2] : [d]; }
const spotsOf = (tid, lv) => T.spots.filter((s) => s.topic === +tid && s.lv === +lv);
// the topics a level opens (every topic taught at that level)
const forLevel = (lv) => T.topics.filter((t) => t.levels.includes(+lv)).map((t) => t.id);
// signed up with the quiz only: one topic to try, at the quiz level
const teaserOf = (lv) => { const t = get(T.teaser[String(lv)]); return t ? t.id : T.topics.length ? T.topics[0].id : 0; };
// what a screen gets: no "kind", no topic or level fields it does not need
const spotOut = (s) => ({ id: s.id, q: s.q, opts: s.opts.slice(), ans: s.ans, why: s.why, cards: s.cards || null, board: s.board || null });
const topicOut = (t) => ({ id: t.id, title: t.title, sub: t.sub || "", task: t.task || "", kpi: t.kpi || "", ask: t.ask || "", levels: t.levels.slice().sort((a, b) => a - b) });

module.exports = { list: T.topics, spots: T.spots, get, spot: (id) => spotById.get(String(id)) || null, depth, depths, spotsOf, count: (tid, lv) => spotsOf(tid, lv).length, forLevel, teaserOf, spotOut, topicOut };
