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

// Additional limits for high-impact administrative surfaces.
export const limitAdminAnalytics = createAdminRouteLimiter("analytics", 120);
export const limitAdminDashboard = createAdminRouteLimiter("dashboard", 120);
export const limitAdminNotifications = createAdminRouteLimiter("notifications", 300);
export const limitAdminPageVisits = createAdminRouteLimiter("page-visits", 240);
export const limitAdminManagement = createAdminRouteLimiter("management", 20);
export const limitAdminManagementMutations = createAdminRouteLimiter("management-mutations", 10);
export const limitAdminOrderReads = createAdminRouteLimiter("order-reads", 180);
export const limitAdminOrderMutations = createAdminRouteLimiter("order-mutations", 60);
export const limitAdminUsers = createAdminRouteLimiter("users", 120);
export const limitAdminUserMutations = createAdminRouteLimiter("user-mutations", 30);

// Customer-owned transfer status and private-receipt reads.
export const limitCustomerBankTransferStatus = createAdminRouteLimiter("customer-bank-transfer-status", 60);
export const limitCustomerBankTransferReceipt = createAdminRouteLimiter("customer-bank-transfer-receipt", 30);
