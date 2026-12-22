import type { PaginationMeta } from "./booking";
import type { SafeUser, UserRole } from "./auth";
import type { DoctorDepartmentRef } from "./doctor";
import type { SupportedCurrency } from "./booking";

export interface AdminUserListQuery {
  page: number;
  limit: number;
  search?: string;
  role?: UserRole;
  isActive?: boolean;
}

export interface AdminUserListResponseData {
  users: SafeUser[];
  pagination: PaginationMeta;
}

export interface AdminUserMutationResponseData {
  user: SafeUser;
}

export interface AdminOperatorDetail {
  user: SafeUser;
  bio?: string;
  location?: string;
  department?: DoctorDepartmentRef;
  specialties: string[];
  consultationFeeMinorUnits?: number;
  consultationCurrency?: SupportedCurrency;
}
