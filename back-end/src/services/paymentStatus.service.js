import prisma from "../config/prisma.js";

const createPaymentStatusError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

export const createCustomerPaymentStatusService = ({ prismaClient = prisma } = {}) => {
  const getCustomerPaymentStatus = async ({ userId, orderId }) => {
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      throw createPaymentStatusError(401, "کاربر معتبر نیست.");
    }

    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      throw createPaymentStatusError(400, "شماره سفارش معتبر نیست.");
    }

    // Ownership is part of the database predicate, not a post-fetch check.
    const order = await prismaClient.order.findFirst({
      where: {
        id: orderId,
        userId,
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
      throw createPaymentStatusError(404, "سفارش پیدا نشد.");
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

  return { getCustomerPaymentStatus };
};

const paymentStatusService = createCustomerPaymentStatusService();
export const getCustomerPaymentStatus = (args) =>
  paymentStatusService.getCustomerPaymentStatus(args);
