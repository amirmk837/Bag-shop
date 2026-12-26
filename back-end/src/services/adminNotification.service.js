const getPrisma = async () => (await import("../config/prisma.js")).default;

const fail = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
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

export const getAdminNotifications = async ({ page = 1, pageSize = 20, unreadOnly = false } = {}) => {
  const prisma = await getPrisma();
  const parsedPage = Number(page);
  const parsedSize = Number(pageSize);
  if (!Number.isSafeInteger(parsedPage) || parsedPage < 1 ||
      !Number.isSafeInteger(parsedSize) || parsedSize < 1 || parsedSize > 50) {
    throw fail(400, "صفحه‌بندی اعلان‌ها معتبر نیست.");
  }

  const where = unreadOnly === true || unreadOnly === "true" ? { readAt: null } : {};
  const [total, unreadCount, items] = await prisma.$transaction([
    prisma.adminNotification.count({ where }),
    prisma.adminNotification.count({ where: { readAt: null } }),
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

export const markAdminNotificationRead = async (notificationId) => {
  const prisma = await getPrisma();
  const id = Number(notificationId);
  if (!Number.isSafeInteger(id) || id < 1) throw fail(400, "شناسه اعلان معتبر نیست.");
  const result = await prisma.adminNotification.updateMany({
    where: { id, readAt: null },
    data: { readAt: new Date() },
  });
  if (result.count === 0) {
    const exists = await prisma.adminNotification.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw fail(404, "اعلان پیدا نشد.");
  }
  return { id, changed: result.count === 1 };
};

export const markAllAdminNotificationsRead = async () => {
  const prisma = await getPrisma();
  const result = await prisma.adminNotification.updateMany({
    where: { readAt: null },
    data: { readAt: new Date() },
  });
  return { updatedCount: result.count };
};
