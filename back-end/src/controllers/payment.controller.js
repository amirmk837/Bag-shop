import { config } from "../config/env.js";
import prisma from "../config/prisma.js";
import { startCustomerPayment } from "../services/payment.service.js";
import { handleZarinpalCallback } from "../services/paymentCallback.service.js";
import { getCustomerPaymentStatus, getCheckoutPaymentStatus } from "../services/paymentStatus.service.js";
import { getPublicPaymentAvailability } from "../services/paymentSettings.service.js";

const getFrontendUrl = () => {
  // FRONTEND_ORIGINS is a required, validated allowlist. Production may omit
  // FRONTEND_URL, so use its first explicitly configured origin as the
  // canonical callback destination instead of failing after a verified payment.
  const value = config.FRONTEND_URL || config.FRONTEND_ORIGINS[0];

  if (!value) {
    throw new Error("هیچ مبدأ مجازی برای فرانت‌اند تنظیم نشده است.");
  }

  const url = new URL(value);
  if (!config.FRONTEND_ORIGINS.includes(url.origin)) {
    throw new Error("مبدأ بازگشت پرداخت در فهرست مجاز فرانت‌اند نیست.");
  }

  const isLocalhost =
    url.hostname === "localhost" || url.hostname === "127.0.0.1";

  if (url.protocol !== "https:" && !isLocalhost) {
    throw new Error("آدرس فرانت‌اند باید HTTPS باشد.");
  }

  return url;
};

export const getPaymentAvailabilityController = async (_req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, private");
    return res.status(200).json({
      success: true,
      data: await getPublicPaymentAvailability(),
    });
  } catch (error) {
    console.error("GET PAYMENT AVAILABILITY ERROR:", { errorType: error?.name || "Error" });
    return res.status(503).json({
      success: false,
      message: "وضعیت پرداخت آنلاین در دسترس نیست.",
    });
  }
};

const redirectToResult = (res, status, { orderId = null, checkoutAttemptId = null } = {}) => {
  const redirectUrl = new URL("/payment/result", getFrontendUrl());
  redirectUrl.searchParams.set("status", status);
  if (orderId !== undefined && orderId !== null) redirectUrl.searchParams.set("orderId", String(orderId));
  if (checkoutAttemptId !== undefined && checkoutAttemptId !== null) redirectUrl.searchParams.set("checkoutId", String(checkoutAttemptId));
  return res.redirect(303, redirectUrl.toString());
};

export const startPaymentController = async (req, res) => {
  try {
    const userId = req.user?.id;
    const { shippingMethodId } = req.body ?? {};

    if (!userId) {
      return res.status(401).json({
        message: "برای شروع پرداخت وارد حساب کاربری شوید.",
      });
    }

    const numericShippingMethodId = Number(shippingMethodId);

    if (
      !Number.isSafeInteger(numericShippingMethodId) ||
      numericShippingMethodId <= 0
    ) {
      return res.status(400).json({
        message: "لطفاً یک روش ارسال معتبر انتخاب کنید.",
      });
    }

    const result = await startCustomerPayment(userId, numericShippingMethodId, req.get("Idempotency-Key"));

    return res.status(200).json({
      checkoutAttemptId: result.checkoutAttemptId,
      orderId: result.orderId ?? null,
      paymentUrl: result.paymentUrl ?? null,
      status: result.status,
    });
  } catch (error) {
    console.error("START PAYMENT ERROR:", {
      message: error?.message,
      status: error?.status,
    });

    return res.status(error.status || 500).json({
      message: error.status
        ? error.message
        : "شروع پرداخت ناموفق بود؛ وضعیت سفارش را بررسی کنید.",
    });
  }
};

export const zarinpalCallbackController = async (req, res) => {
  let authority = "";

  try {
    authority =
      typeof req.query.Authority === "string" ? req.query.Authority.trim() : "";
    if (!authority) {
      return redirectToResult(res, "error");
    }

    const result = await handleZarinpalCallback({ authority });

    return redirectToResult(res, result.status, {
      checkoutAttemptId: result.checkoutAttemptId,
      orderId: result.orderId,
    });
  } catch (error) {
    console.error("ZARINPAL CALLBACK ERROR:", {
      errorType: error?.name || "Error",
      status: error?.status || 500,
    });

    try {
      // حتی در بازگشت ناموفق درگاه، شناسه سفارش را نگه می‌داریم تا
      // صفحه نتیجه بتواند وضعیت واقعی را از API و با احراز هویت بگیرد.
      const checkoutAttempt = authority
        ? await prisma.checkoutPaymentAttempt.findUnique({
            where: { authority },
            include: { payment: { select: { orderId: true } } },
          })
        : null;
      if (checkoutAttempt) {
        return redirectToResult(res, "error", {
          checkoutAttemptId: checkoutAttempt.id,
          orderId: checkoutAttempt.payment?.orderId ?? null,
        });
      }
      const payment = authority
        ? await prisma.payment.findUnique({ where: { authority }, select: { orderId: true } })
        : null;
      return redirectToResult(res, "error", { orderId: payment?.orderId ?? null });
    } catch (redirectError) {
      console.error("PAYMENT RESULT REDIRECT ERROR:", {
        message: redirectError?.message,
      });

      return res
        .status(503)
        .send(
          "نتیجه پرداخت مشخص نیست؛ وضعیت سفارش را از حساب کاربری بررسی کنید.",
        );
    }
  }
};

export const getPaymentStatusController = async (req, res) => {
  try {
    const orderId = Number(req.params.orderId);
    const userId = Number(req.user?.id);

    const result = await getCustomerPaymentStatus({
      userId,
      orderId,
    });

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;

    if (status >= 500) {
      console.error("GET PAYMENT STATUS ERROR:", error);
    }

    return res.status(status).json({
      success: false,
      message:
        status >= 500 ? "دریافت وضعیت پرداخت با خطا مواجه شد." : error.message,
    });
  }
};


export const getCheckoutPaymentStatusController = async (req, res) => {
  try {
    const result = await getCheckoutPaymentStatus({
      userId: Number(req.user?.id),
      checkoutAttemptId: Number(req.params.checkoutAttemptId),
    });
    return res.status(200).json({ success: true, data: result });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) console.error("GET CHECKOUT PAYMENT STATUS ERROR:", { errorType: error?.name || "Error" });
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "دریافت وضعیت پرداخت با خطا مواجه شد." : error.message,
    });
  }
};
