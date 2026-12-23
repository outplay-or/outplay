// The hand analyzer and ClubGG: the file ClubGG's PokerCraft gives (GG's layout with ClubGG's own changes: NLH, tour_ and
// ring_ hand numbers, a table with no name, "Seat #0 is the button", seats listed from the last one down, a raise line
// without the word "raises", Hebrew names and tournament names with direction marks), the PokerStars layout that tracking
// tools write for ClubGG ("ClubGG Hand #", a CGG table, the yuan sign, the rake on the street lines), the hands that are
// skipped (a bomb pot, Omaha, a big blind all-in on the ante), Hebrew Windows text and UTF-16 files, zip files as
// PokerCraft downloads them, the old importer in the library, and the texts that say where the hands come from.
// Part of the quality gate (tools/gate/run.sh). usage: node tools/gate/hhclub.js [repo dir] [port]
// Starts its own server on its own port with a temporary data file; never point it at the live site.
// Every hand here is made up: made-up names, hand numbers and tournaments, written the way ClubGG's files look.
const cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os"), zlib = require("zlib");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || path.join(__dirname, "..", "..")), PORT = +process.argv[3] || 8276;
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "op-gate-")); fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const srv = cp.spawn("node", ["./server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, DATA_FILE: path.join(RUN, "acc.json") }), stdio: "ignore" });
// (the page joins "מ-" to the next word with an invisible sign: the texts are compared without it)
let fails = 0; const ok = (c, m, info) => { if (!c) { fails++; console.log("FAIL", m, info || ""); } else console.log("ok  ", m, info || ""); };

const RLM = "\u200F", RLE = "\u202B", PDF = "\u202C", HEB = "תותית", HEB2 = "שקדון"; // made-up nicknames
const dealt = (names, hero, cards) => names.map((n) => (n === hero ? `Dealt to ${n} [${cards}]` : `Dealt to ${n} `)).join("\n");
const ante = (names, a) => names.map((n) => `${n}: posts the ante ${a}`).join("\n");

// 1. PokerCraft, tournament: a Hebrew tournament name inside direction marks, NLH twice, a table with no name, the seats from
//    the last one down, a Hebrew nickname with a direction mark on some lines only. Hero UTG opens 7-2 offsuit at 20BB: a mistake
const N1 = ["Pelko", HEB, "Sumla", "Ravid", "Quist", "Hero"];
const k1 = `Poker Hand #tour_71000001: Tournament #7100001, ${RLE}ברעה עיבג${PDF} NLH NLH No Limit - Level12(400/800) - 2026/12/01 20:01:00
Table '' 6-max Seat #4 is the button
Seat 6: Pelko (16,000 in chips)
Seat 5: ${RLM}${HEB} (16,000 in chips)
Seat 4: Sumla (16,000 in chips)
Seat 3: Ravid (16,000 in chips)
Seat 2: Quist (16,000 in chips)
Seat 1: Hero (16,000 in chips)
${ante(N1, 100).replace(HEB, RLM + HEB)}
${RLM}${HEB}: posts small blind 400
Pelko: posts big blind 800
*** HOLE CARDS ***
${dealt(N1, "Hero", "7h 2c")}
Hero: raises 800 to 1,600
Quist: folds
Ravid: folds
Sumla: folds
${HEB}: folds
Pelko: folds
Uncalled bet (800) returned to Hero
*** SHOWDOWN ***
Hero collected 2,600 from pot
*** SUMMARY ***
Total pot 2,600
Seat 1: Herowon (2,600)
Seat 4: Sumla(button) folded before Flop
Seat 5: ${HEB}(small blind) folded before Flop
Seat 6: Pelko(big blind) folded before Flop`;
// 2. PokerCraft, cash: ring_, "Seat #0 is the button". Hero in the BB folds 7-2 offsuit to the UTG open: right
const N2 = ["Zorvan", "Pelko", "Quist", "Ravid", "Hero", "Sumla"];
const k2 = `Poker Hand #ring_72000001: NLH No Limit ($0.25/$0.5) - 2026/12/01 22:00:00
Table 'NLH 0.25/0.5' 6-max Seat #0 is the button
Seat 1: Zorvan ($50 in chips)
Seat 2: Pelko ($61.25 in chips)
Seat 3: Quist ($50 in chips)
Seat 4: Ravid ($48.5 in chips)
Seat 5: Hero ($50 in chips)
Seat 6: Sumla ($50 in chips)
Ravid: posts small blind $0.25
Hero: posts big blind $0.5
*** HOLE CARDS ***
${dealt(N2, "Hero", "7d 2s")}
Sumla: raises $0.75 to $1.25
Zorvan: folds
Pelko: folds
Quist: folds
Ravid: folds
Hero: folds
Uncalled bet ($0.75) returned to Sumla
*** SHOWDOWN ***
Sumla collected $1.25 from pot
*** SUMMARY ***
Total pot $1.25
Seat 4: Ravid(small blind) folded before Flop
Seat 5: Hero(big blind) folded before Flop
Seat 6: Sumlawon ($1.25)`;
// 3. PokerCraft, tournament: the SB's all-in written without "raises". Hero in the BB pays with aces: right
const N3 = ["Zorvan", "Pelko", "Quist", "Ravid", "Sumla", "Hero"];
const k3 = `Poker Hand #tour_71000003: Tournament #7100001, NLH No Limit - Level12(400/800) - 2026/12/01 20:03:00
Table '' 6-max Seat #4 is the button
${N3.map((n, i) => `Seat ${i + 1}: ${n} (12,000 in chips)`).join("\n")}
${ante(N3, 100)}
Sumla: posts small blind 400
Hero: posts big blind 800
*** HOLE CARDS ***
${dealt(N3, "Hero", "As Ad")}
Zorvan: folds
Pelko: folds
Quist: folds
Ravid: folds
Sumla: 11,100 to 11,900 and is all-in
Hero: calls 11,100 and is all-in
Sumla: shows [Kc Qd]
Hero: shows [As Ad]
*** FLOP *** [Kd 7s 2c]
*** TURN *** [Kd 7s 2c] [5h]
*** RIVER *** [Kd 7s 2c 5h] [9d]
*** SHOWDOWN ***
Hero collected 24,400 from pot
*** SUMMARY ***
Total pot 24,400
Board [Kd 7s 2c 5h 9d]
Seat 5: Sumla(small blind) showed [Kc Qd] and lost
Seat 6: Hero(big blind) showed [As Ad] and won (24,400)`;
// 4. A tracking tool's layout: "ClubGG Hand #", the ante inside the level. Folded to Hero in the SB, A-K offsuit all-in at 10BB: right
const N4 = ["Zorvan", "Pelko", "Hero", "Quist", "Ravid", "Sumla", "Tobru", "Ulmer"];
const k4 = `ClubGG Hand #73000001:  Tournament #7300001, Hold'em No Limit - Level (500/1000 - Ante 125) - 2026/12/01 21:00:00 UTC
Table 'CGG_7300001 1' 8-max Seat #2 is the button
${N4.map((n, i) => `Seat ${i + 1}: ${n} (10000 in chips)`).join("\n")}
${ante(N4, 125)}
Hero: posts small blind 500
Quist: posts big blind 1000
*** HOLE CARDS ***
Dealt to Hero [Ac Kd]
Ravid: folds
Sumla: folds
Tobru: folds
Ulmer: folds
Zorvan: folds
Pelko: folds
Hero: raises 8875 to 9875 and is all-in
Quist: folds
Uncalled bet (8875) returned to Hero
Hero collected 3000 from pot
*** SUMMARY ***
Total pot 3000 | Rake 0
Seat 2: Pelko (button) folded before Flop (didn't bet)
Seat 3: Hero (small blind) collected (3000)
Seat 4: Quist (big blind) folded before Flop
Hand ended at 2026/12/01 21:01:10`;
// 5. A tracking tool's layout, cash in yuan, the rake on the street line. Hero on the BTN opens A-K suited and bets the flop
const k5 = `ClubGG Hand #73000002:  Hold'em No Limit (¥0.25/¥0.5 CNY) - 2026/12/01 23:00:00 UTC
Table 'ClubId:900100,Table:CGG_9001001' 6-max Seat #4 is the button
Seat 1: Aldren (¥50 in chips)
Seat 2: Bexley (¥50 in chips)
Seat 3: Corvin (¥50 in chips)
Seat 4: Hero (¥50 in chips)
Seat 5: Dunmar (¥50 in chips)
Seat 6: Elstow (¥50 in chips)
Dunmar: posts small blind ¥0.25
Elstow: posts big blind ¥0.5
*** HOLE CARDS ***
Dealt to Hero [Ah Kh]
Aldren: folds
Bexley: folds
Corvin: folds
Hero: raises ¥0.75 to ¥1.25
Dunmar: folds
Elstow: calls ¥0.75
*** FLOP *** [Kd 7s 2c] {Rake: ¥0.1}
Elstow: checks
Hero: bets ¥1.5
Elstow: folds
Uncalled bet (¥1.5) returned to Hero
Hero collected ¥2.65 from pot
*** SUMMARY ***
Total pot ¥2.75 | Rake ¥0.1
Board [Kd 7s 2c]
Seat 4: Hero (button) collected (¥2.65)
Hand ended at 2026/12/01 23:01:00`;
// 6. A tracking tool that writes "PokerStars Hand #" with a CGG table. Hero in the CO folds 7-2 offsuit first in: right
const k6 = `PokerStars Hand #74000001:  Hold'em No Limit ($0.5/$1 USD) - 2026/12/01 23:30:00 ET
Table 'ClubId:900100,Table:CGG_9001002' 6-max Seat #1 is the button
Seat 1: Aldren ($100 in chips)
Seat 2: Bexley ($100 in chips)
Seat 3: Corvin ($100 in chips)
Seat 4: Dunmar ($100 in chips)
Seat 5: Elstow ($100 in chips)
Seat 6: Hero ($100 in chips)
Bexley: posts small blind $0.5
Corvin: posts big blind $1
*** HOLE CARDS ***
Dealt to Hero [7c 2d]
Dunmar: folds
Elstow: folds
Hero: folds
Aldren: folds
Bexley: folds
Uncalled bet ($0.5) returned to Corvin
Corvin collected $1 from pot
*** SUMMARY ***
Total pot $1 | Rake $0`;
// skipped: a bomb pot, Omaha from PokerCraft, and a big blind all-in on the ante (PokerCraft writes no big blind then)
const s1 = `ClubGG Hand #73000009:  Bomb Pot Hold'em No Limit (¥2.50/¥5 - Ante ¥25 CNY) - 2026/12/01 23:40:00 UTC
Table 'ClubId:900100,Table:CGG_9001003' 6-max Seat #1 is the button
Seat 1: Aldren (¥500 in chips)
Seat 2: Hero (¥500 in chips)
Seat 3: Corvin (¥500 in chips)
Aldren: posts the ante ¥25
Hero: posts the ante ¥25
Corvin: posts the ante ¥25
*** HOLE CARDS ***
Dealt to Hero [Qs Js]
*** FLOP *** [5s 6s Th]
Hero: checks
Corvin: checks
Aldren: checks
*** SUMMARY ***`;
const s2 = `Poker Hand #ring_72000009: PLO Pot Limit ($5/$10) - 2026/12/01 22:30:00
Table 'Table 1' 6-max Seat #4 is the button
Seat 1: Hero ($900 in chips)
Seat 4: Zorvan ($2,400 in chips)
Zorvan: posts small blind $5
Hero: posts big blind $10
*** HOLE CARDS ***
Dealt to Hero [Td Qc 5c Th]
Dealt to Zorvan 
Zorvan: folds
*** SHOWDOWN ***
Hero collected $15 from pot
*** SUMMARY ***`;
const s3 = `Poker Hand #tour_71000009: Tournament #7100001, NLH No Limit - Level12(400/800) - 2026/12/01 20:09:00
Table '' 3-max Seat #1 is the button
Seat 1: Hero (14,000 in chips)
Seat 2: Zorvan (9,000 in chips)
Seat 3: Pelko (100 in chips)
Hero: posts the ante 100
Zorvan: posts the ante 100
Pelko: posts the ante 100
Zorvan: posts small blind 400
*** HOLE CARDS ***
Dealt to Hero [Ks Kd]
Hero: raises 1,200 to 2,000
Zorvan: folds
*** SUMMARY ***`;
const ALL = [k1, k2, k3, k4, k5, k6, s1, s2, s3].join("\n\n\n");

// files: Hebrew Windows text (two Hebrew nicknames of the same length: read as UTF-8 they would turn into the same
// unreadable name), UTF-16 with its mark, and a zip as PokerCraft downloads it (packed and stored files, Mac junk, a PDF)
const cp1255 = (s) => Buffer.from([...s].map((ch) => { const c = ch.codePointAt(0); if (c < 0x80) return c; if (c >= 0x5d0 && c <= 0x5ea) return 0xe0 + (c - 0x5d0); throw new Error("cp1255 " + c); }));
const k6heb = k6.replace("74000001", "74000002").replace(/Aldren/g, HEB).replace(/Bexley/g, HEB2);
const zipOf = (entries) => {
  const parts = [], cds = []; let off = 0;
  for (const e of entries) {
    const nm = Buffer.from(e.name, "utf8"), raw = e.data, comp = e.store ? raw : zlib.deflateRawSync(raw), crc = zlib.crc32(raw) >>> 0, meth = e.store ? 0 : 8;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(meth, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(meth, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nm, comp); cds.push(ch, nm); off += 30 + nm.length + comp.length;
  }
  const cd = Buffer.concat(cds), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
};
const ZIP = zipOf([
  { name: "GG20261201-2000 - .txt", data: Buffer.from("\uFEFF" + [k1, k3].join("\n\n\n") + "\n", "utf8") },
  { name: "ring/GG20261201-2200 - NLH 0.25-0.5.txt", data: Buffer.from(k2 + "\n", "utf8"), store: true },
  { name: "__MACOSX/ring/._GG20261201-2200 - NLH 0.25-0.5.txt", data: Buffer.from("Poker Hand #tour_1: junk", "utf8") },
  { name: "summary.pdf", data: Buffer.from("%PDF-1.4 not a hand", "utf8") },
]);
const MARKS = ["Pelko", "Sumla", "tour_71000001", "ring_72000001", HEB, "Dealt to"];

(async () => {
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${PORT}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
    const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage(), errs = [], reqs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    ctx.on("request", (r) => reqs.push({ url: r.url(), body: r.postData() || "" }));
    await p.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
    await p.goto(`http://127.0.0.1:${PORT}/`); await p.waitForTimeout(900);

    // reading every format
    const P = await p.evaluate((t) => {
      const r = OPRO.hh.parse(t);
      return { total: r.total, skip: r.skip, h: r.hands.map((x) => ({ g: x.game, n: x.seats.length, bb: x.bb, sb: x.sb, ante: x.ante, btn: x.btn, hero: x.hero, cards: x.cards.join(" "), names: x.seats.map((s) => s.name), acts: x.acts.map((a) => [a.name, a.t, a.to, a.allin]), board: x.board.length })) };
    }, ALL);
    const H = P.h;
    ok(P.total === 9 && H.length === 6, "reads all 9 ClubGG hands, 6 to analyze", JSON.stringify({ total: P.total, n: H.length }));
    ok(P.skip.bomb === 1 && P.skip.game === 1 && P.skip.blinds === 1 && Object.keys(P.skip).length === 3, "skips a bomb pot, Omaha and a big blind all-in on the ante, each with its reason", JSON.stringify(P.skip));
    ok(H[0] && H[0].g === "mtt" && H[0].n === 6 && H[0].bb === 800 && H[0].sb === 400 && H[0].ante === 600 && H[0].cards === "7h 2c", "PokerCraft tournament: NLH read as hold'em, blinds from the level, every ante", JSON.stringify(H[0]));
    ok(H[0] && H[0].names.includes(HEB) && !H[0].names.some((n) => /[\u200B-\u200F\u202A-\u202E]/.test(n)), "a Hebrew nickname is the same name on every line, without the direction marks", JSON.stringify(H[0] && H[0].names));
    ok(H[1] && H[1].g === "cash" && H[1].bb === 50 && H[1].sb === 25 && H[1].btn === 0 && H[1].n === 6, "PokerCraft cash: ring_, cents, the button written as seat 0", JSON.stringify(H[1]));
    ok(H[2] && H[2].acts.some((a) => a[0] === "Sumla" && a[1] === "raise" && a[2] === 11900 && a[3]), "a raise written without \"raises\" is read as the raise", JSON.stringify(H[2] && H[2].acts));
    ok(H[3] && H[3].g === "mtt" && H[3].bb === 1000 && H[3].sb === 500 && H[3].ante === 1000 && H[3].n === 8, "ClubGG Hand: the blinds inside \"Level (500/1000 - Ante 125)\", 8 antes", JSON.stringify(H[3]));
    ok(H[4] && H[4].g === "cash" && H[4].bb === 50 && H[4].sb === 25 && H[4].board === 3 && H[4].acts.length === 9, "ClubGG Hand in yuan: the stacks and bets read, the flop with the rake after it", JSON.stringify(H[4]));
    ok(H[5] && H[5].g === "cash" && H[5].bb === 100 && H[5].n === 6, "PokerStars Hand with a CGG table", JSON.stringify(H[5]));

    // the window says where the hands come from, and how to get them
    await p.evaluate(() => OPRO.hh.open());
    const W = await p.evaluate(() => { const M = document.querySelector("#opModal"), d = M.querySelector("details.hh-how"); return { txt: M.innerText.replace(/[\u2060\u2066-\u2069\u200E\u200F]/g, ""), how: d ? d.textContent : "", open: d ? d.open : null, acc: document.getElementById("hhFile").accept }; });
    ok(W.txt.includes("מדביקים כאן ידיים מ-GGPoker או מ-ClubGG") && !/PokerStars/.test(W.txt), "the window names GGPoker and ClubGG, not PokerStars");
    ok(W.open === false && /PokerCraft/.test(W.how) && /Download History/.test(W.how) && /WSOP\+ Premium/.test(W.how) && /90 הימים/.test(W.how), "how to download from GG and ClubGG, closed until opened", W.how.slice(0, 120));
    ok(/\.zip/.test(W.acc) && /\.txt/.test(W.acc), "the file button takes text and zip files", W.acc);
    const lib = await p.evaluate(() => { const n = [...document.querySelectorAll(".libnote")].find((x) => x.textContent.includes("ניתוח עם המאמן")); return n ? n.textContent.replace(/[\u2060\u2066-\u2069\u200E\u200F]/g, "") : ""; });
    ok(lib.includes("מ-GGPoker או מ-ClubGG") && !/PokerStars/.test(lib) && /zip/.test(lib), "the library's note names ClubGG and zip files", lib.slice(0, 90));
    const SRC = await (await fetch(`http://127.0.0.1:${PORT}/`)).text(), SV = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    ok(!/מ-GGPoker או (?:מ-)?PokerStars/.test(SRC + SV) && SRC.includes("מדביקים ידיים מ-GGPoker או מ-ClubGG. המאמן בודק") && SV.includes("מדביקים ידיים מ-GGPoker או מ-ClubGG, והמאמן בודק"), "the student's home card and the welcome mail name ClubGG");

    // the whole run: every hand rebuilt on the table and graded
    await p.fill("#hhText", ALL);
    await p.click("#hhGo");
    await p.waitForFunction(() => { const h = document.querySelector("#opModal h3"); return h && h.textContent.includes("הניתוח של הידיים שלך"); }, null, { timeout: 60000 });
    const L = await p.evaluate(() => { const L = OPRO.hh.last; return { skip: L.skip, recs: L.recs.map((r) => ({ i: r.i, game: r.game, n: r.n, pos: r.pos, posName: r.posName, effBB: r.effBB, ds: r.decisions.map((d) => ({ st: d.street, type: d.type, lvl: d.lvl || null })) })), txt: document.querySelector("#opModal").innerText }; });
    const R = {}; L.recs.forEach((r) => (R[r.i] = r));
    const lv = (i, k) => (R[i] && R[i].ds[k] ? R[i].ds[k].lvl : "none"), bad = (x) => x === "mistake" || x === "blunder", good = (x) => x === "best" || x === "good";
    const show = (i) => JSON.stringify(R[i] || null);
    ok(L.recs.length === 6 && !Object.keys(L.skip).some((k) => !["bomb", "game", "blinds"].includes(k)), "all 6 hands rebuilt on the table engine", JSON.stringify(L.skip));
    ok(R[1] && R[1].posName === "UTG" && R[1].effBB === 20 && R[1].ds.length === 1 && bad(lv(1, 0)), "PokerCraft tournament, seats from the last one down: UTG 7-2 offsuit open at 20BB is a mistake", show(1));
    ok(R[2] && R[2].game === "cash" && R[2].pos === "BB" && R[2].ds[0].type === "fold" && good(lv(2, 0)), "PokerCraft cash with the button as seat 0: folding 7-2 offsuit in the BB to an open is right", show(2));
    ok(R[3] && R[3].pos === "BB" && R[3].ds.length === 1 && R[3].ds[0].type === "call" && good(lv(3, 0)), "after the all-in written without \"raises\", paying with aces in the BB is right", show(3));
    ok(R[4] && R[4].pos === "SB" && R[4].effBB === 10 && R[4].ds[0].type === "jam" && good(lv(4, 0)), "ClubGG Hand: SB all-in with A-K offsuit at 10BB is right", show(4));
    ok(R[5] && R[5].game === "cash" && R[5].pos === "BTN" && R[5].ds.map((d) => d.st).join(",") === "PREFLOP,FLOP" && good(lv(5, 0)), "ClubGG Hand in yuan: the BTN open with A-K suited is right, then the flop decision", show(5));
    ok(R[6] && R[6].posName === "CO" && R[6].ds[0].type === "fold" && good(lv(6, 0)), "PokerStars Hand with a CGG table: folding 7-2 offsuit in the CO is right", show(6));
    ok(L.txt.includes("בומב פוט") && L.txt.includes("לא הולדם ללא הגבלה"), "the review says why hands were skipped");

    // files: Hebrew Windows text, UTF-16, a zip
    await p.evaluate(() => OPRO.closeModal());
    const pick = async (files) => {
      await p.evaluate(() => OPRO.hh.open());
      await p.setInputFiles("#hhFile", files);
      await p.waitForFunction(() => /ידיים/.test((document.getElementById("hhFileName") || {}).textContent || ""), null, { timeout: 10000 });
      return p.evaluate(() => { const r = OPRO.hh.parse(OPRO.hh.text); return { label: document.getElementById("hhFileName").textContent, msg: document.getElementById("hhMsg").textContent, n: r.hands.length, total: r.total, skip: r.skip, names: r.hands.map((h) => h.seats.map((s) => s.name).join(",")) }; });
    };
    const F1 = await pick([{ name: "hebrew.txt", mimeType: "text/plain", buffer: cp1255(k6heb) }]);
    ok(F1.n === 1 && F1.names[0].includes(HEB) && F1.names[0].includes(HEB2), "Hebrew Windows text: both Hebrew nicknames read right, the hand is analyzed", JSON.stringify(F1));
    await p.evaluate(() => OPRO.closeModal());
    const F2 = await pick([{ name: "utf16.txt", mimeType: "text/plain", buffer: Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(k2, "utf16le")]) }]);
    ok(F2.n === 1 && F2.total === 1, "a UTF-16 file is read", JSON.stringify(F2));
    await p.evaluate(() => OPRO.closeModal());
    const F3 = await pick([{ name: "PokerCraft.zip", mimeType: "application/zip", buffer: ZIP }]);
    ok(F3.n === 3 && F3.total === 3 && /3 ידיים/.test(F3.label) && !F3.msg, "the zip as PokerCraft downloads it: the packed and the stored file read, the Mac junk and the PDF left out", JSON.stringify(F3));
    await p.click("#hhGo");
    await p.waitForFunction(() => { const h = document.querySelector("#opModal h3"); return h && h.textContent.includes("הניתוח של הידיים שלך"); }, null, { timeout: 60000 });
    const LZ = await p.evaluate(() => OPRO.hh.last.recs.length);
    ok(LZ === 3, "the hands from the zip are analyzed", String(LZ));
    await p.evaluate(() => OPRO.closeModal());

    // the old importer in the library: the zip, the seats in order, the button found, the raise without "raises"
    const before = await p.evaluate(() => history.length);
    await p.setInputFiles("#importHHFile", [{ name: "PokerCraft.zip", mimeType: "application/zip", buffer: ZIP }]);
    await p.waitForFunction((n) => history.length >= n + 3, before, { timeout: 10000 });
    const IM = await p.evaluate(() => history.filter((h) => h.imported).map((h) => ({ n: h.n, button: h.button, names: h.p.map((x) => x.name), log: h.log.join(" | ") })));
    const byNames = (s) => IM.find((h) => h.names.join(",") === s);
    const i1 = IM.find((h) => h.names[0] === "Hero" && h.n === 6 && h.log.includes("Hero raises to")), i2 = byNames("Zorvan,Pelko,Quist,Ravid,Hero,Sumla"), i3 = byNames("Zorvan,Pelko,Quist,Ravid,Sumla,Hero");
    ok(IM.length === 3, "the old importer takes the zip: 3 hands", JSON.stringify(IM.map((h) => h.names[0])));
    ok(i1 && i1.button === 3 && i1.names.join(",") === ["Hero", "Quist", "Ravid", "Sumla", HEB, "Pelko"].join(","), "the importer puts the seats in order and keeps the button", JSON.stringify(i1));
    ok(i2 && i2.button === 2 && i2.names[2] === "Quist", "the importer finds the button when PokerCraft writes seat 0", JSON.stringify(i2));
    ok(i3 && /Sumla raises to 11,?900 all-in/.test(i3.log), "the importer keeps the all-in written without \"raises\"", JSON.stringify(i3 ? i3.log.slice(0, 200) : IM.map((h) => h.names[0])));
    await p.setInputFiles("#importHHFile", [{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a hand", "utf8") }]);
    try { await p.waitForFunction(() => [...document.querySelectorAll(".toast")].some((t) => t.textContent.includes("לא זוהו ידיים")), null, { timeout: 5000 }); } catch (e) {}
    const toast = await p.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => t.textContent).filter((t) => t.includes("לא זוהו ידיים")).join(" | ").replace(/[\u2060\u2066-\u2069\u200E\u200F]/g, ""));
    ok(toast.includes("מ-GGPoker או מ-ClubGG") && !toast.includes("PokerStars"), "the importer's message names ClubGG", toast);

    // privacy: nothing of the hands leaves the browser
    const leak = reqs.filter((r) => MARKS.some((m) => r.url.includes(m) || r.body.includes(m) || r.url.includes(encodeURIComponent(m))));
    ok(!leak.length, "no request carries the hands (" + reqs.length + " requests checked)", leak.map((r) => r.url).join(" "));
    ok(!errs.length, "no page errors", errs.slice(0, 3).join(" | "));
    await b.close();
  } catch (e) { fails++; console.log("FAIL", e && e.stack); }
  srv.kill();
  console.log(fails ? `FAILED (${fails})` : "ALL OK");
  process.exit(fails ? 1 : 0);
})();
