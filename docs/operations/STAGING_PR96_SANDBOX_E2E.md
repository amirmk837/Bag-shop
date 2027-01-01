# پذیرش نهایی خرید Sandbox برای Candidate نسخه PR96

این گردش‌کار یک **آزمایش عملیاتی یک‌باره و تغییردهندهٔ داده‌های Staging** است؛ تست CI یا تست Production نیست. اجرای آن فقط پس از آماده‌سازی، مهاجرت و فعال‌سازی همان Candidate دقیق روی Staging مجاز است.

## پیش‌نیازهای الزامی

1. PR #97 (آماده‌سازی Candidate دقیق) و PR #98 (مهاجرت ۶۴→۶۵ و شواهد امن) باید جداگانه بازبینی و با مجوز مالک مخزن ادغام شده باشند.
2. Candidate دقیق head فعلی PR #96 باید قبلاً روی Staging آماده، backup/restore شده، migration شده و API/Web آن به‌صورت جداگانه فعال شده باشد.
3. PR #96 باید همچنان باز و Draft باشد؛ SHA ورودی باید با head فعلی آن دقیقاً یکسان باشد.
4. سرویس persoona-staging-api.service باید فعال باشد؛ pointerهای API و Web و فایل persoona-staging-build.json باید دقیقاً همان SHA را نشان دهند.
5. پرداخت Staging باید SANDBOX باشد و serverLivePaymentsAllowed=false در build metadata و runtime برقرار باشد.
6. یک روش ارسال فعال و حداقل یک محصول/رنگ با موجودی کافی برای فروش آزمایشی یک واحد در Staging موجود باشد.

اگر هرکدام از این شروط برقرار نباشد، workflow باید پیش از ایجاد مشتری یا شروع پرداخت متوقف شود.

## نحوه اجرا

پس از ادغام مجاز همین workflow در main، از GitHub Actions، workflow با عنوان **PR96 Staging Sandbox end-to-end checkout acceptance** را به‌صورت دستی و فقط از شاخه main اجرا کنید.

- candidate_sha: SHA کامل و فعلی head در PR #96.
- confirmation: مقدار دقیق RUN-PR96-STAGING-SANDBOX-E2E.

Workflow خودش PR #96 را از نظر open، Draft، base و head بررسی می‌کند، سپس SHA را مجدداً از GitHub fetch می‌کند. فقط بعد از این کنترل‌ها به Staging متصل می‌شود و با دسترسی غیر-root صرفاً هویت release فعال را می‌خواند؛ هیچ pointer، فایل، سرویس یا تنظیمی را تغییر نمی‌دهد. این workflow از همان concurrency group عملیات release استفاده می‌کند تا با backup، migration، activation یا rollback هم‌زمان نشود.

## سناریوهای بررسی‌شده

- پاسخ HTTP و HTML فروشگاه و تطبیق build metadata با Candidate دقیق.
- ثبت یک مشتری آزمایشی با نقش USER، نشانی تحویل و سبد یک‌قلمی.
- تأیید endpoint محصولات/موجودی، روش ارسال فعال و فعال بودن Zarinpal با environment برابر SANDBOX.
- شروع پرداخت با idempotency key؛ پیش از پرداخت باید checkout attempt در حالت REQUESTED باشد و orderId، refId و verifiedAt خالی باشند.
- انتقال فقط به دامنه HTTPS رسمی Sandbox و تعامل با دکمهٔ پرداخت Sandbox.
- بررسی سمت سرور پس از Callback/Verify: یک سفارش PAID، یک پرداخت PAID، refId و verifiedAt معتبر.
- تطبیق تاریخچه سفارش مشتری، callback تکراری، تکرار همان idempotency key، کاهش دقیق یک واحد موجودی و پاک‌شدن سبد.
- گزارش صریح اینکه هیچ درخواست پرداختی به Production ارسال نشده است.

## اثرات جانبی و پاک‌سازی

این تست عمداً دادهٔ آزمایشی واقعی در Staging ایجاد می‌کند. در اجرای موفق:
- یک حساب آزمایشی USER و یک نشانی در Staging ثبت می‌شود.
- یک checkout attempt، یک پرداخت Sandbox و یک سفارش PAID در Staging ثبت می‌شود.
- موجودی یک محصول و در صورت انتخاب رنگ، موجودی همان رنگ دقیقاً یک واحد کم می‌شود.
- سفارش، مشتری و سوابق مالی آزمایشی **برای ممیزی نگه داشته می‌شوند**؛ workflow حذف خودکار انجام نمی‌دهد.

در اجرای ناموفق، ممکن است حساب، نشانی، سبد یا checkout attempt ناقص باقی بماند. قبل از اجرای مجدد باید نتیجه و داده‌های اجرای قبلی در Staging بررسی و با تصمیم اپراتور تعیین‌تکلیف شود. اجرای مجدد صرفاً برای گرفتن یک نشان سبز مجاز نیست؛ هر اجرا می‌تواند موجودی واقعی Staging را تغییر دهد.

## مرزهای قطعی

- هیچ پول واقعی جابه‌جا نمی‌شود؛ صفحه پرداخت باید روی sandbox.zarinpal.com بماند.
- هیچ درخواست پرداخت Production ارسال نمی‌شود.
- workflow هیچ migration، backup، restore، deploy، pointer switch، restart/reload سرویس، تغییر Nginx یا تغییر env انجام نمی‌دهد.
- اگر Candidate فعال یا build metadata با SHA ورودی برابر نباشد، تست قبل از ساخت مشتری رد می‌شود.
- اجرای این workflow مجوز انتشار Production یا فعال‌سازی درگاه زنده محسوب نمی‌شود.
