# وضعیت تثبیت و آمادگی انتشار Persoona

آخرین بازبینی: 2026-12-27

## نسخه ادغام‌شده

- PR: [#43](https://github.com/amirmk837/Bag-shop/pull/43)
- شاخه مقصد: `feature/persoona-completion-pass`
- Commit ادغام Squash: `b86c4acb492088bdd19fbaa927addcdc94abc25a`
- PR #43 ادغام شده است؛ این سند وضعیت قدیمی «باز و ادغام‌نشده» را جایگزین می‌کند.

## شواهد CI روی Commit ادغام‌شده

- [Project checks — Run 52039408630](https://github.com/amirmk837/Bag-shop/actions/runs/52039408630)
- نتیجه Jobها:
  - browser-smoke: success
  - frontend: success
  - backend: success
- سه Job از سه Job موفق شده‌اند.
- اجرای pull_request روی merge SHA و combined commit statuses خالی بوده‌اند؛ نتیجه موفق بالا از GitHub Actions با event مربوط به push ثبت شده است.
- این نتیجه به معنای اجرای تست روی Staging یا تأیید پرداخت Sandbox نیست.

## کنترل‌های زیرساخت و امنیت در کد

- اعتبارسنجی fail-fast متغیرهای محیطی با Zod.
- اجبار HTTPS در Production، محدودسازی CORS به Originهای دقیق و CSRF برای درخواست‌های تغییردهنده.
- هدرهای امنیتی پایه، حذف X-Powered-By و محدودیت JSON body به 1 MiB.
- محدودکننده نرخ برای ورود، ثبت‌نام، شروع پرداخت، Callback و عملیات کارت‌به‌کارت.
- رسید بانکی با بررسی امضای فایل، سقف 5 MiB، نام تصادفی، پوشه خصوصی و مجوز فایل محدود.
- احراز هویت مبتنی بر کوکی امن، کنترل نسخه توکن و RBAC.
- Staging با نام میزبان، پورت، دیتابیس، کلید رمزنگاری و درگاه Sandbox مجزا.
- CI شامل audit وابستگی‌های Production، lint/build، تست‌های Backend و PostgreSQL و مرورگر.

## سخت‌سازی CI در PR زیرساخت

- محدودسازی GITHUB_TOKEN در Project checks به `contents: read`.
- افزودن CodeQL با queryهای `security-extended` و اسکن زمان‌بندی‌شده JavaScript/TypeScript.
- فعال‌سازی Dependabot برای وابستگی‌های npm بک‌اند، فرانت‌اند و GitHub Actions.
- این موارد تا اجرای کامل workflowهای PR زیرساخت، «پیاده‌سازی‌شده، اما هنوز CI-تأییدنشده» محسوب می‌شوند.

## موانع خارج از مخزن

این موارد از طریق GitHub قابل انجام یا اثبات نیستند و نیازمند دسترسی مالک زیرساخت‌اند:

- Provision کردن DNS/TLS و سرویس‌های Staging.
- ایجاد PostgreSQL و role مستقل، Storage مستقل و Secret Store مجزا.
- اجرای migration فقط روی Staging و بررسی `prisma migrate status`.
- اجرای workflow دستی Staging preflight و ثبت نتایج.
- اجرای سناریوهای پذیرش ST-01 تا ST-28 و تست واقعی Zarinpal Sandbox.
- تمرین Backup/Restore و اثبات Rollback.
- بررسی واقعی Nginx، Firewall، SELinux، systemd، مجوز فایل‌ها و دسترسی شبکه Production.

## سیاست انتشار

- هیچ Production deploy، restart، migration، تغییر DNS/firewall یا پرداخت واقعی در این کار انجام نشده است.
- هیچ Production credential یا دیتابیس در تست‌ها استفاده نشده است.
- Migrationها باید افزایشی باشند؛ `migrate reset` و `prisma db push` ممنوع‌اند.
- انتشار فقط پس از پذیرش Staging، Backup قابل بازیابی، برنامه Atomic/Blue-Green و مجوز جداگانه مالک مجاز است.

## نتیجه

تثبیت کد ادغام‌شده و CI اصلی روی SHA ادغام‌شده موفق است. سخت‌سازی CI و اسکن امنیتی در PR جداگانه ارائه شده است. زیرساخت Staging و کنترل‌های عملیاتی Production هنوز اجرا و تأیید نشده‌اند؛ بنابراین «آماده انتشار Production» اعلام نمی‌شود.
