import { Router } from "express";
import { submitReviewController } from "../controllers/reviewController";
import { authenticate, requirePatient } from "../middlewares/authMiddleware";

const reviewRoutes = Router();

reviewRoutes.post("/", authenticate, requirePatient, submitReviewController);

export default reviewRoutes;
