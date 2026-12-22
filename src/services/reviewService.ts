import { Types } from "mongoose";
import { Appointment } from "../models/Appointment";
import { Review, toPublicReview, type ReviewDocument } from "../models/Review";
import { User } from "../models/User";
import type {
  CreateReviewInput,
  ReviewListQuery,
  ReviewListResponseData,
  ReviewModerationStatus,
  ReviewResponseData,
} from "../types/review";
import { AppError } from "../utils/appError";
import { buildPagination } from "../utils/pagination";

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function toReviewResponse(review: ReviewDocument): ReviewResponseData {
  const result: ReviewResponseData = {
    review: {
      id: (review._id as Types.ObjectId).toString(),
      appointmentId: review.appointmentId.toString(),
      patientId: review.patientId.toString(),
      operatorId: review.operatorId.toString(),
      rating: review.rating,
      moderationStatus: review.moderationStatus,
      createdAt: review.createdAt.toISOString(),
      updatedAt: review.updatedAt.toISOString(),
    },
  };
  if (review.reviewText !== undefined && review.reviewText.length > 0) {
    result.review.reviewText = review.reviewText;
  }
  return result;
}

export async function createReview(
  patientId: string,
  input: CreateReviewInput,
): Promise<ReviewResponseData> {
  const appointment = await Appointment.findById(input.appointmentId);
  if (!appointment) {
    throw new AppError("Appointment not found.", 404, "APPOINTMENT_NOT_FOUND");
  }

  if (appointment.patientId.toString() !== patientId) {
    throw new AppError(
      "You can only review your own appointments.",
      403,
      "FORBIDDEN",
    );
  }

  if (appointment.status !== "COMPLETED") {
    throw new AppError(
      `Only completed appointments can be reviewed (current status: ${appointment.status}).`,
      409,
      "APPOINTMENT_NOT_REVIEWABLE",
    );
  }

  const alreadyReviewed = await Review.exists({ appointmentId: appointment._id });
  if (alreadyReviewed) {
    throw new AppError("This appointment has already been reviewed.", 409, "REVIEW_ALREADY_EXISTS");
  }

  const data = {
    appointmentId: appointment._id as Types.ObjectId,
    patientId: new Types.ObjectId(patientId),
    operatorId: appointment.operatorId,
    rating: input.rating,
    moderationStatus: "PENDING" as const,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...(input.reviewText !== undefined ? { reviewText: input.reviewText } : {}),
  };

  try {
    const review = await Review.create(data);
    return toReviewResponse(review);
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError("This appointment has already been reviewed.", 409, "REVIEW_ALREADY_EXISTS");
    }
    throw error;
  }
}

export async function listPublicDoctorReviews(
  doctorId: string,
  query: ReviewListQuery,
): Promise<ReviewListResponseData> {
  const doctor = await User.findOne({
    _id: new Types.ObjectId(doctorId),
    role: "OPERATOR",
    isActive: true,
    operatorApprovalStatus: "APPROVED",
  }).select("_id");
  if (!doctor) {
    throw new AppError("Doctor not found or unavailable.", 404, "DOCTOR_NOT_FOUND");
  }

  const filter: Record<string, unknown> = {
    operatorId: doctor._id,
    moderationStatus: "APPROVED",
  };
  const skip = (query.page - 1) * query.limit;
  // toPublicReview is the privacy boundary; no raw document is returned.
  const [reviews, total] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit),
    Review.countDocuments(filter),
  ]);

  return {
    reviews: reviews.map(toPublicReview),
    pagination: buildPagination(query.page, query.limit, total),
  };
}

export async function moderateReview(
  reviewId: string,
  status: Exclude<ReviewModerationStatus, "PENDING">,
): Promise<ReviewResponseData> {
  const review = await Review.findByIdAndUpdate(
    reviewId,
    { $set: { moderationStatus: status } },
    { new: true, runValidators: true },
  );
  if (!review) {
    throw new AppError("Review not found.", 404, "REVIEW_NOT_FOUND");
  }
  return toReviewResponse(review);
}
