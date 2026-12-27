import { useEffect } from "react";

const SITE_NAME = "Persoona";
const SITE_ORIGIN = import.meta.env.VITE_SITE_ORIGIN?.trim() || "https://persoona.ir";

const absoluteUrl = (value) => {
  if (!value) return undefined;
  try {
    const url = new URL(value, SITE_ORIGIN);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      return undefined;
    }
    return url.href;
  } catch {
    return undefined;
  }
};

const SeoHead = ({ title, description, path, image, type = "website", structuredData }) => {
  const structuredDataJson = structuredData
    ? JSON.stringify(structuredData)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029")
    : "";

  useEffect(() => {
    const previousTitle = document.title;
    const canonical = document.querySelector('link[rel="canonical"]');
    const previousCanonical = canonical?.getAttribute("href") ?? null;
    canonical?.remove();
    const managed = [];

    const addMeta = (attribute, key, content) => {
      if (!content) return;
      const element = document.createElement("meta");
      element.setAttribute(attribute, key);
      element.setAttribute("content", String(content));
      element.dataset.persoonaSeo = "true";
      document.head.appendChild(element);
      managed.push(element);
    };

    const canonicalUrl = absoluteUrl(path || "/");
    document.title = title || SITE_NAME;

    if (canonicalUrl) {
      const link = document.createElement("link");
      link.rel = "canonical";
      link.href = canonicalUrl;
      link.dataset.persoonaSeo = "true";
      document.head.appendChild(link);
      managed.push(link);
    }

    addMeta("name", "description", description);
    addMeta("property", "og:type", type);
    addMeta("property", "og:site_name", SITE_NAME);
    addMeta("property", "og:title", title);
    addMeta("property", "og:description", description);
    addMeta("property", "og:url", canonicalUrl);
    addMeta("property", "og:image", absoluteUrl(image));
    addMeta("name", "twitter:card", image ? "summary_large_image" : "summary");
    addMeta("name", "twitter:title", title);
    addMeta("name", "twitter:description", description);
    addMeta("name", "twitter:image", absoluteUrl(image));

    if (structuredData) {
      const script = document.createElement("script");
      script.type = "application/ld+json";
      script.dataset.persoonaSeo = "true";
      script.textContent = structuredDataJson;
      document.head.appendChild(script);
      managed.push(script);
    }

    return () => {
      managed.forEach((element) => element.remove());
      document.title = previousTitle;
      if (previousCanonical) {
        const restored = document.createElement("link");
        restored.rel = "canonical";
        restored.href = previousCanonical;
        document.head.appendChild(restored);
      }
    };
  }, [title, description, path, image, type, structuredDataJson]);

  return null;
};

export default SeoHead;
