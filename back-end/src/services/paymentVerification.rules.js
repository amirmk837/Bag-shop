// Detect changes to immutable gateway-critical fields between Verify and commit.
export const isPaymentVerificationSnapshotValid = (initial, current) =>
  Boolean(
    initial &&
      current &&
      initial.id === current.id &&
      initial.orderId === current.orderId &&
      initial.authority === current.authority &&
      initial.amountRial === current.amountRial &&
      initial.merchantIdSnapshot === current.merchantIdSnapshot,
  );
