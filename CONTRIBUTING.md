<div dir="rtl">

# المساهمة في قوت

شكرًا لاهتمامك! المشروع مكتوب بـ JavaScript عادي بلا مكتبات ولا خطوة بناء، فأي تعديل يظهر بمجرد تحديث الصفحة.

## وين تلقى الأشياء

| تبي تعدّل | الملف |
|---|---|
| الشاشات والمنطق | `js/app.js` (مقسّم بعناوين: الحالة، الصور، رسومات البكسل، الشاشات، الإضافة والذكاء الاصطناعي، Open Food Facts، التقارير، الأحداث) |
| الأيقونات والقطة | `SPR` في `js/app.js`: كل رسمة صفوف من الحروف، والأيقونات 12×12 (`#` لون النص، و`.` فراغ) |
| النصوص والترجمة | `js/i18n.js` |
| الألوان والتصميم | `css/styles.css` (الخطة والألوان كلها متغيرات في أول الملف) |
| الشعار | `tools/make_logo.py` ثم يولّد `icons/` و`js/brand.js` و`docs/logo-preview.png` |

## إضافة لغة

انسخ كتلة `en` في `js/i18n.js`، وترجم كل النصوص، وحدد `dir` (`rtl` أو `ltr`) و`locale` للتواريخ. تظهر اللغة تلقائيًا في الإعدادات.

- النصوص اللي فيها أعداد (مثل `days` و`n_piece`) مكتوبة بصيغ الجمع حسب `Intl.PluralRules`: `zero` `one` `two` `few` `many` `other`.
- في اللغات من اليمين لليسار، لف «الرقم + الوحدة اللاتينية» بـ `⁨…⁩` عشان يظهر `2,204 kcal` مو `kcal 2,204`.
- كلمات الكميات والوحدات اللي يفهمها «اكتب وش أكلت» في `NUMW` و`UNITW` و`DUALW` و`STOPW` داخل `js/app.js`.

## قبل إرسال التعديل

- إذا غيّرت أي ملف مذكور في `sw.js` فارفع قيمة `VERSION` فيه، عشان يوصل التحديث للمستخدمين.
- أي نص يكتبه المستخدم أو يجي من خدمة خارجية يمر عبر `esc()` قبل ما يدخل في HTML.
- الطلبات الخارجية بس لـ Open Food Facts والذكاء الاصطناعي اللي يختاره المستخدم، ولما يطلبها. كل شي ثاني يشتغل بدون إنترنت.
- جرّب: البداية، اكتب وش أكلت، إضافة طعام ووجبة بصورة، Open Food Facts، الإدخال اليدوي، الوزن، الماء، النشاط الرياضي، تمرين الحديد (تكرار آخر يوم ومجموعات كل عضلة)، حرق الساعة والعجز اليومي والأسبوعي، التقارير الثلاثة، التقييم، الطباعة، النسخ الاحتياطي، العربية والإنجليزية، وشاشة بعرض 320px.
- الاختبار الآلي: `pip install playwright && playwright install chromium && python3 tests/e2e.py`

</div>

---

## Contributing (English)

Qoot is plain JavaScript with no dependencies and no build step.

- **Screens and logic** live in `js/app.js`, **text** in `js/i18n.js`, **styles** in `css/styles.css` (the design plan and all colours are at the top).
- **Icons and the cat** are text grids in `SPR` in `js/app.js`; icons are 12×12 (`#` takes the text colour, `.` is empty).
- **Languages:** copy the `en` block in `js/i18n.js`, translate it, set `dir` and `locale`. Count strings use `Intl.PluralRules` forms. In right-to-left text, wrap "number + Latin unit" in `⁨…⁩`. The words the food parser understands are in `NUMW`, `UNITW`, `DUALW` and `STOPW`.
- **Logo:** edit `tools/make_logo.py`, which regenerates `icons/`, `js/brand.js` and `docs/logo-preview.png`.
- **Before you send a change:** bump `VERSION` in `sw.js` if you changed a cached file, escape user and outside text with `esc()`, keep outside requests to Open Food Facts and the user's chosen AI provider, and run `python3 tests/e2e.py`.
