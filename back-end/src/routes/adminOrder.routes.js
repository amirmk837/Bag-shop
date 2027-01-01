import express from "express";

import {
  getPaymentReconciliationQueueController,
  getAdminAuditLogsController,
  expireUnsentPaymentController,
  expireUnsentCheckoutPaymentAttemptController,
  reconcileRequestedPaymentController,
  reconcileRequestedCheckoutPaymentController,
  recordManualCheckoutRefundController,
  archiveAdminOrderController,
  restoreAdminOrderController,
  updateAdminOrderItemInventoryReturnController,
  resolveInventoryReturnIssueController,
  getAdminOrderDetailController,
  getAdminOrdersController,
  updateAdminOrderShippingController,
  updateAdminOrderStatusController,
  softDeleteAdminOrderController,
  restoreAdminOrderFromTrashController,
} from "../controllers/adminOrder.controller.js";

import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireAdminAccess, requirePermission } from "../middlewares/authorization.middleware.js";
import { limitAdminOrderReads, limitAdminOrderMutations } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();

router.use(requireAuth, requireAdminAccess);

router.get("/", requirePermission("VIEW_ORDERS"), limitAdminOrderReads, getAdminOrdersController);
router.get("/trash", requirePermission("VIEW_ORDERS"), limitAdminOrderReads, getAdminOrdersController);
router.get("/payment-reconciliation", requirePermission("RECONCILE_PAYMENTS"), limitAdminOrderReads, getPaymentReconciliationQueueController);
router.get("/audit-logs", requirePermission("VIEW_AUDIT_LOGS"), limitAdminOrderReads, getAdminAuditLogsController);
router.post("/inventory-return-issues/:issueId/resolve", requirePermission("MANAGE_ORDERS"), limitAdminOrderMutations, resolveInventoryReturnIssueController);
router.post("/payment-reconciliation/checkouts/:checkoutAttemptId/verify", requirePermission("RECONCILE_PAYMENTS"), limitAdminOrderMutations, reconcileRequestedCheckoutPaymentController);
router.post("/payment-reconciliation/checkouts/:checkoutAttemptId/record-refund", requirePermission("RECONCILE_PAYMENTS"), limitAdminOrderMutations, recordManualCheckoutRefundController);
router.post("/payment-reconciliation/checkouts/:checkoutAttemptId/expire-unsent", requirePermission("RECONCILE_PAYMENTS"), limitAdminOrderMutations, expireUnsentCheckoutPaymentAttemptController);
router.post("/payment-reconciliation/:paymentId/verify", requirePermission("RECONCILE_PAYMENTS"), limitAdminOrderMutations, reconcileRequestedPaymentController);
router.post("/payment-reconciliation/:paymentId/expire-unsent", requirePermission("RECONCILE_PAYMENTS"), limitAdminOrderMutations, expireUnsentPaymentController);
router.get("/:id", requirePermission("VIEW_ORDERS"), limitAdminOrderReads, getAdminOrderDetailController);

router.post("/:id/trash", requirePermission("MANAGE_ORDERS"), limitAdminOrderMutations, softDeleteAdminOrderController);
router.post("/:id/trash/restore", requirePermission("MANAGE_ORDERS"), limitAdminOrderMutations, restoreAdminOrderFromTrashController);
router.patch("/:id/status", requirePermission("MANAGE_ORDERS"), limitAdminOrderMutations, updateAdminOrderStatusController);
router.patch("/:id/shipping", requirePermission("MANAGE_ORDERS"), limitAdminOrderMutations, updateAdminOrderShippingController);
router.patch("/:id/items/:itemId/inventory-return", requirePermission("MANAGE_ORDERS"), limitAdminOrderMutations, updateAdminOrderItemInventoryReturnController);
router.post("/:id/archive", requirePermission("MANAGE_ORDERS"), limitAdminOrderMutations, archiveAdminOrderController);
router.post("/:id/restore", requirePermission("MANAGE_ORDERS"), limitAdminOrderMutations, restoreAdminOrderController);

export default router;
