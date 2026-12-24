import mongoose, { Types, type ClientSession } from "mongoose";
import { recordAdminAction } from "../models/AdminAuditLog";
import {
  DoctorProfessionalProfile,
  type DoctorProfessionalProfileDocument,
} from "../models/DoctorProfessionalProfile";
import { User, normalizeUserRole } from "../models/User";
import type {
  AdminApproveVerificationInput,
  AdminRejectVerificationInput,
  AdminVerificationDetailResponseData,
  AdminVerificationListQuery,
  AdminVerificationListResponseData,
  AdminVerificationSummary,
  ConsultationInfo,
  DoctorOwnProfileResponseData,
  DoctorProfileVerificationStatusView,
  ProfessionalProfileData,
  PublicProfessionalProfile,
} from "../types/doctorProfile";
import { escapeRegex } from "../utils/adminValidator";
import { AppError } from "../utils/appError";
import { buildPagination } from "../utils/pagination";

const MAX_OPTIMISTIC_RETRIES = 3;

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isMongoDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}

function isMongoTransactionUnsupportedError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  const message = (error as { message?: unknown }).message;
  if (code === 20) {
    return true;
  }
  return (
    typeof message === "string" &&
    (message.includes("Transaction numbers are only allowed on a replica set member or mongos") ||
      message.includes("does not support transactions"))
  );
}

function hydrateConsultationInfo(info?: ConsultationInfo): ConsultationInfo | undefined {
  if (!info) {
    return undefined;
  }
  const result: ConsultationInfo = {};
  if (info.consultationFeeMinorUnits !== undefined) {
    result.consultationFeeMinorUnits = info.consultationFeeMinorUnits;
    result.consultationFee = Number((info.consultationFeeMinorUnits / 100).toFixed(2));
  }
  if (info.consultationCurrency !== undefined) {
    result.consultationCurrency = info.consultationCurrency;
  }
  if (info.consultationDuration !== undefined) {
    result.consultationDuration = info.consultationDuration;
  }
  if (info.consultationModes !== undefined && info.consultationModes.length > 0) {
    result.consultationModes = [...info.consultationModes];
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function hydrateDraft(data?: ProfessionalProfileData): ProfessionalProfileData {
  if (!data) {
    return {};
  }
  const result: ProfessionalProfileData = {};
  if (data.designation !== undefined && data.designation.length > 0) {
    result.designation = data.designation;
  }
  if (data.biography !== undefined && data.biography.length > 0) {
    result.biography = data.biography;
  }
  if (data.yearsOfExperience !== undefined) {
    result.yearsOfExperience = data.yearsOfExperience;
  }
  if (data.specialties !== undefined && data.specialties.length > 0) {
    result.specialties = [...data.specialties];
  }
  if (data.conditionsTreated !== undefined && data.conditionsTreated.length > 0) {
    result.conditionsTreated = [...data.conditionsTreated];
  }
  if (data.languages !== undefined && data.languages.length > 0) {
    result.languages = [...data.languages];
  }
  if (data.education !== undefined && data.education.length > 0) {
    result.education = data.education.map((entry) => ({
      degrees: entry.degrees,
      institution: entry.institution,
      passingYear: entry.passingYear,
    }));
  }
  if (data.certifications !== undefined && data.certifications.length > 0) {
    result.certifications = data.certifications.map((entry) => ({
      certificationName: entry.certificationName,
      issuingAuthority: entry.issuingAuthority,
      issueYear: entry.issueYear,
    }));
  }
  if (
    data.bmdcCredentials &&
    (data.bmdcCredentials.registrationNumber || data.bmdcCredentials.supportingDocumentUrl)
  ) {
    result.bmdcCredentials = {};
    if (data.bmdcCredentials.registrationNumber) {
      result.bmdcCredentials.registrationNumber = data.bmdcCredentials.registrationNumber;
    }
    if (data.bmdcCredentials.supportingDocumentUrl) {
      result.bmdcCredentials.supportingDocumentUrl = data.bmdcCredentials.supportingDocumentUrl;
    }
  }
  if (
    data.hospitalInfo &&
    (data.hospitalInfo.hospitalName ||
      data.hospitalInfo.hospitalAddress ||
      data.hospitalInfo.position)
  ) {
    result.hospitalInfo = {};
    if (data.hospitalInfo.hospitalName) {
      result.hospitalInfo.hospitalName = data.hospitalInfo.hospitalName;
    }
    if (data.hospitalInfo.hospitalAddress) {
      result.hospitalInfo.hospitalAddress = data.hospitalInfo.hospitalAddress;
    }
    if (data.hospitalInfo.position) {
      result.hospitalInfo.position = data.hospitalInfo.position;
    }
  }
  const consultationInfo = hydrateConsultationInfo(data.consultationInfo);
  if (consultationInfo) {
    result.consultationInfo = consultationInfo;
  }
  return result;
}

/**
 * Converts an Admin-approved snapshot into a strictly public-safe projection.
 * Never exposes supportingDocumentUrl, adminNotes, rejectionReason, or drafts.
 *
 * `verifiedAt` uses `approvedAt` (never overwritten on rejection), with a
 * backward-compatible fallback to `legacyReviewedAt` only for pre-migration
 * documents that do not yet carry `approvedAt`.
 */
export function toPublicProfessionalProfile(
  approvedSnapshot?: ProfessionalProfileData,
  approvedAt?: Date,
  legacyReviewedAt?: Date,
): PublicProfessionalProfile | undefined {
  if (!approvedSnapshot) {
    return undefined;
  }
  const result: PublicProfessionalProfile = {};

  if (approvedSnapshot.designation !== undefined && approvedSnapshot.designation.length > 0) {
    result.designation = approvedSnapshot.designation;
  }
  if (approvedSnapshot.biography !== undefined && approvedSnapshot.biography.length > 0) {
    result.biography = approvedSnapshot.biography;
  }
  if (approvedSnapshot.yearsOfExperience !== undefined) {
    result.yearsOfExperience = approvedSnapshot.yearsOfExperience;
  }
  if (approvedSnapshot.specialties !== undefined && approvedSnapshot.specialties.length > 0) {
    result.specialties = [...approvedSnapshot.specialties];
  }
  if (
    approvedSnapshot.conditionsTreated !== undefined &&
    approvedSnapshot.conditionsTreated.length > 0
  ) {
    result.conditionsTreated = [...approvedSnapshot.conditionsTreated];
  }
  if (approvedSnapshot.languages !== undefined && approvedSnapshot.languages.length > 0) {
    result.languages = [...approvedSnapshot.languages];
  }
  if (approvedSnapshot.education !== undefined && approvedSnapshot.education.length > 0) {
    result.education = approvedSnapshot.education.map((entry) => ({
      degrees: entry.degrees,
      institution: entry.institution,
      passingYear: entry.passingYear,
    }));
  }
  if (approvedSnapshot.certifications !== undefined && approvedSnapshot.certifications.length > 0) {
    result.certifications = approvedSnapshot.certifications.map((entry) => ({
      certificationName: entry.certificationName,
      issuingAuthority: entry.issuingAuthority,
      issueYear: entry.issueYear,
    }));
  }
  if (
    approvedSnapshot.bmdcCredentials?.registrationNumber &&
    approvedSnapshot.bmdcCredentials.registrationNumber.length > 0
  ) {
    result.bmdcRegistrationNumber = approvedSnapshot.bmdcCredentials.registrationNumber;
  }
  if (
    approvedSnapshot.hospitalInfo &&
    (approvedSnapshot.hospitalInfo.hospitalName ||
      approvedSnapshot.hospitalInfo.hospitalAddress ||
      approvedSnapshot.hospitalInfo.position)
  ) {
    result.hospitalInfo = {};
    if (approvedSnapshot.hospitalInfo.hospitalName) {
      result.hospitalInfo.hospitalName = approvedSnapshot.hospitalInfo.hospitalName;
    }
    if (approvedSnapshot.hospitalInfo.hospitalAddress) {
      result.hospitalInfo.hospitalAddress = approvedSnapshot.hospitalInfo.hospitalAddress;
    }
    if (approvedSnapshot.hospitalInfo.position) {
      result.hospitalInfo.position = approvedSnapshot.hospitalInfo.position;
    }
  }
  const consultationInfo = hydrateConsultationInfo(approvedSnapshot.consultationInfo);
  if (consultationInfo) {
    result.consultationInfo = consultationInfo;
  }

  const effectiveApprovedAt = approvedAt ?? legacyReviewedAt;
  if (effectiveApprovedAt) {
    result.verifiedAt = effectiveApprovedAt.toISOString();
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Strips private fields from a snapshot before persisting it as approvedSnapshot.
 */
export function sanitizeSnapshotForPublicApproval(
  snapshot: ProfessionalProfileData,
): ProfessionalProfileData {
  const sanitized = cloneJson(snapshot);
  if (sanitized.bmdcCredentials) {
    delete sanitized.bmdcCredentials.supportingDocumentUrl;
    if (!sanitized.bmdcCredentials.registrationNumber) {
      delete sanitized.bmdcCredentials;
    }
  }
  return sanitized;
}

/**
 * Validates minimum completeness before a doctor profile can be submitted for
 * Admin verification. Does NOT require supportingDocumentUrl because managed
 * private document upload storage is not yet implemented.
 */
export function validateProfileCompletenessForSubmission(draft: ProfessionalProfileData): void {
  const designation = draft.designation?.trim() ?? "";
  if (designation.length < 2) {
    throw new AppError(
      'Field "designation" must be at least 2 characters before submitting for verification.',
      400,
      "INCOMPLETE_PROFILE",
    );
  }

  const biography = draft.biography?.trim() ?? "";
  if (biography.length < 20) {
    throw new AppError(
      'Field "biography" must be at least 20 characters before submitting for verification.',
      400,
      "INCOMPLETE_PROFILE",
    );
  }

  const maxYear = new Date().getUTCFullYear() + 1;
  const educationList = draft.education ?? [];
  for (let i = 0; i < educationList.length; i += 1) {
    const entry = educationList[i];
    if (!entry) {
      continue;
    }
    if (!entry.degrees || entry.degrees.trim().length === 0) {
      throw new AppError(
        `Field "education[${i}].degrees" is required.`,
        400,
        "INCOMPLETE_PROFILE",
      );
    }
    if (!entry.institution || entry.institution.trim().length === 0) {
      throw new AppError(
        `Field "education[${i}].institution" is required.`,
        400,
        "INCOMPLETE_PROFILE",
      );
    }
    if (
      typeof entry.passingYear !== "number" ||
      !Number.isInteger(entry.passingYear) ||
      entry.passingYear < 1950 ||
      entry.passingYear > maxYear
    ) {
      throw new AppError(
        `Field "education[${i}].passingYear" must be an integer between 1950 and ${maxYear}.`,
        400,
        "INCOMPLETE_PROFILE",
      );
    }
  }

  const certifications = draft.certifications ?? [];
  for (let i = 0; i < certifications.length; i += 1) {
    const entry = certifications[i];
    if (!entry) {
      continue;
    }
    if (!entry.certificationName || entry.certificationName.trim().length === 0) {
      throw new AppError(
        `Field "certifications[${i}].certificationName" is required.`,
        400,
        "INCOMPLETE_PROFILE",
      );
    }
    if (!entry.issuingAuthority || entry.issuingAuthority.trim().length === 0) {
      throw new AppError(
        `Field "certifications[${i}].issuingAuthority" is required.`,
        400,
        "INCOMPLETE_PROFILE",
      );
    }
    if (
      typeof entry.issueYear !== "number" ||
      !Number.isInteger(entry.issueYear) ||
      entry.issueYear < 1950 ||
      entry.issueYear > maxYear
    ) {
      throw new AppError(
        `Field "certifications[${i}].issueYear" must be an integer between 1950 and ${maxYear}.`,
        400,
        "INCOMPLETE_PROFILE",
      );
    }
  }

  const bmdcReg = draft.bmdcCredentials?.registrationNumber?.trim() ?? "";
  const hasEducation = educationList.length > 0;
  const hasBmdc = bmdcReg.length >= 3;
  if (!hasEducation && !hasBmdc) {
    throw new AppError(
      'Provide at least one "education" entry or a valid "bmdcCredentials.registrationNumber" before submitting for verification.',
      400,
      "INCOMPLETE_PROFILE",
    );
  }
}

function mergeDraft(
  existing: ProfessionalProfileData,
  patch: ProfessionalProfileData,
): ProfessionalProfileData {
  const merged = cloneJson(existing);

  if (patch.designation !== undefined) {
    if (patch.designation.length === 0) delete merged.designation;
    else merged.designation = patch.designation;
  }
  if (patch.biography !== undefined) {
    if (patch.biography.length === 0) delete merged.biography;
    else merged.biography = patch.biography;
  }
  if (patch.yearsOfExperience !== undefined) {
    merged.yearsOfExperience = patch.yearsOfExperience;
  }
  if (patch.specialties !== undefined) {
    merged.specialties = [...patch.specialties];
  }
  if (patch.conditionsTreated !== undefined) {
    merged.conditionsTreated = [...patch.conditionsTreated];
  }
  if (patch.languages !== undefined) {
    merged.languages = [...patch.languages];
  }
  if (patch.education !== undefined) {
    merged.education = patch.education.map((e) => ({ ...e }));
  }
  if (patch.certifications !== undefined) {
    merged.certifications = patch.certifications.map((c) => ({ ...c }));
  }
  if (patch.bmdcCredentials !== undefined) {
    const nextBmdc = { ...(merged.bmdcCredentials ?? {}) };
    if (patch.bmdcCredentials.registrationNumber !== undefined) {
      if (patch.bmdcCredentials.registrationNumber.length === 0) {
        delete nextBmdc.registrationNumber;
      } else {
        nextBmdc.registrationNumber = patch.bmdcCredentials.registrationNumber;
      }
    }
    if (patch.bmdcCredentials.supportingDocumentUrl !== undefined) {
      if (patch.bmdcCredentials.supportingDocumentUrl.length === 0) {
        delete nextBmdc.supportingDocumentUrl;
      } else {
        nextBmdc.supportingDocumentUrl = patch.bmdcCredentials.supportingDocumentUrl;
      }
    }
    if (!nextBmdc.registrationNumber && !nextBmdc.supportingDocumentUrl) {
      delete merged.bmdcCredentials;
    } else {
      merged.bmdcCredentials = nextBmdc;
    }
  }
  if (patch.hospitalInfo !== undefined) {
    const nextHospital = { ...(merged.hospitalInfo ?? {}) };
    if (patch.hospitalInfo.hospitalName !== undefined) {
      if (patch.hospitalInfo.hospitalName.length === 0) {
        delete nextHospital.hospitalName;
      } else {
        nextHospital.hospitalName = patch.hospitalInfo.hospitalName;
      }
    }
    if (patch.hospitalInfo.hospitalAddress !== undefined) {
      if (patch.hospitalInfo.hospitalAddress.length === 0) {
        delete nextHospital.hospitalAddress;
      } else {
        nextHospital.hospitalAddress = patch.hospitalInfo.hospitalAddress;
      }
    }
    if (patch.hospitalInfo.position !== undefined) {
      if (patch.hospitalInfo.position.length === 0) {
        delete nextHospital.position;
      } else {
        nextHospital.position = patch.hospitalInfo.position;
      }
    }
    if (
      !nextHospital.hospitalName &&
      !nextHospital.hospitalAddress &&
      !nextHospital.position
    ) {
      delete merged.hospitalInfo;
    } else {
      merged.hospitalInfo = nextHospital;
    }
  }
  if (patch.consultationInfo !== undefined) {
    merged.consultationInfo = {
      ...(merged.consultationInfo ?? {}),
      ...patch.consultationInfo,
    };
  }

  return merged;
}

function toOwnProfileResponse(
  operatorId: string,
  doc: DoctorProfessionalProfileDocument | null,
): DoctorOwnProfileResponseData {
  if (!doc) {
    return {
      operatorId,
      verificationStatus: "NOT_SUBMITTED",
      draft: {},
      hasApprovedPublicProfile: false,
    };
  }

  const approvedPublicProfile = toPublicProfessionalProfile(
    doc.approvedSnapshot,
    doc.approvedAt,
    doc.approvedSnapshot ? doc.reviewedAt : undefined,
  );
  const response: DoctorOwnProfileResponseData = {
    operatorId: doc.operatorId.toString(),
    verificationStatus: doc.verificationStatus,
    draft: hydrateDraft(doc.draft),
    hasApprovedPublicProfile: approvedPublicProfile !== undefined,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };

  if (doc.submittedSnapshot) {
    response.submittedSnapshot = hydrateDraft(doc.submittedSnapshot);
  }
  if (approvedPublicProfile) {
    response.approvedPublicProfile = approvedPublicProfile;
  }
  if (doc.rejectionReason !== undefined && doc.rejectionReason.length > 0) {
    response.rejectionReason = doc.rejectionReason;
  }
  if (doc.submittedAt) {
    response.submittedAt = doc.submittedAt.toISOString();
  }
  if (doc.reviewedAt) {
    response.reviewedAt = doc.reviewedAt.toISOString();
  }
  if (doc.approvedAt) {
    response.approvedAt = doc.approvedAt.toISOString();
  }

  return response;
}

export async function getOwnDoctorProfile(
  operatorId: string,
): Promise<DoctorOwnProfileResponseData> {
  const doc = await DoctorProfessionalProfile.findOne({
    operatorId: new Types.ObjectId(operatorId),
  });
  return toOwnProfileResponse(operatorId, doc);
}

export async function getOwnDoctorProfileStatus(
  operatorId: string,
): Promise<DoctorProfileVerificationStatusView> {
  const doc = await DoctorProfessionalProfile.findOne({
    operatorId: new Types.ObjectId(operatorId),
  }).select("verificationStatus rejectionReason submittedAt reviewedAt approvedAt approvedSnapshot");

  if (!doc) {
    return {
      verificationStatus: "NOT_SUBMITTED",
      hasApprovedPublicProfile: false,
    };
  }

  const statusView: DoctorProfileVerificationStatusView = {
    verificationStatus: doc.verificationStatus,
    hasApprovedPublicProfile: Boolean(doc.approvedSnapshot),
  };
  if (doc.rejectionReason !== undefined && doc.rejectionReason.length > 0) {
    statusView.rejectionReason = doc.rejectionReason;
  }
  if (doc.submittedAt) {
    statusView.submittedAt = doc.submittedAt.toISOString();
  }
  if (doc.reviewedAt) {
    statusView.reviewedAt = doc.reviewedAt.toISOString();
  }
  if (doc.approvedAt) {
    statusView.approvedAt = doc.approvedAt.toISOString();
  }
  return statusView;
}

/**
 * Creates or updates the authenticated doctor's own draft profile using
 * optimistic concurrency checks (`updatedAt` + `verificationStatus`) and
 * duplicate-key (`E11000`) retry handling.
 *
 * When editing resets a non-`NOT_SUBMITTED` profile back to `NOT_SUBMITTED`,
 * `submittedSnapshot` and `rejectionReason` are cleared atomically while
 * `approvedSnapshot` and `approvedAt` are strictly preserved.
 */
export async function upsertOwnDoctorProfile(
  operatorId: string,
  input: ProfessionalProfileData,
): Promise<DoctorOwnProfileResponseData> {
  const objectId = new Types.ObjectId(operatorId);

  for (let attempt = 0; attempt < MAX_OPTIMISTIC_RETRIES; attempt += 1) {
    const existing = await DoctorProfessionalProfile.findOne({ operatorId: objectId });

    if (!existing) {
      try {
        const created = await DoctorProfessionalProfile.create({
          operatorId: objectId,
          verificationStatus: "NOT_SUBMITTED",
          draft: mergeDraft({}, input),
        });
        return toOwnProfileResponse(operatorId, created);
      } catch (error) {
        if (isMongoDuplicateKeyError(error)) {
          // Concurrent first-time creation won the insert race; retry as an update.
          continue;
        }
        throw error;
      }
    }

    const updatedDraft = mergeDraft(existing.draft ?? {}, input);
    const setFields: Record<string, unknown> = { draft: updatedDraft };
    const unsetFields: Record<string, 1> = {};

    if (existing.verificationStatus !== "NOT_SUBMITTED") {
      setFields["verificationStatus"] = "NOT_SUBMITTED";
      unsetFields["rejectionReason"] = 1;
      unsetFields["submittedSnapshot"] = 1;
    }

    const update: Record<string, unknown> = { $set: setFields };
    if (Object.keys(unsetFields).length > 0) {
      update["$unset"] = unsetFields;
    }

    const updated = await DoctorProfessionalProfile.findOneAndUpdate(
      {
        _id: existing._id,
        operatorId: objectId,
        verificationStatus: existing.verificationStatus,
        updatedAt: existing.updatedAt,
      },
      update,
      {
        returnDocument: "after",
        runValidators: true,
      },
    );

    if (updated) {
      return toOwnProfileResponse(operatorId, updated);
    }
  }

  throw new AppError(
    "Your professional profile was modified concurrently by another request. Please refresh and try again.",
    409,
    "PROFILE_UPDATE_CONFLICT",
  );
}

/**
 * Atomically snapshots the draft into `submittedSnapshot` and transitions the
 * profile to `PENDING`. Uses an optimistic concurrency filter (`updatedAt` +
 * `verificationStatus !== "PENDING"`) so concurrent edits or duplicate submits
 * never overwrite each other silently.
 */
export async function submitOwnDoctorProfileForVerification(
  operatorId: string,
): Promise<DoctorOwnProfileResponseData> {
  const objectId = new Types.ObjectId(operatorId);
  const doc = await DoctorProfessionalProfile.findOne({ operatorId: objectId });
  if (!doc) {
    throw new AppError(
      "Create your professional profile before submitting for verification.",
      400,
      "PROFILE_NOT_FOUND",
    );
  }

  if (doc.verificationStatus === "PENDING") {
    throw new AppError(
      "Your professional profile is already pending admin verification.",
      409,
      "VERIFICATION_ALREADY_PENDING",
    );
  }

  const draft = doc.draft ?? {};
  validateProfileCompletenessForSubmission(draft);

  const submitted = await DoctorProfessionalProfile.findOneAndUpdate(
    {
      _id: doc._id,
      operatorId: objectId,
      verificationStatus: { $ne: "PENDING" },
      updatedAt: doc.updatedAt,
    },
    {
      $set: {
        submittedSnapshot: cloneJson(draft),
        verificationStatus: "PENDING",
        submittedAt: new Date(),
      },
      $unset: {
        rejectionReason: 1,
      },
    },
    {
      returnDocument: "after",
      runValidators: true,
    },
  );

  if (submitted) {
    return toOwnProfileResponse(operatorId, submitted);
  }

  const latest = await DoctorProfessionalProfile.findOne({ operatorId: objectId }).select(
    "verificationStatus",
  );
  if (latest?.verificationStatus === "PENDING") {
    throw new AppError(
      "Your professional profile is already pending admin verification.",
      409,
      "VERIFICATION_ALREADY_PENDING",
    );
  }

  throw new AppError(
    "Your professional profile was updated while submitting. Please review your changes and submit again.",
    409,
    "PROFILE_UPDATE_CONFLICT",
  );
}

export async function listAdminDoctorVerifications(
  query: AdminVerificationListQuery,
): Promise<AdminVerificationListResponseData> {
  const filter: Record<string, unknown> = {};
  if (query.status !== undefined) {
    filter["verificationStatus"] = query.status;
  }

  if (query.search !== undefined) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    const matchingOperators = await User.find({
      role: "OPERATOR",
      $or: [{ name: pattern }, { email: pattern }],
    }).select("_id");
    const matchingIds = matchingOperators.map((op) => op._id);
    if (matchingIds.length === 0) {
      return {
        verifications: [],
        pagination: buildPagination(query.page, query.limit, 0),
      };
    }
    filter["operatorId"] = { $in: matchingIds };
  }

  const skip = (query.page - 1) * query.limit;
  const [docs, total] = await Promise.all([
    DoctorProfessionalProfile.find(filter)
      .sort({ submittedAt: -1, updatedAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit),
    DoctorProfessionalProfile.countDocuments(filter),
  ]);

  const operatorIds = docs.map((d) => d.operatorId);
  const operators = operatorIds.length
    ? await User.find({ _id: { $in: operatorIds } }).select(
        "name email operatorApprovalStatus",
      )
    : [];
  const operatorsById = new Map(
    operators.map((op) => [(op._id as Types.ObjectId).toString(), op]),
  );

  const verifications: AdminVerificationSummary[] = [];
  for (const doc of docs) {
    const opId = doc.operatorId.toString();
    const op = operatorsById.get(opId);
    const snapshot = doc.submittedSnapshot ?? doc.draft;
    const summary: AdminVerificationSummary = {
      operatorId: opId,
      name: op?.name ?? "Unknown operator",
      email: op?.email ?? "",
      operatorApprovalStatus: op?.operatorApprovalStatus ?? "PENDING",
      verificationStatus: doc.verificationStatus,
      hasSupportingDocument: Boolean(snapshot?.bmdcCredentials?.supportingDocumentUrl),
      hasApprovedPublicProfile: Boolean(doc.approvedSnapshot),
      updatedAt: doc.updatedAt.toISOString(),
    };
    if (snapshot?.designation) {
      summary.designation = snapshot.designation;
    }
    if (snapshot?.bmdcCredentials?.registrationNumber) {
      summary.bmdcRegistrationNumber = snapshot.bmdcCredentials.registrationNumber;
    }
    if (doc.submittedAt) {
      summary.submittedAt = doc.submittedAt.toISOString();
    }
    if (doc.reviewedAt) {
      summary.reviewedAt = doc.reviewedAt.toISOString();
    }
    if (doc.approvedAt) {
      summary.approvedAt = doc.approvedAt.toISOString();
    }
    verifications.push(summary);
  }

  return {
    verifications,
    pagination: buildPagination(query.page, query.limit, total),
  };
}

export async function getAdminDoctorVerificationDetail(
  operatorId: string,
): Promise<AdminVerificationDetailResponseData> {
  const objectId = new Types.ObjectId(operatorId);
  const [operator, doc] = await Promise.all([
    User.findById(objectId).select("name email role operatorApprovalStatus isActive"),
    DoctorProfessionalProfile.findOne({ operatorId: objectId }),
  ]);

  if (!operator || normalizeUserRole(operator.role) !== "OPERATOR") {
    throw new AppError("Operator account not found.", 404, "OPERATOR_NOT_FOUND");
  }
  if (!doc) {
    throw new AppError(
      "Doctor professional profile not found.",
      404,
      "PROFILE_NOT_FOUND",
    );
  }

  const approvedPublicProfile = toPublicProfessionalProfile(
    doc.approvedSnapshot,
    doc.approvedAt,
    doc.approvedSnapshot ? doc.reviewedAt : undefined,
  );
  const detail: AdminVerificationDetailResponseData = {
    operator: {
      id: (operator._id as Types.ObjectId).toString(),
      name: operator.name,
      email: operator.email,
      operatorApprovalStatus: operator.operatorApprovalStatus ?? "PENDING",
      isActive: operator.isActive,
    },
    verificationStatus: doc.verificationStatus,
    draft: hydrateDraft(doc.draft),
    hasApprovedPublicProfile: approvedPublicProfile !== undefined,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };

  if (doc.submittedSnapshot) {
    detail.submittedSnapshot = hydrateDraft(doc.submittedSnapshot);
  }
  if (approvedPublicProfile) {
    detail.approvedPublicProfile = approvedPublicProfile;
  }
  if (doc.rejectionReason !== undefined && doc.rejectionReason.length > 0) {
    detail.rejectionReason = doc.rejectionReason;
  }
  if (doc.adminNotes !== undefined && doc.adminNotes.length > 0) {
    detail.adminNotes = doc.adminNotes;
  }
  if (doc.submittedAt) {
    detail.submittedAt = doc.submittedAt.toISOString();
  }
  if (doc.reviewedAt) {
    detail.reviewedAt = doc.reviewedAt.toISOString();
  }
  if (doc.approvedAt) {
    detail.approvedAt = doc.approvedAt.toISOString();
  }
  if (doc.reviewedBy) {
    detail.reviewedBy = doc.reviewedBy.toString();
  }

  return detail;
}

async function resolveNonPendingTransitionError(operatorId: string): Promise<never> {
  const existing = await DoctorProfessionalProfile.findOne({
    operatorId: new Types.ObjectId(operatorId),
  }).select("verificationStatus");

  if (!existing) {
    throw new AppError("Doctor professional profile not found.", 404, "PROFILE_NOT_FOUND");
  }
  throw new AppError(
    `Only PENDING professional profile submissions can be reviewed (current status: ${existing.verificationStatus}).`,
    409,
    "INVALID_VERIFICATION_STATE",
  );
}

async function resolveApproveConflictError(
  operatorId: string,
  expectedUpdatedAt: Date,
  session?: ClientSession,
): Promise<never> {
  const latestQuery = DoctorProfessionalProfile.findOne({
    operatorId: new Types.ObjectId(operatorId),
  }).select("verificationStatus updatedAt");
  if (session) {
    latestQuery.session(session);
  }
  const existing = await latestQuery;

  if (!existing) {
    throw new AppError("Doctor professional profile not found.", 404, "PROFILE_NOT_FOUND");
  }
  if (existing.verificationStatus !== "PENDING") {
    throw new AppError(
      `Only PENDING professional profile submissions can be reviewed (current status: ${existing.verificationStatus}).`,
      409,
      "INVALID_VERIFICATION_STATE",
    );
  }
  if (
    expectedUpdatedAt.getTime() !== existing.updatedAt.getTime()
  ) {
    throw new AppError(
      "This professional profile was modified while approving. Please review the latest submission and try again.",
      409,
      "PROFILE_UPDATE_CONFLICT",
    );
  }
  throw new AppError(
    "This professional profile could not be approved due to a concurrent update. Please refresh and try again.",
    409,
    "PROFILE_UPDATE_CONFLICT",
  );
}

async function runApproveTransition(
  operatorId: string,
  adminActorId: string,
  input: AdminApproveVerificationInput,
  session?: ClientSession,
): Promise<void> {
  const objectId = new Types.ObjectId(operatorId);
  const currentQuery = DoctorProfessionalProfile.findOne({
    operatorId: objectId,
    verificationStatus: "PENDING",
  }).select("submittedSnapshot draft updatedAt");
  if (session) {
    currentQuery.session(session);
  }
  const current = await currentQuery;
  if (!current) {
    await resolveNonPendingTransitionError(operatorId);
  }

  const now = new Date();
  const sourceSnapshot = current!.submittedSnapshot ?? current!.draft;
  const approvedSnapshot = sanitizeSnapshotForPublicApproval(sourceSnapshot);

  const setFields: Record<string, unknown> = {
    approvedSnapshot,
    verificationStatus: "APPROVED",
    reviewedAt: now,
    approvedAt: now,
    reviewedBy: new Types.ObjectId(adminActorId),
  };
  if (input.adminNotes !== undefined) {
    setFields["adminNotes"] = input.adminNotes;
  }

  // Pin updatedAt alongside verificationStatus: "PENDING" so a concurrent
  // edit+resubmit cannot cause an older snapshot to be approved as current.
  const updated = await DoctorProfessionalProfile.findOneAndUpdate(
    {
      operatorId: objectId,
      verificationStatus: "PENDING",
      updatedAt: current!.updatedAt,
    },
    {
      $set: setFields,
      $unset: { rejectionReason: 1 },
    },
    {
      returnDocument: "after",
      runValidators: true,
      ...(session ? { session } : {}),
    },
  );

  if (!updated) {
    await resolveApproveConflictError(operatorId, current!.updatedAt, session);
  }

  await recordAdminAction(
    new Types.ObjectId(adminActorId),
    "DOCTOR_PROFILE_APPROVED",
    "DoctorProfessionalProfile",
    operatorId,
    { previousStatus: "PENDING", nextStatus: "APPROVED" },
    session,
  );
}

async function runRejectTransition(
  operatorId: string,
  adminActorId: string,
  input: AdminRejectVerificationInput,
  session?: ClientSession,
): Promise<void> {
  const objectId = new Types.ObjectId(operatorId);
  const now = new Date();

  const setFields: Record<string, unknown> = {
    verificationStatus: "REJECTED",
    rejectionReason: input.reason,
    reviewedAt: now,
    reviewedBy: new Types.ObjectId(adminActorId),
  };
  if (input.adminNotes !== undefined) {
    setFields["adminNotes"] = input.adminNotes;
  }

  // Note: approvedSnapshot and approvedAt are intentionally never touched on rejection.
  const updated = await DoctorProfessionalProfile.findOneAndUpdate(
    {
      operatorId: objectId,
      verificationStatus: "PENDING",
    },
    {
      $set: setFields,
    },
    {
      returnDocument: "after",
      runValidators: true,
      ...(session ? { session } : {}),
    },
  );

  if (!updated) {
    await resolveNonPendingTransitionError(operatorId);
  }

  await recordAdminAction(
    new Types.ObjectId(adminActorId),
    "DOCTOR_PROFILE_REJECTED",
    "DoctorProfessionalProfile",
    operatorId,
    { previousStatus: "PENDING", nextStatus: "REJECTED", reason: input.reason },
    session,
  );
}

export async function approveDoctorProfileVerification(
  operatorId: string,
  adminActorId: string,
  input: AdminApproveVerificationInput,
): Promise<AdminVerificationDetailResponseData> {
  if (operatorId === adminActorId) {
    throw new AppError(
      "You cannot approve your own professional credentials.",
      403,
      "SELF_APPROVAL_BLOCKED",
    );
  }

  const session = await mongoose.startSession();
  try {
    try {
      await session.withTransaction(async () => {
        await runApproveTransition(operatorId, adminActorId, input, session);
      });
    } catch (error) {
      if (!isMongoTransactionUnsupportedError(error)) {
        throw error;
      }
      // Standalone topology fallback (no replica set transaction support).
      await runApproveTransition(operatorId, adminActorId, input);
    }
  } finally {
    await session.endSession();
  }

  return getAdminDoctorVerificationDetail(operatorId);
}

export async function rejectDoctorProfileVerification(
  operatorId: string,
  adminActorId: string,
  input: AdminRejectVerificationInput,
): Promise<AdminVerificationDetailResponseData> {
  if (operatorId === adminActorId) {
    throw new AppError(
      "You cannot reject your own professional credentials.",
      403,
      "SELF_APPROVAL_BLOCKED",
    );
  }

  const session = await mongoose.startSession();
  try {
    try {
      await session.withTransaction(async () => {
        await runRejectTransition(operatorId, adminActorId, input, session);
      });
    } catch (error) {
      if (!isMongoTransactionUnsupportedError(error)) {
        throw error;
      }
      // Standalone topology fallback (no replica set transaction support).
      await runRejectTransition(operatorId, adminActorId, input);
    }
  } finally {
    await session.endSession();
  }

  return getAdminDoctorVerificationDetail(operatorId);
}

export async function loadApprovedProfessionalProfilesMap(
  operatorIds: Types.ObjectId[],
): Promise<Map<string, PublicProfessionalProfile>> {
  if (operatorIds.length === 0) {
    return new Map();
  }
  const docs = await DoctorProfessionalProfile.find({
    operatorId: { $in: operatorIds },
    approvedSnapshot: { $exists: true },
  }).select("operatorId approvedSnapshot approvedAt reviewedAt");

  const map = new Map<string, PublicProfessionalProfile>();
  for (const doc of docs) {
    const publicProfile = toPublicProfessionalProfile(
      doc.approvedSnapshot,
      doc.approvedAt,
      doc.approvedSnapshot ? doc.reviewedAt : undefined,
    );
    if (publicProfile) {
      map.set(doc.operatorId.toString(), publicProfile);
    }
  }
  return map;
}
