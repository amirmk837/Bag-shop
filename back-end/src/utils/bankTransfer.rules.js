export const normalizeBankCardNumber = (value) => String(value || "").replace(/[\s-]/g, "");

export const validateBankTransferAccountInput = (input) => {
  const bankName = typeof input?.bankName === "string" ? input.bankName.trim() : "";
  const accountHolder = typeof input?.accountHolder === "string" ? input.accountHolder.trim() : "";
  const cardNumber = normalizeBankCardNumber(input?.cardNumber);
  const sortOrder = input?.sortOrder === undefined ? 0 : Number(input.sortOrder);
  if (!bankName || bankName.length > 80 || !accountHolder || accountHolder.length > 120 ||
      !/^\d{16}$/.test(cardNumber) || !Number.isSafeInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) {
    throw new Error("اطلاعات حساب مقصد معتبر نیست.");
  }
  return { bankName, accountHolder, cardNumber, sortOrder };
};

export const detectBankTransferReceiptMime = (buffer) => {
  if (!Buffer.isBuffer(buffer)) return null;
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return "image/png";
  if (buffer.length >= 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp" && ["avif", "avis"].includes(buffer.toString("ascii", 8, 12))) return "image/avif";
  return null;
};

export const isValidPrivateReceiptStorageKey = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.(?:jpg|png|webp|avif)$/.test(value);
