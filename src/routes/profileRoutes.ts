import express, { Router } from "express";
import {
  getMyProfileController,
  updateMyProfileController,
  uploadMyProfileAvatarController,
} from "../controllers/profileController";
import { authenticate } from "../middlewares/authMiddleware";
import { createRateLimiter, getClientIp } from "../middlewares/rateLimiter";

const profileRoutes = Router();

const avatarUploadLimiter = createRateLimiter({
  keyPrefix: "profile:avatar-upload",
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyFromRequest: (req) => `${getClientIp(req)}:${req.user?.id ?? "-"}`,
  message: "Too many profile picture upload attempts. Please try again later.",
});

// Route-scoped 3 MB JSON limit accommodates a 2 MB decoded image encoded as Base64.
// Global express.json remains strictly capped at 1 MB in src/app.ts.
const avatarJsonParser = express.json({ limit: "3mb" });

profileRoutes.get("/me", authenticate, getMyProfileController);
profileRoutes.patch("/me", authenticate, updateMyProfileController);
profileRoutes.post(
  "/me/avatar",
  authenticate,
  avatarUploadLimiter,
  avatarJsonParser,
  uploadMyProfileAvatarController,
);

export default profileRoutes;
