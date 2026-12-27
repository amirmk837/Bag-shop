import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { limitAdminPageVisits } from "../middlewares/adminRouteRateLimits.middleware.js";
import {
  requireAdminAccess,
  requirePermission,
} from "../middlewares/authorization.middleware.js";
import {
  getRecentAdminActivityController,
  getRecentAdminPageVisitsController,
  recordAdminPageVisitController,
} from "../controllers/adminPageVisit.controller.js";

const router = express.Router();

router.use(requireAuth, requireAdminAccess);
router.post("/page-visits", limitAdminPageVisits, recordAdminPageVisitController);
router.get(
  "/my-activity",
  requirePermission("VIEW_ADMIN_ACTIVITY"),
  limitAdminPageVisits,
  getRecentAdminActivityController,
);
router.get(
  "/my-page-visits",
  requirePermission("VIEW_ADMIN_ACTIVITY"),
  limitAdminPageVisits,
  getRecentAdminPageVisitsController,
);

export default router;
