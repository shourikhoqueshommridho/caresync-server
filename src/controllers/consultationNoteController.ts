import type { RequestHandler } from "express";
import {
  createConsultationNote,
  getConsultationNoteByAppointmentForOperator,
  getConsultationNoteByIdForOperator,
  getConsultationNotePdfDataForOperator,
  listOperatorConsultationNotes,
} from "../services/consultationNoteService";
import type { ApiSuccessResponse } from "../types/api";
import { AppError } from "../utils/appError";

function getAuthenticatedUserId(req: Parameters<RequestHandler>[0]): string {
  if (!req.user?.id) {
    throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
  }
  return req.user.id;
}

export const createConsultationNoteController: RequestHandler = async (
  req,
  res,
) => {
  const operatorId = getAuthenticatedUserId(req);
  const appointmentId =
    typeof req.params["appointmentId"] === "string"
      ? req.params["appointmentId"]
      : "";

  const data = await createConsultationNote(operatorId, appointmentId, req.body);
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Consultation notes saved successfully.",
    data,
  };
  res.status(201).json(response);
};

export const getOperatorConsultationNotesController: RequestHandler = async (
  req,
  res,
) => {
  const operatorId = getAuthenticatedUserId(req);
  const appointmentId =
    typeof req.query["appointmentId"] === "string" &&
    req.query["appointmentId"].trim().length > 0
      ? req.query["appointmentId"].trim()
      : undefined;
  const rawPage =
    typeof req.query["page"] === "string"
      ? Number.parseInt(req.query["page"], 10)
      : 1;
  const rawLimit =
    typeof req.query["limit"] === "string"
      ? Number.parseInt(req.query["limit"], 10)
      : 20;

  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const limit =
    Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 20;

  const data = await listOperatorConsultationNotes(operatorId, {
    ...(appointmentId ? { appointmentId } : {}),
    page,
    limit,
  });
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Consultation notes retrieved.",
    data,
  };
  res.status(200).json(response);
};

export const getConsultationNoteByAppointmentController: RequestHandler = async (
  req,
  res,
) => {
  const operatorId = getAuthenticatedUserId(req);
  const appointmentId =
    typeof req.params["appointmentId"] === "string"
      ? req.params["appointmentId"]
      : "";

  const data = await getConsultationNoteByAppointmentForOperator(
    operatorId,
    appointmentId,
  );
  const response: ApiSuccessResponse<{ note: typeof data }> = {
    success: true,
    message: data ? "Consultation note retrieved." : "No consultation note saved yet.",
    data: { note: data },
  };
  res.status(200).json(response);
};

export const getConsultationNoteByIdController: RequestHandler = async (
  req,
  res,
) => {
  const operatorId = getAuthenticatedUserId(req);
  const noteId =
    typeof req.params["noteId"] === "string" ? req.params["noteId"] : "";

  const data = await getConsultationNoteByIdForOperator(operatorId, noteId);
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Consultation note retrieved.",
    data,
  };
  res.status(200).json(response);
};

export const getConsultationNotePdfDataController: RequestHandler = async (
  req,
  res,
) => {
  const operatorId = getAuthenticatedUserId(req);
  const noteId =
    typeof req.params["noteId"] === "string" ? req.params["noteId"] : "";

  const data = await getConsultationNotePdfDataForOperator(operatorId, noteId);
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Consultation notes PDF data retrieved.",
    data,
  };
  res.status(200).json(response);
};
