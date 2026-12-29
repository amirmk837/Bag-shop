import express from "express";
import {
  getCartController,
  addCartItemController,
  updateCartItemController,
  removeCartItemController,
  clearCartController,
} from "../controllers/cart.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireCustomer } from "../middlewares/customer.middleware.js";
import { limitCustomerCartReads, limitCustomerCartMutations } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();

// تمام مسیرهای سبد خرید فقط برای مشتری واردشده مجاز هستند.
router.use(requireAuth, requireCustomer);
router.get("/", limitCustomerCartReads, getCartController);
router.post("/items", limitCustomerCartMutations, addCartItemController);
router.patch("/items/:productCode", limitCustomerCartMutations, updateCartItemController);
router.delete("/items/:productCode", limitCustomerCartMutations, removeCartItemController);
router.delete("/", limitCustomerCartMutations, clearCartController);

export default router;
