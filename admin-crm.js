/* OUTPLAY admin center: settings (first month), the action log, search and one card per student.
   Loaded by /admin after its own script, and uses its helpers ($, api, aget, esc, fd, fdt, LV). */
(function () {
  const H = (s) => esc(s == null ? "" : s);
  const L = (s) => '<span dir="ltr" style="unicode-bidi:isolate">' + H(s) + "</span>";
  // Hebrew with English words and numbers in it ("3-bet"): each of them keeps its own direction
  const LR = (s) => String(s == null ? "" : s).split(/([A-Za-z0-9][A-Za-z0-9+\-.%/]*)/).map((x, i) => (i % 2 ? L(x) : H(x))).join("");
  const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "");
  const css = document.createElement("style");
  css.textContent = `.crm-ov{position:fixed;inset:0;background:#000b;z-index:50;display:flex;align-items:flex-start;justify-content:center;padding:24px 10px;overflow:auto}
.crm-pn{background:#0B0F0D;border:1px solid #222C28;border-radius:18px;max-width:860px;width:100%;padding:18px;position:relative}
.crm-pn h3{margin:16px 0 8px;font-size:15px}.crm-x{position:absolute;top:12px;inset-inline-end:12px}
.crm-g{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}.crm-g div{background:#101513;border:1px solid #1b2420;border-radius:10px;padding:8px 10px;font-size:12px;color:#A3AFA9}.crm-g b{display:block;color:#F3F6F4;font-size:14px;margin-top:2px}
.crm-ck{display:inline-flex;gap:6px;align-items:center;font-size:13px;color:#F3F6F4;margin:6px 12px 6px 0}.crm-ck input{width:auto}
.crm-q{width:100%;max-width:420px;padding:10px 12px;font-size:14px;margin:4px 0 10px}.crm-nm{cursor:pointer;text-decoration:underline;text-decoration-color:#2D3A35;text-underline-offset:3px}
.crm-ok{color:#4be584;font-size:13px;margin-top:6px;min-height:16px}.crm-pr td input{width:90px;padding:6px 8px}.crm-small{font-size:12px;color:#A3AFA9}`;
  document.head.appendChild(css);

  /* ---------- texts ---------- */
  const KEY = {
    "trial.on": "ניסיון עם קנייה פעיל", "trial.days": "ימי ניסיון", "trial.until": "ניסיון לקניות עד", "trial.lab": "הניסיון כולל את המעבדה", "trial.max": "מקסימום ניסיונות",
    "gift.on": "מתנה לקבוצה פעילה", "gift.max": "מספר המתנות",
    "card.on": "גישה עם כרטיסייה פעילה", "card.from": "גישה עם כרטיסייה מתאריך", "card.d1": "ימי גישה לאימון בודד", "card.d4": "ימי גישה לכרטיסייה של 4", "card.d8": "ימי גישה לכרטיסייה של 8",
    "valid.d1": "תוקף אימון בודד", "valid.d4": "תוקף כרטיסייה של 4", "valid.d8": "תוקף כרטיסייה של 8", "valid": "תוקף אימונים",
    "valid.m1": "תוקף אימון בודד בחודשים", "valid.m4": "תוקף כרטיסייה של 4 בחודשים", "valid.m8": "תוקף כרטיסייה של 8 בחודשים", "minPlayers": "מינימום שחקנים לאימון",
    "prices.from": "מחירי השקה מתאריך", "prices.to": "מחירי השקה עד תאריך",
  };
  const keyHe = (k) => {
    if (KEY[k]) return KEY[k];
    let m = /^prices\.pct\.(\d)$/.exec(k); if (m) return "הנחת השקה ל" + (m[1] === "1" ? "אימון בודד" : "כרטיסייה של " + m[1]);
    m = /^topics\.hide\.(\d+)$/.exec(k); if (m) return "שיעורי הבית של נושא " + m[1];
    m = /^prices\.(reg|fix)\.(\d)-(\d)$/.exec(k); if (m) return (m[1] === "reg" ? "מחיר רגיל" : "מחיר השקה") + " " + LV[+m[2]] + ", " + (m[3] === "1" ? "אימון בודד" : "כרטיסייה של " + m[3]);
    return k;
  };
  const val = (v) => (v === true ? "כן" : v === false ? "לא" : v === null || v === undefined || v === "" ? "ברירת המחדל" : L(v));
  const tm = (v) => (v === -1 || v === null || v === undefined ? "אין" : v === 0 ? "ללא תאריך סיום" : fd(v));
  const ACT = { toggle: "חסימה או שחרור", "bots/extend": "הארכת הבוטים והדוח", "bots/setexpiry": "תאריך סיום לבוטים ולדוח", extend: "הארכת המעבדה", setexpiry: "תאריך סיום למעבדה",
    tier: "שינוי רמה", rename: "שינוי שם", delete: "מחיקת תלמיד", password: "סיסמה חדשה", promote: "הפיכה למאמן" };
  function logText(x) {
    const f = x.from || {}, t = x.to || {};
    if (x.what === "cfg" && /^topics\.hide\./.test(x.key)) { const v = (y) => (y === true ? "מוסתר" : "מוצג לתלמידים"); return "שינוי הגדרה: " + H(keyHe(x.key)) + " מ-" + v(x.from) + " ל-" + v(x.to); }
    if (x.what === "cfg") return "שינוי הגדרה: " + H(keyHe(x.key)) + " מ-" + val(x.from) + " ל-" + val(x.to);
    if (x.what === "credit") return (t.add > 0 ? "טעינה ידנית: " + t.add + " אימונים" : "הורדה ידנית: " + Math.abs(t.add || 0) + " אימונים") + " ברמת " + H(LV[t.lv] || "") + (t.exp ? ", בתוקף עד " + fd(t.exp) : "") + " (יתרה " + (f.n || 0) + " ל-" + (t.n || 0) + ")";
    if (x.what === "gift") return t.st === "wait" ? "מתנה שמורה: האימון ייטען בכניסה הראשונה עם Google" : "מתנה: אימון אחד ברמת " + H(LV[t.lv] || "");
    if (x.what === "gift-out") return "הוסר מרשימת המתנות" + (t.back ? ", והאימון הורד מהכרטיסייה" : "");
    if (x.what === "gift-link") return "קישור חדש לקבוצה";
    if (x.what === "trial") return "נפתח ניסיון עם הקנייה" + (t.trial ? " עד " + fd(t.trial) : "") + (t.what === "all" ? " (כולל המעבדה)" : " (בוטים ודוח)");
    if (x.what === "access") return "נפתחו הבוטים והדוח עם הכרטיסייה" + (t.bots ? " עד " + fd(t.bots) : "") + (t.trial ? ", וניסיון עד " + fd(t.trial) : "");
    if (x.what === "trial-off") return "הניסיון שנפתח עם הקנייה נסגר" + (f.trial ? " (היה עד " + fd(f.trial) + ")" : "");
    if (x.what === "access-off") return "ירדו ימי הבוטים והדוח שנפתחו עם הכרטיסייה" + (t.bots > 0 ? ", פתוח עד " + fd(t.bots) : "");
    if (x.what === "mail") return "מייל הפתיחה: " + (t.ok ? "נשלח" : t.kept ? "מחכה ויישלח לבד" : "לא נשלח");
    if (x.what === "sample") return "סיכום לדוגמה: " + (t.ok ? "נשלח" : "לא נשלח");
    if (x.what === "note") return "הערה: " + H(t.text || "");
    if (x.what === "owner-admin") return "כניסה למרכז הניהול מתוך כניסת המאמן";
    if (x.what === "player") {
      const parts = [];
      if ("disabled" in t) parts.push(t.disabled ? "חסימה" : "שחרור");
      if ("tier" in t) parts.push("רמה מ-" + H(LV[f.tier] || "-") + " ל-" + H(LV[t.tier] || "-"));
      if ("botsUntil" in t) parts.push("בוטים ודוח מ-" + tm(f.botsUntil) + " ל-" + tm(t.botsUntil));
      if ("subUntil" in t) parts.push("מעבדה מ-" + tm(f.subUntil) + " ל-" + tm(t.subUntil));
      if ("name" in t) parts.push("שם מ-" + H(f.name) + " ל-" + H(t.name));
      return H(ACT[x.act] || x.act || "") + (parts.length ? ": " + parts.join(", ") : "");
    }
    return H(x.what);
  }
  const who = (x) => (x.name ? H(x.name) : "") + (x.email ? (x.name ? " · " : "") + L(x.email) : "") || (x.user ? L(x.user) : "");

  /* ---------- settings ---------- */
  let CF = null, GF = null;
  const num = (id) => { const v = $(id).value.trim(); return v === "" ? "" : +v; };
  const ck = (id, on, t) => `<label class="crm-ck"><input type="checkbox" id="${id}"${on ? " checked" : ""}>${t}</label>`;
  const fld = (id, t, v, type, extra) => `<div class="f">${t}<input id="${id}" type="${type || "number"}" value="${H(v == null ? "" : v)}"${extra || ""}></div>`;
  const why = (id) => `<div class="f" style="flex:2">סיבה (לא חובה)<input id="${id}" maxlength="200"></div>`;
  const save = (fn, id) => `<button class="go" style="width:auto;margin:0;padding:10px 22px" onclick="CRM.${fn}()">שמירה</button></div><div class="crm-ok" id="${id}"></div>`;
  async function loadCfg() {
    const [d, g] = await Promise.all([aget("/api/admin/cfg"), aget("/api/admin/gift")]);
    if (!d.ok || !g.ok) { $("cfgbox").innerHTML = '<div class="card e">' + H(d.error || g.error || "שגיאה") + "</div>"; return; }
    CF = d; GF = g; const c = d.cfg, T = c.trial, C = c.card, V = d.eff.valid, P = c.prices;
    const pk = (n) => (n === 1 ? "אימון בודד" : "כרטיסייה של " + n);
    const prRow = (lv) => "<tr><td><b>" + H(LV[lv]) + "</b></td>" + [1, 4, 8].map((n) => {
      const k = lv + "-" + n, reg = P.reg[k] || "", fix = P.fix[k] || "", pct = +P.pct[n] || 0, calc = reg && pct ? Math.round(reg * (1 - pct / 100)) : "";
      return `<td><input type="number" min="0" id="pr_reg_${k}" value="${H(reg)}" placeholder="רגיל"> <input type="number" min="0" id="pr_fix_${k}" value="${H(fix)}" placeholder="${H(calc || "השקה")}"></td>`;
    }).join("") + "</tr>";
    const pub = (d.prices.items || []).map((x) => H(x.levelHe) + " " + H(pk(x.sessions)) + ": " + L(x.price + " ₪") + (x.off ? " (" + x.off + "% הנחה)" : "")).join(" · ");
    const giftRows = (g.list || []).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0)).map((x, i) => `<tr><td>${i + 1}</td><td>${H(x.name || "-")}</td><td>${L(x.email || "-")}</td><td>${fdt(x.ts)}</td>
      <td>${x.st === "given" ? '<span class="st a">נטען ' + fd(x.given) + "</span>" : x.st === "wait" ? '<span class="st t">שמור, ייטען בכניסה</span>' : '<span class="st x">הוסר</span>'}</td>
      <td class="crm-small">${{ quiz: "מהשאלון", link: "מהקישור", admin: "ידני" }[x.src] || ""}</td><td>${x.st !== "out" ? `<button class="b r" onclick="CRM.giftOut('${A(x.id)}')">הסרה</button>` : ""}</td></tr>`).join("");
    $("cfgbox").innerHTML = `<div class="g2">
<div class="card"><h2>ניסיון עם קנייה</h2><div class="sm">כל קנייה או טעינה ידנית פותחת פעם אחת בחשבון את המשחק מול הבוטים ואת דוח הניתוח. אימון מתנה לא פותח ניסיון.</div>
${ck("t_on", T.on, "פעיל")}${ck("t_lab", T.lab, "כולל את המעבדה")}<div class="row">${fld("t_days", "ימים", T.days, "number", ' min="1" max="60"')}${fld("t_until", "לקניות עד", T.until, "date")}${fld("t_max", "מקסימום חשבונות (0 = בלי הגבלה)", T.max || 0, "number", ' min="0"')}</div>
<div class="sm" style="margin-top:6px">נפתחו עד עכשיו: ${d.trialUsed}</div><div class="row" style="margin-top:8px">${why("t_why")}${save("saveTrial", "t_ok")}</div>
<div class="card"><h2>גישה לבוטים ולדוח עם כרטיסייה</h2><div class="sm">הימים נספרים מיום הקנייה ונוספים על מה שנשאר. חל על קניות מהתאריך שנבחר.</div>
${ck("c_on", C.on, "פעיל")}<div class="row">${fld("c_from", "מתאריך", C.from, "date")}${fld("c_d4", "כרטיסייה של 4: ימים", C.d4, "number", ' min="0"')}${fld("c_d8", "כרטיסייה של 8: ימים", C.d8, "number", ' min="0"')}${fld("c_d1", "אימון בודד: ימים (0 = בלי)", C.d1, "number", ' min="0"')}</div>
<div class="row" style="margin-top:8px">${why("c_why")}${save("saveCard", "c_ok")}</div>
<div class="card"><h2>תוקף אימונים בכרטיסייה</h2><div class="sm">נספר בחודשים מיום הקנייה, עד סוף היום. חל על טעינות חדשות, ומה שכבר נטען נשאר עם התוקף שלו. 0 = בלי תפוגה. לימי הגישה לבוטים ולדוח יש הגדרה נפרדת.</div>
<div class="row">${fld("v_m1", "אימון בודד: חודשים", V[1] || 0, "number", ' min="0" max="36"')}${fld("v_m4", "כרטיסייה של 4: חודשים", V[4] || 0, "number", ' min="0" max="36"')}${fld("v_m8", "כרטיסייה של 8: חודשים", V[8] || 0, "number", ' min="0" max="36"')}</div>
<div class="row" style="margin-top:8px">${why("v_why")}${save("saveValid", "v_ok")}</div>
<div class="card"><h2>מינימום שחקנים לאימון</h2><div class="sm">נבדק ב-09:00 ביום האימון. פחות מזה, האימון מתבטל והאימונים חוזרים לכרטיסייה.</div>
<div class="row">${fld("m_n", "שחקנים", d.eff.minPlayers, "number", ' min="2" max="8"')}</div><div class="row" style="margin-top:8px">${why("m_why")}${save("saveMin", "m_ok")}</div>
</div>
<div class="card"><h2>${H(g.max)} הראשונים מהקבוצה: אימון תרגול מתנה</h2><div class="sm">מי שנכנס מהקישור ועושה את השאלון מקבל אימון תרגול אחד מתנה ברמה שלו. מקום נשמר לפי סדר סיום השאלון, והאימון נטען בכניסה הראשונה עם Google. המתנה לא פותחת ניסיון.</div>
${ck("g_on", g.on, "פעיל")}<div class="row">${fld("g_max", "כמה מתנות", g.max, "number", ' min="0" max="500"')}${why("g_why")}${save("saveGift", "g_ok")}
<div class="note">נוצלו <b>${g.used}</b> מתוך <b>${g.max}</b></div>
<div class="ln"><b>הקישור לקבוצה</b><span class="ex" style="flex:1;margin:0 10px">${g.link ? L(g.link) : "עוד לא נוצר קישור"}</span>${g.link ? `<button class="b" onclick="cp('${A(g.link)}')">העתקה</button>` : ""}<button class="b g" onclick="CRM.giftLink()">${g.link ? "קישור חדש" : "יצירת קישור"}</button></div>
<div class="row" style="margin-top:10px"><div class="f" style="flex:2">הוספה ידנית: מייל של חשבון Google<input id="g_add" dir="ltr" placeholder="name@gmail.com"></div><div class="f">רמה (למי שעוד לא נכנס)<select id="g_lv"><option value="0">לפי השאלון</option><option value="1">בסיס</option><option value="2">מתקדמים</option><option value="3">טופ</option></select></div><button class="b g" onclick="CRM.giftAdd()">הוספה</button></div><div class="crm-ok" id="g_ok2"></div>
<table style="margin-top:8px"><thead><tr><th>#</th><th>שם</th><th>מייל</th><th>סיום השאלון</th><th>מצב</th><th>מקור</th><th></th></tr></thead><tbody>${giftRows || '<tr><td colspan="7" class="sm">עוד אין אף אחד ברשימה</td></tr>'}</tbody></table></div>
<div class="card crm-pr"><h2>מחירון לאתר</h2><div class="sm">מחיר רגיל, ומחיר השקה בין שני התאריכים: מחיר קבוע אם מילאת, אחרת המחיר הרגיל פחות אחוז ההנחה, מעוגל לשקל. האתר לוקח את המחירון מ-${L(location.origin + "/api/public/prices")}.</div>
<div class="row">${fld("p_from", "השקה מתאריך (ריק = מעכשיו)", P.from, "date")}${fld("p_to", "השקה עד תאריך", P.to, "date")}${fld("p_1", "הנחה לאימון בודד (%)", P.pct[1], "number", ' min="0" max="90"')}${fld("p_4", "הנחה לכרטיסייה של 4 (%)", P.pct[4], "number", ' min="0" max="90"')}${fld("p_8", "הנחה לכרטיסייה של 8 (%)", P.pct[8], "number", ' min="0" max="90"')}</div>
<table style="margin-top:10px;min-width:560px"><thead><tr><th>רמה</th><th>אימון בודד: רגיל · השקה</th><th>כרטיסייה של 4: רגיל · השקה</th><th>כרטיסייה של 8: רגיל · השקה</th></tr></thead><tbody>${[1, 2, 3].map(prRow).join("")}</tbody></table>
<div class="note">${d.prices.launch.on ? "מחירי ההשקה פעילים עכשיו." : "מחירי ההשקה לא פעילים עכשיו."} ${pub ? "האתר מקבל: " + pub : "עוד לא מולאו מחירים."}</div>
<div class="row" style="margin-top:8px">${why("p_why")}${save("savePrices", "p_ok")}</div>
<div class="card"><h2>שיעורי בית לפי נושא</h2><div class="sm">אחרי כל אימון עם נושא, התלמידים שישבו בו מקבלים את השאלות של הנושא ברמה שלהם במעבדה, עם 7 ימים להגשה. נושא שמוסתר כאן לא נפתח לתלמידים ולא נשלח אחרי אימון. המאמנים עדיין רואים אותו.</div>
<table style="margin-top:8px"><thead><tr><th>מוצג לתלמידים</th><th>נושא</th><th>רמות</th><th>שאלות לפי רמה</th></tr></thead><tbody>${(d.topics || []).map((t) => `<tr><td><input type="checkbox" id="tq_${t.id}"${c.topics && c.topics.hide && c.topics.hide[t.id] ? "" : " checked"}></td><td><b>${H(t.id + ". " + t.title)}</b></td><td class="crm-small">${t.levels.map((l) => H(LV[l])).join(", ")}</td><td class="crm-small">${t.levels.map((l) => H(LV[l]) + ": " + (t.n[l] || 0)).join(" · ")}</td></tr>`).join("")}</tbody></table>
<div class="row" style="margin-top:8px">${why("tq_why")}${save("saveTopics", "tq_ok")}</div>
<div class="card"><h2>מייל סיכום לדוגמה</h2><div class="sm">שולח את מייל הסיכום שתלמיד מקבל אחרי אימון, עם תלמיד וידיים לדוגמה, כדי לראות איך הוא נראה. הקישור במייל פותח עמוד סיכום לדוגמה.</div>
<div class="row" style="margin-top:8px"><div class="f" style="flex:2">לכתובת (ריק = תיבת OUTPLAY)<input id="sm_to" dir="ltr" placeholder="name@gmail.com"></div><button class="b g" onclick="CRM.sample()">שליחת סיכום לדוגמה</button><span id="sm_ok" class="sm"></span></div></div>`;
  }
  async function put(cfg, whyId, okId) {
    const r = await api("/api/admin/cfg", { cfg, why: $(whyId).value });
    $(okId).style.color = r.ok ? "#4be584" : "#ff9a88";
    $(okId).textContent = r.ok ? (r.changed ? "נשמר (" + r.changed + " שינויים נכתבו ביומן)" : "אין שינוי") : r.error || "שגיאה";
    if (r.ok && r.changed) setTimeout(loadCfg, 900);
  }
  const CRM = (window.CRM = {});
  CRM.saveTrial = () => put({ trial: { on: $("t_on").checked, lab: $("t_lab").checked, days: num("t_days"), until: $("t_until").value, max: num("t_max") || 0 } }, "t_why", "t_ok");
  CRM.saveCard = () => put({ card: { on: $("c_on").checked, from: $("c_from").value, d1: num("c_d1") || 0, d4: num("c_d4") || 0, d8: num("c_d8") || 0 } }, "c_why", "c_ok");
  CRM.saveValid = () => put({ valid: { m1: num("v_m1") || 0, m4: num("v_m4") || 0, m8: num("v_m8") || 0 } }, "v_why", "v_ok");
  CRM.saveMin = () => put({ minPlayers: num("m_n") }, "m_why", "m_ok");
  CRM.saveTopics = () => { const hide = {}; for (const t of CF.topics || []) if (!$("tq_" + t.id).checked) hide[t.id] = true; put({ topics: { hide } }, "tq_why", "tq_ok"); };
  CRM.saveGift = () => put({ gift: { on: $("g_on").checked, max: num("g_max") || 0 } }, "g_why", "g_ok");
  CRM.savePrices = () => {
    const reg = {}, fix = {};
    for (const lv of [1, 2, 3]) for (const n of [1, 4, 8]) { const k = lv + "-" + n; reg[k] = num("pr_reg_" + k) || null; fix[k] = num("pr_fix_" + k) || null; }
    put({ prices: { from: $("p_from").value, to: $("p_to").value, pct: { 1: num("p_1") || 0, 4: num("p_4") || 0, 8: num("p_8") || 0 }, reg, fix } }, "p_why", "p_ok");
  };
  CRM.sample = async () => {
    const o = $("sm_ok"); o.style.color = ""; o.textContent = "שולח...";
    const r = await api("/api/admin/mail/sample", { to: $("sm_to").value.trim() });
    o.style.color = r.ok ? "#4be584" : "#ff9a88";
    o.innerHTML = r.ok ? "נשלח ל-" + L(r.to) + ' · <a href="' + A(r.url) + '" target="_blank" rel="noopener" style="color:#22D160;font-weight:700">לעמוד הסיכום לדוגמה</a>' : H(r.error || "שגיאה");
  };
  CRM.giftLink = async () => {
    if (GF && GF.link && !confirm("ליצור קישור חדש? הקישור הקודם יפסיק לשמור מקומות. מי שכבר ברשימה נשאר.")) return;
    const r = await api("/api/admin/gift/link", {}); if (!r.ok) return alert(r.error || "שגיאה"); loadCfg();
  };
  CRM.giftAdd = async () => {
    const em = $("g_add").value.trim(); if (!em) return;
    const r = await api("/api/admin/gift/add", { email: em, level: +$("g_lv").value, why: $("g_why").value });
    $("g_ok2").style.color = r.ok ? "#4be584" : "#ff9a88"; $("g_ok2").textContent = r.ok ? (r.given ? "האימון נטען לכרטיסייה ונשלח מייל" : "נשמר: האימון ייטען בכניסה הראשונה עם Google") : r.error || "שגיאה";
    if (r.ok) setTimeout(loadCfg, 900);
  };
  CRM.giftOut = async (id) => {
    const w = prompt("להסיר מרשימת המתנות? אם האימון כבר נטען ועוד לא נוצל, הוא יורד מהכרטיסייה.\nסיבה (לא חובה):", ""); if (w === null) return;
    const r = await api("/api/admin/gift/remove", { id, why: w }); if (!r.ok) return alert(r.error || "שגיאה"); loadCfg();
  };

  /* ---------- the action log ---------- */
  const GROUP = { "": "הכל", cfg: "הגדרות", credit: "טעינות", gift: "מתנות", player: "תלמידים", sys: "פתיחה בקנייה", note: "הערות" };
  let LOGF = "";
  async function loadLog() {
    const d = await aget("/api/admin/log"); if (!d.ok) { $("logbox").innerHTML = '<div class="card e">' + H(d.error || "שגיאה") + "</div>"; return; }
    const q = ($("lg_q") && $("lg_q").value.trim().toLowerCase()) || "";
    const rows = d.list.filter((x) => !LOGF || (LOGF === "gift" ? /^gift/.test(x.what) : LOGF === "sys" ? x.what === "trial" || x.what === "access" : x.what === LOGF))
      .filter((x) => !q || [x.name, x.email, x.user, x.why, x.key].some((v) => String(v || "").toLowerCase().includes(q)));
    const sel = Object.entries(GROUP).map(([k, t]) => `<option value="${k}"${k === LOGF ? " selected" : ""}>${t}</option>`).join("");
    $("logbox").innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">יומן פעולות</h2><div class="row"><div class="f"><select id="lg_f" onchange="CRM.logFilter(this.value)">${sel}</select></div><div class="f"><input id="lg_q" placeholder="חיפוש: שם, מייל, סיבה" value="${H(q)}" oninput="CRM.logSearch()"></div></div></div>
<table style="margin-top:8px"><thead><tr><th>מתי</th><th>מי</th><th>מה</th><th>תלמיד</th><th>סיבה</th></tr></thead><tbody>${rows.slice(0, 400).map((x) => `<tr><td>${fdt(x.t)}</td><td>${x.by === "system" ? '<span class="sm">אוטומטי</span>' : "מנהל"}</td><td>${logText(x)}</td><td>${x.email || x.user ? `<span class="crm-nm" onclick="CRM.card('${A(x.user || "")}','${A(x.email || "")}')">${who(x)}</span>` : ""}</td><td class="crm-small">${H(x.why || "")}</td></tr>`).join("") || '<tr><td colspan="5" class="sm">אין פעולות להצגה</td></tr>'}</tbody></table></div>`;
    const qi = $("lg_q"); if (qi && q) { qi.focus(); qi.setSelectionRange(q.length, q.length); }
  }
  let lgT = null;
  CRM.logFilter = (v) => { LOGF = v; loadLog(); };
  CRM.logSearch = () => { clearTimeout(lgT); lgT = setTimeout(loadLog, 250); };

  /* ---------- search and the student card ---------- */
  let PL = null;
  async function enhancePlayers() {
    const tb = $("prow"); if (!tb) return;
    const d = await aget("/api/admin/players"); if (!d.ok) return; PL = d;
    const card = tb.closest(".card");
    if (!$("crm_q")) {
      const inp = document.createElement("input"); inp.id = "crm_q"; inp.className = "crm-q"; inp.placeholder = "חיפוש תלמיד: שם, מייל או טלפון";
      inp.oninput = filterPlayers; card.querySelector("h2").after(inp);
      tb.addEventListener("click", (e) => { const td = e.target.closest("td"); if (!td || td.cellIndex !== 0 || e.target.closest("button,summary,details")) return; const tr = td.parentElement, u = tr.cells[1] && tr.cells[1].textContent.trim(); if (u) CRM.card(u, ""); });
      const pc = document.createElement("div"); pc.className = "card"; pc.id = "crm_pend"; card.after(pc);
    }
    for (const tr of tb.rows) if (tr.cells.length > 1) tr.cells[0].classList.add("crm-nm");
    const pend = d.pending || [];
    $("crm_pend").innerHTML = `<h2>קנו ועוד לא נכנסו <span class="sm">(${pend.length})</span></h2>` + (pend.length ? `<table><thead><tr><th>שם</th><th>מייל</th><th>טלפון</th><th>כרטיסייה</th></tr></thead><tbody>${pend.map((x) => `<tr data-q="${H((x.name + " " + x.email + " " + (x.phone || "")).toLowerCase())}"><td class="crm-nm" onclick="CRM.card('','${A(x.email)}')">${H(x.name || "-")}</td><td>${L(x.email)}</td><td>${L(x.phone || "-")}</td><td>${[1, 2, 3].filter((l) => x.cards[l]).map((l) => '<span class="st t">' + LV[l] + ": " + x.cards[l] + "</span>").join(" ")}</td></tr>`).join("")}</tbody></table>` : '<div class="sm">אין</div>');
    filterPlayers();
  }
  function filterPlayers() {
    const q = ($("crm_q") ? $("crm_q").value : "").trim().toLowerCase(), qd = q.replace(/[^0-9]/g, ""), by = {};
    for (const x of (PL && PL.list) || []) by[x.user] = (x.name + " " + x.user + " " + (x.google || "") + " " + (x.phone || "")).toLowerCase();
    const hit = (s) => !q || s.includes(q) || (qd.length >= 3 && s.replace(/[^0-9]/g, "").includes(qd));
    for (const tr of $("prow").rows) { const u = tr.cells[1] && tr.cells[1].textContent.trim(); if (u) tr.style.display = hit(by[u] || tr.textContent.toLowerCase()) ? "" : "none"; }
    const pt = $("crm_pend"); if (pt) for (const tr of pt.querySelectorAll("tbody tr")) tr.style.display = hit(tr.dataset.q || "") ? "" : "none";
  }
  const SRC = { trial: "ניסיון מקנייה", card: "כרטיסייה", admin: "מנהל", sub: "מנוי", lab: "כמו המעבדה", noend: "ללא תאריך סיום" };
  const MINE = { booked: "שריין מקום", cancelled: "ביטל", refunded: "האימון בוטל והוחזר לכרטיסייה", "wl-waiting": "ברשימת המתנה", "wl-offered": "קיבל הצעה מרשימת המתנה", "wl-accepted": "אישר מרשימת המתנה", "wl-expired": "לא אישר בזמן", "wl-left": "יצא מרשימת המתנה", "wl-closed": "האימון בוטל" };
  const WHY = { pay: "תשלום", admin: "טעינה ידנית", book: "שריון", cancel: "ביטול", min: "האימון בוטל, לא היה מינימום", coach: "המאמן ביטל את האימון", expired: "פג תוקף", gift: "מתנה", "gift-undo": "מתנה שהוסרה" };
  let CUR = null;
  // games against the bots: the last games, the average score of the last 5 against the 5 before, the leak that comes back
  const pc = (x) => (x && x[1] ? Math.round((100 * x[0]) / x[1]) + "%" : "-");
  function bgCard(list) {
    if (!list.length) return '<h3>משחקים מול בוטים</h3><div class="sm">עוד לא שיחק מול הבוטים (נשמרים משחקים של 10 ידיים ומעלה)</div>';
    const sc = list.filter((g) => g.sc != null), av = (a) => (a.length ? Math.round(a.reduce((s, g) => s + g.sc, 0) / a.length) : null), a5 = av(sc.slice(0, 5)), b5 = av(sc.slice(5, 10));
    const cnt = {}; list.slice(0, 10).forEach((g) => (g.lk || []).forEach((l) => { cnt[l.k] = cnt[l.k] || { n: 0, he: l.he }; cnt[l.k].n++; }));
    const rep = Object.values(cnt).sort((x, y) => y.n - x.n)[0];
    return `<h3>משחקים מול בוטים</h3><div class="sm">${list.length} משחקים${a5 != null ? " · ציון ממוצע " + (sc.length === 1 ? "במשחק האחרון" : "ב-" + Math.min(5, sc.length) + " האחרונים") + ": " + a5 : ""}${b5 != null ? " (" + (sc.length === 6 ? "במשחק שלפניהם" : "ב-" + Math.min(5, sc.length - 5) + " שלפניהם") + ": " + b5 + ")" : ""}${rep && rep.n >= 2 ? " · ליק שחוזר: " + H(rep.he) + " (" + rep.n + " מתוך " + Math.min(10, list.length) + ")" : ""}</div>
<table><thead><tr><th>מתי</th><th>ידיים</th><th>ציון</th><th>טעויות</th><th>הפסד בטעויות</th><th>VPIP / PFR</th><th>הליק הראשון</th></tr></thead><tbody>${list.slice(0, 10).map((g) => `<tr><td>${fdt(g.ts)}</td><td>${L(g.hands)}</td><td>${g.sc == null ? "-" : L(g.sc)}</td><td>${L(g.mis)}</td><td>${g.bb ? L(g.bb + "BB") : "0"}</td><td>${L(pc(g.st && g.st.vpip) + " / " + pc(g.st && g.st.pfr))}</td><td>${H((g.lk && g.lk[0] && g.lk[0].he) || "-")}${g.cash ? ' <span class="crm-small">קאש</span>' : ""}</td></tr>`).join("")}</tbody></table>`;
  }
  CRM.card = async (user, email) => {
    const d = await aget("/api/admin/player/card?" + (user ? "user=" + encodeURIComponent(user) : "email=" + encodeURIComponent(email)));
    if (!d.ok) return alert(d.error || "שגיאה"); CUR = d;
    let ov = $("crm_ov"); if (!ov) { ov = document.createElement("div"); ov.id = "crm_ov"; ov.className = "crm-ov"; ov.onclick = (e) => { if (e.target === ov) ov.remove(); }; document.body.appendChild(ov); }
    const q = d.quiz, bk = d.book || { cards: { 1: 0, 2: 0, 3: 0 }, lots: [], ledger: [], sessions: [] }, bo = d.bots, lab = d.lab, U = A(d.user), E = A(d.email);
    const accTxt = (x, what) => !x ? "-" : x.open ? (x.noEnd ? "פתוח, ללא תאריך סיום" : "פתוח עד " + fd(x.until)) + (x.trial ? " (ניסיון)" : "") : x.until ? "נסגר ב-" + fd(x.until) : "סגור";
    ov.innerHTML = `<div class="crm-pn"><button class="b crm-x" onclick="document.getElementById('crm_ov').remove()">סגירה</button>
<h2 style="margin:0 0 4px">${H(d.name || d.email || d.user)}</h2><div class="sm">${d.email ? L(d.email) : ""}${d.phone ? " · " + L(d.phone) : ""}${d.user ? " · משתמש " + L(d.user) : " · עוד לא נכנס לפלטפורמה"}${d.disabled ? ' · <span class="st x">חסום</span>' : ""}</div>
<div class="crm-g" style="margin-top:12px"><div>רמה<b>${H(LV[d.tier] || (q ? LV[q.level] : "") || "-")}</b></div><div>נרשם<b>${d.created ? fd(d.created) : "-"}</b></div><div>כניסה אחרונה<b>${d.last ? fdt(d.last) : "-"}</b></div>
<div>בוטים ודוח הניתוח<b>${accTxt(bo)}</b>${bo && bo.open && SRC[bo.src] ? '<span class="crm-small">מקור: ' + SRC[bo.src] + "</span>" : ""}</div><div>מעבדה<b>${accTxt(lab)}</b></div>
<div>ניסיון<b>${d.trial ? fd(d.trial.start) + " עד " + fd(d.trial.until) : "לא נפתח"}</b>${d.trial ? '<span class="crm-small">' + (d.trial.what === "bots" ? "בוטים ודוח" : "כולל המעבדה") + "</span>" : ""}</div>
<div>מתנה מהקבוצה<b>${d.gift ? (d.gift.st === "given" ? "נטענה " + fd(d.gift.given) : d.gift.st === "wait" ? "שמורה" : "הוסרה") : "-"}</b></div>
<div>כרטיסייה<b>${[1, 2, 3].filter((l) => bk.cards[l]).map((l) => LV[l] + ": " + bk.cards[l]).join(" · ") || "ריקה"}</b></div>${d.google && d.mail && d.mail.on ? `<div>מייל הפתיחה<b>${d.mail.welcomed ? "נשלח " + fd(d.mail.welcomed) : d.mail.list.wait.some((x) => x.kind === "welcome") ? "מחכה, יישלח לבד" : "לא נשלח"}</b></div>` : ""}</div>
${d.mail && (d.mail.list.wait.length || d.mail.list.dead.length) ? `<div class="sm" style="margin-top:8px">${d.mail.list.wait.map((x) => "מחכה ויישלח לבד: " + H(x.subject) + " (" + fdt(x.at) + ")").concat(d.mail.list.dead.map((x) => "לא נשלח: " + H(x.subject) + ". " + H(x.why) + " (" + fdt(x.at) + ")")).join("<br>")}</div>` : ""}
${q ? `<h3>שאלון</h3><div class="sm">${fdt(q.ts)} · רמה ${H(LV[q.level] || "-")}${q.score ? " · ציון " + L(q.score) : ""}${q.parts ? " · " + L(q.parts.a + "/" + q.parts.b + "/" + q.parts.c) : ""}${q.topics.length ? "<br>נושאים: " + q.topics.map(LR).join(" · ") : ""}</div>` : ""}
<h3>פעולות</h3><div class="row"><div class="f" style="flex:2">סיבה (נכתבת ביומן)<input id="cw" maxlength="200"></div></div>
<div class="row" style="margin-top:8px"><div class="f">רמה<select id="cl"><option value="1">בסיס</option><option value="2">מתקדמים</option><option value="3">טופ</option></select></div><div class="f">אימונים (מינוס = הורדה)<input id="cn" type="number" value="4"></div><div class="f">תוקף בימים (ריק = לפי הכרטיסייה)<input id="cd" type="number" min="0"></div><button class="b g" onclick="CRM.cCredit()" ${d.email ? "" : "disabled"}>טעינה לכרטיסייה</button></div>
${d.user ? `<div class="row" style="margin-top:8px"><button class="b g" onclick="CRM.cAct('bots/extend',{days:30})">בוטים ודוח: \u2066+30\u2069 יום</button><button class="b" onclick="CRM.cBotsDate()">בוטים ודוח: תאריך סיום</button><button class="b" onclick="CRM.cTier()">שינוי רמה</button><button class="b ${d.disabled ? "" : "r"}" onclick="CRM.cAct('toggle',{})">${d.disabled ? "שחרור" : "חסימה"}</button>${d.gift ? "" : `<button class="b" onclick="CRM.cGift()">אימון מתנה</button>`}${d.google && d.mail && d.mail.on ? `<button class="b" onclick="CRM.cWelcome()">${d.mail.welcomed ? "מייל הפתיחה שוב" : "לשלוח את מייל הפתיחה"}</button>` : ""}</div>` : `<div class="row" style="margin-top:8px">${d.gift ? "" : `<button class="b" onclick="CRM.cGift()">אימון מתנה (ייטען בכניסה)</button>`}</div>`}
<div class="crm-ok" id="cok"></div>
<h3>אימונים</h3>${bk.sessions.length ? `<table><thead><tr><th>מתי</th><th>אימון</th><th>מאמן</th><th>מצב</th></tr></thead><tbody>${bk.sessions.map((s) => `<tr><td>${H(s.when)}</td><td>${H(s.title)}</td><td>${H(s.coach)}</td><td>${H(MINE[s.mine] || s.mine)}${s.status === "cancelled" ? ' <span class="sm">(האימון בוטל)</span>' : ""}</td></tr>`).join("")}</tbody></table>` : '<div class="sm">עוד לא שריין אימון</div>'}
${bk.lots.length ? `<h3>תוקף האימונים בכרטיסייה</h3><div class="sm">${bk.lots.map((x) => x.n + " ברמת " + H(LV[x.lv]) + (x.exp ? " עד " + fd(x.exp) : " בלי תפוגה")).join(" · ")}</div>` : ""}
<h3>היסטוריית הכרטיסייה</h3>${bk.ledger.length ? `<table><thead><tr><th>מתי</th><th>שינוי</th><th>רמה</th><th>למה</th></tr></thead><tbody>${bk.ledger.map((x) => `<tr><td>${fdt(x.t)}</td><td>${L((x.n > 0 ? "+" : "") + x.n)}</td><td>${H(LV[x.lv] || "")}</td><td>${H(WHY[x.why] || x.why)}${x.exp ? ' <span class="sm">בתוקף עד ' + fd(x.exp) + "</span>" : ""}${x.why === "admin" && x.ref ? ' <span class="sm">' + H(x.ref) + "</span>" : ""}</td></tr>`).join("")}</tbody></table>` : '<div class="sm">אין תנועות</div>'}
${d.user ? bgCard(d.bg || []) : ""}
<h3>הערות</h3><div class="row"><div class="f" style="flex:3"><input id="cnote" maxlength="1000" placeholder="הערה פנימית, רק במרכז הניהול"></div><button class="b g" onclick="CRM.cNote()">הוספה</button></div>
${(d.notes || []).map((n) => `<div class="ln"><span>${H(n.text)}</span><span class="sm">${fdt(n.t)}</span></div>`).join("")}
<h3>יומן</h3>${d.log.length ? `<table><tbody>${d.log.map((x) => `<tr><td>${fdt(x.t)}</td><td>${logText(x)}</td><td class="crm-small">${H(x.why || "")}</td></tr>`).join("")}</tbody></table>` : '<div class="sm">אין פעולות</div>'}</div>`;
    $("cl").value = String(d.tier || (q && q.level) || 1);
  };
  const reopen = (msg, ok) => { const u = CUR.user, e = CUR.email; CRM.card(u, e).then(() => { const o = $("cok"); if (o) { o.style.color = ok ? "#4be584" : "#ff9a88"; o.textContent = msg; } }); if (ok) loadPlayers(); };
  CRM.cAct = async (act, extra) => { const r = await api("/api/admin/player/" + act, Object.assign({ user: CUR.user, why: $("cw").value }, extra)); reopen(r.ok ? "נשמר" : r.error || "שגיאה", r.ok); };
  CRM.cBotsDate = () => { const v = prompt("תאריך סיום לבוטים ולדוח (YYYY-MM-DD)\n0 = ללא תאריך סיום, ריק = סגירה", CUR.bots && CUR.bots.until ? day(CUR.bots.until) : ""); if (v !== null) CRM.cAct("bots/setexpiry", { date: v }); };
  CRM.cTier = () => { const v = prompt("רמה: 1 בסיס, 2 מתקדמים, 3 טופ", String(CUR.tier || 1)); if (v !== null) CRM.cAct("tier", { tier: +v }); };
  CRM.cCredit = async () => {
    const n = Math.round(+$("cn").value), lv = +$("cl").value; if (!n) return;
    if (!confirm((n > 0 ? "לטעון " + n : "להוריד " + Math.abs(n)) + " אימונים ברמת " + LV[lv] + " ל-" + CUR.email + "?")) return;
    const r = await api("/api/book/admin/credit", { email: CUR.email, level: lv, n, days: $("cd").value, note: $("cw").value });
    reopen(r.ok ? r.msg : r.error || "שגיאה", r.ok);
  };
  CRM.cGift = async () => { const r = await api("/api/admin/gift/add", CUR.user ? { user: CUR.user, why: $("cw").value } : { email: CUR.email, why: $("cw").value }); reopen(r.ok ? (r.given ? (r.mail ? "האימון נטען ונשלח מייל" : "האימון נטען. המייל יישלח לבד כשהמיילים יחזרו לעבוד") : "נשמר: ייטען בכניסה הראשונה") : r.error || "שגיאה", r.ok); };
  CRM.cWelcome = async () => { const r = await api("/api/admin/mail/welcome", { user: CUR.user, why: $("cw").value }); reopen(r.ok ? "מייל הפתיחה נשלח" : r.kept ? "המייל נשמר ויישלח לבד. " + (r.error || "") : r.error || "שגיאה", r.ok); };
  CRM.cNote = async () => { const t = $("cnote").value.trim(); if (!t) return; const r = await api("/api/admin/player/note", CUR.user ? { user: CUR.user, text: t } : { email: CUR.email, text: t }); reopen(r.ok ? "ההערה נשמרה" : r.error || "שגיאה", r.ok); };

  CRM.load = () => {
    if ($("pn7") && $("pn7").classList.contains("on")) loadCfg();
    if ($("pn8") && $("pn8").classList.contains("on")) loadLog();
  };
  // after the students table is drawn: the search box, clickable names, and who bought with no account yet
  const lp = window.loadPlayers;
  if (typeof lp === "function") window.loadPlayers = async function () { const r = await lp.apply(this, arguments); try { await enhancePlayers(); } catch (e) {} return r; };
})();
