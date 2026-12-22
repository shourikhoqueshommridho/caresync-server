import type { PaginationMeta } from "./booking";

export const DEPARTMENT_SORT_FIELDS = ["name", "createdAt"] as const;
export type DepartmentSortField = (typeof DEPARTMENT_SORT_FIELDS)[number];

export interface SafeDepartment {
  id: string;
  name: string;
  slug: string;
  description: string;
  iconUrl?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentListQuery {
  page: number;
  limit: number;
  search?: string;
  includeInactive?: boolean;
}

export interface DepartmentListResponseData {
  departments: SafeDepartment[];
  pagination: PaginationMeta;
}

export interface DepartmentResponseData {
  department: SafeDepartment;
}

export interface CreateDepartmentInput {
  name: string;
  slug: string;
  description: string;
  iconUrl?: string;
}

export interface UpdateDepartmentInput {
  name?: string;
  slug?: string;
  description?: string;
  iconUrl?: string;
  isActive?: boolean;
}
