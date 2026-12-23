import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Types } from "mongoose";
import { Payment, type PaymentDocument } from "../src/models/Payment";
import {
  PENDING_SESSION_TTL_MS,
  getPendingSessionCreatedAtMs,
  isPendingSessionFresh,
  resolveReusableSslcommerzSession,
} from "../src/services/paymentService";
import { validateSslcommerzRedirectUrl } from "../src/utils/sslcommerz";

const SANDBOX_HOST = "sandbox.sslcommerz.com";
const LIVE_HOST = "securepay.sslcommerz.com";
const SANDBOX_GATEWAY_URL = ["https://", SANDBOX_HOST, "/EasyCheckOut/test-session-123"].join("");
const LIVE_GATEWAY_URL = ["https://", LIVE_HOST, "/EasyCheckOut/live-session"].join("");
const NOW_MS = Date.parse("2026-12-23T08:00:00.000Z");

function buildPaymentDoc(overrides: Partial<Record<string, unknown>> = {}): PaymentDocument {
  const createdAt = (overrides["createdAt"] as Date | undefined) ?? new Date(NOW_MS - 60_000);
  const updatedAt = (overrides["updatedAt"] as Date | undefined) ?? new Date(NOW_MS - 5_000);
  return {
    _id: new Types.ObjectId("66f000000000000000000001"),
    appointmentId: new Types.ObjectId("66f000000000000000000002"),
    patientId: new Types.ObjectId("66f000000000000000000003"),
    operatorId: new Types.ObjectId("66f000000000000000000004"),
    amountMinorUnits: 50_000,
    currency: "BDT",
    provider: "sslcommerz",
    providerReference: "CS-00000001-TEST-ABCD",
    status: "PENDING",
    reconciliationStatus: "NONE",
    idempotencyKey: "sslcz:test-key-0001",
    metadata: {
      gatewayUrl: SANDBOX_GATEWAY_URL,
      sessionCreatedAt: new Date(NOW_MS - 60_000).toISOString(),
    },
    createdAt,
    updatedAt,
    ...overrides,
  } as unknown as PaymentDocument;
}

describe("sslcommerzSessionReuse", () => {
  it("uses a 5-minute TTL for reusable PENDING sessions", () => {
    assert.equal(PENDING_SESSION_TTL_MS, 5 * 60 * 1000);
  });

  it("reuses a fresh PENDING session within the TTL", async () => {
    const paymentDoc = buildPaymentDoc({
      metadata: {
        gatewayUrl: SANDBOX_GATEWAY_URL,
        sessionCreatedAt: new Date(NOW_MS - 4 * 60 * 1000).toISOString(),
      },
    });

    const result = await resolveReusableSslcommerzSession(
      paymentDoc,
      false,
      validateSslcommerzRedirectUrl,
      { amountMinorUnits: 50_000, currency: "BDT" },
      NOW_MS,
    );

    assert.ok(result);
    assert.equal(result.gatewayUrl, SANDBOX_GATEWAY_URL);
    assert.equal(result.tranId, "CS-00000001-TEST-ABCD");
    assert.equal(result.payment.status, "PENDING");
  });

  it("falls back to immutable createdAt for legacy PENDING records without sessionCreatedAt", async () => {
    const legacyFresh = buildPaymentDoc({
      createdAt: new Date(NOW_MS - 2 * 60 * 1000),
      updatedAt: new Date(NOW_MS - 1_000),
      metadata: { gatewayUrl: SANDBOX_GATEWAY_URL },
    });
    const freshResult = await resolveReusableSslcommerzSession(
      legacyFresh,
      false,
      validateSslcommerzRedirectUrl,
      { amountMinorUnits: 50_000, currency: "BDT" },
      NOW_MS,
    );
    assert.ok(freshResult);

    const legacyExpired = buildPaymentDoc({
      createdAt: new Date(NOW_MS - PENDING_SESSION_TTL_MS - 1_000),
      updatedAt: new Date(NOW_MS - 1_000), // Recent updatedAt must NOT extend lifetime
      metadata: { gatewayUrl: SANDBOX_GATEWAY_URL },
    });
    const expiredResult = await resolveReusableSslcommerzSession(
      legacyExpired,
      false,
      validateSslcommerzRedirectUrl,
      { amountMinorUnits: 50_000, currency: "BDT" },
      NOW_MS,
    );
    assert.equal(expiredResult, null);
  });

  it("rejects expired PENDING sessions even when updatedAt is recent", async () => {
    const expiredDoc = buildPaymentDoc({
      metadata: {
        gatewayUrl: SANDBOX_GATEWAY_URL,
        sessionCreatedAt: new Date(NOW_MS - PENDING_SESSION_TTL_MS).toISOString(),
      },
      updatedAt: new Date(NOW_MS - 1_000),
    });

    assert.equal(isPendingSessionFresh(expiredDoc, NOW_MS), false);

    const result = await resolveReusableSslcommerzSession(
      expiredDoc,
      false,
      validateSslcommerzRedirectUrl,
      { amountMinorUnits: 50_000, currency: "BDT" },
      NOW_MS,
    );
    assert.equal(result, null);
  });

  it("treats unparseable or future sessionCreatedAt timestamps as non-reusable", () => {
    const malformed = buildPaymentDoc({
      metadata: { gatewayUrl: SANDBOX_GATEWAY_URL, sessionCreatedAt: "not-a-date" },
    });
    assert.equal(getPendingSessionCreatedAtMs(malformed), null);
    assert.equal(isPendingSessionFresh(malformed, NOW_MS), false);

    const future = buildPaymentDoc({
      metadata: {
        gatewayUrl: SANDBOX_GATEWAY_URL,
        sessionCreatedAt: new Date(NOW_MS + 60_000).toISOString(),
      },
    });
    assert.equal(isPendingSessionFresh(future, NOW_MS), false);
  });

  it("rejects reuse on amount mismatch, non-positive amount, or currency mismatch", async () => {
    const wrongAmount = buildPaymentDoc({ amountMinorUnits: 40_000 });
    assert.equal(
      await resolveReusableSslcommerzSession(
        wrongAmount,
        false,
        validateSslcommerzRedirectUrl,
        { amountMinorUnits: 50_000, currency: "BDT" },
        NOW_MS,
      ),
      null,
    );

    const zeroAmount = buildPaymentDoc({ amountMinorUnits: 0 });
    assert.equal(
      await resolveReusableSslcommerzSession(
        zeroAmount,
        false,
        validateSslcommerzRedirectUrl,
        { amountMinorUnits: 0, currency: "BDT" },
        NOW_MS,
      ),
      null,
    );

    const wrongCurrency = buildPaymentDoc({ currency: "USD" });
    assert.equal(
      await resolveReusableSslcommerzSession(
        wrongCurrency,
        false,
        validateSslcommerzRedirectUrl,
        { amountMinorUnits: 50_000, currency: "BDT" },
        NOW_MS,
      ),
      null,
    );
  });

  it("rejects reuse when gatewayUrl host does not match environment", async () => {
    const liveUrlDoc = buildPaymentDoc({
      metadata: {
        gatewayUrl: LIVE_GATEWAY_URL,
        sessionCreatedAt: new Date(NOW_MS - 30_000).toISOString(),
      },
    });

    assert.equal(
      await resolveReusableSslcommerzSession(
        liveUrlDoc,
        false,
        validateSslcommerzRedirectUrl,
        { amountMinorUnits: 50_000, currency: "BDT" },
        NOW_MS,
      ),
      null,
    );
  });

  it("preserves partial unique indexes preventing duplicate active and PAID payments", () => {
    const indexes = Payment.schema.indexes();

    const activeAttemptIndex = indexes.find(
      ([fields, options]) =>
        fields["appointmentId"] === 1 &&
        fields["provider"] === 1 &&
        options?.unique === true,
    );
    assert.ok(activeAttemptIndex, "Expected unique partial index on { appointmentId, provider }");
    assert.deepEqual(activeAttemptIndex[1]?.partialFilterExpression, {
      status: { $in: ["INITIATED", "PENDING"] },
    });

    const paidIndex = indexes.find(
      ([fields, options]) =>
        fields["appointmentId"] === 1 &&
        Object.keys(fields).length === 1 &&
        options?.unique === true,
    );
    assert.ok(paidIndex, "Expected unique partial index on { appointmentId } for PAID status");
    assert.deepEqual(paidIndex[1]?.partialFilterExpression, { status: "PAID" });
  });

  it("never reuses FAILED, CANCELLED, or INITIATED records", async () => {
    for (const status of ["FAILED", "CANCELLED", "INITIATED"] as const) {
      const doc = buildPaymentDoc({ status });
      const result = await resolveReusableSslcommerzSession(
        doc,
        false,
        validateSslcommerzRedirectUrl,
        { amountMinorUnits: 50_000, currency: "BDT" },
        NOW_MS,
      );
      assert.equal(result, null, `Expected status ${status} not to be reused`);
    }
  });
});
