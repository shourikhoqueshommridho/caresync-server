import type { SupportedCurrency } from "./booking";

export interface AnalyticsDateRange {
  from?: Date;
  to?: Date;
}

export interface RevenueByCurrency {
  currency: SupportedCurrency;
  totalMinorUnits: number;
  transactionCount: number;
}

export interface MonthlyAppointmentVolume {
  month: string; // YYYY-MM
  count: number;
}

export interface OperatorAnalyticsData {
  operatorId: string;
  range: { from?: string; to?: string };
  revenueByCurrency: RevenueByCurrency[];
  monthlyAppointments: MonthlyAppointmentVolume[];
  ratings: {
    averageRating: number | null;
    reviewCount: number;
  };
  summary: {
    totalAppointments: number;
    totalPaidTransactions: number;
    totalApprovedReviews: number;
  };
}
