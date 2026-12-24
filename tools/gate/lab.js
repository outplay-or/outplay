// usage: node tools/gate/lab.js <repo>
// The practice lab as the platform's lab: the daily drill (picked by the server, 5 questions, done once a day),
// lab answers in the monthly league (right answers only, a spot counted once a month), the coach's view of both,
// and locking on the server (closed account, a drill above the level). Then the page itself in a browser:
// the daily drill and the league card on the home page, the drill played through, desktop and phone; and the table on a
// small phone: the player's label on one line, no bet chip on the player's cards or on another chip, every bet chip
// nearest its own seat, the dealer button clear of the cards; on the smallest phone, the dealer button on the screen and
// no sideways scroll.
const crypto = require("crypto"), fs = require("fs"), path = require("path"), cp = require("child_process");
const { chromium } = require("playwright");
const DIR = path.resolve(process.argv[2] || "."), RUN = fs.mkdtempSync(path.join(require("os").tmpdir(), "oplab-")), PORT = 8196, SECRET = "s3cret", B = "http://127.0.0.1:" + PORT;
fs.writeFileSync(path.join(RUN, "acc.json"), "{}");
const pl = (u, name, o) => Object.assign({ user: u, name, google: u + "@x.com", avV: 0, created: 1, stats: { base: {}, sessions: {} } }, o);
fs.writeFileSync(path.join(RUN, "players.json"), JSON.stringify({
  g101: pl("g101", "אלון", { tier: 2, subUntil: 0 }), g102: pl("g102", "בר", { tier: 2, subUntil: 1000, trialUntil: 0 }), g103: pl("g103", "חן", { tier: 3, subUntil: 0 }), g104: pl("g104", "דן", { tier: 2, subUntil: -1, trialStart: Date.now(), trialUntil: Date.now() + 7 * 86400000 }) }));
const sign = (x) => x + "." + crypto.createHmac("sha256", SECRET).update(x).digest("base64url");
const ck = (u) => "op_access=" + encodeURIComponent(sign(`pl|${u}|${Date.now() + 86400000}`)), admin = "op_admin=" + encodeURIComponent(sign(`admin|1|${Date.now() + 86400000}`));
const srv = cp.spawn("node", ["server.js"], { cwd: DIR, env: Object.assign({}, process.env, { PORT, SECRET, DATA_FILE: path.join(RUN, "acc.json"), ADMIN_PASSWORD: "adminpw", SUBS_ON: "1", LAB_TEST: "1" }), stdio: ["ignore", "pipe", "pipe"] });
let log = ""; srv.stdout.on("data", (d) => (log += d)); srv.stderr.on("data", (d) => (log += d));
async function req(m, u, c, body) { const r = await fetch(B + u, { method: m, headers: { "Content-Type": "application/json", Cookie: c || "" }, body: body == null ? undefined : JSON.stringify(body) }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {} return { s: r.status, j }; }
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log("FAIL", m); } else console.log("ok  ", m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  for (let i = 0; i < 60; i++) { try { await fetch(B + "/api/config"); break; } catch { await wait(200); } }
  const A = ck("g101");
  let r = await req("GET", "/api/lab/me", A); const dl = r.j && r.j.daily;
  ok(dl && dl.n === 5 && dl.k === 0 && !dl.fin && /^\d{4}-\d\d-\d\d$/.test(dl.dk), "daily drill for a level-2 student " + JSON.stringify(dl));
  ok(dl && !["combos", "prohand", "hq"].includes(dl.mod), "daily drill is one the student has open (" + (dl && dl.mod) + ")");
  ok((await req("GET", "/api/lab/me", A)).j.daily.mod === dl.mod, "the same daily drill all day");
  // the daily drill played: 4 right, 1 wrong
  let got = 0;
  for (let k = 0; k < 5; k++) { r = await req("POST", "/api/lab/answer", A, { mod: dl.mod, grade: k === 2 ? "mistake" : "best", sk: "d" + k, daily: dl.dk }); got += (r.j.league && r.j.league.got) || 0; }
  ok(r.j.daily && r.j.daily.fin && r.j.daily.k === 5 && r.j.daily.streak === 1 && r.j.daily.score === 86, "daily drill done: 5/5, score 86, 1 day in a row " + JSON.stringify(r.j.daily));
  ok(got > 0, "lab answers score league points (" + got + ")");
  r = await req("POST", "/api/lab/answer", A, { mod: dl.mod, grade: "best", sk: "d9", daily: dl.dk }); got += (r.j.league && r.j.league.got) || 0;
  ok(r.j.daily.k === 5, "after the daily drill is done, more answers do not count in it");
  r = await req("POST", "/api/lab/answer", A, { mod: dl.mod, grade: "best", sk: "d0" }); ok(r.j.league && r.j.league.got === 0, "the same spot again this month: no points");
  r = await req("POST", "/api/lab/answer", A, { mod: dl.mod, grade: "mistake", sk: "w1" }); ok(r.j.league && r.j.league.got === 0, "a wrong answer: no points");
  r = await req("GET", "/api/lab/league", A);
  ok(r.j && r.j.pts === got && r.j.rank === 1 && r.j.divHe === "ארד" && r.j.levelHe, "league card: points, rank 1, bronze division " + JSON.stringify({ pts: r.j.pts, rank: r.j.rank, div: r.j.divHe, lv: r.j.levelHe }));
  ok(r.j.n === 7, "league counts each new spot once (7 spots answered) n=" + r.j.n);
  // locking on the server
  const Bx = ck("g102");
  // an account with no paid subscription: 5 free hands once (drill, challenge, link alike), then locked
  r = await req("GET", "/api/lab/me", Bx); ok(r.j && r.j.access && r.j.access.free && r.j.access.free.left === 5, "unpaid account: 5 free hands shown");
  let fr = []; for (let k = 0; k < 5; k++) { r = await req("POST", "/api/lab/answer", Bx, { mod: "push", grade: "best", sk: "f" + k }); fr.push(r.s); }
  ok(fr.every((x) => x === 200) && r.j.free && r.j.free.left === 0, "unpaid account: the 5 free answers are taken");
  r = await req("POST", "/api/lab/answer", Bx, { mod: "push", grade: "best", sk: "x" }); ok(r.s === 403 && r.j && r.j.freeDone, "unpaid account: the 6th answer refused (403)");
  r = await req("GET", "/api/lab/weekly", Bx); const wkId = r.j && r.j.ch && r.j.ch.id;
  r = await req("POST", "/api/lab/answer", Bx, { mod: r.j.ch.mod, grade: "best", ch: wkId, chi: 0 }); ok(r.s === 403, "unpaid account: the weekly challenge is locked too after 5");
  r = await req("GET", "/api/lab/me", Bx); ok(r.j.access.free.left === 0 && !Object.values(r.j.access.products).some(Boolean), "unpaid account: nothing open after 5, does not renew");
  r = await req("GET", "/api/lab/content", Bx); ok(r.j && !r.j.hq.length && !r.j.pro.length, "unpaid account: no hands content after 5");
  // bought a live session -> 7-day trial: the whole lab of the level, no 5-hand limit
  const Tx = ck("g104"); r = await req("GET", "/api/lab/me", Tx); ok(r.j && r.j.access && !r.j.access.free, "trial (bought a session): no free-hands limit");
  fr = []; for (let k = 0; k < 7; k++) { r = await req("POST", "/api/lab/answer", Tx, { mod: "push", grade: "best", sk: "t" + k }); fr.push(r.s); }
  ok(fr.every((x) => x === 200), "trial: a 6th and 7th answer are taken " + fr.join(","));
  r = await req("POST", "/api/lab/answer", A, { mod: "combos", grade: "best", sk: "c1" }); ok(r.s === 403, "level 2: combinatorics (top) refused on the server");
  r = await req("POST", "/api/lab/answer", ck("g103"), { mod: "combos", grade: "best", sk: "c1" }); ok(r.s === 200, "level 3: combinatorics open");
  // the coach's view: a link from the admin, the student practises it
  r = await req("POST", "/api/lab/link", admin, { mod: "push", n: 5 }); const lk = r.j.id; ok(lk, "admin made a drill link");
  await req("GET", "/api/lab/link/" + lk, A); await req("POST", "/api/lab/answer", A, { mod: "push", grade: "best", sk: "lk1", link: lk });
  r = await req("GET", "/api/lab/coach/home", admin); const st = r.j && r.j.students.find((x) => x.uid === "p:g101");
  ok(st && st.daily && st.daily.fin && st.league && st.league.pts > 0 && st.league.div === "bronze", "coach sees the student's daily drill and league " + JSON.stringify(st && { d: st.daily, l: st.league }));
  // the page
  const br = await chromium.launch(), errs = [];
  for (const [vw, nm] of [[{ width: 1280, height: 900 }, "desktop"], [{ width: 390, height: 844 }, "phone"]]) {
    const ctx = await br.newContext({ viewport: vw }); await ctx.addCookies([{ name: "op_access", value: ck("g103").split("=")[1], url: B }]);
    const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(nm + ": " + e.message));
    await p.goto(B + "/lab"); await p.waitForSelector(".focus", { timeout: 15000 }); await p.waitForTimeout(1200);
    const home = await p.evaluate(() => ({ daily: !!document.querySelector(".row.dly #goDaily"), league: (document.querySelector("#league") || {}).innerText || "", over: document.documentElement.scrollWidth > innerWidth + 1 }));
    ok(nm === "desktop" ? home.daily : await p.evaluate(() => !!document.querySelector(".row.dly.fin")), nm + (nm === "desktop" ? ": daily drill on the home page" : ": daily drill shown as done (played on the desktop)"));
    ok(/ליגת ארד/.test(home.league) && /מקום 1/.test(home.league), nm + ": league card shows division and rank " + JSON.stringify(home.league.slice(0, 80)));
    ok(!home.over, nm + ": no sideways scroll");
    if (nm === "desktop") {
      await p.click("#goDaily");
      for (let k = 0; k < 5; k++) { await p.waitForSelector(".acts .btn:not([disabled])"); await p.click(".acts .btn"); await p.waitForSelector("#qn"); await p.waitForTimeout(250); await p.click("#qn"); }
      await p.waitForSelector(".sum"); await p.waitForTimeout(600);
      const sum = await p.evaluate(() => document.querySelector(".sum").innerText);
      ok(/התרגיל היומי הושלם/.test(sum) && !/עוד סבב/.test(sum), "daily drill played through the page: done, no 'one more round' " + JSON.stringify(sum.slice(0, 120)));
      await p.click("#sHome"); await p.waitForSelector(".focus"); await p.waitForTimeout(500);
      ok(await p.evaluate(() => /התרגיל היומי הושלם/.test(document.querySelector(".focus").innerText)), "home shows the daily drill as done");
    }
    await p.screenshot({ path: path.join(RUN, nm + ".png"), fullPage: false }); await ctx.close();
  }
  for (const [vw, nm] of [[{ width: 360, height: 560 }, "small phone"], [{ width: 320, height: 470 }, "smallest phone"]]) {
    const ctx = await br.newContext({ viewport: vw }); await ctx.addCookies([{ name: "op_access", value: ck("g103").split("=")[1], url: B }]);
    const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(nm + ": " + e.message));
    await p.goto(B + "/lab"); await p.waitForSelector(".focus", { timeout: 15000 }); await p.waitForTimeout(600);
    await p.click('button.drill[data-go="call"]'); await p.waitForSelector(".tbl", { timeout: 8000 });
    const bad = []; let spots = 0, chips = 0;
    for (let k = 0; k < 12; k++) {
      await p.waitForTimeout(150);
      const m = await p.evaluate((all) => {
        const r = (e) => e.getBoundingClientRect(), T = r(document.querySelector(".tbl"));
        const ov = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        const at = (x, y) => [T.left + (T.width * x) / 100, T.top + (T.height * y) / 100], mid = (b) => [(b.left + b.right) / 2, (b.top + b.bottom) / 2];
        const ps = document.querySelector(".seat.hero .ps"), cards = [...document.querySelectorAll(".hero-cards .cd")].map(r);
        const seats = [...document.querySelectorAll(".seat:not(.chipw)")].map((e) => at(parseFloat(e.style.left), parseFloat(e.style.top)));
        const cw = [...document.querySelectorAll(".chipw")], chips = cw.map((c) => r(c.firstElementChild)), dl = [...document.querySelectorAll(".seat .dl")].map(r), out = [];
        if (!ps || Math.round(r(ps).height / (parseFloat(getComputedStyle(ps).lineHeight) || 14)) !== 1) out.push("label on 2 lines");
        if (dl.some((d) => d.left < 0 || d.right > document.documentElement.clientWidth)) out.push("dealer button off the screen");
        if (document.documentElement.scrollWidth > innerWidth + 1) out.push("sideways scroll");
        if (all) chips.forEach((c, i) => {
          if (cards.some((d) => ov(c, d) > 0)) out.push("chip " + cw[i].innerText + " on the cards");
          chips.forEach((o, j) => { if (j > i && ov(c, o) > 0) out.push("chips " + cw[i].innerText + " and " + cw[j].innerText + " overlap"); });
          if (cw[i].dataset.k !== "0") {
            const [x, y] = mid(c), [mx, my] = at(+cw[i].dataset.sx, +cw[i].dataset.sy), d = Math.hypot(x - mx, y - my);
            if (seats.some(([qx, qy]) => Math.hypot(qx - mx, qy - my) > 1 && Math.hypot(x - qx, y - qy) <= d)) out.push("chip " + cw[i].innerText + " nearer another seat");
          }
        });
        if (all && dl.some((d) => cards.some((c) => ov(c, d) > 0))) out.push("dealer button under the cards");
        return { out, chips: chips.length, label: ps ? ps.textContent : "" };
      }, nm === "small phone");
      spots++; chips += m.chips; if (m.out.length) bad.push(m.label + ": " + m.out.join(", "));
      await p.click(".acts .btn"); await p.waitForSelector("#qn"); await p.waitForTimeout(120); await p.click("#qn"); await p.waitForTimeout(150);
      if (await p.$(".sum")) { await p.click("#sAgain"); await p.waitForSelector(".tbl"); }
    }
    ok(spots === 12 && chips >= 24 && !bad.length, nm === "small phone"
      ? `small phone, ${spots} spots, ${chips} bet chips: label on one line, no chip on the cards or on another chip, each chip nearest its own seat, dealer button clear and on the screen ` + JSON.stringify(bad.slice(0, 3))
      : `smallest phone, ${spots} spots: label on one line, dealer button on the screen, no sideways scroll ` + JSON.stringify(bad.slice(0, 3)));
    await p.screenshot({ path: path.join(RUN, nm.replace(/ /g, "-") + ".png"), fullPage: false }); await ctx.close();
  }
  await br.close();
  ok(!errs.length, "no page errors " + JSON.stringify(errs.slice(0, 3)));
  ok(!/TypeError|ReferenceError|lab league/.test(log), "server log clean");
  console.log("screens: " + RUN);
  srv.kill(); console.log(fails ? `LAB FAIL ${fails}` : "ALL OK"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e.stack); console.log(log.slice(-1500)); srv.kill(); process.exit(1); });
