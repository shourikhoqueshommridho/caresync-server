import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Appointment } from "../src/models/Appointment";
import { Slot } from "../src/models/Slot";
import { AppError } from "../src/utils/appError";
import { validateCreateSlotInput } from "../src/utils/bookingValidator";
import {
  assertSslcommerzCurrency,
  minorUnitsToMajorAmount,
} from "../src/utils/sslcommerz";

function futureIsoDate(daysAhead: number): string {
  const date = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

describe("sslcommerzCurrencyFlow", () => {
  it("defaults Slot and Appointment schema currencies to BDT", () => {
    const slotCurrencyPath = Slot.schema.path("currency") as { options?: { default?: string } };
    const appointmentCurrencyPath = Appointment.schema.path("currency") as {
      options?: { default?: string };
    };
    assert.equal(slotCurrencyPath.options?.default, "BDT");
    assert.equal(appointmentCurrencyPath.options?.default, "BDT");
  });

  it("defaults new slot validation to BDT and preserves integer minor units", () => {
    const validated = validateCreateSlotInput({
      date: futureIsoDate(2),
      startTime: "10:00",
      endTime: "10:30",
      timezone: "Asia/Dhaka",
      consultationModes: ["video"],
      fee: 500,
    });

    assert.equal(validated.currency, "BDT");
    assert.equal(validated.fee, 500);
    assert.equal(validated.feeMinorUnits, 50_000);
    assert.equal(Number.isSafeInteger(validated.feeMinorUnits), true);
  });

  it("rejects creating new non-BDT slots through validateCreateSlotInput", () => {
    for (const currency of ["USD", "EUR", "GBP"] as const) {
      assert.throws(
        () =>
          validateCreateSlotInput({
            date: futureIsoDate(2),
            startTime: "11:00",
            endTime: "11:30",
            timezone: "Asia/Dhaka",
            consultationModes: ["video"],
            fee: 500,
            currency,
          }),
        (error: unknown) =>
          error instanceof AppError &&
          error.statusCode === 400 &&
          error.code === "UNSUPPORTED_CURRENCY" &&
          error.message.includes("BDT"),
      );
    }
  });

  it("allows explicit BDT when creating a new slot", () => {
    const validated = validateCreateSlotInput({
      date: futureIsoDate(2),
      startTime: "12:00",
      endTime: "12:30",
      timezone: "Asia/Dhaka",
      consultationModes: ["in-person"],
      fee: 750,
      currency: "bdt",
    });

    assert.equal(validated.currency, "BDT");
    assert.equal(validated.feeMinorUnits, 75_000);
  });

  it("enforces BDT currency for SSLCommerz checkout without silently reinterpreting USD", () => {
    assert.equal(assertSslcommerzCurrency("BDT"), "BDT");
    assert.equal(assertSslcommerzCurrency(" bdt "), "BDT");

    assert.throws(
      () => assertSslcommerzCurrency("USD"),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 400 &&
        error.code === "UNSUPPORTED_PAYMENT_CURRENCY" &&
        error.message.includes('received "USD"'),
    );
  });

  it("converts positive integer BDT minor units safely and rejects non-positive or non-integer amounts", () => {
    assert.equal(minorUnitsToMajorAmount(1), "0.01");
    assert.equal(minorUnitsToMajorAmount(500), "5.00");
    assert.equal(minorUnitsToMajorAmount(50_000), "500.00");
    assert.equal(minorUnitsToMajorAmount(50_000_000), "500000.00");

    assert.throws(
      () => minorUnitsToMajorAmount(0),
      (error: unknown) => error instanceof AppError && error.code === "INVALID_PAYMENT_AMOUNT",
    );
    assert.throws(
      () => minorUnitsToMajorAmount(-100),
      (error: unknown) => error instanceof AppError && error.code === "INVALID_PAYMENT_AMOUNT",
    );
    assert.throws(
      () => minorUnitsToMajorAmount(12.5),
      (error: unknown) => error instanceof AppError && error.code === "INVALID_PAYMENT_AMOUNT",
    );
  });
});
