import { REVIEW_MODERATION_STATUSES, type ReviewModerationStatus } from "../types/review";
import { AppError } from "./appError";
import {
  asRecord,
  parsePositiveInteger,
  readOptionalString,
  readSingleQueryString,
  validateObjectIdString,
} from "./commonValidator";
import type { CreateReviewInput, ReviewListQuery } from "../types/review";

export function validateCreateReviewInput(body: unknown): CreateReviewInput {
  const record = asRecord(body);
  const appointmentId = validateObjectIdString(
    record["appointmentId"],
    "Appointment ID",
    "INVALID_APPOINTMENT_ID",
  );

  const rating = record["rating"];
  if (typeof rating !== "number" || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new AppError("Rating must be a whole number between 1 and 5.", 400, "VALIDATION_ERROR");
  }

  const reviewText = readOptionalString(record, "reviewText", 1000);
  const input: CreateReviewInput = { appointmentId, rating };
  if (reviewText !== undefined && reviewText.length > 0) {
    input.reviewText = reviewText;
  }
  return input;
}

export function validateReviewListQuery(query: unknown): ReviewListQuery {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};
  return {
    page: parsePositiveInteger(readSingleQueryString(record["page"], "page"), "page", 1),
    limit: parsePositiveInteger(
      readSingleQueryString(record["limit"], "limit"),
      "limit",
      10,
      100,
    ),
  };
}

export function validateModerationStatus(body: unknown): Exclude<ReviewModerationStatus, "PENDING"> {
  const record = asRecord(body);
  const status = record["status"];
  if (typeof status !== "string" || !(REVIEW_MODERATION_STATUSES as readonly string[]).includes(status)) {
    throw new AppError(
      `Moderation status must be one of: ${REVIEW_MODERATION_STATUSES.join(", ")}.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  if (status === "PENDING") {
    throw new AppError("Reviews cannot be returned to PENDING by moderation.", 400, "VALIDATION_ERROR");
  }
  return status as Exclude<ReviewModerationStatus, "PENDING">;
}
