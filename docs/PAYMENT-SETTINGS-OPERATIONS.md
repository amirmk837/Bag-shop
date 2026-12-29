# مدیریت امن تنظیمات درگاه پرداخت

## مدل پیکربندی
- Merchant ID از پنل مدیریت دریافت می‌شود؛ هم مقدار تنظیمات و هم snapshot مربوط به تراکنش‌های جدید با AES-256-GCM رمزنگاری می‌شوند.
- کلید ۳۲ بایتی Base64 با متغیر محیطی `PAYMENT_SETTINGS_ENCRYPTION_KEY` نگهداری می‌شود؛ هرگز در Git یا مرورگر قرار نگیرد.
- API عادی فقط مقدار ماسک‌شده را می‌دهد. افشای مقدار کامل از endpoint مجزای POST انجام می‌شود، محدودیت نرخ دارد و رویداد ممیزی بدون مقدار محرمانه ثبت می‌کند.
- فیلدهای پروتکل زرین‌پال قابل تعریف آزاد از پنل نیستند. Merchant ID، مبلغ، Callback، Authority و Verify قرارداد ثابت سمت سرورند.
- callback باید URL امن با مسیر ثابت `/api/payments/callback` باشد.
- محیط تراکنش روی Payment ذخیره می‌شود تا Verify تراکنش قدیمی از محیطی که در آن آغاز شده استفاده کند.
- تغییر تنظیمات اتصال، درگاه را غیرفعال می‌کند و نیازمند فعال‌سازی مجدد است.

## سیاست فعال‌سازی
- `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false` به‌صورت پیش‌فرض جلوی فعال‌سازی Production را می‌گیرد.
- این متغیر فقط پس از تکمیل پذیرش Staging و تأیید مالک سامانه باید در secret store سرور به true تغییر کند.
- در Staging، فقط SANDBOX مجاز است.
- پنل هیچ‌گاه کلید رمزنگاری یا مجوز سرور را نمایش یا تغییر نمی‌دهد.

## IP و UUID ارائه‌شده
- Merchant ID در API v4 زرین‌پال به‌عنوان فیلد `merchant_id` ارسال می‌شود و نمونه‌های SDK رسمی آن را به شکل UUID نشان می‌دهند.
- UUID صرفاً از روی قالب، مالکیت یا کاربرد واقعی یک شناسه خاص را اثبات نمی‌کند.
- کد پیگیری درخواست تأیید IP و وضعیت تأیید IP در قرارداد درخواست/Verify پرداختی که در این مخزن پیاده‌سازی شده وجود ندارد؛ تا زمان دریافت سند رسمی یا پاسخ قابل استناد از زرین‌پال، چنین فیلدی به تنظیمات اضافه یا Verified اعلام نمی‌شود.
- IP عمومی سرور باید از میزبان/ارائه‌دهنده سرور استخراج و در صورت نیاز از مسیر رسمی پشتیبانی/پنل پذیرنده پیگیری شود؛ این برنامه نباید آن را به‌عنوان پارامتر پرداخت جعل کند.

## راه‌اندازی
1. روی سرور کلید جدید بسازید: `openssl rand -base64 32`.
2. آن را فقط در EnvironmentFile/Secret Store بک‌اند به‌عنوان `PAYMENT_SETTINGS_ENCRYPTION_KEY` ثبت کنید.
3. `ZARINPAL_LIVE_PAYMENTS_ALLOWED` را تا زمان تأیید نهایی false نگه دارید.
4. Migration افزایشی را روی Staging اجرا و backup/restore را آزمایش کنید.
5. Merchant ID و Callback را از پنل وارد کنید و ابتدا فقط Sandbox را بیازمایید.
6. بعد از تأیید دستی تمام سناریوهای پرداخت، مجوز Production را جداگانه فعال کنید.

مقادیر legacy در ستون `merchantId` تا زمان provision شدن کلید حفظ می‌شوند؛ پس از ثبت کلید، اولین خواندن تنظیمات آن‌ها را با به‌روزرسانی شرطی و امن به AES-256-GCM منتقل و ستون plaintext را پاک می‌کند. snapshotهای قدیمی پرداخت نیز برای سازگاری حفظ می‌شوند؛ snapshot پرداخت‌های جدید رمزنگاری‌شده‌اند. Snapshotهای قدیمی شناسه پذیرنده دست‌نخورده و برای سازگاری خوانده می‌شوند؛ snapshot پرداخت‌های جدید در ستون رمزنگاری‌شده جداگانه ذخیره می‌شود.


## استفاده از دامنه فعلی برای Staging
برای جلوگیری از خرید دامنه جدید، محیط آزمایشی فقط روی دو hostname دقیق زیر مجاز است:
- Frontend: `https://staging.persoona.ir`
- Backend/API و Callback: `https://staging-api.persoona.ir`

این مجوز به معنی اجازه استفاده از هر زیردامنه‌ای از `persoona.ir` نیست. اعتبارسنجی برنامه و Preflight فقط همین دو hostname را برای نقش مشخص‌شده می‌پذیرند.

الزامات جداسازی:
- Staging باید checkout، پوشه استقرار، سرویس systemd، پورت Node، فایل `.env` و پوشه ذخیره‌سازی خصوصی مستقل داشته باشد؛ از مسیر برنامه Production یا `public/uploads` آن استفاده نکند.
- دیتابیس و role مستقل PostgreSQL بسازید؛ نام دیتابیس Staging را `persoona_staging` بگذارید و هرگز از `persoona` استفاده نکنید.
- `JWT_SECRET` و `PAYMENT_SETTINGS_ENCRYPTION_KEY` باید مستقل و تصادفی باشند؛ کلید Staging را از Production کپی نکنید.
- کوکی `auth_token` عمداً بدون ویژگی `Domain` تنظیم می‌شود تا فقط میزبان API آن را دریافت کند. این ویژگی را به `.persoona.ir` تغییر ندهید.
- CORS و CSRF فقط باید `https://staging.persoona.ir` را بپذیرند.
- در Staging مقدارهای `STAGING_ENVIRONMENT=true`، `ZARINPAL_SANDBOX=true` و `ZARINPAL_LIVE_PAYMENTS_ALLOWED=false` باشند.
- `FRONTEND_URL=https://staging.persoona.ir`، `FRONTEND_ORIGINS=https://staging.persoona.ir` و `PAYMENT_CALLBACK_URL=https://staging-api.persoona.ir/api/payments/callback` باشند.
- در Build آزمایشی فرانت‌اند، `VITE_API_URL=https://staging-api.persoona.ir/api` تنظیم شود.
- قبل از اجرای Migration، نام دیتابیس و مسیر ذخیره‌سازی را دوباره بررسی و از دیتابیس آزمایشی Backup تهیه کنید.
