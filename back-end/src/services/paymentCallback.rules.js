// A callback is only considered verified when Zarinpal's Verify response
// contains an accepted code and a non-empty reference id.
export const getPaymentVerificationDecision = (verification) => {
  const verificationCode = Number(verification?.code);
  const referenceId =
    verification?.refId != null ? String(verification.refId).trim() : "";
  const verified = [100, 101].includes(verificationCode) && Boolean(referenceId);

  return { verified, verificationCode, referenceId };
};
