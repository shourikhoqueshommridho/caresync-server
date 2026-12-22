import type { RequestHandler } from "express";
import { getSelfProfile, updateSelfProfile } from "../services/profileService";
import type { ApiSuccessResponse } from "../types/api";
import type { SelfProfile } from "../types/profile";
import { AppError } from "../utils/appError";
import { validateUpdateProfileInput } from "../utils/profileValidator";

export const getMyProfileController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const data = await getSelfProfile(req.user.id);
    const payload: ApiSuccessResponse<SelfProfile> = {
      success: true,
      message: "Profile retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const updateMyProfileController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const input = validateUpdateProfileInput(req.body, req.user.role);
    const data = await updateSelfProfile(req.user, input);
    const payload: ApiSuccessResponse<SelfProfile> = {
      success: true,
      message: "Profile updated successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
