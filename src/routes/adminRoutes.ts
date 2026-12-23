import { Router } from "express";
import {
  adminCreateDepartment,
  adminDeactivateDepartment,
  adminListDepartments,
  adminUpdateDepartment,
} from "../controllers/departmentController";
import {
  approveOperatorController,
  getOperators,
  rejectOperatorController,
} from "../controllers/adminController";
import { adminListPaymentsController } from "../controllers/adminPaymentController";
import {
  adminGetOperatorController,
  adminListUsersController,
  adminUpdateUserRoleController,
  adminUpdateUserStatusController,
} from "../controllers/adminUserController";
import { adminModerateReviewController } from "../controllers/reviewController";
import { authenticate, requireAdmin } from "../middlewares/authMiddleware";

const adminRoutes = Router();

// All admin routes require a verified access token and ADMIN role read from the database.
adminRoutes.use(authenticate, requireAdmin);

// Existing operator approval workflow.
adminRoutes.get("/operators", getOperators);
adminRoutes.patch("/operators/:operatorId/approve", approveOperatorController);
adminRoutes.patch("/operators/:operatorId/reject", rejectOperatorController);

// Department management.
adminRoutes.get("/departments", adminListDepartments);
adminRoutes.post("/departments", adminCreateDepartment);
adminRoutes.patch("/departments/:id", adminUpdateDepartment);
// Soft deletion: deactivate only, never remove referenced data.
adminRoutes.delete("/departments/:id", adminDeactivateDepartment);

// User & operator management.
adminRoutes.get("/users", adminListUsersController);
adminRoutes.patch("/users/:id/status", adminUpdateUserStatusController);
adminRoutes.patch("/users/:id/role", adminUpdateUserRoleController);
adminRoutes.get("/operators/:id", adminGetOperatorController);

// Payment & transaction audit.
adminRoutes.get("/payments", adminListPaymentsController);

// Review moderation.
adminRoutes.patch("/reviews/:id/moderate", adminModerateReviewController);

export default adminRoutes;
