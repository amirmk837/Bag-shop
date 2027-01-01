import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireAdminAccess, requirePermission } from "../middlewares/authorization.middleware.js";
import { limitAdminBankTransfers, limitBankTransferReview } from "../middlewares/adminRouteRateLimits.middleware.js";
import {
  createBankTransferAccountController, getBankTransferAccountsAdminController, getBankTransferSettingsController, updateBankTransferSettingsController,
  getBankTransferReceiptController, getBankTransferReviewQueueController,
  reviewBankTransferController, updateBankTransferAccountController,
  getBankTransferCheckoutReceiptController, reviewBankTransferCheckoutController,
} from "../controllers/bankTransfer.controller.js";

const router = express.Router();
router.use(requireAuth, requireAdminAccess, requirePermission("RECONCILE_PAYMENTS"), limitAdminBankTransfers);
router.get("/accounts", getBankTransferAccountsAdminController);
router.get("/settings", getBankTransferSettingsController);
router.patch("/settings", updateBankTransferSettingsController);
router.post("/accounts", createBankTransferAccountController);
router.patch("/accounts/:accountId", updateBankTransferAccountController);
router.get("/review-queue", getBankTransferReviewQueueController);
router.get("/receipts/:submissionId", getBankTransferReceiptController);
router.get("/checkout-receipts/:submissionId", getBankTransferCheckoutReceiptController);
router.post("/review/:submissionId", limitBankTransferReview, reviewBankTransferController);
router.post("/review-checkouts/:submissionId", limitBankTransferReview, reviewBankTransferCheckoutController);
export default router;
