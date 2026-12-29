import fs from "node:fs";
import {
  createBankTransferAccount, getBankTransferReviewQueue, getBankTransferSettings, getCustomerBankTransferStatus,
  getCustomerPrivateReceiptPath, getPrivateReceiptPath, listActiveBankTransferAccounts, listBankTransferAccounts,
  deleteBankTransferRequest, reviewBankTransfer, submitBankTransferReceipt, updateBankTransferAccount, updateBankTransferSettings,
} from "../services/bankTransfer.service.js";
import {
  startBankTransferCheckout, submitBankTransferCheckoutReceipt, getBankTransferCheckoutStatus,
  getBankTransferCheckoutReviewQueue, getBankTransferCheckoutReceiptPath, reviewBankTransferCheckout,
} from "../services/bankTransferCheckout.service.js";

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
    return res.json({ success: true, data });
  } catch (error) { return sendError(res, error, "ذخیره ساعات بررسی رسیدها ناموفق بود."); }
};

export const getActiveBankTransferAccounts = async (_req, res) => {
  try { return res.json({ success: true, items: await listActiveBankTransferAccounts() }); }
  catch (error) { return sendError(res, error, "دریافت حساب‌های مقصد ناموفق بود."); }
};

export const startBankTransferOrderController = async (req, res) => {
  try {
    const data = await startBankTransferCheckout(req.user.id, req.body?.shippingMethodId, req.body?.accountId, req.get("Idempotency-Key"));
    return res.status(201).json({ success: true, data });
  } catch (error) { return sendError(res, error, "شروع پرداخت کارت‌به‌کارت ناموفق بود."); }
};

export const submitBankTransferCheckoutReceiptController = async (req, res) => {
  try {
    const data = await submitBankTransferCheckoutReceipt(req.user.id, req.params.checkoutAttemptId, req.privateReceiptFile, req.body?.note);
    return res.status(201).json({ success: true, message: "رسید برای بررسی ثبت شد.", data });
  } catch (error) {
    if (req.privateReceiptFile?.path) await import("node:fs/promises").then(({ unlink }) => unlink(req.privateReceiptFile.path).catch(() => {}));
    return sendError(res, error, "ثبت رسید پرداخت ناموفق بود.");
  }
};

export const getBankTransferCheckoutStatusController = async (req, res) => {
  try {
    const data = await getBankTransferCheckoutStatus(req.user.id, req.params.checkoutAttemptId);
    return res.json({ success: true, data });
  } catch (error) { return sendError(res, error, "دریافت وضعیت پرداخت ناموفق بود."); }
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
    return res.status(201).json({ success: true, data });
  } catch (error) { return sendError(res, error, "ایجاد حساب بانکی ناموفق بود."); }
};

export const updateBankTransferAccountController = async (req, res) => {
  try {
    const data = await updateBankTransferAccount(req.params.accountId, req.body, req.user.id);
    return res.json({ success: true, data });
  } catch (error) { return sendError(res, error, "ویرایش حساب بانکی ناموفق بود."); }
};

export const getBankTransferReviewQueueController = async (req, res) => {
  try {
    const pageSize = Math.min(Math.max(Number(req.query?.pageSize) || 20, 1), 100);
    const page = Math.min(Math.max(Number(req.query?.page) || 1, 1), Math.max(1, Math.floor(1000 / pageSize)));
    const take = page * pageSize;
    const [legacy, checkout] = await Promise.all([
      getBankTransferReviewQueue({ page: 1, pageSize: take }),
      getBankTransferCheckoutReviewQueue({ limit: take }),
    ]);
    const items = [...legacy.items, ...checkout.items].sort((a, b) => {
      const aTime = new Date(a.createdAt || a.payment?.order?.createdAt || 0).getTime();
      const bTime = new Date(b.createdAt || b.payment?.order?.createdAt || 0).getTime();
      return bTime - aTime || Number(b.id) - Number(a.id);
    });
    const total = legacy.pagination.total + checkout.total;
    const offset = (page - 1) * pageSize;
    return res.json({
      success: true,
      items: items.slice(offset, offset + pageSize),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  } catch (error) { return sendError(res, error, "دریافت صف بررسی رسیدها ناموفق بود."); }
};

export const getBankTransferCheckoutReceiptController = async (req, res) => {
  try {
    const receipt = await getBankTransferCheckoutReceiptPath(req.params.submissionId);
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type(receipt.mimeType);
    return fs.createReadStream(receipt.path).on("error", () => {
      if (!res.headersSent) res.status(404).json({ success: false, message: "فایل رسید پیدا نشد." });
      else res.destroy();
    }).pipe(res);
  } catch (error) { return sendError(res, error, "دریافت امن رسید ناموفق بود."); }
};

export const reviewBankTransferCheckoutController = async (req, res) => {
  try {
    const data = await reviewBankTransferCheckout(req.params.submissionId, req.body?.decision, req.body?.reason, req.user.id);
    const message = data.paymentStatus === "NEEDS_REVIEW"
      ? "واریز تأیید شد، اما سفارش ساخته نشد و تعیین‌تکلیف دستی وجه لازم است."
      : data.paymentStatus === "PAID"
        ? "پرداخت تأیید شد و سفارش پس از بررسی رسید ایجاد شد."
        : "رسید رد شد؛ مشتری می‌تواند رسید اصلاح‌شده ارسال کند.";
    return res.json({ success: true, message, data });
  } catch (error) { return sendError(res, error, "بررسی رسید ناموفق بود."); }
};

export const reviewBankTransferController = async (req, res) => {
  try {
    const data = await reviewBankTransfer(req.params.submissionId, req.body?.decision, req.body?.reason, req.user.id);
    return res.json({ success: true, message: data.paymentStatus === "PAID" ? "پرداخت تأیید و سفارش پرداخت‌شده شد." : "رسید رد شد.", data });
  } catch (error) { return sendError(res, error, "بررسی رسید ناموفق بود."); }
};

export const deleteBankTransferRequestController = async (req, res) => {
  try {
    const data = await deleteBankTransferRequest(req.params.paymentId, req.user.id);
    return res.json({ success: true, message: "درخواست کارت‌به‌کارت و اطلاعات وابسته حذف شد.", data });
  } catch (error) {
    return sendError(res, error, "حذف کامل درخواست کارت‌به‌کارت ناموفق بود.");
  }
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
