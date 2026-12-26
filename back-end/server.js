import express from "express";
import cors from "cors";
import { config } from "./src/config/env.js";
import productRoutes from "./src/routes/product.routes.js";
import uploadRoutes from "./src/routes/upload.routes.js";
import categoryRoutes from "./src/routes/category.routes.js";
import authRoutes from "./src/routes/auth.routes.js";
import cartRoutes from "./src/routes/cart.routes.js";
import adminUserRoutes from "./src/routes/adminUser.routes.js";
import adminManagementRoutes from "./src/routes/adminManagement.routes.js";
import orderRoutes from "./src/routes/order.routes.js";
import adminOrderRoutes from "./src/routes/adminOrder.routes.js";
import adminDashboardRoutes from "./src/routes/adminDashboard.routes.js";
import bannerRoutes from "./src/routes/banner.routes.js";
import socialLinkRoutes from "./src/routes/socialLink.routes.js";
import paymentSettingsRoutes from "./src/routes/paymentSettings.routes.js";
import paymentRoutes from "./src/routes/payment.routes.js";
import adminShippingMethodRoutes from "./src/routes/adminShippingMethod.routes.js";
import shippingMethodRoutes from "./src/routes/shippingMethod.routes.js";
import siteSettingsRoutes from "./src/routes/siteSettings.routes.js";
import adminAnalyticsRoutes from "./src/routes/adminAnalytics.routes.js";
import adminPageVisitRoutes from "./src/routes/adminPageVisit.routes.js";
import siteAnalyticsRoutes from "./src/routes/siteAnalytics.routes.js";
import feedbackRoutes from "./src/routes/feedback.routes.js";
import { bigintJson } from "./src/middlewares/bigintJson.middleware.js";
import { csrfProtection } from "./src/middlewares/csrf.middleware.js";
import { securityHeaders } from "./src/middlewares/securityHeaders.middleware.js";
import { requireHttpsInProduction } from "./src/middlewares/https.middleware.js";
import footerTrustBadgeRoutes from "./src/routes/footerTrustBadge.routes.js";
import aboutRoutes from "./src/routes/about.routes.js";
import faqRoutes from "./src/routes/faq.routes.js";
import adminNotificationRoutes from "./src/routes/adminNotification.routes.js";
import adminPaymentMonitoringRoutes from "./src/routes/adminPaymentMonitoring.routes.js";
import { startAdminPaymentMonitoringScheduler } from "./src/services/adminPaymentMonitoringScheduler.service.js";

const app = express();
const PORT = config.PORT;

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
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

app.use(express.json({ limit: "1mb", strict: true }));
app.use(bigintJson);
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
app.use("/api/analytics", siteAnalyticsRoutes);
app.use("/api/admin/analytics", adminAnalyticsRoutes);
app.use("/api/admin/analytics", adminPageVisitRoutes);
app.use("/api/admin/users", adminUserRoutes);
app.use("/api/admin/management", adminManagementRoutes);
app.use("/api/admin/orders", adminOrderRoutes);
app.use("/api/admin/notifications", adminNotificationRoutes);
app.use("/api/admin/payments", adminPaymentMonitoringRoutes);
app.use("/api/admin/dashboard", adminDashboardRoutes);
app.use("/api/admin/payment-settings", paymentSettingsRoutes);
app.use("/api/payments", paymentRoutes);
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
    errorType: error?.name || "Error",
    statusCode: Number.isInteger(error?.statusCode) ? error.statusCode : undefined,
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

// =========================================
// START SERVER
// =========================================

app.listen(PORT, () => {
  console.log(
    `Backend server is listening on port ${PORT} (${config.NODE_ENV}).`,
  );
  startAdminPaymentMonitoringScheduler();
});
