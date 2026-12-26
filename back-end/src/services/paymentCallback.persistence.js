import { createAdminNotification } from "./adminNotification.service.js";
import { isPaymentVerificationSnapshotValid } from "./paymentVerification.rules.js";

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

// Persist a gateway-verified payment atomically. This function is shared by
// the callback handler and PostgreSQL integration tests.
export const commitVerifiedPayment = async (
  tx,
  { initialPayment, currentPayment, referenceId, auditAdminId = null },
) => {
  if (!currentPayment) throw fail(404, "تراکنش پرداخت پیدا نشد.");

  if (currentPayment.status === "PAID") {
    if (auditAdminId !== null) {
      await tx.adminAuditLog.create({
        data: {
          adminId: Number(auditAdminId),
          action: "PAYMENT_RECONCILIATION",
          targetType: "PAYMENT",
          targetId: currentPayment.id,
          orderId: currentPayment.orderId,
          details: { result: "already_paid" },
        },
      });
    }

    return {
      status: "success",
      orderId: currentPayment.orderId,
      referenceId: currentPayment.refId,
      alreadyPaid: true,
    };
  }

  if (!isPaymentVerificationSnapshotValid(initialPayment, currentPayment)) {
    throw fail(409, "اطلاعات حساس تراکنش پس از Verify تغییر کرده است؛ بررسی دستی لازم است.");
  }

  if (currentPayment.status !== "REQUESTED" || currentPayment.order.status !== "PENDING") {
    throw fail(409, "درگاه پرداخت را تأیید کرده، اما وضعیت داخلی تغییر کرده است؛ بررسی دستی لازم است.");
  }

  const orderUpdate = await tx.order.updateMany({
    where: { id: currentPayment.orderId, status: "PENDING" },
    data: { status: "PAID" },
  });

  if (orderUpdate.count !== 1) {
    throw fail(409, "پرداخت در درگاه تأیید شده، اما سفارش به‌روزرسانی نشد؛ بررسی دستی لازم است.");
  }

  await tx.payment.update({
    where: { id: currentPayment.id },
    data: { status: "PAID", refId: referenceId, verifiedAt: new Date() },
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

  return { status: "success", orderId: currentPayment.orderId, referenceId };
};
