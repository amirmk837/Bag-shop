import prisma from "../config/prisma.js";
import { verifyZarinpalPayment } from "./zarinpal.service.js";
import { decryptPaymentSecret } from "../utils/paymentSettings.crypto.js";
import { getDefinitiveFailedZarinpalCode, isOnlinePaymentCallbackReady } from "../utils/paymentWorkflow.rules.js";
import { getVerifiedZarinpalReference } from "../utils/paymentAmount.rules.js";
import { runSerializableTransaction } from "../utils/serializableTransaction.js";
import { enqueueAdminNotification, enqueueAdminNotificationSafely } from "./adminNotification.service.js";
import { createPaidOrderFromCheckoutSnapshotInTransaction } from "./order.service.js";

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const runSerializablePaymentTransaction = (callback) =>
  runSerializableTransaction(prisma, callback, { maxAttempts: 5, baseDelayMs: 40 });

const MIN_SANDBOX_FAILURE_RECONCILIATION_AGE_MS = 15 * 60 * 1000;

// A definitive unsuccessful Sandbox Verify result may close the payment record,
// but the order and reserved stock remain pending for a separate admin decision.
const finalizeProviderConfirmedUnpaidSandboxPayment = async ({
  paymentId,
  authority,
  providerCode,
  adminId,
}) => runSerializablePaymentTransaction(async (tx) => {
  const currentPayment = await tx.payment.findUnique({
    where: { id: paymentId },
    include: {
      order: {
        select: {
          status: true,
          deletedAt: true,
          archivedAt: true,
        },
      },
    },
  });

  if (!currentPayment) throw fail(404, "تراکنش پرداخت پیدا نشد.");
  if (
    currentPayment.provider !== "ZARINPAL" ||
    currentPayment.providerEnvironment !== "SANDBOX" ||
    currentPayment.status !== "REQUESTED" ||
    currentPayment.authority !== authority ||
    currentPayment.refId !== null ||
    currentPayment.order.status !== "PENDING" ||
    currentPayment.order.deletedAt ||
    currentPayment.order.archivedAt
  ) {
    throw fail(409, "وضعیت فعلی تراکنش یا سفارش برای ثبت نتیجه ناموفق درگاه معتبر نیست؛ بررسی دستی لازم است.");
  }

  const ageMs = Date.now() - currentPayment.updatedAt.getTime();
  if (ageMs < MIN_SANDBOX_FAILURE_RECONCILIATION_AGE_MS) {
    throw fail(409, "برای اطمینان از نهایی‌شدن وضعیت درگاه، باید حداقل ۱۵ دقیقه از آخرین تغییر تراکنش گذشته باشد.");
  }

  const normalizedAdminId = Number(adminId);
  if (!Number.isSafeInteger(normalizedAdminId) || normalizedAdminId < 1) {
    throw fail(401, "شناسه مدیر معتبر نیست.");
  }

  const claimed = await tx.payment.updateMany({
    where: {
      id: currentPayment.id,
      provider: "ZARINPAL",
      providerEnvironment: "SANDBOX",
      status: "REQUESTED",
      authority,
      refId: null,
      updatedAt: currentPayment.updatedAt,
    },
    data: { status: "FAILED" },
  });

  if (claimed.count !== 1) {
    throw fail(409, "وضعیت تراکنش هم‌زمان تغییر کرده است؛ موجودی و سفارش دست‌نخورده باقی ماندند.");
  }

  await tx.adminAuditLog.create({
    data: {
      adminId: normalizedAdminId,
      action: "PAYMENT_PROVIDER_CONFIRMED_UNPAID",
      targetType: "PAYMENT",
      targetId: currentPayment.id,
      orderId: currentPayment.orderId,
      details: {
        result: "provider_confirmed_unpaid",
        provider: "ZARINPAL",
        providerEnvironment: "SANDBOX",
        verificationCode: providerCode,
        orderStatus: "PENDING",
        stockReleased: false,
        minimumAgeMinutes: 15,
      },
    },
  });

  await enqueueAdminNotification(tx, {
    eventKey: "PAYMENT_PROVIDER_CONFIRMED_UNPAID:" + currentPayment.id,
    type: "PAYMENT_FAILED",
    title: "زرین‌پال ناموفق بودن پرداخت آزمایشی را تأیید کرد",
    message: "درگاه ناموفق بودن پرداخت Sandbox سفارش شماره " + currentPayment.orderId + " را تأیید کرد. سفارش و موجودی برای تصمیم جداگانه مدیریت حفظ شده‌اند.",
    href: "/admin/payment-reconciliation",
    orderId: currentPayment.orderId,
    paymentId: currentPayment.id,
  });

  return {
    status: "failed",
    orderId: currentPayment.orderId,
    paymentId: currentPayment.id,
    paymentStatus: "FAILED",
    orderStatus: "PENDING",
    providerCode,
    stockReleased: false,
    nextStep: "ADMIN_REVIEW_AND_CANCEL_ORDER_SEPARATELY",
  };
});


const handleCheckoutPaymentAttemptCallback = async ({ attempt, authority, verifyPayment, auditAdminId = null }) => {
  if (attempt.status === "PAID") {
    return { status: "success", checkoutAttemptId: attempt.id, orderId: attempt.payment?.orderId ?? null, referenceId: attempt.refId };
  }
  if (attempt.status === "NEEDS_REVIEW") {
    return { status: "review", checkoutAttemptId: attempt.id, referenceId: attempt.refId };
  }
  if (attempt.status !== "REQUESTED") throw fail(409, "وضعیت تلاش پرداخت برای تأیید معتبر نیست.");

  let verification;
  try {
    const merchantId = attempt.merchantIdSnapshotEncrypted
      ? decryptPaymentSecret(attempt.merchantIdSnapshotEncrypted)
      : "";
    if (!merchantId) throw fail(503, "شناسه پذیرنده ذخیره‌شده برای این پرداخت موجود نیست.");
    verification = await verifyPayment({
      merchantId: merchantId.trim(),
      amountRial: attempt.amountRial,
      authority,
      sandbox: attempt.providerEnvironment === "SANDBOX",
    });
  } catch (error) {
    if (error?.status) throw error;
    console.error("ZARINPAL CHECKOUT VERIFY ERROR", { checkoutAttemptId: attempt.id, errorType: error?.name || "Error" });
    await enqueueAdminNotificationSafely({
      eventKey: "CHECKOUT_PAYMENT_VERIFY_UNCERTAIN:" + attempt.id,
      type: "PAYMENT_ATTENTION",
      title: "تأیید پرداخت سبد خرید نامشخص است",
      message: "پاسخ قطعی تأیید زرین‌پال برای تلاش پرداخت " + attempt.id + " دریافت نشد؛ هنوز سفارشی ساخته نشده است.",
      href: "/admin/payment-reconciliation",
    });
    throw fail(503, "نتیجه تأیید پرداخت مشخص نیست؛ وضعیت تراکنش در حال بررسی است.");
  }

  const referenceId = getVerifiedZarinpalReference(verification);
  if (!referenceId) {
    const failedCode = getDefinitiveFailedZarinpalCode(verification);
    if (failedCode !== null) {
      return runSerializablePaymentTransaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "CheckoutPaymentAttempt" WHERE "id" = ${attempt.id} FOR UPDATE`;
        const current = await tx.checkoutPaymentAttempt.findUnique({ where: { id: attempt.id } });
        if (!current) throw fail(404, "تلاش پرداخت پیدا نشد.");
        if (current.status === "FAILED") return { status: "failed", checkoutAttemptId: current.id };
        if (current.status !== "REQUESTED" || current.authority !== authority) throw fail(409, "وضعیت تلاش پرداخت تغییر کرده است.");
        await tx.checkoutPaymentAttempt.update({ where: { id: current.id }, data: { status: "FAILED" } });
        if (auditAdminId !== null) {
          await tx.adminAuditLog.create({
            data: {
              adminId: Number(auditAdminId),
              action: "PAYMENT_RECONCILIATION",
              targetType: "CHECKOUT_PAYMENT_ATTEMPT",
              targetId: current.id,
              details: { result: "failed", providerCode: failedCode },
            },
          });
        }
        await enqueueAdminNotification(tx, {
          eventKey: "CHECKOUT_PAYMENT_FAILED:" + current.id,
          type: "PAYMENT_FAILED",
          title: "پرداخت سبد خرید ناموفق بود",
          message: "زرین‌پال ناموفق بودن پرداخت سبد خرید با شناسه " + current.id + " را تأیید کرد؛ سفارش و موجودی تغییر نکرده‌اند.",
          href: "/admin/payment-reconciliation",
        });
        return { status: "failed", checkoutAttemptId: current.id };
      });
    }
    await enqueueAdminNotificationSafely({
      eventKey: "CHECKOUT_PAYMENT_VERIFY_NOT_CONFIRMED:" + attempt.id,
      type: "PAYMENT_ATTENTION",
      title: "پرداخت سبد خرید هنوز تأیید نشده است",
      message: "برای تلاش پرداخت " + attempt.id + " شناسه پیگیری معتبر دریافت نشد؛ سفارش و موجودی دست‌نخورده هستند.",
      href: "/admin/payment-reconciliation",
    });
    throw fail(409, "پرداخت تأیید قطعی نشده است؛ هنوز سفارشی ثبت نشده است.");
  }

  try {
    return await runSerializablePaymentTransaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "CheckoutPaymentAttempt" WHERE "id" = ${attempt.id} FOR UPDATE`;
      const current = await tx.checkoutPaymentAttempt.findUnique({
        where: { id: attempt.id },
        include: { payment: { select: { orderId: true, refId: true } } },
      });
      if (!current) throw fail(404, "تلاش پرداخت پیدا نشد.");
      if (current.status === "PAID") {
        return { status: "success", checkoutAttemptId: current.id, orderId: current.payment?.orderId ?? null, referenceId: current.refId };
      }
      if (current.status === "NEEDS_REVIEW") return { status: "review", checkoutAttemptId: current.id, referenceId: current.refId };
      if (current.status !== "REQUESTED" || current.authority !== authority) {
        throw fail(409, "وضعیت تلاش پرداخت با پاسخ درگاه سازگار نیست.");
      }

      const paymentReferenceOwner = await tx.payment.findUnique({ where: { refId: referenceId }, select: { id: true } });
      const attemptReferenceOwner = await tx.checkoutPaymentAttempt.findUnique({ where: { refId: referenceId }, select: { id: true } });
      if (paymentReferenceOwner || (attemptReferenceOwner && attemptReferenceOwner.id !== current.id)) {
        const collision = fail(409, "شناسه پیگیری درگاه قبلاً به تراکنش دیگری اختصاص یافته است.");
        collision.code = "PAYMENT_REFERENCE_COLLISION";
        throw collision;
      }

      const snapshot = JSON.parse(decryptPaymentSecret(current.checkoutSnapshotEncrypted));
      const order = await createPaidOrderFromCheckoutSnapshotInTransaction(tx, current.userId, snapshot);
      const payment = await tx.payment.create({
        data: {
          orderId: order.id,
          checkoutAttemptId: current.id,
          provider: "ZARINPAL",
          status: "PAID",
          amountRial: current.amountRial,
          idempotencyKey: current.idempotencyKey,
          requestFingerprint: current.requestFingerprint,
          authority: current.authority,
          refId: referenceId,
          verifiedAt: new Date(),
          merchantIdSnapshotEncrypted: current.merchantIdSnapshotEncrypted,
          providerEnvironment: current.providerEnvironment,
        },
        select: { id: true, orderId: true },
      });

      const updated = await tx.checkoutPaymentAttempt.updateMany({
        where: { id: current.id, status: "REQUESTED", authority },
        data: { status: "PAID", refId: referenceId, verifiedAt: new Date() },
      });
      if (updated.count !== 1) throw fail(409, "ثبت نهایی پرداخت هم‌زمان تغییر کرده است.");

      await tx.adminNotificationOutbox.update({
        where: { eventKey: "ORDER_CREATED:" + order.id },
        data: {
          payload: {
            eventKey: "ORDER_CREATED:" + order.id,
            type: "ORDER",
            title: "سفارش پرداخت‌شده جدید ثبت شد",
            message: "سفارش شماره " + order.id + " پس از تأیید پرداخت با مبلغ " + Number(order.totalAmount).toLocaleString("fa-IR") + " تومان ثبت شد.",
            href: "/admin/orders",
            orderId: order.id,
            paymentId: payment.id,
          },
        },
      });
      if (auditAdminId !== null) {
        await tx.adminAuditLog.create({
          data: {
            adminId: Number(auditAdminId),
            action: "PAYMENT_RECONCILIATION",
            targetType: "CHECKOUT_PAYMENT_ATTEMPT",
            targetId: current.id,
            orderId: order.id,
            details: { result: "success", referenceId },
          },
        });
      }
      await enqueueAdminNotification(tx, {
        eventKey: "PAYMENT_PAID:" + payment.id,
        type: "PAYMENT_SUCCESS",
        title: "پرداخت با موفقیت تأیید شد",
        message: "پرداخت سفارش شماره " + order.id + " با موفقیت توسط زرین‌پال تأیید شد.",
        href: "/admin/payment-reconciliation",
        orderId: order.id,
        paymentId: payment.id,
      });
      return { status: "success", checkoutAttemptId: current.id, orderId: order.id, referenceId };
    });
  } catch (error) {
    // A verified payment can race with stock changes. Never create a partial order;
    // persist a durable review state so the money is not lost from the workflow.
    try {
      return await runSerializablePaymentTransaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "CheckoutPaymentAttempt" WHERE "id" = ${attempt.id} FOR UPDATE`;
        const current = await tx.checkoutPaymentAttempt.findUnique({ where: { id: attempt.id } });
        if (!current) throw fail(404, "تلاش پرداخت پیدا نشد.");
        if (current.status === "PAID") {
          const paid = await tx.payment.findUnique({ where: { checkoutAttemptId: current.id }, select: { orderId: true } });
          return { status: "success", checkoutAttemptId: current.id, orderId: paid?.orderId ?? null, referenceId: current.refId };
        }
        if (current.status === "NEEDS_REVIEW") return { status: "review", checkoutAttemptId: current.id, referenceId: current.refId };
        if (current.status !== "REQUESTED") throw fail(409, "وضعیت تلاش پرداخت برای بررسی معتبر نیست.");

        await tx.checkoutPaymentAttempt.update({
          where: { id: current.id },
          data: { status: "NEEDS_REVIEW", refId: error?.code === "PAYMENT_REFERENCE_COLLISION" ? null : referenceId, verifiedAt: new Date() },
        });
        if (auditAdminId !== null) {
          await tx.adminAuditLog.create({
            data: {
              adminId: Number(auditAdminId),
              action: "PAYMENT_RECONCILIATION",
              targetType: "CHECKOUT_PAYMENT_ATTEMPT",
              targetId: current.id,
              details: { result: "provider_verified_order_requires_review", errorCode: error?.code || null },
            },
          });
        }
        await enqueueAdminNotification(tx, {
          eventKey: "CHECKOUT_PAYMENT_STOCK_REVIEW:" + current.id,
          type: "PAYMENT_ATTENTION",
          title: "پرداخت موفق است اما ثبت سفارش نیازمند بررسی است",
          message: "زرین‌پال پرداخت تلاش " + current.id + " را تأیید کرده، اما ثبت سفارش خودکار انجام نشد. هیچ سفارش ناقص یا رزرو موجودی ثبت نشده است؛ بررسی و تعیین‌تکلیف وجه لازم است.",
          href: "/admin/payment-reconciliation",
        });
        return { status: "review", checkoutAttemptId: current.id, referenceId: error?.code === "PAYMENT_REFERENCE_COLLISION" ? null : referenceId };
      });
    } catch (reviewError) {
      console.error("VERIFIED_CHECKOUT_REQUIRES_MANUAL_REVIEW", {
        checkoutAttemptId: attempt.id,
        originalErrorType: error?.name || "Error",
        reviewErrorType: reviewError?.name || "Error",
      });
      throw fail(503, "پرداخت توسط درگاه تأیید شده است اما ثبت سفارش نیازمند بررسی مدیریت است.");
    }
  }
};

export const handleZarinpalCallback = async ({ authority, auditAdminId = null, verifyPayment = verifyZarinpalPayment }) => {
  if (typeof authority !== "string" || !authority.trim()) {
    throw fail(400, "شناسه پرداخت معتبر نیست.");
  }

  const normalizedAuthority = authority.trim();

  // The browser's callback Status query is untrusted and must never decide
  // whether a payment is verified. Always ask Zarinpal for the authoritative
  // result using the stored authority, amount and merchant snapshot.

  const checkoutAttempt = await prisma.checkoutPaymentAttempt.findUnique({
    where: { authority: normalizedAuthority },
    include: { payment: { select: { orderId: true, refId: true } } },
  });
  if (checkoutAttempt) {
    return handleCheckoutPaymentAttemptCallback({ attempt: checkoutAttempt, authority: normalizedAuthority, verifyPayment, auditAdminId });
  }

  const payment = await prisma.payment.findUnique({
    where: { authority: normalizedAuthority },
    select: {
      id: true,
      orderId: true,
      status: true,
      provider: true,
      updatedAt: true,
      amountRial: true,
      refId: true,
      merchantIdSnapshot: true,
      merchantIdSnapshotEncrypted: true,
      providerEnvironment: true,
      order: {
        select: {
          status: true,
          deletedAt: true,
          archivedAt: true,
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
    const definitiveFailureCode = getDefinitiveFailedZarinpalCode(verification);
    if (
      auditAdminId !== null &&
      payment.provider === "ZARINPAL" &&
      payment.providerEnvironment === "SANDBOX" &&
      definitiveFailureCode !== null
    ) {
      return finalizeProviderConfirmedUnpaidSandboxPayment({
        paymentId: payment.id,
        authority: normalizedAuthority,
        providerCode: definitiveFailureCode,
        adminId: auditAdminId,
      });
    }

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
export const reconcileRequestedPaymentById = async (paymentId, adminId, { verifyPayment = verifyZarinpalPayment } = {}) => {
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
    auditAdminId: normalizedAdminId,
    verifyPayment,
  });
};

export const reconcileRequestedCheckoutPaymentById = async (
  checkoutAttemptId,
  adminId,
  { verifyPayment = verifyZarinpalPayment } = {},
) => {
  const id = Number(checkoutAttemptId);
  if (!Number.isSafeInteger(id) || id < 1) throw fail(400, "شناسه تلاش پرداخت معتبر نیست.");

  const attempt = await prisma.checkoutPaymentAttempt.findUnique({
    where: { id },
    select: { id: true, authority: true, status: true },
  });
  if (!attempt) throw fail(404, "تلاش پرداخت پیدا نشد.");
  if (attempt.status !== "REQUESTED" || !attempt.authority) {
    throw fail(409, "فقط تلاش پرداخت REQUESTED دارای شناسه درگاه قابل بررسی مجدد است.");
  }

  const normalizedAdminId = Number(adminId);
  if (!Number.isSafeInteger(normalizedAdminId) || normalizedAdminId < 1) {
    throw fail(401, "شناسه مدیر معتبر نیست.");
  }

  return handleZarinpalCallback({
    authority: attempt.authority,
    auditAdminId: normalizedAdminId,
    verifyPayment,
  });
};
