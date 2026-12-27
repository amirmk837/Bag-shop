import {
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
} from "../services/adminNotification.service.js";

const getAllowedNotificationTypes = (user) => {
  if (user?.role === "ADMIN") return null;
  const permissions = new Set(Array.isArray(user?.permissions) ? user.permissions : []);
  const types = new Set();
  if (permissions.has("VIEW_ORDERS")) types.add("ORDER");
  if (permissions.has("RECONCILE_PAYMENTS")) {
    for (const type of ["PAYMENT", "PAYMENT_SUCCESS", "PAYMENT_FAILED", "PAYMENT_ATTENTION", "PAYMENT_REVIEW"]) types.add(type);
  }
  if (permissions.has("MANAGE_SUPPORT")) types.add("SUPPORT");
  return [...types];
};

export const getAdminNotificationsController = async (req, res) => {
  try {
    const result = await getAdminNotifications(req.user.id, req.query.limit, getAllowedNotificationTypes(req.user));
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
    const result = await markAdminNotificationRead(req.user.id, req.params.id, getAllowedNotificationTypes(req.user));
    return res.status(200).json({ success: true, ...result });
  } catch (error) {
    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "ثبت وضعیت اعلان ناموفق بود.",
    });
  }
};

export const markAllAdminNotificationsReadController = async (req, res) => {
  try {
    const result = await markAllAdminNotificationsRead(req.user.id, getAllowedNotificationTypes(req.user));
    return res.status(200).json({ success: true, ...result });
  } catch {
    return res.status(500).json({ success: false, message: "ثبت وضعیت اعلان‌ها ناموفق بود." });
  }
};
