import type { SupportedCurrency } from "./booking";
import type { PaymentTransactionStatus } from "./payment";

export interface GlobalAnalyticsUserStats {
  totalUsers: number;
  totalPatients: number;
  totalOperators: number;
  totalAdmins: number;
  pendingOperators: number;
  approvedOperators: number;
  rejectedOperators: number;
}

export interface GlobalAnalyticsAppointmentStats {
  totalAppointments: number;
  pendingPayment: number;
  confirmed: number;
  inProgress: number;
  completed: number;
  cancelled: number;
  expired: number;
}

export interface GlobalRevenueByCurrency {
  currency: SupportedCurrency;
  totalMinorUnits: number;
  transactionCount: number;
}

export interface PaymentStatusDistributionRow {
  status: PaymentTransactionStatus;
  count: number;
  totalByCurrency: Array<{
    currency: SupportedCurrency;
    totalMinorUnits: number;
    count: number;
  }>;
}

export interface DepartmentAppointmentStat {
  departmentName: string;
  departmentSlug: string;
  totalAppointments: number;
  confirmedAppointments: number;
  completedAppointments: number;
  cancelledAppointments: number;
}

export interface MonthlyRevenueStat {
  month: string; // YYYY-MM
  currency: SupportedCurrency;
  totalMinorUnits: number;
  transactionCount: number;
}

export interface MonthlyAppointmentTrend {
  month: string; // YYYY-MM
  total: number;
  confirmed: number;
  completed: number;
  cancelled: number;
}

export interface GlobalAnalyticsData {
  generatedAt: string;
  range: {
    from?: string;
    to?: string;
  };
  users: GlobalAnalyticsUserStats;
  appointments: GlobalAnalyticsAppointmentStats;
  revenueByCurrency: GlobalRevenueByCurrency[];
  totalVerifiedPaidTransactions: number;
  pendingPayments: number;
  failedPayments: number;
  paymentStatusDistribution: PaymentStatusDistributionRow[];
  departmentAppointments: DepartmentAppointmentStat[];
  monthlyRevenue: MonthlyRevenueStat[];
  appointmentTrends: MonthlyAppointmentTrend[];
}

export interface AdminPaymentExportRow {
  id: string;
  providerReference: string;
  patientName: string;
  doctorName: string;
  appointmentId: string;
  consultationType: string;
  amountMinorUnits: number;
  amount: number;
  currency: SupportedCurrency;
  provider: string;
  status: PaymentTransactionStatus;
  transactionDate: string;
}

export interface AdminPaymentExportResponseData {
  generatedAt: string;
  filters: {
    search?: string;
    status?: PaymentTransactionStatus;
    currency?: SupportedCurrency;
  };
  totalMatched: number;
  exportedCount: number;
  truncated: boolean;
  rows: AdminPaymentExportRow[];
}
