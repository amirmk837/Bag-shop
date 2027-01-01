import prisma from "../config/prisma.js";
import { requestZarinpalPayment } from "./zarinpal.service.js";
import { getRuntimePaymentSettings } from "./paymentSettings.service.js";
import { MAX_ORDER_AMOUNT_TOMAN, toSafeRialAmount } from "../utils/paymentAmount.rules.js";
import { runSerializableTransaction } from "../utils/serializableTransaction.js";
import { enqueueAdminNotification, enqueueAdminNotificationSafely } from "./adminNotification.service.js";
import { validatePaymentIdempotencyKey, createPaymentRequestFingerprint } from "../utils/paymentIdempotency.js";
import { encryptPaymentSecret, decryptPaymentSecret } from "../utils/paymentSettings.crypto.js";

const createPaymentError = (status, message) => Object.assign(new Error(message), { status });
const validateUserId = (value) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw createPaymentError(400, "شناسه کاربر معتبر نیست.");
  return id;
};
const validateShippingMethodId = (value) => {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw createPaymentError(400, "لطفاً روش ارسال را انتخاب کنید.");
  return id;
};

export const buildCheckoutSnapshot = async (tx, userId, shippingMethodId) => {
  const [address, shippingMethod, cart] = await Promise.all([
    tx.userAddress.findUnique({ where: { userId } }),
    tx.shippingMethod.findFirst({ where: { id: shippingMethodId, isActive: true } }),
    tx.cart.findUnique({
      where: { userId },
      select: {
        items: {
          select: {
            productId: true, quantity: true, color: true,
            product: { select: { id: true, productCode: true, title: true, price: true, discountedPrice: true } },
          },
        },
      },
    }),
  ]);

  if (!address) throw createPaymentError(400, "ابتدا آدرس ارسال خود را ذخیره کنید.");
  if (!shippingMethod) throw createPaymentError(400, "روش ارسال معتبر یا فعال نیست.");
  if (!cart?.items?.length) throw createPaymentError(400, "سبد خرید شما خالی است.");
  for (const field of ["recipientName", "recipientPhone", "province", "city", "addressLine", "postalCode"]) {
    if (typeof address[field] !== "string" || !address[field].trim()) throw createPaymentError(400, "اطلاعات نشانی ارسال کامل نیست.");
  }

  let productsTotal = 0n;
  const items = cart.items.map((item) => {
    const product = item.product;
    const quantity = Number(item.quantity);
    if (!product || !Number.isSafeInteger(quantity) || quantity < 1) throw createPaymentError(400, "اطلاعات یکی از اقلام سبد خرید معتبر نیست.");
    const unitPrice = BigInt(product.discountedPrice ?? product.price);
    if (unitPrice <= 0n) throw createPaymentError(400, "قیمت یکی از محصولات معتبر نیست.");
    const subtotal = unitPrice * BigInt(quantity);
    productsTotal += subtotal;
    return {
      productId: product.id,
      productCode: product.productCode,
      title: product.title,
      color: item.color || "",
      quantity,
      unitPriceToman: unitPrice.toString(),
      subtotalToman: subtotal.toString(),
    };
  });

  items.sort((a, b) => a.productId - b.productId || a.color.localeCompare(b.color));
  const shippingCost = BigInt(shippingMethod.price);
  if (shippingCost < 0n) throw createPaymentError(400, "هزینه ارسال معتبر نیست.");
  const totalAmount = productsTotal + shippingCost;
  const totalAmountNumber = Number(totalAmount);
  if (!Number.isSafeInteger(totalAmountNumber) || totalAmountNumber <= 0 || totalAmount > BigInt(MAX_ORDER_AMOUNT_TOMAN)) {
    throw createPaymentError(400, "مبلغ سفارش برای پرداخت آنلاین معتبر نیست.");
  }
  const amountRial = toSafeRialAmount(totalAmountNumber);
  if (amountRial === null) throw createPaymentError(400, "مبلغ سفارش برای پرداخت آنلاین معتبر نیست.");

  return {
    amountRial,
    snapshot: {
      version: 1,
      userId,
      address: {
        recipientName: address.recipientName, recipientPhone: address.recipientPhone,
        province: address.province, city: address.city, addressLine: address.addressLine,
        postalCode: address.postalCode, plateNumber: address.plateNumber || "", unitNumber: address.unitNumber || "",
      },
      shipping: { id: shippingMethod.id, name: shippingMethod.name, costToman: shippingCost.toString() },
      items,
      productsTotalToman: productsTotal.toString(),
      totalAmountToman: totalAmount.toString(),
    },
  };
};

const startPayUrl = (authority, environment) => {
  const base = environment === "SANDBOX" ? "https://sandbox.zarinpal.com/pg/StartPay" : "https://www.zarinpal.com/pg/StartPay";
  return base + "/" + encodeURIComponent(authority);
};

const buildCheckoutSnapshotFromDatabase = async (userId, shippingMethodId) =>
  prisma.$transaction((tx) => buildCheckoutSnapshot(tx, userId, shippingMethodId));

const createCheckoutAttempt = async ({ userId, shippingMethodId, merchantId, environment, idempotencyKey }) => {
  try {
    return await runSerializableTransaction(prisma, async (tx) => {
      const lockedUsers = await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      if (!lockedUsers?.length) throw createPaymentError(404, "کاربر پیدا نشد.");

      const existing = await tx.checkoutPaymentAttempt.findUnique({
        where: { idempotencyKey },
        include: { payment: { select: { orderId: true } } },
      });
      if (existing) {
        if (["PAID", "NEEDS_REVIEW"].includes(existing.status)) return { attempt: existing, replayed: true };
        const { snapshot } = await buildCheckoutSnapshot(tx, userId, shippingMethodId);
        const fingerprint = createPaymentRequestFingerprint({ userId, provider: "ZARINPAL", checkoutSnapshot: snapshot });
        if (existing.requestFingerprint !== fingerprint) throw createPaymentError(409, "سبد خرید، نشانی یا روش ارسال پس از شروع پرداخت تغییر کرده است؛ پرداخت تازه‌ای آغاز کنید.");
        return { attempt: existing, replayed: true };
      }

      const { amountRial, snapshot } = await buildCheckoutSnapshot(tx, userId, shippingMethodId);
      const requestFingerprint = createPaymentRequestFingerprint({ userId, provider: "ZARINPAL", checkoutSnapshot: snapshot });
      const activeAttempt = await tx.checkoutPaymentAttempt.findFirst({
        where: {
          userId,
          OR: [
            { status: { in: ["CREATED", "REQUESTING", "REQUESTED", "NEEDS_REVIEW"] } },
            { provider: "BANK_TRANSFER", status: "FAILED", bankTransferSubmission: { is: { status: "REJECTED" } } },
          ],
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, provider: true },
      });
      if (activeAttempt?.status === "NEEDS_REVIEW") {
        throw createPaymentError(409, "پرداخت قبلی تأیید شده اما ثبت سفارش نیازمند بررسی مدیریت است؛ تا تعیین‌تکلیف وجه، پرداخت تازه‌ای آغاز نکنید.");
      }
      if (activeAttempt?.status === "FAILED") {
        throw createPaymentError(409, "رسید کارت‌به‌کارت قبلی رد شده است؛ همان تلاش را اصلاح و دوباره ارسال کنید.");
      }
      if (activeAttempt) {
        throw createPaymentError(409, "یک تلاش پرداخت قبلی هنوز تعیین‌تکلیف نشده است؛ ابتدا وضعیت آن را بررسی کنید.");
      }
      const legacyPayment = await tx.payment.findFirst({
        where: {
          provider: { in: ["ZARINPAL", "BANK_TRANSFER"] },
          status: { in: ["CREATED", "REQUESTING", "REQUESTED", "UNDER_REVIEW", "REJECTED"] },
          order: { userId, status: "PENDING", archivedAt: null, deletedAt: null },
        },
        select: { id: true },
      });
      if (legacyPayment) {
        throw createPaymentError(409, "برای این حساب یک پرداخت قدیمیِ تعیین‌تکلیف‌نشده وجود دارد؛ ابتدا آن را بررسی کنید.");
      }

      const attempt = await tx.checkoutPaymentAttempt.create({
        data: {
          userId, provider: "ZARINPAL", status: "CREATED", amountRial,
          idempotencyKey, requestFingerprint,
          checkoutSnapshotEncrypted: encryptPaymentSecret(JSON.stringify(snapshot)),
          merchantIdSnapshotEncrypted: encryptPaymentSecret(merchantId),
          providerEnvironment: environment,
        },
        include: { payment: { select: { orderId: true } } },
      });
      return { attempt, replayed: false };
    }, { maxAttempts: 5, baseDelayMs: 40 });
  } catch (error) {
    if (error?.code === "P2002") {
      const existing = await prisma.checkoutPaymentAttempt.findUnique({
        where: { idempotencyKey },
        include: { payment: { select: { orderId: true } } },
      });
      if (existing) {
        if (["PAID", "NEEDS_REVIEW"].includes(existing.status)) return { attempt: existing, replayed: true };
        const { snapshot } = await buildCheckoutSnapshotFromDatabase(userId, shippingMethodId);
        const fingerprint = createPaymentRequestFingerprint({ userId, provider: "ZARINPAL", checkoutSnapshot: snapshot });
        if (existing.requestFingerprint !== fingerprint) throw createPaymentError(409, "شناسه درخواست پرداخت قبلاً برای اطلاعات دیگری استفاده شده است.");
        return { attempt: existing, replayed: true };
      }
    }
    throw error;
  }
};

export const startCustomerPayment = async (userId, shippingMethodId, rawIdempotencyKey) => {
  const numericUserId = validateUserId(userId);
  const numericShippingMethodId = validateShippingMethodId(shippingMethodId);
  const idempotencyKey = validatePaymentIdempotencyKey(rawIdempotencyKey);
  const { merchantId, callbackUrl, environment, sandbox } = await getRuntimePaymentSettings();

  const { attempt, replayed } = await createCheckoutAttempt({
    userId: numericUserId, shippingMethodId: numericShippingMethodId,
    merchantId, environment, idempotencyKey,
  });

  if (replayed) {
    if (attempt.status === "PAID") return { checkoutAttemptId: attempt.id, orderId: attempt.payment?.orderId ?? null, status: "PAID" };
    if (attempt.status === "NEEDS_REVIEW") return { checkoutAttemptId: attempt.id, orderId: null, status: "NEEDS_REVIEW" };
    if (["FAILED", "CANCELLED"].includes(attempt.status)) {
      return { checkoutAttemptId: attempt.id, orderId: null, status: attempt.status };
    }
    if (attempt.status === "REQUESTED" && attempt.authority) {
      return { checkoutAttemptId: attempt.id, orderId: null, paymentUrl: startPayUrl(attempt.authority, attempt.providerEnvironment), status: "REQUESTED" };
    }
    throw createPaymentError(409, "این درخواست پرداخت قبلاً آغاز شده اما نتیجه آن قطعی نیست؛ وضعیت را بررسی کنید و پرداخت تازه‌ای نسازید.");
  }

  const started = await prisma.$transaction(async (tx) => {
    const updated = await tx.checkoutPaymentAttempt.updateMany({
      where: { id: attempt.id, status: "CREATED" }, data: { status: "REQUESTING" },
    });
    if (updated.count === 1) {
      await enqueueAdminNotification(tx, {
        eventKey: "CHECKOUT_PAYMENT_REQUESTING:" + attempt.id,
        type: "PAYMENT_ATTENTION", title: "شروع درخواست پرداخت سبد خرید",
        message: "درخواست پرداخت سبد خرید با شناسه داخلی " + attempt.id + " در حال ارسال به زرین‌پال است.",
        href: "/admin/payment-reconciliation",
      });
    }
    return updated;
  });
  if (started.count !== 1) throw createPaymentError(409, "وضعیت درخواست پرداخت تغییر کرده است؛ دوباره پرداخت را آغاز نکنید.");

  try {
    const snapshot = JSON.parse(decryptPaymentSecret(attempt.checkoutSnapshotEncrypted));
    const result = await requestZarinpalPayment({
      merchantId, amountRial: attempt.amountRial, callbackUrl,
      description: "پرداخت سبد خرید Persoona",
      metadata: { mobile: snapshot.address?.recipientPhone },
      sandbox,
    });
    const authority = result.authority.trim();
    const saved = await prisma.$transaction(async (tx) => {
      const updated = await tx.checkoutPaymentAttempt.updateMany({
        where: { id: attempt.id, status: "REQUESTING", authority: null },
        data: { authority, status: "REQUESTED" },
      });
      if (updated.count === 1) {
        await enqueueAdminNotification(tx, {
          eventKey: "CHECKOUT_PAYMENT_REQUESTED:" + attempt.id,
          type: "PAYMENT_ATTENTION", title: "درخواست پرداخت به زرین‌پال ارسال شد",
          message: "درخواست پرداخت سبد خرید با شناسه داخلی " + attempt.id + " به درگاه ارسال شد.",
          href: "/admin/payment-reconciliation",
        });
      }
      return updated;
    });
    if (saved.count !== 1) throw new Error("ذخیره شناسه درخواست درگاه انجام نشد.");
    return { checkoutAttemptId: attempt.id, orderId: null, paymentUrl: result.paymentUrl, status: "REQUESTED" };
  } catch (error) {
    console.error("ZARINPAL_CHECKOUT_REQUEST_REQUIRES_RECONCILIATION", {
      checkoutAttemptId: attempt.id, errorType: error?.name || "Error",
    });
    await enqueueAdminNotificationSafely({
      eventKey: "CHECKOUT_PAYMENT_REQUEST_UNCERTAIN:" + attempt.id,
      type: "PAYMENT_ATTENTION", title: "وضعیت شروع پرداخت نامشخص است",
      message: "درخواست پرداخت سبد خرید با شناسه داخلی " + attempt.id + " نیازمند بررسی وضعیت درگاه است. هنوز سفارش یا رزروی برای این پرداخت ساخته نشده است.",
      href: "/admin/payment-reconciliation",
    });
    throw createPaymentError(503, "نتیجه شروع پرداخت مشخص نیست؛ برای جلوگیری از پرداخت تکراری، وضعیت تراکنش باید بررسی شود.");
  }
};
