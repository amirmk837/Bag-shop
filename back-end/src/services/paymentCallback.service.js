import prisma from "../config/prisma.js";
import { verifyZarinpalPayment } from "./zarinpal.service.js";
import { decryptPaymentSecret } from "../utils/paymentSettings.crypto.js";
import { isOnlinePaymentCallbackReady } from "../utils/paymentWorkflow.rules.js";
import { getVerifiedZarinpalReference } from "../utils/paymentAmount.rules.js";
import { runSerializableTransaction } from "../utils/serializableTransaction.js";
import { enqueueAdminNotification, enqueueAdminNotificationSafely } from "./adminNotification.service.js";

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const runSerializablePaymentTransaction = (callback) =>
  runSerializableTransaction(prisma, callback, { maxAttempts: 5, baseDelayMs: 40 });

export const handleZarinpalCallback = async ({ authority, callbackStatus, auditAdminId = null, verifyPayment = verifyZarinpalPayment }) => {
  if (typeof authority !== "string" || !authority.trim()) {
    throw fail(400, "شناسه پرداخت معتبر نیست.");
  }

  const normalizedAuthority = authority.trim();

  // Status برگشتی فقط برای تشخیص مسیر callback است؛
  // وضعیت پرداخت صرفاً با Verify معتبر می‌شود.
  if (callbackStatus !== "OK") {
    const pendingPayment = await prisma.payment.findUnique({
      where: { authority: normalizedAuthority },
      select: { id: true, orderId: true },
    });
    if (pendingPayment) {
      await enqueueAdminNotificationSafely({
        eventKey: "PAYMENT_CALLBACK_NOT_OK:" + pendingPayment.id,
        type: "PAYMENT_ATTENTION",
        title: "بازگشت ناموفق از درگاه پرداخت",
        message: "درگاه برای سفارش شماره " + pendingPayment.orderId + " بازگشت موفق اعلام نکرد؛ وضعیت مالی هنوز باید بررسی شود.",
        href: "/admin/payment-reconciliation",
        orderId: pendingPayment.orderId,
        paymentId: pendingPayment.id,
      });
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
      refId: true,
      merchantIdSnapshot: true,
      merchantIdSnapshotEncrypted: true,
      providerEnvironment: true,
      order: {
        select: {
          status: true,
          deletedAt: true,
        },
      },
    },
  });

  if (!payment) {
    throw fail(404, "تراکنش پرداخت پیدا نشد.");
  }

  if (payment.status === "PAID") {
    await enqueueAdminNotificationSafely({
      eventKey: "PAYMENT_PAID:" + payment.id,
      type: "PAYMENT_SUCCESS",
      title: "پرداخت با موفقیت تأیید شد",
      message: "پرداخت سفارش شماره " + payment.orderId + " با موفقیت توسط زرین‌پال تأیید شد.",
      href: "/admin/payment-reconciliation",
      orderId: payment.orderId,
      paymentId: payment.id,
    });
    return {
      status: "success",
      orderId: payment.orderId,
      referenceId: payment.refId,
    };
  }

  if (!isOnlinePaymentCallbackReady({
    paymentStatus: payment.status,
    orderStatus: payment.order.status,
  })) {
    throw fail(409, "وضعیت تراکنش یا سفارش برای تأیید پرداخت معتبر نیست؛ بررسی دستی لازم است.");
  }

  const merchantId = payment.merchantIdSnapshotEncrypted
    ? decryptPaymentSecret(payment.merchantIdSnapshotEncrypted)
    : payment.merchantIdSnapshot;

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
    verification = await verifyPayment({
      merchantId: merchantId.trim(),
      amountRial: payment.amountRial,
      authority: normalizedAuthority,
      sandbox: payment.providerEnvironment ? payment.providerEnvironment === "SANDBOX" : undefined,
    });
  } catch (error) {
    console.error("ZARINPAL VERIFY ERROR:", {
      paymentId: payment.id,
      orderId: payment.orderId,
      errorType: error?.name || "Error",
    });

    await enqueueAdminNotificationSafely({
      eventKey: "PAYMENT_VERIFY_UNCERTAIN:" + payment.id,
      type: "PAYMENT_ATTENTION",
      title: "تأیید پرداخت نیازمند پیگیری است",
      message: "پاسخ قطعی تأیید زرین‌پال برای سفارش شماره " + payment.orderId + " دریافت نشد؛ سفارش و موجودی حفظ شده‌اند.",
      href: "/admin/payment-reconciliation",
      orderId: payment.orderId,
      paymentId: payment.id,
    });

    throw fail(503, "نتیجه تأیید پرداخت مشخص نیست؛ سفارش لغو نشده است.");
  }

  const referenceId = getVerifiedZarinpalReference(verification);

  if (!referenceId) {
    console.error("ZARINPAL PAYMENT NEEDS REVIEW:", {
      paymentId: payment.id,
      orderId: payment.orderId,
      verificationCode: Number(verification?.code),
      hasReferenceId: Boolean(referenceId),
    });

    await enqueueAdminNotificationSafely({
      eventKey: "PAYMENT_VERIFY_NOT_CONFIRMED:" + payment.id,
      type: "PAYMENT_ATTENTION",
      title: "پرداخت هنوز تأیید نشده است",
      message: "تأیید زرین‌پال برای سفارش شماره " + payment.orderId + " مرجع پرداخت معتبر برنگرداند؛ بررسی لازم است.",
      href: "/admin/payment-reconciliation",
      orderId: payment.orderId,
      paymentId: payment.id,
    });

    throw fail(
      409,
      "پرداخت تأیید قطعی نشده است؛ سفارش لغو نشده و بررسی وضعیت آن لازم است.",
    );
  }

  try {
    const callbackResult = await runSerializablePaymentTransaction(async (tx) => {
      const currentPayment = await tx.payment.findUnique({
        where: { id: payment.id },
        include: {
          order: {
            select: {
              status: true,
              deletedAt: true,
            },
          },
        },
      });
  
      if (!currentPayment) {
        throw fail(404, "تراکنش پرداخت پیدا نشد.");
      }
  
      if (currentPayment.order.deletedAt) throw fail(409, "این سفارش به تاریخچه حذف‌شده‌ها منتقل شده و پرداخت جدید برای آن پذیرفته نمی‌شود.");

      if (currentPayment.status === "PAID") {
        return {
          status: "success",
          orderId: currentPayment.orderId,
          referenceId: currentPayment.refId,
        };
      }
  
      if (!isOnlinePaymentCallbackReady({
        paymentStatus: currentPayment.status,
        orderStatus: currentPayment.order.status,
      })) {
        throw fail(
          409,
          "درگاه پرداخت را تأیید کرده، اما وضعیت داخلی تغییر کرده است؛ بررسی دستی لازم است.",
        );
      }
  
      // refId is globally unique. Reject a reference already attached to another
      // payment before changing the order; the database constraint remains the
      // final guard against two concurrent callbacks claiming the same reference.
      const referenceOwner = await tx.payment.findUnique({
        where: { refId: referenceId },
        select: { id: true },
      });
  
      if (referenceOwner && referenceOwner.id !== currentPayment.id) {
        throw fail(409, "شناسه پیگیری درگاه قبلاً به تراکنش دیگری اختصاص یافته است؛ بررسی دستی لازم است.");
      }
  
      const orderUpdate = await tx.order.updateMany({
        where: {
          id: currentPayment.orderId,
          status: "PENDING",
          deletedAt: null,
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

      await enqueueAdminNotification(tx, {
        eventKey: "PAYMENT_PAID:" + currentPayment.id,
        type: "PAYMENT_SUCCESS",
        title: "پرداخت با موفقیت تأیید شد",
        message: "پرداخت سفارش شماره " + currentPayment.orderId + " با موفقیت توسط زرین‌پال تأیید شد.",
        href: "/admin/payment-reconciliation",
        orderId: currentPayment.orderId,
        paymentId: currentPayment.id,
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

    await enqueueAdminNotificationSafely({
      eventKey: "PAYMENT_PAID:" + payment.id,
      type: "PAYMENT_SUCCESS",
      title: "پرداخت با موفقیت تأیید شد",
      message: "پرداخت سفارش شماره " + payment.orderId + " با موفقیت توسط زرین‌پال تأیید شد.",
      href: "/admin/payment-reconciliation",
      orderId: payment.orderId,
      paymentId: payment.id,
    });
    return callbackResult;
  } catch (error) {
    // A concurrent transaction can win the unique refId constraint after the
    // lookup above. Convert that race into a safe reconciliation conflict.
    if (error?.code === "P2002") {
      console.error("ZARINPAL REFERENCE COLLISION:", {
        paymentId: payment.id,
        orderId: payment.orderId,
      });
      throw fail(409, "شناسه پیگیری درگاه قبلاً ثبت شده است؛ بررسی دستی لازم است.");
    }
    throw error;
  }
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
