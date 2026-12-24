import { Router } from "express";
import {
  createPrescriptionController,
  getMyPrescriptionsController,
  getOperatorPrescriptionsController,
  getPrescriptionByIdController,
} from "../controllers/prescriptionController";
import {
  authenticate,
  requireApprovedOperator,
  requirePatient,
} from "../middlewares/authMiddleware";

const prescriptionRoutes = Router();

// Authenticated patient read-only endpoint (strictly own prescriptions)
prescriptionRoutes.get("/my", authenticate, requirePatient, getMyPrescriptionsController);

// Authenticated approved operator endpoints
prescriptionRoutes.post(
  "/appointment/:appointmentId",
  authenticate,
  requireApprovedOperator,
  createPrescriptionController,
);
prescriptionRoutes.get(
  "/operator",
  authenticate,
  requireApprovedOperator,
  getOperatorPrescriptionsController,
);
prescriptionRoutes.get(
  "/:prescriptionId",
  authenticate,
  requireApprovedOperator,
  getPrescriptionByIdController,
);

export default prescriptionRoutes;
