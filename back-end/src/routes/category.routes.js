import express from "express";

import {
  getCategoriesController,
  createCategoryController,
  updateCategoryController,
  deleteCategoryController,
} from "../controllers/category.controller.js";
import { requireAuth, requirePermission } from "../middlewares/auth.middleware.js";
import { limitCategoryAdmin } from "../middlewares/adminRouteRateLimits.middleware.js";

const router = express.Router();

// مشاهده دسته‌بندی‌ها عمومی است؛ تغییرات فقط توسط مدیر انجام می‌شود.
router.get("/", getCategoriesController);

router.post("/", requireAuth, requirePermission("MANAGE_CATEGORIES"), limitCategoryAdmin, createCategoryController);
router.patch("/:categoryId", requireAuth, requirePermission("MANAGE_CATEGORIES"), limitCategoryAdmin, updateCategoryController);
router.delete("/:categoryId", requireAuth, requirePermission("MANAGE_CATEGORIES"), limitCategoryAdmin, deleteCategoryController);

export default router;
