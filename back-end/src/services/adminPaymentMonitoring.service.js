import prisma from "../config/prisma.js";
import { createAdminNotification } from "./adminNotification.service.js";
import {
  STALE_PAYMENT_THRESHOLDS_MS,
  classifyStalePayment,
} from "./paymentMonitoring.rules.js";

const BATCH_SIZE = 200;
const RESPONSE_SAMPLE_SIZE = 100;
const SCHEDULER_LOCK_KEY = 731904261;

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

const stalePaymentWhere = (currentTime) => ({
  order: { status: "PENDING" },
  OR: [
    { status: "CREATED", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.CREATED) } },
    { status: "REQUESTING", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.REQUESTING) } },
    { status: "REQUESTED", updatedAt: { lte: getCutoff(currentTime, STALE_PAYMENT_THRESHOLDS_MS.REQUESTED) } },
  ],
});

// Observational only: it never changes payment, order, or stock state.
// Scheduled scans use a PostgreSQL transaction-scoped advisory lock so multiple
// application instances cannot run the same scheduled scan concurrently.
export const scanStalePayments = async ({ now = new Date(), scheduled = false } = {}) => {
  const currentTime = new Date(now);
  if (!Number.isFinite(currentTime.getTime())) {
    const error = new Error("زمان اجرای پایش معتبر نیست.");
    error.status = 400;
    throw error;
  }

  return prisma.$transaction(async (tx) => {
    if (scheduled) {
      const lockRows = await tx.$queryRaw`SELECT pg_try_advisory_xact_lock(${SCHEDULER_LOCK_KEY}) AS locked`;
      if (!lockRows?.[0]?.locked) {
        return {
          skipped: true,
          reason: "another_scan_is_running",
          scannedCount: 0,
          staleCount: 0,
          newlyNotifiedCount: 0,
          items: [],
          checkedAt: currentTime.toISOString(),
          stateChanged: false,
        };
      }
    }

    let lastPaymentId = 0;
    let scannedCount = 0;
    let staleCount = 0;
    let newlyNotifiedCount = 0;
    const items = [];

    while (true) {
      const batch = await tx.payment.findMany({
        where: {
          ...stalePaymentWhere(currentTime),
          id: { gt: lastPaymentId },
        },
        select: {
          id: true,
          orderId: true,
          status: true,
          updatedAt: true,
          order: { select: { status: true } },
        },
        // Keyset pagination avoids increasingly expensive OFFSET scans.
        orderBy: { id: "asc" },
        take: BATCH_SIZE,
      });

      if (batch.length === 0) break;
      scannedCount += batch.length;
      lastPaymentId = batch[batch.length - 1].id;

      for (const payment of batch) {
        const stale = classifyStalePayment(payment, currentTime);
        if (!stale) continue;

        staleCount += 1;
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
        if (items.length < RESPONSE_SAMPLE_SIZE) {
          items.push({
            paymentId: stale.paymentId,
            orderId: stale.orderId,
            status: stale.status,
            ageMinutes: Math.floor(stale.ageMs / 60000),
            notificationCreated: result.count === 1,
          });
        }
      }

      if (batch.length < BATCH_SIZE) break;
    }

    return {
      skipped: false,
      scannedCount,
      staleCount,
      newlyNotifiedCount,
      items,
      itemsTruncated: staleCount > items.length,
      checkedAt: currentTime.toISOString(),
      stateChanged: false,
    };
  }, {
    // A repeatable-read snapshot keeps the keyset scan stable while callbacks
    // concurrently change payment status.
    isolationLevel: "RepeatableRead",
    maxWait: 5000,
    timeout: 30000,
  });
};
