import { Router } from "express";
import {
  createSlotController,
  getOperatorSlotsController,
  getPublicSlotsController,
} from "../controllers/slotController";
import {
  deactivateSlotController,
  updateSlotController,
} from "../controllers/slotManagementController";
import {
  authenticate,
  requireApprovedOperator,
} from "../middlewares/authMiddleware";

const slotRoutes = Router();

slotRoutes.get("/", getPublicSlotsController);
slotRoutes.get(
  "/operator",
  authenticate,
  requireApprovedOperator,
  getOperatorSlotsController,
);
slotRoutes.post(
  "/",
  authenticate,
  requireApprovedOperator,
  createSlotController,
);
slotRoutes.patch("/:id", authenticate, requireApprovedOperator, updateSlotController);
// Safe deactivation only — no hard delete.
slotRoutes.delete("/:id", authenticate, requireApprovedOperator, deactivateSlotController);

export default slotRoutes;
