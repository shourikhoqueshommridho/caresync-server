import type { RequestHandler } from "express";
import {
  createReview,
  listPublicDoctorReviews,
  moderateReview,
} from "../services/reviewService";
import type { ApiSuccessResponse } from "../types/api";
import type { ReviewListResponseData, ReviewResponseData } from "../types/review";
import { AppError } from "../utils/appError";
import { validateObjectIdString } from "../utils/commonValidator";
import { validateDoctorIdParam } from "../utils/doctorValidator";
import {
  validateCreateReviewInput,
  validateModerationStatus,
  validateReviewListQuery,
} from "../utils/reviewValidator";

export const submitReviewController: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required.", 401, "UNAUTHORIZED");
    }
    const input = validateCreateReviewInput(req.body);
    const data = await createReview(req.user.id, input);
    const payload: ApiSuccessResponse<ReviewResponseData> = {
      success: true,
      message: "Review submitted and awaiting moderation.",
      data,
    };
    res.status(201).json(payload);
  } catch (error) {
    next(error);
  }
};

export const listPublicReviewsController: RequestHandler = async (req, res, next) => {
  try {
    const doctorId = validateDoctorIdParam(req.params["id"]);
    const query = validateReviewListQuery(req.query);
    const data = await listPublicDoctorReviews(doctorId, query);
    const payload: ApiSuccessResponse<ReviewListResponseData> = {
      success: true,
      message: "Doctor reviews retrieved successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};

export const adminModerateReviewController: RequestHandler = async (req, res, next) => {
  try {
    const reviewId = validateObjectIdString(req.params["id"], "Review ID", "INVALID_REVIEW_ID");
    const status = validateModerationStatus(req.body);
    const data = await moderateReview(reviewId, status);
    const payload: ApiSuccessResponse<ReviewResponseData> = {
      success: true,
      message: "Review moderation updated successfully.",
      data,
    };
    res.status(200).json(payload);
  } catch (error) {
    next(error);
  }
};
