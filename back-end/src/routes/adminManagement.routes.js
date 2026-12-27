import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { requireSuperAdmin } from "../middlewares/authorization.middleware.js";
import { limitAdminManagement, limitAdminManagementMutations } from "../middlewares/adminRouteRateLimits.middleware.js";
import {
  createManagedStaffController, deleteManagedStaffController,
  listManagedAdminsController, updateManagedStaffController,
} from "../controllers/adminManagement.controller.js";

const router = express.Router();
router.use(requireAuth, requireSuperAdmin, limitAdminManagement);
router.get("/", listManagedAdminsController);
router.post("/staff", limitAdminManagementMutations, createManagedStaffController);
router.patch("/staff/:id", limitAdminManagementMutations, updateManagedStaffController);
router.delete("/staff/:id", limitAdminManagementMutations, deleteManagedStaffController);
export default router;
