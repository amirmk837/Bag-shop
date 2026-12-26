import {
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
} from "../services/adminNotification.service.js";

export const getAdminNotificationsController = async (req, res) => {
  try {
    const result = await getAdminNotifications(req.user.id, req.query.limit);
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "دریافت اعلان‌ها ناموفق بود.",
    });
  }
};

export const markAdminNotificationReadController = async (req, res) => {
  try {
    const result = await markAdminNotificationRead(req.user.id, req.params.id);
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "ثبت وضعیت اعلان ناموفق بود.",
    });
  }
};

export const markAllAdminNotificationsReadController = async (_req, res) => {
  try {
    const result = await markAllAdminNotificationsRead(req.user.id);
    return res.status(200).json({ success: true, ...result });
  } catch {
    return res.status(500).json({ success: false, message: "ثبت وضعیت اعلان‌ها ناموفق بود." });
  }
};
