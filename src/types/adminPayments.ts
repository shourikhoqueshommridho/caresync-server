import type { PaginationMeta, SupportedCurrency } from "./booking";
import type { PaymentReconciliationStatus, PaymentTransactionStatus } from "./payment";

export interface AdminPaymentListQuery {
  page: number;
  limit: number;
  search?: string;
  status?: PaymentTransactionStatus;
  currency?: SupportedCurrency;
}

export interface AdminPaymentRecord {
  id: string;
  appointmentId: string;
  patientId: string;
  patientName?: string;
  patientEmail?: string;
  operatorId?: string;
  amountMinorUnits: number;
  currency: SupportedCurrency;
  provider: string;
  providerReference?: string;
  status: PaymentTransactionStatus;
  reconciliationStatus: PaymentReconciliationStatus;
  verifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminRevenueByCurrency {
  currency: SupportedCurrency;
  totalMinorUnits: number;
  transactionCount: number;
}

export interface AdminPaymentListResponseData {
  payments: AdminPaymentRecord[];
  pagination: PaginationMeta;
  revenueByCurrency: AdminRevenueByCurrency[];
  totalPaidTransactions: number;
}
