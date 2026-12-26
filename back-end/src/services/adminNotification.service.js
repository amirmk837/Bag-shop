const getPrisma = async () => (await import("../config/prisma.js")).default;

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

const NOTIFICATION_PERMISSION_PREFIXES = Object.freeze({
  VIEW_ORDERS: "ORDER_",
  MANAGE_ORDERS: "ORDER_",
  RECONCILE_PAYMENTS: "PAYMENT_",
});

// Super-admins pass null and retain the complete inbox. Staff visibility is
// enforced in SQL so hidden events never enter API responses or unread counts.
export const getNotificationVisibilityWhere = (permissions) => {
  if (!Array.isArray(permissions)) return {};
  const prefixes = Object.entries(NOTIFICATION_PERMISSION_PREFIXES)
    .filter(([permission]) => permissions.includes(permission))
    .map(([, prefix]) => prefix);
  const uniquePrefixes = [...new Set(prefixes)];
  if (uniquePrefixes.length === 0) return { id: -1 };
  if (uniquePrefixes.length === new Set(Object.values(NOTIFICATION_PERMISSION_PREFIXES)).size) return {};
  return { OR: uniquePrefixes.map((prefix) => ({ type: { startsWith: prefix } })) };
};

const canViewNotificationType = (type, permissions) =>
  !Array.isArray(permissions) ||
  Object.entries(NOTIFICATION_PERMISSION_PREFIXES).some(
    ([permission, prefix]) => permissions.includes(permission) && type.startsWith(prefix),
  );

const combineWhere = (...conditions) => {
  const active = conditions.filter((condition) => Object.keys(condition).length > 0);
  if (active.length === 0) return {};
  if (active.length === 1) return active[0];
  return { AND: active };
};

// Call inside the same Prisma transaction as the business event.
// The unique eventKey makes retries and duplicate callbacks harmless.
export const createAdminNotification = async (tx, notification) => {
  const {
    eventKey, type, title, message,
    orderId = null, paymentId = null, metadata = null,
  } = notification ?? {};

  if (
    typeof eventKey !== "string" || !eventKey.trim() || eventKey.length > 180 ||
    typeof type !== "string" || !/^[A-Z_]{2,40}$/.test(type) ||
    typeof title !== "string" || !title.trim() || title.length > 120 ||
    typeof message !== "string" || !message.trim() || message.length > 500
  ) {
    throw new Error("اطلاعات اعلان مدیریتی معتبر نیست.");
  }

  for (const [name, value] of [["orderId", orderId], ["paymentId", paymentId]]) {
    if (value !== null && (!Number.isSafeInteger(Number(value)) || Number(value) < 1)) {
      throw new Error(`شناسه ${name} برای اعلان معتبر نیست.`);
    }
  }

  return tx.adminNotification.createMany({
    data: [{
      eventKey: eventKey.trim(),
      type,
      title: title.trim(),
      message: message.trim(),
      orderId: orderId == null ? null : Number(orderId),
      paymentId: paymentId == null ? null : Number(paymentId),
      metadata,
    }],
    skipDuplicates: true,
  });
};

export const getAdminNotifications = async ({
  page = 1, pageSize = 20, unreadOnly = false, permissions = null,
} = {}) => {
  const prisma = await getPrisma();
  const parsedPage = Number(page);
  const parsedSize = Number(pageSize);
  if (!Number.isSafeInteger(parsedPage) || parsedPage < 1 ||
      !Number.isSafeInteger(parsedSize) || parsedSize < 1 || parsedSize > 50) {
    throw fail(400, "صفحه‌بندی اعلان‌ها معتبر نیست.");
  }

  const visibilityWhere = getNotificationVisibilityWhere(permissions);
  const where = combineWhere(
    visibilityWhere,
    unreadOnly === true || unreadOnly === "true" ? { readAt: null } : {},
  );
  const unreadWhere = combineWhere(visibilityWhere, { readAt: null });
  const [total, unreadCount, items] = await prisma.$transaction([
    prisma.adminNotification.count({ where }),
    prisma.adminNotification.count({ where: unreadWhere }),
    prisma.adminNotification.findMany({
      where,
      select: {
        id: true, type: true, title: true, message: true,
        orderId: true, paymentId: true, metadata: true,
        readAt: true, createdAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (parsedPage - 1) * parsedSize,
      take: parsedSize,
    }),
  ]);

  return {
    items,
    unreadCount,
    pagination: {
      page: parsedPage,
      pageSize: parsedSize,
      total,
      totalPages: Math.ceil(total / parsedSize),
    },
  };
};

export const markAdminNotificationRead = async (notificationId, { permissions = null } = {}) => {
  const prisma = await getPrisma();
  const id = Number(notificationId);
  if (!Number.isSafeInteger(id) || id < 1) throw fail(400, "شناسه اعلان معتبر نیست.");
  const visibilityWhere = getNotificationVisibilityWhere(permissions);
  const result = await prisma.adminNotification.updateMany({
    where: combineWhere({ id, readAt: null }, visibilityWhere),
    data: { readAt: new Date() },
  });
  if (result.count === 0) {
    const existing = await prisma.adminNotification.findUnique({
      where: { id },
      select: { id: true, type: true },
    });
    if (!existing) throw fail(404, "اعلان پیدا نشد.");
    if (!canViewNotificationType(existing.type, permissions)) {
      throw fail(403, "شما به این اعلان دسترسی ندارید.");
    }
  }
  return { id, changed: result.count === 1 };
};

export const markAllAdminNotificationsRead = async ({ permissions = null } = {}) => {
  const prisma = await getPrisma();
  const result = await prisma.adminNotification.updateMany({
    where: combineWhere({ readAt: null }, getNotificationVisibilityWhere(permissions)),
    data: { readAt: new Date() },
  });
  return { updatedCount: result.count };
};
