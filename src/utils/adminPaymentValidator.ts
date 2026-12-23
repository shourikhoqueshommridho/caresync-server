import type { AdminPaymentListQuery } from "../types/adminPayments";
import { SUPPORTED_CURRENCIES, type SupportedCurrency } from "../types/booking";
import {
  PAYMENT_TRANSACTION_STATUSES,
  type PaymentTransactionStatus,
} from "../types/payment";
import { AppError } from "./appError";
import { parsePositiveInteger, readSingleQueryString } from "./commonValidator";

export function validateAdminPaymentListQuery(query: unknown): AdminPaymentListQuery {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};

  const result: AdminPaymentListQuery = {
    page: parsePositiveInteger(readSingleQueryString(record["page"], "page"), "page", 1),
    limit: parsePositiveInteger(
      readSingleQueryString(record["limit"], "limit"),
      "limit",
      10,
      100,
    ),
  };

  const search = readSingleQueryString(record["search"], "search");
  if (search !== undefined && search.length > 0) {
    if (search.length > 100) {
      throw new AppError("search cannot exceed 100 characters.", 400, "VALIDATION_ERROR");
    }
    result.search = search;
  }

  const status = readSingleQueryString(record["status"], "status");
  if (status !== undefined && status.length > 0) {
    const normalized = status.toUpperCase();
    if (!(PAYMENT_TRANSACTION_STATUSES as readonly string[]).includes(normalized)) {
      throw new AppError(
        `status must be one of: ${PAYMENT_TRANSACTION_STATUSES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.status = normalized as PaymentTransactionStatus;
  }

  const currency = readSingleQueryString(record["currency"], "currency");
  if (currency !== undefined && currency.length > 0) {
    const normalized = currency.toUpperCase();
    if (!(SUPPORTED_CURRENCIES as readonly string[]).includes(normalized)) {
      throw new AppError(
        `currency must be one of: ${SUPPORTED_CURRENCIES.join(", ")}.`,
        400,
        "VALIDATION_ERROR",
      );
    }
    result.currency = normalized as SupportedCurrency;
  }

  return result;
}
