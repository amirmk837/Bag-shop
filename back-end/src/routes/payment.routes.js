import express from "express";
import {
  startPaymentController,
  zarinpalCallbackController,
  getPaymentStatusController,
  getCheckoutPaymentStatusController,
  getPaymentAvailabilityController,
} from "../controllers/payment.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { createRateLimiter } from "../middlewares/rateLimit.middleware.js";

const limitPaymentStart = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 5 });
const limitPaymentCallback = createRateLimiter({ windowMs: 60 * 1000, max: 30 });
const limitPaymentStatus = createRateLimiter({ windowMs: 60 * 1000, max: 60 });

const router = express.Router();

// وضعیت عمومی و بدون اطلاعات محرمانهٔ آماده‌بودن زرین‌پال برای Checkout
router.get("/availability", limitPaymentStatus, getPaymentAvailabilityController);

// شروع پرداخت فقط برای کاربر احراز هویت‌شده
router.post("/start", limitPaymentStart, requireAuth, startPaymentController);

// بازگشت از زرین‌پال؛ این مسیر باید عمومی باشد
router.get("/callback", limitPaymentCallback, zarinpalCallbackController);

// دریافت وضعیت تلاش پرداخت، حتی پیش از ایجاد سفارش
router.get("/checkouts/:checkoutAttemptId/status", limitPaymentStatus, requireAuth, getCheckoutPaymentStatusController);

// مسیر سازگاری برای سفارش‌های قدیمی
router.get("/orders/:orderId/status", limitPaymentStatus, requireAuth, getPaymentStatusController);

export default router;
