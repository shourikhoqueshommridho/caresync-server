import { AppError } from "./appError";

const TIME_ZONE_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

export function isValidIanaTimezone(timezone: string): boolean {
  if (timezone.trim().length === 0) {
    return false;
  }
  try {
    Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function assertValidIanaTimezone(timezone: string): string {
  const trimmed = timezone.trim();
  if (!isValidIanaTimezone(trimmed)) {
    throw new AppError(
      `Invalid IANA timezone "${timezone}". Use values such as "Asia/Dhaka", "UTC", or "America/New_York".`,
      400,
      "VALIDATION_ERROR",
    );
  }
  return trimmed;
}

function getFormatter(timezone: string): Intl.DateTimeFormat {
  const cached = TIME_ZONE_FORMATTER_CACHE.get(timezone);
  if (cached) {
    return cached;
  }
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  TIME_ZONE_FORMATTER_CACHE.set(timezone, formatter);
  return formatter;
}

interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getLocalParts(utcDate: Date, timezone: string): LocalDateParts {
  const parts = getFormatter(timezone).formatToParts(utcDate);
  const map: Record<string, number> = {};

  for (const part of parts) {
    if (
      part.type === "year" ||
      part.type === "month" ||
      part.type === "day" ||
      part.type === "hour" ||
      part.type === "minute" ||
      part.type === "second"
    ) {
      map[part.type] = Number.parseInt(part.value, 10);
    }
  }

  const rawHour = map["hour"] ?? 0;
  return {
    year: map["year"] ?? 0,
    month: map["month"] ?? 0,
    day: map["day"] ?? 0,
    hour: rawHour === 24 ? 0 : rawHour,
    minute: map["minute"] ?? 0,
    second: map["second"] ?? 0,
  };
}

function getTimezoneOffsetMs(utcDate: Date, timezone: string): number {
  const local = getLocalParts(utcDate, timezone);
  const localAsUtc = Date.UTC(
    local.year,
    local.month - 1,
    local.day,
    local.hour,
    local.minute,
    local.second,
  );
  return localAsUtc - utcDate.getTime();
}

export interface ZonedLocalTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export interface ZonedResolution {
  utc: Date;
  ambiguous: boolean;
}

/**
 * Samples every distinct UTC offset that is in effect near the requested local
 * wall-clock time. Sampling on both sides of the nominal instant is what lets us
 * see two different offsets during a fall-back transition instead of silently
 * picking whichever offset happens to be produced by the first guess.
 */
function collectNearbyOffsets(nominalUtcMs: number, timezone: string): number[] {
  const offsets = new Set<number>();
  const stepMs = 60 * 60 * 1000;
  const rangeMs = 36 * stepMs;

  for (let deltaMs = -rangeMs; deltaMs <= rangeMs; deltaMs += stepMs) {
    offsets.add(getTimezoneOffsetMs(new Date(nominalUtcMs + deltaMs), timezone));
  }

  return [...offsets];
}

function partsMatchLocalTime(parts: LocalDateParts, target: ZonedLocalTime): boolean {
  return (
    parts.year === target.year &&
    parts.month === target.month &&
    parts.day === target.day &&
    parts.hour === target.hour &&
    parts.minute === target.minute
  );
}

/**
 * Resolves a local wall-clock time in an IANA timezone to an exact UTC instant.
 *
 * Three outcomes are possible:
 *  - exactly one candidate instant: unambiguous, returned normally;
 *  - zero candidates: the local time does not exist (spring-forward gap);
 *  - two or more candidates: the local time is ambiguous (fall-back overlap).
 *
 * Ambiguous times are rejected rather than resolved to an arbitrary offset. The
 * booking API has no disambiguation field (e.g. an explicit offset or "earlier"/
 * "later" marker), so choosing one automatically would silently book the wrong
 * instant for half of the affected requests.
 */
export function resolveZonedLocalTime(
  dateString: string,
  timeString: string,
  timezone: string,
): ZonedResolution {
  const validTimezone = assertValidIanaTimezone(timezone);
  const dateParts = dateString.split("-").map((part) => Number.parseInt(part, 10));
  const timeParts = timeString.split(":").map((part) => Number.parseInt(part, 10));

  const target: ZonedLocalTime = {
    year: dateParts[0] ?? 0,
    month: dateParts[1] ?? 0,
    day: dateParts[2] ?? 0,
    hour: timeParts[0] ?? 0,
    minute: timeParts[1] ?? 0,
  };

  const nominalUtcMs = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
    0,
  );

  const candidates = new Set<number>();
  for (const offsetMs of collectNearbyOffsets(nominalUtcMs, validTimezone)) {
    const candidateMs = nominalUtcMs - offsetMs;
    if (partsMatchLocalTime(getLocalParts(new Date(candidateMs), validTimezone), target)) {
      candidates.add(candidateMs);
    }
  }

  if (candidates.size === 0) {
    throw new AppError(
      `The time ${dateString} ${timeString} does not exist in timezone "${validTimezone}" (likely due to daylight saving time).`,
      400,
      "INVALID_LOCAL_TIME",
    );
  }

  if (candidates.size > 1) {
    throw new AppError(
      `The time ${dateString} ${timeString} is ambiguous in timezone "${validTimezone}" because it occurs more than once due to a daylight saving time change. Provide an unambiguous local time.`,
      400,
      "AMBIGUOUS_LOCAL_TIME",
    );
  }

  const resolvedMs = [...candidates][0];
  if (resolvedMs === undefined) {
    // Defensive: the size checks above make this unreachable.
    throw new AppError("Unable to resolve local time.", 400, "INVALID_LOCAL_TIME");
  }

  return { utc: new Date(resolvedMs), ambiguous: false };
}

/**
 * Converts a local calendar date ("YYYY-MM-DD") and time ("HH:mm") in a specific
 * IANA timezone into an exact UTC Date. Nonexistent (spring-forward) and
 * ambiguous (fall-back) local times are both rejected.
 */
export function zonedDateTimeToUtc(
  dateString: string,
  timeString: string,
  timezone: string,
): Date {
  return resolveZonedLocalTime(dateString, timeString, timezone).utc;
}
