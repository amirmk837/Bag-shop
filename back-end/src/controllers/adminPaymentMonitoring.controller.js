import { scanStalePayments } from "../services/adminPaymentMonitoring.service.js";

export const scanStalePaymentsController = async (_req, res) => {
  try {
    const result = await scanStalePayments();
    res.setHeader("Cache-Control", "no-store, private");
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) {
      console.error("ADMIN STALE PAYMENT SCAN ERROR:", { errorType: error?.name || "Error" });
    }
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "پایش تراکنش‌های معلق ناموفق بود." : error.message,
    });
  }
};
