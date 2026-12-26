import express from "express";
import {
  getAdminNotificationsController,
  markAdminNotificationReadController,
  markAllAdminNotificationsReadController,
} from "../controllers/adminNotification.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireAdminAccess, requireAnyPermission } from "../middlewares/authorization.middleware.js";

const router = express.Router();

// The shared inbox contains both order and payment lifecycle alerts.
router.use(
  requireAuth,
  requireAdminAccess,
  requireAnyPermission(["VIEW_ORDERS", "MANAGE_ORDERS", "RECONCILE_PAYMENTS"]),
);
router.get("/", getAdminNotificationsController);
router.post("/read-all", markAllAdminNotificationsReadController);
router.patch("/:id/read", markAdminNotificationReadController);

export default router;
