import { Router } from "express";
import { env } from "../config/env";
import { login, logout, me, refresh, register } from "../controllers/authController";
import {
  handleGoogleCallback,
  startGoogleAuth,
} from "../controllers/googleAuthController";
import { authenticate } from "../middlewares/authMiddleware";
import { createRateLimiter, getEmailKeyFragment } from "../middlewares/rateLimiter";

const authRoutes = Router();

// These limiters are scoped to the authentication endpoints only. Authenticated
// booking/slot/admin routes and the health endpoint are unaffected.
const registerLimiter = createRateLimiter({
  keyPrefix: "auth:register",
  windowMs: env.authRateLimitWindowMs,
  max: env.authRateLimitMax,
});

const loginLimiter = createRateLimiter({
  keyPrefix: "auth:login",
  windowMs: env.authRateLimitWindowMs,
  max: env.authRateLimitMax,
  // Key by account, not by IP: rotating source IPs against one account must not
  // reset the attempt counter.
  keyFromRequest: getEmailKeyFragment,
});

const refreshLimiter = createRateLimiter({
  keyPrefix: "auth:refresh",
  windowMs: env.authRateLimitWindowMs,
  max: env.refreshRateLimitMax,
});

const googleAuthLimiter = createRateLimiter({
  keyPrefix: "auth:google",
  windowMs: env.authRateLimitWindowMs,
  max: env.refreshRateLimitMax,
});

authRoutes.post("/register", registerLimiter, register);
authRoutes.post("/login", loginLimiter, login);
authRoutes.post("/refresh", refreshLimiter, refresh);
authRoutes.post("/logout", logout);
authRoutes.get("/me", authenticate, me);
authRoutes.get("/google", googleAuthLimiter, startGoogleAuth);
authRoutes.get("/google/callback", googleAuthLimiter, handleGoogleCallback);

export default authRoutes;
