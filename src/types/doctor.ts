import type { SupportedCurrency } from "./booking";
import type { PaginationMeta } from "./booking";
import type { PublicProfessionalProfile } from "./doctorProfile";

export const DOCTOR_SORT_VALUES = [
  "name",
  "-name",
  "createdAt",
  "-createdAt",
  "fee",
  "-fee",
] as const;
export type DoctorSortValue = (typeof DOCTOR_SORT_VALUES)[number];

export interface DoctorDepartmentRef {
  id: string;
  name: string;
  slug: string;
}

/** Public projection of an operator. Never contains email, role, approval or auth fields. */
export interface PublicDoctor {
  id: string;
  name: string;
  profileImage?: string;
  bio?: string;
  location?: string;
  department?: DoctorDepartmentRef;
  specialties: string[];
  consultationFeeMinorUnits?: number;
  currency: SupportedCurrency;
  /** Present only when the doctor has an Admin-approved professional profile snapshot. */
  professionalProfile?: PublicProfessionalProfile;
  createdAt: string;
}

export interface DoctorListQuery {
  page: number;
  limit: number;
  search?: string;
  department?: string;
  location?: string;
  condition?: string;
  minFeeMinorUnits?: number;
  maxFeeMinorUnits?: number;
  sort: DoctorSortValue;
}

export interface DoctorListResponseData {
  doctors: PublicDoctor[];
  pagination: PaginationMeta;
}

export interface DoctorResponseData {
  doctor: PublicDoctor;
}
