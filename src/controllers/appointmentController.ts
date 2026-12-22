import type { RequestHandler } from "express";
import {
  cancelPatientAppointment,
  createAppointment,
  getAppointmentByIdForUser,
  listOperatorAppointments,
  listPatientAppointments,
  transitionAppointmentStatus,
} from "../services/appointmentService";
import type { ApiSuccessResponse } from "../types/api";
import type {
  AppointmentListResponseData,
  AppointmentResponseData,
} from "../types/booking";
import { AppError } from "../utils/appError";
import {
  validateAppointmentListQuery,
  validateCreateAppointmentInput,
  validateObjectIdParam,
  validateTransitionAppointmentStatusInput,
} from "../utils/bookingValidator";

export const createAppointmentController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const input = validateCreateAppointmentInput(req.body);
    const data = await createAppointment(req.user.id, input);

    const payload: ApiSuccessResponse<AppointmentResponseData> = {
      success: true,
      message:
        "Appointment created and awaiting payment verification. No payment has been charged.",
      data,
    };

    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};

export const cancelAppointmentController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const appointmentId = validateObjectIdParam(
      req.params["appointmentId"],
      "Appointment ID",
      "INVALID_APPOINTMENT_ID",
    );
    const data = await cancelPatientAppointment(req.user.id, appointmentId);

    const payload: ApiSuccessResponse<AppointmentResponseData> = {
      success: true,
      message: "Appointment cancelled successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getPatientAppointmentsController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const query = validateAppointmentListQuery(req.query);
    const data = await listPatientAppointments(req.user.id, query);

    const payload: ApiSuccessResponse<AppointmentListResponseData> = {
      success: true,
      message: "Patient appointments retrieved successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getOperatorAppointmentsController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const query = validateAppointmentListQuery(req.query);
    const data = await listOperatorAppointments(req.user.id, query);

    const payload: ApiSuccessResponse<AppointmentListResponseData> = {
      success: true,
      message: "Operator appointments retrieved successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getAppointmentByIdController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const appointmentId = validateObjectIdParam(
      req.params["appointmentId"],
      "Appointment ID",
      "INVALID_APPOINTMENT_ID",
    );
    const data = await getAppointmentByIdForUser(appointmentId, req.user);

    const payload: ApiSuccessResponse<AppointmentResponseData> = {
      success: true,
      message: "Appointment retrieved successfully.",
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const transitionAppointmentStatusController: RequestHandler = async (
  req,
  res,
  next,
) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }

    const appointmentId = validateObjectIdParam(
      req.params["appointmentId"],
      "Appointment ID",
      "INVALID_APPOINTMENT_ID",
    );
    const { status } = validateTransitionAppointmentStatusInput(req.body);
    const data = await transitionAppointmentStatus(appointmentId, req.user, status);

    const payload: ApiSuccessResponse<AppointmentResponseData> = {
      success: true,
      message: `Appointment status updated to ${status}.`,
      data,
    };

    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
