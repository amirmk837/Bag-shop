import {
  useCallback,
  useEffect,
  useState,
} from "react";
import { useLocation } from "react-router-dom";
import { getSiteSettings } from "../services/siteSettingsApi";
import { SiteSettingsContext } from "./siteSettingsContextValue";

const API_URL = (import.meta.env.VITE_API_URL || "/api").replace(/\\/+$/, "");

export const SiteSettingsProvider = ({ children }) => {
  const location = useLocation();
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
    icon.type = siteSettings.logoUrl ? "image/webp" : "image/png";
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
  }, [siteSettings]);

  // پنل مدیریت Header فروشگاه را نمایش نمی‌دهد؛ تنظیمات ظاهری آنجا
  // فقط در صفحه مربوط به خودش دریافت می‌شود.
  useEffect(() => {
    if (location.pathname.startsWith("/admin") || hasLoaded || loading) return;

    refreshSiteSettings().catch((error) => {
      console.error("Site settings:", error);
    });
  }, [location.pathname, hasLoaded, loading, refreshSiteSettings]);

  return (
    <SiteSettingsContext.Provider
      value={{ siteSettings, loading, refreshSiteSettings }}
    >
      {children}
    </SiteSettingsContext.Provider>
  );
};

