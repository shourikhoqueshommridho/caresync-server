import { CONSULTATION_MODES, SUPPORTED_CURRENCIES, type ConsultationMode, type SupportedCurrency } from "../types/booking";
import {
  PROFILE_VERIFICATION_STATUSES,
  type AdminApproveVerificationInput,
  type AdminRejectVerificationInput,
  type AdminVerificationListQuery,
  type BmdcCredentials,
  type CertificationEntry,
  type ConsultationInfo,
  type EducationEntry,
  type HospitalInfo,
  type ProfessionalProfileData,
  type ProfileVerificationStatus,
} from "../types/doctorProfile";
import { AppError } from "./appError";
import {
  asRecord,
  parsePositiveInteger,
  readOptionalString,
  readRequiredString,
  readSingleQueryString,
} from "./commonValidator";

const ALLOWED_PROFILE_FIELDS = new Set([
  "designation",
  "biography",
  "yearsOfExperience",
  "specialties",
  "conditionsTreated",
  "languages",
  "education",
  "certifications",
  "bmdcCredentials",
  "hospitalInfo",
  "consultationInfo",
]);

const ALLOWED_EDUCATION_FIELDS = new Set(["degrees", "institution", "passingYear"]);
const ALLOWED_CERTIFICATION_FIELDS = new Set(["certificationName", "issuingAuthority", "issueYear"]);
const ALLOWED_BMDC_FIELDS = new Set(["registrationNumber", "supportingDocumentUrl"]);
const ALLOWED_HOSPITAL_FIELDS = new Set(["hospitalName", "hospitalAddress", "position"]);
const ALLOWED_CONSULTATION_FIELDS = new Set([
  "consultationFee",
  "consultationCurrency",
  "consultationDuration",
  "consultationModes",
]);

const ALLOWED_APPROVE_FIELDS = new Set(["adminNotes"]);
const ALLOWED_REJECT_FIELDS = new Set(["reason", "adminNotes"]);

function rejectUnknownKeys(record: Record<string, unknown>, allowed: Set<string>, scope: string): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new AppError(
        `Field "${key}" is not allowed in ${scope}.`,
        400,
        "MASS_ASSIGNMENT_BLOCKED",
      );
    }
  }
}

function validateStringArray(
  raw: unknown,
  fieldName: string,
  maxItems: number,
  maxItemLength: number,
): string[] {
  if (!Array.isArray(raw)) {
    throw new AppError(`Field "${fieldName}" must be an array of strings.`, 400, "VALIDATION_ERROR");
  }
  if (raw.length > maxItems) {
    throw new AppError(
      `Field "${fieldName}" cannot contain more than ${maxItems} items.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  const normalized: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new AppError(`Every item in "${fieldName}" must be a string.`, 400, "VALIDATION_ERROR");
    }
    const trimmed = item.trim();
    if (trimmed.length === 0 || trimmed.length > maxItemLength) {
      throw new AppError(
        `Items in "${fieldName}" must be non-empty and at most ${maxItemLength} characters.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(trimmed);
    }
  }
  return normalized;
}

function validateYear(raw: unknown, fieldName: string): number {
  const currentYear = new Date().getUTCFullYear();
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1950 || raw > currentYear + 1) {
    throw new AppError(
      `Field "${fieldName}" must be a valid integer year between 1950 and ${currentYear + 1}.`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return raw;
}

function validateEducationArray(raw: unknown): EducationEntry[] {
  if (!Array.isArray(raw)) {
    throw new AppError('Field "education" must be an array.', 400, "VALIDATION_ERROR");
  }
  if (raw.length > 20) {
    throw new AppError("At most 20 education entries are allowed.", 400, "VALIDATION_ERROR");
  }
  return raw.map((entry, idx) => {
    const rec = asRecord(entry, `education[${idx}] must be a JSON object.`);
    rejectUnknownKeys(rec, ALLOWED_EDUCATION_FIELDS, `education[${idx}]`);
    return {
      degrees: readRequiredString(rec, "degrees", 150),
      institution: readRequiredString(rec, "institution", 200),
      passingYear: validateYear(rec["passingYear"], `education[${idx}].passingYear`),
    };
  });
}

function validateCertificationsArray(raw: unknown): CertificationEntry[] {
  if (!Array.isArray(raw)) {
    throw new AppError('Field "certifications" must be an array.', 400, "VALIDATION_ERROR");
  }
  if (raw.length > 25) {
    throw new AppError("At most 25 certification entries are allowed.", 400, "VALIDATION_ERROR");
  }
  return raw.map((entry, idx) => {
    const rec = asRecord(entry, `certifications[${idx}] must be a JSON object.`);
    rejectUnknownKeys(rec, ALLOWED_CERTIFICATION_FIELDS, `certifications[${idx}]`);
    return {
      certificationName: readRequiredString(rec, "certificationName", 200),
      issuingAuthority: readRequiredString(rec, "issuingAuthority", 200),
      issueYear: validateYear(rec["issueYear"], `certifications[${idx}].issueYear`),
    };
  });
}

function assertHttpsUrl(url: string, fieldName: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new AppError(`Field "${fieldName}" must be a valid https:// URL.`, 400, "VALIDATION_ERROR");
  }
  if (parsed.protocol !== "https:") {
    throw new AppError(
      `Field "${fieldName}" must use HTTPS for secure document handling.`,
      400,
      "VALIDATION_ERROR",
    );
  }
}

function validateBmdcCredentials(raw: unknown): BmdcCredentials {
  const rec = asRecord(raw, "bmdcCredentials must be a JSON object.");
  rejectUnknownKeys(rec, ALLOWED_BMDC_FIELDS, "bmdcCredentials");
  const result: BmdcCredentials = {};

  if (rec["registrationNumber"] !== undefined) {
    const reg = readOptionalString(rec, "registrationNumber", 60);
    if (reg !== undefined) {
      if (reg.length > 0 && !/^[A-Za-z0-9\-\/\s]{3,60}$/.test(reg)) {
        throw new AppError(
          "BMDC registration number contains invalid characters or is too short.",
          400,
          "VALIDATION_ERROR",
        );
      }
      result.registrationNumber = reg;
    }
  }

  if (rec["supportingDocumentUrl"] !== undefined) {
    const docUrl = readOptionalString(rec, "supportingDocumentUrl", 500);
    if (docUrl !== undefined) {
      if (docUrl.length > 0) {
        assertHttpsUrl(docUrl, "bmdcCredentials.supportingDocumentUrl");
      }
      result.supportingDocumentUrl = docUrl;
    }
  }

  return result;
}

function validateHospitalInfo(raw: unknown): HospitalInfo {
  const rec = asRecord(raw, "hospitalInfo must be a JSON object.");
  rejectUnknownKeys(rec, ALLOWED_HOSPITAL_FIELDS, "hospitalInfo");
  const result: HospitalInfo = {};

  if (rec["hospitalName"] !== undefined) {
    const val = readOptionalString(rec, "hospitalName", 200);
    if (val !== undefined) result.hospitalName = val;
  }
  if (rec["hospitalAddress"] !== undefined) {
    const val = readOptionalString(rec, "hospitalAddress", 300);
    if (val !== undefined) result.hospitalAddress = val;
  }
  if (rec["position"] !== undefined) {
    const val = readOptionalString(rec, "position", 150);
    if (val !== undefined) result.position = val;
  }

  return result;
}

function validateConsultationInfo(raw: unknown): ConsultationInfo {
  const rec = asRecord(raw, "consultationInfo must be a JSON object.");
  rejectUnknownKeys(rec, ALLOWED_CONSULTATION_FIELDS, "consultationInfo");
  const result: ConsultationInfo = {};

  if (rec["consultationFee"] !== undefined) {
    const rawFee = rec["consultationFee"];
    if (typeof rawFee !== "number" || !Number.isFinite(rawFee) || rawFee < 0) {
      throw new AppError(
        "consultationInfo.consultationFee must be a finite non-negative number.",
        400,
        "VALIDATION_ERROR",
      );
    }
    const scaled = rawFee * 100;
    const minorUnits = Math.round(scaled);
    if (Math.abs(scaled - minorUnits) > 1e-8 || !Number.isSafeInteger(minorUnits)) {
      throw new AppError(
        "consultationInfo.consultationFee cannot have more than 2 decimal places.",
        400,
        "VALIDATION_ERROR",
      );
    }
    result.consultationFeeMinorUnits = minorUnits;
  }

  if (rec["consultationCurrency"] !== undefined) {
    const rawCurrency = rec["consultationCurrency"];
    if (
      typeof rawCurrency !== "string" ||
      !(SUPPORTED_CURRENCIES as readonly string[]).includes(rawCurrency.trim().toUpperCase())
    ) {
      throw new AppError("Unsupported consultation currency.", 400, "UNSUPPORTED_CURRENCY");
    }
    result.consultationCurrency = rawCurrency.trim().toUpperCase() as SupportedCurrency;
  }

  if (rec["consultationDuration"] !== undefined) {
    const duration = rec["consultationDuration"];
    if (typeof duration !== "number" || !Number.isInteger(duration) || duration < 5 || duration > 240) {
      throw new AppError(
        "consultationInfo.consultationDuration must be an integer between 5 and 240 minutes.",
        400,
        "VALIDATION_ERROR",
      );
    }
    result.consultationDuration = duration;
  }

  if (rec["consultationModes"] !== undefined) {
    const rawModes = rec["consultationModes"];
    if (!Array.isArray(rawModes) || rawModes.length === 0 || rawModes.length > 10) {
      throw new AppError(
        'consultationInfo.consultationModes must be a non-empty array of valid modes ("video", "in-person").',
        400,
        "VALIDATION_ERROR",
      );
    }
    const uniqueModes = new Set<ConsultationMode>();
    for (const mode of rawModes) {
      if (typeof mode !== "string" || !(CONSULTATION_MODES as readonly string[]).includes(mode)) {
        throw new AppError(
          'Invalid consultation mode. Allowed values: "video", "in-person".',
          400,
          "VALIDATION_ERROR",
        );
      }
      uniqueModes.add(mode as ConsultationMode);
    }
    result.consultationModes = [...uniqueModes];
  }

  return result;
}

export function validateProfessionalProfileInput(body: unknown): ProfessionalProfileData {
  const record = asRecord(body);
  rejectUnknownKeys(record, ALLOWED_PROFILE_FIELDS, "professional profile");

  if (Object.keys(record).length === 0) {
    throw new AppError(
      "At least one professional profile field must be provided.",
      400,
      "VALIDATION_ERROR",
    );
  }

  const result: ProfessionalProfileData = {};

  if (record["designation"] !== undefined) {
    const val = readOptionalString(record, "designation", 150);
    if (val !== undefined) result.designation = val;
  }
  if (record["biography"] !== undefined) {
    const val = readOptionalString(record, "biography", 3000);
    if (val !== undefined) result.biography = val;
  }
  if (record["yearsOfExperience"] !== undefined) {
    const years = record["yearsOfExperience"];
    if (typeof years !== "number" || !Number.isInteger(years) || years < 0 || years > 80) {
      throw new AppError(
        "yearsOfExperience must be an integer between 0 and 80.",
        400,
        "VALIDATION_ERROR",
      );
    }
    result.yearsOfExperience = years;
  }
  if (record["specialties"] !== undefined) {
    result.specialties = validateStringArray(record["specialties"], "specialties", 20, 80);
  }
  if (record["conditionsTreated"] !== undefined) {
    result.conditionsTreated = validateStringArray(
      record["conditionsTreated"],
      "conditionsTreated",
      30,
      100,
    );
  }
  if (record["languages"] !== undefined) {
    result.languages = validateStringArray(record["languages"], "languages", 15, 50);
  }
  if (record["education"] !== undefined) {
    result.education = validateEducationArray(record["education"]);
  }
  if (record["certifications"] !== undefined) {
    result.certifications = validateCertificationsArray(record["certifications"]);
  }
  if (record["bmdcCredentials"] !== undefined) {
    result.bmdcCredentials = validateBmdcCredentials(record["bmdcCredentials"]);
  }
  if (record["hospitalInfo"] !== undefined) {
    result.hospitalInfo = validateHospitalInfo(record["hospitalInfo"]);
  }
  if (record["consultationInfo"] !== undefined) {
    result.consultationInfo = validateConsultationInfo(record["consultationInfo"]);
  }

  return result;
}

export function validateAdminVerificationListQuery(query: unknown): AdminVerificationListQuery {
  const rec = asRecord(query, "Invalid query parameters.");
  const page = parsePositiveInteger(readSingleQueryString(rec["page"], "page"), "page", 1, 1000);
  const limit = parsePositiveInteger(readSingleQueryString(rec["limit"], "limit"), "limit", 20, 100);
  const rawStatus = readSingleQueryString(rec["status"], "status");
  const search = readSingleQueryString(rec["search"], "search");

  const result: AdminVerificationListQuery = { page, limit };

  if (rawStatus !== undefined && rawStatus.length > 0) {
    const normalized = rawStatus.toUpperCase();
    if (!(PROFILE_VERIFICATION_STATUSES as readonly string[]).includes(normalized)) {
      throw new AppError(
        `Invalid verification status filter. Allowed values: ${PROFILE_VERIFICATION_STATUSES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.status = normalized as ProfileVerificationStatus;
  }

  if (search !== undefined && search.length > 0) {
    if (search.length > 100) {
      throw new AppError('Query parameter "search" cannot exceed 100 characters.', 400, "VALIDATION_ERROR");
    }
    result.search = search;
  }

  return result;
}

export function validateAdminApproveInput(body: unknown): AdminApproveVerificationInput {
  if (body === undefined || body === null) {
    return {};
  }
  const rec = asRecord(body);
  rejectUnknownKeys(rec, ALLOWED_APPROVE_FIELDS, "approval payload");
  const result: AdminApproveVerificationInput = {};
  if (rec["adminNotes"] !== undefined) {
    const notes = readOptionalString(rec, "adminNotes", 1000);
    if (notes !== undefined && notes.length > 0) {
      result.adminNotes = notes;
    }
  }
  return result;
}

export function validateAdminRejectInput(body: unknown): AdminRejectVerificationInput {
  const rec = asRecord(body);
  rejectUnknownKeys(rec, ALLOWED_REJECT_FIELDS, "rejection payload");
  const reason = readRequiredString(rec, "reason", 1000);
  if (reason.length < 5) {
    throw new AppError(
      "Rejection reason must be at least 5 characters long.",
      400,
      "VALIDATION_ERROR",
    );
  }
  const result: AdminRejectVerificationInput = { reason };
  if (rec["adminNotes"] !== undefined) {
    const notes = readOptionalString(rec, "adminNotes", 1000);
    if (notes !== undefined && notes.length > 0) {
      result.adminNotes = notes;
    }
  }
  return result;
}
