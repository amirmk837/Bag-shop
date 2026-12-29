export const validateTrackingUrl = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > 2048) {
    const error = new Error("آدرس رهگیری معتبر نیست.");
    error.status = 400;
    throw error;
  }

  const normalized = value.trim();
  try {
    const parsed = new URL(normalized.replaceAll("{trackingCode}", "TRACKING-CODE"));
    if (parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) {
      throw new Error("Invalid tracking URL");
    }
  } catch {
    const error = new Error("آدرس رهگیری باید URL معتبر HTTPS باشد؛ برای کد رهگیری از {trackingCode} استفاده کنید.");
    error.status = 400;
    throw error;
  }

  return normalized;
};
