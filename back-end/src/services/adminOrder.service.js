import prisma from "../config/prisma.js";
import { reserveStock, releaseStock } from "./stock.service.js";
import { isAllowedOrderTransition, normalizeRequiredReason } from "./orderLifecycle.rules.js";
import { runSerializableTransaction } from "../utils/serializableTransaction.js";
import { enqueueAdminNotification } from "./adminNotification.service.js";

// =========================================
// CONSTANTS
// =========================================

const VALID_STATUSES = [
  "PENDING",
  "PAID",
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
];

const createOrderError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const parsePositiveInt = (
  value,
  fallback = undefined,
  max = Number.MAX_SAFE_INTEGER,
) => {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    return fallback;
  }

  return Math.min(number, max);
};

// =========================================
// COMMON ORDER DATA
// =========================================

const orderInclude = {
  payments: {
    where: { provider: "BANK_TRANSFER" },
    select: { id: true, provider: true, status: true },
  },
  user: {
    select: {
      id: true,
      username: true,
      phone: true,
    },
  },
  items: {
    orderBy: {
      id: "asc",
    },
    select: {
      id: true,
      productId: true,
      productCode: true,
      title: true,
      color: true,
      unitPrice: true,
      quantity: true,
      subtotal: true,
      inventoryReturnStatus: true,
      inventoryReturnedAt: true,
      inventoryReturnedById: true,
      inventoryReturnReceived: true,
      inventoryReturnSaleable: true,
      inventoryReturnIssues: {
        orderBy: { createdAt: "desc" },
        select: { id: true, reason: true, status: true, resolutionNote: true, createdAt: true, resolvedAt: true },
      },
    },
  },
};

// =========================================
// GET ADMIN ORDERS
// =========================================

export const getAdminOrders = async ({
  page = 1,
  pageSize = 10,
  status = "all",
  search = "",
  from,
  to,
  period = "all",
  sortBy = "createdAt",
  sortOrder = "desc",
  archiveMode = "active",
  trashMode = "active",
} = {}) => {
  const currentPage = parsePositiveInt(page, 1, 100000);
  const currentPageSize = parsePositiveInt(pageSize, 10, 10);

  const where = {};
  if (!["active", "archived", "all"].includes(archiveMode)) {
    throw createOrderError(400, "فیلتر آرشیو سفارش‌ها معتبر نیست.");
  }
  if (trashMode !== "trash" && archiveMode === "active") where.archivedAt = null;
  if (trashMode !== "trash" && archiveMode === "archived") where.archivedAt = { not: null };
  if (!["active", "trash", "all"].includes(trashMode)) throw createOrderError(400, "فیلتر موارد حذف‌شده معتبر نیست.");
  if (trashMode === "active") where.deletedAt = null;
  if (trashMode === "trash") where.deletedAt = { not: null };

  const now = new Date();
  let rangeStart = null;
  let rangeEnd = null;

  if (from || to) {
    rangeStart = new Date(from);
    rangeEnd = new Date(to);
    if (!from || !to || Number.isNaN(rangeStart.getTime()) ||
        Number.isNaN(rangeEnd.getTime()) || rangeStart >= rangeEnd ||
        rangeEnd > new Date(now.getTime() + 40 * 86400000)) {
      throw createOrderError(400, "بازه زمانی سفارش‌ها معتبر نیست.");
    }
  } else if (["month", "3months", "12months"].includes(period)) {
    const months = period === "month" ? 1 : period === "3months" ? 3 : 12;
    rangeStart = new Date(now);
    rangeStart.setUTCMonth(rangeStart.getUTCMonth() - months);
    rangeEnd = now;
  } else if (period !== "all") {
    throw createOrderError(400, "فیلتر زمانی انتخاب‌شده معتبر نیست.");
  }

  if (rangeStart && rangeEnd) where.createdAt = { gte: rangeStart, lt: rangeEnd };

  if (status && status !== "all") {
    if (!VALID_STATUSES.includes(status)) {
      throw createOrderError(400, "وضعیت انتخاب‌شده معتبر نیست.");
    }

    where.status = status;
  }

  const query = String(search || "").trim();

  if (query) {
    const conditions = [
      {
        user: {
          username: {
            contains: query,
            mode: "insensitive",
          },
        },
      },
      {
        user: {
          phone: {
            contains: query,
          },
        },
      },
    ];

    const numericId = Number(query);

    if (Number.isSafeInteger(numericId) && numericId > 0) {
      conditions.push({ id: numericId });
    }

    where.AND = [{ OR: conditions }];
  }

  const safeSortBy = ["createdAt", "totalAmount", "itemQuantity"].includes(sortBy)
    ? sortBy
    : "createdAt";
  const safeSortOrder = sortOrder === "asc" ? "ASC" : "DESC";

  // مرتب‌سازی و صفحه‌بندی شناسه‌ها در دیتابیس؛ جزئیات فقط برای همین صفحه خوانده می‌شود.
  const sqlConditions = ["1 = 1"];
  const sqlParams = [];
  if (trashMode !== "trash" && archiveMode === "active") sqlConditions.push('o."archivedAt" IS NULL');
  if (trashMode !== "trash" && archiveMode === "archived") sqlConditions.push('o."archivedAt" IS NOT NULL');
  if (trashMode === "active") sqlConditions.push('o."deletedAt" IS NULL');
  if (trashMode === "trash") sqlConditions.push('o."deletedAt" IS NOT NULL');

  if (rangeStart && rangeEnd) {
    sqlParams.push(rangeStart, rangeEnd);
    sqlConditions.push(`o."createdAt" >= $1 AND o."createdAt" < $2`);
  }

  if (status && status !== "all") {
    sqlParams.push(status);
    sqlConditions.push(`o."status" = $${sqlParams.length}`);
  }

  if (query) {
    sqlParams.push(`%${query}%`);
    const searchIndex = sqlParams.length;
    const searchConditions = [
      `u."username" ILIKE $${searchIndex}`,
      `COALESCE(u."phone", '') ILIKE $${searchIndex}`,
    ];

    const numericId = Number(query);
    if (Number.isSafeInteger(numericId) && numericId > 0) {
      sqlParams.push(numericId);
      searchConditions.push(`o."id" = $${sqlParams.length}`);
    }

    sqlConditions.push(`(${searchConditions.join(" OR ")})`);
  }

  const orderExpression = {
    createdAt: `o."createdAt"`,
    totalAmount: `o."totalAmount"`,
    itemQuantity: `SUM(COALESCE(oi."quantity", 0))`,
  }[safeSortBy];

  const limitIndex = sqlParams.length + 1;
  const offsetIndex = sqlParams.length + 2;
  const orderIdsQuery = `
    SELECT o."id"
    FROM "Order" o
    LEFT JOIN "User" u ON u."id" = o."userId"
    LEFT JOIN "OrderItem" oi ON oi."orderId" = o."id"
    WHERE ${sqlConditions.join(" AND ")}
    GROUP BY o."id", o."totalAmount", o."createdAt"
    ORDER BY ${orderExpression} ${safeSortOrder},
             o."createdAt" DESC,
             o."id" DESC
    LIMIT $${limitIndex}
    OFFSET $${offsetIndex}
  `;

  const [total, orderRows] = await Promise.all([
    prisma.order.count({ where }),
    prisma.$queryRawUnsafe(
      orderIdsQuery,
      ...sqlParams,
      currentPageSize,
      (currentPage - 1) * currentPageSize,
    ),
  ]);

  const orderIds = orderRows.map((row) => Number(row.id));
  const fetchedOrders = orderIds.length
    ? await prisma.order.findMany({
        where: { id: { in: orderIds } },
        include: orderInclude,
      })
    : [];
  const orderById = new Map(fetchedOrders.map((order) => [order.id, order]));
  const orders = orderIds.map((id) => orderById.get(id)).filter(Boolean);

  return {
    items: orders,
    pagination: {
      page: currentPage,
      pageSize: currentPageSize,
      total,
      totalPages: Math.ceil(total / currentPageSize),
    },
    sort: {
      sortBy: safeSortBy,
      sortOrder: safeSortOrder.toLowerCase(),
    },
  };
};

// =========================================
// GET ADMIN ORDER DETAIL
// =========================================

export const getAdminOrderDetail = async (orderId) => {
  const id = Number(orderId);

  if (!Number.isSafeInteger(id) || id < 1) {
    throw createOrderError(400, "شماره سفارش معتبر نیست.");
  }

  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      ...orderInclude,
      payments: {
        where: { provider: "BANK_TRANSFER" },
        select: { id: true, provider: true, status: true },
      },
    },
  });

  if (!order) {
    throw createOrderError(404, "سفارش پیدا نشد.");
  }

  return order;
};

// =========================================
// LIST UNRESOLVED PAYMENT TRANSACTIONS
// =========================================

export const getPaymentReconciliationQueue = async ({ page = 1, pageSize = 20 } = {}) => {
  const currentPage = parsePositiveInt(page, 1, 100000);
  const currentPageSize = parsePositiveInt(pageSize, 20, 100);
  const paymentWhere = {
    provider: "ZARINPAL",
    status: { in: ["CREATED", "REQUESTING", "REQUESTED", "FAILED"] },
    order: { status: "PENDING" },
  };
  const checkoutWhere = {
    OR: [
      {
        provider: "ZARINPAL",
        status: { in: ["CREATED", "REQUESTING", "REQUESTED", "FAILED", "NEEDS_REVIEW"] },
      },
      { provider: "BANK_TRANSFER", status: "NEEDS_REVIEW" },
    ],
  };
  const take = currentPage * currentPageSize;

  const [paymentTotal, payments, checkoutTotal, checkoutAttempts] = await prisma.$transaction([
    prisma.payment.count({ where: paymentWhere }),
    prisma.payment.findMany({
      where: paymentWhere,
      select: {
        id: true, orderId: true, provider: true, status: true, amountRial: true,
        authority: true, refId: true, verifiedAt: true, createdAt: true, updatedAt: true,
        order: {
          select: {
            id: true, status: true, totalAmount: true, createdAt: true,
            user: { select: { id: true, username: true, phone: true } },
          },
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take,
    }),
    prisma.checkoutPaymentAttempt.count({ where: checkoutWhere }),
    prisma.checkoutPaymentAttempt.findMany({
      where: checkoutWhere,
      select: {
        id: true, userId: true, provider: true, status: true, amountRial: true,
        authority: true, refId: true, verifiedAt: true, createdAt: true, updatedAt: true,
        user: { select: { id: true, username: true, phone: true } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take,
    }),
  ]);

  const legacyItems = payments.map((payment) => {
    const { authority, ...safePayment } = payment;
    const ageMinutes = Math.max(0, Math.floor((Date.now() - payment.createdAt.getTime()) / 60000));
    const isOldEnough = ageMinutes >= 15;
    return {
      ...safePayment,
      kind: "ORDER_PAYMENT",
      ageMinutes,
      requiresManualReview: (payment.status === "REQUESTING" && ageMinutes >= 2) || payment.status === "FAILED",
      canVerify: payment.status === "REQUESTED" && Boolean(authority),
      safeNextStep: payment.status === "REQUESTING"
        ? "CONTACT_GATEWAY_SUPPORT_BEFORE_ANY_RETRY_OR_STOCK_RELEASE"
        : payment.status === "REQUESTED"
          ? "VERIFY_WITH_GATEWAY"
          : payment.status === "FAILED"
            ? "ADMIN_REVIEW_AND_CANCEL_ORDER_SEPARATELY"
            : "EXPIRE_ONLY_IF_CONFIRMED_UNSENT",
      reconciliationHint: payment.status === "CREATED"
        ? "NOT_SENT_TO_GATEWAY_YET"
        : payment.status === "REQUESTING"
          ? "REQUEST_RESULT_UNKNOWN_NO_AUTHORITY_SAVED"
          : payment.status === "REQUESTED"
            ? "AWAITING_CALLBACK_OR_VERIFICATION"
            : "PROVIDER_CONFIRMED_UNPAID_STOCK_HELD_FOR_MANUAL_ORDER_CANCELLATION",
      hasAuthority: Boolean(authority),
      canCancelOrder: payment.status === "FAILED",
      canExpireUnsent: payment.status === "CREATED" && !authority && isOldEnough,
    };
  });

  const checkoutItems = checkoutAttempts.map((attempt) => {
    const ageMinutes = Math.max(0, Math.floor((Date.now() - attempt.createdAt.getTime()) / 60000));
    return {
      id: "checkout-attempt-" + attempt.id,
      checkoutAttemptId: attempt.id,
      kind: "CHECKOUT_ATTEMPT",
      orderId: null,
      provider: attempt.provider,
      status: attempt.status,
      amountRial: attempt.amountRial,
      refId: attempt.refId,
      verifiedAt: attempt.verifiedAt,
      createdAt: attempt.createdAt,
      updatedAt: attempt.updatedAt,
      order: { user: attempt.user },
      ageMinutes,
      requiresManualReview: attempt.status === "NEEDS_REVIEW" || attempt.status === "FAILED" ||
        (attempt.status === "REQUESTING" && ageMinutes >= 2),
      hasAuthority: Boolean(attempt.authority),
      canVerify: attempt.status === "REQUESTED" && Boolean(attempt.authority),
      canCancelOrder: false,
      canExpireUnsent: attempt.status === "CREATED" && !attempt.authority && ageMinutes >= 15,
      reconciliationHint: attempt.status === "NEEDS_REVIEW"
        ? attempt.provider === "BANK_TRANSFER"
          ? "APPROVED_BANK_TRANSFER_ORDER_NOT_CREATED_REQUIRES_MANUAL_REFUND"
          : "PROVIDER_VERIFIED_ORDER_NOT_CREATED_STOCK_OR_ORDER_REQUIRES_MANUAL_REVIEW"
        : attempt.status === "REQUESTING"
          ? "CHECKOUT_GATEWAY_REQUEST_RESULT_UNKNOWN_NO_ORDER_OR_STOCK_RESERVATION"
          : attempt.status === "REQUESTED"
            ? "CHECKOUT_AWAITING_PROVIDER_CALLBACK_NO_ORDER_OR_STOCK_RESERVATION"
            : attempt.status === "FAILED"
              ? "CHECKOUT_PROVIDER_CONFIRMED_UNPAID_NO_ORDER_OR_STOCK_CHANGE"
              : "CHECKOUT_PAYMENT_ATTEMPT_CREATED_NO_ORDER_OR_STOCK_RESERVATION",
      safeNextStep: attempt.status === "NEEDS_REVIEW"
        ? "MANUAL_PROVIDER_RECONCILIATION_REQUIRED"
        : attempt.status === "REQUESTING"
          ? "CONTACT_GATEWAY_SUPPORT_BEFORE_ANY_RETRY"
          : "WAIT_FOR_PROVIDER_RESULT",
    };
  });

  const combined = [...legacyItems, ...checkoutItems].sort((a, b) =>
    new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() ||
    String(a.id).localeCompare(String(b.id), "en", { numeric: true })
  );
  const offset = (currentPage - 1) * currentPageSize;

  return {
    items: combined.slice(offset, offset + currentPageSize),
    pagination: {
      page: currentPage,
      pageSize: currentPageSize,
      total: paymentTotal + checkoutTotal,
      totalPages: Math.ceil((paymentTotal + checkoutTotal) / currentPageSize),
    },
  };
};


export const recordManualCheckoutRefund = async (checkoutAttemptId, payload, adminId) => {
  const id = parsePositiveInt(checkoutAttemptId);
  const aid = parsePositiveInt(adminId);
  const refundReference = typeof payload?.refundReference === "string"
    ? payload.refundReference.trim()
    : "";
  const note = typeof payload?.note === "string" ? payload.note.trim() : "";

  if (!id) throw createOrderError(400, "شناسه تلاش پرداخت معتبر نیست.");
  if (!aid) throw createOrderError(401, "شناسه مدیر معتبر نیست.");
  if (refundReference.length < 4 || refundReference.length > 120 || /[\u0000-\u001f\u007f]/.test(refundReference)) {
    throw createOrderError(400, "شناسه مرجع بازپرداخت باید بین ۴ تا ۱۲۰ نویسه معتبر باشد.");
  }
  if (note.length < 5 || note.length > 500) {
    throw createOrderError(400, "شرح تعیین‌تکلیف باید بین ۵ تا ۵۰۰ نویسه باشد.");
  }

  return runSerializableTransaction(prisma, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "CheckoutPaymentAttempt" WHERE "id" = ${id} FOR UPDATE`;
    const attempt = await tx.checkoutPaymentAttempt.findUnique({
      where: { id },
      select: {
        id: true,
        provider: true,
        status: true,
        verifiedAt: true,
        refId: true,
        bankTransferSubmission: {
          select: { status: true, reviewedAt: true, reviewedById: true },
        },
        payment: { select: { id: true, orderId: true } },
      },
    });

    if (!attempt) throw createOrderError(404, "تلاش پرداخت پیدا نشد.");
    if (attempt.status === "REFUNDED") {
      return { status: "already_refunded", checkoutAttemptId: id };
    }
    const providerConfirmed = attempt.provider === "ZARINPAL" && Boolean(attempt.verifiedAt);
    const receiptApproved = attempt.provider === "BANK_TRANSFER" &&
      attempt.bankTransferSubmission?.status === "APPROVED" &&
      Boolean(attempt.bankTransferSubmission.reviewedAt) &&
      Boolean(attempt.bankTransferSubmission.reviewedById);

    if (
      attempt.status !== "NEEDS_REVIEW" ||
      (!providerConfirmed && !receiptApproved) ||
      attempt.payment
    ) {
      throw createOrderError(409, "فقط پرداخت تأییدشده یا رسید کارت‌به‌کارت تأییدشده‌ای که سفارش آن ساخته نشده و در وضعیت بررسی دستی است قابل ثبت به‌عنوان بازپرداخت است.");
    }

    await tx.checkoutPaymentAttempt.update({
      where: { id },
      data: { status: "REFUNDED" },
    });
    await tx.adminAuditLog.create({
      data: {
        adminId: aid,
        action: "PAYMENT_RECONCILIATION",
        targetType: "CHECKOUT_PAYMENT_ATTEMPT",
        targetId: id,
        details: {
          result: "manual_refund_confirmed_by_admin",
          refundReference,
          note,
          provider: attempt.provider,
          gatewayReferenceId: attempt.refId,
          externalRefundPerformedByApplication: false,
        },
      },
    });

    return { status: "refunded", checkoutAttemptId: id, refundReference };
  }, { maxAttempts: 5, baseDelayMs: 40 });
};


export const expireUnsentCheckoutPaymentAttempt = async (checkoutAttemptId, adminId) => {
  const id = parsePositiveInt(checkoutAttemptId);
  const aid = parsePositiveInt(adminId);
  if (!id) throw createOrderError(400, "شناسه تلاش پرداخت معتبر نیست.");
  if (!aid) throw createOrderError(401, "شناسه مدیر معتبر نیست.");

  return runSerializableTransaction(prisma, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "CheckoutPaymentAttempt" WHERE "id" = ${id} FOR UPDATE`;
    const attempt = await tx.checkoutPaymentAttempt.findUnique({
      where: { id },
      select: { id: true, provider: true, status: true, authority: true, createdAt: true, updatedAt: true },
    });
    if (!attempt) throw createOrderError(404, "تلاش پرداخت پیدا نشد.");
    if (attempt.provider !== "ZARINPAL" || attempt.status !== "CREATED" || attempt.authority) {
      throw createOrderError(409, "فقط تلاش پرداخت ایجادشده و بدون شناسه درگاه قابل بستن است.");
    }
    const ageMinutes = Math.floor((Date.now() - attempt.createdAt.getTime()) / 60000);
    if (ageMinutes < 15) {
      throw createOrderError(409, "برای اطمینان از ارسال‌نشدن درخواست، باید حداقل ۱۵ دقیقه از ایجاد تلاش پرداخت گذشته باشد.");
    }

    const updated = await tx.checkoutPaymentAttempt.updateMany({
      where: { id, provider: "ZARINPAL", status: "CREATED", authority: null, updatedAt: attempt.updatedAt },
      data: { status: "CANCELLED" },
    });
    if (updated.count !== 1) throw createOrderError(409, "وضعیت تلاش پرداخت هم‌زمان تغییر کرده است.");

    await tx.adminAuditLog.create({
      data: {
        adminId: aid,
        action: "PAYMENT_EXPIRED_UNSENT",
        targetType: "CHECKOUT_PAYMENT_ATTEMPT",
        targetId: id,
        details: { status: "CANCELLED", gatewayRequestSent: false, stockReserved: false },
      },
    });
    await enqueueAdminNotification(tx, {
      eventKey: "CHECKOUT_PAYMENT_EXPIRED_UNSENT:" + id,
      type: "PAYMENT_ATTENTION",
      title: "تلاش پرداخت ارسال‌نشده بسته شد",
      message: "تلاش پرداخت " + id + " پس از ۱۵ دقیقه و بدون شناسه درگاه بسته شد؛ هیچ سفارش یا رزروی ایجاد نشده بود.",
      href: "/admin/payment-reconciliation",
    });
    return { checkoutAttemptId: id, status: "CANCELLED", ageMinutes };
  }, { maxAttempts: 5 });
};

// =========================================
// FIND PRODUCT FOR ORDER ITEM
// =========================================

const findOrderProduct = async (tx, item) => {
  if (item.productId) {
    const product = await tx.product.findUnique({
      where: { id: item.productId },
      select: { id: true },
    });

    if (product) return product;
  }

  if (!item.productCode) return null;

  return tx.product.findFirst({
    where: { productCode: item.productCode },
    select: { id: true },
  });
};

// آزادسازی موجودی فقط یک‌بار برای هر چرخه رزرو سفارش
const releaseOrderStockOnce = async (tx, order) => {
  const claimed = await tx.order.updateMany({
    where: { id: order.id, stockReleasedAt: null },
    data: { stockReleasedAt: new Date() },
  });

  if (claimed.count !== 1) {
    throw createOrderError(409, "موجودی این سفارش قبلاً آزاد شده یا وضعیت آن تغییر کرده است.");
  }

  for (const item of order.items) {
    const product = await findOrderProduct(tx, item);
    if (!product) {
      throw createOrderError(409, "محصول «" + item.title + "» پیدا نشد؛ آزادسازی موجودی کامل نشد.");
    }
    await releaseStock(tx, {
      productId: product.id,
      color: item.color || "",
      quantity: item.quantity,
    });
  }
};

// =========================================
// UPDATE ORDER STATUS
// =========================================

export const updateAdminOrderStatus = async (orderId, nextStatus, adminId, reasonValue, forceOverride = false) => {
  const id = parsePositiveInt(orderId);

  if (!id) {
    throw createOrderError(400, "شناسه سفارش نامعتبر است.");
  }

  if (!VALID_STATUSES.includes(nextStatus)) {
    throw createOrderError(400, "وضعیت سفارش نامعتبر است.");
  }

  const cancellationReason = nextStatus === "CANCELLED"
    ? normalizeRequiredReason(reasonValue)
    : null;
  if (nextStatus === "CANCELLED" && !cancellationReason) {
    throw createOrderError(400, "علت لغو سفارش باید بین ۵ تا ۵۰۰ نویسه باشد.");
  }
  const overrideReason = forceOverride ? normalizeRequiredReason(reasonValue) : null;
  if (forceOverride && !overrideReason) throw createOrderError(400, "برای تغییر اجباری وضعیت، علت معتبر الزامی است.");

  const result = await runSerializableTransaction(prisma, async (tx) => {
          const order = await tx.order.findUnique({
            where: { id },
            include: orderInclude,
          });

          if (!order) {
            throw createOrderError(404, "سفارش پیدا نشد.");
          }
          if (order.deletedAt) throw createOrderError(409, "ابتدا سفارش را از تاریخچه حذف‌شده‌ها بازیابی کنید.");
          if (order.archivedAt) {
            throw createOrderError(409, "ابتدا سفارش را از آرشیو خارج کنید.");
          }

          if (!forceOverride && !isAllowedOrderTransition(order.status, nextStatus)) {
            throw createOrderError(
              400,
              `تغییر وضعیت از ${order.status} به ${nextStatus} مجاز نیست.`,
            );
          }

          // سفارش دارای پرداخت موفق تا زمان پیاده‌سازی بازپرداخت نباید لغو شود؛
          // آزادسازی موجودی بدون بازپرداخت می‌تواند باعث زیان مالی و فروش مجدد کالا شود.
          if (nextStatus === "CANCELLED") {
            const successfulPayment = await tx.payment.findFirst({
              where: {
                orderId: order.id,
                status: "PAID",
              },
              select: { id: true },
            });

            if (successfulPayment) {
              throw createOrderError(
                409,
                "این سفارش پرداخت موفق دارد؛ تا زمان ثبت و تأیید بازپرداخت، لغو سفارش و آزادسازی موجودی مجاز نیست.",
              );
            }
          }

          // تراکنش در حال انجام را نمی‌توان با لغو سفارش بی‌اثر کرد؛
          // ممکن است پرداخت در درگاه انجام شده باشد و callback هنوز نرسیده باشد.
          if (order.status === "PENDING" && nextStatus === "CANCELLED") {
            const inFlightPayments = await tx.payment.findMany({
              where: {
                orderId: order.id,
                status: { in: ["CREATED", "REQUESTING", "REQUESTED", "UNDER_REVIEW"] },
              },
              select: {
                id: true,
                provider: true,
                status: true,
                createdAt: true,
                bankTransferSubmission: { select: { id: true } },
              },
            });

            const blockingPayments = [];
            for (const payment of inFlightPayments) {
              const isAbandonedUnsubmittedTransfer =
                payment.provider === "BANK_TRANSFER" &&
                payment.status === "CREATED" &&
                !payment.bankTransferSubmission &&
                Date.now() - payment.createdAt.getTime() >= 15 * 60 * 1000;

              if (!isAbandonedUnsubmittedTransfer) {
                blockingPayments.push(payment);
                continue;
              }

              const expired = await tx.payment.updateMany({
                where: { id: payment.id, provider: "BANK_TRANSFER", status: "CREATED" },
                data: { status: "FAILED" },
              });
              if (expired.count !== 1) {
                throw createOrderError(409, "وضعیت پرداخت کارت‌به‌کارت هم‌زمان تغییر کرده است.");
              }
              await tx.adminAuditLog.create({
                data: {
                  adminId: Number(adminId),
                  action: "BANK_TRANSFER_EXPIRED_UNSUBMITTED",
                  targetType: "PAYMENT",
                  targetId: payment.id,
                  orderId: order.id,
                  details: { reason: "NO_RECEIPT_AFTER_15_MINUTES" },
                },
              });

              await enqueueAdminNotification(tx, {
                eventKey: "BANK_TRANSFER_EXPIRED_UNSUBMITTED:" + payment.id,
                type: "PAYMENT_FAILED",
                title: "درخواست کارت‌به‌کارت منقضی شد",
                message: "به‌دلیل ارسال‌نشدن رسید در مهلت مقرر، پرداخت سفارش شماره " + order.id + " منقضی شد.",
                href: "/admin/bank-transfers",
                orderId: order.id,
                paymentId: payment.id,
              });
            }

            if (blockingPayments.length) {
              throw createOrderError(
                409,
                "برای این سفارش پرداخت در حال انجام یا رسید در انتظار بررسی وجود دارد؛ لغو سفارش مجاز نیست.",
              );
            }
          }

          if (
            nextStatus === "SHIPPED" &&
            (!order.shippingMethod?.trim() || !order.trackingCode?.trim())
          ) {
            throw createOrderError(
              400,
              "برای ارسال سفارش ابتدا روش ارسال و کد رهگیری را ثبت کنید.",
            );
          }

          // فعال‌سازی مجدد سفارش لغوشده: رزرو مجدد موجودی
          if (order.status === "CANCELLED" && nextStatus !== "CANCELLED") {
            for (const item of order.items) {
              const product = await findOrderProduct(tx, item);

              if (!product) {
                throw createOrderError(
                  409,
                  `محصول «${item.title}» دیگر در فروشگاه موجود نیست.`,
                );
              }

              await reserveStock(tx, {
                productId: product.id,
                color: item.color || "",
                quantity: item.quantity,
                title: item.title,
              });

              if (item.productId !== product.id) {
                await tx.orderItem.update({
                  where: { id: item.id },
                  data: { productId: product.id },
                });
              }
            }
          }

          const updateData = {
            status: nextStatus,
            confirmedAt:
              nextStatus === "CONFIRMED"
                ? new Date()
                : order.status === "CANCELLED" && nextStatus !== "CANCELLED"
                  ? null
                  : undefined,
            shippedAt: nextStatus === "SHIPPED" ? new Date() : undefined,
            deliveredAt: nextStatus === "DELIVERED" ? new Date() : undefined,
            stockReleasedAt: order.status === "CANCELLED" && nextStatus !== "CANCELLED" ? null : undefined,
            cancellationReason: nextStatus === "CANCELLED"
              ? cancellationReason
              : order.status === "CANCELLED" && nextStatus !== "CANCELLED"
                ? null
                : undefined,
          };

          const updated = await tx.order.updateMany({
            where: {
              id,
              status: order.status,
            },
            data: updateData,
          });

          if (updated.count !== 1) {
            throw createOrderError(
              409,
              "وضعیت سفارش هم‌زمان تغییر کرده است؛ صفحه را تازه‌سازی کنید.",
            );
          }

          // لغو سفارش: ثبت و آزادسازی اتمیک و یک‌باره موجودی
          if (nextStatus === "CANCELLED" && !order.stockReleasedAt) {
            await releaseOrderStockOnce(tx, order);
          }

          const audit = await tx.adminAuditLog.create({
            data: {
              adminId: Number(adminId),
              action: "ORDER_STATUS_CHANGED",
              targetType: "ORDER",
              targetId: id,
              orderId: id,
              details: {
                from: order.status,
                to: nextStatus,
                ...(nextStatus === "CANCELLED" ? { cancellationReason } : {}),
                forceOverride: Boolean(forceOverride),
                ...(forceOverride ? { overrideReason } : {}),
              },
            },
          });

          await enqueueAdminNotification(tx, {
            eventKey: "ORDER_STATUS_CHANGED:" + audit.id,
            type: "ORDER",
            title: "وضعیت سفارش تغییر کرد",
            message: "وضعیت سفارش شماره " + id + " از " + order.status + " به " + nextStatus + " تغییر کرد.",
            href: "/admin/orders",
            orderId: id,
          });

          return {
            order: await tx.order.findUnique({
              where: { id },
              include: orderInclude,
            }),
            auditId: audit.id,
            previousStatus: order.status,
          };
  }, { maxAttempts: 5 });

  return result.order;
};

// =========================================
// UPDATE SHIPPING METHOD AND TRACKING CODE
// =========================================

export const updateAdminOrderShipping = async (
  orderId,
  { shippingMethod, trackingCode } = {},
  adminId,
) => {
  const id = parsePositiveInt(orderId);

  if (!id) {
    throw createOrderError(400, "شناسه سفارش نامعتبر است.");
  }

  if (typeof shippingMethod !== "string" || typeof trackingCode !== "string") {
    throw createOrderError(400, "روش ارسال و کد رهگیری الزامی هستند.");
  }

  const method = shippingMethod.trim();
  const tracking = trackingCode.trim();

  if (!method || !tracking) {
    throw createOrderError(400, "روش ارسال و کد رهگیری نمی‌توانند خالی باشند.");
  }

  if (method.length > 100 || tracking.length > 100) {
    throw createOrderError(
      400,
      "روش ارسال و کد رهگیری حداکثر ۱۰۰ کاراکتر باشند.",
    );
  }

  const normalizedAdminId = Number(adminId);
  if (!Number.isSafeInteger(normalizedAdminId) || normalizedAdminId < 1) {
    throw createOrderError(401, "شناسه مدیر معتبر نیست.");
  }

  const result = await runSerializableTransaction(prisma, async (tx) => {
    const order = await tx.order.findUnique({
      where: { id },
      select: { id: true, status: true, archivedAt: true, deletedAt: true, shippingMethod: true, trackingCode: true },
    });

    if (!order) throw createOrderError(404, "سفارش پیدا نشد.");
    if (order.deletedAt) throw createOrderError(409, "ابتدا سفارش را از تاریخچه حذف‌شده‌ها بازیابی کنید.");
    if (order.archivedAt) throw createOrderError(409, "ابتدا سفارش را از آرشیو خارج کنید.");
    if (!["CONFIRMED", "PROCESSING"].includes(order.status)) {
      throw createOrderError(400, "اطلاعات ارسال فقط پس از تأیید سفارش قابل ثبت است.");
    }

    const result = await tx.order.updateMany({
      where: { id, status: { in: ["CONFIRMED", "PROCESSING"] } },
      data: { shippingMethod: method, trackingCode: tracking },
    });

    if (result.count !== 1) {
      throw createOrderError(409, "وضعیت سفارش تغییر کرده است؛ صفحه را تازه‌سازی کنید.");
    }

    const audit = await tx.adminAuditLog.create({
      data: {
        adminId: normalizedAdminId,
        action: "ORDER_SHIPPING_UPDATED",
        targetType: "ORDER",
        targetId: id,
        orderId: id,
        details: {
          previousShippingMethod: order.shippingMethod,
          shippingMethod: method,
          trackingCodeChanged: order.trackingCode !== tracking,
          trackingCodeLast4: tracking.slice(-4),
        },
      },
    });

    await enqueueAdminNotification(tx, {
      eventKey: "ORDER_SHIPPING_UPDATED:" + audit.id,
      type: "ORDER",
      title: "اطلاعات ارسال سفارش به‌روزرسانی شد",
      message: "روش ارسال و کد رهگیری سفارش شماره " + id + " ثبت یا اصلاح شد.",
      href: "/admin/orders",
      orderId: id,
    });

    return {
      order: await tx.order.findUnique({ where: { id }, include: orderInclude }),
      auditId: audit.id,
    };
  }, { maxAttempts: 5 });

  return result.order;
};


// بستن امن پرداخت CREATED که هنوز به مرحله ارسال درخواست درگاه نرسیده است.
export const expireUnsentPayment = async (paymentId, adminId) => {
  const id = parsePositiveInt(paymentId);
  if (!id) throw createOrderError(400, "شناسه تراکنش معتبر نیست.");

  const result = await runSerializableTransaction(prisma, async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id },
      include: {
        order: {
          include: { items: true },
        },
      },
    });

    if (!payment) throw createOrderError(404, "تراکنش پرداخت پیدا نشد.");

    if (
      payment.provider !== "ZARINPAL" ||
      payment.status !== "CREATED" ||
      payment.authority ||
      payment.order.status !== "PENDING"
    ) {
      throw createOrderError(
        409,
        "فقط پرداخت CREATED بدون شناسه درگاه و سفارش PENDING قابل بستن است.",
      );
    }

    const minimumAgeMs = 15 * 60 * 1000;
    if (Date.now() - payment.createdAt.getTime() < minimumAgeMs) {
      throw createOrderError(
        409,
        "برای جلوگیری از تداخل با شروع پرداخت، باید حداقل ۱۵ دقیقه از ایجاد تراکنش گذشته باشد.",
      );
    }

    const claimed = await tx.payment.updateMany({
      where: { id, provider: "ZARINPAL", status: "CREATED", authority: null },
      data: { status: "FAILED" },
    });

    if (claimed.count !== 1) {
      throw createOrderError(409, "وضعیت تراکنش هم‌زمان تغییر کرده است.");
    }

    await releaseOrderStockOnce(tx, payment.order);

    const cancelledOrder = await tx.order.updateMany({
      where: { id: payment.orderId, status: "PENDING" },
      data: { status: "CANCELLED", cancellationReason: "پرداخت در مهلت مقرر تکمیل نشد." },
    });

    if (cancelledOrder.count !== 1) {
      throw createOrderError(409, "وضعیت سفارش هم‌زمان تغییر کرده است؛ عملیات بازگردانی شد.");
    }

    const normalizedAdminId = Number(adminId);
    if (!Number.isSafeInteger(normalizedAdminId) || normalizedAdminId < 1) {
      throw createOrderError(401, "شناسه مدیر معتبر نیست.");
    }

    await tx.adminAuditLog.create({
      data: {
        adminId: normalizedAdminId,
        action: "PAYMENT_EXPIRED_UNSENT",
        targetType: "PAYMENT",
        targetId: id,
        orderId: payment.orderId,
        details: { paymentStatus: "FAILED", cancellationReason: "پرداخت در مهلت مقرر تکمیل نشد." },
      },
    });

    await enqueueAdminNotification(tx, {
      eventKey: "PAYMENT_EXPIRED_UNSENT:" + id,
      type: "PAYMENT_FAILED",
      title: "پرداخت ارسال‌نشده بسته شد",
      message: "پرداخت ارسال‌نشده سفارش شماره " + payment.orderId + " پس از بررسی مدیریت بسته و موجودی آزاد شد.",
      href: "/admin/payment-reconciliation",
      orderId: payment.orderId,
      paymentId: id,
    });

    return { paymentId: id, orderId: payment.orderId, status: "FAILED" };
  }, { maxAttempts: 5 });

  return result;
};


// Soft-delete orders into a seven-day recovery window.
export const softDeleteAdminOrder = async (orderId, adminId, reason) => {
  const id = parsePositiveInt(orderId);
  const aid = parsePositiveInt(adminId);
  const note = typeof reason === "string" ? reason.trim() : "";
  if (!id || !aid) throw createOrderError(400, "شناسه سفارش یا مدیر معتبر نیست.");
  if (note.length < 5 || note.length > 500) throw createOrderError(400, "علت حذف باید بین ۵ تا ۵۰۰ نویسه باشد.");
  return runSerializableTransaction(prisma, async (tx) => {
    const order = await tx.order.findUnique({
      where: { id },
      include: { items: { orderBy: { id: "asc" }, select: { id: true, productId: true, productCode: true, title: true, color: true, quantity: true } } },
    });
    if (!order) throw createOrderError(404, "سفارش پیدا نشد.");
    if (order.deletedAt) throw createOrderError(409, "سفارش قبلاً به تاریخچه حذف منتقل شده است.");
    if (order.status === "PENDING" && !order.stockReleasedAt) {
      await releaseOrderStockOnce(tx, order);
      if (order.userId) {
        const cart = await tx.cart.upsert({ where: { userId: order.userId }, create: { userId: order.userId }, update: {}, select: { id: true } });
        for (const item of order.items) {
          const product = await findOrderProduct(tx, item);
          if (!product) continue;
          await tx.cartItem.upsert({
            where: { cartId_productId_color: { cartId: cart.id, productId: product.id, color: item.color || "" } },
            create: { cartId: cart.id, productId: product.id, color: item.color || "", quantity: item.quantity },
            update: { quantity: { increment: item.quantity } },
          });
        }
      }
    }
    const deletedAt = new Date();
    await tx.order.update({ where: { id }, data: { deletedAt, deletedById: aid, deletionReason: note } });
    await tx.adminAuditLog.create({ data: { adminId: aid, action: "ORDER_SOFT_DELETED", targetType: "ORDER", targetId: id, orderId: id, details: { status: order.status, restoreUntil: new Date(deletedAt.getTime() + 7 * 86400000).toISOString(), reason: note } } });
    return { id, deletedAt, restoreUntil: new Date(deletedAt.getTime() + 7 * 86400000) };
  }, { maxAttempts: 5 });
};

export const restoreAdminOrderFromTrash = async (orderId, adminId) => {
  const id = parsePositiveInt(orderId);
  const aid = parsePositiveInt(adminId);
  if (!id || !aid) throw createOrderError(400, "شناسه سفارش یا مدیر معتبر نیست.");
  return runSerializableTransaction(prisma, async (tx) => {
    const order = await tx.order.findUnique({
      where: { id },
      include: { items: { orderBy: { id: "asc" }, select: { id: true, productId: true, productCode: true, title: true, color: true, quantity: true } } },
    });
    if (!order || !order.deletedAt) throw createOrderError(404, "سفارش حذف‌شده پیدا نشد.");
    if (Date.now() - order.deletedAt.getTime() >= 7 * 86400000) throw createOrderError(410, "مهلت هفت‌روزه بازیابی سفارش تمام شده است.");
    if (order.status === "PENDING" && order.stockReleasedAt) {
      for (const item of order.items) {
        const product = await findOrderProduct(tx, item);
        if (!product) throw createOrderError(409, "محصول «" + item.title + "» دیگر در فروشگاه موجود نیست؛ سفارش قابل بازیابی نیست.");
        await reserveStock(tx, { productId: product.id, color: item.color || "", quantity: item.quantity, title: item.title });
        if (item.productId !== product.id) await tx.orderItem.update({ where: { id: item.id }, data: { productId: product.id } });
      }
    }
    await tx.order.update({ where: { id }, data: { deletedAt: null, deletedById: null, deletionReason: null, ...(order.status === "PENDING" && order.stockReleasedAt ? { stockReleasedAt: null } : {}) } });
    await tx.adminAuditLog.create({ data: { adminId: aid, action: "ORDER_RESTORED_FROM_TRASH", targetType: "ORDER", targetId: id, orderId: id } });
    return tx.order.findUnique({ where: { id }, include: orderInclude });
  }, { maxAttempts: 5 });
};
