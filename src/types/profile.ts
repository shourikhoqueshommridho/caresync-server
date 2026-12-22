import type { SupportedCurrency } from "./booking";
import type { DoctorDepartmentRef } from "./doctor";
import type { UserRole } from "./auth";

export interface SelfProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
  profileImage?: string;
  phone?: string;
  bio?: string;
  location?: string;
  department?: DoctorDepartmentRef;
  specialties: string[];
  consultationFeeMinorUnits?: number;
  consultationCurrency?: SupportedCurrency;
  operatorApprovalStatus?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateProfileInput {
  name?: string;
  phone?: string;
  bio?: string;
  location?: string;
  /** Validated URL only. Stored in the existing profileImage field. */
  avatarUrl?: string;
  /** Operators only. */
  departmentId?: string;
  /** Operators only. */
  specialties?: string[];
  /** Operators only. Major-unit fee converted to integer minor units. */
  consultationFeeMinorUnits?: number;
  /** Operators only. */
  consultationCurrency?: SupportedCurrency;
}
