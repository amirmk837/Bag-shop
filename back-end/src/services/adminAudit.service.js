import prisma from "../config/prisma.js";

const getExcludedOrderIds = async () => {
  const orders = await prisma.order.findMany({
    where: { status: { in: ["PENDING", "CANCELLED"] } },
    select: { id: true },
  });
  return orders.map(({ id }) => id);
};

const excludeUnpaidAndCancelledOrderLogs = (where, excludedOrderIds) => {
  if (!excludedOrderIds.length) return where;
  return {
    ...where,
    AND: [
      ...(where.AND || []),
      { OR: [{ orderId: null }, { orderId: { notIn: excludedOrderIds } }] },
    ],
  };
};

const ALLOWED_ACTIONS = new Set([
  "ORDER_ARCHIVED",
  "ORDER_RESTORED",
  "ORDER_INVENTORY_RETURNED",
  "ORDER_INVENTORY_RETURN_ISSUE_CREATED",
  "ORDER_INVENTORY_RETURN_ISSUE_RESOLVED",
  "PAYMENT_RECONCILIATION",
  "PAYMENT_SETTINGS_UPDATED",
  "PAYMENT_SETTINGS_SECRET_REVEALED",
  "PAYMENT_EXPIRED_UNSENT",
  "BANK_TRANSFER_SUBMITTED",
  "BANK_TRANSFER_EXPIRED_UNSUBMITTED",
  "BANK_TRANSFER_ACCOUNT_CREATED",
  "BANK_TRANSFER_ACCOUNT_UPDATED",
  "BANK_TRANSFER_SETTINGS_UPDATED",
  "BANK_TRANSFER_APPROVED",
  "BANK_TRANSFER_REJECTED",
  "ORDER_STATUS_CHANGED",
  "ORDER_SHIPPING_UPDATED",
  "ORDER_DELETED",
  "ADMIN_LOGIN_FAILED",
  "ADMIN_LOGIN_SUCCESS",
  "ADMIN_LOGOUT",
  "ADMIN_ROLE_CHANGED",
  "ADMIN_PERMISSIONS_CHANGED",
  "ADMIN_STATUS_CHANGED",
  "ADMIN_DELETED",
  "USER_UPDATED",
  "USER_SOFT_DELETED",
  "USER_DELETED",
]);

export const recordAdminAudit = async ({
  adminId,
  action,
  targetType,
  targetId,
  orderId = null,
  details = null,
}) => {
  const normalizedAdminId = Number(adminId);
  const normalizedTargetId = Number(targetId);
  const normalizedOrderId = orderId == null ? null : Number(orderId);

  if (
    !Number.isSafeInteger(normalizedAdminId) || normalizedAdminId < 1 ||
    !ALLOWED_ACTIONS.has(action) ||
    typeof targetType !== "string" || !targetType.trim() ||
    !Number.isSafeInteger(normalizedTargetId) || normalizedTargetId < 1 ||
    (normalizedOrderId !== null &&
      (!Number.isSafeInteger(normalizedOrderId) || normalizedOrderId < 1))
  ) {
    throw new Error("اطلاعات ثبت رویداد مدیریتی معتبر نیست.");
  }

  return prisma.adminAuditLog.create({
    data: {
      adminId: normalizedAdminId,
      action,
      targetType: targetType.trim(),
      targetId: normalizedTargetId,
      orderId: normalizedOrderId,
      details,
    },
    select: { id: true, action: true, createdAt: true },
  });
};


export const getAdminAuditLogs = async ({
  page = 1,
  pageSize = 25,
  action,
  from,
  to,
} = {}) => {
  const parsedPage = Number(page);
  const parsedSize = Number(pageSize);
  const currentPage = Number.isSafeInteger(parsedPage) && parsedPage > 0
    ? Math.min(parsedPage, 100000)
    : 1;
  const currentPageSize = Number.isSafeInteger(parsedSize) && parsedSize > 0
    ? Math.min(parsedSize, 100)
    : 25;

  const where = {};
  if (action) {
    if (!ALLOWED_ACTIONS.has(action)) {
      const error = new Error("نوع رویداد معتبر نیست.");
      error.status = 400;
      throw error;
    }
    where.action = action;
  }

  if (from || to) {
    const fromDate = from ? new Date(from) : null;
    const toDate = to
      ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(to)
          ? `${to}T23:59:59.999`
          : to)
      : null;
    if (
      (from && Number.isNaN(fromDate.getTime())) ||
      (to && Number.isNaN(toDate.getTime())) ||
      (fromDate && toDate && fromDate > toDate)
    ) {
      const error = new Error("بازه زمانی سوابق معتبر نیست.");
      error.status = 400;
      throw error;
    }
    where.createdAt = {};
    if (fromDate) where.createdAt.gte = fromDate;
    if (toDate) where.createdAt.lte = toDate;
  }

  const excludedOrderIds = await getExcludedOrderIds();
  const visibleWhere = excludeUnpaidAndCancelledOrderLogs(where, excludedOrderIds);

  const [total, items] = await prisma.$transaction([
    prisma.adminAuditLog.count({ where: visibleWhere }),
    prisma.adminAuditLog.findMany({
      where: visibleWhere,
      select: {
        id: true,
        action: true,
        targetType: true,
        targetId: true,
        orderId: true,
        details: true,
        createdAt: true,
        admin: { select: { id: true, username: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (currentPage - 1) * currentPageSize,
      take: currentPageSize,
    }),
  ]);

  return {
    items,
    pagination: {
      page: currentPage,
      pageSize: currentPageSize,
      total,
      totalPages: Math.ceil(total / currentPageSize),
    },
  };
};


export const getRecentAdminActivity = async (adminId, requestedLimit = 50) => {
  const normalizedAdminId = Number(adminId);
  if (!Number.isSafeInteger(normalizedAdminId) || normalizedAdminId < 1) {
    const error = new Error("شناسه مدیر معتبر نیست.");
    error.status = 400;
    throw error;
  }

  const parsedLimit = Number(requestedLimit);
  const limit = Number.isSafeInteger(parsedLimit) && parsedLimit > 0
    ? Math.min(parsedLimit, 50)
    : 50;

  const excludedOrderIds = await getExcludedOrderIds();
  const where = excludeUnpaidAndCancelledOrderLogs({ adminId: normalizedAdminId }, excludedOrderIds);

  return prisma.adminAuditLog.findMany({
    where,
    select: {
      id: true,
      action: true,
      targetType: true,
      targetId: true,
      orderId: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
  });
};
