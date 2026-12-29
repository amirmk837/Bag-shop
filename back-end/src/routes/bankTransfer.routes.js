import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { createRateLimiter } from "../middlewares/rateLimit.middleware.js";
import { limitCustomerBankTransferStatus, limitCustomerBankTransferReceipt } from "../middlewares/adminRouteRateLimits.middleware.js";
import { receivePrivateBankTransferReceipt } from "../middlewares/bankTransferUpload.middleware.js";
import {
  getActiveBankTransferAccounts, getBankTransferSettingsController, getCustomerBankTransferReceiptController, getCustomerBankTransferStatusController,
  startBankTransferOrderController, submitBankTransferReceiptController,
  submitBankTransferCheckoutReceiptController, getBankTransferCheckoutStatusController,
} from "../controllers/bankTransfer.controller.js";

const router = express.Router();
const limitPublicBankTransferReads = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 120, scope: "public-bank-transfer-reads" });
const userRateLimitKey = (action) => (req) =>
  req.user?.id ? `user:${req.user.id}:${action}` : `ip:${req.ip || req.socket?.remoteAddress || "unknown"}:${action}`;

const limitStart = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 10,
  scope: "bank-transfer-start",
  keyGenerator: userRateLimitKey("start"),
});
const limitReceipt = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 5,
  scope: "bank-transfer-receipt",
  keyGenerator: userRateLimitKey("receipt"),
});

router.get("/accounts", limitPublicBankTransferReads, getActiveBankTransferAccounts);
router.get("/settings", limitPublicBankTransferReads, getBankTransferSettingsController);
router.post("/start", requireAuth, limitStart, startBankTransferOrderController);
router.post("/payments/:paymentId/receipt", requireAuth, limitReceipt, receivePrivateBankTransferReceipt, submitBankTransferReceiptController);
router.post("/checkouts/:checkoutAttemptId/receipt", requireAuth, limitReceipt, receivePrivateBankTransferReceipt, submitBankTransferCheckoutReceiptController);
router.get("/checkouts/:checkoutAttemptId/status", requireAuth, limitCustomerBankTransferStatus, getBankTransferCheckoutStatusController);
router.get("/payments/:paymentId/status", requireAuth, limitCustomerBankTransferStatus, getCustomerBankTransferStatusController);
router.get("/payments/:paymentId/receipt", requireAuth, limitCustomerBankTransferReceipt, getCustomerBankTransferReceiptController);

export default router;
