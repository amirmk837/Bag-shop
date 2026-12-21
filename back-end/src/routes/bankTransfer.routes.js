import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { createRateLimiter } from "../middlewares/rateLimit.middleware.js";
import { receivePrivateBankTransferReceipt } from "../middlewares/bankTransferUpload.middleware.js";
import {
  getActiveBankTransferAccounts, getBankTransferSettingsController, getCustomerBankTransferReceiptController, getCustomerBankTransferStatusController,
  startBankTransferOrderController, submitBankTransferReceiptController,
} from "../controllers/bankTransfer.controller.js";

const router = express.Router();
const limitStart = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 5 });
const limitReceipt = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 5 });
router.get("/accounts", getActiveBankTransferAccounts);
router.get("/settings", getBankTransferSettingsController);
router.post("/start", limitStart, requireAuth, startBankTransferOrderController);
router.post("/payments/:paymentId/receipt", limitReceipt, requireAuth, receivePrivateBankTransferReceipt, submitBankTransferReceiptController);
router.get("/payments/:paymentId/status", requireAuth, getCustomerBankTransferStatusController);
router.get("/payments/:paymentId/receipt", requireAuth, getCustomerBankTransferReceiptController);
export default router;
