export const MAX_DATABASE_INT = 2147483647;
export const MAX_ORDER_AMOUNT_TOMAN = Math.floor(MAX_DATABASE_INT / 10);

// Order totals are stored in Toman (BigInt); Zarinpal expects Rial in a
// PostgreSQL INTEGER-backed Payment.amountRial field.
export const toZarinpalAmountRial = (storedTotalAmount) => {
  let totalAmount;
  try {
    if (typeof storedTotalAmount === "bigint") {
      totalAmount = Number(storedTotalAmount);
    } else if (typeof storedTotalAmount === "number" || typeof storedTotalAmount === "string") {
      totalAmount = Number(storedTotalAmount);
    } else {
      return null;
    }
  } catch {
    return null;
  }

  const amountRial = totalAmount * 10;
  if (
    !Number.isSafeInteger(totalAmount) ||
    totalAmount <= 0 ||
    totalAmount > MAX_ORDER_AMOUNT_TOMAN ||
    !Number.isSafeInteger(amountRial) ||
    amountRial <= 0 ||
    amountRial > MAX_DATABASE_INT
  ) {
    return null;
  }

  return amountRial;
};
