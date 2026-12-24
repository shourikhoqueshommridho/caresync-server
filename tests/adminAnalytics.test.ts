import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  normalizeAppointmentStatusRows,
  normalizePaymentStatusRows,
  normalizeUserAnalyticsRows,
  parseAnalyticsDateRange,
} from "../src/services/adminAnalyticsService";
import { AppError } from "../src/utils/appError";

describe("admin analytics date-range parsing", () => {
  it("returns empty range when no dates are provided", () => {
    const range = parseAnalyticsDateRange({});
    assert.equal(range.from, undefined);
    assert.equal(range.to, undefined);
  });

  it("parses YYYY-MM-DD bounds to full UTC day boundaries", () => {
    const range = parseAnalyticsDateRange({
      from: "2026-12-01",
      to: "2026-12-25",
    });
    assert.equal(range.from?.toISOString(), "2026-12-01T00:00:00.000Z");
    assert.equal(range.to?.toISOString(), "2026-12-25T23:59:59.999Z");
  });

  it("rejects invalid date strings with 400 VALIDATION_ERROR", () => {
    assert.throws(
      () => parseAnalyticsDateRange({ from: "not-a-date" }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, "VALIDATION_ERROR");
        return true;
      },
    );
  });

  it("rejects reversed ranges where from > to with 400 VALIDATION_ERROR", () => {
    assert.throws(
      () => parseAnalyticsDateRange({ from: "2026-12-25", to: "2026-12-01" }),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, "VALIDATION_ERROR");
        return true;
      },
    );
  });
});

describe("admin analytics normalization", () => {
  it("aggregates user, patient, admin, and operator approval counts accurately", () => {
    const stats = normalizeUserAnalyticsRows([
      { role: "PATIENT", count: 12 },
      { role: "ADMIN", count: 2 },
      { role: "OPERATOR", approvalStatus: "APPROVED", count: 4 },
      { role: "OPERATOR", approvalStatus: "PENDING", count: 3 },
      { role: "OPERATOR", approvalStatus: "REJECTED", count: 1 },
    ]);

    assert.deepEqual(stats, {
      totalUsers: 22,
      totalPatients: 12,
      totalOperators: 8,
      totalAdmins: 2,
      pendingOperators: 3,
      approvedOperators: 4,
      rejectedOperators: 1,
    });
  });

  it("normalizes appointment status counts including empty datasets", () => {
    const empty = normalizeAppointmentStatusRows([]);
    assert.equal(empty.totalAppointments, 0);
    assert.equal(empty.confirmed, 0);
    assert.equal(empty.completed, 0);
    assert.equal(empty.cancelled, 0);

    const stats = normalizeAppointmentStatusRows([
      { status: "CONFIRMED", count: 5 },
      { status: "COMPLETED", count: 7 },
      { status: "CANCELLED", count: 2 },
      { status: "PENDING_PAYMENT", count: 1 },
    ]);

    assert.equal(stats.totalAppointments, 15);
    assert.equal(stats.confirmed, 5);
    assert.equal(stats.completed, 7);
    assert.equal(stats.cancelled, 2);
    assert.equal(stats.pendingPayment, 1);
  });

  it("preserves separate currencies in payment status distribution", () => {
    const rows = normalizePaymentStatusRows([
      { status: "PAID", currency: "BDT", count: 3, totalMinorUnits: 300_000 },
      { status: "PAID", currency: "USD", count: 1, totalMinorUnits: 5_000 },
      { status: "PENDING", currency: "BDT", count: 2, totalMinorUnits: 100_000 },
      { status: "FAILED", currency: "BDT", count: 1, totalMinorUnits: 50_000 },
    ]);

    const paid = rows.find((r) => r.status === "PAID");
    assert.equal(paid?.count, 4);
    assert.equal(paid?.totalByCurrency.length, 2);
    assert.equal(paid?.totalByCurrency[0]?.currency, "BDT");
    assert.equal(paid?.totalByCurrency[1]?.currency, "USD");

    const pending = rows.find((r) => r.status === "PENDING");
    assert.equal(pending?.count, 2);

    const failed = rows.find((r) => r.status === "FAILED");
    assert.equal(failed?.count, 1);

    const refunded = rows.find((r) => r.status === "REFUNDED");
    assert.equal(refunded?.count, 0);
  });
});
