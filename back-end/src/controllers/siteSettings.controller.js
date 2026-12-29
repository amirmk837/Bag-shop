import { unlink } from "node:fs/promises";
import { resolveSiteUploadPath } from "../utils/siteUploadPath.js";
import { getSiteSettings, updateSiteSettings } from "../services/siteSettings.service.js";
import { footerCaptionSchema } from "../validators/footerCaption.validator.js";

const cleanText = (value, max) =>
  typeof value === "string" ? value.trim().slice(0, max) : undefined;

export const getSiteSettingsController = async (_req, res) => {
  try {
    return res.json({ data: await getSiteSettings() });
  } catch (error) {
    console.error("Get site settings error:", error);
    return res.status(500).json({ message: "دریافت تنظیمات سایت ناموفق بود." });
  }
};

export const updateSiteSettingsController = async (req, res) => {
  const files = Object.values(req.files || {}).flat();
  try {
    const captionValidation = footerCaptionSchema.safeParse({
      footerCaption: req.body.footerCaption,
    });

    if (!captionValidation.success) {
      await Promise.all(files.map((file) => unlink(file.path).catch(() => {})));
      return res.status(400).json({
        message: captionValidation.error.issues[0]?.message || "متن کپی‌رایت نامعتبر است.",
      });
    }

    const current = await getSiteSettings();
    const contactEmail = cleanText(req.body.contactEmail, 254) ?? current.contactEmail;
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      await Promise.all(files.map((file) => unlink(file.path).catch(() => {})));
      return res.status(400).json({ message: "ایمیل فروشگاه معتبر نیست." });
    }
    const mapUrl = cleanText(req.body.mapUrl, 2048) ?? current.mapUrl;
    if (mapUrl) {
      try {
        const parsedMapUrl = new URL(mapUrl);
        if (parsedMapUrl.protocol !== "https:" || parsedMapUrl.username || parsedMapUrl.password) throw new Error("Invalid map URL");
      } catch {
        await Promise.all(files.map((file) => unlink(file.path).catch(() => {})));
        return res.status(400).json({ message: "لینک نقشه باید یک URL معتبر HTTPS باشد." });
      }
    }
    if (typeof req.body.legalContent === "string" && req.body.legalContent.length > 20000) {
      await Promise.all(files.map((file) => unlink(file.path).catch(() => {})));
      return res.status(400).json({ message: "متن قوانین حداکثر ۲۰۰۰۰ نویسه باشد." });
    }
    const legalContent = cleanText(req.body.legalContent, 20000) ?? current.legalContent;
    let storeBenefits = current.storeBenefits;
    if (req.body.storeBenefits !== undefined) {
      try {
        const parsedBenefits = JSON.parse(req.body.storeBenefits);
        if (!Array.isArray(parsedBenefits) || parsedBenefits.length > 6 || parsedBenefits.some((item) =>
          !item || typeof item !== "object" ||
          typeof item.icon !== "string" || item.icon.trim().length > 4 ||
          typeof item.title !== "string" || !item.title.trim() || item.title.trim().length > 50 ||
          typeof item.detail !== "string" || item.detail.trim().length > 100
        )) throw new Error("Invalid benefits");
        storeBenefits = parsedBenefits.map((item) => ({
          icon: item.icon.trim(),
          title: item.title.trim(),
          detail: item.detail.trim(),
        }));
      } catch {
        await Promise.all(files.map((file) => unlink(file.path).catch(() => {})));
        return res.status(400).json({ message: "فهرست مزیت‌های فروشگاه معتبر نیست؛ حداکثر ۶ مورد با عنوان و توضیح کوتاه مجاز است." });
      }
    }
    const data = {
      storeName: cleanText(req.body.storeName, 80) || current.storeName,
      phone: cleanText(req.body.phone, 30) ?? current.phone,
      headerText: cleanText(req.body.headerText, 180) ?? current.headerText,
      footerAbout: cleanText(req.body.footerAbout, 1000) ?? current.footerAbout,
      footerCaption: captionValidation.data.footerCaption ?? current.footerCaption,
      showPopularShowcase: req.body.showPopularShowcase === undefined
        ? current.showPopularShowcase !== false
        : req.body.showPopularShowcase === "true" || req.body.showPopularShowcase === true,
      showDiscountShowcase: req.body.showDiscountShowcase === undefined
        ? current.showDiscountShowcase !== false
        : req.body.showDiscountShowcase === "true" || req.body.showDiscountShowcase === true,
      contactEmail,
      storeAddress: cleanText(req.body.storeAddress, 500) ?? current.storeAddress,
      mapUrl,
      legalContent,
      storeBenefits,
      legalUpdatedAt: legalContent !== current.legalContent ? new Date() : current.legalUpdatedAt,
      showFooterSocialLinks: req.body.showFooterSocialLinks === undefined ? current.showFooterSocialLinks !== false : req.body.showFooterSocialLinks === "true" || req.body.showFooterSocialLinks === true,
      showFooterContact: req.body.showFooterContact === undefined ? current.showFooterContact !== false : req.body.showFooterContact === "true" || req.body.showFooterContact === true,
      showFooterTrustBadges: req.body.showFooterTrustBadges === undefined ? current.showFooterTrustBadges !== false : req.body.showFooterTrustBadges === "true" || req.body.showFooterTrustBadges === true,
      showFooterAboutLinks: req.body.showFooterAboutLinks === undefined ? current.showFooterAboutLinks !== false : req.body.showFooterAboutLinks === "true" || req.body.showFooterAboutLinks === true,
      showFooterShippingLinks: req.body.showFooterShippingLinks === undefined ? current.showFooterShippingLinks !== false : req.body.showFooterShippingLinks === "true" || req.body.showFooterShippingLinks === true,
      showFooterCaption: req.body.showFooterCaption === undefined ? current.showFooterCaption !== false : req.body.showFooterCaption === "true" || req.body.showFooterCaption === true,
    };
    const logo = req.files?.logo?.[0];
    const footerLogo = req.files?.footerLogo?.[0];
    if (logo) data.logoUrl = `/uploads/site/${logo.filename}`;
    if (footerLogo) data.footerLogoUrl = `/uploads/site/${footerLogo.filename}`;

    const saved = await updateSiteSettings(data);
    const replaced = [];
    if (logo && current.logoUrl) replaced.push(current.logoUrl);
    if (footerLogo && current.footerLogoUrl) replaced.push(current.footerLogoUrl);
    for (const url of replaced) {
      const previousImagePath = resolveSiteUploadPath(url);
      if (!previousImagePath) continue;
      await unlink(previousImagePath).catch(() => {});
    }
    return res.json({ message: "تنظیمات ظاهری سایت ذخیره شد.", data: saved });
  } catch (error) {
    await Promise.all(files.map((file) => unlink(file.path).catch(() => {})));
    console.error("Update site settings error:", error);
    return res.status(500).json({ message: "ذخیره تنظیمات سایت ناموفق بود." });
  }
};
