import {
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
} from "../services/adminNotification.service.js";

const getNotificationPermissions = (user) =>
  user?.role === "ADMIN" ? null : user?.permissions ?? [];

export const getAdminNotificationsController = async (req, res) => {
  try {
    const result = await getAdminNotifications({
      page: req.query.page,
      pageSize: req.query.pageSize,
      unreadOnly: req.query.unreadOnly,
      permissions: getNotificationPermissions(req.user),
    });
    res.setHeader("Cache-Control", "no-store, private");
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    if (status >= 500) console.error("GET ADMIN NOTIFICATIONS ERROR:", { errorType: error?.name || "Error" });
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "دریافت اعلان‌ها ناموفق بود." : error.message,
    });
  }
};

export const markAdminNotificationReadController = async (req, res) => {
  try {
    const result = await markAdminNotificationRead(req.params.id, {
      permissions: getNotificationPermissions(req.user),
    });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    return res.status(status).json({
      success: false,
      message: status >= 500 ? "ثبت وضعیت اعلان ناموفق بود." : error.message,
    });
  }
};

export const markAllAdminNotificationsReadController = async (req, res) => {
  try {
    const result = await markAllAdminNotificationsRead({
      permissions: getNotificationPermissions(req.user),
    });
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    console.error("MARK ALL ADMIN NOTIFICATIONS READ ERROR:", { errorType: error?.name || "Error" });
    return res.status(500).json({ success: false, message: "به‌روزرسانی اعلان‌ها ناموفق بود." });
  }
};
