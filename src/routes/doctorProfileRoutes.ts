import { Router } from "express";
import {
  getOwnDoctorProfileController,
  getOwnDoctorProfileStatusController,
  submitOwnDoctorProfileController,
  upsertOwnDoctorProfileController,
} from "../controllers/doctorProfileController";
import { authenticate, requireOperator } from "../middlewares/authMiddleware";
import { createRateLimiter, getClientIp } from "../middlewares/rateLimiter";

const doctorProfileRoutes = Router();

const doctorProfileWriteLimiter = createRateLimiter({
  keyPrefix: "doctor-profile-write",
  windowMs: 15 * 60 * 1000,
  max: 30,
  keyFromRequest: (req) => `${getClientIp(req)}:${req.user?.id ?? "-"}`,
  message: "Too many profile update requests. Please try again later.",
});

const doctorProfileSubmitLimiter = createRateLimiter({
  keyPrefix: "doctor-profile-submit",
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyFromRequest: (req) => `${getClientIp(req)}:${req.user?.id ?? "-"}`,
  message: "Too many verification submission attempts. Please try again later.",
});

// All doctor professional profile endpoints are strictly scoped to the authenticated operator.
doctorProfileRoutes.use(authenticate, requireOperator);

doctorProfileRoutes.get("/me", getOwnDoctorProfileController);
doctorProfileRoutes.put("/me", doctorProfileWriteLimiter, upsertOwnDoctorProfileController);
doctorProfileRoutes.post(
  "/me/submit",
  doctorProfileSubmitLimiter,
  submitOwnDoctorProfileController,
);
doctorProfileRoutes.get("/me/status", getOwnDoctorProfileStatusController);

export default doctorProfileRoutes;
