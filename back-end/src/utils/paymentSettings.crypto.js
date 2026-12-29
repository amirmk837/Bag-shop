import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { config } from "../config/env.js";

const getKey = () => {
  const encoded = config.PAYMENT_SETTINGS_ENCRYPTION_KEY;
  if (!encoded) {
    const error = new Error("کلید رمزنگاری تنظیمات پرداخت روی سرور پیکربندی نشده است.");
    error.status = 503;
    throw error;
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) {
    const error = new Error("کلید رمزنگاری تنظیمات پرداخت معتبر نیست.");
    error.status = 503;
    throw error;
  }
  return key;
};

export const encryptPaymentSecret = (value) => {
  if (typeof value !== "string" || !value) throw new TypeError("Payment secret must be a non-empty string.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
};

export const decryptPaymentSecret = (payload) => {
  if (typeof payload !== "string") throw new TypeError("Encrypted payment secret is invalid.");
  const [version, ivText, tagText, ciphertextText, extra] = payload.split(".");
  if (version !== "v1" || !ivText || !tagText || !ciphertextText || extra !== undefined) throw new Error("Encrypted payment secret format is invalid.");
  const decipher = createDecipheriv("aes-256-gcm", getKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
};
