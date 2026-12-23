import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { NextFunction, Request, Response } from "express";
import { requireAdmin } from "../src/middlewares/authMiddleware";
import { validateAdminPaymentListQuery } from "../src/utils/adminPaymentValidator";
import { AppError } from "../src/utils/appError";

describe("validateAdminPaymentListQuery", () => {
  it("applies default pagination when query is empty", () => {
    assert.deepEqual(validateAdminPaymentListQuery({}), { page: 1, limit: 10 });
  });

  it("parses valid status, currency, search, and pagination filters", () => {
    assert.deepEqual(
      validateAdminPaymentListQuery({
        page: "2",
        limit: "25",
        search: "CS-1234",
        status: "paid",
        currency: "bdt",
      }),
      {
        page: 2,
        limit: 25,
        search: "CS-1234",
        status: "PAID",
        currency: "BDT",
      },
    );
  });

  it("rejects invalid status values", () => {
    assert.throws(
      () => validateAdminPaymentListQuery({ status: "APPROVED" }),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 400 &&
        error.code === "VALIDATION_ERROR",
    );
  });

  it("accepts all supported currency values", () => {
    for (const currency of ["USD", "BDT", "EUR", "GBP"] as const) {
      assert.deepEqual(validateAdminPaymentListQuery({ currency: currency.toLowerCase() }), {
        page: 1,
        limit: 10,
        currency,
      });
    }
  });

  it("rejects invalid currency values", () => {
    for (const invalidCurrency of ["JPY", "INR", "INVALID"]) {
      assert.throws(
        () => validateAdminPaymentListQuery({ currency: invalidCurrency }),
        (error: unknown) =>
          error instanceof AppError &&
          error.statusCode === 400 &&
          error.code === "VALIDATION_ERROR",
      );
    }
  });

  it("rejects out-of-range search length", () => {
    assert.throws(
      () => validateAdminPaymentListQuery({ search: "a".repeat(101) }),
      (error: unknown) =>
        error instanceof AppError &&
        error.statusCode === 400 &&
        error.code === "VALIDATION_ERROR",
    );
  });
});

describe("requireAdmin authorization guard", () => {
  function runGuard(role?: "PATIENT" | "OPERATOR" | "ADMIN"): {
    nextCalls: number;
    error: unknown;
  } {
    const req = (
      role ? { user: { id: "u1", email: "user@example.com", role } } : {}
    ) as unknown as Request;
    const res = {} as unknown as Response;
    let nextCalls = 0;
    let error: unknown;
    const next: NextFunction = (err?: unknown) => {
      if (err !== undefined) {
        error = err;
      } else {
        nextCalls += 1;
      }
    };
    requireAdmin(req, res, next);
    return { nextCalls, error };
  }

  it("rejects unauthenticated requests with 401", () => {
    const result = runGuard(undefined);
    assert.equal(result.nextCalls, 0);
    assert.ok(result.error instanceof AppError);
    assert.equal((result.error as AppError).statusCode, 401);
  });

  it("rejects PATIENT and OPERATOR roles with 403", () => {
    for (const role of ["PATIENT", "OPERATOR"] as const) {
      const result = runGuard(role);
      assert.equal(result.nextCalls, 0);
      assert.ok(result.error instanceof AppError);
      assert.equal((result.error as AppError).statusCode, 403);
      assert.equal((result.error as AppError).code, "FORBIDDEN");
    }
  });

  it("allows ADMIN role through", () => {
    const result = runGuard("ADMIN");
    assert.equal(result.nextCalls, 1);
    assert.equal(result.error, undefined);
  });
});
