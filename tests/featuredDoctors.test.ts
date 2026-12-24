import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { Types } from "mongoose";
import { Department } from "../src/models/Department";
import { DoctorProfessionalProfile } from "../src/models/DoctorProfessionalProfile";
import { User } from "../src/models/User";
import { listFeaturedDoctors } from "../src/services/doctorService";
import { AppError } from "../src/utils/appError";
import {
  DEFAULT_FEATURED_DOCTORS_LIMIT,
  MAX_FEATURED_DOCTORS_LIMIT,
  validateFeaturedDoctorsQuery,
} from "../src/utils/doctorValidator";

type AnyFn = (...args: unknown[]) => unknown;

function restoreStub(target: Record<string, unknown>, key: string, original: unknown): void {
  target[key] = original;
}

describe("Featured Doctors — Query Validation", () => {
  it("defaults limit to 4 when omitted", () => {
    assert.deepEqual(validateFeaturedDoctorsQuery({}), {
      limit: DEFAULT_FEATURED_DOCTORS_LIMIT,
    });
  });

  it("accepts valid limit values within bounds", () => {
    assert.deepEqual(validateFeaturedDoctorsQuery({ limit: "6" }), { limit: 6 });
    assert.deepEqual(
      validateFeaturedDoctorsQuery({ limit: String(MAX_FEATURED_DOCTORS_LIMIT) }),
      { limit: MAX_FEATURED_DOCTORS_LIMIT },
    );
  });

  it("rejects zero, negative, non-numeric, or oversized limit values", () => {
    for (const rawLimit of ["0", "-1", "abc", String(MAX_FEATURED_DOCTORS_LIMIT + 1)]) {
      assert.throws(
        () => validateFeaturedDoctorsQuery({ limit: rawLimit }),
        (err: unknown) => err instanceof AppError && err.statusCode === 400,
      );
    }
  });
});

describe("Featured Doctors — Eligibility, Privacy & Projection", () => {
  const originalProfileFind = DoctorProfessionalProfile.find;
  const originalUserFind = User.find;
  const originalDeptFind = Department.find;

  afterEach(() => {
    restoreStub(
      DoctorProfessionalProfile as unknown as Record<string, unknown>,
      "find",
      originalProfileFind,
    );
    restoreStub(User as unknown as Record<string, unknown>, "find", originalUserFind);
    restoreStub(Department as unknown as Record<string, unknown>, "find", originalDeptFind);
  });

  it("returns empty array when no approved professional profiles exist", async () => {
    let capturedProfileFilter: Record<string, unknown> | undefined;

    (DoctorProfessionalProfile as unknown as Record<string, AnyFn>)["find"] = (
      filter: unknown,
    ) => {
      capturedProfileFilter = filter as Record<string, unknown>;
      return {
        select() {
          return this;
        },
        sort: async () => [],
      };
    };

    const result = await listFeaturedDoctors({ limit: 4 });
    assert.deepEqual(result.doctors, []);
    assert.equal(capturedProfileFilter?.["verificationStatus"], "APPROVED");
    assert.deepEqual(capturedProfileFilter?.["approvedSnapshot"], {
      $exists: true,
      $ne: null,
    });
  });

  it("returns only eligible active approved doctors using exclusively approvedSnapshot fields and hides private data", async () => {
    const approvedDoctorId = new Types.ObjectId();
    const suspendedDoctorId = new Types.ObjectId();
    const departmentId = new Types.ObjectId();
    const approvedAt = new Date("2026-12-20T10:00:00.000Z");

    let capturedUserFilter: Record<string, unknown> | undefined;

    (DoctorProfessionalProfile as unknown as Record<string, AnyFn>)["find"] = () => ({
      select() {
        return this;
      },
      sort: async () => [
        {
          operatorId: approvedDoctorId,
          approvedAt,
          reviewedAt: approvedAt,
          // Simulate private fields that must never leak.
          draft: {
            designation: "UNAPPROVED DRAFT DESIGNATION",
            specialties: ["Draft Specialty"],
          },
          submittedSnapshot: {
            designation: "PENDING SNAPSHOT DESIGNATION",
          },
          adminNotes: "Internal admin note",
          rejectionReason: "Previous rejection reason",
          approvedSnapshot: {
            designation: "Senior Consultant Cardiologist",
            yearsOfExperience: 12,
            specialties: ["Interventional Cardiology"],
            bmdcCredentials: {
              registrationNumber: "A-54321",
              supportingDocumentUrl: "https://private.local/bmdc.pdf",
            },
            consultationInfo: {
              consultationFeeMinorUnits: 120000,
              consultationCurrency: "BDT",
              consultationModes: ["video", "in-person"],
            },
          },
        },
        {
          operatorId: suspendedDoctorId,
          approvedAt: new Date("2026-12-21T10:00:00.000Z"),
          approvedSnapshot: {
            designation: "Should Not Appear (Suspended User)",
            specialties: ["Neurology"],
          },
        },
      ],
    });

    (User as unknown as Record<string, AnyFn>)["find"] = (filter: unknown) => {
      capturedUserFilter = filter as Record<string, unknown>;
      return {
        select: async () => [
          {
            _id: approvedDoctorId,
            name: "Dr. Approved Doctor",
            profileImage: "https://img.local/doctor.jpg",
            departmentId,
            email: "private-email@example.com",
            phone: "+8801700000000",
          },
        ],
      };
    };

    (Department as unknown as Record<string, AnyFn>)["find"] = async () => [
      {
        _id: departmentId,
        name: "Cardiology",
        slug: "cardiology",
        isActive: true,
      },
    ];

    const result = await listFeaturedDoctors({ limit: 4 });

    assert.equal(capturedUserFilter?.["role"], "OPERATOR");
    assert.equal(capturedUserFilter?.["isActive"], true);
    assert.equal(capturedUserFilter?.["operatorApprovalStatus"], "APPROVED");

    assert.equal(result.doctors.length, 1);
    const doctor = result.doctors[0];
    assert.ok(doctor);
    assert.equal(doctor.id, approvedDoctorId.toString());
    assert.equal(doctor.name, "Dr. Approved Doctor");
    assert.equal(doctor.profileImage, "https://img.local/doctor.jpg");
    assert.equal(doctor.designation, "Senior Consultant Cardiologist");
    assert.deepEqual(doctor.specialties, ["Interventional Cardiology"]);
    assert.equal(doctor.yearsOfExperience, 12);
    assert.deepEqual(doctor.consultationModes, ["video", "in-person"]);
    assert.equal(doctor.consultationFeeMinorUnits, 120000);
    assert.equal(doctor.currency, "BDT");
    assert.equal(doctor.verifiedAt, approvedAt.toISOString());
    assert.deepEqual(doctor.department, {
      id: departmentId.toString(),
      name: "Cardiology",
      slug: "cardiology",
    });

    const raw = doctor as unknown as Record<string, unknown>;
    assert.equal("draft" in raw, false);
    assert.equal("submittedSnapshot" in raw, false);
    assert.equal("approvedSnapshot" in raw, false);
    assert.equal("adminNotes" in raw, false);
    assert.equal("rejectionReason" in raw, false);
    assert.equal("supportingDocumentUrl" in raw, false);
    assert.equal("email" in raw, false);
    assert.equal("phone" in raw, false);
  });

  it("enforces requested result limit after filtering ineligible users", async () => {
    const id1 = new Types.ObjectId();
    const id2 = new Types.ObjectId();
    const id3 = new Types.ObjectId();

    (DoctorProfessionalProfile as unknown as Record<string, AnyFn>)["find"] = () => ({
      select() {
        return this;
      },
      sort: async () => [
        {
          operatorId: id1,
          approvedAt: new Date("2026-12-23T10:00:00.000Z"),
          approvedSnapshot: { designation: "First (Suspended)" },
        },
        {
          operatorId: id2,
          approvedAt: new Date("2026-12-22T10:00:00.000Z"),
          approvedSnapshot: { designation: "Second (Eligible)" },
        },
        {
          operatorId: id3,
          approvedAt: new Date("2026-12-21T10:00:00.000Z"),
          approvedSnapshot: { designation: "Third (Eligible)" },
        },
      ],
    });

    (User as unknown as Record<string, AnyFn>)["find"] = () => ({
      select: async () => [
        { _id: id2, name: "Dr. Two" },
        { _id: id3, name: "Dr. Three" },
      ],
    });

    (Department as unknown as Record<string, AnyFn>)["find"] = async () => [];

    const result = await listFeaturedDoctors({ limit: 1 });
    assert.equal(result.doctors.length, 1);
    assert.equal(result.doctors[0]?.id, id2.toString());
    assert.equal(result.doctors[0]?.designation, "Second (Eligible)");
  });
});
