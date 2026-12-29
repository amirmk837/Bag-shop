# دروازه پذیرش Staging و آمادگی انتشار Persoona

این سند معیار پذیرش محیط آزمایشی پیش از هرگونه انتشار است. اجرای این چک‌لیست به معنی مجوز انتشار نیست. هیچ موردی در این سند مجاز به استفاده از دیتابیس Production، درگاه واقعی یا اطلاعات مشتری واقعی نیست.

## ۱. پیش‌نیازهای محیط

- [ ] یک نسخه مجزا از برنامه روی Staging با commit دقیق و ثبت‌شده مستقر شده باشد.
- [ ] PostgreSQL مستقل برای Staging آماده باشد؛ اتصال آن با Production مشترک نباشد.
- [ ] قبل از اجرای Migration، از دیتابیس Staging نسخه پشتیبان گرفته و امکان بازیابی آن بررسی شده باشد.
- [ ] Migrationها فقط روی دیتابیس Staging اجرا شوند و خروجی دستور prisma migrate status ثبت شود.
- [ ] تنظیمات پرداخت روی Sandbox زرین‌پال باشد؛ Merchant ID و اطلاعات محرمانه فقط در Secret Store محیط Staging قرار گیرند.
- [ ] Callback از اینترنت به آدرس HTTPS محیط Staging دسترس‌پذیر باشد.
- [ ] ایمیل، پیامک، وب‌هوک و سایر سرویس‌های جانبی یا Sandbox باشند یا به مقصدهای آزمایشی محدود شده باشند.
- [ ] هیچ داده شخصی واقعی در دیتابیس آزمایشی وجود نداشته باشد.

## ۲. ماتریس پذیرش خرید و پرداخت

| شناسه | سناریو | معیار قبولی |
|---|---|---|
| ST-01 | ورود مشتری آزمایشی و تکمیل نشانی | حساب USER به مسیرهای مشتری دسترسی داشته باشد؛ دسترسی مدیریتی نداشته باشد. |
| ST-02 | افزودن کالا و رنگ به سبد | تعداد، رنگ و قیمت نمایش‌داده‌شده با داده سرور سازگار باشد. |
| ST-03 | تغییر قیمت یا موجودی پیش از Checkout | مبلغ نهایی از داده معتبر سمت سرور محاسبه شود؛ قیمت ارسالی مرورگر مرجع نباشد. |
| ST-04 | Checkout موفق | سفارش و پرداخت در یک تراکنش ایجاد شوند؛ موجودی کالا و رنگ رزرو و سبد خرید پاک شود. |
| ST-05 | تلاش هم‌زمان برای خرید آخرین واحد | موجودی منفی نشود و هیچ سفارش نیمه‌کاره یا کاهش ناقص موجودی باقی نماند. |
| ST-06 | خطا یا timeout هنگام شروع پرداخت | سفارش و موجودی بدون بررسی وضعیت پرداخت آزاد نشوند؛ تراکنش برای reconciliation قابل پیگیری بماند. |
| ST-07 | پرداخت موفق Sandbox | فقط پس از Verify معتبر، پرداخت و سفارش هر دو PAID شوند و شناسه پیگیری ذخیره شود. |
| ST-08 | ارسال مجدد Callback موفق | عملیات idempotent باشد؛ Verify یا تغییر وضعیت تکراری انجام نشود. |
| ST-09 | Callback ناموفق یا Verify نامعتبر | سفارش PAID نشود و موجودی بدون تصمیم معتبر آزاد نشود. |
| ST-10 | برخورد شناسه پیگیری با پرداخت دیگر | پاسخ تعارض کنترل‌شده ثبت شود؛ سفارش دوم PAID نشود. |
| ST-11 | انتخاب کارت‌به‌کارت | مشخصات کارت انتخابی در سفارش/پرداخت snapshot شود و تغییر بعدی حساب، سابقه را عوض نکند. |
| ST-12 | بارگذاری رسید معتبر | فایل خصوصی ذخیره شود؛ از مسیر عمومی قابل دسترسی نباشد. |
| ST-13 | فایل جعلی، MIME ناسازگار یا بیش از ۵ MiB | درخواست رد شود و فایل نامعتبر باقی نماند. |
| ST-14 | دسترسی به رسید سفارش | مالک سفارش و مدیر مجاز دسترسی داشته باشند؛ مشتری دیگر دسترسی نداشته باشد. |
| ST-15 | بررسی هم‌زمان رسید توسط دو مدیر | فقط یک تصمیم نهایی و یک رویداد ممیزی ثبت شود. |
| ST-16 | رد رسید و ارسال مجدد | علت رد نمایش داده شود؛ ارسال مجدد مجاز و snapshot مقصد پرداخت حفظ شود. |
| ST-17 | تأیید رسید کارت‌به‌کارت | Submission، Payment و Order به‌صورت اتمیک به وضعیت‌های نهایی صحیح برسند. |
| ST-18 | آرشیو سفارش پرداخت‌شده و ارسال‌نشده | موجودی دقیقاً یک‌بار آزاد شود؛ سوابق مالی باقی بماند. |
| ST-19 | آرشیو تکراری یا سفارش دارای پرداخت تعیین‌تکلیف‌نشده | عملیات با تعارض کنترل‌شده رد شود و موجودی دوباره تغییر نکند. |
| ST-20 | نقش‌ها و مجوزهای مدیران | مدیر فاقد مجوز نتواند عملیات خارج از سطح دسترسی انجام دهد؛ رخدادهای حساس ممیزی شوند. |

## ۳. مرورگر، تجربه کاربری و کارایی

- [ ] جریان کامل خرید روی Chrome دسکتاپ و مرورگر موبایل اجرا شود.
- [ ] نمایش RTL، فونت فارسی، قیمت، خطاهای فرم و وضعیت‌های بارگذاری بررسی شود.
- [ ] صفحه Checkout، جزئیات سفارش، تاریخچه سفارش و پنل بررسی رسید در عرض موبایل بررسی شوند.
- [ ] خطاهای Console و درخواست‌های شبکه ناموفق بررسی و مستند شوند.
- [ ] Lighthouse برای صفحه اصلی، صفحه محصول، Checkout و یک صفحه مدیریتی اجرا و گزارش JSON/HTML ذخیره شود.
- [ ] Core Web Vitals در داده واقعی یا آزمایش معتبر بررسی شوند: LCP حداکثر ۲٫۵ ثانیه، INP حداکثر ۲۰۰ میلی‌ثانیه و CLS حداکثر ۰٫۱ به‌عنوان معیارهای هدف.
- [ ] هر اختلاف محسوس عملکردی با Build قبلی توضیح داده شود؛ اندازه Bundle به‌تنهایی معیار Core Web Vitals نیست.

## ۴. شواهد الزامی

برای هر سناریو این موارد ثبت شوند:
- شناسه سناریو، نتیجه PASS/FAIL/BLOCKED و زمان اجرا.
- commit دقیق برنامه و نسخه Migrationهای Staging.
- شناسه‌های آزمایشی سفارش/پرداخت؛ بدون درج اطلاعات کارت، رمز، Token، Merchant Secret یا اطلاعات شخصی.
- تصویر یا خروجی قابل بازبینی برای خطاهای UI و گزارش Lighthouse.
- لاگ‌های سرور با حذف داده محرمانه و شناسه‌های هم‌بسته برای رخدادهای پرداخت.

## ۵. معیار توقف انتشار

انتشار متوقف می‌شود اگر:
- هرکدام از ST-04 تا ST-19 شکست بخورد یا نتیجه آن نامشخص باشد.
- موجودی منفی شود، پرداخت تکراری ثبت شود، شناسه پیگیری به دو پرداخت اختصاص یابد یا وضعیت سفارش و پرداخت ناسازگار شود.
- فایل رسید خصوصی از مسیر عمومی قابل دریافت باشد یا کنترل مالکیت شکست بخورد.
- دسترسی غیرمجاز مدیریتی، فقدان Audit برای عملیات حساس یا Migration ناسازگار مشاهده شود.
- نسخه پشتیبان Staging قابل بازیابی نباشد یا CI روی commit نهایی موفق نباشد.

موارد غیرمسدودکننده باید با مالک، شدت، راهکار و زمان اصلاح ثبت شوند؛ «تست نشده» معادل PASS نیست.

## ۶. ترتیب انتشار پس از پذیرش

1. تأیید کتبی نتایج Staging و بازبینی Migrationها.
2. تهیه و آزمون نسخه پشتیبان Production و طرح بازگشت برنامه.
3. بازبینی جداگانه Migrationهای افزایشی و سازگاری نسخه قبلی برنامه با Schema جدید.
4. انتشار برنامه طبق پنجره نگهداری و پایش خطاها، پرداخت‌ها و موجودی.
5. هر Migration روی Production فقط با دستور صریح مالک پروژه و پس از تأیید نسخه پشتیبان انجام شود.
6. در صورت بروز مشکل پرداخت، رکوردهای مالی حذف یا بازنویسی نشوند؛ reconciliation و بررسی دستی انجام شود.

### ST-29 — کارت‌به‌کارت با ساخت سفارش پس از تأیید رسید

- [x] شروع Checkout فقط تلاش پرداخت رمزنگاری‌شده می‌سازد؛ قبل از تأیید مدیر نباید Order یا Payment، رزرو موجودی یا پاک‌کردن سبد خرید رخ دهد.
- [x] رد رسید، علت رد را ثبت می‌کند و اجازه می‌دهد مشتری رسید اصلاح‌شده را روی همان تلاش ارسال کند.
- [x] تأیید رسید، ساخت Order با وضعیت PAID و Payment با وضعیت PAID را همراه با رزرو موجودی و پاک‌کردن مشروط سبد در یک تراکنش انجام می‌دهد.
- [x] تأیید هم‌زمان دو مدیر باید idempotent باشد؛ فقط یک سفارش/پرداخت و یک کاهش موجودی ایجاد شود.
- [x] اگر وجه تأیید شود ولی ثبت سفارش به‌دلیل موجودی ناکافی یا داده ناسازگار ممکن نباشد، هیچ سفارش/پرداخت ناقص و هیچ تغییر موجودی باقی نماند و تلاش به NEEDS_REVIEW برود.
- [x] تلاش بدون رسید پس از ۱۵ دقیقه منقضی شود؛ سفارش ساخته نشود و سبد خرید حفظ شود.
- [x] CI روی PostgreSQL موقت و Playwright رفتار قرارداد API/رابط را آزمایش می‌کند؛ تأیید واریز واقعی، آپلود واقعی روی Staging و Sandbox زرین‌پال همچنان در Staging نیازمند آزمون دستی‌اند.
- [ ] اجرای تمام مسیر با حساب مشتری و مدیر آزمایشی روی Staging، شامل بارگذاری فایل خصوصی و تأیید/رد واقعی از پنل.
- [ ] پس از تأیید رسید، بررسی شود سفارش فقط یک بار در تاریخچه مشتری و پنل مدیریت ظاهر شود و موجودی کالا/رنگ به‌اندازه دقیق خرید تغییر کند.

### ST-30 — سازگاری و ایمنی بسته Migration پرداخت

- [x] Candidate پرداخت نهایی ۶۴ migration دارد؛ Staging در بررسی فقط‌خواندنی ۲۹ دسامبر ۲۰۲۶ دقیقاً ۶۲ migration موجود را با checksum صحیح و بدون مورد معلق/ناموفق/تکراری نشان داد ([گزارش تشخیص Staging](https://github.com/amirmk837/Bag-shop/actions/runs/52575195563)).
- [x] سه snapshot کامل SQL در runner pin شده‌اند؛ migration مربوط به Audit با نام `20261228180500_add_provider_confirmed_unpaid_audit_action` از قبل جزو ۶۲ مورد اعمال‌شده است و فقط دو migration `20261229100000_add_checkout_payment_attempt` و `20261229130000_add_bank_transfer_checkout_after_review` جدید و pending هستند.
- [x] Runner فقط همین دو migration جدید را پس از تطبیق دقیق history می‌پذیرد؛ انتظار پیش از اجرا ۶۲ applied + دقیقاً ۲ pending و انتظار پس از اجرا ۶۴/۶۴ با checksum یکسان است.
- [x] پیش‌شرط دیتابیس به‌صورت READ ONLY روی Staging تأیید شد: ۶۲/۶۲ applied، صفر pending، صفر DB-only، صفر checksum mismatch و صفر failed/unfinished/duplicate؛ این نتیجه مربوط به baseline فعلی Staging است، نه اجرای migrationهای جدید.
- [ ] backup تازه، ساختاری و checksum-verified پیش از اجرای migration.
- [ ] اجرای restore rehearsal با helper محلی PostgreSQL پس از backup تازه و تأییدشده؛ helper یک cluster موقت با Unix socket خصوصی و بدون network listener ایجاد می‌کند و از role برنامه Staging برای CREATEDB استفاده نمی‌کند. پیش‌نیاز اجرا: ابزارهای PostgreSQL نسخهٔ ۱۶ و فضای دیسک کافی روی میزبان Staging. آزمون واقعی هنوز انجام نشده است.
- [ ] پس از migration، Prisma migrate status، history/checksum و سلامت API به‌صورت read-only تأیید و مستند شود.

## وضعیت فعلی

- تست‌های واحد و PostgreSQL integration در CI اجرا می‌شوند؛ تست end-to-end خودکار Checkout → Callback پرداخت → آرشیو و آزادسازی موجودی نیز به CI افزوده شده است.
- این CI از دیتابیس موقت persoona_test و verifier تزریقی استفاده می‌کند؛ اتصال به زرین‌پال واقعی یا Sandbox، مرورگر Staging و سرویس Production ندارد.
- تمام موارد محیطی این سند تا زمان اجرای واقعی در Staging، بازبینی شواهد و ثبت نتیجه باید «در انتظار» محسوب شوند.
- این سند هیچ مجوزی برای Merge، Deploy یا اجرای Migration روی Production صادر نمی‌کند.


### ST-31 — تطبیق سورس و ایمنی مسیر اجرای Candidate

- [x] تشخیص فقط‌خواندنی ۲۹ دسامبر ۲۰۲۶ تأیید کرد سورس Backend در Candidate با GitHub منطبق است، اما درخت `front-end/src` با سورس مرجع GitHub اختلاف دارد؛ به همین دلیل runtime diagnostics با یک کنترل مسدودکننده متوقف شد ([گزارش میزبان](https://github.com/amirmk837/Bag-shop/actions/runs/52575195563)).
- [ ] Candidate frontend پس از تعیین نسخهٔ دقیق refresh و Build آن با سورس PR نهایی تأیید شود؛ Preflight عمومی sourceCommit `a024a9283808f09a8b2f58b1c09dc51d437cafb6` را گزارش کرده و به‌تنهایی Build فرانت‌اند PR فعلی را تأیید نمی‌کند.
- [x] مسیر آپلود Candidate به‌صورت symlink به پوشهٔ پایدار Live Staging متصل است؛ دو مسیر device/inode یکسان و ۳۲ فایل محتوایی یکسان داشتند. این mapping عمدی و مطابق قرارداد helper است تا فایل‌های پایدار بین نسخه‌ها حفظ شوند؛ جداسازی محتوایی از Production همچنان باید در سطح زیرساخت و backup کنترل شود.
- [x] فرایند API فعال با PID `755101` از `/var/www/persoona-staging-candidate/back-end` اجرا می‌شود. در مقابل، helperهای فعلی refresh و migration برای امن نگه‌داشتن نسخهٔ فعال، صریحاً انتظار دارند API روی `/var/www/persoona-staging/back-end` بماند و Candidate غیرفعال باشد.
- [ ] پیش از هر backend refresh یا migration باید مسیر انتشار blue/green با یک Candidate غیرفعال و مستقل تعریف و تست شود؛ تا آن زمان markerهای refresh/migration نباید اجرا شوند.
- [ ] پس از اصلاح اختلاف Frontend و مسیر اجرای Backend، runtime diagnostics باید روی همان commit هدف بدون اختلاف source tree و با PID/CWD ثابت موفق شود.


### ST-32 — گذار به Release نسخه‌دار Blue/Green

- [x] طرح گذار نسخه‌دار با دو pointer مستقل API و Web در `docs/STAGING-BLUE-GREEN-TRANSITION.md` ثبت شد؛ طرح با وضعیت واقعی API فعال روی Candidate و Nginx روی Live هم‌راستاست.
- [ ] ایجاد release directory مستقل برای commit کامل هدف، بدون بازنویسی مسیرهای فعلی Live/Candidate.
- [ ] Refactor helperهای backup/restore/migration تا release root و SHA دقیق را ورودی بگیرند و manifest را به همان SHA bind کنند.
- [ ] اثبات backup تازه و restore rehearsal واقعی روی PostgreSQL 16 با Unix socket خصوصی و بدون TCP listener.
- [ ] اجرای دو migration pending با حفظ PID/CWD نسخهٔ قبلی تا پایان migration؛ سپس API pointer switch و health check.
- [ ] پس از PASS API، Web pointer switch، `nginx -t`، reload کنترل‌شده و Browser acceptance.
- [ ] آزمون rollback مستقل API و Web به release قبلی؛ migrationهای افزایشی باقی می‌مانند و نسخه قبلی باید با schema جدید سازگار باشد.
- [ ] تمام تست‌های host-isolation و ترتیب عملیات در CI موفق و marker عملیاتی هر مرحله با مجوز جداگانه تأیید شود.


### ST-21 — لغو، فعال‌سازی مجدد و تعیین‌تکلیف پرداخت

- تست یکپارچه این سناریوها در CI run [51140036078](https://github.com/amirmk837/Bag-shop/actions/runs/51140036078) روی commit `b6cab98d842d5d3d8e7c60ff6eda0f273e8eb045` موفق شده است؛ اجرای دستی Staging همچنان الزامی است.
- [ ] علت لغو خارج از بازه ۵ تا ۵۰۰ نویسه رد شود و هیچ وضعیت/موجودی تغییر نکند.
- [ ] دو درخواست هم‌زمان لغو فقط یک تغییر وضعیت، یک آزادسازی موجودی و یک Audit ایجاد کنند.
- [ ] فعال‌سازی مجدد، موجودی کالا و رنگ را دقیقاً یک‌بار رزرو کند و علت لغو قبلی را پاک کند.
- [ ] پرداخت PAID، پرداخت آنلاین REQUESTED و کارت‌به‌کارت UNDER_REVIEW مانع لغو شوند.
- [ ] کارت‌به‌کارت CREATED بدون رسید و قدیمی‌تر از ۱۵ دقیقه فقط در همان تراکنش لغو، FAILED شود و Audit انقضا ثبت کند.
- [ ] این سناریوها در CI روی PostgreSQL موقت خودکار شده‌اند؛ نتیجه CI جایگزین اجرای دستی ST-21 روی Staging نیست.


### ST-22 — رقابت هم‌زمان و بازیابی تراکنش
- [ ] اجرای هم‌زمان آرشیو/بازیابی و لغو/فعال‌سازی مجدد برای یک سفارش، بدون آزادسازی یا رزرو مضاعف موجودی.
- [ ] اجرای هم‌زمان رزرو آخرین واحد محصول از چند نشست مشتری؛ تعداد سفارش‌های موفق از موجودی واقعی بیشتر نشود.
- [ ] تکرار Callback و رقابت بین Callback پرداخت و عملیات مدیر، بدون پرداخت یا Audit تکراری.
- [ ] رقابت دو مدیر برای بررسی یک رسید؛ فقط یک تصمیم نهایی ثبت شود.
- [ ] بررسی Audit و وضعیت نهایی سفارش/پرداخت/موجودی پس از هر رقابت.
- [ ] Retry فقط برای خطاهای موقت Serialization/Deadlock انجام شود؛ خطاهای تجاری 4xx و Unique Constraint نباید Retry شوند.
- [ ] تست‌های خودکار روی PostgreSQL موقت CI موفق‌اند؛ ST-22 در Staging واقعی همچنان نیازمند اجرای دستی و ثبت شواهد است.



### ST-23 — مرورگر سرتاسری مسیر کارت‌به‌کارت
- [ ] اجرای خودکار Playwright/Chromium برای صفحه محصول، افزودن به سبد، نمایش سبد، Checkout، انتخاب ارسال و حساب مقصد، ایجاد سفارش کارت‌به‌کارت و ارسال رسید.
- [ ] در اجرای تست، تمام پاسخ‌های API با داده آزمایشی کنترل شوند؛ هیچ API پرداخت واقعی، Merchant Secret یا دیتابیس Production در دسترس تست نباشد.
- [ ] مقدارهای ارسالی POST سفارش و رسید، مبلغ نهایی نمایشی و وضعیت انتظار بررسی رسید بررسی شوند.
- [ ] خروجی CI و Trace/Screenshot خطاها برای commit نهایی نگهداری شود.
- این سناریو فقط رابط کاربری و قراردادهای HTTP شبیه‌سازی‌شده را می‌آزماید؛ جایگزین ST-01 تا ST-20 در Staging، تست Sandbox زرین‌پال یا آزمون واقعی آپلود/اسکن فایل نیست.

- CI run [51155390374](https://github.com/amirmk837/Bag-shop/actions/runs/51155390374) passed on commit `f1559fdadee17f1d66634ed1836db1f8e469b827`: Playwright Chromium 4/4, backend unit 117/117, PostgreSQL integration 7/7, frontend lint/build and all other CI checks succeeded. The subsequent head `1702093089b5e35763383a2a5613fe9946fde5c9` only narrows the toast cart-link locator; its CI run [51155550169](https://github.com/amirmk837/Bag-shop/actions/runs/51155550169) is pending, so final-head validation is not yet claimed.


### Automated HTTP authorization coverage added — 2026-12-23
- [x] Disposable-PostgreSQL HTTP integration: private bank-transfer receipt access requires a valid session; only the payment owner can retrieve the file; response is private/no-store and nosniff; another customer receives 404.
- [ ] Repeat the acceptance flow on a separately deployed Staging environment, including real customer/admin sessions and browser upload.
- [ ] Verify Zarinpal Sandbox callback against the provider test environment; no live payment credentials are used by CI.


### ST-24 — کنترل دسترسی HTTP به رسید خصوصی
- [x] درخواست بدون نشست و نشست نامعتبر برای دریافت رسید مشتری باید 401 دریافت کند.
- [x] فقط صاحب پرداخت بتواند بایت‌های رسید را دریافت کند؛ مشتری دیگر باید پاسخ غیرقابل‌افشای 404 دریافت کند.
- [x] پاسخ رسید دارای `Cache-Control: no-store` و `X-Content-Type-Options: nosniff` باشد.
- [x] مشتری نتواند از Route مدیریتی رسید استفاده کند؛ کارمند مدیر بدون `RECONCILE_PAYMENTS` باید 403 بگیرد و کارمند دارای مجوز بتواند رسید را دریافت کند.
- [x] آزمون HTTP واقعی با PostgreSQL موقت و دیتابیس محدودشده `persoona_test` در CI run [51330270449](https://github.com/amirmk837/Bag-shop/actions/runs/51330270449) موفق شد.
- [ ] اجرای مجدد سناریو با حساب‌های واقعی Staging و مرورگر در محیط Staging؛ موفقیت CI جایگزین پذیرش Staging نیست.


### ST-25 — Staging environment configuration guard
- [x] `STAGING_ENVIRONMENT` defaults to false and is accepted only with `NODE_ENV=production`.
- [x] Zarinpal Sandbox is rejected in ordinary Production and requires explicit Staging opt-in.
- [x] Staging callback, CORS origins and payment-result frontend redirect are pinned to the exact role-specific hosts `staging-api.persoona.ir` and `staging.persoona.ir`; all other Persoona hosts are rejected.
- [x] Staging `FRONTEND_URL` is required and must be included in `FRONTEND_ORIGINS`.
- [x] Staging requires the exact `persoona_staging` database, backend port `5001`, trusted HTTPS proxy, valid independent 32-byte encryption key, Sandbox mode, and `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false`; the callback must use the exact API hostname and fixed callback path.
- [x] Production callback and frontend origin guards normalize trailing DNS dots; the preflight workflow applies the same hostname normalization before rejecting Production hosts.
- [x] All configuration subprocess tests, including Production database-name and mandatory callback guards, passed in final-head CI run [51333208476](https://github.com/amirmk837/Bag-shop/actions/runs/51333208476); the follow-up trailing-dot regression tests passed in [51334338504](https://github.com/amirmk837/Bag-shop/actions/runs/51334338504): 131/131 backend unit tests, 8/8 PostgreSQL integration suites and Playwright 4/4.
- [ ] Verify on the actual Staging hosts that the configured DB, role, file-storage directory, JWT secret, encryption key and payment merchant are all separate from Production. Config validation cannot prove infrastructure-level isolation.
- [ ] Verify Sandbox payment request and callback end-to-end using only provider Sandbox credentials after the isolated Staging environment exists.

- [x] Regression test: Staging rejects Production apex and non-allowlisted callback/frontend hostnames with a trailing DNS dot; latest push and PR CI runs 51334338504 and 51334331268 both passed on `467426b2722a0137f1f49a531190eb1e8e88153d`.


### ST-26 — تست مستقل اعتبارسنجی originهای Staging
- [x] منطق Workflow در `.github/scripts/staging-preflight.mjs` استخراج و در CI با تست‌های مستقل اجرا می‌شود.
- [x] رد Production apex و تمام زیردامنه‌های غیرمجاز، حتی با نقطهٔ انتهایی DNS؛ همچنین URL غیر HTTPS، credentials و اجزای path/query/fragment.
- [x] رد localhost، IPv4 loopback، IPv6 loopback و unspecified IPv4؛ الزام Frontend و Backend origin متمایز پس از canonicalization.
- [x] CI run [51335276542](https://github.com/amirmk837/Bag-shop/actions/runs/51335276542) موفق: 137/137 unit tests، 8/8 PostgreSQL integration suites و Playwright 4/4.
- [ ] اجرای Preflight با آدرس‌های واقعی Staging؛ تا زمان ایجاد DNS و TLS این مورد BLOCKED است.


### ST-27 — مدیریت امن تنظیمات زرین‌پال
- [x] API مدیریتی فقط با `MANAGE_PAYMENT_SETTINGS` در دسترس است؛ مشتری و کارمند فاقد مجوز باید رد شوند.
- [x] Merchant ID در پاسخ معمولی فقط ماسک‌شده است؛ نمایش کامل از endpoint مجزا، rate-limited و audit‌شده انجام می‌شود.
- [x] Merchant IDهای جدید با AES-256-GCM و کلید ۳۲ بایتی مستقل سرور رمزنگاری می‌شوند؛ کلید در UI/API قابل مشاهده یا تغییر نیست.
- [x] حذف Merchant ID نیازمند عبارت تأیید صریح است؛ حذف یا تغییر تنظیمات اتصال درگاه را غیرفعال می‌کند.
- [x] Callback با HTTPS و مسیر ثابت `/api/payments/callback` اعتبارسنجی می‌شود؛ Sandbox/Production روی تراکنش جدید snapshot می‌شود.
- [x] Production به‌صورت پیش‌فرض توسط `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false` مسدود است و Staging فقط Sandbox را می‌پذیرد.
- [x] CI run [51339571921](https://github.com/amirmk837/Bag-shop/actions/runs/51339571921) و PR CI برای head `1dded392acd835b0690800a53984fe8d03eafbf7` موفق شدند؛ Prisma، migration موقت، unit، PostgreSQL integration، lint/build و Playwright همگی PASS.
- [ ] کلید رمزنگاری در Secret Store محیط Staging ثبت و بازیابی/backup امن آن مستند شود.
- [ ] Migration فقط روی Staging اجرا شود؛ مقدارهای legacy و تراکنش‌های قبلی پس از migration بررسی شوند.
- [ ] آزمون Sandbox واقعی شامل Request، Redirect، Callback و Verify انجام شود؛ این مورد در CI شبیه‌سازی نشده است.
- [ ] IP عمومی و وضعیت تأیید IP فقط پس از دریافت منبع قابل‌اعتبارسنجی ثبت شوند؛ ذخیره یک UUID به‌تنهایی اثبات تأیید نیست.
- [ ] Production gate فقط پس از پذیرش Staging و تأیید صریح مالک، خارج از پنل و در Secret Store سرور تغییر کند.


### ST-28 — استفاده امن از زیردامنه‌های اختصاصی Persoona برای Staging
- [x] Backend configuration accepts only `staging.persoona.ir` as the Staging frontend origin and `staging-api.persoona.ir` as the callback/API host; it rejects the apex, www, admin and all other Persoona subdomains.
- [x] GitHub Actions preflight enforces the same exact role-specific hostname pair and rejects mixed Persoona/external origins.
- [x] Staging uses the `__Host-staging_auth_token` cookie with `Secure`, `Path=/` and no `Domain`; browser prefix enforcement prevents parent-domain cookie injection and Production keeps its existing cookie name.
- [x] CORS/CSRF continue to use the exact Staging frontend origin; startup guards require the dedicated database name, non-Production port, Sandbox-only mode and valid independent encryption key; operations must provide a unique JWT secret and private storage.
- [ ] Create DNS A records and issue TLS certificates for both Staging hosts.
- [ ] Deploy Staging as a separate application directory/service/port and verify no shared Production database, secrets or storage.
- [ ] Run the staging-preflight workflow against both live HTTPS origins and complete Sandbox/browser acceptance.


### ST-33 — اجرای ابزارهای عملیات فقط از release تغییرناپذیر

- [x] Resolver مشترک فقط release دارای SHA کامل، مسیر دقیق نسخه‌دار و marker معتبر Sandbox را می‌پذیرد؛ مسیرهای symlink خارج از Release، فایل/دایرکتوری writable و uploads symlink اشتباه رد می‌شوند.
- [x] Backup و manifest آن به release SHA و مسیر backend/frontend دقیق متصل‌اند؛ backup فاقد release identity معتبر پذیرفته نمی‌شود.
- [x] Restore rehearsal و evidence آن release/backend inventory یکسان را الزام می‌کنند؛ evidence مسیر release را ثبت می‌کند.
- [x] Migration inventory، Prisma CLI و کتابخانهٔ PostgreSQL از همان release بارگذاری می‌شوند و ثابت‌ماندن PID/CWD فرایند API فعال کنترل می‌شود.
- [x] Helper آماده‌سازی release نسخه‌دار، Prisma generate، Vite Sandbox build، حفظ inode پوشهٔ آپلود و مهروموم read-only را انجام می‌دهد؛ تست‌های واحد/ایستا اضافه شده‌اند.
- [x] Helper مستقل API pointer switch با systemd snapshot، Sandbox environment validation، API health-check و rollback پیاده‌سازی و در CI تست شده است.
- [x] Helper مستقل Web pointer switch با Nginx config snapshot، API release parity، `nginx -t`، reload، محتوای سرو‌شده و rollback پیاده‌سازی و در CI تست شده است.
- [x] Installer root-only ابزارها، wrapperهای محدود API/Web و sudoers fragment را با source SHA/blob pin و `visudo` validation آماده می‌کند؛ installer صرفاً install-only است.
- [x] Markerهای عملیاتی قدیمی fixed-slot پیش از scp/SSH در workflow تشخیصی متوقف شده‌اند.
- [x] Project Checks run `52595711844` و CodeQL run `52595711820` سبز هستند؛ Outbox run `52586535211` نیز برای تغییرات backend موفق بوده است.
- [ ] Installer روی Staging اجرا شود؛ مالکیت فایل‌ها، مسیر helperها، sudoers و دسترسی محدود deploy بررسی شود. اجرای installer نیازمند تأیید جداگانه است.
- [ ] workflow release-aware به helperهای نصب‌شده متصل شود؛ هیچ marker قدیمی fixed-slot دوباره فعال نشود.
- [ ] preflight واقعی host، systemd/Nginx snapshot و failure-injection روی میزبان Staging انجام و مستند شود.
- [ ] backup تازه، restore rehearsal واقعی روی PostgreSQL محلی ایزوله، و سپس migration دوگانه فقط پس از مجوز صریح Staging اجرا و ثبت شوند.
- [ ] API و Web در Staging به‌ترتیب جابه‌جا شوند و کل مسیر پرداخت Sandbox و کارت‌به‌کارت از ابتدا تا انتها پذیرش شود.

**یادداشت وضعیت:** تیک‌های [x] فقط به کد/تست‌های GitHub اشاره دارند، نه نصب یا اجرای زنده. هیچ Release روی میزبان ساخته نشده و هیچ backup، restore rehearsal، migration، restart یا Nginx reload انجام نشده است. تا تکمیل موارد [ ] و ثبت شواهد عملیاتی، Staging برای فروش واقعی آماده تلقی نمی‌شود و Production باید دست‌نخورده بماند.
