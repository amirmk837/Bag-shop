import prisma from "../config/prisma.js";
import { createAdminNotification } from "./adminNotification.service.js";
import {
  STALE_PAYMENT_THRESHOLDS_MS,
  classifyStalePayment,
} from "./paymentMonitoring.rules.js";

const getCutoff = (now, ageMs) => new Date(now.getTime() - ageMs);

const describeStalePayment = ({ status, orderId, ageMs }) => {
  const ageMinutes = Math.max(1, Math.floor(ageMs / 60000));
  const labels = {
    CREATED: "رکورد پرداخت پس از ایجاد به مرحله ارسال درخواست نرسیده است",
    REQUESTING: "ارسال درخواست پرداخت به درگاه تعیین‌تکلیف نشده است",
    REQUESTED: "پرداخت در انتظار بازگشت یا تأیید درگاه باقی مانده است",
  };
  return {
    title: "نیاز به بررسی تراکنش پرداخت",
    message: `${labels[status]}؛ سفارش ${orderId} بیش از ${ageMinutes} دقیقه در این وضعیت مانده است.`,
  };
};

// This scan is deliberately observational: it never changes payment/order/stock state.
export const scanStalePayments = async ({ now = new Date() } = {}) => {
  const currentTime = new Date(now);
  if (!Number.isFinite(currentTime.getTime())) {
    const error = new Error("زمان اجرای پایش معتبر نیست.");
    error.status = 400;
    throw error;
  }

  return prisma.$transaction(async (tx) => {
    const stalePayments = await tx.payment.findMany({
      where: {
        order: { status: "PENDING" },
        OR: [
          { status: "CREATED", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.CREATED) } },
          { status: "REQUESTING", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.REQUESTING) } },
          { status: "REQUESTED", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.REQUESTED) } },
        ],
      },
      select: {
        id: true,
        orderId: true,
        status: true,
        updatedAt: true,
        order: { select: { status: true } },
      },
      where: {
        order: { status: "PENDING" },
        OR: [
          { status: "CREATED", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.CREATED) } },
          { status: "REQUESTING", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.REQUESTING) } },
          { status: "REQUESTED", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.REQUESTED) } },
        ],
      },
      orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
      take: 200,
    });

    let newlyNotifiedCount = 0;
    const items = [];

    for (const payment of stalePayments) {
      const stale = classifyStalePayment(payment, currentTime);
      if (!stale) continue;

      const description = describeStalePayment(stale);
      const result = await createAdminNotification(tx, {
        eventKey: stale.eventKey,
        type: "PAYMENT_STALE",
        title: description.title,
        message: description.message,
        orderId: stale.orderId,
        paymentId: stale.paymentId,
        metadata: {
          paymentStatus: stale.status,
          ageMinutes: Math.floor(stale.ageMs / 60000),
          thresholdMinutes: Math.floor(stale.thresholdMs / 60000),
          orderStatus: payment.order?.status ?? null,
        },
      });

      newlyNotifiedCount += result.count;
      items.push({
        paymentId: stale.paymentId,
        orderId: stale.orderId,
        status: stale.status,
        ageMinutes: Math.floor(stale.ageMs / 60000),
        notificationCreated: result.count === 1,
      });
    }

    return {
      scannedCount: stalePayments.length,
      staleCount: items.length,
      newlyNotifiedCount,
      items,
      checkedAt: currentTime.toISOString(),
      stateChanged: false,
    };
  });
};
