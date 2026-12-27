import express from "express";
import {
  getAdminShippingMethodsController,
  createShippingMethodController,
  updateShippingMethodController,
  deleteShippingMethodController,
} from "../controllers/adminShippingMethod.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { limitAdminShippingMethods } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();

router.use(requireAuth, requirePermission("MANAGE_SHIPPING_SETTINGS"), limitAdminShippingMethods);

router.get("/", getAdminShippingMethodsController);
router.post("/", createShippingMethodController);
router.patch("/:id", updateShippingMethodController);
router.delete("/:id", deleteShippingMethodController);

export default router;
