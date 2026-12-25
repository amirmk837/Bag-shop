import FooterTop from "./FooterTop";
import FooterAbout from "./FooterAbout";
import { useSiteSettings } from "../../context/useSiteSettings";
import FooterTrustBadges from "./FooterTrustBadges";
import FooterShippingLinks from "./FooterShippingLinks";

const Footer = () => {
  const { siteSettings: site } = useSiteSettings();
  return (
    <footer dir="rtl" className="site-footer-shell footer-premium-shell relative mt-14 overflow-hidden border-t px-4 py-10 sm:px-6 sm:py-14 md:px-10">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -right-28 -top-32 h-80 w-80 rounded-full bg-cyan-400/[0.08] blur-[100px]" />
        <div className="absolute -left-28 bottom-0 h-80 w-80 rounded-full bg-violet-400/[0.08] blur-[110px]" />
        <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-cyan-300/50 to-transparent" />
      </div>
      <div className="footer-premium-inner relative mx-auto max-w-7xl">
        <div className="footer-premium-top rounded-[2rem] border p-5 sm:p-8"><FooterTop showContact={site?.showFooterContact !== false} showSocial={site?.showFooterSocialLinks !== false} /></div>
        <div className="mt-6 grid gap-5 md:grid-cols-2">
          {site?.showFooterTrustBadges !== false && <section className="footer-premium-section rounded-2xl border p-5 sm:p-6"><h2 className="mb-4 text-sm font-black">نمادهای اعتماد</h2><FooterTrustBadges /></section>}
          {site?.showFooterShippingLinks !== false && <section className="footer-premium-section rounded-2xl border p-5 sm:p-6"><FooterShippingLinks /></section>}
        </div>
        {site?.showFooterAboutLinks !== false && <section className="footer-premium-links mt-6 flex flex-col gap-3 rounded-2xl border px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-7"><h2 className="text-sm font-black">دسترسی سریع</h2><FooterAbout /></section>}
        {site?.showFooterCaption !== false && <div className="footer-premium-caption mt-6 border-t pt-5 text-center"><p className="text-xs sm:text-sm">{site?.footerCaption || `© ${site?.storeName || "Persoona"} — تمامی حقوق محفوظ است.`}</p></div>}
      </div>
    </footer>
  );
};
export default Footer;
