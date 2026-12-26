const createPaymentGuardError = (status, message) => {
  const error = new Error(message);
  error.status = status;
  return error;
};

/**
 * Serialize payment creation per customer and reject a second unresolved order.
 * Must run inside the same database transaction that creates the order/payment.
 */
export const assertNoPendingCustomerPayment = async (tx, userId) => {
  const lockedUsers = await tx.$queryRaw`
    SELECT "id"
    FROM "User"
    WHERE "id" = ${userId}
    FOR UPDATE
  `;

  if (!lockedUsers || lockedUsers.length === 0) {
    throw createPaymentGuardError(404, "کاربر پیدا نشد.");
  }

  const pendingPayment = await tx.payment.findFirst({
    where: {
      provider: "ZARINPAL",
      status: { in: ["CREATED", "REQUESTING", "REQUESTED"] },
      order: { userId, status: "PENDING" },
    },
    select: { id: true, orderId: true, status: true },
    orderBy: { createdAt: "desc" },
  });

  if (pendingPayment) {
    throw createPaymentGuardError(
      409,
      `سفارش شماره ${pendingPayment.orderId} هنوز تعیین تکلیف نشده است. ابتدا وضعیت پرداخت قبلی را بررسی کنید.`,
    );
  }

  return true;
};
