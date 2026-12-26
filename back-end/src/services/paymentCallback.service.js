import prisma from "../config/prisma.js";
import { verifyZarinpalPayment } from "./zarinpal.service.js";
import { createAdminNotification } from "./adminNotification.service.js";
import { getPaymentVerificationDecision, getRejectedCallbackDecision } from "./paymentCallback.rules.js";
import { commitVerifiedPayment } from "./paymentCallback.persistence.js";

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const MAX_ATTEMPTS = 3;

// Dependency-injected service boundary: production uses the defaults below;
// integration tests can exercise the complete callback decision flow against
// PostgreSQL without calling the real gateway.
export const createPaymentCallbackService = ({
  prismaClient = prisma,
  verifyPayment = verifyZarinpalPayment,
  notificationCreator = createAdminNotification,
  persistVerifiedPayment = commitVerifiedPayment,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) => {
  const runSerializableTransaction = async (callback) => {
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return await prismaClient.$transaction(callback, {
          isolationLevel: "Serializable",
        });
      } catch (error) {
        if (error?.code !== "P2034" || attempt === MAX_ATTEMPTS) throw error;
        await sleep(50 * attempt);
      }
    }
    throw fail(503, "تراکنش پرداخت تکمیل نشد؛ وضعیت سفارش را بررسی کنید.");
  };

  const handleZarinpalCallback = async ({ authority, callbackStatus, auditAdminId = null }) => {
    if (typeof authority !== "string" || !authority.trim()) {
      throw fail(400, "شناسه پرداخت معتبر نیست.");
    }

    const normalizedAuthority = authority.trim();

    // Callback Status only selects the rejection path; Verify is authoritative.
    if (callbackStatus !== "OK") {
      const rejectedPayment = await prismaClient.payment.findUnique({
        where: { authority: normalizedAuthority },
        select: { id: true, orderId: true, status: true, refId: true },
      });
      const rejectionDecision = getRejectedCallbackDecision(rejectedPayment);
      if (rejectionDecision.alreadyPaid) {
        return {
          status: "success",
          orderId: rejectedPayment.orderId,
          referenceId: rejectedPayment.refId,
        };
      }
      if (rejectionDecision.shouldNotify) {
        const normalizedStatus = String(callbackStatus || "UNKNOWN")
          .slice(0, 20)
          .replace(/[^A-Z0-9_-]/gi, "_");
        await prismaClient.$transaction((tx) =>
          notificationCreator(tx, {
            eventKey: `payment:${rejectedPayment.id}:callback-rejected:${normalizedStatus}`,
            type: "PAYMENT_CALLBACK_REJECTED",
            title: "بازگشت ناموفق از درگاه پرداخت",
            message: `درگاه برای سفارش ${rejectedPayment.orderId} وضعیت موفق برنگرداند؛ بررسی دستی لازم است.`,
            orderId: rejectedPayment.orderId,
            paymentId: rejectedPayment.id,
            metadata: { callbackStatus: normalizedStatus },
          }),
        );
      }
      throw fail(
        409,
        "درگاه پرداخت را موفق اعلام نکرده است؛ وضعیت سفارش و موجودی برای بررسی حفظ شده‌اند.",
      );
    }

    const payment = await prismaClient.payment.findUnique({
      where: { authority: normalizedAuthority },
      select: {
        id: true,
        orderId: true,
        status: true,
        amountRial: true,
        authority: true,
        refId: true,
        merchantIdSnapshot: true,
        order: { select: { status: true } },
      },
    });

    if (!payment) throw fail(404, "تراکنش پرداخت پیدا نشد.");

    if (payment.status === "PAID") {
      return {
        status: "success",
        orderId: payment.orderId,
        referenceId: payment.refId,
      };
    }

    if (payment.status !== "REQUESTED") {
      throw fail(409, "وضعیت تراکنش برای تأیید معتبر نیست؛ بررسی دستی لازم است.");
    }

    if (payment.order.status !== "PENDING") {
      throw fail(409, "وضعیت سفارش با تراکنش پرداخت سازگار نیست؛ بررسی دستی لازم است.");
    }

    const merchantId = payment.merchantIdSnapshot;
    if (typeof merchantId !== "string" || !merchantId.trim()) {
      console.error("PAYMENT MERCHANT SNAPSHOT MISSING:", {
        paymentId: payment.id,
        orderId: payment.orderId,
      });
      throw fail(503, "شناسه پذیرنده این تراکنش موجود نیست؛ بررسی دستی لازم است.");
    }

    let verification;
    try {
      verification = await verifyPayment({
        merchantId: merchantId.trim(),
        amountRial: payment.amountRial,
        authority: normalizedAuthority,
      });
    } catch (error) {
      console.error("ZARINPAL VERIFY ERROR:", {
        paymentId: payment.id,
        orderId: payment.orderId,
        errorType: error?.name || "Error",
      });
      throw fail(503, "نتیجه تأیید پرداخت مشخص نیست؛ سفارش لغو نشده است.");
    }

    const { verified, verificationCode, referenceId } =
      getPaymentVerificationDecision(verification);

    if (!verified) {
      console.error("ZARINPAL PAYMENT NEEDS REVIEW:", {
        paymentId: payment.id,
        orderId: payment.orderId,
        verificationCode,
        hasReferenceId: Boolean(referenceId),
      });
      throw fail(409, "پرداخت تأیید قطعی نشده است؛ سفارش لغو نشده و بررسی وضعیت آن لازم است.");
    }

    return runSerializableTransaction(async (tx) => {
      const currentPayment = await tx.payment.findUnique({
        where: { id: payment.id },
        include: { order: { select: { status: true } } },
      });
      if (!currentPayment) throw fail(404, "تراکنش پرداخت پیدا نشد.");

      return persistVerifiedPayment(tx, {
        initialPayment: payment,
        currentPayment,
        referenceId,
        auditAdminId,
      });
    });
  };

  return { handleZarinpalCallback };
};

const productionCallbackService = createPaymentCallbackService();
export const handleZarinpalCallback = (args) =>
  productionCallbackService.handleZarinpalCallback(args);

// Manual reconciliation remains restricted to REQUESTED payments with an authority.
export const reconcileRequestedPaymentById = async (paymentId, adminId) => {
  const id = Number(paymentId);
  if (!Number.isSafeInteger(id) || id < 1) throw fail(400, "شناسه تراکنش معتبر نیست.");

  const payment = await prisma.payment.findUnique({
    where: { id },
    select: { id: true, authority: true, status: true },
  });
  if (!payment) throw fail(404, "تراکنش پرداخت پیدا نشد.");
  if (payment.status !== "REQUESTED" || !payment.authority) {
    throw fail(
      409,
      "فقط تراکنش REQUESTED دارای شناسه درگاه قابل بررسی خودکار است. تراکنش REQUESTING باید جداگانه بررسی شود.",
    );
  }

  const normalizedAdminId = Number(adminId);
  if (!Number.isSafeInteger(normalizedAdminId) || normalizedAdminId < 1) {
    throw fail(401, "شناسه مدیر معتبر نیست.");
  }

  return handleZarinpalCallback({
    authority: payment.authority,
    callbackStatus: "OK",
    auditAdminId: normalizedAdminId,
  });
};
