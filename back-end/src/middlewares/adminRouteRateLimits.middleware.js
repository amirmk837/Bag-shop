import { createRateLimiter } from "./rateLimit.middleware.js";

// Route-specific limits run after authentication/authorization. Admin identity is
// preferred; client IP remains a fallback for defensive handling of bad wiring.
const adminIdentity = (req) => {
  const userId = Number(req.user?.id);
  if (Number.isSafeInteger(userId) && userId > 0) return `admin:${userId}`;
  return `ip:${req.ip || req.socket?.remoteAddress || "unknown"}`;
};

const createAdminRouteLimiter = (scope, max, windowMs = 15 * 60 * 1000) => createRateLimiter({
  windowMs,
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
export const limitAdminPaymentSettingsReads = createAdminRouteLimiter("payment-settings-reads", 60);
export const limitAdminPaymentSettingsUpdates = createAdminRouteLimiter("payment-settings-updates", 20, 10 * 60 * 1000);
export const limitAdminPaymentSecretReveals = createAdminRouteLimiter("payment-secret-reveals", 5, 10 * 60 * 1000);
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


// Authenticated customer/session limits use the same per-account isolation,
// with an IP fallback if middleware order is accidentally misconfigured.
const accountIdentity = (req) => {
  const accountId = Number(req.user?.id);
  if (Number.isSafeInteger(accountId) && accountId > 0) return `account:${accountId}`;
  return `ip:${req.ip || req.socket?.remoteAddress || "unknown"}`;
};

export const createAuthenticatedRouteLimiter = (scope, max, windowMs = 15 * 60 * 1000) => {
  if (typeof scope !== "string" || !scope.trim()) {
    throw new Error("محدوده محدودسازی مسیر احراز هویت‌شده معتبر نیست.");
  }
  return createRateLimiter({
    windowMs,
    max,
    scope: `authenticated-route:${scope}`,
    keyGenerator: accountIdentity,
  });
};

export const limitCustomerCartReads = createAuthenticatedRouteLimiter("customer-cart-reads", 180);
export const limitCustomerCartMutations = createAuthenticatedRouteLimiter("customer-cart-mutations", 60);
export const limitCustomerOrderReads = createAuthenticatedRouteLimiter("customer-order-reads", 120);
export const limitCustomerOrderCreation = createAuthenticatedRouteLimiter("customer-order-creation", 10);
export const limitCustomerSessionReads = createAuthenticatedRouteLimiter("customer-session-reads", 120);
export const limitCustomerSessionMutations = createAuthenticatedRouteLimiter("customer-session-mutations", 30);
export const limitCustomerAddressReads = createAuthenticatedRouteLimiter("customer-address-reads", 60);
export const limitCustomerAddressWrites = createAuthenticatedRouteLimiter("customer-address-writes", 20);
export const limitCustomerSupportReads = createAuthenticatedRouteLimiter("customer-support-reads", 60);
export const limitCustomerSupportMutations = createAuthenticatedRouteLimiter("customer-support-mutations", 20);
export const limitCustomerFeedbackMutations = createAuthenticatedRouteLimiter("customer-feedback-mutations", 10);
export const limitAdminFeedbackReads = createAdminRouteLimiter("feedback-reads", 120);
export const limitAdminFeedbackMutations = createAdminRouteLimiter("feedback-mutations", 60);
