# שינוי חד-פעמי באתר: רשימת האימונים מהפלטפורמה

מטרה: לוח אימונים אחד. המאמנים פותחים אימונים רק בפלטפורמה (`/coach/sessions`), והאתר מציג אותם לבד. אין יותר הזנה ידנית של תאריכים באתר ואין קוד קבוע לחדר.

## מה האתר עושה
1. במקום רשימת התאריכים הקבועה, האתר טוען את האימונים הפתוחים:
   `GET https://<כתובת הפלטפורמה>/api/public/sessions?level=basic|advanced|top`
   (אפשר גם `level=1|2|3`, או בלי level לכל הרמות.)
2. לכל אימון מציגים: יום ושעה (`when`, כבר בעברית לפי שעון ישראל), רמה (`levelHe`), מאמן (`coach`), שם (`title`), ומקומות פנויים (`seats.left`).
3. כפתור "להרשמה" מפנה ל-`url` של האימון (דף ההרשמה בפלטפורמה). שם השחקן נכנס עם Google, רואה את היתרה בכרטיסייה ומשריין. האתר לא שומר שום דבר.
4. אם `seats.left` הוא 0: אם `waitlistOpen` הוא true כותבים "מלא, אפשר להיכנס לרשימת המתנה", אחרת "מלא".

## דוגמת תשובה
```json
{"ok":true,"tz":"Asia/Jerusalem","sessions":[
 {"id":"QY6d6Lcx","level":2,"levelKey":"advanced","levelHe":"מתקדמים","title":"הגנה מה-BB","coach":"דני",
  "start":"2027-01-05T10:00:00.000Z","end":"2027-01-05T12:00:00.000Z","when":"יום שלישי 5.1 בשעה 12:00",
  "status":"open","seats":{"min":3,"max":8,"booked":5,"left":3},"waitlistOpen":false,
  "url":"https://<כתובת הפלטפורמה>/book/QY6d6Lcx"}]}
```

## קוד לדוגמה (להדבקה בעמוד)
```html
<div id="op-sessions"></div>
<script>
fetch("https://<כתובת הפלטפורמה>/api/public/sessions?level=advanced").then(r => r.json()).then(d => {
  const box = document.getElementById("op-sessions");
  box.innerHTML = d.sessions.length ? "" : "כרגע אין אימונים פתוחים";
  for (const s of d.sessions) {
    const a = document.createElement("a"); a.href = s.url; a.target = "_blank";
    a.textContent = s.when + " · " + s.title + " · " + s.coach + " · " +
      (s.seats.left ? s.seats.left + " מקומות פנויים" : s.waitlistOpen ? "מלא, יש רשימת המתנה" : "מלא");
    box.appendChild(a); box.appendChild(document.createElement("br"));
  }
});
</script>
```

## הערות
- הרשימה מתעדכנת כל דקה (cache של 60 שניות).
- בתשובה אין שמות או מיילים של שחקנים.
- הדומיין של האתר צריך להיות מוגדר בפלטפורמה (`SITE_ORIGIN`), אחרת הדפדפן יחסום את הקריאה.
- הקנייה של הכרטיסייה נשארת באתר. אחרי שחברת הסליקה תחובר, היא תודיע לפלטפורמה על כל תשלום, והאימונים ייכנסו לחשבון של השחקן לפי המייל ששילם איתו. חשוב שבטופס התשלום השחקן ימלא את המייל של חשבון ה-Google שלו.
