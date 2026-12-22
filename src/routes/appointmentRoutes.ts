import { Router } from "express";
import {
  cancelAppointmentController,
  createAppointmentController,
  getAppointmentByIdController,
  getOperatorAppointmentsController,
  getPatientAppointmentsController,
  transitionAppointmentStatusController,
} from "../controllers/appointmentController";
import {
  authenticate,
  authorizeRoles,
  requireApprovedOperator,
  requirePatient,
} from "../middlewares/authMiddleware";

const appointmentRoutes = Router();

appointmentRoutes.post("/", authenticate, requirePatient, createAppointmentController);
appointmentRoutes.get("/my", authenticate, requirePatient, getPatientAppointmentsController);
appointmentRoutes.get(
  "/operator",
  authenticate,
  requireApprovedOperator,
  getOperatorAppointmentsController,
);
appointmentRoutes.patch(
  "/:appointmentId/cancel",
  authenticate,
  requirePatient,
  cancelAppointmentController,
);
appointmentRoutes.patch(
  "/:appointmentId/status",
  authenticate,
  authorizeRoles("OPERATOR", "ADMIN"),
  transitionAppointmentStatusController,
);
appointmentRoutes.get("/:appointmentId", authenticate, getAppointmentByIdController);

export default appointmentRoutes;
