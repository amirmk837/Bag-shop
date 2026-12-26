import prisma from "../config/prisma.js";
import { verifyZarinpalPayment } from "./zarinpal.service.js";
import { createAdminNotification } from "./adminNotification.service.js";
import { getPaymentVerificationDecision, getRejectedCallbackDecision } from "./paymentCallback.rules.js";
import { isPaymentVerificationSnapshotValid } from "./paymentVerification.rules.js";

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const MAX_ATTEMPTS = 3;

const runSerializableTransaction = async (callback) => {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await prisma.$transaction(callback, {
        isolationLevel: "Serializable",
      });
    } catch (error) {
      if (error?.code !== "P2034" || attempt === MAX_ATTEMPTS) {
        throw error;
      }

      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }

  throw fail(503, "تراکنش پرداخت تکمیل نشد؛ وضعیت سفارش را بررسی کنید.");
};

export const handleZarinpalCallback = async ({ authority, callbackStatus, auditAdminId = null }) => {
  if (typeof authority !== "string" || !authority.trim()) {
    throw fail(400, "شناسه پرداخت معتبر نیست.");
  }

  const normalizedAuthority = authority.trim();

  // Status برگشتی فقط برای تشخیص مسیر callback است؛
  // وضعیت پرداخت صرفاً با Verify معتبر می‌شود.
  if (callbackStatus !== "OK") {
    const rejectedPayment = await prisma.payment.findUnique({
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
      await prisma.$transaction((tx) =>
        createAdminNotification(tx, {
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

  const payment = await prisma.payment.findUnique({
    where: { authority: normalizedAuthority },
    select: {
      id: true,
      orderId: true,
      status: true,
      amountRial: true,
      authority: true,
      refId: true,
      merchantIdSnapshot: true,
      order: {
        select: {
          status: true,
        },
      },
    },
  });

  if (!payment) {
    throw fail(404, "تراکنش پرداخت پیدا نشد.");
  }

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
    throw fail(
      409,
      "وضعیت سفارش با تراکنش پرداخت سازگار نیست؛ بررسی دستی لازم است.",
    );
  }

  const merchantId = payment.merchantIdSnapshot;

  if (typeof merchantId !== "string" || !merchantId.trim()) {
    console.error("PAYMENT MERCHANT SNAPSHOT MISSING:", {
      paymentId: payment.id,
      orderId: payment.orderId,
    });

    throw fail(
      503,
      "شناسه پذیرنده این تراکنش موجود نیست؛ بررسی دستی لازم است.",
    );
  }

  let verification;

  try {
    verification = await verifyZarinpalPayment({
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

    throw fail(
      409,
      "پرداخت تأیید قطعی نشده است؛ سفارش لغو نشده و بررسی وضعیت آن لازم است.",
    );
  }

  return runSerializableTransaction(async (tx) => {
    const currentPayment = await tx.payment.findUnique({
      where: { id: payment.id },
      include: {
        order: {
          select: {
            status: true,
          },
        },
      },
    });

    if (!currentPayment) {
      throw fail(404, "تراکنش پرداخت پیدا نشد.");
    }

    if (currentPayment.status === "PAID") {
      return {
        status: "success",
        orderId: currentPayment.orderId,
        referenceId: currentPayment.refId,
      };
    }

    if (!isPaymentVerificationSnapshotValid(payment, currentPayment)) {
      throw fail(
        409,
        "اطلاعات حساس تراکنش پس از Verify تغییر کرده است؛ بررسی دستی لازم است.",
      );
    }

    if (
      currentPayment.status !== "REQUESTED" ||
      currentPayment.order.status !== "PENDING"
    ) {
      throw fail(
        409,
        "درگاه پرداخت را تأیید کرده، اما وضعیت داخلی تغییر کرده است؛ بررسی دستی لازم است.",
      );
    }

    const orderUpdate = await tx.order.updateMany({
      where: {
        id: currentPayment.orderId,
        status: "PENDING",
      },
      data: {
        status: "PAID",
      },
    });

    if (orderUpdate.count !== 1) {
      throw fail(
        409,
        "پرداخت در درگاه تأیید شده، اما سفارش به‌روزرسانی نشد؛ بررسی دستی لازم است.",
      );
    }

    await tx.payment.update({
      where: { id: currentPayment.id },
      data: {
        status: "PAID",
        refId: referenceId,
        verifiedAt: new Date(),
      },
    });

    await createAdminNotification(tx, {
      eventKey: `payment:${currentPayment.id}:paid`,
      type: "PAYMENT_PAID",
      title: "پرداخت با موفقیت تأیید شد",
      message: `پرداخت سفارش ${currentPayment.orderId} با موفقیت تأیید شد.`,
      orderId: currentPayment.orderId,
      paymentId: currentPayment.id,
      metadata: { referenceId },
    });

    if (auditAdminId !== null) {
      await tx.adminAuditLog.create({
        data: {
          adminId: Number(auditAdminId),
          action: "PAYMENT_RECONCILIATION",
          targetType: "PAYMENT",
          targetId: currentPayment.id,
          orderId: currentPayment.orderId,
          details: { result: "success" },
        },
      });
    }

    return {
      status: "success",
      orderId: currentPayment.orderId,
      referenceId,
    };
  });
};


// بررسی مجدد پرداخت REQUESTED از پنل مدیریت؛ فقط Verify درگاه مرجع تصمیم است.
export const reconcileRequestedPaymentById = async (paymentId, adminId) => {
  const id = Number(paymentId);

  if (!Number.isSafeInteger(id) || id < 1) {
    throw fail(400, "شناسه تراکنش معتبر نیست.");
  }

  const payment = await prisma.payment.findUnique({
    where: { id },
    select: { id: true, authority: true, status: true },
  });

  if (!payment) {
    throw fail(404, "تراکنش پرداخت پیدا نشد.");
  }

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
