import assert from "node:assert/strict";
import { test } from "node:test";
import { AppError } from "../src/utils/appError";
import {
  isValidIanaTimezone,
  resolveZonedLocalTime,
  zonedDateTimeToUtc,
} from "../src/utils/timezone";

function assertFailsWithCode(action: () => unknown, code: string): void {
  try {
    action();
    assert.fail(`Expected an AppError with code ${code}`);
  } catch (error) {
    assert.ok(error instanceof AppError, `Expected AppError, got ${String(error)}`);
    assert.equal(error.code, code);
  }
}

test("normal local time resolves to the expected UTC instant", () => {
  assert.equal(
    zonedDateTimeToUtc("2026-06-15", "09:30", "Asia/Dhaka").toISOString(),
    "2026-06-15T03:30:00.000Z",
  );
  assert.equal(
    zonedDateTimeToUtc("2026-01-15", "09:30", "Asia/Dhaka").toISOString(),
    "2026-01-15T03:30:00.000Z",
  );
  assert.equal(
    zonedDateTimeToUtc("2026-06-15", "10:30", "UTC").toISOString(),
    "2026-06-15T10:30:00.000Z",
  );
});

test("nonexistent spring-forward time is rejected", () => {
  assertFailsWithCode(
    () => zonedDateTimeToUtc("2026-03-08", "02:30", "America/New_York"),
    "INVALID_LOCAL_TIME",
  );
  assertFailsWithCode(
    () => zonedDateTimeToUtc("2026-03-29", "02:30", "Europe/Berlin"),
    "INVALID_LOCAL_TIME",
  );
});

test("ambiguous fall-back time is rejected, not resolved to an arbitrary offset", () => {
  assertFailsWithCode(
    () => zonedDateTimeToUtc("2026-11-01", "01:30", "America/New_York"),
    "AMBIGUOUS_LOCAL_TIME",
  );
  assertFailsWithCode(
    () => zonedDateTimeToUtc("2026-10-25", "02:30", "Europe/Berlin"),
    "AMBIGUOUS_LOCAL_TIME",
  );
  // 30-minute DST shift zones must be detected too.
  assertFailsWithCode(
    () => zonedDateTimeToUtc("2026-04-05", "01:45", "Australia/Lord_Howe"),
    "AMBIGUOUS_LOCAL_TIME",
  );

  // Times outside the ambiguous hour remain unambiguous.
  assert.equal(
    zonedDateTimeToUtc("2026-11-01", "03:30", "America/New_York").toISOString(),
    "2026-11-01T08:30:00.000Z",
  );
  assert.equal(resolveZonedLocalTime("2026-11-01", "03:30", "America/New_York").ambiguous, false);
});

test("IANA timezone validation is preserved for valid and invalid values", () => {
  assert.equal(isValidIanaTimezone("Asia/Dhaka"), true);
  assert.equal(isValidIanaTimezone("America/New_York"), true);
  assert.equal(isValidIanaTimezone("UTC"), true);
  assert.equal(isValidIanaTimezone(""), false);
  assert.equal(isValidIanaTimezone("   "), false);
  assert.equal(isValidIanaTimezone("Not/AZone"), false);
  assert.equal(isValidIanaTimezone("GMT+6"), false);

  assertFailsWithCode(() => zonedDateTimeToUtc("2026-06-15", "10:30", "Not/AZone"), "VALIDATION_ERROR");
  assertFailsWithCode(() => zonedDateTimeToUtc("2026-06-15", "10:30", "  "), "VALIDATION_ERROR");
});
