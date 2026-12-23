import type { ContactCategory, CreateContactMessageInput } from "../types/contact";
import { AppError } from "./appError";
import { asRecord, readRequiredString } from "./commonValidator";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ALLOWED_FIELDS: ReadonlySet<string> = new Set([
  "fullName",
  "email",
  "subject",
  "message",
  "category",
]);

const CATEGORY_ALIASES: Readonly<Record<string, ContactCategory>> = {
  appointment: "APPOINTMENT_SUPPORT",
  appointment_support: "APPOINTMENT_SUPPORT",
  "appointment support": "APPOINTMENT_SUPPORT",
  payment: "PAYMENT_ISSUES",
  payment_issues: "PAYMENT_ISSUES",
  "payment issues": "PAYMENT_ISSUES",
  technical: "TECHNICAL_SUPPORT",
  technical_support: "TECHNICAL_SUPPORT",
  "technical support": "TECHNICAL_SUPPORT",
  general: "GENERAL_INQUIRY",
  general_inquiry: "GENERAL_INQUIRY",
  "general inquiry": "GENERAL_INQUIRY",
};

function parseCategory(rawValue: unknown): ContactCategory {
  if (rawValue === undefined || rawValue === null || rawValue === "") {
    return "GENERAL_INQUIRY";
  }

  if (typeof rawValue !== "string") {
    throw new AppError("Field \"category\" must be a valid string.", 400, "VALIDATION_ERROR");
  }

  const normalized = rawValue.trim().toLowerCase().replace(/\s+/g, " ");
  const resolved = CATEGORY_ALIASES[normalized];
  if (!resolved) {
    throw new AppError("Invalid support category.", 400, "VALIDATION_ERROR");
  }

  return resolved;
}

export function validateContactSubmission(body: unknown): CreateContactMessageInput {
  const record = asRecord(body);

  for (const key of Object.keys(record)) {
    if (!ALLOWED_FIELDS.has(key)) {
      throw new AppError(`Field "${key}" is not allowed.`, 400, "VALIDATION_ERROR");
    }
  }

  const fullName = readRequiredString(record, "fullName", 100);
  if (fullName.length < 2) {
    throw new AppError("Full name must be at least 2 characters.", 400, "VALIDATION_ERROR");
  }

  const email = readRequiredString(record, "email", 254).toLowerCase();
  if (!EMAIL_PATTERN.test(email)) {
    throw new AppError("Please provide a valid email address.", 400, "VALIDATION_ERROR");
  }

  const subject = readRequiredString(record, "subject", 150);
  if (subject.length < 3) {
    throw new AppError("Subject must be at least 3 characters.", 400, "VALIDATION_ERROR");
  }

  const message = readRequiredString(record, "message", 2000);
  if (message.length < 10) {
    throw new AppError("Message must be at least 10 characters.", 400, "VALIDATION_ERROR");
  }

  const category = parseCategory(record["category"]);

  return {
    fullName,
    email,
    subject,
    message,
    category,
  };
}
