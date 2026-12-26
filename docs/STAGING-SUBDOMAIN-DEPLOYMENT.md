# راه‌اندازی Staging روی زیردامنه‌های Persoona

این راهنما از دامنه موجود استفاده می‌کند و هیچ تغییری روی Production انجام نمی‌دهد.

## نام میزبان‌ها

| کاربرد | آدرس |
|---|---|
| فروشگاه آزمایشی | `https://staging.persoona.ir` |
| API و Callback آزمایشی | `https://staging-api.persoona.ir` |
| فروشگاه واقعی | `https://persoona.ir` |

فقط همین دو میزبان برای Staging مجازند. استفاده از `www`، `admin`، دامنه اصلی یا هر زیردامنه دیگری در تنظیمات Staging رد می‌شود.

## ۱. DNS

در پنل DNS دو رکورد A بسازید و هر دو را به IPv4 عمومی همان VPS فعلی اشاره دهید:

| Type | Name/Host | Value |
|---|---|---|
| A | `staging` | `<VPS_PUBLIC_IPV4>` |
| A | `staging-api` | `<VPS_PUBLIC_IPV4>` |

- مقدار واقعی IP را از پنل ارائه‌دهنده VPS یا تنظیمات فعلی DNS رکورد Production بردارید؛ IP را حدس نزنید.
- اگر VPS آدرس IPv6 فعال و پیکربندی‌شده ندارد، رکورد AAAA نسازید.
- اگر DNS proxy/CDN فعال است، تنظیم TLS آن باید به‌صورت Full (strict) باشد و گواهی معتبر روی Origin نصب شود. برای شروع می‌توان رکوردها را DNS-only نگه داشت.
- پس از انتشار DNS، هر دو hostname باید به همان VPS برسند؛ سپس TLS برای هر دو نام صادر شود.

## ۲. جداسازی روی VPS

Staging نباید از مسیر فایل یا سرویس Production استفاده کند. ساختار پیشنهادی:

- کد: `/var/www/persoona-staging`
- فرانت‌اند: `/var/www/persoona-staging/front-end/dist`
- Backend با سرویس systemd مستقل و پورت داخلی `127.0.0.1:5001`
- دیتابیس مستقل: `persoona_staging`
- role مستقل PostgreSQL: `persoona_staging_app`
- پوشه Upload و رسید خصوصی مستقل در زیر مسیر Staging
- فایل Environment مستقل، با مالکیت محدود به کاربر سرویس

از کپی کردن `.env` تولیدی به Staging خودداری کنید. مقادیر JWT و رمزنگاری باید جداگانه تولید شوند.

## ۳. Environment فرانت‌اند

در زمان Build نسخه آزمایشی:

```dotenv
VITE_API_URL=https://staging-api.persoona.ir/api
```

سپس Build با mode مناسب Staging انجام شود. مقدار `VITE_API_URL` نباید به API Production اشاره کند.

## ۴. Environment بک‌اند Staging

مقادیر غیرمحرمانه مورد انتظار:

```dotenv
NODE_ENV=production
STAGING_ENVIRONMENT=true
PORT=5001
TRUST_PROXY=true
FRONTEND_URL=https://staging.persoona.ir
FRONTEND_ORIGINS=https://staging.persoona.ir
PAYMENT_CALLBACK_URL=https://staging-api.persoona.ir/api/payments/callback
ZARINPAL_SANDBOX=true
ZARINPAL_LIVE_PAYMENTS_ALLOWED=false
DATABASE_URL=postgresql://persoona_staging_app:<PASSWORD>@127.0.0.1:5432/persoona_staging?schema=public
```

موارد زیر را فقط در Secret Store یا EnvironmentFile محافظت‌شده Staging قرار دهید و در Git، چت یا لاگ چاپ نکنید:
- `JWT_SECRET`: مقدار تصادفی مستقل با حداقل ۳۲ بایت.
- `PAYMENT_SETTINGS_ENCRYPTION_KEY`: کلید مستقل ۳۲ بایتی Base64.
- رمز role دیتابیس Staging.
- Merchant ID مربوط به Sandbox زرین‌پال.

در Staging هیچ‌گاه `ZARINPAL_LIVE_PAYMENTS_ALLOWED=true` نکنید.

## ۵. Nginx و TLS

دو server block مستقل لازم است:
- `staging.persoona.ir`: فایل‌های Build از مسیر `front-end/dist` محیط Staging را سرو کند و fallback مسیرهای SPA به `index.html` داشته باشد.
- `staging-api.persoona.ir`: درخواست‌ها را فقط به `http://127.0.0.1:5001` پروکسی کند.

گواهی TLS باید هر دو hostname را پوشش دهد. تنظیمات فعلی `persoona.ir` و `www.persoona.ir` را جایگزین یا بازنویسی نکنید؛ server blockهای Staging را جدا اضافه کنید.

## ۶. ترتیب اجرای امن

1. ابتدا رکوردهای DNS و TLS را آماده کنید.
2. پوشه و سرویس Staging، role و دیتابیس مجزا را بسازید.
3. از دیتابیس خالی Staging Backup بگیرید و بازیابی آن را آزمایش کنید.
4. Environment را تنظیم و صحت مقادیر اتصال را بدون چاپ secretها بررسی کنید.
5. روی دیتابیس Staging فقط `npx prisma migrate status` را اجرا کنید؛ سپس پس از تأیید نام DB و Backup، Migrationهای افزایشی را با `npx prisma migrate deploy` اعمال کنید.
6. Build فرانت‌اند را با API Staging بسازید و هر دو سرویس را راه‌اندازی کنید.
7. GitHub Actions workflow با نام `Staging preflight` را با دو URL دقیق اجرا کنید.
8. پس از Preflight موفق، پذیرش دستی فروش، آپلود رسید، نقش‌ها و پرداخت Sandbox را طبق `STAGING-RELEASE-GATE.md` انجام دهید.

## ممنوعیت‌های انتشار

- روی Production، Migration، Restart، Deploy یا تغییر درگاه انجام ندهید تا مجوز جداگانه مالک پروژه صادر شود.
- Staging نباید به دیتابیس، role، پوشه Upload، JWT Secret یا کلید رمزنگاری Production متصل شود.
- داده مشتری واقعی را به Staging منتقل نکنید.
- موفقیت CI یا Preflight به‌تنهایی به معنی موفقیت پرداخت Sandbox یا مجوز فعال‌سازی پرداخت واقعی نیست.
