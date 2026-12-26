import prisma from "../config/prisma.js";
import { createCustomerOrderInTransaction } from "./order.service.js";
import { requestZarinpalPayment } from "./zarinpal.service.js";
import { getRuntimePaymentSettings } from "./paymentSettings.service.js";
import { MAX_ORDER_AMOUNT_TOMAN, toSafeRialAmount } from "../utils/paymentAmount.rules.js";
import { isRetryableTransactionConflict, runSerializableTransaction } from "../utils/serializableTransaction.js";
import { enqueueAdminNotification, notifyAdminsSafely } from "./adminNotification.service.js";

const createPaymentError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const validateUserId = (userId) => {
  const numericUserId = Number(userId);

  if (!Number.isSafeInteger(numericUserId) || numericUserId < 1) {
    throw createPaymentError(400, "شناسه کاربر معتبر نیست.");
  }

  return numericUserId;
};

const validateShippingMethodId = (shippingMethodId) => {
  if (
    shippingMethodId === undefined ||
    shippingMethodId === null ||
    (typeof shippingMethodId === "string" && shippingMethodId.trim() === "")
  ) {
    throw createPaymentError(400, "لطفاً روش ارسال را انتخاب کنید.");
  }

  const numericId = Number(shippingMethodId);

  if (!Number.isSafeInteger(numericId) || numericId < 1) {
    throw createPaymentError(400, "شناسه روش ارسال معتبر نیست.");
  }

  return numericId;
};

const validateRialAmount = (storedTotalAmount) => {
  const amountRial = toSafeRialAmount(storedTotalAmount);
  if (amountRial === null) {
    throw createPaymentError(400, "مبلغ سفارش برای پرداخت آنلاین معتبر نیست.");
  }
  return amountRial;
};



// =========================================
// ATOMIC ORDER + PAYMENT CREATION
// =========================================

const createOrderAndPayment = async (userId, shippingMethodId, merchantId, environment) => {
  try {
    return await runSerializableTransaction(prisma, async (tx) => {
          // قفل ردیف کاربر برای جلوگیری از شروع هم‌زمان چند پرداخت
          const lockedUsers = await tx.$queryRaw`
            SELECT "id"
            FROM "User"
            WHERE "id" = ${userId}
            FOR UPDATE
          `;

          if (!lockedUsers || lockedUsers.length === 0) {
            throw createPaymentError(404, "کاربر پیدا نشد.");
          }

          // وجود سفارش پرداخت‌نشده مانع ثبت سفارش جدید مشتری نیست.
          // قفل ردیف کاربر و تراکنش سریال‌پذیر برای جلوگیری از تداخل رزرو موجودی حفظ می‌شود.

          // ساخت سفارش و رزرو موجودی در همین تراکنش
          const order = await createCustomerOrderInTransaction(
            tx,
            userId,
            shippingMethodId,
            MAX_ORDER_AMOUNT_TOMAN,
          );

          const amountRial = validateRialAmount(order.totalAmount);

          // ایجاد رکورد پرداخت قبل از خروج از تراکنش
          const payment = await tx.payment.create({
            data: {
              orderId: order.id,
              provider: "ZARINPAL",
              status: "CREATED",
              amountRial,
              merchantIdSnapshot: merchantId,
              providerEnvironment: environment,
            },
            select: {
              id: true,
              orderId: true,
              amountRial: true,
            },
          });

          await tx.adminNotificationOutbox.update({
            where: { eventKey: "ORDER_CREATED:" + order.id },
            data: {
              payload: {
                eventKey: "ORDER_CREATED:" + order.id,
                type: "ORDER",
                title: "سفارش جدید ثبت شد",
                message: "سفارش شماره " + order.id + " با مبلغ " + Number(order.totalAmount).toLocaleString("fa-IR") + " تومان ثبت شد.",
                href: "/admin/orders",
                orderId: order.id,
                paymentId: payment.id,
              },
            },
          });

          return {
            order,
            payment,
          };
    }, { maxAttempts: 5, baseDelayMs: 40 });
  } catch (error) {
    if (isRetryableTransactionConflict(error)) {
      throw createPaymentError(409, "شروع پرداخت به‌دلیل تداخل هم‌زمان تکمیل نشد؛ وضعیت سفارش را بررسی و دوباره تلاش کنید.");
    }
    throw error;
  }
};

// =========================================
// START CUSTOMER PAYMENT
// =========================================

export const startCustomerPayment = async (userId, shippingMethodId) => {
  const numericUserId = validateUserId(userId);
  const numericShippingMethodId = validateShippingMethodId(shippingMethodId);

  const { merchantId, callbackUrl, environment, sandbox } = await getRuntimePaymentSettings();

  // سفارش و پرداخت به‌صورت اتمیک ایجاد می‌شوند.
  const { order, payment } = await createOrderAndPayment(
    numericUserId,
    numericShippingMethodId,
    merchantId,
    environment,
  );

  await notifyAdminsSafely({
    eventKey: "ORDER_CREATED:" + order.id,
    type: "ORDER",
    title: "سفارش جدید ثبت شد",
    message: "سفارش شماره " + order.id + " با مبلغ " + Number(order.totalAmount).toLocaleString("fa-IR") + " تومان ثبت شد.",
    href: "/admin/orders",
    orderId: order.id,
    paymentId: payment.id,
  });

  const requestStarted = await prisma.payment.updateMany({
    where: { id: payment.id, status: "CREATED" },
    data: { status: "REQUESTING" },
  });

  if (requestStarted.count !== 1) {
    console.error("PAYMENT_REQUEST_STATE_CONFLICT", { paymentId: payment.id, orderId: order.id });
    throw createPaymentError(409, "وضعیت درخواست پرداخت تغییر کرده است؛ بررسی دستی لازم است.");
  }

  try {
    const result = await requestZarinpalPayment({
      merchantId,
      amountRial: payment.amountRial,
      callbackUrl,
      description: `پرداخت سفارش شماره ${order.id}`,
      metadata: {
        mobile: order.shippingRecipientPhone,
      },
      sandbox,
    });

    if (
      typeof result?.authority !== "string" ||
      !result.authority.trim() ||
      typeof result?.paymentUrl !== "string" ||
      !result.paymentUrl.trim()
    ) {
      throw new Error("پاسخ درگاه فاقد اطلاعات معتبر پرداخت است.");
    }

    const authority = result.authority.trim();

    const updatedPayment = await prisma.$transaction(async (tx) => {
      const updated = await tx.payment.updateMany({
        where: { id: payment.id, status: "REQUESTING", authority: null },
        data: { authority, status: "REQUESTED" },
      });
      if (updated.count === 1) {
        await enqueueAdminNotification(tx, {
          eventKey: "PAYMENT_REQUESTED:" + payment.id,
          type: "PAYMENT",
          title: "درخواست پرداخت به درگاه ارسال شد",
          message: "برای سفارش شماره " + order.id + " درخواست پرداخت به زرین‌پال ارسال شد.",
          href: "/admin/payment-reconciliation",
          orderId: order.id,
          paymentId: payment.id,
        });
      }
      return updated;
    });

    if (updatedPayment.count !== 1) {
      console.error("PAYMENT AUTHORITY SAVE NEEDS REVIEW:", {
        paymentId: payment.id,
        orderId: order.id,
      });

      throw new Error("ذخیره شناسه درگاه انجام نشد؛ بررسی دستی لازم است.");
    }

    await notifyAdminsSafely({
      eventKey: "PAYMENT_REQUESTED:" + payment.id,
      type: "PAYMENT",
      title: "درخواست پرداخت به درگاه ارسال شد",
      message: "برای سفارش شماره " + order.id + " درخواست پرداخت به زرین‌پال ارسال شد.",
      href: "/admin/payment-reconciliation",
      orderId: order.id,
      paymentId: payment.id,
    });

    return {
      orderId: order.id,
      paymentUrl: result.paymentUrl,
    };
  } catch (error) {
    console.error("ZARINPAL_REQUEST_REQUIRES_RECONCILIATION", {
      orderId: order.id,
      paymentId: payment.id,
      errorType: error?.name || "Error",
    });

    await notifyAdminsSafely({
      eventKey: "PAYMENT_REQUEST_UNCERTAIN:" + payment.id,
      type: "PAYMENT_ATTENTION",
      title: "وضعیت شروع پرداخت نامشخص است",
      message: "درخواست پرداخت سفارش شماره " + order.id + " نیازمند بررسی وضعیت درگاه است؛ موجودی سفارش حفظ شده است.",
      href: "/admin/payment-reconciliation",
      orderId: order.id,
      paymentId: payment.id,
    });

    throw createPaymentError(
      503,
      "نتیجه شروع پرداخت مشخص نیست. سفارش و موجودی حفظ شده‌اند؛ پیش از تلاش مجدد وضعیت تراکنش را بررسی کنید.",
    );
  }
};
