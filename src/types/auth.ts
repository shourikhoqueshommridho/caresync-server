export const USER_ROLES = ["PATIENT", "OPERATOR", "ADMIN"] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const PUBLIC_REGISTRATION_ROLES = ["PATIENT", "OPERATOR"] as const;

export type PublicRegistrationRole = (typeof PUBLIC_REGISTRATION_ROLES)[number];

export const OPERATOR_APPROVAL_STATUSES = [
  "PENDING",
  "APPROVED",
  "REJECTED",
] as const;

export type OperatorApprovalStatus =
  (typeof OPERATOR_APPROVAL_STATUSES)[number];

import type { DoctorDepartmentRef } from "./doctor";

export interface SafeUser {
  id: string;
  name: string;
  email: string;
  profileImage?: string;
  role: UserRole;
  operatorApprovalStatus?: OperatorApprovalStatus;
  department?: DoctorDepartmentRef;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  operatorApprovalStatus?: OperatorApprovalStatus;
}

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  iat?: number;
  exp?: number;
}

export interface RefreshTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  jti: string;
  familyId: string;
  iat?: number;
  exp?: number;
}

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  role: PublicRegistrationRole;
  departmentId?: string;
  profileImage?: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterResponseData {
  user: SafeUser;
}

export interface LoginResponseData {
  accessToken: string;
  user: SafeUser;
}

export interface RefreshResponseData {
  accessToken: string;
  user: SafeUser;
}

export interface MeResponseData {
  user: SafeUser;
}

export interface AuthSessionResult {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: SafeUser;
}
