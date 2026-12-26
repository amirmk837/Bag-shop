import { getPaymentVerificationDecision, getRejectedCallbackDecision } from "./paymentCallback.rules.js";

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const MAX_ATTEMPTS = 5;

const isSerializationConflict = (error) => {
  const candidates = [
    error,
    error?.cause,
    error?.cause?.cause,
    error?.meta,
  ].filter(Boolean);
  return candidates.some((candidate) =>
    candidate.code === "P2034" ||
    candidate.code === "40001" ||
    candidate.name === "TransactionWriteConflict" ||
    /transactionwriteconflict|could not serialize access|serialization failure/i.test(
      String(candidate.message || ""),
    ),
  );
};

export const createPaymentCallbackService = ({
  prismaClient = null,
  verifyPayment = null,
  notificationCreator = null,
  persistVerifiedPayment = null,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) => {
  const getDatabase = async () =>
    prismaClient ?? (await import("../config/prisma.js")).default;

  const runSerializableTransaction = async (callback) => {
    const db = await getDatabase();
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return await db.$transaction(callback, { isolationLevel: "Serializable" });
      } catch (error) {
        if (!isSerializationConflict(error) || attempt === MAX_ATTEMPTS) throw error;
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
    const db = await getDatabase();

    if (callbackStatus !== "OK") {
      const rejectedPayment = await db.payment.findUnique({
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
        const notify = notificationCreator ??
          (await import("./adminNotification.service.js")).createAdminNotification;
        await db.$transaction((tx) =>
          notify(tx, {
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

    const payment = await db.payment.findUnique({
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
      if (auditAdminId !== null) {
        await runSerializableTransaction((tx) =>
          tx.adminAuditLog.create({
            data: {
              adminId: Number(auditAdminId),
              action: "PAYMENT_RECONCILIATION",
              targetType: "PAYMENT",
              targetId: payment.id,
              orderId: payment.orderId,
              details: { result: "already_paid_before_verification" },
            },
          }),
        );
      }
      return { status: "success", orderId: payment.orderId, referenceId: payment.refId };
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
      const verify = verifyPayment ??
        (await import("./zarinpal.service.js")).verifyZarinpalPayment;
      verification = await verify({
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

      const persist = persistVerifiedPayment ??
        (await import("./paymentCallback.persistence.js")).commitVerifiedPayment;
      return persist(tx, {
        initialPayment: payment,
        currentPayment,
        referenceId,
        auditAdminId,
      });
    });
  };

  const reconcileRequestedPaymentById = async (paymentId, adminId) => {
    const id = Number(paymentId);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw fail(400, "شناسه تراکنش معتبر نیست.");
    }

    const normalizedAdminId = Number(adminId);
    if (!Number.isSafeInteger(normalizedAdminId) || normalizedAdminId < 1) {
      throw fail(401, "شناسه مدیر معتبر نیست.");
    }

    const db = await getDatabase();
    const payment = await db.payment.findUnique({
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

    return handleZarinpalCallback({
      authority: payment.authority,
      callbackStatus: "OK",
      auditAdminId: normalizedAdminId,
    });
  };

  return { handleZarinpalCallback, reconcileRequestedPaymentById };
};

const productionCallbackService = createPaymentCallbackService();
export const handleZarinpalCallback = (args) =>
  productionCallbackService.handleZarinpalCallback(args);

export const reconcileRequestedPaymentById = (paymentId, adminId) =>
  productionCallbackService.reconcileRequestedPaymentById(paymentId, adminId);
