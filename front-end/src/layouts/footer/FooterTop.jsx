import { useEffect, useState } from "react";
import { FiPhone } from "react-icons/fi";
import { FaInstagram, FaTelegramPlane, FaWhatsapp } from "react-icons/fa";
import { useSiteSettings } from "../../context/useSiteSettings";

const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:5000/api"
).replace(/\/$/, "");

const SOCIAL_META = {
  INSTAGRAM: { label: "اینستاگرام", Icon: FaInstagram, color: "bg-gradient-to-br from-purple-600 via-pink-500 to-orange-400" },
  TELEGRAM: { label: "تلگرام", Icon: FaTelegramPlane, color: "bg-sky-500" },
  WHATSAPP: { label: "واتساپ", Icon: FaWhatsapp, color: "bg-green-600" },
  BALE: { label: "بله", color: "bg-blue-600", mark: "ب" },
  RUBIKA: { label: "روبیکا", color: "bg-purple-600", mark: "R" },
};

const SocialIcon = ({ platform }) => {
  const item = SOCIAL_META[platform] || { label: platform, color: "bg-zinc-700", mark: "↗" };

  if (item.Icon) {
    const Icon = item.Icon;
    return (
      <span className={`theme-dark-overlay flex h-11 w-11 items-center justify-center rounded-xl text-white ${item.color}`}>
        <Icon size={23} />
      </span>
    );
  }

  return (
    <span aria-hidden="true" className={`theme-dark-overlay flex h-11 w-11 items-center justify-center rounded-xl text-xl font-black text-white ${item.color}`}>
      {item.mark}
    </span>
  );
};

const FooterTop = ({ showContact = true, showSocial = true }) => {
  const [socialLinks, setSocialLinks] = useState([]);
  const [showPhone, setShowPhone] = useState(false);
  const { siteSettings: site } = useSiteSettings();

  useEffect(() => {
    const controller = new AbortController();

    const loadSocialLinks = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/social-links`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("دریافت لینک‌های شبکه‌های اجتماعی ناموفق بود.");

        const result = await response.json();
        const links = Array.isArray(result.data) ? result.data : [];

        setSocialLinks(
          links
            .filter((item) => item.isActive !== false && typeof item.url === "string" && /^https?:\/\//i.test(item.url.trim()))
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
        );
      } catch (error) {
        if (error.name !== "AbortError") console.error("Social links:", error);
      }
    };

    loadSocialLinks();
    return () => controller.abort();
  }, []);

  return (
    <div className="grid grid-cols-1 items-center gap-8 sm:grid-cols-2 lg:grid-cols-3">
      <a
        href="/"
        aria-label={`صفحه اصلی ${site?.storeName || "Persoona"}`}
        className="footer-brand-block group flex items-center justify-center gap-3 rounded-2xl sm:justify-start"
      >
        <img
          src={site?.logoUrl ? `${(import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/api\/?$/, "")}${site.logoUrl}` : site?.footerLogoUrl ? `${(import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/api\/?$/, "")}${site.footerLogoUrl}` : "/images/brand-logo.svg"}
          alt={`لوگوی ${site?.storeName || "Persoona"}`}
          className="h-12 w-12 rounded-xl object-contain p-1 transition-transform duration-300 group-hover:scale-105 sm:h-14 sm:w-14"
        />
        <div>
          <p className="footer-brand-title text-lg font-black sm:text-xl">{site?.storeName || "Persoona"}</p>
          <p className="footer-brand-subtitle mt-1 text-xs">{site?.headerText || "همراه انتخاب بهتر شما"}</p>
        </div>
      </a>

      {showContact && (
      <div className="footer-contact-group flex flex-col items-center justify-center gap-3">
        <div className="relative w-full max-w-xs">
          <a
            href={site?.phone ? `tel:${site.phone.replace(/[^0-9+]/g, "")}` : undefined}
            dir="rtl"
            className="footer-contact-link group flex w-full items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4 transition-all duration-300 hover:border-white/20 hover:bg-white/[0.07] sm:hidden"
          >
            <span className="footer-contact-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white"><FiPhone size={21} /></span>
            <span><span className="footer-contact-label block text-xs text-zinc-400">تماس با ما</span><span dir="ltr" className="footer-contact-value mt-1 block text-base font-bold text-white">{site?.phone || "شماره تماس ثبت نشده"}</span></span>
          </a>
          <button type="button" aria-expanded={showPhone} aria-controls="footer-phone-panel" onClick={() => setShowPhone((value) => !value)} dir="rtl" className="footer-contact-link hidden w-full items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-right transition-all duration-300 hover:border-white/20 hover:bg-white/[0.07] sm:flex">
            <span className="footer-contact-icon flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"><FiPhone size={21} /></span>
            <span><span className="block text-xs text-zinc-400">تماس با ما</span><span className="footer-contact-value mt-1 block text-sm font-bold text-white">{showPhone ? "بستن شماره تماس" : "نمایش شماره تماس"}</span></span>
          </button>
          {showPhone && (
            <div id="footer-phone-panel" role="dialog" aria-label="شماره تماس فروشگاه" className="absolute bottom-full z-20 mb-3 w-full footer-phone-panel rounded-xl border border-white/10 bg-zinc-900 p-4 text-center shadow-2xl">
              <p className="text-xs text-zinc-400">شماره تماس فروشگاه</p>
              {site?.phone ? <a href={`tel:${site.phone.replace(/[^0-9+]/g, "")}`} dir="ltr" className="mt-2 block font-bold text-white hover:text-cyan-300">{site.phone}</a> : <p className="mt-2 text-sm text-zinc-500">شماره تماس ثبت نشده است.</p>}
            </div>
          )}
        </div>
        {(site?.contactEmail || site?.storeAddress) && (
          <div className="footer-contact-muted w-full max-w-xs space-y-2 text-center text-xs text-zinc-400">
            {site?.contactEmail && <a href={"mailto:" + site.contactEmail} className="block transition hover:text-cyan-400">{site.contactEmail}</a>}
            {site?.storeAddress && (site?.mapUrl ? (
              <a href={site.mapUrl} target="_blank" rel="noopener noreferrer" className="block leading-6 transition hover:text-cyan-400">{site.storeAddress}</a>
            ) : <p className="leading-6">{site.storeAddress}</p>)}
          </div>
        )}
      </div>
      )}

      {showSocial && (
      <section aria-label="شبکه‌های اجتماعی فروشگاه" className="flex min-w-0 flex-col items-center gap-3 sm:col-span-2 lg:col-span-1 lg:items-end">
        <div className="text-center lg:text-right"><p className="footer-social-title text-sm font-extrabold">همراه ما در شبکه‌های اجتماعی</p><p className="footer-social-caption mt-1 text-xs text-zinc-400">آخرین خبرها و پیشنهادهای پرسونـا</p></div>
        <div className="flex flex-wrap items-center justify-center gap-3 lg:justify-end">
        {socialLinks.map((item) => {
          const label = item.label || item.platform;
          return (
            <a
              key={item.platform}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={item.channelName?.trim() || label}
              title={item.channelName?.trim() || label}
              className="rounded-xl transition duration-300 hover:-translate-y-1 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <span className="flex flex-col items-center gap-1"><SocialIcon platform={item.platform} /><span className="max-w-24 truncate text-[11px] text-zinc-400">{item.channelName?.trim() || label}</span></span>
            </a>
          );
        })}
        {socialLinks.length === 0 && <p className="footer-social-caption rounded-xl border border-white/10 px-4 py-3 text-xs text-zinc-400">لینک شبکه‌های اجتماعی به‌زودی اضافه می‌شود.</p>}
        </div>
      </section>
      )}
    </div>
  );
};

export default FooterTop;
