import type { OperatorApprovalStatus, SafeUser } from "./auth";

export interface OperatorListQuery {
  page: number;
  limit: number;
  search?: string;
  status?: OperatorApprovalStatus;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface OperatorListResponseData {
  operators: SafeUser[];
  pagination: PaginationMeta;
}

export interface OperatorStatusUpdateResponseData {
  operator: SafeUser;
}
