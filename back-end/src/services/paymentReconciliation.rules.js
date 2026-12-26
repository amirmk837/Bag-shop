export const UNSENT_PAYMENT_MIN_AGE_MS = 15 * 60 * 1000;

export const getUnsentPaymentExpiryEligibility = (payment, now = new Date()) => {
  if (
    !payment ||
    payment.status !== "CREATED" ||
    payment.authority ||
    payment.orderStatus !== "PENDING"
  ) {
    return {
      eligible: false,
      reason:
        payment?.orderStatus !== "PENDING"
          ? "ORDER_NOT_PENDING"
          : "NOT_UNSENT",
    };
  }

  const createdAt = new Date(payment.createdAt);
  const currentTime = new Date(now);
  if (
    !Number.isFinite(createdAt.getTime()) ||
    !Number.isFinite(currentTime.getTime())
  ) {
    return { eligible: false, reason: "INVALID_CREATED_AT" };
  }

  if (currentTime.getTime() - createdAt.getTime() < UNSENT_PAYMENT_MIN_AGE_MS) {
    return { eligible: false, reason: "TOO_YOUNG" };
  }

  return { eligible: true, reason: null };
};
