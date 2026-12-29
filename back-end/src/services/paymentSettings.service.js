import prisma from "../config/prisma.js";
import { config } from "../config/env.js";
import { encryptPaymentSecret, decryptPaymentSecret } from "../utils/paymentSettings.crypto.js";

const SETTINGS_ID = 1;
const MERCHANT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CALLBACK_PATH = "/api/payments/callback";
const fail = (status, message) => Object.assign(new Error(message), { status });
const validMerchantId = (value) => typeof value === "string" && MERCHANT_ID_RE.test(value.trim());

const normalizeCallback = (value, environment) => {
  if (typeof value !== "string" || !value.trim()) return null;
  let url;
  try { url = new URL(value.trim()); } catch { throw fail(400, "آدرس Callback معتبر نیست."); }
  const localSandbox = environment === "SANDBOX" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== CALLBACK_PATH ||
      (url.protocol !== "https:" && !(localSandbox && url.protocol === "http:"))) {
    throw fail(400, "Callback باید HTTPS و دقیقاً به مسیر /api/payments/callback ختم شود.");
  }
  if (config.IS_STAGING && url.origin !== "https://staging-api.persoona.ir") {
    throw fail(400, "Callback محیط Staging باید دقیقاً روی https://staging-api.persoona.ir باشد.");
  }
  return url.toString();
};

const decryptStoredMerchant = (row) => {
  if (row?.merchantIdCiphertext) return decryptPaymentSecret(row.merchantIdCiphertext);
  return typeof row?.merchantId === "string" ? row.merchantId.trim() : "";
};

export const getPaymentSettings = async () => {
  let row = await prisma.paymentSettings.findUnique({ where: { id: SETTINGS_ID } });
  if (!row) return null;

  // Encrypt a legacy plaintext Merchant ID once the server key is provisioned.
  // The conditional update makes concurrent readers safe; only one wins.
  if (row.merchantId && !row.merchantIdCiphertext && config.PAYMENT_SETTINGS_ENCRYPTION_KEY) {
    const legacyValue = row.merchantId.trim();
    const ciphertext = encryptPaymentSecret(legacyValue);
    const migrated = await prisma.paymentSettings.updateMany({
      where: { id: SETTINGS_ID, merchantId: row.merchantId, merchantIdCiphertext: null },
      data: { merchantId: null, merchantIdCiphertext: ciphertext },
    });
    if (migrated.count === 1) {
      row = { ...row, merchantId: null, merchantIdCiphertext: ciphertext };
    } else {
      row = await prisma.paymentSettings.findUnique({ where: { id: SETTINGS_ID } });
    }
  }

  if (!row) return null;
  return { ...row, merchantId: decryptStoredMerchant(row) };
};

const mask = (value) => !value ? null : value.length <= 8 ? "••••" : `${value.slice(0, 4)}••••••••${value.slice(-4)}`;

export const getAdminPaymentSettings = async () => {
  const row = await getPaymentSettings();
  const merchantId = row?.merchantId ?? "";
  // Staging callback is pinned to its dedicated API origin; ignore stale DB values.
  const callbackUrl = config.IS_STAGING
    ? config.PAYMENT_CALLBACK_URL
    : row?.callbackUrl || config.PAYMENT_CALLBACK_URL || "";
  const environment = row?.environment || (config.ZARINPAL_SANDBOX ? "SANDBOX" : "PRODUCTION");
  let callbackValid = false;
  try { callbackValid = Boolean(normalizeCallback(callbackUrl, environment)); } catch { callbackValid = false; }
  const configured = Boolean(row?.provider === "ZARINPAL" && validMerchantId(merchantId) && callbackValid);
  const policyAllows = environment === "SANDBOX"
    ? config.IS_STAGING || config.NODE_ENV !== "production"
    : config.NODE_ENV === "production" && config.ZARINPAL_LIVE_PAYMENTS_ALLOWED;
  return {
    provider: "ZARINPAL",
    merchantIdMasked: mask(merchantId),
    hasMerchantId: Boolean(merchantId),
    callbackUrl,
    callbackLocked: config.IS_STAGING,
    callbackExpected: config.IS_STAGING ? config.PAYMENT_CALLBACK_URL : null,
    serverIpVerification: { status: "UNVERIFIED", verified: false, reason: "NOT_SUPPORTED_BY_CURRENT_API" },
    environment,
    isEnabled: row?.isEnabled === true && configured && policyAllows,
    configured,
    serverPolicyAllows: policyAllows,
    status: !configured ? "INCOMPLETE" : !policyAllows ? "BLOCKED_BY_SERVER_POLICY" : !row?.isEnabled ? "DISABLED" : "READY",
    updatedAt: row?.updatedAt ?? null,
  };
};

export const getPublicPaymentAvailability = async () => {
  // This public read is deliberately side-effect free: it must never trigger the
  // legacy merchant-ID encryption migration while checking payment availability.
  const row = await prisma.paymentSettings.findUnique({ where: { id: SETTINGS_ID } });
  const environment = row?.environment || (config.ZARINPAL_SANDBOX ? "SANDBOX" : "PRODUCTION");

  let merchantConfigured = false;
  try {
    merchantConfigured = validMerchantId(decryptStoredMerchant(row));
  } catch {
    merchantConfigured = false;
  }

  let callbackConfigured = false;
  try {
    const callbackUrl = config.IS_STAGING
      ? config.PAYMENT_CALLBACK_URL
      : row?.callbackUrl || config.PAYMENT_CALLBACK_URL || "";
    callbackConfigured = Boolean(normalizeCallback(callbackUrl, environment));
  } catch {
    callbackConfigured = false;
  }

  const policyAllows = environment === "SANDBOX"
    ? config.IS_STAGING || config.NODE_ENV !== "production"
    : config.NODE_ENV === "production" && config.ZARINPAL_LIVE_PAYMENTS_ALLOWED;
  const zarinpalAvailable = Boolean(
    row?.provider === "ZARINPAL" &&
    row?.isEnabled === true &&
    merchantConfigured &&
    callbackConfigured &&
    policyAllows
  );

  // Do not disclose merchant configuration details or internal policy state.
  return {
    zarinpalAvailable,
    environment: zarinpalAvailable ? environment : null,
  };
};

export const getRuntimePaymentSettings = async () => {
  const row = await getPaymentSettings();
  const merchantId = row?.merchantId ?? "";
  const environment = row?.environment || (config.ZARINPAL_SANDBOX ? "SANDBOX" : "PRODUCTION");
  // Never let a stale or edited Production callback escape the Staging boundary.
  const callbackUrl = normalizeCallback(
    config.IS_STAGING ? config.PAYMENT_CALLBACK_URL : row?.callbackUrl || config.PAYMENT_CALLBACK_URL,
    environment,
  );
  const policyAllows = environment === "SANDBOX"
    ? config.IS_STAGING || config.NODE_ENV !== "production"
    : config.NODE_ENV === "production" && config.ZARINPAL_LIVE_PAYMENTS_ALLOWED;
  if (row?.provider !== "ZARINPAL" || !validMerchantId(merchantId)) throw fail(503, "تنظیمات پذیرنده زرین‌پال کامل نیست.");
  if (!callbackUrl) throw fail(503, "آدرس Callback تنظیم نشده است.");
  if (row?.isEnabled !== true) throw fail(503, "پرداخت آنلاین از پنل مدیریت غیرفعال است.");
  if (!policyAllows) throw fail(503, "این حالت پرداخت طبق سیاست امنیتی سرور مجاز نیست.");
  return { merchantId, callbackUrl, environment, sandbox: environment === "SANDBOX" };
};

export const updatePaymentSettings = async (input = {}, adminId) => {
  const allowedKeys = new Set(["merchantId", "clearMerchantId", "confirmation", "callbackUrl", "environment", "isEnabled"]);
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some((key) => !allowedKeys.has(key))) {
    throw fail(400, "فیلد تنظیماتی ناشناخته یا نامعتبر ارسال شده است.");
  }
  const current = await prisma.paymentSettings.findUnique({ where: { id: SETTINGS_ID } });
  const nextEnvironment = input.environment ?? current?.environment ?? (config.ZARINPAL_SANDBOX ? "SANDBOX" : "PRODUCTION");
  if (!["SANDBOX", "PRODUCTION"].includes(nextEnvironment)) throw fail(400, "حالت درگاه معتبر نیست.");
  if (config.IS_STAGING && nextEnvironment !== "SANDBOX") throw fail(403, "محیط Staging فقط مجاز به استفاده از Sandbox است.");

  let encrypted = current?.merchantIdCiphertext ?? null;
  let legacyMerchant = current?.merchantId ?? null;
  if (input.merchantId !== undefined) {
    if (!validMerchantId(input.merchantId)) throw fail(400, "Merchant ID باید UUID معتبر زرین‌پال باشد.");
    encrypted = encryptPaymentSecret(input.merchantId.trim());
    legacyMerchant = null;
  }
  if (input.clearMerchantId === true) {
    if (input.confirmation !== "DELETE MERCHANT ID") throw fail(400, "برای حذف شناسه پذیرنده، تأیید صریح لازم است.");
    encrypted = null;
    legacyMerchant = null;
  } else if (input.clearMerchantId !== undefined && input.clearMerchantId !== false) {
    throw fail(400, "درخواست حذف شناسه معتبر نیست.");
  }

  const nextCallback = config.IS_STAGING
    ? normalizeCallback(config.PAYMENT_CALLBACK_URL, nextEnvironment)
    : input.callbackUrl === undefined
      ? current?.callbackUrl || config.PAYMENT_CALLBACK_URL || null
      : normalizeCallback(input.callbackUrl, nextEnvironment);
  if (config.IS_STAGING && input.callbackUrl !== undefined &&
      normalizeCallback(input.callbackUrl, nextEnvironment) !== nextCallback) {
    throw fail(400, "Callback محیط Staging قابل تغییر نیست و باید از دامنه اختصاصی Staging استفاده کند.");
  }
  const configChanged = input.merchantId !== undefined || input.clearMerchantId === true ||
    input.callbackUrl !== undefined || input.environment !== undefined;
  const nextEnabled = input.isEnabled === undefined ? (configChanged ? false : current?.isEnabled ?? false) : input.isEnabled;
  if (typeof nextEnabled !== "boolean") throw fail(400, "وضعیت فعال‌سازی معتبر نیست.");

  const merchantForValidation = encrypted ? decryptPaymentSecret(encrypted) : legacyMerchant || "";
  if (nextEnabled) {
    if (!validMerchantId(merchantForValidation) || !nextCallback) throw fail(400, "برای فعال‌سازی، Merchant ID و Callback معتبر لازم است.");
    if (nextEnvironment === "PRODUCTION" && !(config.NODE_ENV === "production" && config.ZARINPAL_LIVE_PAYMENTS_ALLOWED)) throw fail(403, "سرور اجازه فعال‌سازی پرداخت Production را نداده است.");
    if (nextEnvironment === "SANDBOX" && config.NODE_ENV === "production" && !config.IS_STAGING) throw fail(403, "Sandbox فقط در محیط Staging مستقل مجاز است.");
  }

  return prisma.$transaction(async (tx) => {
    const saved = await tx.paymentSettings.upsert({
      where: { id: SETTINGS_ID },
      create: { id: SETTINGS_ID, provider: "ZARINPAL", merchantId: legacyMerchant, merchantIdCiphertext: encrypted, environment: nextEnvironment, callbackUrl: nextCallback, isEnabled: nextEnabled },
      update: { provider: "ZARINPAL", merchantId: legacyMerchant, merchantIdCiphertext: encrypted, environment: nextEnvironment, callbackUrl: nextCallback, isEnabled: nextEnabled },
    });
    const changed = ["merchantId", "clearMerchantId", "callbackUrl", "environment", "isEnabled"].filter((key) => input[key] !== undefined);
    await tx.adminAuditLog.create({
      data: { adminId: Number(adminId), action: "PAYMENT_SETTINGS_UPDATED", targetType: "PAYMENT_SETTINGS", targetId: SETTINGS_ID,
        details: { changed, environment: nextEnvironment, isEnabled: nextEnabled } },
    });
    return saved;
  });
};

export const revealPaymentMerchantId = async (adminId) => {
  const row = await getPaymentSettings();
  const merchantId = row?.merchantId ?? "";
  if (!merchantId) throw fail(404, "شناسه پذیرنده ثبت نشده است.");
  await prisma.adminAuditLog.create({
    data: { adminId: Number(adminId), action: "PAYMENT_SETTINGS_SECRET_REVEALED", targetType: "PAYMENT_SETTINGS", targetId: SETTINGS_ID, details: { field: "merchantId" } },
  });
  return merchantId;
};
