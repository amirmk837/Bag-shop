import { useEffect, useState } from "react";
import BackPage from "../components/BackPage";
import { useSiteSettings } from "../context/useSiteSettings";
import {
  isAnalyticsOptedOut,
  setAnalyticsOptOut,
} from "../services/siteAnalyticsApi";

const sections = [
  {
    title: "اطلاعات حساب کاربری",
    body: "برای ایجاد و مدیریت حساب، نام کاربری و شماره تماس دریافت می‌شود. رمز عبور به‌صورت هش‌شده نگهداری می‌شود و متن اصلی رمز در پایگاه داده ذخیره نمی‌شود.",
  },
  {
    title: "نشانی و سفارش",
    body: "برای ثبت و تحویل سفارش، اطلاعات تحویل‌گیرنده، شماره تماس، استان، شهر، نشانی و کد پستی و در صورت ارائه شماره پلاک و واحد پردازش می‌شود. جزئیات سفارش، کالاها، تعداد، قیمت زمان ثبت، روش ارسال و وضعیت پیگیری نیز برای اجرای سفارش و پشتیبانی نگهداری می‌شود.",
  },
  {
    title: "پرداخت و رسید",
    body: "در پرداخت آنلاین، عملیات در درگاه پرداخت انجام می‌شود و فروشگاه اطلاعات لازم برای پیگیری تراکنش مانند مبلغ، وضعیت و شناسه‌های مرجع درگاه را نگهداری می‌کند. اطلاعات کامل کارت بانکی برای پرداخت آنلاین در پایگاه داده فروشگاه ذخیره نمی‌شود. در روش کارت‌به‌کارت، رسیدی که مشتری ارسال می‌کند در فضای خصوصی برای بررسی مدیر نگهداری می‌شود و ممکن است شامل اطلاعات تراکنش بانکی باشد.",
  },
  {
    title: "پشتیبانی و دیدگاه‌ها",
    body: "متن درخواست‌های پشتیبانی، پیام‌های ردوبدل‌شده و دیدگاه‌های محصول برای پاسخ‌گویی، پیگیری سفارش و بهبود خدمات ذخیره می‌شوند. اطلاعاتی که در متن پیام یا تصویر رسید وارد می‌کنید نیز ممکن است حاوی داده شخصی باشد؛ از ارسال اطلاعات غیرضروری خودداری کنید.",
  },
  {
    title: "آمار بازدید صفحات",
    body: "برای تهیه آمار داخلی، یک شناسه تصادفی مستعار در حافظه محلی مرورگر (Local Storage) با اعتبار ۳۰ روز نگهداری می‌شود. مسیر صفحه بدون Query String و بخش پس از #، دامنه ارجاع‌دهنده، دسته‌بندی کلی دستگاه، سیستم‌عامل و مرورگر و زمان بازدید ثبت می‌شود. رکورد آمار بازدید در پایگاه داده برنامه شامل نشانی IP نیست و صفحات مدیریت از آمار عمومی کنار گذاشته می‌شوند.",
  },
  {
    title: "هدف استفاده و اشتراک‌گذاری",
    body: "اطلاعات برای احراز هویت، پردازش سفارش، پرداخت، ارسال، پشتیبانی، امنیت و تهیه آمار داخلی استفاده می‌شود. اطلاعات لازم برای تکمیل پرداخت یا تحویل سفارش، حسب نیاز در اختیار درگاه پرداخت یا شرکت حمل‌ونقل مربوط قرار می‌گیرد. اطلاعات مشتریان برای فروش به تبلیغ‌کنندگان ارائه نمی‌شود.",
  },
  {
    title: "نگهداری و درخواست بررسی اطلاعات",
    body: "اطلاعات تا زمانی که برای ارائه خدمات، پشتیبانی، رسیدگی به اختلاف‌ها، سوابق مالی یا الزامات قانونی لازم باشد نگهداری می‌شود. برای درخواست بررسی یا اصلاح اطلاعات حساب می‌توانید از راه‌های ارتباطی فروشگاه استفاده کنید. حذف برخی سوابق ممکن است به‌دلیل تعهدات مالی، قراردادی یا قانونی امکان‌پذیر نباشد.",
  },
];

export default function PrivacyPolicy() {
  const { siteSettings: site } = useSiteSettings();
  const [analyticsOptedOut, setAnalyticsOptedOut] = useState(false);
  const [preferenceError, setPreferenceError] = useState("");

  useEffect(() => {
    setAnalyticsOptedOut(isAnalyticsOptedOut());
  }, []);

  const toggleAnalytics = () => {
    const nextValue = !analyticsOptedOut;
    if (!setAnalyticsOptOut(nextValue)) {
      setPreferenceError("ذخیره تنظیم حریم خصوصی در مرورگر ممکن نشد.");
      return;
    }
    setAnalyticsOptedOut(nextValue);
    setPreferenceError("");
  };

  return (
    <main dir="rtl" className="mx-auto min-h-[60vh] w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="mb-7"><BackPage fallback="/" /></div>
      <article className="rounded-3xl border border-white/10 bg-zinc-900/80 p-5 text-white shadow-xl sm:p-8">
        <p className="text-sm font-semibold text-cyan-400">{site?.storeName || "Persoona"}</p>
        <h1 className="mt-2 text-2xl font-black sm:text-3xl">سیاست حریم خصوصی</h1>
        <p className="mt-4 text-sm leading-8 text-zinc-300">
          در این صفحه توضیح داده می‌شود چه اطلاعاتی هنگام استفاده از فروشگاه پردازش می‌شود و آمار بازدید چگونه قابل کنترل است.
        </p>

        <div className="mt-8 space-y-7">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-base font-bold text-cyan-300">{section.title}</h2>
              <p className="mt-2 text-sm leading-8 text-zinc-300">{section.body}</p>
              {section.title === "آمار بازدید صفحات" && (
                <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 p-4">
                  <p className="text-sm leading-7 text-zinc-200">
                    وضعیت فعلی: {analyticsOptedOut ? "ثبت آمار بازدید در این مرورگر غیرفعال است." : "ثبت آمار بازدید در این مرورگر فعال است."}
                  </p>
                  <button
                    type="button"
                    aria-pressed={analyticsOptedOut}
                    onClick={toggleAnalytics}
                    className="mt-3 rounded-xl bg-cyan-500 px-4 py-2 text-sm font-bold text-slate-950 transition hover:bg-cyan-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
                  >
                    {analyticsOptedOut ? "فعال‌کردن آمار بازدید" : "غیرفعال‌کردن آمار بازدید"}
                  </button>
                  {preferenceError && (
                    <p role="alert" className="mt-2 text-sm text-red-300">{preferenceError}</p>
                  )}
                  <p className="mt-3 text-xs leading-6 text-zinc-400">
                    این انتخاب فقط در همین مرورگر ذخیره می‌شود و از ثبت بازدیدهای بعدی جلوگیری می‌کند؛ آمار ثبت‌شده قبلی را حذف نمی‌کند. پاک‌کردن داده‌های سایت از مرورگر ممکن است این انتخاب را نیز پاک کند.
                  </p>
                </div>
              )}
            </section>
          ))}
        </div>

        <p className="mt-8 border-t border-white/10 pt-5 text-sm leading-7 text-zinc-400">
          برای درخواست بررسی اطلاعات یا پرسش درباره حریم خصوصی، از راه‌های ارتباطی درج‌شده در پایین سایت استفاده کنید.
          {site?.phone ? ` شماره تماس فروشگاه: ${site.phone}` : ""}
        </p>
      </article>
    </main>
  );
}
