import express from "express";
import { scanStalePaymentsController } from "../controllers/adminPaymentMonitoring.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireAdminAccess, requirePermission } from "../middlewares/authorization.middleware.js";

const router = express.Router();
router.use(requireAuth, requireAdminAccess, requirePermission("VIEW_ORDERS"));
router.post("/monitor/stale", scanStalePaymentsController);

export default router;
