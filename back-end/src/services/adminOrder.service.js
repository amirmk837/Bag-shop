import prisma from "../config/prisma.js";
import { reserveStock, releaseStock } from "./stock.service.js";
import { createAdminNotification } from "./adminNotification.service.js";
import { getUnsentPaymentExpiryEligibility } from "./paymentReconciliation.rules.js";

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

const ALLOWED_TRANSITIONS = {
  PENDING: ["CANCELLED"],
  PAID: ["CONFIRMED"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["SHIPPED", "CANCELLED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: ["PENDING"],
};

const DELETABLE_STATUSES = ["PENDING", "CONFIRMED", "PROCESSING", "CANCELLED"];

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
} = {}) => {
  const currentPage = parsePositiveInt(page, 1, 100000);
  const currentPageSize = parsePositiveInt(pageSize, 10, 10);

  const where = {};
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
    include: orderInclude,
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
  const where = {
    status: { in: ["CREATED", "REQUESTING", "REQUESTED"] },
    order: { status: "PENDING" },
  };

  const [total, payments] = await prisma.$transaction([
    prisma.payment.count({ where }),
    prisma.payment.findMany({
      where,
      select: {
        id: true,
        orderId: true,
        provider: true,
        status: true,
        amountRial: true,
        authority: true,
        createdAt: true,
        updatedAt: true,
        order: {
          select: {
            id: true,
            status: true,
            totalAmount: true,
            createdAt: true,
            user: { select: { id: true, username: true, phone: true } },
          },
        },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: (currentPage - 1) * currentPageSize,
      take: currentPageSize,
    }),
  ]);

  return {
    items: payments.map((payment) => {
      const { authority, ...safePayment } = payment;
      const expiryEligibility = getUnsentPaymentExpiryEligibility({
        status: payment.status,
        authority,
        orderStatus: payment.order?.status,
        createdAt: payment.createdAt,
      });

      return {
        ...safePayment,
        reconciliationHint:
          payment.status === "CREATED"
            ? "NOT_SENT_TO_GATEWAY_YET"
            : payment.status === "REQUESTING"
              ? "REQUEST_RESULT_UNKNOWN_NO_AUTHORITY_SAVED"
              : "AWAITING_CALLBACK_OR_VERIFICATION",
        hasAuthority: Boolean(authority),
        canExpireUnsent: expiryEligibility.eligible,
      };
    }),
    pagination: {
      page: currentPage,
      pageSize: currentPageSize,
      total,
      totalPages: Math.ceil(total / currentPageSize),
    },
  };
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

export const updateAdminOrderStatus = async (orderId, nextStatus, adminId) => {
  const id = parsePositiveInt(orderId);

  if (!id) {
    throw createOrderError(400, "شناسه سفارش نامعتبر است.");
  }

  if (!VALID_STATUSES.includes(nextStatus)) {
    throw createOrderError(400, "وضعیت سفارش نامعتبر است.");
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const order = await tx.order.findUnique({
            where: { id },
            include: orderInclude,
          });

          if (!order) {
            throw createOrderError(404, "سفارش پیدا نشد.");
          }

          const allowedStatuses = ALLOWED_TRANSITIONS[order.status] ?? [];

          if (!allowedStatuses.includes(nextStatus)) {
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
            const inFlightPayment = await tx.payment.findFirst({
              where: {
                orderId: order.id,
                status: { in: ["CREATED", "REQUESTING", "REQUESTED"] },
              },
              select: { id: true },
            });

            if (inFlightPayment) {
              throw createOrderError(
                409,
                "برای این سفارش تراکنش پرداخت تعیین‌تکلیف‌نشده وجود دارد؛ تا بررسی قطعی وضعیت درگاه، لغو سفارش و آزادسازی موجودی مجاز نیست.",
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
          if (order.status === "CANCELLED" && nextStatus === "PENDING") {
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
                : order.status === "CANCELLED" && nextStatus === "PENDING"
                  ? null
                  : undefined,
            shippedAt: nextStatus === "SHIPPED" ? new Date() : undefined,
            deliveredAt: nextStatus === "DELIVERED" ? new Date() : undefined,
            stockReleasedAt: order.status === "CANCELLED" && nextStatus === "PENDING" ? null : undefined,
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
          if (nextStatus === "CANCELLED") {
            await releaseOrderStockOnce(tx, order);
          }

          const auditEntry = await tx.adminAuditLog.create({
            data: {
              adminId: Number(adminId),
              action: "ORDER_STATUS_CHANGED",
              targetType: "ORDER",
              targetId: id,
              orderId: id,
              details: { from: order.status, to: nextStatus },
            },
            select: { id: true },
          });

          await createAdminNotification(tx, {
            eventKey: `order:${id}:audit:${auditEntry.id}`,
            type: "ORDER_STATUS_CHANGED",
            title: "وضعیت سفارش تغییر کرد",
            message: `وضعیت سفارش ${id} از ${order.status} به ${nextStatus} تغییر کرد.`,
            orderId: id,
            metadata: { from: order.status, to: nextStatus },
          });

          return tx.order.findUnique({
            where: { id },
            include: orderInclude,
          });
        },
        { isolationLevel: "Serializable" },
      );
    } catch (error) {
      if (error?.code === "P2034" && attempt < 2) {
        continue;
      }

      throw error;
    }
  }

  throw createOrderError(409, "به‌روزرسانی سفارش انجام نشد؛ دوباره تلاش کنید.");
};

// =========================================
// DELETE ORDER PERMANENTLY
// =========================================

export const deleteAdminOrder = async (orderId, adminId) => {
  const id = Number(orderId);

  if (!Number.isSafeInteger(id) || id < 1) {
    throw createOrderError(400, "شماره سفارش معتبر نیست.");
  }

  return prisma.$transaction(
    async (tx) => {
      const order = await tx.order.findUnique({
        where: { id },
        include: {
          items: {
            select: {
              id: true,
              productId: true,
              productCode: true,
              title: true,
              color: true,
              quantity: true,
            },
          },
        },
      });

      if (!order) {
        throw createOrderError(404, "سفارش پیدا نشد.");
      }

      if (!DELETABLE_STATUSES.includes(order.status)) {
        throw createOrderError(
          409,
          "سفارش پرداخت‌شده، ارسال‌شده یا تحویل‌شده قابل حذف دائمی نیست.",
        );
      }

      // حتی سفارش PENDING نیز در صورت داشتن تراکنش پرداخت نباید حذف شود.
      const relatedPayment = await tx.payment.findFirst({
        where: {
          orderId: order.id,
          status: { in: ["CREATED", "REQUESTING", "REQUESTED", "PAID"] },
        },
        select: { id: true, status: true },
      });

      if (relatedPayment) {
        throw createOrderError(
          409,
          "این سفارش دارای تراکنش پرداخت است و حذف دائمی آن مجاز نیست.",
        );
      }

      // سفارش لغوشده قبلاً موجودی را آزاد کرده؛ سایر سفارش‌ها فقط یک‌بار آزاد می‌شوند.
      if (order.status !== "CANCELLED") {
        await releaseOrderStockOnce(tx, order);
      }

      await tx.adminAuditLog.create({
        data: {
          adminId: Number(adminId),
          action: "ORDER_DELETED",
          targetType: "ORDER",
          targetId: order.id,
          orderId: order.id,
          details: { previousStatus: order.status },
        },
      });

      await tx.order.delete({
        where: { id: order.id },
      });

      return { id: order.id };
    },
    { isolationLevel: "Serializable" },
  );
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

  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id },
      select: { id: true, status: true, shippingMethod: true, trackingCode: true },
    });

    if (!order) throw createOrderError(404, "سفارش پیدا نشد.");
    if (order.status !== "PROCESSING") {
      throw createOrderError(400, "اطلاعات ارسال فقط برای سفارش در حال پردازش قابل ثبت است.");
    }

    const result = await tx.order.updateMany({
      where: { id, status: "PROCESSING" },
      data: { shippingMethod: method, trackingCode: tracking },
    });

    if (result.count !== 1) {
      throw createOrderError(409, "وضعیت سفارش تغییر کرده است؛ صفحه را تازه‌سازی کنید.");
    }

    await tx.adminAuditLog.create({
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

    return tx.order.findUnique({ where: { id }, include: orderInclude });
  }, { isolationLevel: "Serializable" });
};


// بستن امن پرداخت CREATED که هنوز به مرحله ارسال درخواست درگاه نرسیده است.
export const expireUnsentPayment = async (paymentId, adminId) => {
  const id = parsePositiveInt(paymentId);
  if (!id) throw createOrderError(400, "شناسه تراکنش معتبر نیست.");

  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id },
      include: {
        order: {
          include: { items: true },
        },
      },
    });

    if (!payment) throw createOrderError(404, "تراکنش پرداخت پیدا نشد.");

    const expiryEligibility = getUnsentPaymentExpiryEligibility({
      status: payment.status,
      authority: payment.authority,
      orderStatus: payment.order.status,
      createdAt: payment.createdAt,
    });

    if (!expiryEligibility.eligible) {
      const messages = {
        NOT_UNSENT: "فقط پرداخت CREATED بدون شناسه درگاه و سفارش PENDING قابل بستن است.",
        ORDER_NOT_PENDING: "فقط پرداخت متعلق به سفارش PENDING قابل بستن است.",
        INVALID_CREATED_AT: "زمان ایجاد تراکنش معتبر نیست؛ بررسی دستی لازم است.",
        TOO_YOUNG: "برای جلوگیری از تداخل با شروع پرداخت، باید حداقل ۱۵ دقیقه از ایجاد تراکنش گذشته باشد.",
      };
      throw createOrderError(409, messages[expiryEligibility.reason]);
    }

    const claimed = await tx.payment.updateMany({
      where: { id, status: "CREATED", authority: null },
      data: { status: "FAILED" },
    });

    if (claimed.count !== 1) {
      throw createOrderError(409, "وضعیت تراکنش هم‌زمان تغییر کرده است.");
    }

    await releaseOrderStockOnce(tx, payment.order);

    const cancelledOrder = await tx.order.updateMany({
      where: { id: payment.orderId, status: "PENDING" },
      data: { status: "CANCELLED" },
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
        details: { paymentStatus: "FAILED" },
      },
    });

    await createAdminNotification(tx, {
      eventKey: `payment:${id}:expired-unsent`,
      type: "PAYMENT_EXPIRED_UNSENT",
      title: "تراکنش ارسال‌نشده بسته شد",
      message: `تراکنش پرداخت سفارش ${payment.orderId} پس از بررسی مدیر بسته شد و موجودی آزاد شد.`,
      orderId: payment.orderId,
      paymentId: id,
      metadata: { paymentStatus: "FAILED", stockReleased: true },
    });

    return { paymentId: id, orderId: payment.orderId, status: "FAILED" };
  }, { isolationLevel: "Serializable" });
};
