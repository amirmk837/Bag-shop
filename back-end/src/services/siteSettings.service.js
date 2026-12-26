import prisma from "../config/prisma.js";

const SETTINGS_ID = 1;

const DEFAULTS = {
  id: SETTINGS_ID,
  storeName: "Persoona",
  logoUrl: null,
  footerLogoUrl: null,
  phone: "",
  headerText: "",
  footerAbout: "",
  footerCaption: "© Persoona — تمامی حقوق محفوظ است.",
  showPopularShowcase: true,
  showDiscountShowcase: true,
  contactEmail: "",
  storeAddress: "",
  mapUrl: "",
  legalContent: "## قوانین و شرایط استفاده از Persoona\n\nاین متن نمونه است و باید پیش از انتشار با شرایط واقعی فروشگاه تطبیق داده شود.\n\n### ثبت سفارش\nاطلاعات محصول، قیمت و هزینه ارسال در زمان نهایی‌سازی سفارش نمایش داده می‌شود.\n\n### پرداخت و ارسال\nوضعیت پرداخت و ارسال از طریق حساب کاربری قابل پیگیری است.\n\n### حریم خصوصی\nاطلاعات مشتری فقط برای پردازش سفارش، ارسال، پشتیبانی و الزامات قانونی مرتبط استفاده می‌شود.\n\n### پشتیبانی\nبرای پیگیری درخواست‌ها از راه‌های ارتباطی اعلام‌شده در سایت استفاده کنید.",
  legalUpdatedAt: null,
  storeBenefits: [
    { icon: "◈", title: "انتخاب متنوع", detail: "دسته‌بندی‌های کاربردی" },
    { icon: "٪", title: "پیشنهادهای ویژه", detail: "قیمت‌های تخفیف‌دار" },
    { icon: "↗", title: "خرید آسان", detail: "دسترسی سریع به محصولات" },
  ],
  showFooterSocialLinks: true,
  showFooterContact: true,
  showFooterTrustBadges: true,
  showFooterAboutLinks: true,
  showFooterShippingLinks: true,
  showFooterCaption: true,
};

export const normalizeSiteSettings = (settings) => {
  if (!settings) return DEFAULTS;
  return {
    ...DEFAULTS,
    ...settings,
    legalContent: settings.legalContent ?? DEFAULTS.legalContent,
    storeBenefits: Array.isArray(settings.storeBenefits) ? settings.storeBenefits : DEFAULTS.storeBenefits,
  };
};

export const getSiteSettings = async () => {
  const settings = await prisma.siteSettings.findUnique({
    where: { id: SETTINGS_ID },
  });
  return normalizeSiteSettings(settings);
};

export const updateSiteSettings = async (data) =>
  prisma.siteSettings.upsert({
    where: { id: SETTINGS_ID },
    create: { ...DEFAULTS, ...data },
    update: data,
  });
