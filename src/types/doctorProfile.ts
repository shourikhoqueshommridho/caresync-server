import type { ConsultationMode, PaginationMeta, SupportedCurrency } from "./booking";

export const PROFILE_VERIFICATION_STATUSES = [
  "NOT_SUBMITTED",
  "PENDING",
  "APPROVED",
  "REJECTED",
] as const;

export type ProfileVerificationStatus = (typeof PROFILE_VERIFICATION_STATUSES)[number];

export interface EducationEntry {
  degrees: string;
  institution: string;
  passingYear: number;
}

export interface CertificationEntry {
  certificationName: string;
  issuingAuthority: string;
  issueYear: number;
}

export interface BmdcCredentials {
  registrationNumber?: string;
  /** Private URL for Admin verification review only. Never returned by public APIs. */
  supportingDocumentUrl?: string;
}

export interface HospitalInfo {
  hospitalName?: string;
  hospitalAddress?: string;
  position?: string;
}

export interface ConsultationInfo {
  /** Authoritative integer minor units (e.g. paisa / cents). */
  consultationFeeMinorUnits?: number;
  /** Display/major-unit convenience value derived from consultationFeeMinorUnits. */
  consultationFee?: number;
  consultationCurrency?: SupportedCurrency;
  /** Session duration in minutes (5–240). */
  consultationDuration?: number;
  consultationModes?: ConsultationMode[];
}

export interface ProfessionalProfileData {
  designation?: string;
  biography?: string;
  yearsOfExperience?: number;
  specialties?: string[];
  conditionsTreated?: string[];
  languages?: string[];
  education?: EducationEntry[];
  certifications?: CertificationEntry[];
  bmdcCredentials?: BmdcCredentials;
  hospitalInfo?: HospitalInfo;
  consultationInfo?: ConsultationInfo;
}

/** Public-safe projection exposed only after Admin approval. */
export interface PublicProfessionalProfile {
  designation?: string;
  biography?: string;
  yearsOfExperience?: number;
  specialties?: string[];
  conditionsTreated?: string[];
  languages?: string[];
  education?: EducationEntry[];
  certifications?: CertificationEntry[];
  /** Exposed only after Admin verification approval. */
  bmdcRegistrationNumber?: string;
  hospitalInfo?: HospitalInfo;
  consultationInfo?: ConsultationInfo;
  verifiedAt?: string;
}

export interface DoctorProfileVerificationStatusView {
  verificationStatus: ProfileVerificationStatus;
  rejectionReason?: string;
  submittedAt?: string;
  reviewedAt?: string;
  approvedAt?: string;
  hasApprovedPublicProfile: boolean;
}

export interface DoctorOwnProfileResponseData {
  operatorId: string;
  verificationStatus: ProfileVerificationStatus;
  draft: ProfessionalProfileData;
  submittedSnapshot?: ProfessionalProfileData;
  approvedPublicProfile?: PublicProfessionalProfile;
  rejectionReason?: string;
  submittedAt?: string;
  reviewedAt?: string;
  approvedAt?: string;
  hasApprovedPublicProfile: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminVerificationListQuery {
  page: number;
  limit: number;
  status?: ProfileVerificationStatus;
  search?: string;
}

export interface AdminVerificationSummary {
  operatorId: string;
  name: string;
  email: string;
  operatorApprovalStatus: string;
  verificationStatus: ProfileVerificationStatus;
  designation?: string;
  bmdcRegistrationNumber?: string;
  hasSupportingDocument: boolean;
  submittedAt?: string;
  reviewedAt?: string;
  approvedAt?: string;
  hasApprovedPublicProfile: boolean;
  updatedAt: string;
}

export interface AdminVerificationListResponseData {
  verifications: AdminVerificationSummary[];
  pagination: PaginationMeta;
}

export interface AdminVerificationDetailResponseData {
  operator: {
    id: string;
    name: string;
    email: string;
    operatorApprovalStatus: string;
    isActive: boolean;
  };
  verificationStatus: ProfileVerificationStatus;
  draft: ProfessionalProfileData;
  submittedSnapshot?: ProfessionalProfileData;
  approvedPublicProfile?: PublicProfessionalProfile;
  rejectionReason?: string;
  adminNotes?: string;
  submittedAt?: string;
  reviewedAt?: string;
  approvedAt?: string;
  reviewedBy?: string;
  hasApprovedPublicProfile: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminApproveVerificationInput {
  adminNotes?: string;
}

export interface AdminRejectVerificationInput {
  reason: string;
  adminNotes?: string;
}
