import type { AnalyticsDateRange } from "../types/analytics";
import { AppError } from "./appError";
import { readSingleQueryString } from "./commonValidator";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function parseDateBoundary(raw: string | undefined, fieldName: string, endOfDay: boolean): Date | undefined {
  if (raw === undefined || raw.length === 0) {
    return undefined;
  }
  if (ISO_DATE.test(raw)) {
    const date = new Date(`${raw}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
      throw new AppError(`Invalid ${fieldName} date.`, 400, "VALIDATION_ERROR");
    }
    return date;
  }
  if (ISO_DATE_TIME.test(raw)) {
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) {
      throw new AppError(`Invalid ${fieldName} date.`, 400, "VALIDATION_ERROR");
    }
    return date;
  }
  throw new AppError(
    `Query parameter "${fieldName}" must be YYYY-MM-DD or an ISO date-time.`,
    400,
    "VALIDATION_ERROR",
  );
}

export function validateAnalyticsDateRange(query: unknown): AnalyticsDateRange {
  const record =
    typeof query === "object" && query !== null ? (query as Record<string, unknown>) : {};
  const from = parseDateBoundary(readSingleQueryString(record["from"], "from"), "from", false);
  const to = parseDateBoundary(readSingleQueryString(record["to"], "to"), "to", true);

  if (from !== undefined && to !== undefined && from.getTime() > to.getTime()) {
    throw new AppError('Query parameter "from" cannot be after "to".', 400, "VALIDATION_ERROR");
  }

  const range: AnalyticsDateRange = {};
  if (from !== undefined) {
    range.from = from;
  }
  if (to !== undefined) {
    range.to = to;
  }
  return range;
}
