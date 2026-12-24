import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Types } from "mongoose";
import {
  assertPaymentReceiptEligible,
  buildReceiptFeeBreakdown,
  buildReceiptNumber,
  getPatientPaymentReceipt,
} from "../src/services/paymentService";
import { AppError } from "../src/utils/appError";

describe("payment receipt eligibility", () => {
  it("allows the owning patient when status is PAID", () => {
    const patientId = new Types.ObjectId();
    assert.doesNotThrow(() => {
      assertPaymentReceiptEligible(
        { patientId, status: "PAID" },
        patientId.toString(),
      );
    });
  });

  it("rejects requests from a different patient with 403 FORBIDDEN", () => {
    const ownerId = new Types.ObjectId();
    const otherPatientId = new Types.ObjectId();

    assert.throws(
      () => {
        assertPaymentReceiptEligible(
          { patientId: ownerId, status: "PAID" },
          otherPatientId.toString(),
        );
      },
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 403);
        assert.equal(err.code, "FORBIDDEN");
        return true;
      },
    );
  });

  for (const status of ["INITIATED", "PENDING", "FAILED", "CANCELLED", "REFUNDED"] as const) {
    it(`rejects receipt generation for ${status} payments with 409 RECEIPT_NOT_AVAILABLE`, () => {
      const patientId = new Types.ObjectId();
      assert.throws(
        () => {
          assertPaymentReceiptEligible(
            { patientId, status },
            patientId.toString(),
          );
        },
        (err: unknown) => {
          assert.ok(err instanceof AppError);
          assert.equal(err.statusCode, 409);
          assert.equal(err.code, "RECEIPT_NOT_AVAILABLE");
          return true;
        },
      );
    });
  }

  it("rejects malformed payment IDs with 400 INVALID_PAYMENT_ID", async () => {
    const patientId = new Types.ObjectId().toString();
    await assert.rejects(
      () => getPatientPaymentReceipt(patientId, "not-a-valid-id"),
      (err: unknown) => {
        assert.ok(err instanceof AppError);
        assert.equal(err.statusCode, 400);
        assert.equal(err.code, "INVALID_PAYMENT_ID");
        return true;
      },
    );
  });
});

describe("payment receipt fee breakdown", () => {
  it("breaks down video-only consultation accurately", () => {
    const lines = buildReceiptFeeBreakdown(50_000, ["video"]);
    assert.deepEqual(lines, [
      { label: "Video Consultation Fee", amountMinorUnits: 50_000, amount: 500 },
    ]);
  });

  it("breaks down in-person-only consultation accurately", () => {
    const lines = buildReceiptFeeBreakdown(100_000, ["in-person"]);
    assert.deepEqual(lines, [
      { label: "In-Person Consultation Fee", amountMinorUnits: 100_000, amount: 1000 },
    ]);
  });

  it("breaks down combined video and in-person consultations accurately", () => {
    const lines = buildReceiptFeeBreakdown(150_000, ["video", "in-person", "video"]);
    assert.deepEqual(lines, [
      { label: "Video Consultation Fee", amountMinorUnits: 50_000, amount: 500 },
      { label: "In-Person Consultation Fee", amountMinorUnits: 100_000, amount: 1000 },
    ]);
  });

  it("falls back to single authoritative line when mode sum does not match payment amount", () => {
    const lines = buildReceiptFeeBreakdown(80_000, ["in-person"]);
    assert.deepEqual(lines, [
      { label: "Consultation Fee", amountMinorUnits: 80_000, amount: 800 },
    ]);
  });

  it("falls back to single authoritative line when consultation modes are empty", () => {
    const lines = buildReceiptFeeBreakdown(75_000, []);
    assert.deepEqual(lines, [
      { label: "Consultation Fee", amountMinorUnits: 75_000, amount: 750 },
    ]);
  });
});

describe("payment receipt number formatting", () => {
  it("formats deterministic sanitized receipt numbers", () => {
    const num = buildReceiptNumber("507f1f77bcf86cd799439011", "cs_tran-abc1234567");
    assert.equal(num, "CS-RCPT-ABC1234567");
  });
});
