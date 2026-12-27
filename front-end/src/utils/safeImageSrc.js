const SAFE_IMAGE_PROTOCOLS = new Set(["http:", "https:", "blob:"]);

export const getSafeImageSrc = (value) => {
  if (typeof value !== "string" || !value.trim()) return "";

  try {
    const url = new URL(value.trim(), window.location.origin);
    if (!SAFE_IMAGE_PROTOCOLS.has(url.protocol)) return "";
    if (url.origin !== window.location.origin) return "";
    return url.href;
  } catch {
    return "";
  }
};
