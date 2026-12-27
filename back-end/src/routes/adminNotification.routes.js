import express from "express";
import {
  getAdminNotificationsController,
  markAdminNotificationReadController,
  markAllAdminNotificationsReadController,
} from "../controllers/adminNotification.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireAdminAccess } from "../middlewares/authorization.middleware.js";
import { limitAdminNotifications } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();
router.use(requireAuth, requireAdminAccess);
router.use((req, res, next) => {
  const permissions = Array.isArray(req.user?.permissions) ? req.user.permissions : [];
  if (req.user?.role === "ADMIN" || permissions.includes("VIEW_ORDERS") || permissions.includes("RECONCILE_PAYMENTS") || permissions.includes("MANAGE_SUPPORT")) return next();
  return res.status(403).json({ success: false, message: "شما مجوز مشاهده اعلان‌ها را ندارید." });
});
router.use(limitAdminNotifications);
router.get("/", getAdminNotificationsController);
router.patch("/read-all", markAllAdminNotificationsReadController);
router.patch("/:id/read", markAdminNotificationReadController);

export default router;
