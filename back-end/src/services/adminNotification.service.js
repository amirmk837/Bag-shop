import prisma from "../config/prisma.js";

const normalizeNotification = (notification) => {
  const value = notification || {};
  const eventKey = typeof value.eventKey === "string" ? value.eventKey.trim() : "";
  const type = typeof value.type === "string" ? value.type.trim() : "";
  const title = typeof value.title === "string" ? value.title.trim() : "";
  const message = typeof value.message === "string" ? value.message.trim() : "";
  if (!eventKey || eventKey.length > 180 || !type || type.length > 40 ||
      !title || title.length > 160 || !message || message.length > 500) {
    throw new TypeError("Invalid admin notification payload");
  }
  return {
    eventKey, type, title, message,
    href: typeof value.href === "string" ? value.href.slice(0, 500) : null,
    orderId: Number.isSafeInteger(value.orderId) && value.orderId > 0 ? value.orderId : null,
    paymentId: Number.isSafeInteger(value.paymentId) && value.paymentId > 0 ? value.paymentId : null,
  };
};

// Call inside the same transaction as the business-state transition.
export const enqueueAdminNotification = async (tx, notification) => {
  const payload = normalizeNotification(notification);
  await tx.adminNotificationOutbox.create({
    data: {
      eventKey: payload.eventKey,
      eventType: payload.type,
      payload,
    },
    select: { id: true },
  });
};

// For provider outcomes that occur outside a database transaction, persist the
// event idempotently. This is still durable even if the request process exits.
export const enqueueAdminNotificationSafely = async (notification) => {
  try {
    const payload = normalizeNotification(notification);
    await prisma.adminNotificationOutbox.upsert({
      where: { eventKey: payload.eventKey },
      create: { eventKey: payload.eventKey, eventType: payload.type, payload },
      update: {},
      select: { id: true },
    });
    return true;
  } catch (error) {
    console.error("ADMIN_NOTIFICATION_OUTBOX_ENQUEUE_FAILED", {
      eventKey: notification?.eventKey || null,
      errorType: error?.name || "Error",
    });
    return false;
  }
};

export const createAdminNotification = async (db, notification) => {
  const payload = normalizeNotification(notification);
  return db.$transaction(async (tx) => {
    // Lock eligible recipients until the notification rows are inserted. This
    // prevents a concurrent admin deletion from racing the FK insert.
    const recipients = await tx.$queryRaw`
      SELECT "id"
      FROM "User"
      WHERE "role" IN ('ADMIN', 'ADMIN_STAFF')
        AND "isActive" = TRUE
        AND "deletedAt" IS NULL
      ORDER BY "id" ASC
      FOR SHARE
    `;
    if (!recipients.length) {
      // Keep the durable outbox event pending. A later worker pass can deliver
      // it after an administrator is activated or restored.
      throw Object.assign(new Error("No active admin notification recipients"), {
        code: "NO_ACTIVE_ADMIN_RECIPIENTS",
      });
    }
    const result = await tx.adminNotification.createMany({
      data: recipients.map(({ id }) => ({
        eventKey: payload.eventKey,
        recipientAdminId: id,
        type: payload.type,
        title: payload.title,
        message: payload.message,
        href: payload.href,
        orderId: payload.orderId,
        paymentId: payload.paymentId,
      })),
      skipDuplicates: true,
    });
    return result.count;
  });
};

export const notifyAdminsSafely = async (notification) => {
  try {
    await createAdminNotification(prisma, notification);
  } catch (error) {
    console.error("ADMIN_NOTIFICATION_CREATE_FAILED", {
      eventKey: notification?.eventKey || null,
      errorType: error?.name || "Error",
    });
  }
};

const normalizeLimit = (value) => {
  const number = Number(value);
  return Number.isInteger(number) ? Math.min(Math.max(number, 1), 50) : 20;
};

const normalizeId = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
};

const notificationScope = (allowedTypes) => {
  if (allowedTypes === null || allowedTypes === undefined) return {};
  if (!Array.isArray(allowedTypes)) throw new TypeError("allowedTypes must be an array or null.");
  return { type: { in: [...new Set(allowedTypes.filter((value) => typeof value === "string"))] } };
};

export const getAdminNotifications = async (adminId, limitValue, allowedTypes = null) => {
  const recipientAdminId = normalizeId(adminId);
  if (!recipientAdminId) throw Object.assign(new Error("شناسه مدیر معتبر نیست."), { status: 401 });
  const take = normalizeLimit(limitValue);
  const scope = notificationScope(allowedTypes);
  const where = { recipientAdminId, ...scope };
  const [items, unreadCount] = await prisma.$transaction([
    prisma.adminNotification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      select: {
        id: true, type: true, title: true, message: true, href: true,
        orderId: true, paymentId: true, readAt: true, createdAt: true,
      },
    }),
    prisma.adminNotification.count({ where: { ...where, readAt: null } }),
  ]);
  return { items, unreadCount };
};

export const markAdminNotificationRead = async (adminId, notificationId, allowedTypes = null) => {
  const recipientAdminId = normalizeId(adminId);
  if (!recipientAdminId) throw Object.assign(new Error("شناسه مدیر معتبر نیست."), { status: 401 });
  const id = normalizeId(notificationId);
  if (!id) {
    const error = new Error("شناسه اعلان معتبر نیست.");
    error.status = 400;
    throw error;
  }
  const result = await prisma.adminNotification.updateMany({
    where: { id, recipientAdminId, readAt: null, ...notificationScope(allowedTypes) },
    data: { readAt: new Date() },
  });
  return { updated: result.count === 1 };
};

export const markAllAdminNotificationsRead = async (adminId, allowedTypes = null) => {
  const recipientAdminId = normalizeId(adminId);
  if (!recipientAdminId) throw Object.assign(new Error("شناسه مدیر معتبر نیست."), { status: 401 });
  const result = await prisma.adminNotification.updateMany({
    where: { recipientAdminId, readAt: null, ...notificationScope(allowedTypes) },
    data: { readAt: new Date() },
  });
  return { updatedCount: result.count };
};
