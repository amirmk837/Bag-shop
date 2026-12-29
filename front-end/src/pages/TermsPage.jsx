import { useMemo } from "react";
import BackPage from "../components/BackPage";
import { useSiteSettings } from "../context/useSiteSettings";

export default function TermsPage() {
  const { siteSettings } = useSiteSettings();
  const content = siteSettings?.legalContent || "قوانین و شرایط استفاده هنوز توسط مدیریت فروشگاه تکمیل نشده است.";
  const sections = useMemo(() => content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean), [content]);

  return (
    <main dir="rtl" className="mx-auto min-h-[60vh] w-full max-w-4xl px-4 py-10 sm:px-6 sm:py-16">
      <div className="mb-7"><BackPage fallback="/" /></div>
      <article className="rounded-3xl border border-white/10 bg-zinc-900/60 p-5 sm:p-9">
        <p className="text-sm font-semibold text-cyan-500">اطلاعات حقوقی فروشگاه</p>
        <h1 className="mt-3 text-3xl font-black text-white">قوانین و شرایط استفاده</h1>
        {siteSettings?.legalUpdatedAt && <p className="mt-3 text-xs text-zinc-500">آخرین به‌روزرسانی: {new Intl.DateTimeFormat("fa-IR", { dateStyle: "long" }).format(new Date(siteSettings.legalUpdatedAt))}</p>}
        <div className="mt-7 space-y-4">
          {sections.map((line, index) => {
            if (line.startsWith("## ")) return <h2 key={index} className="pt-3 text-xl font-bold text-white">{line.slice(3)}</h2>;
            if (line.startsWith("### ")) return <h3 key={index} className="pt-2 text-lg font-semibold text-cyan-300">{line.slice(4)}</h3>;
            return <p key={index} className="whitespace-pre-wrap text-sm leading-8 text-zinc-300">{line}</p>;
          })}
        </div>
        <p className="mt-8 border-t border-white/10 pt-4 text-xs leading-6 text-zinc-500">این متن باید متناسب با روش‌های واقعی فروش، پرداخت، ارسال و پردازش اطلاعات مشتری توسط مدیریت بازبینی و تکمیل شود.</p>
      </article>
    </main>
  );
}
