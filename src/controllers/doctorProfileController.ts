import type { RequestHandler } from "express";
import {
  approveDoctorProfileVerification,
  getAdminDoctorVerificationDetail,
  getOwnDoctorProfile,
  getOwnDoctorProfileStatus,
  listAdminDoctorVerifications,
  rejectDoctorProfileVerification,
  submitOwnDoctorProfileForVerification,
  upsertOwnDoctorProfile,
} from "../services/doctorProfileService";
import type { ApiSuccessResponse } from "../types/api";
import type {
  AdminVerificationDetailResponseData,
  AdminVerificationListResponseData,
  DoctorOwnProfileResponseData,
  DoctorProfileVerificationStatusView,
} from "../types/doctorProfile";
import { AppError } from "../utils/appError";
import { validateObjectIdString } from "../utils/commonValidator";
import {
  validateAdminApproveInput,
  validateAdminRejectInput,
  validateAdminVerificationListQuery,
  validateProfessionalProfileInput,
} from "../utils/doctorProfileValidator";

export const getOwnDoctorProfileController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const data = await getOwnDoctorProfile(req.user.id);
    const payload: ApiSuccessResponse<DoctorOwnProfileResponseData> = {
      success: true,
      message: "Professional profile retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const upsertOwnDoctorProfileController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const input = validateProfessionalProfileInput(req.body);
    const data = await upsertOwnDoctorProfile(req.user.id, input);
    const payload: ApiSuccessResponse<DoctorOwnProfileResponseData> = {
      success: true,
      message: "Professional profile saved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const submitOwnDoctorProfileController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const data = await submitOwnDoctorProfileForVerification(req.user.id);
    const payload: ApiSuccessResponse<DoctorOwnProfileResponseData> = {
      success: true,
      message: "Professional profile submitted for admin verification.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const getOwnDoctorProfileStatusController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const data = await getOwnDoctorProfileStatus(req.user.id);
    const payload: ApiSuccessResponse<DoctorProfileVerificationStatusView> = {
      success: true,
      message: "Verification status retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminListDoctorVerificationsController: RequestHandler = async (req, res, next) => {
  try {
    const query = validateAdminVerificationListQuery(req.query);
    const data = await listAdminDoctorVerifications(query);
    const payload: ApiSuccessResponse<AdminVerificationListResponseData> = {
      success: true,
      message: "Doctor verification submissions retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminGetDoctorVerificationController: RequestHandler = async (req, res, next) => {
  try {
    const operatorId = validateObjectIdString(
      req.params["operatorId"],
      "Operator ID",
      "INVALID_OPERATOR_ID",
    );
    const data = await getAdminDoctorVerificationDetail(operatorId);
    const payload: ApiSuccessResponse<AdminVerificationDetailResponseData> = {
      success: true,
      message: "Doctor verification detail retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminApproveDoctorVerificationController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const operatorId = validateObjectIdString(
      req.params["operatorId"],
      "Operator ID",
      "INVALID_OPERATOR_ID",
    );
    const input = validateAdminApproveInput(req.body);
    const data = await approveDoctorProfileVerification(operatorId, req.user.id, input);
    const payload: ApiSuccessResponse<AdminVerificationDetailResponseData> = {
      success: true,
      message: "Doctor professional profile approved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminRejectDoctorVerificationController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const operatorId = validateObjectIdString(
      req.params["operatorId"],
      "Operator ID",
      "INVALID_OPERATOR_ID",
    );
    const input = validateAdminRejectInput(req.body);
    const data = await rejectDoctorProfileVerification(operatorId, req.user.id, input);
    const payload: ApiSuccessResponse<AdminVerificationDetailResponseData> = {
      success: true,
      message: "Doctor professional profile rejected successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
