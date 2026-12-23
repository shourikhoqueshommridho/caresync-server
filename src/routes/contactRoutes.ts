import { Router } from "express";
import { submitContactMessageController } from "../controllers/contactController";
import { createRateLimiter } from "../middlewares/rateLimiter";

const contactRoutes = Router();

const contactRateLimiter = createRateLimiter({
  keyPrefix: "contact:submit",
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: "Too many contact submissions. Please wait a while and try again.",
});

// Public endpoint protected by per-IP rate limiting and strict server-side validation.
// Contact messages are never exposed through public GET endpoints.
contactRoutes.post("/", contactRateLimiter, submitContactMessageController);

export default contactRoutes;
