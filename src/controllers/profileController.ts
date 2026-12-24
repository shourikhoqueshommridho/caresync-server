import type { RequestHandler } from "express";
import { env } from "../config/env";
import { getSelfProfile, updateSelfProfile } from "../services/profileService";
import type { ApiSuccessResponse } from "../types/api";
import type { AuthenticatedUser } from "../types/auth";
import type { SelfProfile } from "../types/profile";
import { AppError } from "../utils/appError";
import {
  uploadAvatarToImgBB,
  validateAvatarUploadInput,
  type ValidatedAvatarPayload,
} from "../utils/avatarUpload";
import { validateUpdateProfileInput } from "../utils/profileValidator";

export interface UploadAvatarControllerDeps {
  getApiKey?: (() => string | undefined) | undefined;
  uploadAvatar?: ((options: { apiKey: string; payload: ValidatedAvatarPayload }) => Promise<string>) | undefined;
  saveProfileAvatar?: ((user: AuthenticatedUser, avatarUrl: string) => Promise<SelfProfile>) | undefined;
}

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

export function createUploadMyProfileAvatarHandler(
  deps: UploadAvatarControllerDeps = {},
): RequestHandler {
  const getApiKey = deps.getApiKey ?? (() => env.imgbbApiKey);
  const uploadAvatar = deps.uploadAvatar ?? ((options) => uploadAvatarToImgBB(options));
  const saveProfileAvatar =
    deps.saveProfileAvatar ??
    ((user, avatarUrl) => updateSelfProfile(user, { avatarUrl }));

  return async (req, res, next) => {
    try {
      if (!req.user) {
        throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
      }

      const apiKey = getApiKey()?.trim();
      if (!apiKey) {
        throw new AppError(
          "Image upload is not configured on the server.",
          503,
          "IMAGE_UPLOAD_NOT_CONFIGURED",
        );
      }

      const validatedPayload = validateAvatarUploadInput(req.body);
      const hostedUrl = await uploadAvatar({ apiKey, payload: validatedPayload });
      const data = await saveProfileAvatar(req.user, hostedUrl);

      const responsePayload: ApiSuccessResponse<SelfProfile> = {
        success: true,
        message: "Profile picture updated successfully.",
        data,
      };
      res.status(200).json(responsePayload);
    } catch (error) {
      next(error);
    }
  };
}

export const uploadMyProfileAvatarController: RequestHandler =
  createUploadMyProfileAvatarHandler();
