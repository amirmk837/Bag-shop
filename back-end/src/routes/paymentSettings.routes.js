import express from "express";
import {
  getPaymentSettingsController,
  updatePaymentSettingsController,
  revealPaymentMerchantIdController,
} from "../controllers/paymentSettings.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/authorization.middleware.js";
import { createRateLimiter } from "../middlewares/rateLimit.middleware.js";

const router = express.Router();
const limitReveal = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 5 });
const limitUpdate = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 20 });
router.use(requireAuth, requirePermission("MANAGE_PAYMENT_SETTINGS"));
router.get("/", getPaymentSettingsController);
router.put("/", limitUpdate, updatePaymentSettingsController);
router.post("/reveal-merchant-id", limitReveal, revealPaymentMerchantIdController);
export default router;
