import express from "express";
import { scanStalePaymentsController } from "../controllers/adminPaymentMonitoring.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireAdminAccess, requirePermission } from "../middlewares/authorization.middleware.js";

const router = express.Router();

// Payment monitoring is a financial capability; viewing orders alone must not grant it.
router.use(requireAuth, requireAdminAccess, requirePermission("RECONCILE_PAYMENTS"));
router.post("/monitor/stale", scanStalePaymentsController);

export default router;
