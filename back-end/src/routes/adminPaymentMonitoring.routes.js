import express from "express";
import { scanStalePaymentsController } from "../controllers/adminPaymentMonitoring.controller.js";
import { requireAuth, requireAdmin } from "../middlewares/auth.middleware.js";

const router = express.Router();
router.use(requireAuth, requireAdmin);
router.post("/monitor/stale", scanStalePaymentsController);

export default router;
