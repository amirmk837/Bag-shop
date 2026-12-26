import prisma from "../config/prisma.js";
import { reserveStock } from "./stock.service.js";
import { runSerializableTransaction } from "../utils/serializableTransaction.js";
import { notifyAdminsSafely } from "./adminNotification.service.js";

// =========================================
// CONSTANTS & HELPERS
// =========================================

const MAX_DATABASE_INT = 2147483647;

const getEffectivePrice = (product) => Number(product.discountedPrice ?? product.price);

const createOrderError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const parsePositiveInt = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

const validateAmount = (amount) =>
  Number.isSafeInteger(amount) && amount > 0;

const orderSelect = {
  id: true,
  status: true,
  totalAmount: true,
  shippingCost: true,
  shippingMethod: true,
  trackingCode: true,
  shippingOption: { select: { trackingUrl: true } },
  shippedAt: true,
  deliveredAt: true,
  createdAt: true,
  updatedAt: true,
  items: {
    orderBy: { id: "asc" },
    select: {
      id: true,
      productId: true,
      productCode: true,
      title: true,
      color: true,
      unitPrice: true,
      quantity: true,
      subtotal: true,
    },
  },
};

// =========================================
// CREATE ORDER INSIDE AN EXISTING TRANSACTION
// =========================================

export const createCustomerOrderInTransaction = async (
  tx,
  userId,
  shippingMethodId,
  maxTotalAmount = Number.MAX_SAFE_INTEGER,
) => {
  const numericUserId = parsePositiveInt(userId);
  const numericShippingMethodId = parsePositiveInt(shippingMethodId);

  if (!numericUserId || !numericShippingMethodId) {
    throw createOrderError(400, "اطلاعات سفارش معتبر نیست.");
  }

  if (!Number.isSafeInteger(maxTotalAmount) || maxTotalAmount <= 0) {
    throw createOrderError(400, "سقف مبلغ سفارش معتبر نیست.");
  }

  const address = await tx.userAddress.findUnique({
    where: { userId: numericUserId },
  });

  if (!address) {
    throw createOrderError(400, "ابتدا آدرس ارسال خود را ذخیره کنید.");
  }

  const shippingMethod = await tx.shippingMethod.findFirst({
    where: {
      id: numericShippingMethodId,
      isActive: true,
    },
  });

  if (!shippingMethod) {
    throw createOrderError(400, "روش ارسال معتبر یا فعال نیست.");
  }

  const cart = await tx.cart.findUnique({
    where: { userId: numericUserId },
    select: {
      id: true,
      items: {
        select: {
          productId: true,
          quantity: true,
          color: true,
          product: {
            select: {
              id: true,
              productCode: true,
              title: true,
              price: true,
              discountedPrice: true,
            },
          },
        },
      },
    },
  });

  if (!cart || cart.items.length === 0) {
    throw createOrderError(400, "سبد خرید شما خالی است.");
  }

  let productsTotal = 0;

  const items = cart.items.map((item) => {
    const product = item.product;

    if (
      !product ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      !Number.isSafeInteger(getEffectivePrice(product)) ||
      getEffectivePrice(product) < 1
    ) {
      throw createOrderError(400, "اطلاعات یکی از اقلام سفارش معتبر نیست.");
    }

    const unitPrice = getEffectivePrice(product);
    const subtotal = unitPrice * item.quantity;
    productsTotal += subtotal;

    if (!validateAmount(subtotal) || !validateAmount(productsTotal)) {
      throw createOrderError(400, "مبلغ سفارش بیش از حد مجاز است.");
    }

    return {
      productId: product.id,
      productCode: product.productCode,
      title: product.title,
      color: item.color || "",
      unitPrice,
      quantity: item.quantity,
      subtotal,
    };
  });

  const shippingCost = shippingMethod.price;
  const totalAmount = productsTotal + shippingCost;

  if (
    !Number.isSafeInteger(shippingCost) ||
    shippingCost < 0 ||
    !validateAmount(totalAmount)
  ) {
    throw createOrderError(400, "مبلغ نهایی سفارش معتبر نیست.");
  }

  // کنترل سقف پرداخت قبل از رزرو موجودی
  if (totalAmount > maxTotalAmount) {
    throw createOrderError(
      400,
      "مبلغ سفارش از سقف مجاز پرداخت آنلاین بیشتر است.",
    );
  }

  for (const item of items) {
    await reserveStock(tx, {
      productId: item.productId,
      color: item.color,
      quantity: item.quantity,
      title: item.title,
    });
  }

  const order = await tx.order.create({
    data: {
      userId: numericUserId,
      status: "PENDING",
      totalAmount: BigInt(totalAmount),
      shippingCost: BigInt(shippingCost),
      shippingMethod: shippingMethod.name,
      shippingMethodId: shippingMethod.id,
      shippingRecipientName: address.recipientName,
      shippingRecipientPhone: address.recipientPhone,
      shippingProvince: address.province,
      shippingCity: address.city,
      shippingAddressLine: address.addressLine,
      shippingPostalCode: address.postalCode,
      shippingPlateNumber: address.plateNumber,
      shippingUnitNumber: address.unitNumber,
      items: {
        create: items.map((item) => ({
          product: { connect: { id: item.productId } },
          productCode: item.productCode,
          title: item.title,
          color: item.color,
          unitPrice: BigInt(item.unitPrice),
          quantity: item.quantity,
          subtotal: BigInt(item.subtotal),
        })),
      },
    },
    select: orderSelect,
  });

  await tx.cartItem.deleteMany({
    where: { cartId: cart.id },
  });

  return order;
};

// =========================================
// CREATE CUSTOMER ORDER
// =========================================

export const createCustomerOrder = async (
  userId,
  shippingMethodId,
  maxTotalAmount = Number.MAX_SAFE_INTEGER,
) => {
  const numericUserId = parsePositiveInt(userId);
  const numericShippingMethodId = parsePositiveInt(shippingMethodId);

  if (!numericUserId || !numericShippingMethodId) {
    throw createOrderError(400, "اطلاعات سفارش معتبر نیست.");
  }

  const order = await runSerializableTransaction(
    prisma,
    (tx) => createCustomerOrderInTransaction(
      tx,
      numericUserId,
      numericShippingMethodId,
      maxTotalAmount,
    ),
    {
      maxAttempts: 10,
      baseDelayMs: 40,
      onRetry: ({ attempt, nextAttempt, maxAttempts, delayMs, error }) => {
        const conflictCode = error?.code || error?.cause?.code || "adapter_conflict";
        console.warn("[DB_TX_RETRY]", JSON.stringify({
          operation: "customer_checkout",
          attempt,
          nextAttempt,
          maxAttempts,
          delayMs,
          conflictCode,
        }));
      },
    },
  );

  await notifyAdminsSafely({
    eventKey: "ORDER_CREATED:" + order.id,
    type: "ORDER",
    title: "سفارش جدید ثبت شد",
    message: "سفارش شماره " + order.id + " با مبلغ " + Number(order.totalAmount).toLocaleString("fa-IR") + " تومان ثبت شد.",
    href: "/admin/orders",
    orderId: order.id,
  });

  return order;
};

// =========================================
// GET CUSTOMER ORDERS
// =========================================

export const getCustomerOrders = async (userId) => {
  const numericUserId = parsePositiveInt(userId);

  if (!numericUserId) {
    throw createOrderError(400, "شناسه مشتری معتبر نیست.");
  }

  return prisma.order.findMany({
    where: { userId: numericUserId, archivedAt: null, deletedAt: null },
    select: {
      ...orderSelect,
      payments: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true,
          provider: true,
          status: true,
          bankTransferAccountId: true,
          bankTransferBankNameSnapshot: true,
          bankTransferAccountHolderSnapshot: true,
          bankTransferCardNumberSnapshot: true,
          refId: true,
          verifiedAt: true,
          bankTransferSubmission: {
            select: { status: true, rejectionReason: true, createdAt: true, reviewedAt: true },
          },
        },
      },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
};

// =========================================
// LEGACY PAYMENT STATUS EXPORT
// =========================================

export const getCustomerOrderPaymentStatus = async (userId, orderId) => {
  const numericUserId = parsePositiveInt(userId);
  const numericOrderId = parsePositiveInt(orderId);

  if (!numericUserId) {
    throw createOrderError(401, "احراز هویت مشتری معتبر نیست.");
  }

  if (!numericOrderId) {
    throw createOrderError(400, "شماره سفارش معتبر نیست.");
  }

  const order = await prisma.order.findFirst({
    where: {
      id: numericOrderId,
      userId: numericUserId,
      deletedAt: null,
    },
    select: {
      id: true,
      status: true,
      totalAmount: true,
      payments: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          status: true,
          refId: true,
          verifiedAt: true,
          amountRial: true,
        },
      },
    },
  });

  if (!order) {
    throw createOrderError(404, "سفارش پیدا نشد.");
  }

  const payment = order.payments[0] ?? null;

  return {
    orderId: order.id,
    orderStatus: order.status,
    totalAmount: order.totalAmount,
    paymentStatus: payment?.status ?? null,
    amountRial: payment?.amountRial ?? null,
    refId: payment?.refId ?? null,
    verifiedAt: payment?.verifiedAt ?? null,
  };
};

// =========================================
// LEGACY SHIPPING TEST ENDPOINT
// =========================================

export const createShippingTestOrder = async () => {
  if (process.env.NODE_ENV !== "development") {
    throw createOrderError(404, "این قابلیت فقط در محیط توسعه فعال است.");
  }

  throw createOrderError(
    400,
    "برای تست ارسال، از مسیر سفارش آزمایشی محصول‌دار استفاده کنید.",
  );
};

// =========================================
// PRODUCT SHIPPING TEST ORDER
// =========================================

export const createProductShippingTestOrder = async (
  userId,
  shippingMethodId,
) => {
  if (process.env.NODE_ENV !== "development") {
    throw createOrderError(404, "این قابلیت فقط در محیط توسعه فعال است.");
  }

  const numericUserId = parsePositiveInt(userId);
  const numericShippingMethodId = parsePositiveInt(shippingMethodId);

  if (!numericUserId || !numericShippingMethodId) {
    throw createOrderError(400, "اطلاعات سفارش آزمایشی معتبر نیست.");
  }

  return runSerializableTransaction(prisma, async (tx) => {
          const address = await tx.userAddress.findUnique({
            where: { userId: numericUserId },
          });

          if (!address) {
            throw createOrderError(400, "ابتدا آدرس ارسال خود را ذخیره کنید.");
          }

          const shippingMethod = await tx.shippingMethod.findFirst({
            where: {
              id: numericShippingMethodId,
              isActive: true,
            },
          });

          if (!shippingMethod) {
            throw createOrderError(400, "روش ارسال معتبر یا فعال نیست.");
          }

          const cart = await tx.cart.findUnique({
            where: { userId: numericUserId },
            select: {
              id: true,
              items: {
                select: {
                  productId: true,
                  quantity: true,
                  color: true,
                  product: {
                    select: {
                      id: true,
                      productCode: true,
                      title: true,
                      price: true,
                      discountedPrice: true,
                    },
                  },
                },
              },
            },
          });

          if (!cart || cart.items.length === 0) {
            throw createOrderError(400, "سبد خرید شما خالی است.");
          }

          let productsTotal = 0;

          const items = cart.items.map((item) => {
            const product = item.product;

            if (
              !product ||
              !Number.isSafeInteger(item.quantity) ||
              item.quantity < 1 ||
              !Number.isSafeInteger(getEffectivePrice(product)) ||
              getEffectivePrice(product) < 1
            ) {
              throw createOrderError(
                400,
                "اطلاعات یکی از اقلام سفارش معتبر نیست.",
              );
            }

            const unitPrice = getEffectivePrice(product);
            const subtotal = unitPrice * item.quantity;
            productsTotal += subtotal;

            if (!validateAmount(subtotal) || !validateAmount(productsTotal)) {
              throw createOrderError(400, "مبلغ سفارش بیش از حد مجاز است.");
            }

            return {
              productId: product.id,
              productCode: product.productCode,
              title: product.title,
              color: item.color || "",
              unitPrice,
              quantity: item.quantity,
              subtotal,
            };
          });

          const shippingCost = shippingMethod.price;
          const totalAmount = productsTotal + shippingCost;

          if (
            !Number.isSafeInteger(shippingCost) ||
            shippingCost < 0 ||
            !validateAmount(totalAmount) ||
            totalAmount > Math.floor(MAX_DATABASE_INT / 10)
          ) {
            throw createOrderError(400, "مبلغ نهایی سفارش معتبر نیست.");
          }

          for (const item of items) {
            await reserveStock(tx, {
              productId: item.productId,
              color: item.color,
              quantity: item.quantity,
              title: item.title,
            });
          }

          const order = await tx.order.create({
            data: {
              userId: numericUserId,
              status: "PROCESSING",
              totalAmount: BigInt(totalAmount),
              shippingCost: BigInt(shippingCost),
              shippingMethod: shippingMethod.name,
              shippingMethodId: shippingMethod.id,
              shippingRecipientName: address.recipientName,
              shippingRecipientPhone: address.recipientPhone,
              shippingProvince: address.province,
              shippingCity: address.city,
              shippingAddressLine: address.addressLine,
              shippingPostalCode: address.postalCode,
              shippingPlateNumber: address.plateNumber,
              shippingUnitNumber: address.unitNumber,
              items: {
                create: items.map((item) => ({
                  product: { connect: { id: item.productId } },
                  productCode: item.productCode,
                  title: item.title,
                  color: item.color,
                  unitPrice: BigInt(item.unitPrice),
                  quantity: item.quantity,
                  subtotal: BigInt(item.subtotal),
                })),
              },
            },
            select: orderSelect,
          });

          await tx.cartItem.deleteMany({
            where: { cartId: cart.id },
          });

          return order;
  }, { maxAttempts: 5 });
};
