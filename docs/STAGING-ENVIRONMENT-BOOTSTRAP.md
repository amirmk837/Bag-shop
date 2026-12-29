# Persoona — Staging Bootstrap Runbook

این سند برای ایجاد یک محیط آزمایشی مستقل است. اجرای آن به‌خودی‌خود هیچ زیرساختی را تغییر نمی‌دهد؛ دستورات provisioning، DNS، TLS، firewall، Secret Store و systemd باید توسط مالک زیرساخت و پس از تأیید جداگانه اجرا شوند.

## 0. اصول غیرقابل‌مذاکره

- Staging باید از Production در سطح VM/سرویس، PostgreSQL، role، فایل‌ها، رمزها، کوکی‌ها و درگاه پرداخت جدا باشد.
- دامنه‌ها فقط این دو مقدارند:
  - Frontend: `https://staging.persoona.ir`
  - API/Callback: `https://staging-api.persoona.ir`
- هیچ اتصال Staging به دیتابیس، فایل‌های خصوصی، JWT secret، encryption key یا Merchant زنده Production مجاز نیست.
- پرداخت فقط Sandbox؛ مقدار `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false` اجباری است.
- تا پیش از تأیید مالک، هیچ DNS، سرور، firewall، سرویس، دیتابیس، Migration یا پرداختی ایجاد/تغییر داده نشود.
- از `prisma migrate reset`، `prisma db push` و DDL مخرب استفاده نشود.

## 1. آماده‌سازی زیرساخت

| جزء | الزام پذیرش |
|---|---|
| DNS | دو رکورد A مستقل یا مقصدهای کنترل‌شده به همان Staging ingress؛ هیچ‌کدام به Production ingress اشاره نکند. |
| TLS | گواهی معتبر برای هر دو hostname؛ تمدید خودکار فعال و زنجیره کامل معتبر باشد. |
| Backend | سرویس مستقل، پورت داخلی `5001`، health check و restart policy مستقل. |
| Frontend | Build جداگانه با `VITE_API_URL=https://staging-api.persoona.ir/api`، `VITE_SITE_ORIGIN=https://staging.persoona.ir` و `VITE_PAYMENT_FLOW_READY=true` از طریق `npm run build:staging`؛ انتشار در DocumentRoot اختصاصی Staging. |
| PostgreSQL | پایگاه داده دقیق `persoona_staging` و role مستقل؛ هیچ grant یا credential مشترک با Production. |
| Storage | مسیر مستقل برای upload و private receipt؛ مسیر از DocumentRoot عمومی خارج باشد. |
| Secrets | JWT secret و کلید رمزنگاری مستقل و تصادفی؛ فقط در Secret Store سرور، نه Git یا artifact. |
| Payment | Merchant Sandbox؛ callback فقط روی API Staging و هیچ live credential مجاز نیست. |
| Egress | سرویس‌های ایمیل/پیامک/وب‌هوک به مقصد آزمایشی یا غیرفعال محدود شوند. |

## 2. تنظیمات Frontend

فایل نمونه `front-end/.env.staging.example` را به `.env.staging` کپی کنید. محتوای لازم:

```dotenv
VITE_API_URL=https://staging-api.persoona.ir/api
VITE_SITE_ORIGIN=https://staging.persoona.ir
VITE_PAYMENT_FLOW_READY=true
```

`VITE_PAYMENT_FLOW_READY=true` فقط گزینه زرین‌پال را در رابط Checkout آزمایشی قابل انتخاب می‌کند؛ مجوز واقعی شروع پرداخت را ایجاد نمی‌کند. Backend در Staging همچنان باید `ZARINPAL_SANDBOX=true` و `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false` را enforce کند. Vite در mode staging در صورت نبودن یا اشتباه بودن هر سه مقدار، Build را متوقف می‌کند. این متغیرها عمومی‌اند؛ هیچ secret یا Merchant credential نباید با پیشوند `VITE_` تعریف شود. خروجی باید فقط به DocumentRoot اختصاصی Staging منتقل شود.

## 3. تنظیمات Backend

مقادیر زیر باید در Secret Store سرویس Staging تنظیم و هنگام startup اعتبارسنجی شوند. برای مقادیر محرمانه از placeholder استفاده شده؛ مقدار نمونه را عیناً به کار نبرید.

```dotenv
NODE_ENV=production
STAGING_ENVIRONMENT=true
PORT=5001
TRUST_PROXY=true

DATABASE_URL=postgresql://<staging_role>:<strong_password>@<staging_db_host>:5432/persoona_staging
FRONTEND_URL=https://staging.persoona.ir
FRONTEND_ORIGINS=https://staging.persoona.ir
PAYMENT_CALLBACK_URL=https://staging-api.persoona.ir/api/payments/callback

ZARINPAL_SANDBOX=true
ZARINPAL_LIVE_PAYMENTS_ALLOWED=false
JWT_SECRET=<unique-random-staging-secret>
PAYMENT_SETTINGS_ENCRYPTION_KEY=<independent-32-byte-base64-staging-key>
```

نکته: `PAYMENT_SETTINGS_ENCRYPTION_KEY` باید Base64 استانداردِ دقیقاً ۳۲ بایت باشد (پس از decode طول آن ۳۲ بایت شود). کلید باید مستقل از Production تولید و فقط از Secret Store تزریق شود. Merchant Sandbox نیز باید فقط از Secret Store خوانده شود.

Guardهای برنامه باید startup را در صورت هرکدام از این موارد متوقف کنند:
- نام DB غیر از `persoona_staging` یا پورت غیر از `5001`.
- Sandbox خاموش یا live payments فعال.
- Frontend/API origin خارج از allowlist دقیق.
- callback غیر HTTPS یا hostname/path نامعتبر.
- کلید رمزنگاری نامعتبر یا نبود URL فرانت‌اند.

## 4. ترتیب استقرار Staging

1. مالک زیرساخت جداسازی DNS، TLS، سرویس، DB، role، storage و Secret Store را تأیید کند.
2. نسخه Staging باید از Candidate تأییدشده PR #51 انتخاب شود. تا وقتی PR #51 همچنان Draft است، آن را deploy نکنید. پس از تأیید و ادغام مجاز، SHA دقیق commit ادغام‌شده در `main` را ثبت کنید؛ از PR قدیمی #43، شاخه متغیر یا `latest` استفاده نکنید.
3. artifact/build با SHA ثبت‌شده تولید و checksum آن ذخیره شود.
4. پیش از Migration از دیتابیس Staging backup تهیه و بازیابی آن آزمایش شود.
5. متغیرهای محیطی را در Secret Store ثبت کنید؛ هیچ secret در command history، GitHub Actions log یا فایل داخل repo قرار نگیرد.
6. ابتدا `npx prisma migrate status` را اجرا و خروجی را بازبینی کنید؛ سپس فقط migrationهای افزایشی تأییدشده را روی DB Staging اجرا کنید.
7. مجدداً `npx prisma migrate status` اجرا کنید؛ وضعیت باید up-to-date باشد.
8. Backend و Frontend را فقط در مسیرهای Staging فعال کنید.
9. health، CORS، CSRF، cookie، sitemap و prerender را بررسی کنید.
10. Workflow `Staging preflight` پس از Push به شاخهٔ Candidate به‌صورت خودکار اجرا می‌شود؛ در صورت نیاز می‌توان آن را از GitHub Actions نیز دستی اجرا کرد. نتیجه را با دو origin دقیق HTTPS ثبت کنید.
11. سناریوهای `docs/STAGING-RELEASE-GATE.md` را اجرا و برای هرکدام PASS/FAIL/BLOCKED و شواهد ثبت کنید.

## 5. کنترل‌های پس از راه‌اندازی

- [ ] پاسخ HTTPS هر دو hostname معتبر است و هیچ redirect به Production وجود ندارد.
- [ ] API Staging فقط از Frontend مجاز درخواست مرورگری می‌پذیرد.
- [ ] Cookie احراز هویت Staging از نام مستقل `__Host-staging_auth_token` با Secure و Path=/ استفاده می‌کند.
- [ ] DB host/name/user در Staging با Production متفاوت است.
- [ ] مسیر upload/private receipt و مالکیت فایل از Production جداست.
- [ ] کلید JWT و encryption در دو محیط متفاوت‌اند و در پاسخ API/log ظاهر نمی‌شوند.
- [ ] Payment request فقط Sandbox است؛ callback و Verify نیز با حساب Sandbox انجام می‌شوند.
- [ ] ارسال ایمیل/پیامک واقعی به مشتریان غیرفعال یا محدود شده است.
- [ ] backup و restore دیتابیس Staging با موفقیت انجام شده است.
- [ ] هیچ خطای بحرانی در لاگ، مرورگر یا شبکه باقی نمانده است.

## 6. Stop conditions

در صورت مشاهده هرکدام، پذیرش Staging متوقف شود:
- DB، storage، secret یا merchant با Production مشترک باشد.
- hostname، callback یا redirect به Production اشاره کند.
- برنامه Sandbox را نپذیرد یا live payment را مجاز بداند.
- backup قابل restore نباشد.
- Migration ناشناخته، مخرب یا ناسازگار باشد.
- پرداخت، موجودی، سفارش یا notification نتیجه نامشخص/تکراری داشته باشد.

## 7. شواهدی که باید ثبت شوند

- commit SHA و artifact checksum.
- DNS/TLS validation و خروجی Staging preflight.
- نام DB و role به‌صورت غیرمحرمانه؛ هرگز connection string کامل ثبت نشود.
- migration status قبل و بعد.
- backup/restore result.
- شناسه تراکنش‌های Sandbox (بدون token/secret).
- نتایج و شواهد سناریوهای ST-01 تا ST-28.

## وضعیت

این runbook آماده‌سازی را تعریف می‌کند؛ هیچ محیط Staging در اثر ثبت این سند ساخته نشده است. تا زمان ارائه DNS/زیرساخت مستقل و اجرای واقعی preflight و پذیرش، Staging همچنان BLOCKED است. این سند مجوز Merge، deploy، Migration یا Production release نیست.
