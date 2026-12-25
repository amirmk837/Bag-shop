import {
  useCallback,
  useEffect,
  useState,
} from "react";
import { getSiteSettings } from "../services/siteSettingsApi";
import { SiteSettingsContext } from "./siteSettingsContextValue";

const API_URL = (import.meta.env.VITE_API_URL || "/api").replace(/\/+$/, "");

export const SiteSettingsProvider = ({ children }) => {
  const [siteSettings, setSiteSettings] = useState(null);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);

  const refreshSiteSettings = useCallback(async () => {
    try {
      setLoading(true);
      const data = await getSiteSettings();
      setSiteSettings(data);
      return data;
    } finally {
      setLoading(false);
      setHasLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!siteSettings) return;
    const faviconUrl = siteSettings.logoUrl
      ? `${API_URL}/site-settings/favicon?v=${encodeURIComponent(siteSettings.logoUrl)}`
      : "/images/icon.png";

    let icon = document.querySelector('link[rel="icon"]');
    if (!icon) {
      icon = document.createElement("link");
      icon.rel = "icon";
      document.head.appendChild(icon);
    }
    const logoExtension = siteSettings.logoUrl?.split(".").pop()?.toLowerCase();
    const iconMimeTypes = { webp: "image/webp", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", avif: "image/avif" };
    icon.type = siteSettings.logoUrl ? (iconMimeTypes[logoExtension] || "image/webp") : "image/png";
    icon.href = faviconUrl;

    let appleIcon = document.querySelector('link[rel="apple-touch-icon"]');
    if (!appleIcon) {
      appleIcon = document.createElement("link");
      appleIcon.rel = "apple-touch-icon";
      document.head.appendChild(appleIcon);
    }
    appleIcon.href = faviconUrl;

    const ogImage = document.querySelector('meta[property="og:image"]');
    if (ogImage && siteSettings.logoUrl) ogImage.content = faviconUrl;

    let twitterImage = document.querySelector('meta[name="twitter:image"]');
    if (!twitterImage) {
      twitterImage = document.createElement("meta");
      twitterImage.name = "twitter:image";
      document.head.appendChild(twitterImage);
    }
    if (siteSettings.logoUrl) twitterImage.content = faviconUrl;
  }, [siteSettings]);

  // تنظیمات عمومی در تمام مسیرها بارگذاری می‌شود تا favicon هم در پنل مدیریت به‌روز باشد.
  useEffect(() => {
    if (hasLoaded || loading) return;

    refreshSiteSettings().catch((error) => {
      console.error("Site settings:", error);
    });
  }, [hasLoaded, loading, refreshSiteSettings]);

  return (
    <SiteSettingsContext.Provider
      value={{ siteSettings, loading, refreshSiteSettings }}
    >
      {children}
    </SiteSettingsContext.Provider>
  );
};

