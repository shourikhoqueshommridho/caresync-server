import type { RequestHandler } from "express";
import { User, normalizeUserRole } from "../models/User";
import type { UserRole } from "../types/auth";
import { AppError } from "../utils/appError";
import { verifyAccessToken } from "../utils/jwt";

function extractBearerToken(authorizationHeader: string | undefined): string {
  if (!authorizationHeader) {
    throw new AppError("Authentication required.", 401, "MISSING_TOKEN");
  }

  const parts = authorizationHeader.trim().split(/\s+/);
  const scheme = parts[0];
  const token = parts[1];

  if (parts.length !== 2 || scheme !== "Bearer" || !token) {
    throw new AppError(
      "Authorization header must use Bearer token format.",
      401,
      "INVALID_TOKEN",
    );
  }

  return token;
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  try {
    const token = extractBearerToken(req.headers.authorization);
    const payload = verifyAccessToken(token);

    const user = await User.findById(payload.sub).select(
      "email role isActive operatorApprovalStatus",
    );
    if (!user) {
      throw new AppError("Invalid authentication token.", 401, "INVALID_TOKEN");
    }

    if (!user.isActive) {
      throw new AppError(
        "Your account is inactive. Please contact support.",
        403,
        "ACCOUNT_INACTIVE",
      );
    }

    const role = normalizeUserRole(user.role);
    req.user = {
      id: user._id.toString(),
      email: user.email,
      role,
    };

    if (role === "OPERATOR") {
      req.user.operatorApprovalStatus = user.operatorApprovalStatus ?? "PENDING";
    }

    next();
  } catch (error) {
    next(error);
  }
};

export function authorizeRoles(...allowedRoles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(new AppError("Authentication required.", 401, "UNAUTHORIZED"));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          "You do not have permission to perform this action.",
          403,
          "FORBIDDEN",
        ),
      );
      return;
    }

    next();
  };
}

export const requireApprovedOperator: RequestHandler = (req, _res, next) => {
  if (!req.user) {
    next(new AppError("Authentication required.", 401, "UNAUTHORIZED"));
    return;
  }

  if (req.user.role !== "OPERATOR") {
    next(
      new AppError(
        "You do not have permission to perform this action.",
        403,
        "FORBIDDEN",
      ),
    );
    return;
  }

  if (req.user.operatorApprovalStatus !== "APPROVED") {
    next(
      new AppError(
        "Your operator account is pending admin verification or has been rejected.",
        403,
        "OPERATOR_NOT_APPROVED",
      ),
    );
    return;
  }

  next();
};

export const requirePatient: RequestHandler = authorizeRoles("PATIENT");
export const requireOperator: RequestHandler = authorizeRoles("OPERATOR");
export const requireAdmin: RequestHandler = authorizeRoles("ADMIN");

// Backward-compatible alias for any callers importing requireUser
export const requireUser: RequestHandler = requirePatient;
