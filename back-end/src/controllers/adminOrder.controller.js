import { reconcileRequestedPaymentById, reconcileRequestedCheckoutPaymentById } from "../services/paymentCallback.service.js";
import { getAdminAuditLogs } from "../services/adminAudit.service.js";

import {
  getPaymentReconciliationQueue,
  recordManualCheckoutRefund,
  expireUnsentPayment,
  expireUnsentCheckoutPaymentAttempt,
  getAdminOrderDetail,
  getAdminOrders,
  updateAdminOrderStatus,
  updateAdminOrderShipping,
  softDeleteAdminOrder,
  restoreAdminOrderFromTrash,
} from "../services/adminOrder.service.js";
import {
  archiveAdminOrder,
  restoreAdminOrder,
  updateAdminOrderItemInventoryReturn,
  resolveInventoryReturnIssue,
} from "../services/orderLifecycle.service.js";

// =========================================
// GET PAYMENT RECONCILIATION QUEUE
// =========================================

export const getPaymentReconciliationQueueController = async (req, res) => {
  try {
    const result = await getPaymentReconciliationQueue({
      page: req.query.page,
      pageSize: req.query.pageSize,
    });

    return res.status(200).json({
      success: true,
      message: "پرداخت‌های نیازمند بررسی دریافت شدند.",
      ...result,
    });
  } catch (error) {
    console.error("GET PAYMENT RECONCILIATION QUEUE ERROR:", {
      errorType: error?.name || "Error",
    });
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "خطا در دریافت فهرست پرداخت‌ها.",
    });
  }
};

// =========================================
// GET ORDERS
// =========================================

export const getAdminOrdersController = async (req, res) => {
  try {
    const result = await getAdminOrders({
      page: req.query.page,
      pageSize: req.query.pageSize,
      status: req.query.status,
      search: req.query.search,
      from: req.query.from,
      to: req.query.to,
      period: req.query.period,
      sortBy: req.query.sortBy,
      sortOrder: req.query.sortOrder,
      archiveMode: req.query.archiveMode || "active",
      trashMode: req.path === "/trash" ? "trash" : (req.query.trashMode || "active"),
    });

    return res.status(200).json(result);
  } catch (error) {
    console.error("GET ADMIN ORDERS ERROR:", error);

    return res.status(error.status || 500).json({
      message: error.status ? error.message : "خطا در دریافت سفارش‌ها.",
    });
  }
};

// =========================================
// GET ORDER DETAIL
// =========================================

export const getAdminOrderDetailController = async (req, res) => {
  try {
    const order = await getAdminOrderDetail(req.params.id);

    return res.status(200).json({ order });
  } catch (error) {
    console.error("GET ADMIN ORDER DETAIL ERROR:", error);

    return res.status(error.status || 500).json({
      message: error.status ? error.message : "خطا در دریافت جزئیات سفارش.",
    });
  }
};

// =========================================
// UPDATE ORDER STATUS
// =========================================

export const updateAdminOrderStatusController = async (req, res) => {
  try {
    const order = await updateAdminOrderStatus(req.params.id, req.body?.status, req.user.id, req.body?.reason, req.body?.forceOverride === true);

    return res.status(200).json({
      message: "وضعیت سفارش با موفقیت تغییر کرد.",
      order,
    });
  } catch (error) {
    console.error("UPDATE ADMIN ORDER STATUS ERROR:", error);

    return res.status(error.status || 500).json({
      message: error.status ? error.message : "خطا در تغییر وضعیت سفارش.",
    });
  }
};

// =========================================
// UPDATE ORDER SHIPPING
// =========================================

export const updateAdminOrderShippingController = async (req, res) => {
  try {
    const order = await updateAdminOrderShipping(req.params.id, {
      shippingMethod: req.body?.shippingMethod,
      trackingCode: req.body?.trackingCode,
    }, req.user.id);

    return res.status(200).json({
      message: "اطلاعات ارسال سفارش با موفقیت ثبت شد.",
      order,
    });
  } catch (error) {
    console.error("UPDATE ADMIN ORDER SHIPPING ERROR:", error);

    return res.status(error.status || 500).json({
      message: error.status ? error.message : "خطا در ثبت اطلاعات ارسال سفارش.",
    });
  }
};

// =========================================
// ARCHIVE AND RESTORE ORDER
// =========================================

export const archiveAdminOrderController = async (req, res) => {
  try {
    const order = await archiveAdminOrder(req.params.id, req.body, req.user.id);
    return res.status(200).json({ message: "سفارش با حفظ سوابق مالی به آرشیو منتقل شد.", order });
  } catch (error) {
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "آرشیو سفارش ناموفق بود.",
    });
  }
};

export const restoreAdminOrderController = async (req, res) => {
  try {
    const order = await restoreAdminOrder(req.params.id, req.user.id);
    return res.status(200).json({ message: "سفارش از آرشیو بازیابی شد.", order });
  } catch (error) {
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "بازیابی سفارش ناموفق بود.",
    });
  }
};

export const updateAdminOrderItemInventoryReturnController = async (req, res) => {
  try {
    const order = await updateAdminOrderItemInventoryReturn(req.params.id, req.params.itemId, req.body, req.user.id);
    return res.status(200).json({ message: "وضعیت بازگشت کالای سفارش ثبت شد.", order });
  } catch (error) {
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "ثبت بازگشت موجودی ناموفق بود.",
    });
  }
};

export const resolveInventoryReturnIssueController = async (req, res) => {
  try {
    const issue = await resolveInventoryReturnIssue(req.params.issueId, req.body, req.user.id);
    return res.status(200).json({ message: "مشکل بازگشت موجودی تعیین‌تکلیف شد.", issue });
  } catch (error) {
    return res.status(error.status || 500).json({
      message: error.status ? error.message : "تعیین‌تکلیف مشکل بازگشت موجودی ناموفق بود.",
    });
  }
};


// VERIFY REQUESTED PAYMENT FROM ADMIN PANEL
export const reconcileRequestedPaymentController = async (req, res) => {
  try {
    const result = await reconcileRequestedPaymentById(req.params.paymentId, req.user.id);
    return res.status(200).json({
      success: true,
      message: result.status === "failed"
        ? "زرین‌پال ناموفق بودن پرداخت Sandbox را تأیید کرد؛ سفارش و موجودی برای تصمیم جداگانه مدیریت حفظ شده‌اند."
        : "وضعیت پرداخت با پاسخ تأیید زرین‌پال بررسی شد.",
      data: result,
    });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) {
      console.error("ADMIN PAYMENT RECONCILIATION ERROR:", {
        errorType: error?.name || "Error",
      });
    }
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "بررسی پرداخت ناموفق بود؛ وضعیت سفارش حفظ شده است." : error.message,
    });
  }
};


// VERIFY A CHECKOUT ATTEMPT THAT HAS NOT YET CREATED AN ORDER
export const reconcileRequestedCheckoutPaymentController = async (req, res) => {
  try {
    const result = await reconcileRequestedCheckoutPaymentById(req.params.checkoutAttemptId, req.user.id);
    const message = result.status === "review"
      ? "پرداخت توسط زرین‌پال تأیید شده است اما ثبت سفارش نیازمند بررسی مدیریت است؛ هیچ سفارش ناقصی ساخته نشده است."
      : result.status === "failed"
        ? "زرین‌پال ناموفق بودن پرداخت را تأیید کرد؛ سفارش و موجودی ایجاد یا تغییر نکردند."
        : "وضعیت تلاش پرداخت از زرین‌پال دریافت شد و ثبت سفارش به‌صورت خودکار انجام شد.";
    return res.status(200).json({ success: true, message, data: result });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) {
      console.error("ADMIN CHECKOUT PAYMENT RECONCILIATION ERROR:", { errorType: error?.name || "Error" });
    }
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "بررسی تلاش پرداخت ناموفق بود؛ وضعیت آن برای پیگیری حفظ شده است." : error.message,
    });
  }
};

// EXPIRE A CHECKOUT ATTEMPT ONLY WHEN IT WAS NEVER SENT TO THE GATEWAY
export const recordManualCheckoutRefundController = async (req, res) => {
  try {
    const result = await recordManualCheckoutRefund(
      req.params.checkoutAttemptId,
      req.body,
      req.user.id,
    );
    return res.status(200).json({
      success: true,
      message: result.status === "already_refunded"
        ? "بازپرداخت این تلاش پرداخت قبلاً ثبت شده است."
        : "بازپرداخت انجام‌شده خارج از سایت در سوابق پرداخت ثبت شد.",
      data: result,
    });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) {
      console.error("ADMIN CHECKOUT REFUND RECORDING ERROR:", {
        errorType: error?.name || "Error",
      });
    }
    return res.status(status).json({
      success: false,
      message: status >= 500
        ? "ثبت سابقه بازپرداخت ناموفق بود؛ وضعیت پرداخت تغییر نکرد."
        : error.message,
    });
  }
};

// EXPIRE A CHECKOUT ATTEMPT ONLY WHEN IT WAS NEVER SENT TO THE GATEWAY

export const expireUnsentCheckoutPaymentAttemptController = async (req, res) => {
  try {
    const result = await expireUnsentCheckoutPaymentAttempt(req.params.checkoutAttemptId, req.user.id);
    return res.status(200).json({
      success: true,
      message: "تلاش پرداختِ ارسال‌نشده بسته شد؛ سفارش، موجودی و سبد خرید تغییری نکردند.",
      data: result,
    });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) console.error("EXPIRE UNSENT CHECKOUT ATTEMPT ERROR:", { errorType: error?.name || "Error" });
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "بستن تلاش پرداخت ناموفق بود؛ وضعیت آن حفظ شده است." : error.message,
    });
  }
};

// EXPIRE A STALE PAYMENT THAT WAS NEVER SENT TO THE GATEWAY
export const expireUnsentPaymentController = async (req, res) => {
  try {
    const result = await expireUnsentPayment(req.params.paymentId, req.user.id);
    return res.status(200).json({
      success: true,
      message: "تراکنش ارسال‌نشده بسته و موجودی سفارش آزاد شد.",
      data: result,
    });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) {
      console.error("EXPIRE UNSENT PAYMENT ERROR:", {
        errorType: error?.name || "Error",
      });
    }
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "بستن تراکنش ناموفق بود؛ وضعیت سفارش حفظ شده است." : error.message,
    });
  }
};


export const getAdminAuditLogsController = async (req, res) => {
  try {
    const result = await getAdminAuditLogs({
      page: req.query.page,
      pageSize: req.query.pageSize,
      action: req.query.action,
      from: req.query.from,
      to: req.query.to,
    });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) {
      console.error("GET ADMIN AUDIT LOGS ERROR:", { errorType: error?.name || "Error" });
    }
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "دریافت سوابق مدیریتی ناموفق بود." : error.message,
    });
  }
};


export const softDeleteAdminOrderController = async (req, res) => {
  try {
    const result = await softDeleteAdminOrder(req.params.id, req.user.id, req.body?.reason);
    return res.status(200).json({ success: true, message: "سفارش به مدت ۷ روز به تاریخچه حذف‌شده‌ها منتقل شد.", ...result });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "انتقال سفارش به تاریخچه حذف ناموفق بود." });
  }
};

export const restoreAdminOrderFromTrashController = async (req, res) => {
  try {
    const order = await restoreAdminOrderFromTrash(req.params.id, req.user.id);
    return res.status(200).json({ success: true, message: "سفارش از تاریخچه حذف‌شده‌ها بازیابی شد.", order });
  } catch (error) {
    return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "بازیابی سفارش ناموفق بود." });
  }
};
