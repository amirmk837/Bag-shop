// A callback is only considered verified when Zarinpal's Verify response
// contains an accepted code and a non-empty reference id.
export const getPaymentVerificationDecision = (verification) => {
  const verificationCode = Number(verification?.code);
  const referenceId =
    verification?.refId != null ? String(verification.refId).trim() : "";
  const verified = [100, 101].includes(verificationCode) && Boolean(referenceId);

  return { verified, verificationCode, referenceId };
};

// A late non-OK browser redirect must not contradict a payment already
// verified by the gateway. Only unresolved payments produce rejection events.
export const getRejectedCallbackDecision = (payment) => ({
  alreadyPaid: payment?.status === "PAID",
  shouldNotify: Boolean(payment) && payment.status !== "PAID",
});
