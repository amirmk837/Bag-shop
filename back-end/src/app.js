import { config } from "./config/env.js";
import { rateLimit } from "express-rate-limit";
import express from "express";
import cors from "cors";
import productRoutes from "./routes/product.routes.js";
import uploadRoutes from "./routes/upload.routes.js";
import categoryRoutes from "./routes/category.routes.js";
import authRoutes from "./routes/auth.routes.js";
import cartRoutes from "./routes/cart.routes.js";
import adminUserRoutes from "./routes/adminUser.routes.js";
import adminManagementRoutes from "./routes/adminManagement.routes.js";
import orderRoutes from "./routes/order.routes.js";
import adminOrderRoutes from "./routes/adminOrder.routes.js";
import adminNotificationRoutes from "./routes/adminNotification.routes.js";
import adminDashboardRoutes from "./routes/adminDashboard.routes.js";
import bannerRoutes from "./routes/banner.routes.js";
import socialLinkRoutes from "./routes/socialLink.routes.js";
import paymentSettingsRoutes from "./routes/paymentSettings.routes.js";
import paymentRoutes from "./routes/payment.routes.js";
import adminShippingMethodRoutes from "./routes/adminShippingMethod.routes.js";
import shippingMethodRoutes from "./routes/shippingMethod.routes.js";
import siteSettingsRoutes from "./routes/siteSettings.routes.js";
import adminAnalyticsRoutes from "./routes/adminAnalytics.routes.js";
import adminPageVisitRoutes from "./routes/adminPageVisit.routes.js";
import siteAnalyticsRoutes from "./routes/siteAnalytics.routes.js";
import feedbackRoutes from "./routes/feedback.routes.js";
import { bigintJson } from "./middlewares/bigintJson.middleware.js";
import { csrfProtection } from "./middlewares/csrf.middleware.js";
import { securityHeaders } from "./middlewares/securityHeaders.middleware.js";
import { requireHttpsInProduction } from "./middlewares/https.middleware.js";
import footerTrustBadgeRoutes from "./routes/footerTrustBadge.routes.js";
import aboutRoutes from "./routes/about.routes.js";
import faqRoutes from "./routes/faq.routes.js";
import seoRoutes from "./routes/seo.routes.js";
import bankTransferRoutes from "./routes/bankTransfer.routes.js";
import adminBankTransferRoutes from "./routes/adminBankTransfer.routes.js";

const app = express();

// =========================================
// MIDDLEWARE
// =========================================

app.disable("x-powered-by");
if (config.TRUST_PROXY) app.set("trust proxy", 1);
app.use(requireHttpsInProduction);
app.use(securityHeaders);

const allowedFrontendOrigins = config.FRONTEND_ORIGINS;

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedFrontendOrigins.includes(origin)) {
        return callback(null, true);
      }
      const error = new Error("CORS origin is not allowed");
      error.statusCode = 403;
      return callback(error);
    },
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
  }),
);

app.use(express.json({ limit: "1mb", strict: true }));
app.use(bigintJson);
// CodeQL models express-rate-limit as a rate-limiting middleware. Keep the
// global API budget explicit here; route-level per-account/per-admin budgets
// continue to use the project middleware in their respective routers.
const limitApiRequests = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1200,
  standardHeaders: "draft-6",
  legacyHeaders: false,
  message: {
    success: false,
    message: "تعداد درخواست‌ها بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.",
  },
});
app.use("/api", limitApiRequests);

// Admin endpoints receive an additional per-IP budget on top of the global API cap.
const limitAdminApiRequests = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: "draft-6",
  legacyHeaders: false,
  message: {
    success: false,
    message: "تعداد درخواست‌های مدیریتی بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید.",
  },
});
app.use("/api/admin", limitAdminApiRequests);
app.use("/api", csrfProtection);

// =========================================
// ROOT
// =========================================

app.get("/", (_req, res) => {
  res.send("Backend is working!");
});

// =========================================
// API ROUTES
// =========================================

app.use("/api/products", productRoutes);
app.use("/api/upload", uploadRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/social-links", socialLinkRoutes);
app.use("/api/site-settings", siteSettingsRoutes);
app.use("/api/about", aboutRoutes);
app.use("/api/faq", faqRoutes);
app.use("/api/seo", seoRoutes);
app.use("/api/analytics", siteAnalyticsRoutes);
app.use("/api/admin/analytics", adminAnalyticsRoutes);
app.use("/api/admin/analytics", adminPageVisitRoutes);
app.use("/api/admin/users", adminUserRoutes);
app.use("/api/admin/management", adminManagementRoutes);
app.use("/api/admin/orders", adminOrderRoutes);
app.use("/api/admin/notifications", adminNotificationRoutes);
app.use("/api/admin/dashboard", adminDashboardRoutes);
app.use("/api/admin/payment-settings", paymentSettingsRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/bank-transfers", bankTransferRoutes);
app.use("/api/admin/bank-transfers", adminBankTransferRoutes);
app.use("/api/admin/shipping-methods", adminShippingMethodRoutes);
app.use("/api/shipping-methods", shippingMethodRoutes);
app.use("/api/footer-trust-badges", footerTrustBadgeRoutes);

// بنرها؛ خواندن بنر فعال عمومی و مدیریت سایر عملیات فقط ادمین
app.use("/api/banners", bannerRoutes);

// ثبت سفارش توسط مشتری
app.use("/api/orders", orderRoutes);
app.use("/api", feedbackRoutes);

// =========================================
// STATIC FILES
// =========================================

// Uploaded images use unique filenames, so long-lived immutable caching is safe.
app.use(
  "/uploads",
  express.static("public/uploads", {
    maxAge: "1y",
    immutable: true,
    etag: true,
    lastModified: true,
  }),
);

// =========================================
// NOT FOUND + CENTRAL ERROR HANDLING
// =========================================

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    message: "مسیر درخواستی پیدا نشد.",
  });
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  console.error("Unhandled API error:", {
    method: req.method,
    path: req.path,
    message: error?.message,
  });

  const candidateStatus = error?.statusCode ?? error?.status;
  const statusCode =
    Number.isInteger(candidateStatus) &&
    candidateStatus >= 400 &&
    candidateStatus < 500
      ? candidateStatus
      : 500;

  return res.status(statusCode).json({
    success: false,
    message:
      statusCode === 500
        ? "خطای داخلی سرور رخ داد. لطفاً بعداً دوباره تلاش کنید."
        : "درخواست نامعتبر است.",
  });
});

export default app;
