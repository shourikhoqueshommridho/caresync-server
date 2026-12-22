import { Types } from "mongoose";
import type {
  LoginInput,
  PublicRegistrationRole,
  RegisterInput,
} from "../types/auth";
import { AppError } from "./appError";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UPPERCASE_PATTERN = /[A-Z]/;
const LOWERCASE_PATTERN = /[a-z]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalProfileImage(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new AppError("Profile image must be a valid URL string.", 400, "VALIDATION_ERROR");
  }

  const trimmed = value.trim();
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    throw new AppError(
      "Profile image must be a valid http or https URL.",
      400,
      "VALIDATION_ERROR",
    );
  }

  return trimmed;
}

function readPublicRegistrationRole(value: unknown): PublicRegistrationRole {
  if (value === undefined || value === null || value === "") {
    return "PATIENT";
  }

  if (typeof value !== "string") {
    throw new AppError(
      "Account role must be PATIENT or OPERATOR.",
      400,
      "VALIDATION_ERROR",
    );
  }

  const normalized = value.trim().toUpperCase();

  if (normalized === "ADMIN") {
    throw new AppError(
      "Admin accounts cannot be created through public registration.",
      403,
      "FORBIDDEN_ROLE",
    );
  }

  if (normalized === "PATIENT" || normalized === "OPERATOR") {
    return normalized;
  }

  throw new AppError(
    "Invalid account role. Only PATIENT and OPERATOR are allowed.",
    400,
    "VALIDATION_ERROR",
  );
}


function readRequiredOperatorDepartmentId(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new AppError(
      "Medical department is required for operator registration.",
      400,
      "VALIDATION_ERROR",
    );
  }

  const trimmed = value.trim();
  if (!Types.ObjectId.isValid(trimmed)) {
    throw new AppError(
      "Invalid medical department ID.",
      400,
      "VALIDATION_ERROR",
    );
  }

  return trimmed;
}

export function validateRegisterInput(body: unknown): RegisterInput {
  if (!isRecord(body)) {
    throw new AppError("Invalid request body.", 400, "VALIDATION_ERROR");
  }

  const rawName = body["name"];
  const rawEmail = body["email"];
  const rawPassword = body["password"];

  if (typeof rawName !== "string") {
    throw new AppError("Name is required.", 400, "VALIDATION_ERROR");
  }
  const name = rawName.trim();
  if (name.length < 2 || name.length > 100) {
    throw new AppError(
      "Name must be between 2 and 100 characters.",
      400,
      "VALIDATION_ERROR",
    );
  }

  if (typeof rawEmail !== "string") {
    throw new AppError("Email is required.", 400, "VALIDATION_ERROR");
  }
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) {
    throw new AppError("Please provide a valid email address.", 400, "VALIDATION_ERROR");
  }

  if (typeof rawPassword !== "string") {
    throw new AppError("Password is required.", 400, "VALIDATION_ERROR");
  }
  if (rawPassword.length < 6) {
    throw new AppError(
      "Password must be at least 6 characters long.",
      400,
      "VALIDATION_ERROR",
    );
  }
  if (!UPPERCASE_PATTERN.test(rawPassword) || !LOWERCASE_PATTERN.test(rawPassword)) {
    throw new AppError(
      "Password must include at least one uppercase and one lowercase letter.",
      400,
      "VALIDATION_ERROR",
    );
  }

  const role = readPublicRegistrationRole(body["role"]);
  const profileImage = readOptionalProfileImage(body["profileImage"]);

  // Any client-supplied isActive or operatorApprovalStatus fields are
  // intentionally ignored to prevent privilege escalation.
  const input: RegisterInput = {
    name,
    email,
    password: rawPassword,
    role,
  };

  if (role === "OPERATOR") {
    input.departmentId = readRequiredOperatorDepartmentId(body["departmentId"]);
  }

  if (profileImage !== undefined) {
    input.profileImage = profileImage;
  }

  return input;
}

export function validateLoginInput(body: unknown): LoginInput {
  if (!isRecord(body)) {
    throw new AppError("Invalid request body.", 400, "VALIDATION_ERROR");
  }

  const rawEmail = body["email"];
  const rawPassword = body["password"];

  if (typeof rawEmail !== "string" || rawEmail.trim().length === 0) {
    throw new AppError("Email is required.", 400, "VALIDATION_ERROR");
  }
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email)) {
    throw new AppError("Please provide a valid email address.", 400, "VALIDATION_ERROR");
  }

  if (typeof rawPassword !== "string" || rawPassword.length === 0) {
    throw new AppError("Password is required.", 400, "VALIDATION_ERROR");
  }

  return {
    email,
    password: rawPassword,
  };
}
