import { Types } from "mongoose";
import { Appointment } from "../models/Appointment";
import { Payment } from "../models/Payment";
import { Review } from "../models/Review";
import { User } from "../models/User";
import type { SupportedCurrency } from "../types/booking";
import type {
  AnalyticsDateRange,
  MonthlyAppointmentVolume,
  OperatorAnalyticsData,
  RevenueByCurrency,
} from "../types/analytics";
import { AppError } from "../utils/appError";

interface RatingRow {
  averageRating: number | null;
  reviewCount: number;
}

function dateCondition(range: AnalyticsDateRange): Record<string, Date> {
  const condition: Record<string, Date> = {};
  if (range.from !== undefined) {
    condition["$gte"] = range.from;
  }
  if (range.to !== undefined) {
    condition["$lte"] = range.to;
  }
  return condition;
}

function dateMatch(field: "verifiedAt" | "createdAt", range: AnalyticsDateRange): Record<string, unknown> {
  const condition = dateCondition(range);
  return Object.keys(condition).length > 0 ? { [field]: condition } : {};
}

export async function getOperatorAnalytics(
  operatorId: string,
  range: AnalyticsDateRange,
): Promise<OperatorAnalyticsData> {
  const operatorObjectId = new Types.ObjectId(operatorId);
  const operator = await User.findOne({
    _id: operatorObjectId,
    role: "OPERATOR",
    isActive: true,
    operatorApprovalStatus: "APPROVED",
  }).select("_id");

  if (!operator) {
    throw new AppError("Operator not found or not approved.", 403, "OPERATOR_NOT_APPROVED");
  }

  // Only verified PAID transactions count, and each currency is kept separate.
  const paymentDateCondition = dateCondition(range);
  const revenueRows = await Payment.aggregate<RevenueByCurrency>([
    {
      $match: {
        operatorId: operatorObjectId,
        status: "PAID",
        verifiedAt: { $type: "date", ...paymentDateCondition },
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
  ]);

  const monthlyRows = await Appointment.aggregate<MonthlyAppointmentVolume>([
    { $match: { operatorId: operatorObjectId, ...dateMatch("createdAt", range) } },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
        count: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
    { $project: { _id: 0, month: "$_id", count: 1 } },
  ]);

  const ratingRows = await Review.aggregate<RatingRow>([
    {
      $match: {
        operatorId: operatorObjectId,
        moderationStatus: "APPROVED",
        ...dateMatch("createdAt", range),
      },
    },
    {
      $group: {
        _id: "$operatorId",
        averageRating: { $avg: "$rating" },
        reviewCount: { $sum: 1 },
      },
    },
    {
      $project: {
        _id: 0,
        averageRating: { $round: ["$averageRating", 2] },
        reviewCount: 1,
      },
    },
  ]);

  const ratingRow = ratingRows[0];
  const totalAppointments = monthlyRows.reduce((sum, row) => sum + row.count, 0);
  const totalPaidTransactions = revenueRows.reduce((sum, row) => sum + row.transactionCount, 0);

  const rangeInfo: { from?: string; to?: string } = {};
  if (range.from !== undefined) {
    rangeInfo.from = range.from.toISOString();
  }
  if (range.to !== undefined) {
    rangeInfo.to = range.to.toISOString();
  }

  return {
    operatorId: operatorObjectId.toString(),
    range: rangeInfo,
    revenueByCurrency: revenueRows.map((row) => ({
      currency: row.currency as SupportedCurrency,
      totalMinorUnits: row.totalMinorUnits,
      transactionCount: row.transactionCount,
    })),
    monthlyAppointments: monthlyRows.map((row) => ({ month: row.month, count: row.count })),
    ratings: {
      averageRating: ratingRow?.averageRating ?? null,
      reviewCount: ratingRow?.reviewCount ?? 0,
    },
    summary: {
      totalAppointments,
      totalPaidTransactions,
      totalApprovedReviews: ratingRow?.reviewCount ?? 0,
    },
  };
}
