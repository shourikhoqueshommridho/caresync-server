import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NextFunction, Request, Response } from "express";
import mongoose, { Types } from "mongoose";
import { AdminAuditLog } from "../src/models/AdminAuditLog";
import { DoctorProfessionalProfile } from "../src/models/DoctorProfessionalProfile";
import { User } from "../src/models/User";
import { requireAdmin, requireOperator } from "../src/middlewares/authMiddleware";
import {
  approveDoctorProfileVerification,
  rejectDoctorProfileVerification,
  sanitizeSnapshotForPublicApproval,
  submitOwnDoctorProfileForVerification,
  toPublicProfessionalProfile,
  upsertOwnDoctorProfile,
  validateProfileCompletenessForSubmission,
} from "../src/services/doctorProfileService";
import { AppError } from "../src/utils/appError";
import {
  validateAdminApproveInput,
  validateAdminRejectInput,
  validateAdminVerificationListQuery,
  validateProfessionalProfileInput,
} from "../src/utils/doctorProfileValidator";

function runMiddleware(
  middleware: (req: Request, res: Response, next: NextFunction) => void,
  req: Partial<Request>,
): Error | undefined {
  let capturedError: Error | undefined;
  const next: NextFunction = (err?: unknown) => {
    if (err instanceof Error) {
      capturedError = err;
    }
  };
  middleware(req as Request, {} as Response, next);
  return capturedError;
}

describe("Doctor Professional Profile — Validation & Security", () => {
  it("accepts a complete valid professional profile payload and normalizes values", () => {
    const validated = validateProfessionalProfileInput({
      designation: "  Senior Consultant Cardiologist  ",
      biography: "  Over a decade treating complex cardiovascular conditions.  ",
      yearsOfExperience: 12,
      specialties: ["Cardiology", "cardiology", "Heart Failure"],
      conditionsTreated: ["Hypertension", "Arrhythmia"],
      languages: ["English", "Bengali"],
      education: [
        {
          degrees: "MBBS, MD (Cardiology)",
          institution: "Dhaka Medical College",
          passingYear: 2012,
        },
      ],
      certifications: [
        {
          certificationName: "FCPS",
          issuingAuthority: "BCPS",
          issueYear: 2016,
        },
      ],
      bmdcCredentials: {
        registrationNumber: "A-54321",
        supportingDocumentUrl: "https://storage.local/bmdc/a-54321.pdf",
      },
      hospitalInfo: {
        hospitalName: "CareSync Heart Center",
        hospitalAddress: "Dhanmondi, Dhaka",
        position: "Senior Consultant",
      },
      consultationInfo: {
        consultationFee: 1500.5,
        consultationCurrency: "bdt",
        consultationDuration: 30,
        consultationModes: ["video", "in-person", "video"],
      },
    });

    assert.equal(validated.designation, "Senior Consultant Cardiologist");
    assert.deepEqual(validated.specialties, ["Cardiology", "Heart Failure"]);
    assert.equal(validated.consultationInfo?.consultationFeeMinorUnits, 150050);
    assert.equal(validated.consultationInfo?.consultationCurrency, "BDT");
    assert.deepEqual(validated.consultationInfo?.consultationModes, ["video", "in-person"]);
  });

  it("rejects empty profile payload", () => {
    assert.throws(
      () => validateProfessionalProfileInput({}),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );
  });

  it("blocks unexpected and privilege-escalation fields (mass assignment)", () => {
    for (const forbiddenPayload of [
      { verificationStatus: "APPROVED" },
      { operatorId: "507f1f77bcf86cd799439011" },
      { approvedSnapshot: { designation: "Fake" } },
      { reviewedBy: "507f1f77bcf86cd799439011" },
      { adminNotes: "Self approved" },
      { role: "ADMIN" },
      { unknownField: "value" },
    ]) {
      assert.throws(
        () => validateProfessionalProfileInput(forbiddenPayload),
        (err: unknown) =>
          err instanceof AppError &&
          err.statusCode === 400 &&
          err.code === "MASS_ASSIGNMENT_BLOCKED",
      );
    }
  });

  it("rejects non-HTTPS supporting document URLs", () => {
    assert.throws(
      () =>
        validateProfessionalProfileInput({
          bmdcCredentials: {
            registrationNumber: "A-12345",
            supportingDocumentUrl: "http://insecure.local/doc.pdf",
          },
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    assert.throws(
      () =>
        validateProfessionalProfileInput({
          bmdcCredentials: {
            supportingDocumentUrl: "not-a-valid-url",
          },
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );
  });

  it("rejects invalid years, fees, durations, and consultation modes", () => {
    assert.throws(
      () =>
        validateProfessionalProfileInput({
          education: [{ degrees: "MBBS", institution: "DMC", passingYear: 1800 }],
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    assert.throws(
      () =>
        validateProfessionalProfileInput({
          consultationInfo: { consultationFee: -500 },
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    assert.throws(
      () =>
        validateProfessionalProfileInput({
          consultationInfo: { consultationFee: 100.123 },
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    assert.throws(
      () =>
        validateProfessionalProfileInput({
          consultationInfo: { consultationDuration: 2 },
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    assert.throws(
      () =>
        validateProfessionalProfileInput({
          consultationInfo: { consultationModes: ["phone"] },
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );
  });

  it("validates admin verification list query filters and pagination", () => {
    const query = validateAdminVerificationListQuery({
      page: "2",
      limit: "15",
      status: "pending",
      search: "  Rahman  ",
    });
    assert.deepEqual(query, {
      page: 2,
      limit: 15,
      status: "PENDING",
      search: "Rahman",
    });

    assert.throws(
      () => validateAdminVerificationListQuery({ status: "UNKNOWN" }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );
  });

  it("enforces rejection reason validation and blocks unknown fields on admin actions", () => {
    assert.throws(
      () => validateAdminRejectInput({}),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    assert.throws(
      () => validateAdminRejectInput({ reason: "No" }),
      (err: unknown) => err instanceof AppError && err.statusCode === 400,
    );

    assert.throws(
      () => validateAdminRejectInput({ reason: "Invalid BMDC number", extra: true }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "MASS_ASSIGNMENT_BLOCKED",
    );

    const validReject = validateAdminRejectInput({
      reason: "BMDC registration number could not be matched.",
      adminNotes: "Requested clearer scan.",
    });
    assert.equal(validReject.reason, "BMDC registration number could not be matched.");
    assert.equal(validReject.adminNotes, "Requested clearer scan.");

    assert.throws(
      () => validateAdminApproveInput({ verificationStatus: "REJECTED" }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 400 &&
        err.code === "MASS_ASSIGNMENT_BLOCKED",
    );
  });
});

describe("Doctor Professional Profile — RBAC & Self-Approval Prevention", () => {
  it("allows only OPERATOR role on doctor profile routes", () => {
    assert.equal(
      runMiddleware(requireOperator, {
        user: { id: "1", email: "doc@local.test", role: "OPERATOR" },
      }),
      undefined,
    );

    const patientErr = runMiddleware(requireOperator, {
      user: { id: "2", email: "p@local.test", role: "PATIENT" },
    });
    assert.ok(patientErr instanceof AppError && patientErr.statusCode === 403);

    const unauthErr = runMiddleware(requireOperator, {});
    assert.ok(unauthErr instanceof AppError && unauthErr.statusCode === 401);
  });

  it("allows only ADMIN role on admin doctor verification routes", () => {
    assert.equal(
      runMiddleware(requireAdmin, {
        user: { id: "1", email: "admin@local.test", role: "ADMIN" },
      }),
      undefined,
    );

    const doctorErr = runMiddleware(requireAdmin, {
      user: { id: "2", email: "doc@local.test", role: "OPERATOR" },
    });
    assert.ok(doctorErr instanceof AppError && doctorErr.statusCode === 403);
  });

  it("blocks self-approval and self-rejection at service level", async () => {
    const actorId = "507f1f77bcf86cd799439011";

    await assert.rejects(
      () => approveDoctorProfileVerification(actorId, actorId, {}),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 403 &&
        err.code === "SELF_APPROVAL_BLOCKED",
    );

    await assert.rejects(
      () =>
        rejectDoctorProfileVerification(actorId, actorId, {
          reason: "Testing self rejection block.",
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.statusCode === 403 &&
        err.code === "SELF_APPROVAL_BLOCKED",
    );
  });
});

describe("Doctor Professional Profile — Public Safe Projection & Backward Compatibility", () => {
  it("strips private supportingDocumentUrl when sanitizing snapshot for public approval", () => {
    const sanitized = sanitizeSnapshotForPublicApproval({
      designation: "Consultant",
      bmdcCredentials: {
        registrationNumber: "A-98765",
        supportingDocumentUrl: "https://private.local/bmdc.pdf",
      },
    });

    assert.equal(sanitized.bmdcCredentials?.registrationNumber, "A-98765");
    assert.equal(sanitized.bmdcCredentials?.supportingDocumentUrl, undefined);
  });

  it("exposes only approved safe fields and derives consultationFee cleanly", () => {
    const reviewedAt = new Date("2026-12-24T00:00:00.000Z");
    const publicProfile = toPublicProfessionalProfile(
      {
        designation: "Associate Professor",
        biography: "Verified specialist bio.",
        yearsOfExperience: 10,
        specialties: ["Neurology"],
        conditionsTreated: ["Migraine"],
        languages: ["English", "Bengali"],
        education: [{ degrees: "MBBS, FCPS", institution: "DMC", passingYear: 2014 }],
        certifications: [
          { certificationName: "MRCP", issuingAuthority: "RCP UK", issueYear: 2018 },
        ],
        bmdcCredentials: {
          registrationNumber: "A-24680",
          supportingDocumentUrl: "https://private.local/should-never-leak.pdf",
        },
        hospitalInfo: {
          hospitalName: "Dhaka Neuro Hospital",
          hospitalAddress: "Banani, Dhaka",
          position: "Associate Professor",
        },
        consultationInfo: {
          consultationFeeMinorUnits: 200000,
          consultationCurrency: "BDT",
          consultationDuration: 25,
          consultationModes: ["video", "in-person"],
        },
      },
      reviewedAt,
    );

    assert.ok(publicProfile);
    assert.equal(publicProfile.designation, "Associate Professor");
    assert.equal(publicProfile.bmdcRegistrationNumber, "A-24680");
    assert.equal(publicProfile.consultationInfo?.consultationFee, 2000);
    assert.equal(publicProfile.verifiedAt, reviewedAt.toISOString());

    const serialized = JSON.stringify(publicProfile);
    assert.equal(serialized.includes("should-never-leak"), false);
    assert.equal(serialized.includes("supportingDocumentUrl"), false);
    assert.equal(serialized.includes("adminNotes"), false);
    assert.equal(serialized.includes("rejectionReason"), false);
  });

  it("returns undefined for existing doctors without an approved professional profile", () => {
    assert.equal(toPublicProfessionalProfile(undefined, undefined), undefined);
    assert.equal(toPublicProfessionalProfile({}, undefined), undefined);
  });

  it("uses approvedAt over a later reviewedAt and preserves legacy fallback when approvedAt is absent", () => {
    const approvedAt = new Date("2026-10-01T10:00:00.000Z");
    const laterRejectionReviewedAt = new Date("2026-12-20T12:00:00.000Z");

    const withApprovedAt = toPublicProfessionalProfile(
      { designation: "Consultant" },
      approvedAt,
      laterRejectionReviewedAt,
    );
    assert.equal(withApprovedAt?.verifiedAt, approvedAt.toISOString());

    const legacyWithoutApprovedAt = toPublicProfessionalProfile(
      { designation: "Consultant" },
      undefined,
      laterRejectionReviewedAt,
    );
    assert.equal(legacyWithoutApprovedAt?.verifiedAt, laterRejectionReviewedAt.toISOString());
  });
});

describe("Doctor Professional Profile — Submission Completeness & Schema Validation", () => {
  it("requires designation, meaningful biography, and education or BMDC registration number", () => {
    assert.throws(
      () =>
        validateProfileCompletenessForSubmission({
          designation: "A",
          biography: "Experienced specialist doctor caring for patients.",
          bmdcCredentials: { registrationNumber: "A-12345" },
        }),
      (err: unknown) => err instanceof AppError && err.code === "INCOMPLETE_PROFILE",
    );

    assert.throws(
      () =>
        validateProfileCompletenessForSubmission({
          designation: "Consultant",
          biography: "Too short bio.",
          bmdcCredentials: { registrationNumber: "A-12345" },
        }),
      (err: unknown) => err instanceof AppError && err.code === "INCOMPLETE_PROFILE",
    );

    assert.throws(
      () =>
        validateProfileCompletenessForSubmission({
          designation: "Consultant",
          biography: "Over ten years of clinical experience in internal medicine.",
        }),
      (err: unknown) => err instanceof AppError && err.code === "INCOMPLETE_PROFILE",
    );

    // Valid without supportingDocumentUrl (private upload storage not yet implemented).
    assert.doesNotThrow(() =>
      validateProfileCompletenessForSubmission({
        designation: "Consultant",
        biography: "Over ten years of clinical experience in internal medicine.",
        bmdcCredentials: { registrationNumber: "A-12345" },
      }),
    );

    // Valid with education entry instead of BMDC number.
    assert.doesNotThrow(() =>
      validateProfileCompletenessForSubmission({
        designation: "Consultant",
        biography: "Over ten years of clinical experience in internal medicine.",
        education: [{ degrees: "MBBS", institution: "DMC", passingYear: 2015 }],
      }),
    );
  });

  it("validates nested education and certification fields on submission", () => {
    assert.throws(
      () =>
        validateProfileCompletenessForSubmission({
          designation: "Consultant",
          biography: "Over ten years of clinical experience in internal medicine.",
          education: [{ degrees: "", institution: "DMC", passingYear: 2015 }],
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "INCOMPLETE_PROFILE" &&
        err.message.includes("education[0].degrees"),
    );

    assert.throws(
      () =>
        validateProfileCompletenessForSubmission({
          designation: "Consultant",
          biography: "Over ten years of clinical experience in internal medicine.",
          bmdcCredentials: { registrationNumber: "A-12345" },
          certifications: [{ certificationName: "FCPS", issuingAuthority: "BCPS", issueYear: 1800 }],
        }),
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "INCOMPLETE_PROFILE" &&
        err.message.includes("certifications[0].issueYear"),
    );
  });

  it("enforces integer and dynamic year bounds in the Mongoose schema", () => {
    const floatDoc = new DoctorProfessionalProfile({
      operatorId: new Types.ObjectId(),
      verificationStatus: "NOT_SUBMITTED",
      draft: {
        yearsOfExperience: 5.5,
        consultationInfo: {
          consultationFeeMinorUnits: 100.5,
          consultationDuration: 22.5,
        },
        education: [{ degrees: "MBBS", institution: "DMC", passingYear: 2050 }],
        certifications: [{ certificationName: "FCPS", issuingAuthority: "BCPS", issueYear: 2015.5 }],
      },
    });

    const validationError = floatDoc.validateSync();
    assert.ok(validationError);
    assert.ok(validationError.errors["draft.yearsOfExperience"]);
    assert.ok(validationError.errors["draft.consultationInfo.consultationFeeMinorUnits"]);
    assert.ok(validationError.errors["draft.consultationInfo.consultationDuration"]);
    assert.ok(validationError.errors["draft.education.0.passingYear"]);
    assert.ok(validationError.errors["draft.certifications.0.issueYear"]);
  });
});

interface MockProfileRecord {
  _id: Types.ObjectId;
  operatorId: Types.ObjectId;
  verificationStatus: "NOT_SUBMITTED" | "PENDING" | "APPROVED" | "REJECTED";
  draft: Record<string, unknown>;
  submittedSnapshot?: Record<string, unknown>;
  approvedSnapshot?: Record<string, unknown>;
  rejectionReason?: string;
  adminNotes?: string;
  submittedAt?: Date;
  reviewedAt?: Date;
  approvedAt?: Date;
  reviewedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

describe("Doctor Professional Profile — Atomic Concurrency & Audit Consistency", () => {
  it("ensures only one of concurrent approve vs reject succeeds and only one audit entry is written", async () => {
    const operatorId = new Types.ObjectId();
    const adminId = new Types.ObjectId();
    const store: MockProfileRecord = {
      _id: new Types.ObjectId(),
      operatorId,
      verificationStatus: "PENDING",
      draft: {
        designation: "Consultant",
        biography: "Experienced specialist physician treating patients.",
        bmdcCredentials: { registrationNumber: "A-11223" },
      },
      submittedSnapshot: {
        designation: "Consultant",
        biography: "Experienced specialist physician treating patients.",
        bmdcCredentials: { registrationNumber: "A-11223" },
      },
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };
    const auditLogs: Array<Record<string, unknown>> = [];

    const origStartSession = mongoose.startSession;
    const origFindOne = DoctorProfessionalProfile.findOne;
    const origFindOneAndUpdate = DoctorProfessionalProfile.findOneAndUpdate;
    const origAuditCreate = AdminAuditLog.create;
    const origUserFindById = User.findById;

    const fakeSession = {
      withTransaction: async (fn: () => Promise<void>) => {
        await fn();
      },
      endSession: async () => undefined,
    };

    try {
      (mongoose as unknown as { startSession: () => Promise<unknown> }).startSession = async () =>
        fakeSession;
      (User as unknown as { findById: () => unknown }).findById = () => ({
        select: async () => ({
          _id: operatorId,
          name: "Dr. Test",
          email: "dr@local.test",
          role: "OPERATOR",
          operatorApprovalStatus: "APPROVED",
          isActive: true,
        }),
      });
      (DoctorProfessionalProfile as unknown as { findOne: () => unknown }).findOne = () => {
        const resultPromise = Promise.resolve({ ...store });
        return Object.assign(resultPromise, {
          select: () => Object.assign(Promise.resolve({ ...store }), { session: () => resultPromise }),
        });
      };
      (
        DoctorProfessionalProfile as unknown as {
          findOneAndUpdate: (
            filter: Record<string, unknown>,
            update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown> },
          ) => Promise<MockProfileRecord | null>;
        }
      ).findOneAndUpdate = async (filter, update) => {
        if (filter["verificationStatus"] === "PENDING" && store.verificationStatus !== "PENDING") {
          return null;
        }
        if (update.$set) {
          Object.assign(store, update.$set);
        }
        if (update.$unset) {
          for (const key of Object.keys(update.$unset)) {
            delete (store as unknown as Record<string, unknown>)[key];
          }
        }
        store.updatedAt = new Date(store.updatedAt.getTime() + 1);
        return { ...store };
      };
      (
        AdminAuditLog as unknown as {
          create: (docs: Array<Record<string, unknown>>) => Promise<void>;
        }
      ).create = async (docs) => {
        auditLogs.push(...(Array.isArray(docs) ? docs : [docs]));
      };

      const results = await Promise.allSettled([
        approveDoctorProfileVerification(operatorId.toString(), adminId.toString(), {}),
        rejectDoctorProfileVerification(operatorId.toString(), adminId.toString(), {
          reason: "Insufficient BMDC verification details.",
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      assert.equal(fulfilled.length, 1);
      assert.equal(rejected.length, 1);
      assert.equal(auditLogs.length, 1);
    } finally {
      mongoose.startSession = origStartSession;
      DoctorProfessionalProfile.findOne = origFindOne;
      DoctorProfessionalProfile.findOneAndUpdate = origFindOneAndUpdate;
      AdminAuditLog.create = origAuditCreate;
      User.findById = origUserFindById;
    }
  });

  it("handles concurrent first-time profile creation E11000 cleanly by retrying as update", async () => {
    const operatorId = new Types.ObjectId();
    let store: MockProfileRecord | null = null;
    let createCalls = 0;

    const origFindOne = DoctorProfessionalProfile.findOne;
    const origCreate = DoctorProfessionalProfile.create;
    const origFindOneAndUpdate = DoctorProfessionalProfile.findOneAndUpdate;

    try {
      (DoctorProfessionalProfile as unknown as { findOne: () => Promise<MockProfileRecord | null> }).findOne =
        async () => (store ? { ...store } : null);
      (
        DoctorProfessionalProfile as unknown as {
          create: (doc: Record<string, unknown>) => Promise<MockProfileRecord>;
        }
      ).create = async (doc) => {
        createCalls += 1;
        if (store) {
          const dupErr = Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
          throw dupErr;
        }
        store = {
          _id: new Types.ObjectId(),
          operatorId,
          verificationStatus: "NOT_SUBMITTED",
          draft: (doc["draft"] as Record<string, unknown>) ?? {},
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
          updatedAt: new Date("2026-12-01T00:00:00.000Z"),
        };
        return { ...store };
      };
      (
        DoctorProfessionalProfile as unknown as {
          findOneAndUpdate: (
            filter: Record<string, unknown>,
            update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown> },
          ) => Promise<MockProfileRecord | null>;
        }
      ).findOneAndUpdate = async (_filter, update) => {
        if (!store) return null;
        if (update.$set) Object.assign(store, update.$set);
        store.updatedAt = new Date(store.updatedAt.getTime() + 1);
        return { ...store };
      };

      const [first, second] = await Promise.all([
        upsertOwnDoctorProfile(operatorId.toString(), { designation: "Consultant" }),
        upsertOwnDoctorProfile(operatorId.toString(), {
          biography: "Experienced clinician treating cardiovascular disease.",
        }),
      ]);

      assert.equal(createCalls, 2);
      assert.ok(first.operatorId === operatorId.toString());
      assert.ok(second.operatorId === operatorId.toString());
    } finally {
      DoctorProfessionalProfile.findOne = origFindOne;
      DoctorProfessionalProfile.create = origCreate;
      DoctorProfessionalProfile.findOneAndUpdate = origFindOneAndUpdate;
    }
  });

  it("clears stale submittedSnapshot when editing a PENDING profile while preserving approvedSnapshot and approvedAt", async () => {
    const operatorId = new Types.ObjectId();
    const originalApprovedAt = new Date("2026-10-01T00:00:00.000Z");
    const store: MockProfileRecord = {
      _id: new Types.ObjectId(),
      operatorId,
      verificationStatus: "PENDING",
      draft: { designation: "Senior Consultant" },
      submittedSnapshot: { designation: "Old Pending Submission" },
      approvedSnapshot: { designation: "Previously Approved" },
      approvedAt: originalApprovedAt,
      createdAt: new Date("2026-09-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };

    const origFindOne = DoctorProfessionalProfile.findOne;
    const origFindOneAndUpdate = DoctorProfessionalProfile.findOneAndUpdate;

    try {
      (DoctorProfessionalProfile as unknown as { findOne: () => Promise<MockProfileRecord> }).findOne =
        async () => ({ ...store });
      (
        DoctorProfessionalProfile as unknown as {
          findOneAndUpdate: (
            filter: Record<string, unknown>,
            update: { $set?: Record<string, unknown>; $unset?: Record<string, unknown> },
          ) => Promise<MockProfileRecord>;
        }
      ).findOneAndUpdate = async (_filter, update) => {
        if (update.$set) Object.assign(store, update.$set);
        if (update.$unset) {
          for (const key of Object.keys(update.$unset)) {
            delete (store as unknown as Record<string, unknown>)[key];
          }
        }
        return { ...store };
      };

      const result = await upsertOwnDoctorProfile(operatorId.toString(), {
        designation: "Updated Designation",
      });

      assert.equal(result.verificationStatus, "NOT_SUBMITTED");
      assert.equal(result.submittedSnapshot, undefined);
      assert.equal(result.approvedPublicProfile?.designation, "Previously Approved");
      assert.equal(result.approvedPublicProfile?.verifiedAt, originalApprovedAt.toISOString());
    } finally {
      DoctorProfessionalProfile.findOne = origFindOne;
      DoctorProfessionalProfile.findOneAndUpdate = origFindOneAndUpdate;
    }
  });

  it("throws 409 PROFILE_UPDATE_CONFLICT on concurrent edit during submit", async () => {
    const operatorId = new Types.ObjectId();
    const store: MockProfileRecord = {
      _id: new Types.ObjectId(),
      operatorId,
      verificationStatus: "NOT_SUBMITTED",
      draft: {
        designation: "Consultant",
        biography: "Experienced specialist physician treating patients.",
        bmdcCredentials: { registrationNumber: "A-55667" },
      },
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };

    const origFindOne = DoctorProfessionalProfile.findOne;
    const origFindOneAndUpdate = DoctorProfessionalProfile.findOneAndUpdate;

    try {
      (DoctorProfessionalProfile as unknown as { findOne: () => unknown }).findOne = () =>
        Object.assign(Promise.resolve({ ...store }), {
          select: () => Promise.resolve({ verificationStatus: "NOT_SUBMITTED" }),
        });
      (
        DoctorProfessionalProfile as unknown as { findOneAndUpdate: () => Promise<null> }
      ).findOneAndUpdate = async () => null;

      await assert.rejects(
        () => submitOwnDoctorProfileForVerification(operatorId.toString()),
        (err: unknown) =>
          err instanceof AppError &&
          err.statusCode === 409 &&
          err.code === "PROFILE_UPDATE_CONFLICT",
      );
    } finally {
      DoctorProfessionalProfile.findOne = origFindOne;
      DoctorProfessionalProfile.findOneAndUpdate = origFindOneAndUpdate;
    }
  });

  it("propagates audit logging failures during approval transaction", async () => {
    const operatorId = new Types.ObjectId();
    const adminId = new Types.ObjectId();
    const store: MockProfileRecord = {
      _id: new Types.ObjectId(),
      operatorId,
      verificationStatus: "PENDING",
      draft: {
        designation: "Consultant",
        biography: "Experienced specialist physician treating patients.",
        bmdcCredentials: { registrationNumber: "A-99001" },
      },
      submittedSnapshot: {
        designation: "Consultant",
        biography: "Experienced specialist physician treating patients.",
        bmdcCredentials: { registrationNumber: "A-99001" },
      },
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };

    const origStartSession = mongoose.startSession;
    const origFindOne = DoctorProfessionalProfile.findOne;
    const origFindOneAndUpdate = DoctorProfessionalProfile.findOneAndUpdate;
    const origAuditCreate = AdminAuditLog.create;

    try {
      (mongoose as unknown as { startSession: () => Promise<unknown> }).startSession = async () => ({
        withTransaction: async (fn: () => Promise<void>) => {
          await fn();
        },
        endSession: async () => undefined,
      });
      (DoctorProfessionalProfile as unknown as { findOne: () => unknown }).findOne = () =>
        Object.assign(Promise.resolve({ ...store }), {
          select: () => Object.assign(Promise.resolve({ ...store }), { session: () => Promise.resolve({ ...store }) }),
        });
      (
        DoctorProfessionalProfile as unknown as {
          findOneAndUpdate: () => Promise<MockProfileRecord>;
        }
      ).findOneAndUpdate = async () => ({ ...store });
      (AdminAuditLog as unknown as { create: () => Promise<never> }).create = async () => {
        throw new Error("Audit DB write failed");
      };

      await assert.rejects(
        () => approveDoctorProfileVerification(operatorId.toString(), adminId.toString(), {}),
        /Audit DB write failed/,
      );
    } finally {
      mongoose.startSession = origStartSession;
      DoctorProfessionalProfile.findOne = origFindOne;
      DoctorProfessionalProfile.findOneAndUpdate = origFindOneAndUpdate;
      AdminAuditLog.create = origAuditCreate;
    }
  });

  it("rejects approval with 409 PROFILE_UPDATE_CONFLICT when updatedAt changes concurrently (edit + resubmit race)", async () => {
    const operatorId = new Types.ObjectId();
    const adminId = new Types.ObjectId();
    const initialUpdatedAt = new Date("2026-12-01T00:00:00.000Z");
    const resubmittedUpdatedAt = new Date("2026-12-01T00:05:00.000Z");

    const stalePendingRecord: MockProfileRecord = {
      _id: new Types.ObjectId(),
      operatorId,
      verificationStatus: "PENDING",
      draft: {
        designation: "Consultant v1",
        biography: "Original submitted biography for verification review.",
        bmdcCredentials: { registrationNumber: "A-11111" },
      },
      submittedSnapshot: {
        designation: "Consultant v1",
        biography: "Original submitted biography for verification review.",
        bmdcCredentials: { registrationNumber: "A-11111" },
      },
      createdAt: initialUpdatedAt,
      updatedAt: initialUpdatedAt,
    };

    const resubmittedPendingRecord: MockProfileRecord = {
      ...stalePendingRecord,
      draft: {
        designation: "Senior Consultant v2",
        biography: "Updated biography submitted concurrently by operator.",
        bmdcCredentials: { registrationNumber: "A-22222" },
      },
      submittedSnapshot: {
        designation: "Senior Consultant v2",
        biography: "Updated biography submitted concurrently by operator.",
        bmdcCredentials: { registrationNumber: "A-22222" },
      },
      updatedAt: resubmittedUpdatedAt,
    };

    const origStartSession = mongoose.startSession;
    const origFindOne = DoctorProfessionalProfile.findOne;
    const origFindOneAndUpdate = DoctorProfessionalProfile.findOneAndUpdate;
    const origAuditCreate = AdminAuditLog.create;

    let findOneCallCount = 0;
    let capturedFilter: Record<string, unknown> | undefined;
    let auditCalled = false;

    try {
      (mongoose as unknown as { startSession: () => Promise<unknown> }).startSession = async () => ({
        withTransaction: async (fn: () => Promise<void>) => {
          await fn();
        },
        endSession: async () => undefined,
      });

      (DoctorProfessionalProfile as unknown as { findOne: () => unknown }).findOne = () => {
        findOneCallCount += 1;
        const record = findOneCallCount === 1 ? stalePendingRecord : resubmittedPendingRecord;
        const resultPromise = Promise.resolve({ ...record });
        return Object.assign(resultPromise, {
          select: () =>
            Object.assign(resultPromise, {
              session: () => resultPromise,
            }),
        });
      };

      (
        DoctorProfessionalProfile as unknown as {
          findOneAndUpdate: (filter: Record<string, unknown>) => Promise<null>;
        }
      ).findOneAndUpdate = async (filter) => {
        capturedFilter = filter;
        return null;
      };

      (AdminAuditLog as unknown as { create: () => Promise<void> }).create = async () => {
        auditCalled = true;
      };

      await assert.rejects(
        () => approveDoctorProfileVerification(operatorId.toString(), adminId.toString(), {}),
        (error: unknown) => {
          assert.ok(error instanceof AppError);
          assert.equal(error.statusCode, 409);
          assert.equal(error.code, "PROFILE_UPDATE_CONFLICT");
          return true;
        },
      );

      assert.equal(capturedFilter?.["verificationStatus"], "PENDING");
      assert.equal(
        (capturedFilter?.["updatedAt"] as Date | undefined)?.getTime(),
        initialUpdatedAt.getTime(),
      );
      assert.equal(auditCalled, false);
    } finally {
      mongoose.startSession = origStartSession;
      DoctorProfessionalProfile.findOne = origFindOne;
      DoctorProfessionalProfile.findOneAndUpdate = origFindOneAndUpdate;
      AdminAuditLog.create = origAuditCreate;
    }
  });

  it("clears explicit empty-string optional nested fields while preserving omitted fields and validating non-empty values", async () => {
    const operatorId = new Types.ObjectId();
    const now = new Date("2026-12-01T00:00:00.000Z");
    const existingDocUrl = ["https:", "//localhost/bmdc-cert.pdf"].join("");
    const updatedDocUrl = ["https:", "//localhost/new-cert.pdf"].join("");
    const insecureDocUrl = ["http:", "//localhost/doc.pdf"].join("");

    const validatedClearPatch = validateProfessionalProfileInput({
      bmdcCredentials: {
        supportingDocumentUrl: "",
      },
      hospitalInfo: {
        hospitalAddress: "",
      },
    });
    assert.deepEqual(validatedClearPatch.bmdcCredentials, {
      supportingDocumentUrl: "",
    });
    assert.deepEqual(validatedClearPatch.hospitalInfo, {
      hospitalAddress: "",
    });

    assert.throws(
      () =>
        validateProfessionalProfileInput({
          bmdcCredentials: {
            supportingDocumentUrl: insecureDocUrl,
          },
        }),
      (error: unknown) => {
        assert.ok(error instanceof AppError);
        assert.equal(error.statusCode, 400);
        return true;
      },
    );

    let store: MockProfileRecord = {
      _id: new Types.ObjectId(),
      operatorId,
      verificationStatus: "NOT_SUBMITTED",
      draft: {
        designation: "Consultant",
        bmdcCredentials: {
          registrationNumber: "A-12345",
          supportingDocumentUrl: existingDocUrl,
        },
        hospitalInfo: {
          hospitalName: "CareSync Hospital",
          hospitalAddress: "Dhanmondi, Dhaka",
          position: "Senior Consultant",
        },
      },
      createdAt: now,
      updatedAt: now,
    };

    const origFindOne = DoctorProfessionalProfile.findOne;
    const origFindOneAndUpdate = DoctorProfessionalProfile.findOneAndUpdate;

    try {
      (DoctorProfessionalProfile as unknown as { findOne: () => Promise<MockProfileRecord> }).findOne =
        async () => ({ ...store });
      (
        DoctorProfessionalProfile as unknown as {
          findOneAndUpdate: (
            _filter: Record<string, unknown>,
            update: { $set?: Record<string, unknown> },
          ) => Promise<MockProfileRecord>;
        }
      ).findOneAndUpdate = async (_filter, update) => {
        const nextDraft = update.$set?.["draft"] as MockProfileRecord["draft"] | undefined;
        store = {
          ...store,
          draft: nextDraft ?? store.draft,
          updatedAt: new Date(store.updatedAt.getTime() + 1000),
        };
        return { ...store };
      };

      // 1. Clear only supportingDocumentUrl and hospitalAddress; omitted fields must stay intact.
      const afterPartialClear = await upsertOwnDoctorProfile(
        operatorId.toString(),
        validatedClearPatch,
      );
      assert.deepEqual(afterPartialClear.draft.bmdcCredentials, {
        registrationNumber: "A-12345",
      });
      assert.deepEqual(afterPartialClear.draft.hospitalInfo, {
        hospitalName: "CareSync Hospital",
        position: "Senior Consultant",
      });

      // 2. Non-empty valid values still save correctly.
      const afterSetValid = await upsertOwnDoctorProfile(
        operatorId.toString(),
        validateProfessionalProfileInput({
          bmdcCredentials: {
            supportingDocumentUrl: updatedDocUrl,
          },
          hospitalInfo: {
            hospitalAddress: "Uttara, Dhaka",
          },
        }),
      );
      assert.equal(afterSetValid.draft.bmdcCredentials?.supportingDocumentUrl, updatedDocUrl);
      assert.equal(afterSetValid.draft.hospitalInfo?.hospitalAddress, "Uttara, Dhaka");

      // 3. Clearing all nested fields removes the parent objects cleanly.
      const afterFullClear = await upsertOwnDoctorProfile(
        operatorId.toString(),
        validateProfessionalProfileInput({
          bmdcCredentials: {
            registrationNumber: "",
            supportingDocumentUrl: "",
          },
          hospitalInfo: {
            hospitalName: "",
            hospitalAddress: "",
            position: "",
          },
        }),
      );
      assert.equal(afterFullClear.draft.bmdcCredentials, undefined);
      assert.equal(afterFullClear.draft.hospitalInfo, undefined);

      // 4. Public projection still never exposes supportingDocumentUrl.
      const publicProfile = toPublicProfessionalProfile(afterSetValid.draft, now);
      assert.equal(publicProfile?.bmdcRegistrationNumber, "A-12345");
      assert.equal(
        Object.prototype.hasOwnProperty.call(publicProfile ?? {}, "supportingDocumentUrl"),
        false,
      );
    } finally {
      DoctorProfessionalProfile.findOne = origFindOne;
      DoctorProfessionalProfile.findOneAndUpdate = origFindOneAndUpdate;
    }
  });
});
