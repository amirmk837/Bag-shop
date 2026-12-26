import {
  getAdminPaymentSettings,
  updatePaymentSettings,
  revealPaymentMerchantId,
} from "../services/paymentSettings.service.js";

export const getPaymentSettingsController = async (_req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, private");
    return res.status(200).json(await getAdminPaymentSettings());
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.status ? error.message : "دریافت تنظیمات پرداخت ناموفق بود." });
  }
};

export const updatePaymentSettingsController = async (req, res) => {
  try {
    const saved = await updatePaymentSettings(req.body ?? {}, req.user.id);
    return res.status(200).json({
      message: "تنظیمات پرداخت ذخیره شد.",
      settings: await getAdminPaymentSettings(),
      updatedAt: saved.updatedAt,
    });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.status ? error.message : "ذخیره تنظیمات پرداخت ناموفق بود." });
  }
};

export const revealPaymentMerchantIdController = async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, private");
    return res.status(200).json({ merchantId: await revealPaymentMerchantId(req.user.id) });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.status ? error.message : "نمایش شناسه پذیرنده ناموفق بود." });
  }
};
