import { Schema, model, type HydratedDocument, type Types } from "mongoose";
import { CONSULTATION_MODES, SUPPORTED_CURRENCIES } from "../types/booking";
import {
  PROFILE_VERIFICATION_STATUSES,
  type BmdcCredentials,
  type CertificationEntry,
  type ConsultationInfo,
  type EducationEntry,
  type HospitalInfo,
  type ProfessionalProfileData,
  type ProfileVerificationStatus,
} from "../types/doctorProfile";

export interface IDoctorProfessionalProfile {
  operatorId: Types.ObjectId;
  verificationStatus: ProfileVerificationStatus;
  draft: ProfessionalProfileData;
  submittedSnapshot?: ProfessionalProfileData;
  approvedSnapshot?: ProfessionalProfileData;
  rejectionReason?: string;
  adminNotes?: string;
  submittedAt?: Date;
  reviewedAt?: Date;
  approvedAt?: Date;
  reviewedBy?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

export type DoctorProfessionalProfileDocument = HydratedDocument<IDoctorProfessionalProfile>;

function isValidCredentialYear(value: number): boolean {
  const maxYear = new Date().getUTCFullYear() + 1;
  return Number.isInteger(value) && value >= 1950 && value <= maxYear;
}

const educationEntrySchema = new Schema<EducationEntry>(
  {
    degrees: {
      type: String,
      required: true,
      trim: true,
      maxlength: [150, "Degree title cannot exceed 150 characters."],
    },
    institution: {
      type: String,
      required: true,
      trim: true,
      maxlength: [200, "Institution name cannot exceed 200 characters."],
    },
    passingYear: {
      type: Number,
      required: true,
      validate: {
        validator: isValidCredentialYear,
        message: "Passing year must be an integer between 1950 and next year.",
      },
    },
  },
  { _id: false },
);

const certificationEntrySchema = new Schema<CertificationEntry>(
  {
    certificationName: {
      type: String,
      required: true,
      trim: true,
      maxlength: [200, "Certification name cannot exceed 200 characters."],
    },
    issuingAuthority: {
      type: String,
      required: true,
      trim: true,
      maxlength: [200, "Issuing authority cannot exceed 200 characters."],
    },
    issueYear: {
      type: Number,
      required: true,
      validate: {
        validator: isValidCredentialYear,
        message: "Issue year must be an integer between 1950 and next year.",
      },
    },
  },
  { _id: false },
);

const bmdcCredentialsSchema = new Schema<BmdcCredentials>(
  {
    registrationNumber: {
      type: String,
      trim: true,
      maxlength: [60, "BMDC registration number cannot exceed 60 characters."],
    },
    supportingDocumentUrl: {
      type: String,
      trim: true,
      maxlength: [500, "Supporting document URL cannot exceed 500 characters."],
    },
  },
  { _id: false },
);

const hospitalInfoSchema = new Schema<HospitalInfo>(
  {
    hospitalName: {
      type: String,
      trim: true,
      maxlength: [200, "Hospital name cannot exceed 200 characters."],
    },
    hospitalAddress: {
      type: String,
      trim: true,
      maxlength: [300, "Hospital address cannot exceed 300 characters."],
    },
    position: {
      type: String,
      trim: true,
      maxlength: [150, "Hospital position cannot exceed 150 characters."],
    },
  },
  { _id: false },
);

const consultationInfoSchema = new Schema<ConsultationInfo>(
  {
    consultationFeeMinorUnits: {
      type: Number,
      min: [0, "Consultation fee cannot be negative."],
      validate: {
        validator: (value: number) => Number.isSafeInteger(value),
        message: "Consultation fee must be an integer number of minor units.",
      },
    },
    consultationCurrency: {
      type: String,
      enum: SUPPORTED_CURRENCIES,
      uppercase: true,
    },
    consultationDuration: {
      type: Number,
      min: [5, "Consultation duration must be at least 5 minutes."],
      max: [240, "Consultation duration cannot exceed 240 minutes."],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: "Consultation duration must be an integer number of minutes.",
      },
    },
    consultationModes: {
      type: [String],
      enum: CONSULTATION_MODES,
      default: undefined,
    },
  },
  { _id: false },
);

const profileDataSchema = new Schema<ProfessionalProfileData>(
  {
    designation: {
      type: String,
      trim: true,
      maxlength: [150, "Designation cannot exceed 150 characters."],
    },
    biography: {
      type: String,
      trim: true,
      maxlength: [3000, "Biography cannot exceed 3000 characters."],
    },
    yearsOfExperience: {
      type: Number,
      min: [0, "Years of experience cannot be negative."],
      max: [80, "Years of experience cannot exceed 80."],
      validate: {
        validator: (value: number) => Number.isInteger(value),
        message: "Years of experience must be an integer.",
      },
    },
    specialties: {
      type: [String],
      default: undefined,
    },
    conditionsTreated: {
      type: [String],
      default: undefined,
    },
    languages: {
      type: [String],
      default: undefined,
    },
    education: {
      type: [educationEntrySchema],
      default: undefined,
    },
    certifications: {
      type: [certificationEntrySchema],
      default: undefined,
    },
    bmdcCredentials: {
      type: bmdcCredentialsSchema,
      default: undefined,
    },
    hospitalInfo: {
      type: hospitalInfoSchema,
      default: undefined,
    },
    consultationInfo: {
      type: consultationInfoSchema,
      default: undefined,
    },
  },
  { _id: false },
);

const doctorProfessionalProfileSchema = new Schema<IDoctorProfessionalProfile>(
  {
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    verificationStatus: {
      type: String,
      enum: PROFILE_VERIFICATION_STATUSES,
      default: "NOT_SUBMITTED",
      required: true,
    },
    draft: {
      type: profileDataSchema,
      required: true,
      default: () => ({}),
    },
    submittedSnapshot: {
      type: profileDataSchema,
      default: undefined,
    },
    approvedSnapshot: {
      type: profileDataSchema,
      default: undefined,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: [1000, "Rejection reason cannot exceed 1000 characters."],
    },
    adminNotes: {
      type: String,
      trim: true,
      maxlength: [1000, "Admin notes cannot exceed 1000 characters."],
    },
    submittedAt: {
      type: Date,
    },
    reviewedAt: {
      type: Date,
    },
    approvedAt: {
      type: Date,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        return ret;
      },
    },
  },
);

// Covers filtering by verificationStatus as well as admin queue ordering.
doctorProfessionalProfileSchema.index({ verificationStatus: 1, submittedAt: -1, _id: -1 });

export const DoctorProfessionalProfile = model<IDoctorProfessionalProfile>(
  "DoctorProfessionalProfile",
  doctorProfessionalProfileSchema,
);
