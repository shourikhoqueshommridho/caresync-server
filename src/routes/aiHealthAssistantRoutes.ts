import { Router } from "express";
import { env } from "../config/env";
import { aiHealthAssistantController } from "../controllers/aiHealthAssistantController";
import { createRateLimiter } from "../middlewares/rateLimiter";

const aiHealthAssistantRoutes = Router();

const aiRateLimiter = createRateLimiter({
  keyPrefix: "ai-health-assistant",
  windowMs: env.aiRateLimitWindowMs,
  max: env.aiRateLimitMax,
  message: "Too many AI assistant requests. Please wait a moment and try again.",
});

// Public, session-based health education endpoint (matches public /ai-health-assistant page).
// Protected by per-IP rate limiting, strict validation, and backend emergency screening.
aiHealthAssistantRoutes.post("/", aiRateLimiter, aiHealthAssistantController);

export default aiHealthAssistantRoutes;
