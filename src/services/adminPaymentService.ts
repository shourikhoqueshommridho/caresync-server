import { Types } from "mongoose";
import { Appointment } from "../models/Appointment";
import { Payment, type PaymentDocument } from "../models/Payment";
import { User } from "../models/User";
import type {
  AdminPaymentExportResponseData,
  AdminPaymentExportRow,
} from "../types/adminAnalytics";
import type {
  AdminPaymentListQuery,
  AdminPaymentListResponseData,
  AdminPaymentRecord,
  AdminRevenueByCurrency,
} from "../types/adminPayments";
import type { SupportedCurrency } from "../types/booking";
import type { PaymentTransactionStatus } from "../types/payment";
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

export const MAX_ADMIN_PAYMENT_EXPORT_ROWS = 2000;

export async function exportAdminPayments(filters: {
  search?: string;
  status?: PaymentTransactionStatus;
  currency?: SupportedCurrency;
}): Promise<AdminPaymentExportResponseData> {
  const filter: Record<string, unknown> = {};

  if (filters.status !== undefined) {
    filter["status"] = filters.status;
  }
  if (filters.currency !== undefined) {
    filter["currency"] = filters.currency;
  }
  if (filters.search !== undefined && filters.search.trim().length > 0) {
    const pattern = new RegExp(escapeRegex(filters.search.trim()), "i");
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

  const [payments, totalMatched] = await Promise.all([
    Payment.find(filter)
      .select(
        "appointmentId patientId operatorId amountMinorUnits currency provider providerReference status verifiedAt createdAt",
      )
      .sort({ createdAt: -1, _id: -1 })
      .limit(MAX_ADMIN_PAYMENT_EXPORT_ROWS),
    Payment.countDocuments(filter),
  ]);

  const appointmentIds = [
    ...new Set(payments.map((payment) => payment.appointmentId.toString())),
  ];
  const appointments =
    appointmentIds.length > 0
      ? await Appointment.find({
          _id: { $in: appointmentIds.map((id) => new Types.ObjectId(id)) },
        }).select("operatorId consultationMode consultationModes")
      : [];
  const appointmentsById = new Map(
    appointments.map((appt) => [(appt._id as Types.ObjectId).toString(), appt]),
  );

  const userIdSet = new Set<string>();
  for (const payment of payments) {
    userIdSet.add(payment.patientId.toString());
    if (payment.operatorId) {
      userIdSet.add(payment.operatorId.toString());
    } else {
      const appt = appointmentsById.get(payment.appointmentId.toString());
      if (appt?.operatorId) {
        userIdSet.add(appt.operatorId.toString());
      }
    }
  }

  const users =
    userIdSet.size > 0
      ? await User.find({
          _id: { $in: [...userIdSet].map((id) => new Types.ObjectId(id)) },
        }).select("name")
      : [];
  const userNamesById = new Map<string, string>(
    users.map((u) => [(u._id as Types.ObjectId).toString(), u.name]),
  );

  const rows: AdminPaymentExportRow[] = payments.map((payment) => {
    const paymentId = (payment._id as Types.ObjectId).toString();
    const appointmentId = payment.appointmentId.toString();
    const appt = appointmentsById.get(appointmentId);
    const doctorId = payment.operatorId?.toString() ?? appt?.operatorId?.toString();
    const modes =
      appt?.consultationModes && appt.consultationModes.length > 0
        ? appt.consultationModes
        : appt?.consultationMode
          ? [appt.consultationMode]
          : [];
    const consultationType =
      modes.length > 0
        ? modes
            .map((m) => (m === "video" ? "Video" : m === "in-person" ? "In-person" : m))
            .join(" + ")
        : "N/A";

    return {
      id: paymentId,
      providerReference: payment.providerReference ?? paymentId,
      patientName: userNamesById.get(payment.patientId.toString()) ?? "Patient",
      doctorName: (doctorId ? userNamesById.get(doctorId) : undefined) ?? "Specialist",
      appointmentId,
      consultationType,
      amountMinorUnits: payment.amountMinorUnits,
      amount: payment.amountMinorUnits / 100,
      currency: payment.currency,
      provider: payment.provider,
      status: payment.status,
      transactionDate: (payment.verifiedAt ?? payment.createdAt).toISOString(),
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    filters: {
      ...(filters.search ? { search: filters.search } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.currency ? { currency: filters.currency } : {}),
    },
    totalMatched,
    exportedCount: rows.length,
    truncated: totalMatched > rows.length,
    rows,
  };
}
