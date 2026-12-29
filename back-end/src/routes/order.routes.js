import express from "express";
import {
  createOrderController,
  createProductShippingTestOrderController,
  getCustomerOrderPaymentStatusController,
  getCustomerOrdersController,
} from "../controllers/order.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireCustomer } from "../middlewares/customer.middleware.js";
import { limitCustomerOrderReads, limitCustomerOrderCreation } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();

// ثبت سفارش فقط برای مشتری واردشده مجاز است.
router.post("/", requireAuth, requireCustomer, limitCustomerOrderCreation, createOrderController);

router.get(
  "/:orderId/payment-status",
  requireAuth,
  requireCustomer,
  limitCustomerOrderReads,
  getCustomerOrderPaymentStatusController,
);

router.get("/my", requireAuth, requireCustomer, limitCustomerOrderReads, getCustomerOrdersController);

if (process.env.NODE_ENV === "development") {
  router.post(
    "/shipping-test/products",
    requireAuth,
    requireCustomer,
    limitCustomerOrderCreation,
    createProductShippingTestOrderController,
  );
}

export default router;
