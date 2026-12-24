import type { RequestHandler } from "express";
import {
  createPrescription,
  getPrescriptionByIdForOperator,
  listOperatorPrescriptions,
  listPatientPrescriptions,
} from "../services/prescriptionService";
import type { ApiSuccessResponse } from "../types/api";
import { AppError } from "../utils/appError";

function getAuthenticatedUserId(req: Parameters<RequestHandler>[0]): string {
  if (!req.user?.id) {
    throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
  }
  return req.user.id;
}

export const createPrescriptionController: RequestHandler = async (req, res) => {
  const operatorId = getAuthenticatedUserId(req);
  const appointmentId =
    typeof req.params["appointmentId"] === "string"
      ? req.params["appointmentId"]
      : "";

  const data = await createPrescription(operatorId, appointmentId, req.body);
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Prescription created successfully.",
    data,
  };
  res.status(201).json(response);
};

export const getOperatorPrescriptionsController: RequestHandler = async (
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

  const data = await listOperatorPrescriptions(operatorId, {
    ...(appointmentId ? { appointmentId } : {}),
    page,
    limit,
  });
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Prescriptions retrieved.",
    data,
  };
  res.status(200).json(response);
};

export const getPrescriptionByIdController: RequestHandler = async (
  req,
  res,
) => {
  const operatorId = getAuthenticatedUserId(req);
  const prescriptionId =
    typeof req.params["prescriptionId"] === "string"
      ? req.params["prescriptionId"]
      : "";

  const data = await getPrescriptionByIdForOperator(operatorId, prescriptionId);
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Prescription retrieved.",
    data,
  };
  res.status(200).json(response);
};

export const getMyPrescriptionsController: RequestHandler = async (req, res) => {
  const patientId = getAuthenticatedUserId(req);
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

  const data = await listPatientPrescriptions(patientId, page, limit);
  const response: ApiSuccessResponse<typeof data> = {
    success: true,
    message: "Prescriptions retrieved.",
    data,
  };
  res.status(200).json(response);
};
