import { Router } from "express";
import {
  createConsultationNoteController,
  getConsultationNoteByAppointmentController,
  getConsultationNoteByIdController,
  getConsultationNotePdfDataController,
  getOperatorConsultationNotesController,
} from "../controllers/consultationNoteController";
import {
  authenticate,
  requireApprovedOperator,
} from "../middlewares/authMiddleware";

const consultationNoteRoutes = Router();

// Strictly authenticated & approved operator endpoints (patients and other operators cannot access)
consultationNoteRoutes.post(
  "/appointment/:appointmentId",
  authenticate,
  requireApprovedOperator,
  createConsultationNoteController,
);
consultationNoteRoutes.get(
  "/operator",
  authenticate,
  requireApprovedOperator,
  getOperatorConsultationNotesController,
);
consultationNoteRoutes.get(
  "/appointment/:appointmentId",
  authenticate,
  requireApprovedOperator,
  getConsultationNoteByAppointmentController,
);
consultationNoteRoutes.get(
  "/:noteId/pdf-data",
  authenticate,
  requireApprovedOperator,
  getConsultationNotePdfDataController,
);
consultationNoteRoutes.get(
  "/:noteId",
  authenticate,
  requireApprovedOperator,
  getConsultationNoteByIdController,
);

export default consultationNoteRoutes;
