export const STALE_PAYMENT_THRESHOLDS_MS = Object.freeze({
  CREATED: 2 * 60 * 1000,
  REQUESTING: 5 * 60 * 1000,
  REQUESTED: 30 * 60 * 1000,
});

export const classifyStalePayment = (payment, now = Date.now()) => {
  if (
    !payment ||
    !Number.isSafeInteger(Number(payment.id)) || Number(payment.id) < 1 ||
    !Number.isSafeInteger(Number(payment.orderId)) || Number(payment.orderId) < 1
  ) return null;
  const thresholdMs = STALE_PAYMENT_THRESHOLDS_MS[payment.status];
  if (!thresholdMs) return null;

  const updatedAt = new Date(payment.updatedAt).getTime();
  const currentTime = new Date(now).getTime();
  if (!Number.isFinite(updatedAt) || !Number.isFinite(currentTime)) return null;

  const ageMs = Math.max(0, currentTime - updatedAt);
  if (ageMs < thresholdMs) return null;

  return {
    paymentId: Number(payment.id),
    orderId: Number(payment.orderId),
    status: payment.status,
    ageMs,
    thresholdMs,
    eventKey: `payment:${Number(payment.id)}:stale:${payment.status}`,
  };
};
