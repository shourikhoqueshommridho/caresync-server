import type { ErrorRequestHandler } from "express";
import { env } from "../config/env";
import type { ApiErrorResponse } from "../types/api";
import { AppError } from "../utils/appError";

interface SyntaxErrorWithStatus extends SyntaxError {
  status?: number;
  body?: unknown;
}

function isInvalidJsonBodyError(err: unknown): err is SyntaxErrorWithStatus {
  return (
    err instanceof SyntaxError &&
    "body" in err &&
    "status" in err &&
    (err as SyntaxErrorWithStatus).status === 400
  );
}

/**
 * Centralized error-handling middleware compatible with Express 5.
 */
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  let statusCode = 500;
  let code = "INTERNAL_SERVER_ERROR";
  let message = "An unexpected error occurred.";
  let details: string | undefined;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
  } else if (isInvalidJsonBodyError(err)) {
    statusCode = 400;
    code = "INVALID_JSON";
    message = "Request body contains invalid JSON.";
  } else if (err instanceof Error) {
    if (env.nodeEnv !== "production") {
      details = err.message;
    }
  }

  if (statusCode >= 500) {
    console.error("[ERROR]", err);
  }

  const errorPayload: ApiErrorResponse["error"] = details
    ? { code, details }
    : { code };

  const responseBody: ApiErrorResponse = {
    success: false,
    message,
    error: errorPayload,
  };

  res.status(statusCode).json(responseBody);
};
