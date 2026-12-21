# חיבור האתר לפלטפורמה

כתובת הפלטפורמה: https://outplay-oycr.onrender.com

## 1. קישורי הרשמה (כפתור לכל רמה)
- בסיס: https://outplay-oycr.onrender.com/join/basic
- מתקדמים: https://outplay-oycr.onrender.com/join/advanced
- טופ: https://outplay-oycr.onrender.com/join/top

התלמיד נכנס עם Google ומקבל את הרמה ואת ימי הניסיון.

כפתור "כניסה לתלמידים" (תלמיד רשום) מפנה לכתובת הראשית: https://outplay-oycr.onrender.com

## 2. שליחת תוצאת השאלון (מהשרת של האתר בלבד)
- `POST https://outplay-oycr.onrender.com/api/site/quiz`
- Header: `Content-Type: application/json`
- Header: `X-Outplay-Signature: sha256=<HMAC-SHA256 hex של גוף הבקשה המדויק, במפתח SITE_SECRET>`
- הגוף:
```json
{
  "ts": 1797600000000,
  "name": "דנה כהן",
  "phone": "0501234567",
  "email": "dana@gmail.com",
  "level": "advanced",
  "answers": [{ "q": 1, "a": "B", "topic": "vs3bet", "ok": false }],
  "topics": ["vs3bet", "mdf"],
  "score": "24/34"
}
```

שדות:
- `ts`: זמן השליחה ב-ms. בקשה בת יותר מ-15 דקות נדחית.
- `level`: basic, advanced או top. שדה חובה.
- `name`: שדה חובה.
- `email`: לא חובה. מומלץ, כי לפיו מתבצעת ההתאמה בכניסה עם Google.
- `phone`: לא חובה. נשמר ומוצג בניהול.
- `answers`: לא חובה. תשובה שגויה בנושא מעלה את הנושא הזה בעדיפות.
- `topics`: לא חובה. נושאים שהאתר בחר, לפי סדר העדיפות.
- `score`: מומלץ. אפשר לשלוח מספר (14) או טקסט עם הציון מתוך הסה"כ ("24/34", ככה בדיוק: מספר, לוכסן, מספר). הציון נשמר ומוצג בניהול ליד השאלון.

### טווחי הציון: מקור אחד
הטווחים שקובעים את הרמה לפי הציון מוגדרים בניהול (תלמידים > טווחי ציון בשאלון). ברגע שהם מוגדרים, הרמה נקבעת לפי הציון ולא לפי `level` שהאתר שלח. אם נשלח ציון מתוך סה"כ אחר (למשל "16/17" או "50%") הוא מומר לסה"כ של הטווחים. בלי ציון, או לפני שהוגדרו טווחים, נשארת הרמה שהאתר שלח.
בתשובה: `level` הוא הרמה שנקבעה, `levelSent` מה שהאתר שלח, ו-`byScore` אומר אם הרמה נקבעה לפי הציון.
כדי שהאתר יציג בדיוק את אותם טווחים (למשל "מתקדמים: 14-25"), הוא קורא אותם מכאן במקום לשמור עותק משלו:
`GET https://<כתובת הפלטפורמה>/api/public/levels`
```json
{"ok":true,"set":true,"max":34,"levels":[{"level":"basic","he":"בסיס","from":0,"to":13},{"level":"advanced","he":"מתקדמים","from":14,"to":25},{"level":"top","he":"טופ","from":26,"to":34}]}
```
(המספרים כאן לדוגמה בלבד. `set: false` אומר שעוד לא הוגדרו טווחים.)

מזהי הנושאים לפי רמה:
- basic: whybet, plan, aggr, pre, odds, push
- advanced: bbdef, cbet, vs3bet, mdf, range, call
- top: solver, combo, deep, balance, pros

התשובה:
```json
{ "ok": true, "id": "…", "level": "advanced", "topics": ["…", "…", "…"], "signup": "https://outplay-oycr.onrender.com/join/advanced?q=…" }
```
הכי בטוח להפנות את התלמיד לכתובת `signup` שבתשובה. כך השאלון מותאם לו בוודאות.

בלי הקישור הזה, ההתאמה בכניסה הראשונה נעשית לפי המייל, ואם אין מייל, לפי שם זהה.

דוגמה ב-Node:
```js
const raw = JSON.stringify(body);
const sig = require("crypto").createHmac("sha256", process.env.SITE_SECRET).update(raw).digest("hex");
await fetch(URL, { method: "POST", headers: { "Content-Type": "application/json", "X-Outplay-Signature": "sha256=" + sig }, body: raw });
```
דוגמה ב-PHP:
```php
$raw = json_encode($body, JSON_UNESCAPED_UNICODE);
$sig = hash_hmac('sha256', $raw, getenv('SITE_SECRET'));
```

## 3. מנוי ששולם באתר (לחיבור התשלום, לא חובה עכשיו)
- `POST /api/site/subscription`, באותה חתימה.
- הגוף: `{ "ts": …, "email": "dana@gmail.com", "level": "advanced", "days": 30 }`. במקום `days` אפשר לשלוח `"until": "2027-02-01"`.
- `days` נוסף לזמן שנשאר במנוי.
- תלמיד שעוד לא נרשם מקבל את המנוי בכניסה הראשונה שלו.

## משתני סביבה ב-Render
- `SUBS_ON=1`: מפעיל את אכיפת המנויים.
- `SITE_SECRET`: מחרוזת אקראית ארוכה. אותו ערך מוגדר גם אצל דניאל.
- `WHATSAPP_URL`: קישור לקהילת הוואטסאפ.
- `TRIAL_DAYS`: ברירת מחדל 7. הערך 0 מכבה את הניסיון.
- `TRIAL_MAX`: למשל 25, להצעת "25 הראשונים". הערך 0 = בלי הגבלה.
- `SITE_URL`: ברירת מחדל https://outplaylab.co.il. לשם מפנים כפתורי "להצטרפות למנוי".
- `PUBLIC_URL=https://outplay-oycr.onrender.com`: מומלץ, כדי שהקישורים במיילים יהיו תמיד נכונים.
- `LEVEL_SIGNUP=0`: מכבה את קישורי הרמה, אם צריך.
