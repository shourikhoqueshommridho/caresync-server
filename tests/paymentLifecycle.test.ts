import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canMarkPaymentFailed,
  canMarkPaymentPaid,
  doesVerifiedEvidenceMatchPayment,
  isAppointmentEligibleForPaymentConfirmation,
  isIdempotentPaidReplay,
  isMongoTransactionUnsupportedError,
} from "../src/utils/paymentLifecycle";

describe("paymentLifecycle", () => {
  it("allows marking INITIATED or PENDING payments as PAID", () => {
    assert.equal(canMarkPaymentPaid("INITIATED"), true);
    assert.equal(canMarkPaymentPaid("PENDING"), true);
  });

  it("rejects marking terminal or already-paid statuses as PAID", () => {
    assert.equal(canMarkPaymentPaid("PAID"), false);
    assert.equal(canMarkPaymentPaid("FAILED"), false);
    assert.equal(canMarkPaymentPaid("CANCELLED"), false);
    assert.equal(canMarkPaymentPaid("REFUNDED"), false);
  });

  it("never allows downgrading PAID or REFUNDED payments to FAILED", () => {
    assert.equal(canMarkPaymentFailed("PAID"), false);
    assert.equal(canMarkPaymentFailed("REFUNDED"), false);
    assert.equal(canMarkPaymentFailed("INITIATED"), true);
    assert.equal(canMarkPaymentFailed("PENDING"), true);
  });

  it("detects idempotent replays for the same providerEventId only", () => {
    assert.equal(isIdempotentPaidReplay("PAID", "evt_123", "evt_123"), true);
    assert.equal(isIdempotentPaidReplay("PAID", "evt_123", "evt_456"), false);
    assert.equal(isIdempotentPaidReplay("PENDING", "evt_123", "evt_123"), false);
    assert.equal(isIdempotentPaidReplay("PAID", undefined, "evt_123"), false);
  });

  it("validates exact amount and currency against the persisted Payment record", () => {
    const expected = { amountMinorUnits: 5000, currency: "USD" as const };

    assert.deepEqual(
      doesVerifiedEvidenceMatchPayment(expected, { amountMinorUnits: 5000, currency: "USD" }),
      { match: true },
    );

    const underpaid = doesVerifiedEvidenceMatchPayment(expected, {
      amountMinorUnits: 4999,
      currency: "USD",
    });
    assert.equal(underpaid.match, false);
    assert.equal(underpaid.code, "PAYMENT_AMOUNT_MISMATCH");

    const overpaid = doesVerifiedEvidenceMatchPayment(expected, {
      amountMinorUnits: 5001,
      currency: "USD",
    });
    assert.equal(overpaid.match, false);
    assert.equal(overpaid.code, "PAYMENT_AMOUNT_MISMATCH");

    const floatAmount = doesVerifiedEvidenceMatchPayment(expected, {
      amountMinorUnits: 5000.5,
      currency: "USD",
    });
    assert.equal(floatAmount.match, false);
    assert.equal(floatAmount.code, "PAYMENT_AMOUNT_MISMATCH");

    const negativeAmount = doesVerifiedEvidenceMatchPayment(expected, {
      amountMinorUnits: -5000,
      currency: "USD",
    });
    assert.equal(negativeAmount.match, false);
    assert.equal(negativeAmount.code, "PAYMENT_AMOUNT_MISMATCH");

    const wrongCurrency = doesVerifiedEvidenceMatchPayment(expected, {
      amountMinorUnits: 5000,
      currency: "BDT",
    });
    assert.equal(wrongCurrency.match, false);
    assert.equal(wrongCurrency.code, "PAYMENT_CURRENCY_MISMATCH");
  });

  it("marks only PENDING_PAYMENT/(UNPAID|FAILED) appointments eligible for confirmation", () => {
    assert.equal(isAppointmentEligibleForPaymentConfirmation("PENDING_PAYMENT", "UNPAID"), true);
    assert.equal(isAppointmentEligibleForPaymentConfirmation("PENDING_PAYMENT", "FAILED"), true);

    assert.equal(isAppointmentEligibleForPaymentConfirmation("PENDING_PAYMENT", "PENDING"), false);
    assert.equal(isAppointmentEligibleForPaymentConfirmation("PENDING_PAYMENT", "PAID"), false);
    assert.equal(isAppointmentEligibleForPaymentConfirmation("PENDING_PAYMENT", "REFUNDED"), false);
    assert.equal(isAppointmentEligibleForPaymentConfirmation("CONFIRMED", "PAID"), false);
    assert.equal(isAppointmentEligibleForPaymentConfirmation("IN_PROGRESS", "PAID"), false);
    assert.equal(isAppointmentEligibleForPaymentConfirmation("COMPLETED", "PAID"), false);
    assert.equal(isAppointmentEligibleForPaymentConfirmation("CANCELLED", "UNPAID"), false);
    assert.equal(isAppointmentEligibleForPaymentConfirmation("EXPIRED", "UNPAID"), false);
  });

  it("detects standalone MongoDB transaction-unsupported errors accurately", () => {
    assert.equal(isMongoTransactionUnsupportedError({ code: 20 }), true);
    assert.equal(
      isMongoTransactionUnsupportedError({
        message: "Transaction numbers are only allowed on a replica set member or mongos",
      }),
      true,
    );
    assert.equal(
      isMongoTransactionUnsupportedError({ code: 11000, message: "E11000 duplicate key error" }),
      false,
    );
    assert.equal(isMongoTransactionUnsupportedError(null), false);
  });
});
