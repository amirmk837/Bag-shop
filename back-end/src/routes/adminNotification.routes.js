import express from "express";
import {
  getAdminNotificationsController,
  markAdminNotificationReadController,
  markAllAdminNotificationsReadController,
} from "../controllers/adminNotification.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireAdminAccess, requirePermission } from "../middlewares/authorization.middleware.js";

const router = express.Router();
router.use(requireAuth, requireAdminAccess, requirePermission("VIEW_ORDERS"));
router.get("/", getAdminNotificationsController);
router.patch("/read-all", markAllAdminNotificationsReadController);
router.patch("/:id/read", markAdminNotificationReadController);

export default router;
