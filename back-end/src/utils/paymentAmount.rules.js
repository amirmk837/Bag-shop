const MAX_DATABASE_INT = 2147483647;
export const MAX_ORDER_AMOUNT_TOMAN = Math.floor(MAX_DATABASE_INT / 10);

export const toSafeRialAmount = (storedTotalAmount) => {
  const totalAmount = typeof storedTotalAmount === "bigint"
    ? Number(storedTotalAmount)
    : Number(storedTotalAmount);
  const amountRial = totalAmount * 10;
  if (
    !Number.isSafeInteger(totalAmount) ||
    totalAmount <= 0 ||
    totalAmount > MAX_ORDER_AMOUNT_TOMAN ||
    !Number.isSafeInteger(amountRial) ||
    amountRial <= 0 ||
    amountRial > MAX_DATABASE_INT
  ) return null;
  return amountRial;
};

export const getVerifiedZarinpalReference = (verification) => {
  const code = Number(verification?.code);
  const reference = verification?.refId == null ? "" : String(verification.refId).trim();
  return [100, 101].includes(code) && reference ? reference : null;
};
