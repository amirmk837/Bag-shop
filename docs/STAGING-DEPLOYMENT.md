# راه‌اندازی و پذیرش محیط Staging پرسونـا

این راهنما برای ایجاد یک محیط آزمایشی مستقل روی VPS فعلی یا میزبان جداگانه است. Staging نباید از دیتابیس، فایل‌های خصوصی، کلیدهای رمزنگاری، نشست‌ها یا درگاه Production استفاده کند.

## معماری پیشنهادی

| جزء | Production | Staging |
|---|---|---|
| Frontend | `https://persoona.ir` | دامنه آزمایشی مستقل مانند `https://staging.persoona.ir` |
| Backend | API فعلی Production | API مستقل مانند `https://staging-api.persoona.ir` |
| PostgreSQL | دیتابیس Production | دیتابیس و role مستقل، مثلاً `persoona_staging` |
| فایل‌های خصوصی | مسیر فعلی Production | مسیر جداگانه مانند `/var/lib/persoona-staging/private` |
| پرداخت | تنظیمات واقعی Production | فقط زرین‌پال Sandbox |
| سرویس‌های جانبی | سرویس‌های اصلی | Sandbox یا غیرفعال/محدود به مقصد آزمایشی |

نام‌های بالا نمونه‌اند؛ پیش از ساخت DNS یا Nginx باید موجود بودن و وضعیت واقعی میزبان بررسی شود. اجرای Staging روی همان VPS فقط با جداسازی process، user، مسیر فایل، پورت داخلی، تنظیمات Nginx و دیتابیس قابل قبول است.

## اصول جداسازی غیرقابل‌چشم‌پوشی

1. دیتابیس Staging را با role جداگانه بسازید؛ role برنامه Staging نباید روی دیتابیس Production مجوز داشته باشد.
2. از Production dump حاوی اطلاعات مشتری برای Staging استفاده نکنید. داده‌ها باید مصنوعی و آزمایشی باشند.
3. فایل‌های آپلود و رسیدهای بانکی Staging در مسیر خصوصی مجزا ذخیره شوند؛ هیچ symlink یا mount مشترک با Production نسازید.
4. `JWT_SECRET` و تمام credentialها برای Staging مستقل و تصادفی باشند.
5. `NODE_ENV=production` برای Staging حفظ می‌شود تا تنظیمات امنیتی production-like فعال باشند. فعال‌سازی Sandbox فقط با `STAGING_ENVIRONMENT=true` مجاز است؛ این پرچم صرفاً برای سرویس آزمایشی مستقل است و در همان حالت، callback باید فقط روی `staging-api.persoona.ir` و origin فرانت‌اند فقط روی `staging.persoona.ir` باشد؛ تمام میزبان‌های دیگر Persoona رد می‌شوند. کوکی نشست Staging با نام `__Host-staging_auth_token`، بدون ویژگی `Domain` و با `Secure` و `Path=/` تنظیم می‌شود تا کوکی والددامنه قابل جعل نباشد. `NODE_ENV=staging` عمداً پشتیبانی نمی‌شود.
6. در Production واقعی، `STAGING_ENVIRONMENT` باید `false` یا unset و `ZARINPAL_SANDBOX=false` باشد. هیچ‌گاه این پرچم را برای سرویس Production تنظیم نکنید.
7. Callback فقط به دامنه HTTPS Staging اشاره کند. ایمیل، پیامک و وب‌هوک واقعی باید غیرفعال یا به مقصد آزمایشی هدایت شوند.
8. قبل از هر migration روی Staging، backup همان دیتابیس تهیه و بازیابی آن آزمایش شود. هرگز `migrate reset` یا `db push` اجرا نشود.

## پیکربندی برنامه

نمونه مقادیر غیرمحرمانه برای Backend Staging (مقادیر نهایی باید با دامنه و پورت واقعی هماهنگ شوند):

```dotenv
NODE_ENV=production
STAGING_ENVIRONMENT=true
PORT=5001
FRONTEND_ORIGINS=https://staging.persoona.ir
FRONTEND_URL=https://staging.persoona.ir
TRUST_PROXY=true
DATABASE_URL=postgresql://persoona_staging_app:REPLACE_WITH_STAGING_ONLY_PASSWORD@127.0.0.1:5432/persoona_staging
PAYMENT_CALLBACK_URL=https://staging-api.persoona.ir/api/payments/callback
ZARINPAL_SANDBOX=true
JWT_SECRET=REPLACE_WITH_A_UNIQUE_RANDOM_SECRET_AT_LEAST_32_CHARACTERS
PAYMENT_SETTINGS_ENCRYPTION_KEY=REPLACE_WITH_A_STAGING_ONLY_32_BYTE_BASE64_KEY
ZARINPAL_LIVE_PAYMENTS_ALLOWED=false
```

این نمونه فقط برای سرویس Staging مستقل است. در Production واقعی، `STAGING_ENVIRONMENT` باید خاموش و `ZARINPAL_SANDBOX=false` باشد. قبل از استفاده، اطمینان حاصل کنید DNS، TLS، دیتابیس و فایل‌استوریج جداگانه‌اند. مقدارهای محرمانه را در Git، Issue، PR یا گفتگو قرار ندهید.

Frontend Staging باید با `VITE_API_URL=https://staging-api.persoona.ir/api`، `VITE_SITE_ORIGIN=https://staging.persoona.ir` و `VITE_PAYMENT_FLOW_READY=true` build شود. فایل نمونه `front-end/.env.staging.example` این مقادیر را دارد؛ آن را به `.env.staging` کپی کنید و از `npm run build:staging` (یعنی `vite build --mode staging`) استفاده کنید. Vite در mode staging نبودن یا اشتباه بودن هرکدام از این سه مقدار را خطای Build می‌داند. متغیر سوم فقط نمایش/انتخاب گزینه زرین‌پال را در UI فعال می‌کند؛ سرور با سیاست Sandbox تنها مرجع مجاز بودن پرداخت است. متغیرهای `VITE_*` محرمانه نیستند و نباید هیچ کلید خصوصی در آن‌ها قرار گیرد.

## پیش‌نیازهای Nginx و سرویس

- برای frontend و backend دو server block مجزا و TLS معتبر تنظیم شود.
- Backend فقط روی loopback گوش دهد؛ پورت داخلی آن از اینترنت عمومی باز نشود.
- مسیر خصوصی رسیدها خارج از document root باشد و permission پوشه/فایل مطابق کنترل‌های برنامه محدود شود.
- سرویس systemd با کاربر غیر root و EnvironmentFile خارج از مخزن اجرا شود.
- محدودیت دسترسی شبکه دیتابیس فقط به loopback یا شبکه خصوصی موردنیاز باشد.
- قبل از هر تغییر Nginx، `nginx -t` و پس از آن reload کنترل‌شده اجرا شود.
- هیچ‌یک از دستورات این راهنما به معنی مجوز تغییر Production نیست.

## بررسی خودکار آدرس‌های Staging

Workflow `.github/workflows/staging-preflight.yml` (قابل اجرای دستی و خودکار روی Push به شاخه `feature/persoona-completion-pass`) از validator مشترک `.github/scripts/staging-preflight.mjs` استفاده می‌کند و دو origin را بررسی می‌کند (redirect را دنبال نمی‌کند تا ناخواسته مقصد دیگری از جمله Production را probe نکند):
- Frontend باید HTTPS و پاسخ HTML با HTTP 200 بدهد.
- Backend باید marker ریشه برنامه و پاسخ JSON از `/api/products` با HTTP 200 بدهد.
- دامنه اصلی و تمام زیردامنه‌های Persoona به‌جز جفت دقیق و نقش‌محور `staging.persoona.ir` و `staging-api.persoona.ir` رد می‌شوند؛ hostname پیش از مقایسه lowercase و از نظر نقطهٔ انتهایی DNS نرمال می‌شود. localhost، IPv4/IPv6 loopback و originهای یکسان نیز رد می‌شوند. جزئیات DNS و جداسازی زیرساخت در `docs/STAGING-SUBDOMAIN-DEPLOYMENT.md` آمده است.
- این workflow فقط درخواست GET عمومی ارسال می‌کند و SSH، دیتابیس، Migration، پرداخت یا Deployment انجام نمی‌دهد.

پس از آماده‌شدن DNS، TLS و دو سرویس Staging، Workflow **Staging preflight** با Push به شاخهٔ Candidate نیز خودکار اجرا می‌شود؛ در صورت نیاز همچنان از GitHub Actions قابل اجرای دستی است. مقادیر ورودی پیش‌فرض همان دو origin آزمایشی هستند. این Workflow علاوه بر دسترس‌پذیری Frontend/API و Sitemap، دست‌کم یک صفحه محصول و دسته‌بندی را از نظر origin، SEO prerender، title و canonical بررسی می‌کند. اجرای موفق فقط این کنترل‌های HTTP/SEO را اثبات می‌کند، نه جداسازی زیرساخت یا قبولی خرید و پرداخت.

## پذیرش دستی پس از آماده‌شدن Staging
### بسته فعلی پرداخت — محدوده دقیق Staging

شاخهٔ Candidate پرداخت نهایی ۶۴ پوشهٔ migration دارد. بررسی فقط‌خواندنی Staging در ۲۹ دسامبر ۲۰۲۶ نشان داد baseline فعلی دقیقاً ۶۲ migration اعمال‌شده با checksum صحیح دارد و هیچ مورد pending، ناشناخته یا ناموفقی وجود ندارد ([گزارش اجرا](https://github.com/amirmk837/Bag-shop/actions/runs/52575195563)). بنابراین migration `20261228180500_add_provider_confirmed_unpaid_audit_action` از قبل در همین ۶۲ مورد اعمال شده است؛ runner هر سه snapshot SQL را pin و کنترل می‌کند، اما پیش‌شرط اجرای آن دقیقاً ۶۲ migration اعمال‌شده و فقط دو migration جدید pending یعنی `20261229100000_add_checkout_payment_attempt` و `20261229130000_add_bank_transfer_checkout_after_review` است. هر history متفاوت، checksum ناسازگار یا migration ناشناخته باعث توقف پیش از `prisma migrate deploy` می‌شود.

نسخهٔ پشتیبان فعلی در سطح ساختار، فهرست آرشیو و checksum بررسی می‌شود. ابزار restore rehearsal در مخزن از PostgreSQL محلی با Unix socket خصوصی، بدون listener شبکه و با دسترسی READ ONLY به دیتابیس Staging استفاده می‌کند؛ برای این کار نباید role برنامه Staging را به CREATEDB ارتقا داد. اجرای rehearsal واقعی هنوز انجام نشده و به نصب ابزارهای PostgreSQL نسخهٔ ۱۶ و فضای دیسک کافی روی میزبان نیاز دارد. این سند مجوز اجرای migration یا استقرار صادر نمی‌کند.


بررسی فقط‌خواندنی همان تاریخ نشان داد درخت `front-end/src` در Candidate با سورس GitHub مورد انتظار منطبق نیست؛ Nginx نیز همچنان document root فرانت‌اند Live را نشان می‌دهد. مسیر آپلود Candidate عمداً به پوشهٔ پایدار Live Staging symlink شده و device/inode یکسان و ۳۲ فایل محتوایی یکسان گزارش شده است؛ این mapping مطابق قرارداد helper و برای حفظ فایل‌ها بین نسخه‌های Staging است، نه یک cutover blocker. با این حال backup و بازیابی این مسیر همچنان باید جداگانه اثبات شود.

مانع عملیاتی مهم‌تر این است که فرایند فعال API با PID `755101` از `/var/www/persoona-staging-candidate/back-end` اجرا می‌شود، درحالی‌که helperهای فعلی refresh/migration فقط وقتی مجاز به دست‌کاری Candidate هستند که API فعال روی `/var/www/persoona-staging/back-end` باقی بماند. بنابراین مسیر فعلی آبی/سبز با precondition ابزارهای refresh/migration سازگار نیست؛ پیش از هر marker عملیاتی باید یک Candidate غیرفعال و مستقل برای آماده‌سازی نسخهٔ جدید تعریف و بررسی شود. این موارد در اجرای تشخیصی تغییر داده نشدند.

برای وضعیت مختلط فعلی API و Nginx، مسیر گذار پیشنهادی در [طرح Blue/Green نسخه‌دار](./STAGING-BLUE-GREEN-TRANSITION.md) ثبت شده است. این طرح فقط طراحی است و اجرای آن نیازمند تکمیل helperهای release-aware، تست host isolation و تأیید جداگانهٔ عملیات Staging است. تا آن زمان از markerهای refresh/migration موجود استفاده نکنید؛ precondition آن‌ها Candidate غیرفعال و API فعال روی Live است.


1. نسخه و commit دقیق برنامه و وضعیت migration ثبت شود.
2. backup و restore دیتابیس آزمایشی بررسی شود.
3. حساب‌های مصنوعی USER، ADMIN و ADMIN_STAFF با مجوزهای متفاوت ساخته شوند.
4. جریان خرید، رزرو/آزادسازی موجودی، لغو/بازیابی سفارش و رقابت هم‌زمان بررسی شود.
5. آپلود رسید واقعی آزمایشی، MIME جعلی، اندازه بیش از حد، دسترسی مالک، کاربر دیگر و مجوز مدیر بررسی شود.
6. درگاه Sandbox فقط پس از اصلاح و تأیید سیاست محیط اجرا شود؛ Callback تکراری، نامعتبر و شناسه پیگیری تکراری بررسی شوند.
7. Chrome دسکتاپ و موبایل، Console، Network، RTL و Lighthouse بررسی شوند.
8. همه شواهد در `docs/STAGING-RELEASE-GATE.md` ثبت شوند.

## ممنوعیت‌ها

- اتصال Staging به دیتابیس یا فضای فایل Production.
- استفاده از اطلاعات واقعی مشتری یا رسید واقعی.
- فعال‌کردن درگاه واقعی، ارسال پیام واقعی یا تست پرداخت واقعی.
- اجرای migration روی Production.
- Merge یا Deploy صرفاً به دلیل موفقیت Preflight یا CI.


## به‌روزرسانی وضعیت release-aware — ۲۹ دسامبر ۲۰۲۶

در شاخهٔ PR کارت‌به‌کارت، ابزارهای backup، بررسی backup، restore rehearsal، بررسی evidence و migration به یک مسیر release تغییرناپذیر و SHA کامل commit متصل شده‌اند. این ابزارها دیگر نباید از Candidate به‌عنوان منبع کد استفاده کنند؛ مسیر Candidate فقط برای نگهداری snapshot قدیمی آپلودها در backup باقی مانده است. هویت release باید از marker معتبر همان release خوانده شود.

همچنین تمام markerهای عملیاتی قدیمیِ fixed-slot در ابتدای workflow تشخیصی Staging متوقف می‌شوند؛ این توقف قبل از هر scp یا SSH انجام می‌شود. در نتیجه markerهای قدیمی refresh، backup، restore، migration و upload-link تا زمانی که workflow جدید release-aware ساخته و تست نشده، قابل استفاده نیستند.

در GitHub ابزارهای release-aware کامل‌تر شده‌اند: آماده‌سازی Release تغییرناپذیر، resolver و اعتبارسنجی درخت فایل‌ها، backup/restore/migration متصل به SHA، API-only pointer switch با systemd snapshot و rollback، Web-only pointer switch با Nginx snapshot و rollback، و installer محدود root برای دو wrapper عملیاتی. آخرین Project Checks و CodeQL سبز هستند؛ نتایج و جزئیات در [طرح Blue/Green](./STAGING-BLUE-GREEN-TRANSITION.md) ثبت شده‌اند.

با وجود سبز بودن CI، وضعیت فعلی همچنان **عدم آمادگی برای اجرای عملیات Staging** است. هیچ installer روی سرور اجرا نشده، هیچ Release روی میزبان ساخته نشده و هیچ backup یا restore واقعی، migration، تغییر symlink فعال، restart یا reload روی میزبان انجام نشده است. workflow جدید release-aware هم هنوز به عملیات واقعی متصل نشده و markerهای قدیمی fixed-slot مسدود باقی مانده‌اند. Production کاملاً دست‌نخورده است.

گام‌های بعدی: تأیید جداگانه برای نصب helperها و بررسی sudoers روی Staging، اتصال workflow جدید بدون فعال‌کردن markerهای قدیمی، سپس backup و restore rehearsal تازه، migration دوگانه، جابه‌جایی API و وب و پذیرش کامل Sandbox.

