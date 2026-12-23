import { Types } from "mongoose";
import { Payment, type PaymentDocument } from "../models/Payment";
import { User } from "../models/User";
import type {
  AdminPaymentListQuery,
  AdminPaymentListResponseData,
  AdminPaymentRecord,
  AdminRevenueByCurrency,
} from "../types/adminPayments";
import type { SupportedCurrency } from "../types/booking";
import { escapeRegex } from "../utils/adminValidator";
import { buildPagination } from "../utils/pagination";

interface PatientSummary {
  name: string;
  email: string;
}

function toAdminPaymentRecord(
  payment: PaymentDocument,
  patientsById: Map<string, PatientSummary>,
): AdminPaymentRecord {
  const patientId = payment.patientId.toString();
  const patient = patientsById.get(patientId);

  const record: AdminPaymentRecord = {
    id: (payment._id as Types.ObjectId).toString(),
    appointmentId: payment.appointmentId.toString(),
    patientId,
    amountMinorUnits: payment.amountMinorUnits,
    currency: payment.currency,
    provider: payment.provider,
    status: payment.status,
    reconciliationStatus: payment.reconciliationStatus ?? "NONE",
    createdAt: payment.createdAt.toISOString(),
    updatedAt: payment.updatedAt.toISOString(),
  };

  if (patient?.name) {
    record.patientName = patient.name;
  }
  if (patient?.email) {
    record.patientEmail = patient.email;
  }
  if (payment.operatorId !== undefined) {
    record.operatorId = payment.operatorId.toString();
  }
  if (payment.providerReference !== undefined && payment.providerReference.length > 0) {
    record.providerReference = payment.providerReference;
  }
  if (payment.verifiedAt) {
    record.verifiedAt = payment.verifiedAt.toISOString();
  }

  return record;
}

export async function listAdminPayments(
  query: AdminPaymentListQuery,
): Promise<AdminPaymentListResponseData> {
  const filter: Record<string, unknown> = {};

  if (query.status !== undefined) {
    filter["status"] = query.status;
  }
  if (query.currency !== undefined) {
    filter["currency"] = query.currency;
  }
  if (query.search !== undefined) {
    const pattern = new RegExp(escapeRegex(query.search), "i");
    const matchingPatients = await User.find({
      $or: [{ name: pattern }, { email: pattern }],
    })
      .select("_id")
      .limit(100);

    const orClauses: Array<Record<string, unknown>> = [{ providerReference: pattern }];
    if (matchingPatients.length > 0) {
      orClauses.push({
        patientId: { $in: matchingPatients.map((patient) => patient._id) },
      });
    }
    filter["$or"] = orClauses;
  }

  const skip = (query.page - 1) * query.limit;

  const [payments, total, revenueRows] = await Promise.all([
    Payment.find(filter)
      .select(
        "appointmentId patientId operatorId amountMinorUnits currency provider providerReference status reconciliationStatus verifiedAt createdAt updatedAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit),
    Payment.countDocuments(filter),
    // Authoritative platform revenue: strictly verified PAID payments, separated by currency.
    Payment.aggregate<AdminRevenueByCurrency>([
      {
        $match: {
          status: "PAID",
          verifiedAt: { $type: "date" },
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
  ]);

  const patientIds = [...new Set(payments.map((payment) => payment.patientId.toString()))];
  const patients =
    patientIds.length > 0
      ? await User.find({
          _id: { $in: patientIds.map((id) => new Types.ObjectId(id)) },
        }).select("name email")
      : [];

  const patientsById = new Map<string, PatientSummary>(
    patients.map((patient) => [
      (patient._id as Types.ObjectId).toString(),
      { name: patient.name, email: patient.email },
    ]),
  );

  const revenueByCurrency: AdminRevenueByCurrency[] = revenueRows.map((row) => ({
    currency: row.currency as SupportedCurrency,
    totalMinorUnits: row.totalMinorUnits,
    transactionCount: row.transactionCount,
  }));

  const totalPaidTransactions = revenueByCurrency.reduce(
    (sum, row) => sum + row.transactionCount,
    0,
  );

  return {
    payments: payments.map((payment) => toAdminPaymentRecord(payment, patientsById)),
    pagination: buildPagination(query.page, query.limit, total),
    revenueByCurrency,
    totalPaidTransactions,
  };
}
