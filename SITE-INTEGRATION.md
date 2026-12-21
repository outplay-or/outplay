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
  "score": "24/34",
  "parts": { "a": 2, "b": 14, "c": 8 },
  "track": "full"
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
- `parts`: מומלץ מאוד. הציון בכל חלק של השאלון: `a` רקע (0-4), `b` מושגים והחלטות (0-22), `c` קריאת יד (0-8). לפיו הפלטפורמה קובעת את הרמה לפי הכללים למטה.
- `track`: `"full"` למי שעבר את השער אחרי שאלה 5, `"basic"` למי שעבר למסלול הבסיס (5 שאלות יסוד, ציון מתוך 20). במסלול הבסיס הרמה תמיד בסיס, ואין צורך ב-`parts`.
- `score`: מומלץ. אפשר לשלוח מספר (14) או טקסט עם הציון מתוך הסה"כ ("24/34", ככה בדיוק: מספר, לוכסן, מספר). הציון נשמר ומוצג בניהול ליד השאלון.

### השיבוץ לרמות: מקור אחד
הכללים זהים לשאלון באתר, ומוגדרים בניהול (תלמידים > שיבוץ לרמות לפי השאלון):
- **טופ**: לפחות 28 מתוך 30 בחלקים ב' ו-ג', וגם 8 מתוך 8 בקריאת יד. מאמן מאשר בשיחה קצרה.
- **מתקדמים**: 24 ומעלה מתוך 34 (חלק א' נספר).
- **בסיס**: מתחת ל-24. בין 17 ל-23 בסיס עם הערה "קרוב למתקדמים".
- **מסלול הבסיס** (פחות מ-2 תשובות מלאות בשאלות 3-5): תמיד בסיס, ציון מתוך 20.

איך נקבעת הרמה:
- נשלחו `parts` (או `track: "basic"`): הרמה לפי הכללים. `level` שהאתר שלח נשמר לתיעוד.
- נשלחו רק ציון כולל ו-`level`: נשארת הרמה שהאתר שלח, בלי חישוב מחדש.
- נשלח רק ציון כולל, בלי `level`: מתקדמים או בסיס לפי הסף (טופ דורש את החלקים).

בתשובה: `level` הרמה שנקבעה, `levelSent` מה שהאתר שלח, `byRules` אם הרמה נקבעה לפי החלקים, `near` (קרוב למתקדמים), `topPending` (טופ, מאמן מאשר), `basicTrack`.
כדי שהאתר יציג בדיוק את אותם כללים, הוא קורא אותם מכאן במקום לשמור עותק משלו:
`GET https://<כתובת הפלטפורמה>/api/public/levels`
```json
{"ok":true,"set":true,"max":34,"parts":{"a":4,"b":22,"c":8},"basicTrackMax":20,
 "rules":{"top":{"bcMin":28,"bcOf":30,"cMin":8,"cOf":8,"coachConfirms":true},"advanced":{"totalMin":24},"basic":{"totalBelow":24,"nearFrom":17,"nearTo":23},"basicTrack":{"always":"basic","max":20}},
 "levels":[{"level":"basic","he":"בסיס","from":0,"to":23,"text":"..."},{"level":"advanced","he":"מתקדמים","from":24,"to":34,"text":"..."},{"level":"top","he":"טופ","from":null,"to":null,"text":"..."}]}
```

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
- `QUIZ_URL`: הכתובת של שאלון הרמות באתר. שחקן חדש שנכנס עם Google בלי קישור הרשמה רואה מסך "עוד אין לך חשבון" עם כפתור לשם, וחשבון לא נפתח. בלי הגדרה הכפתור מוביל ל-`SITE_URL/quiz.html` (היום `https://outplaylab.co.il/quiz.html`).
- שם המאמן שנשלח לאתר, במיילים ובהזמנות הוא שם התצוגה של חשבון המאמן במרכז הניהול. שינוי שם שם מתעדכן גם באימונים שכבר נפתחו.
- `parts`, `track` וסימני "קרוב למתקדמים" ו"טופ - מאמן מאשר" נשמרים גם בכרטיס התלמיד אחרי ההרשמה, ומוצגים ברשימת התלמידים במרכז הניהול.
- `PUBLIC_URL=https://outplay-oycr.onrender.com`: מומלץ, כדי שהקישורים במיילים יהיו תמיד נכונים.
- `LEVEL_SIGNUP=0`: מכבה את קישורי הרמה, אם צריך.
