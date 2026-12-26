import express from "express";
import {
  getAdminNotificationsController,
  markAdminNotificationReadController,
  markAllAdminNotificationsReadController,
} from "../controllers/adminNotification.controller.js";
import { requireAuth, requireAdmin } from "../middlewares/auth.middleware.js";

const router = express.Router();
router.use(requireAuth, requireAdmin);
router.get("/", getAdminNotificationsController);
router.post("/read-all", markAllAdminNotificationsReadController);
router.patch("/:id/read", markAdminNotificationReadController);
export default router;
