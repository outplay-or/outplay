// Games against the bots: a short summary of each game per player (numbers and leak names, never the hands),
// progress in the game's review, and the student card in the admin center. Part of the quality gate (tools/gate/run.sh).
// usage: node tools/gate/botgames.js [repo dir] [port]
// Starts its own server on its own port with a temporary data file and made-up players; never point it at the live site.
const cp = require("child_process"), fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || path.join(__dirname, "..", "..")), PORT = +process.argv[3] || 8268, B = `http://127.0.0.1:${PORT}`;
const SECRET = "s3cret-bg", DAY = 86400000, exp = Date.now() + 400 * DAY;
const sign = (p) => p + "." + crypto.createHmac("sha256", SECRET).update(p).digest("base64url");
const plc = (u) => "op_access=" + encodeURIComponent(sign(`pl|${u}|${exp}`)), admin = "op_admin=" + encodeURIComponent(sign(`admin|1|${exp}`));
const RUN = fs.mkdtempSync(path.join(os.tmpdir(), "opbg-"));
fs.writeFileSync(path.join(RUN, "acc.json"), JSON.stringify({ coach1: { user: "coach1", name: "דני", roomCode: "BGRM1", expires: 0, created: 1 } }));
// bg1: the bots are closed; bg2: open for 10 more days; bg3: open with no end date
const P = { bg1: { botsUntil: -1, subUntil: -1 }, bg2: { botsUntil: Date.now() + 10 * DAY }, bg3: { botsUntil: 0 } };
for (const [u, x] of Object.entries(P)) P[u] = Object.assign({ user: u, name: "שחקן " + u, google: u + "@x.com", avV: 0, created: 1, tier: 2, stats: { base: {}, sessions: {} } }, x);
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify(P));
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", SUBS_ON: "1", PUBLIC_URL: B }), stdio: ["ignore", "pipe", "pipe"] });
let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
process.on("exit", () => { try { srv.kill("SIGKILL"); } catch {} });
let fails = 0; const ok = (c, m, info) => { if (!c) { fails++; console.log("FAIL", m, info || ""); } else console.log("ok  ", m, info || ""); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function req(m, u, c, body) {
  const r = await fetch(B + u, { method: m, headers: { "Content-Type": "application/json", Cookie: c || "", "X-Forwarded-For": "10.9." + Math.floor(Math.random() * 250) + "." + Math.floor(Math.random() * 250) }, body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j, t };
}
const game = (sid, o) => Object.assign({ sid, hands: 40, n: 60, sc: 70, mis: 8, bb: 12.34, lv: "pro", cash: 0, lk: [{ k: "open", he: "פתיחה ראשונה", bad: 5, n: 20 }], st: { vpip: [10, 40], pfr: [8, 40] }, wp: { pos: "UTG", bb: 6.1 } }, o || {});

(async () => {
  try {
    for (let i = 0; i < 80; i++) { try { if ((await fetch(B + "/api/config")).ok) break; } catch {} await wait(250); }

    /* ---- 1. who can save: a player with the bots open; not a closed one, not a guest ---- */
    let r = await req("POST", "/api/me/botgame", plc("bg1"), game("g-closed"));
    ok(r.s === 403, "the bots are closed: the game is not saved", r.s);
    r = await req("POST", "/api/me/botgame", "", game("g-guest"));
    ok(r.s === 401 || r.s === 403 || (r.j && r.j.none), "a guest saves nothing", r.s + " " + r.t.slice(0, 80));
    r = await req("GET", "/api/me/botgames", "");
    ok(r.s === 401 || r.s === 403 || (r.j && Array.isArray(r.j.list) && !r.j.list.length), "a guest reads nothing", r.s);
    r = await req("POST", "/api/me/botgame", plc("bg2"), game("g-1", { sc: 60 }));
    ok(r.s === 200 && r.j.ok && r.j.n === 1, "an open player saves a game", r.t.slice(0, 100));

    /* ---- 2. what is kept: clamped numbers, clean text, known positions only ---- */
    r = await req("POST", "/api/me/botgame", plc("bg3"), { sid: "g<x>\"1", hands: 99999, n: -5, sc: 250, mis: 70, bb: -3, lv: "hack", cash: "yes",
      lk: [{ k: "open<b>", he: "<script>alert(1)</script>פתיחה", bad: 3, n: 9 }, { k: "", he: "x" }, { k: "a" }, { k: "b" }, { k: "c" }],
      st: { vpip: [50, 10], pfr: "x", zz: [1, 2] }, wp: { pos: "HACK", bb: 3 }, extra: "y".repeat(3000) });
    let L = (await req("GET", "/api/me/botgames", plc("bg3"))).j.list, g = L[0] || {};
    ok(r.s === 200 && L.length === 1 && g.sid === "gx1" && g.hands === 5000 && g.n === 0 && g.sc === 100 && g.mis === 0 && g.bb === 0 && g.lv === "pro" && g.cash === 1,
      "numbers are clamped and the id is cleaned", JSON.stringify(g).slice(0, 220));
    ok(g.lk.length === 3 && g.lk[0].k === "openb" && !/[<>]/.test(g.lk[0].he) && g.st.vpip[0] === 10 && g.st.vpip[1] === 10 && !g.st.pfr && !g.st.zz && !g.wp && g.extra === undefined,
      "leak names lose their tags, at most 3 leaks, style counts are kept whole, unknown fields and positions are dropped", JSON.stringify({ lk: g.lk, st: g.st, wp: g.wp }));
    r = await req("POST", "/api/me/botgame", plc("bg3"), "{not json");
    ok(r.s === 400, "a broken body is refused", r.s);
    r = await req("POST", "/api/me/botgame", plc("bg3"), { sid: "", hands: 30 });
    ok(r.s === 400, "a game without an id is refused", r.s);

    /* ---- 3. the same game again replaces it; the list keeps the newest 30; each player sees only their own ---- */
    await req("POST", "/api/me/botgame", plc("bg2"), game("g-1", { hands: 55, sc: 64 }));
    L = (await req("GET", "/api/me/botgames", plc("bg2"))).j.list;
    ok(L.length === 1 && L[0].hands === 55 && L[0].sc === 64, "the same game saved again is one entry, updated", JSON.stringify(L.map((x) => [x.sid, x.hands])));
    for (let i = 0; i < 33; i++) { const rr = await req("POST", "/api/me/botgame", plc("bg3"), game("m" + i, { sc: 40 + i })); if (rr.s !== 200) { await wait(61000); await req("POST", "/api/me/botgame", plc("bg3"), game("m" + i, { sc: 40 + i })); } await wait(5); }
    L = (await req("GET", "/api/me/botgames", plc("bg3"))).j.list;
    ok(L.length === 30 && L[0].sid === "m32" && !L.some((x) => x.sid === "gx1") && L.every((x, k) => k === 0 || L[k - 1].ts >= x.ts), "the newest 30 games, newest first", L.length + " " + (L[0] || {}).sid);
    const L2 = (await req("GET", "/api/me/botgames", plc("bg2"))).j.list;
    ok(L2.length === 1 && L2[0].sid === "g-1", "a player sees only their own games");

    /* ---- 4. the admin center: the student card lists the games ---- */
    const cd = (await req("GET", "/api/admin/player/card?user=bg3", admin)).j;
    ok(cd && cd.ok && Array.isArray(cd.bg) && cd.bg.length === 30 && cd.bg[0].sid === "m32", "the student card has the games", cd && cd.bg && cd.bg.length);
    const cn = (await req("GET", "/api/admin/player/card?user=bg3", "")).s;
    ok(cn === 401 || cn === 403, "only the admin reads a student card", cn);

    /* ---- 5. the page: a game of 30 hands, saved at hand 25 and at the end; the review shows the progress ---- */
    const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 390, height: 844 } }), errs = [];
    await ctx.addCookies([{ name: "op_access", value: encodeURIComponent(sign(`pl|bg2|${exp}`)), url: B }]);
    const q = await ctx.newPage(); q.on("pageerror", (e) => errs.push(e.message));
    await q.route(/fonts\.googleapis|accounts\.google/, (x) => x.abort());
    await q.goto(B + "/"); await q.waitForFunction(() => window.CFG && CFG.me && CFG.me.kind === "player", null, { timeout: 15000 });
    const GM = await q.evaluate(async () => {
      OPRO.coach.cfg.pauseOnMistake = false;
      $("soloBots").value = "0"; { const N = $("num"); if (![...N.options].some((x) => x.value === "6")) { const x = document.createElement("option"); x.textContent = "6"; N.appendChild(x); } N.value = "6"; } renderPlayers(); sel = "d20"; $("ante").value = "0";
      startSession(); clearInterval(timer); clearTimeout(nextTimer); G.auto = false; G.botLevel = "pro"; G.botSeats = [1, 2, 3, 4, 5];
      const DEP = [10, 20, 40, 80]; let err = "";
      for (let h = 0; h < 30; h++) {
        G.p.forEach((x, i) => { x.stack = DEP[(h + i) % 4] * G.bb; x.busted = false; });
        G.street = "SHOWDOWN"; G.ended = false; G.button = nextSeat(G.button);
        try { newHand(); } catch (e) { err = String(e); break; }
        let g = 0;
        while (G.current != null && G.street !== "SHOWDOWN" && g++ < 120) { const i = G.current; try { const d = i === 0 && h % 2 ? { type: "call" } : botDecide(i); revealSeat = i; act(d.type, d.amount); } catch (e) { err = String(e); break; } }
      }
      const ss = OPRO.coach.session; await new Promise((r) => setTimeout(r, 600));
      return { err, hands: ss.hands, n: ss.agg.n, sent: ss.bgSent };
    });
    let mine = (await req("GET", "/api/me/botgames", plc("bg2"))).j.list;
    const cur = mine.find((x) => x.sid !== "g-1" && x.sid !== "g-2");
    ok(!GM.err && GM.hands === 30 && GM.sent === 25 && cur && cur.hands === 25 && cur.n > 0 && cur.st && cur.st.vpip && cur.st.vpip[1] === 25, "a long game is saved at hand 25 (with its style counts)", JSON.stringify({ GM, cur: cur && { hands: cur.hands, n: cur.n, st: cur.st && cur.st.vpip } }));
    // two earlier games with this game's first leak, so the review has something to compare with
    const TOP = await q.evaluate(() => { const l = OPRO.sessionScore().leaks[0]; return l ? { k: l.id, he: l.he, bad: l.bad, n: l.n } : null; });
    ok(!!TOP, "the game has a first leak", JSON.stringify(TOP));
    await req("POST", "/api/me/botgame", plc("bg2"), game("g-1", { hands: 55, sc: 64, lk: [TOP] }));
    await req("POST", "/api/me/botgame", plc("bg2"), game("g-2", { sc: 50, lk: [TOP] }));
    await q.evaluate(() => OPRO.sessionReview());
    await q.waitForSelector("#opBgHist .opc-t", { timeout: 8000 }).catch(() => {});
    const RV = await q.evaluate(() => { const box = document.getElementById("opBgHist"), clean = (t) => t.replace(/[\u2066-\u2069\u2060]/g, ""); return { txt: box ? clean(box.innerText) : "", rows: box ? box.querySelectorAll("tbody tr").length : -1, sc: OPRO.sessionScore().score, top: (OPRO.sessionScore().leaks[0] || {}).id }; });
    const avg = Math.round((64 + 50) / 2);
    ok(RV.rows === 2 && RV.txt.includes("ההתקדמות שלך מול הבוטים") && RV.txt.includes(`הציון במשחק הזה: ${RV.sc}. בממוצע של 2 המשחקים הקודמים: ${avg}`), "the review compares this game with the games before (not with itself)", RV.txt.slice(0, 200));
    ok(TOP && RV.txt.includes(`הדליפה "${TOP.he}" הופיעה גם ב-2 מתוך 2 המשחקים הקודמים`), "the leak that comes back is named", RV.txt.slice(0, 260));
    ok(RV.txt.includes("בלי הידיים עצמן"), "the review says only numbers are kept, never the hands");
    // the end of the game saves the rest; nothing is sent twice for the same hand
    const before = (await req("GET", "/api/me/botgames", plc("bg2"))).j.list.length;
    await q.evaluate(() => { OPRO.bgSend(); OPRO.bgSend(); }); await wait(600);
    mine = (await req("GET", "/api/me/botgames", plc("bg2"))).j.list;
    const cur2 = mine.find((x) => x.sid === cur.sid);
    ok(cur2 && cur2.hands === 30 && mine.length === before, "the end of the game updates the same entry to 30 hands", JSON.stringify(mine.map((x) => [x.sid, x.hands])));
    // a live room is not a game against the bots: its session is marked and nothing is saved from it
    const RM = await q.evaluate(async () => {
      const keep = OPRO.coach.session; remoteMode = true; OPRO.coach.session = null; OPRO.profile(); const ss = OPRO.coach.session; remoteMode = false;
      Object.assign(ss, { sid: "room-1", hands: 40, agg: keep.agg, style: keep.style, by: keep.by }); OPRO.bgSend();
      await new Promise((r) => setTimeout(r, 600)); OPRO.coach.session = keep; return { bots: ss.bots, sent: ss.bgSent == null };
    });
    const afterRoom = (await req("GET", "/api/me/botgames", plc("bg2"))).j.list;
    ok(RM.bots === false && RM.sent && afterRoom.length === mine.length, "a live room is not saved as a game against the bots", JSON.stringify(RM) + " " + afterRoom.length);
    ok(!errs.length, "no page errors", errs.slice(0, 3).join(" | "));

    /* ---- 6. the admin center: the section on the student card ---- */
    const ap = await ctx.newPage(), aerrs = []; ap.on("pageerror", (e) => aerrs.push(e.message));
    await ctx.addCookies([{ name: "op_admin", value: encodeURIComponent(sign(`admin|1|${exp}`)), url: B }]);
    await ap.goto(B + "/admin"); await ap.waitForFunction(() => window.CRM && CRM.card, null, { timeout: 15000 });
    await ap.evaluate(() => CRM.card("bg2")); await ap.waitForSelector("#crm_ov h3", { timeout: 8000 });
    const AC = await ap.evaluate(() => { const o = document.getElementById("crm_ov"), hs = [...o.querySelectorAll("h3")], h = hs.find((x) => x.textContent === "משחקים מול בוטים"); const t = h && h.nextElementSibling ? h.nextElementSibling.textContent : ""; const tb = h ? h.nextElementSibling.nextElementSibling : null; return { has: !!h, t, rows: tb && tb.tagName === "TABLE" ? tb.querySelectorAll("tbody tr").length : 0 }; });
    ok(AC.has && AC.rows === 3 && /3 משחקים/.test(AC.t) && /ציון ממוצע ב-3 האחרונים/.test(AC.t), "the student card shows the games against the bots", JSON.stringify(AC));
    await ap.evaluate(() => CRM.card("bg1")); await ap.waitForTimeout(300);
    const AC1 = await ap.evaluate(() => document.getElementById("crm_ov").textContent.includes("עוד לא שיחק מול הבוטים"));
    ok(AC1, "a student with no games: a short line");
    await ap.evaluate(() => CRM.card("bg3")); await ap.waitForTimeout(300);
    const AC3 = await ap.evaluate(() => { const o = document.getElementById("crm_ov"), h = [...o.querySelectorAll("h3")].find((x) => x.textContent === "משחקים מול בוטים"); return { t: h ? h.nextElementSibling.textContent : "", rows: h ? h.nextElementSibling.nextElementSibling.querySelectorAll("tbody tr").length : 0 }; });
    ok(AC3.rows === 10 && /^30 משחקים · ציון ממוצע ב-5 האחרונים: 70 \(ב-5 שלפניהם: 65\)/.test(AC3.t), "a long history: the last 10 games, the newest 5 against the 5 before", JSON.stringify(AC3));
    ok(!aerrs.length, "no errors in the admin center", aerrs.slice(0, 3).join(" | "));
    await b.close();
  } catch (e) { fails++; console.log("FAIL", e && e.stack); }
  srv.kill();
  if (fails) console.log(log.slice(-1500));
  console.log(fails ? `FAILED (${fails})` : "ALL OK");
  process.exit(fails ? 1 : 0);
})();
