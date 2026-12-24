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
import {
  adminExportPaymentsController,
  adminGlobalAnalyticsController,
} from "../controllers/adminAnalyticsController";
import { adminListPaymentsController } from "../controllers/adminPaymentController";
import {
  adminGetOperatorController,
  adminListUsersController,
  adminUpdateUserRoleController,
  adminUpdateUserStatusController,
} from "../controllers/adminUserController";
import {
  adminApproveDoctorVerificationController,
  adminGetDoctorVerificationController,
  adminListDoctorVerificationsController,
  adminRejectDoctorVerificationController,
} from "../controllers/doctorProfileController";
import { adminModerateReviewController } from "../controllers/reviewController";
import { authenticate, requireAdmin } from "../middlewares/authMiddleware";
import { createRateLimiter, getClientIp } from "../middlewares/rateLimiter";

const adminRoutes = Router();

// Uses the shared distributed rate limiter in production (fail-closed on Redis
// outage) and falls back to process-local memory in development/test.
const adminVerificationReadLimiter = createRateLimiter({
  keyPrefix: "admin-doctor-verification-read",
  windowMs: 15 * 60 * 1000,
  max: 120,
  keyFromRequest: (req) => `${getClientIp(req)}:${req.user?.id ?? "-"}`,
  message: "Too many doctor verification read requests. Please try again later.",
});

const adminVerificationWriteLimiter = createRateLimiter({
  keyPrefix: "admin-doctor-verification-write",
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyFromRequest: (req) => `${getClientIp(req)}:${req.user?.id ?? "-"}`,
  message: "Too many doctor verification review actions. Please try again later.",
});

// All admin routes require a verified access token and ADMIN role read from the database.
adminRoutes.use(authenticate, requireAdmin);

// Existing operator approval workflow.
adminRoutes.get("/operators", getOperators);
adminRoutes.patch("/operators/:operatorId/approve", approveOperatorController);
adminRoutes.patch("/operators/:operatorId/reject", rejectOperatorController);

// Doctor professional profile credential verification workflow (separate from operator approval).
adminRoutes.get(
  "/doctor-verifications",
  adminVerificationReadLimiter,
  adminListDoctorVerificationsController,
);
adminRoutes.get(
  "/doctor-verifications/:operatorId",
  adminVerificationReadLimiter,
  adminGetDoctorVerificationController,
);
adminRoutes.patch(
  "/doctor-verifications/:operatorId/approve",
  adminVerificationWriteLimiter,
  adminApproveDoctorVerificationController,
);
adminRoutes.patch(
  "/doctor-verifications/:operatorId/reject",
  adminVerificationWriteLimiter,
  adminRejectDoctorVerificationController,
);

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
adminRoutes.get("/payments/export", adminExportPaymentsController);

// Global platform analytics.
adminRoutes.get("/analytics", adminGlobalAnalyticsController);

// Review moderation.
adminRoutes.patch("/reviews/:id/moderate", adminModerateReviewController);

export default adminRoutes;
