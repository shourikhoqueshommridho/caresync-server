import { Appointment } from "../models/Appointment";
import { Payment } from "../models/Payment";
import { User } from "../models/User";
import type {
  DepartmentAppointmentStat,
  GlobalAnalyticsAppointmentStats,
  GlobalAnalyticsData,
  GlobalAnalyticsUserStats,
  GlobalRevenueByCurrency,
  MonthlyAppointmentTrend,
  MonthlyRevenueStat,
  PaymentStatusDistributionRow,
} from "../types/adminAnalytics";
import type { SupportedCurrency } from "../types/booking";
import {
  PAYMENT_TRANSACTION_STATUSES,
  type PaymentTransactionStatus,
} from "../types/payment";
import { AppError } from "../utils/appError";

export interface ParsedAnalyticsDateRange {
  from?: Date;
  to?: Date;
}

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function parseAnalyticsDateRange(query: unknown): ParsedAnalyticsDateRange {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};

  const parseBound = (raw: unknown, label: "from" | "to"): Date | undefined => {
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== "string") {
      throw new AppError(`${label} must be a valid date string.`, 400, "VALIDATION_ERROR");
    }
    const trimmed = raw.trim();
    if (!trimmed) return undefined;

    if (DATE_ONLY_REGEX.test(trimmed)) {
      const iso =
        label === "from" ? `${trimmed}T00:00:00.000Z` : `${trimmed}T23:59:59.999Z`;
      const parsed = new Date(iso);
      if (Number.isNaN(parsed.getTime())) {
        throw new AppError(`${label} is not a valid calendar date.`, 400, "VALIDATION_ERROR");
      }
      return parsed;
    }

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new AppError(`${label} must be a valid ISO or YYYY-MM-DD date.`, 400, "VALIDATION_ERROR");
    }
    return parsed;
  };

  const from = parseBound(record["from"], "from");
  const to = parseBound(record["to"], "to");

  if (from && to && from.getTime() > to.getTime()) {
    throw new AppError(
      "`from` date cannot be later than `to` date.",
      400,
      "VALIDATION_ERROR",
    );
  }

  return {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}

function buildDateCondition(range: ParsedAnalyticsDateRange): Record<string, Date> {
  const condition: Record<string, Date> = {};
  if (range.from !== undefined) condition["$gte"] = range.from;
  if (range.to !== undefined) condition["$lte"] = range.to;
  return condition;
}

function buildDateMatch(
  field: "createdAt" | "verifiedAt",
  range: ParsedAnalyticsDateRange,
): Record<string, unknown> {
  const condition = buildDateCondition(range);
  return Object.keys(condition).length > 0 ? { [field]: condition } : {};
}

interface UserAggRow {
  role: string;
  approvalStatus?: string | null;
  count: number;
}

interface StatusCountRow {
  status: string;
  count: number;
}

interface PaymentStatusAggRow {
  status: PaymentTransactionStatus;
  currency: SupportedCurrency;
  count: number;
  totalMinorUnits: number;
}

export function normalizeUserAnalyticsRows(rows: readonly UserAggRow[]): GlobalAnalyticsUserStats {
  const stats: GlobalAnalyticsUserStats = {
    totalUsers: 0,
    totalPatients: 0,
    totalOperators: 0,
    totalAdmins: 0,
    pendingOperators: 0,
    approvedOperators: 0,
    rejectedOperators: 0,
  };

  for (const row of rows) {
    stats.totalUsers += row.count;
    if (row.role === "PATIENT") {
      stats.totalPatients += row.count;
    } else if (row.role === "ADMIN") {
      stats.totalAdmins += row.count;
    } else if (row.role === "OPERATOR") {
      stats.totalOperators += row.count;
      const approval = (row.approvalStatus ?? "PENDING").toUpperCase();
      if (approval === "APPROVED") stats.approvedOperators += row.count;
      else if (approval === "REJECTED") stats.rejectedOperators += row.count;
      else stats.pendingOperators += row.count;
    }
  }

  return stats;
}

export function normalizeAppointmentStatusRows(
  rows: readonly StatusCountRow[],
): GlobalAnalyticsAppointmentStats {
  const stats: GlobalAnalyticsAppointmentStats = {
    totalAppointments: 0,
    pendingPayment: 0,
    confirmed: 0,
    inProgress: 0,
    completed: 0,
    cancelled: 0,
    expired: 0,
  };

  for (const row of rows) {
    stats.totalAppointments += row.count;
    if (row.status === "PENDING_PAYMENT") stats.pendingPayment += row.count;
    else if (row.status === "CONFIRMED") stats.confirmed += row.count;
    else if (row.status === "IN_PROGRESS") stats.inProgress += row.count;
    else if (row.status === "COMPLETED") stats.completed += row.count;
    else if (row.status === "CANCELLED") stats.cancelled += row.count;
    else if (row.status === "EXPIRED") stats.expired += row.count;
  }

  return stats;
}

export function normalizePaymentStatusRows(
  rows: readonly PaymentStatusAggRow[],
): PaymentStatusDistributionRow[] {
  const byStatus = new Map<PaymentTransactionStatus, PaymentStatusDistributionRow>();

  for (const status of PAYMENT_TRANSACTION_STATUSES) {
    byStatus.set(status, { status, count: 0, totalByCurrency: [] });
  }

  for (const row of rows) {
    const entry = byStatus.get(row.status);
    if (!entry) continue;
    entry.count += row.count;
    entry.totalByCurrency.push({
      currency: row.currency,
      totalMinorUnits: row.totalMinorUnits,
      count: row.count,
    });
  }

  return PAYMENT_TRANSACTION_STATUSES.map(
    (status) => byStatus.get(status) ?? { status, count: 0, totalByCurrency: [] },
  );
}

export async function getAdminGlobalAnalytics(
  range: ParsedAnalyticsDateRange,
): Promise<GlobalAnalyticsData> {
  const verifiedDateCondition = buildDateCondition(range);
  const appointmentDateMatch = buildDateMatch("createdAt", range);
  const paymentCreatedMatch = buildDateMatch("createdAt", range);

  const [
    userRows,
    appointmentStatusRows,
    revenueRows,
    paymentStatusRows,
    departmentRows,
    monthlyRevenueRows,
    appointmentTrendRows,
  ] = await Promise.all([
    User.aggregate<UserAggRow>([
      {
        $group: {
          _id: {
            role: "$role",
            approvalStatus: "$operatorApprovalStatus",
          },
          count: { $sum: 1 },
        },
      },
      {
        $project: {
          _id: 0,
          role: "$_id.role",
          approvalStatus: "$_id.approvalStatus",
          count: 1,
        },
      },
    ]),
    Appointment.aggregate<StatusCountRow>([
      { $match: appointmentDateMatch },
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $project: { _id: 0, status: "$_id", count: 1 } },
    ]),
    // Authoritative verified revenue: strictly PAID transactions with verifiedAt date, separated by currency.
    Payment.aggregate<GlobalRevenueByCurrency>([
      {
        $match: {
          status: "PAID",
          verifiedAt: { $type: "date", ...verifiedDateCondition },
        },
      },
      {
        $group: {
          _id: "$currency",
          totalMinorUnits: { $sum: "$amountMinorUnits" },
          transactionCount: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          _id: 0,
          currency: "$_id",
          totalMinorUnits: 1,
          transactionCount: 1,
        },
      },
    ]),
    Payment.aggregate<PaymentStatusAggRow>([
      { $match: paymentCreatedMatch },
      {
        $group: {
          _id: { status: "$status", currency: "$currency" },
          count: { $sum: 1 },
          totalMinorUnits: { $sum: "$amountMinorUnits" },
        },
      },
      { $sort: { "_id.status": 1, "_id.currency": 1 } },
      {
        $project: {
          _id: 0,
          status: "$_id.status",
          currency: "$_id.currency",
          count: 1,
          totalMinorUnits: 1,
        },
      },
    ]),
    Appointment.aggregate<DepartmentAppointmentStat>([
      { $match: appointmentDateMatch },
      {
        $lookup: {
          from: "users",
          localField: "operatorId",
          foreignField: "_id",
          as: "operator",
        },
      },
      { $unwind: { path: "$operator", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "departments",
          localField: "operator.departmentId",
          foreignField: "_id",
          as: "department",
        },
      },
      { $unwind: { path: "$department", preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: {
            name: { $ifNull: ["$department.name", "Unassigned"] },
            slug: { $ifNull: ["$department.slug", "unassigned"] },
          },
          totalAppointments: { $sum: 1 },
          confirmedAppointments: {
            $sum: { $cond: [{ $eq: ["$status", "CONFIRMED"] }, 1, 0] },
          },
          completedAppointments: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
          cancelledAppointments: {
            $sum: { $cond: [{ $eq: ["$status", "CANCELLED"] }, 1, 0] },
          },
        },
      },
      { $sort: { totalAppointments: -1, "_id.name": 1 } },
      {
        $project: {
          _id: 0,
          departmentName: "$_id.name",
          departmentSlug: "$_id.slug",
          totalAppointments: 1,
          confirmedAppointments: 1,
          completedAppointments: 1,
          cancelledAppointments: 1,
        },
      },
    ]),
    Payment.aggregate<MonthlyRevenueStat>([
      {
        $match: {
          status: "PAID",
          verifiedAt: { $type: "date", ...verifiedDateCondition },
        },
      },
      {
        $group: {
          _id: {
            month: { $dateToString: { format: "%Y-%m", date: "$verifiedAt" } },
            currency: "$currency",
          },
          totalMinorUnits: { $sum: "$amountMinorUnits" },
          transactionCount: { $sum: 1 },
        },
      },
      { $sort: { "_id.month": 1, "_id.currency": 1 } },
      {
        $project: {
          _id: 0,
          month: "$_id.month",
          currency: "$_id.currency",
          totalMinorUnits: 1,
          transactionCount: 1,
        },
      },
    ]),
    Appointment.aggregate<MonthlyAppointmentTrend>([
      { $match: appointmentDateMatch },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          total: { $sum: 1 },
          confirmed: {
            $sum: { $cond: [{ $eq: ["$status", "CONFIRMED"] }, 1, 0] },
          },
          completed: {
            $sum: { $cond: [{ $eq: ["$status", "COMPLETED"] }, 1, 0] },
          },
          cancelled: {
            $sum: { $cond: [{ $eq: ["$status", "CANCELLED"] }, 1, 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          _id: 0,
          month: "$_id",
          total: 1,
          confirmed: 1,
          completed: 1,
          cancelled: 1,
        },
      },
    ]),
  ]);

  const users = normalizeUserAnalyticsRows(userRows);
  const appointments = normalizeAppointmentStatusRows(appointmentStatusRows);
  const paymentStatusDistribution = normalizePaymentStatusRows(paymentStatusRows);

  const revenueByCurrency: GlobalRevenueByCurrency[] = revenueRows.map((row) => ({
    currency: row.currency,
    totalMinorUnits: row.totalMinorUnits,
    transactionCount: row.transactionCount,
  }));

  const totalVerifiedPaidTransactions = revenueByCurrency.reduce(
    (sum, row) => sum + row.transactionCount,
    0,
  );
  const pendingPayments =
    paymentStatusDistribution.find((r) => r.status === "PENDING")?.count ?? 0;
  const failedPayments =
    paymentStatusDistribution.find((r) => r.status === "FAILED")?.count ?? 0;

  return {
    generatedAt: new Date().toISOString(),
    range: {
      ...(range.from ? { from: range.from.toISOString() } : {}),
      ...(range.to ? { to: range.to.toISOString() } : {}),
    },
    users,
    appointments,
    revenueByCurrency,
    totalVerifiedPaidTransactions,
    pendingPayments,
    failedPayments,
    paymentStatusDistribution,
    departmentAppointments: departmentRows,
    monthlyRevenue: monthlyRevenueRows,
    appointmentTrends: appointmentTrendRows,
  };
}
