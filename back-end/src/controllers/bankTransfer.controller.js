import fs from "node:fs";
import { recordAdminAudit } from "../services/adminAudit.service.js";
import {
  createBankTransferAccount, getBankTransferReviewQueue, getBankTransferSettings, getCustomerBankTransferStatus,
  getCustomerPrivateReceiptPath, getPrivateReceiptPath, listActiveBankTransferAccounts, listBankTransferAccounts,
  reviewBankTransfer, startBankTransferOrder, submitBankTransferReceipt, updateBankTransferAccount, updateBankTransferSettings,
} from "../services/bankTransfer.service.js";

const sendError = (res, error, fallback) => {
  const status = Number.isInteger(error?.status)
    ? error.status
    : ["P2002", "P2034"].includes(error?.code)
      ? 409
      : 500;
  const message = Number.isInteger(error?.status)
    ? error.message
    : error?.code === "P2034"
      ? "این عملیات هم‌زمان تغییر کرده است؛ دوباره تلاش کنید."
      : error?.code === "P2002"
        ? "این اطلاعات قبلاً ثبت شده است."
        : fallback;
  return res.status(status).json({ success: false, message });
};

export const getBankTransferSettingsController = async (_req, res) => {
  try { return res.json({ success: true, data: await getBankTransferSettings() }); }
  catch (error) { return sendError(res, error, "دریافت ساعات بررسی رسیدها ناموفق بود."); }
};

export const updateBankTransferSettingsController = async (req, res) => {
  try {
    const data = await updateBankTransferSettings(req.body, req.user.id);
    await recordAdminAudit({ adminId: req.user.id, action: "BANK_TRANSFER_SETTINGS_UPDATED", targetType: "BANK_TRANSFER_SETTINGS", targetId: 1, details: { reviewHoursText: data.reviewHoursText } });
    return res.json({ success: true, data });
  } catch (error) { return sendError(res, error, "ذخیره ساعات بررسی رسیدها ناموفق بود."); }
};

export const getActiveBankTransferAccounts = async (_req, res) => {
  try { return res.json({ success: true, items: await listActiveBankTransferAccounts() }); }
  catch (error) { return sendError(res, error, "دریافت حساب‌های مقصد ناموفق بود."); }
};

export const startBankTransferOrderController = async (req, res) => {
  try { return res.status(201).json({ success: true, data: await startBankTransferOrder(req.user.id, req.body?.shippingMethodId, req.body?.accountId) }); }
  catch (error) { return sendError(res, error, "ایجاد سفارش کارت‌به‌کارت ناموفق بود."); }
};

export const submitBankTransferReceiptController = async (req, res) => {
  try {
    const data = await submitBankTransferReceipt(req.user.id, req.params.paymentId, req.privateReceiptFile, req.body?.note);
    return res.status(201).json({ success: true, message: "رسید برای بررسی ثبت شد.", data });
  } catch (error) {
    if (req.privateReceiptFile?.path) await import("node:fs/promises").then(({ unlink }) => unlink(req.privateReceiptFile.path).catch(() => {}));
    return sendError(res, error, "ثبت رسید پرداخت ناموفق بود.");
  }
};

export const getCustomerBankTransferStatusController = async (req, res) => {
  try { return res.json({ success: true, data: await getCustomerBankTransferStatus(req.user.id, req.params.paymentId) }); }
  catch (error) { return sendError(res, error, "دریافت وضعیت پرداخت ناموفق بود."); }
};

export const getBankTransferAccountsAdminController = async (_req, res) => {
  try { return res.json({ success: true, items: await listBankTransferAccounts() }); }
  catch (error) { return sendError(res, error, "دریافت حساب‌های بانکی ناموفق بود."); }
};

export const createBankTransferAccountController = async (req, res) => {
  try {
    const data = await createBankTransferAccount(req.body, req.user.id);
    await recordAdminAudit({ adminId: req.user.id, action: "BANK_TRANSFER_ACCOUNT_CREATED", targetType: "BANK_TRANSFER_ACCOUNT", targetId: data.id, details: { bankName: data.bankName, cardLast4: data.cardNumber.slice(-4) } });
    return res.status(201).json({ success: true, data });
  } catch (error) { return sendError(res, error, "ایجاد حساب بانکی ناموفق بود."); }
};

export const updateBankTransferAccountController = async (req, res) => {
  try {
    const data = await updateBankTransferAccount(req.params.accountId, req.body);
    await recordAdminAudit({ adminId: req.user.id, action: "BANK_TRANSFER_ACCOUNT_UPDATED", targetType: "BANK_TRANSFER_ACCOUNT", targetId: data.id, details: { bankName: data.bankName, cardLast4: data.cardNumber.slice(-4), isActive: data.isActive } });
    return res.json({ success: true, data });
  } catch (error) { return sendError(res, error, "ویرایش حساب بانکی ناموفق بود."); }
};

export const getBankTransferReviewQueueController = async (req, res) => {
  try { return res.json({ success: true, ...(await getBankTransferReviewQueue(req.query)) }); }
  catch (error) { return sendError(res, error, "دریافت صف بررسی رسیدها ناموفق بود."); }
};

export const reviewBankTransferController = async (req, res) => {
  try {
    const data = await reviewBankTransfer(req.params.submissionId, req.body?.decision, req.body?.reason, req.user.id);
    return res.json({ success: true, message: data.paymentStatus === "PAID" ? "پرداخت تأیید و سفارش پرداخت‌شده شد." : "رسید رد شد.", data });
  } catch (error) { return sendError(res, error, "بررسی رسید ناموفق بود."); }
};

export const getBankTransferReceiptController = async (req, res) => {
  try {
    const receipt = await getPrivateReceiptPath(req.params.submissionId);
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type(receipt.mimeType);
    return fs.createReadStream(receipt.path).on("error", () => {
      if (!res.headersSent) res.status(404).json({ success: false, message: "فایل رسید پیدا نشد." });
      else res.destroy();
    }).pipe(res);
  } catch (error) { return sendError(res, error, "دریافت امن رسید ناموفق بود."); }
};

export const getCustomerBankTransferReceiptController = async (req, res) => {
  try {
    const receipt = await getCustomerPrivateReceiptPath(req.user.id, req.params.paymentId);
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type(receipt.mimeType);
    return fs.createReadStream(receipt.path).on("error", () => {
      if (!res.headersSent) res.status(404).json({ success: false, message: "فایل رسید پیدا نشد." });
      else res.destroy();
    }).pipe(res);
  } catch (error) { return sendError(res, error, "دریافت رسید پرداخت ناموفق بود."); }
};
