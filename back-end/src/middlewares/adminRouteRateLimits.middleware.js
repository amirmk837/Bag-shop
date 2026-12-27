import { createRateLimiter } from "./rateLimit.middleware.js";

// Route-specific limits run after authentication/authorization. Admin identity is
// preferred; client IP remains a fallback for defensive handling of bad wiring.
const adminIdentity = (req) => {
  const userId = Number(req.user?.id);
  if (Number.isSafeInteger(userId) && userId > 0) return `admin:${userId}`;
  return `ip:${req.ip || req.socket?.remoteAddress || "unknown"}`;
};

const createAdminRouteLimiter = (scope, max) => createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max,
  scope: `admin-route:${scope}`,
  keyGenerator: adminIdentity,
});

export const limitProductAdmin = createAdminRouteLimiter("products", 60);
export const limitProductImageUpload = createAdminRouteLimiter("product-image-upload", 20);
export const limitBannerAdmin = createAdminRouteLimiter("banners", 60);
export const limitBannerImageUpload = createAdminRouteLimiter("banner-image-upload", 12);
export const limitCategoryAdmin = createAdminRouteLimiter("categories", 60);
export const limitSocialLinksAdmin = createAdminRouteLimiter("social-links", 30);
export const limitAdminBankTransfers = createAdminRouteLimiter("bank-transfers", 120);
export const limitBankTransferReview = createAdminRouteLimiter("bank-transfer-review", 30);
export const limitAdminShippingMethods = createAdminRouteLimiter("shipping-methods", 40);
