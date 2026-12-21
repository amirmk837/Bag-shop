import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireAdminAccess, requirePermission } from "../middlewares/authorization.middleware.js";
import {
  createBankTransferAccountController, getBankTransferAccountsAdminController,
  getBankTransferReceiptController, getBankTransferReviewQueueController,
  reviewBankTransferController, updateBankTransferAccountController,
} from "../controllers/bankTransfer.controller.js";

const router = express.Router();
router.use(requireAuth, requireAdminAccess, requirePermission("RECONCILE_PAYMENTS"));
router.get("/accounts", getBankTransferAccountsAdminController);
router.post("/accounts", createBankTransferAccountController);
router.patch("/accounts/:accountId", updateBankTransferAccountController);
router.get("/review-queue", getBankTransferReviewQueueController);
router.get("/receipts/:submissionId", getBankTransferReceiptController);
router.post("/review/:submissionId", reviewBankTransferController);
export default router;
