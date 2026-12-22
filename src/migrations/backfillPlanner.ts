import type { SupportedCurrency } from "../types/booking";
import { resolveZonedLocalTime } from "../utils/timezone";

export type RawDocument = Record<string, unknown>;

export interface PlannedUpdate {
  id: string;
  set: Record<string, unknown>;
}

export interface PlannedIssue {
  id: string;
  kind: "Slot" | "Appointment";
  reasons: string[];
}

export interface CollectionPlan {
  scanned: number;
  updates: PlannedUpdate[];
  alreadyValid: number;
  issues: PlannedIssue[];
}

export interface BackfillPlan {
  slots: CollectionPlan;
  appointments: CollectionPlan;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const OBJECT_ID_REGEX = /^[0-9a-fA-F]{24}$/;
const SUPPORTED_CURRENCIES: readonly string[] = ["USD", "BDT", "EUR", "GBP"];
const APPOINTMENT_STATUSES: readonly string[] = [
  "PENDING_PAYMENT",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
];
const PAYMENT_STATUSES: readonly string[] = ["UNPAID", "PENDING", "PAID", "FAILED", "REFUNDED"];
const CONSULTATION_MODES: readonly string[] = ["video", "in-person"];

function asRecord(value: unknown): RawDocument | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as RawDocument)
    : null;
}

function idOf(doc: RawDocument): string {
  const value = doc["_id"];
  return value === undefined || value === null ? "(missing _id)" : String(value);
}

function isValidId(value: unknown): boolean {
  return typeof value === "string" && OBJECT_ID_REGEX.test(value);
}

function isValidDateString(value: unknown): value is string {
  return typeof value === "string" && DATE_REGEX.test(value);
}

function isValidTimeString(value: unknown): value is string {
  return typeof value === "string" && TIME_REGEX.test(value);
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function minorUnitsFromFee(fee: unknown): number | null {
  if (typeof fee !== "number" || !Number.isFinite(fee) || fee < 0) {
    return null;
  }
  const scaled = fee * 100;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-8 || !Number.isSafeInteger(rounded)) {
    return null;
  }
  return rounded;
}

function currencyOf(value: unknown): SupportedCurrency | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toUpperCase();
  return SUPPORTED_CURRENCIES.includes(normalized) ? (normalized as SupportedCurrency) : null;
}

function stockStatusOf(value: unknown, allowed: readonly string[]): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toUpperCase();
  return allowed.includes(normalized) ? normalized : null;
}

export interface SlotPlanResult {
  update: PlannedUpdate | null;
  issue: PlannedIssue | null;
}

/**
 * Plans a safe backfill for one raw legacy Slot document. Only values that can
 * be derived deterministically from existing data are written; anything that
 * would require a guess is reported for manual review instead.
 */
export function planSlotBackfill(raw: RawDocument): SlotPlanResult {
  const doc = asRecord(raw);
  if (!doc) {
    return {
      update: null,
      issue: { id: "(not an object)", kind: "Slot", reasons: ["Document is not an object."] },
    };
  }

  const reasons: string[] = [];
  const set: Record<string, unknown> = {};

  if (!isValidId(doc["_id"])) {
    reasons.push("Missing or invalid _id.");
  }

  const hasIdentity =
    isValidId(doc["operatorId"]) &&
    isValidDateString(doc["date"]) &&
    isValidTimeString(doc["startTime"]) &&
    isValidTimeString(doc["endTime"]);

  if (!hasIdentity) {
    reasons.push("Missing/invalid operatorId, date, startTime, or endTime.");
  }

  const timezone = typeof doc["timezone"] === "string" ? doc["timezone"].trim() : "";
  if (!timezone) {
    reasons.push("Missing timezone; the historical UTC offset cannot be inferred safely.");
  }

  const startAt = toDate(doc["startAt"]);
  const endAt = toDate(doc["endAt"]);
  if (!startAt || !endAt) {
    if (hasIdentity && timezone) {
      try {
        const computedStart = resolveZonedLocalTime(
          doc["date"] as string,
          doc["startTime"] as string,
          timezone,
        ).utc;
        const computedEnd = resolveZonedLocalTime(
          doc["date"] as string,
          doc["endTime"] as string,
          timezone,
        ).utc;
        set["startAt"] = computedStart;
        set["endAt"] = computedEnd;
      } catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        reasons.push(`Cannot recompute startAt/endAt: ${message}`);
      }
    } else {
      reasons.push("Missing startAt/endAt and their source fields are incomplete.");
    }
  }

  if (doc["feeMinorUnits"] === undefined) {
    const minor = minorUnitsFromFee(doc["fee"]);
    if (minor !== null) {
      set["feeMinorUnits"] = minor;
    } else {
      reasons.push("Missing feeMinorUnits and fee is absent/invalid.");
    }
  } else if (!Number.isInteger(doc["feeMinorUnits"])) {
    reasons.push("feeMinorUnits exists but is not an integer.");
  }

  if (currencyOf(doc["currency"]) === null) {
    reasons.push("Missing/invalid currency; cannot infer the original currency.");
  }

  if (stockStatusOf(doc["status"], ["AVAILABLE", "RESERVED", "BOOKED", "BLOCKED"]) === null) {
    reasons.push("Missing/invalid status; cannot infer the original slot status.");
  }

  const modes = doc["consultationModes"];
  if (!Array.isArray(modes) || modes.length === 0) {
    reasons.push("Missing/empty consultationModes; cannot infer supported modes.");
  } else if (modes.some((mode) => !CONSULTATION_MODES.includes(String(mode)))) {
    reasons.push("consultationModes contains unsupported values.");
  }

  const hasUpdate = Object.keys(set).length > 0;
  return {
    update: hasUpdate ? { id: idOf(doc), set } : null,
    issue: reasons.length > 0 ? { id: idOf(doc), kind: "Slot", reasons } : null,
  };
}

export interface AppointmentPlanResult {
  update: PlannedUpdate | null;
  issue: PlannedIssue | null;
}

/**
 * Plans a safe backfill for one raw legacy Appointment document. Values that
 * can be copied from the referenced Slot are treated as authoritative because
 * appointment writes always derive price/time data from the slot.
 */
export function planAppointmentBackfill(
  raw: RawDocument,
  slotById: Map<string, RawDocument>,
): AppointmentPlanResult {
  const doc = asRecord(raw);
  if (!doc) {
    return {
      update: null,
      issue: {
        id: "(not an object)",
        kind: "Appointment",
        reasons: ["Document is not an object."],
      },
    };
  }

  const reasons: string[] = [];
  const set: Record<string, unknown> = {};

  if (!isValidId(doc["_id"])) {
    reasons.push("Missing or invalid _id.");
  }
  if (!isValidId(doc["patientId"])) {
    reasons.push("Missing/invalid patientId.");
  }
  if (!isValidId(doc["operatorId"])) {
    reasons.push("Missing/invalid operatorId.");
  }

  const slotKey = typeof doc["slotId"] === "string" ? doc["slotId"] : String(doc["slotId"] ?? "");
  const slot = isValidId(slotKey) ? slotById.get(slotKey.toLowerCase()) : undefined;
  if (!slot) {
    reasons.push("Missing/invalid slotId or referenced Slot not found.");
  }

  let timezone = typeof doc["timezone"] === "string" ? doc["timezone"].trim() : "";
  if (!timezone && typeof slot?.["timezone"] === "string") {
    timezone = slot["timezone"].trim();
    if (timezone) {
      set["timezone"] = timezone;
    }
  }
  if (!timezone) {
    reasons.push("Missing timezone and no referenced Slot timezone to copy.");
  }

  const appointmentStart = toDate(doc["startAt"]);
  const appointmentEnd = toDate(doc["endAt"]);
  if (!appointmentStart || !appointmentEnd) {
    const slotStart = toDate(slot?.["startAt"]);
    const slotEnd = toDate(slot?.["endAt"]);
    if (slotStart && slotEnd) {
      set["startAt"] = slotStart;
      set["endAt"] = slotEnd;
    } else if (
      isValidDateString(doc["date"]) &&
      isValidTimeString(doc["startTime"]) &&
      isValidTimeString(doc["endTime"]) &&
      timezone
    ) {
      try {
        set["startAt"] = resolveZonedLocalTime(
          doc["date"] as string,
          doc["startTime"] as string,
          timezone,
        ).utc;
        set["endAt"] = resolveZonedLocalTime(
          doc["date"] as string,
          doc["endTime"] as string,
          timezone,
        ).utc;
      } catch (error) {
        const message = error instanceof Error ? error.message : "unknown error";
        reasons.push(`Cannot recompute startAt/endAt: ${message}`);
      }
    } else {
      reasons.push("Missing startAt/endAt and no reliable source to copy them from.");
    }
  }

  if (doc["feeMinorUnits"] === undefined || currencyOf(doc["currency"]) === null) {
    const rawSlotMinor = slot?.["feeMinorUnits"];
    const slotMinor =
      slot === undefined
        ? null
        : Number.isInteger(rawSlotMinor)
          ? (rawSlotMinor as number)
          : minorUnitsFromFee(slot["fee"]);
    if (doc["feeMinorUnits"] === undefined && slotMinor !== null) {
      set["feeMinorUnits"] = slotMinor;
    } else if (doc["feeMinorUnits"] === undefined) {
      reasons.push("Missing feeMinorUnits and no valid Slot fee to copy.");
    }

    const currency = currencyOf(doc["currency"]) ?? (slot ? currencyOf(slot["currency"]) : null);
    if (currencyOf(doc["currency"]) === null && currency !== null) {
      set["currency"] = currency;
    } else if (currencyOf(doc["currency"]) === null) {
      reasons.push("Missing/invalid currency and no valid Slot currency to copy.");
    }
  }

  if (doc["paymentStatus"] === undefined) {
    // No payment provider exists in this phase, so UNPAID is the only defensible
    // value for a legacy record. Still review manually if external payments were
    // ever recorded out of band.
    set["paymentStatus"] = "UNPAID";
  } else {
    const normalizedPayment = String(doc["paymentStatus"]).trim().toUpperCase();
    if (!PAYMENT_STATUSES.includes(normalizedPayment)) {
      reasons.push("Invalid paymentStatus value.");
    } else if (normalizedPayment !== doc["paymentStatus"]) {
      set["paymentStatus"] = normalizedPayment;
    }
  }

  const normalizedStatus = stockStatusOf(doc["status"], APPOINTMENT_STATUSES);
  if (normalizedStatus === null) {
    reasons.push("Missing/invalid status; cannot infer the appointment lifecycle state.");
  } else if (normalizedStatus !== doc["status"]) {
    set["status"] = normalizedStatus;
  }

  if (normalizedStatus === "PENDING_PAYMENT" && toDate(doc["reservationExpiresAt"]) === null) {
    reasons.push(
      "PENDING_PAYMENT appointment has no reservationExpiresAt; it will never auto-expire. Manual review required.",
    );
  }

  // Consultation modes are lowercase enum values; do not apply the uppercase
  // normalization used for status fields, or valid values look invalid and the
  // planner would rewrite them on every run.
  const consultationMode = typeof doc["consultationMode"] === "string" ? doc["consultationMode"].trim() : "";
  if (!CONSULTATION_MODES.includes(consultationMode)) {
    const slotModes = Array.isArray(slot?.["consultationModes"]) ? slot["consultationModes"] : [];
    const usableModes = slotModes.filter((mode) => CONSULTATION_MODES.includes(String(mode)));
    if (usableModes.length === 1) {
      set["consultationMode"] = String(usableModes[0]);
    } else {
      reasons.push("Missing/invalid consultationMode and it cannot be inferred from the Slot.");
    }
  }

  if (typeof doc["reservationToken"] !== "string" || doc["reservationToken"].length === 0) {
    reasons.push("Missing reservationToken; it cannot be fabricated. Manual review required.");
  }

  for (const field of ["patientName", "patientEmail", "patientPhone", "reason", "date", "startTime"]) {
    if (typeof doc[field] !== "string" || doc[field] === "") {
      reasons.push(`Missing required field "${field}".`);
    }
  }

  const hasUpdate = Object.keys(set).length > 0;
  return {
    update: hasUpdate ? { id: idOf(doc), set } : null,
    issue: reasons.length > 0 ? { id: idOf(doc), kind: "Appointment", reasons } : null,
  };
}

export function buildBackfillPlan(
  rawSlots: RawDocument[],
  rawAppointments: RawDocument[],
): BackfillPlan {
  const slotById = new Map<string, RawDocument>();
  for (const slot of rawSlots) {
    const key = slot["_id"];
    if (key !== undefined && key !== null) {
      slotById.set(String(key).toLowerCase(), slot);
    }
  }

  const slots: CollectionPlan = { scanned: rawSlots.length, updates: [], alreadyValid: 0, issues: [] };
  for (const raw of rawSlots) {
    const result = planSlotBackfill(raw);
    if (result.update) {
      slots.updates.push(result.update);
    } else if (!result.issue) {
      slots.alreadyValid += 1;
    }
    if (result.issue) {
      slots.issues.push(result.issue);
    }
  }

  const appointments: CollectionPlan = {
    scanned: rawAppointments.length,
    updates: [],
    alreadyValid: 0,
    issues: [],
  };
  for (const raw of rawAppointments) {
    const result = planAppointmentBackfill(raw, slotById);
    if (result.update) {
      appointments.updates.push(result.update);
    } else if (!result.issue) {
      appointments.alreadyValid += 1;
    }
    if (result.issue) {
      appointments.issues.push(result.issue);
    }
  }

  return { slots, appointments };
}

export interface IndexSpec {
  name?: string | undefined;
  key: Record<string, 1 | -1>;
  unique?: boolean | undefined;
  partialFilterExpression?: Record<string, unknown> | undefined;
}

export interface IndexAnalysis {
  conflict: boolean;
  messages: string[];
}

/**
 * Detects the legacy `slotId_1` (plain unique) vs. newer partial-unique index
 * conflict WITHOUT dropping or creating anything.
 */
export function analyzeAppointmentSlotIndexes(indexes: IndexSpec[]): IndexAnalysis {
  const slotIdIndexes = indexes.filter(
    (index) =>
      Object.keys(index.key).length === 1 &&
      index.key["slotId"] !== undefined &&
      index.unique === true,
  );

  const messages: string[] = [];
  const partial = slotIdIndexes.filter((index) => index.partialFilterExpression !== undefined);
  const plain = slotIdIndexes.filter((index) => index.partialFilterExpression === undefined);

  if (plain.length > 0) {
    messages.push(
      "Found a legacy plain unique index on {slotId:1}. It conflicts with the model's partial unique index (same key pattern, different options). Do NOT let the app silently rebuild it. After verifying there are no duplicate active appointments, drop the legacy index manually with approval, then let Mongoose create the partial index.",
    );
  }
  if (partial.length > 1) {
    messages.push("More than one partial unique index exists on {slotId:1}; investigate manually.");
  }
  if (slotIdIndexes.length === 0) {
    messages.push("No unique slotId index found; Mongoose will create the partial unique index on startup.");
  }

  return { conflict: plain.length > 0 || partial.length > 1, messages };
}

export function isDryRunPlanUnchanged(plan: BackfillPlan): boolean {
  return plan.slots.updates.length === 0 && plan.appointments.updates.length === 0;
}
