import { createHash } from "node:crypto";

export const validatePaymentIdempotencyKey = (value) => {
  if (typeof value !== "string") {
    throw Object.assign(new Error("شناسه یکتای درخواست پرداخت الزامی است."), { status: 400 });
  }

  const key = value.trim();
  if (!/^[A-Za-z0-9._:-]{16,80}$/.test(key)) {
    throw Object.assign(new Error("شناسه یکتای درخواست پرداخت معتبر نیست."), { status: 400 });
  }

  return key;
};

export const createPaymentRequestFingerprint = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
