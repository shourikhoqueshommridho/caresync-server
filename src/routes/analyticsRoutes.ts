import { Router } from "express";
import { getOperatorAnalyticsController } from "../controllers/analyticsController";
import { authenticate, requireApprovedOperator } from "../middlewares/authMiddleware";

const analyticsRoutes = Router();

analyticsRoutes.get("/operator", authenticate, requireApprovedOperator, getOperatorAnalyticsController);

export default analyticsRoutes;
