import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NextFunction, Request, Response } from "express";
import { createRateLimiter } from "../src/middlewares/rateLimiter";
import { createContactMessage } from "../src/services/contactService";
import { AppError } from "../src/utils/appError";
import { validateContactSubmission } from "../src/utils/contactValidator";

const VALID_PAYLOAD = {
  fullName: "  Amina Rahman  ",
  email: "  Amina@Example.COM  ",
  subject: "  Appointment help  ",
  message: "  I need assistance checking my upcoming appointment slot.  ",
};

describe("validateContactSubmission", () => {
  it("accepts a valid submission, trims fields, lowercases email, and defaults category", () => {
    const parsed = validateContactSubmission(VALID_PAYLOAD);
    assert.deepEqual(parsed, {
      fullName: "Amina Rahman",
      email: "amina@example.com",
      subject: "Appointment help",
      message: "I need assistance checking my upcoming appointment slot.",
      category: "GENERAL_INQUIRY",
    });
  });

  it("accepts supported category aliases and normalizes them", () => {
    assert.equal(
      validateContactSubmission({ ...VALID_PAYLOAD, category: "appointment" }).category,
      "APPOINTMENT_SUPPORT",
    );
    assert.equal(
      validateContactSubmission({ ...VALID_PAYLOAD, category: "Payment Issues" }).category,
      "PAYMENT_ISSUES",
    );
    assert.equal(
      validateContactSubmission({ ...VALID_PAYLOAD, category: "TECHNICAL_SUPPORT" }).category,
      "TECHNICAL_SUPPORT",
    );
    assert.equal(
      validateContactSubmission({ ...VALID_PAYLOAD, category: "general" }).category,
      "GENERAL_INQUIRY",
    );
  });

  it("rejects missing required fields", () => {
    for (const field of ["fullName", "email", "subject", "message"] as const) {
      const payload: Record<string, unknown> = { ...VALID_PAYLOAD };
      delete payload[field];
      assert.throws(
        () => validateContactSubmission(payload),
        (error: unknown) =>
          error instanceof AppError &&
          error.statusCode === 400 &&
          error.code === "VALIDATION_ERROR",
      );
    }
  });

  it("rejects invalid email formats", () => {
    for (const badEmail of ["not-an-email", "missing@domain", "@example.com"]) {
      assert.throws(
        () => validateContactSubmission({ ...VALID_PAYLOAD, email: badEmail }),
        (error: unknown) =>
          error instanceof AppError &&
          error.statusCode === 400 &&
          error.code === "VALIDATION_ERROR",
      );
    }
  });

  it("rejects too-short and too-long message lengths", () => {
    for (const badMessage of ["Too short", "x".repeat(2001)]) {
      assert.throws(
        () => validateContactSubmission({ ...VALID_PAYLOAD, message: badMessage }),
        (error: unknown) =>
          error instanceof AppError &&
          error.statusCode === 400 &&
          error.code === "VALIDATION_ERROR",
      );
    }
  });

  it("rejects unknown or unexpected fields", () => {
    assert.throws(
      () => validateContactSubmission({ ...VALID_PAYLOAD, status: "RESOLVED" }),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 400 &&
        error.code === "VALIDATION_ERROR",
    );
  });

  it("rejects invalid category values", () => {
    assert.throws(
      () => validateContactSubmission({ ...VALID_PAYLOAD, category: "BILLING_HACK" }),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 400 &&
        error.code === "VALIDATION_ERROR",
    );
  });
});

describe("createContactMessage persistence service", () => {
  it("returns safe response payload on successful persistence", async () => {
    const input = validateContactSubmission({ ...VALID_PAYLOAD, category: "payment" });
    const createdAt = new Date("2026-12-24T03:00:00.000Z");

    const result = await createContactMessage(input, async (savedInput) => {
      assert.equal(savedInput.category, "PAYMENT_ISSUES");
      assert.equal(savedInput.email, "amina@example.com");
      return {
        _id: "676a2b3c4d5e6f7a8b9c0d1e",
        category: savedInput.category,
        status: "NEW",
        createdAt,
      };
    });

    assert.deepEqual(result, {
      id: "676a2b3c4d5e6f7a8b9c0d1e",
      category: "PAYMENT_ISSUES",
      status: "NEW",
      createdAt: "2026-12-24T03:00:00.000Z",
    });
  });

  it("maps database failures to a safe 500 AppError without leaking internals", async () => {
    const input = validateContactSubmission(VALID_PAYLOAD);

    await assert.rejects(
      () =>
        createContactMessage(input, async () => {
          throw new Error("E11000 internal mongo stack secret");
        }),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 500 &&
        error.code === "CONTACT_PERSISTENCE_FAILED" &&
        !error.message.includes("E11000") &&
        !error.message.includes("secret"),
    );
  });
});

describe("contact rate limiter", () => {
  it("blocks requests exceeding the configured submission limit with 429", () => {
    let now = 1_000;
    const limiter = createRateLimiter(
      {
        keyPrefix: "contact:submit",
        windowMs: 15 * 60 * 1000,
        max: 5,
        message: "Too many contact submissions. Please wait a while and try again.",
      },
      { clock: () => now, nodeEnv: "test", redisConfigured: false },
    );

    const state: {
      statusCode: number;
      headers: Record<string, string>;
      payload: unknown;
    } = {
      statusCode: 200,
      headers: {},
      payload: undefined,
    };

    const req = { ip: "127.0.0.1", socket: { remoteAddress: "127.0.0.1" }, headers: {} } as unknown as Request;
    const res = {
      setHeader(name: string, value: string): void {
        state.headers[name.toLowerCase()] = value;
      },
      status(code: number): unknown {
        state.statusCode = code;
        return res;
      },
      json(payload: unknown): unknown {
        state.payload = payload;
        return res;
      },
    } as unknown as Response;

    let nextCalls = 0;
    const next: NextFunction = () => {
      nextCalls += 1;
    };

    for (let i = 0; i < 6; i += 1) {
      limiter(req, res, next);
    }

    assert.equal(nextCalls, 5);
    assert.equal(state.statusCode, 429);
    assert.ok(Number(state.headers["retry-after"]) >= 1);
    assert.deepEqual(state.payload, {
      success: false,
      message: "Too many contact submissions. Please wait a while and try again.",
      error: { code: "RATE_LIMITED" },
    });

    now += 15 * 60 * 1000;
    limiter(req, res, next);
    assert.equal(nextCalls, 6);
  });
});
