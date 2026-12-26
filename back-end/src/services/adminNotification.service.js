import prisma from "../config/prisma.js";

export const createAdminNotification = async (tx, notification) => {
  const { eventKey, type, title, message, href = null, orderId = null, paymentId = null } = notification || {};
  if (!eventKey || !type || !title || !message) return;
  const recipients = await tx.user.findMany({
    where: { role: { in: ["ADMIN", "ADMIN_STAFF"] }, isActive: true, deletedAt: null },
    select: { id: true },
  });
  if (!recipients.length) return;
  await tx.adminNotification.createMany({
    data: recipients.map(({ id }) => ({
      eventKey, recipientAdminId: id, type, title, message, href, orderId, paymentId,
    })),
    skipDuplicates: true,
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

export const getAdminNotifications = async (adminId, limitValue) => {
  const recipientAdminId = normalizeId(adminId);
  if (!recipientAdminId) throw Object.assign(new Error("شناسه مدیر معتبر نیست."), { status: 401 });
  const take = normalizeLimit(limitValue);
  const [items, unreadCount] = await prisma.$transaction([
    prisma.adminNotification.findMany({
      where: { recipientAdminId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take,
      select: {
        id: true, type: true, title: true, message: true, href: true,
        orderId: true, paymentId: true, readAt: true, createdAt: true,
      },
    }),
    prisma.adminNotification.count({ where: { recipientAdminId, readAt: null } }),
  ]);
  return { items, unreadCount };
};

export const markAdminNotificationRead = async (adminId, notificationId) => {
  const recipientAdminId = normalizeId(adminId);
  if (!recipientAdminId) throw Object.assign(new Error("شناسه مدیر معتبر نیست."), { status: 401 });
  const id = normalizeId(notificationId);
  if (!id) {
    const error = new Error("شناسه اعلان معتبر نیست.");
    error.status = 400;
    throw error;
  }
  const result = await prisma.adminNotification.updateMany({
    where: { id, recipientAdminId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updated: result.count === 1 };
};

export const markAllAdminNotificationsRead = async (adminId) => {
  const recipientAdminId = normalizeId(adminId);
  if (!recipientAdminId) throw Object.assign(new Error("شناسه مدیر معتبر نیست."), { status: 401 });
  const result = await prisma.adminNotification.updateMany({
    where: { recipientAdminId, readAt: null },
    data: { readAt: new Date() },
  });
  return { updatedCount: result.count };
};
