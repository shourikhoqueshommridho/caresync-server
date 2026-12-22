import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import {
  REVIEW_MODERATION_STATUSES,
  type PublicReview,
  type ReviewModerationStatus,
} from "../types/review";

export interface IReview {
  appointmentId: Types.ObjectId;
  patientId: Types.ObjectId;
  operatorId: Types.ObjectId;
  rating: number;
  reviewText?: string;
  moderationStatus: ReviewModerationStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type ReviewDocument = HydratedDocument<IReview>;

const reviewSchema = new Schema<IReview>(
  {
    appointmentId: {
      type: Schema.Types.ObjectId,
      ref: "Appointment",
      required: [true, "Appointment reference is required."],
    },
    patientId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Patient reference is required."],
    },
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Operator reference is required."],
    },
    rating: {
      type: Number,
      required: [true, "Rating is required."],
      min: [1, "Rating must be at least 1."],
      max: [5, "Rating cannot exceed 5."],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: "Rating must be a whole number.",
      },
    },
    reviewText: {
      type: String,
      trim: true,
      maxlength: [1000, "Review text cannot exceed 1000 characters."],
    },
    moderationStatus: {
      type: String,
      enum: REVIEW_MODERATION_STATUSES,
      default: "PENDING",
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        return ret;
      },
    },
  },
);

// One review per appointment is enforced by MongoDB, not only by an application check.
reviewSchema.index({ appointmentId: 1 }, { unique: true });
reviewSchema.index({ operatorId: 1, moderationStatus: 1, createdAt: -1 });
reviewSchema.index({ patientId: 1, createdAt: -1 });

export const Review = model<IReview>("Review", reviewSchema);

export function toPublicReview(review: ReviewDocument): PublicReview {
  const publicReview: PublicReview = {
    id: (review._id as Types.ObjectId).toString(),
    operatorId: review.operatorId.toString(),
    rating: review.rating,
    createdAt: review.createdAt.toISOString(),
  };
  if (review.reviewText !== undefined && review.reviewText.length > 0) {
    publicReview.reviewText = review.reviewText;
  }
  return publicReview;
}
