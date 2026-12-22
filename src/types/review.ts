import type { PaginationMeta } from "./booking";

export const REVIEW_MODERATION_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type ReviewModerationStatus = (typeof REVIEW_MODERATION_STATUSES)[number];

export const PUBLIC_REVIEW_STATUSES: readonly ReviewModerationStatus[] = ["APPROVED"];

/** Public projection: deliberately excludes patient identity and internal moderation data. */
export interface PublicReview {
  id: string;
  operatorId: string;
  rating: number;
  reviewText?: string;
  createdAt: string;
}

export interface CreateReviewInput {
  appointmentId: string;
  rating: number;
  reviewText?: string;
}

export interface ReviewResponseData {
  review: {
    id: string;
    appointmentId: string;
    patientId: string;
    operatorId: string;
    rating: number;
    reviewText?: string;
    moderationStatus: ReviewModerationStatus;
    createdAt: string;
    updatedAt: string;
  };
}

export interface ReviewListQuery {
  page: number;
  limit: number;
}

export interface ReviewListResponseData {
  reviews: PublicReview[];
  pagination: PaginationMeta;
}
