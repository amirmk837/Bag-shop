import express from "express";
import {
  getPaymentSettingsController,
  updatePaymentSettingsController,
  revealPaymentMerchantIdController,
} from "../controllers/paymentSettings.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requirePermission } from "../middlewares/authorization.middleware.js";
import { limitAdminPaymentSettingsReads, limitAdminPaymentSettingsUpdates, limitAdminPaymentSecretReveals } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();
router.use(requireAuth, requirePermission("MANAGE_PAYMENT_SETTINGS"));
router.get("/", limitAdminPaymentSettingsReads, getPaymentSettingsController);
router.put("/", limitAdminPaymentSettingsUpdates, updatePaymentSettingsController);
router.post("/reveal-merchant-id", limitAdminPaymentSecretReveals, revealPaymentMerchantIdController);
export default router;
