import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { test } from "node:test";
import { parseOptionalCronSecret } from "../src/config/env";
import {
  createReservationCleanupCronHandler,
  verifyCronBearerToken,
} from "../src/routes/cronRoutes";
import type { CleanupResult } from "../src/services/reservationCleanupService";

interface ResponseState {
  statusCode: number;
  payload: unknown;
}

function makeReq(authorization?: string): Request {
  return {
    headers: authorization !== undefined ? { authorization } : {},
  } as unknown as Request;
}

function makeRes(): { response: Response; state: ResponseState } {
  const state: ResponseState = {
    statusCode: 200,
    payload: undefined,
  };
  const response = {
    status(code: number): unknown {
      state.statusCode = code;
      return response;
    },
    json(payload: unknown): unknown {
      state.payload = payload;
      return response;
    },
  } as unknown as Response;
  return { response, state };
}

async function invokeCron(
  handler: ReturnType<typeof createReservationCleanupCronHandler>,
  req: Request,
): Promise<ResponseState> {
  const { response, state } = makeRes();
  const result: unknown = handler(req, response, () => {
    // cron handler terminates response directly
  });
  if (result instanceof Promise) {
    await result;
  }
  return state;
}

const VALID_TEST_SECRET = "a".repeat(32);

test("missing CRON_SECRET fails closed with 503 and never invokes cleanup", async () => {
  let cleanupCalls = 0;
  const handler = createReservationCleanupCronHandler({
    getCronSecret: () => undefined,
    runCleanup: async () => {
      cleanupCalls += 1;
      return { expiredAppointments: 1, releasedOrphanedSlots: 1 };
    },
  });

  const state = await invokeCron(handler, makeReq(`Bearer ${VALID_TEST_SECRET}`));
  assert.equal(state.statusCode, 503);
  assert.equal(cleanupCalls, 0);
  assert.deepEqual(state.payload, {
    success: false,
    message: "Scheduled cleanup is not configured.",
    error: { code: "CRON_NOT_CONFIGURED" },
  });
});

test("missing, malformed, wrong, different-length, and equal-length invalid tokens return 401 without running cleanup", async () => {
  let cleanupCalls = 0;
  const handler = createReservationCleanupCronHandler({
    getCronSecret: () => VALID_TEST_SECRET,
    runCleanup: async () => {
      cleanupCalls += 1;
      return { expiredAppointments: 1, releasedOrphanedSlots: 1 };
    },
  });

  const badHeaders: (string | undefined)[] = [
    undefined,
    "",
    "Bearer",
    "Bearer ",
    `Basic ${VALID_TEST_SECRET}`,
    `bearer ${VALID_TEST_SECRET}`,
    `Bearer ${VALID_TEST_SECRET} extra`,
    "Bearer short-token",
    `Bearer ${VALID_TEST_SECRET}x`,
    `Bearer ${"b".repeat(VALID_TEST_SECRET.length)}`,
    `Bearer ${VALID_TEST_SECRET.slice(0, -1)}b`,
  ];

  for (const header of badHeaders) {
    const state = await invokeCron(handler, makeReq(header));
    assert.equal(state.statusCode, 401, `Expected 401 for header: ${String(header)}`);
    assert.deepEqual(state.payload, {
      success: false,
      message: "Unauthorized.",
      error: { code: "UNAUTHORIZED" },
    });
  }

  assert.equal(cleanupCalls, 0);
});

test("valid Bearer token invokes cleanup once and returns only safe aggregate counts", async () => {
  let cleanupCalls = 0;
  const expectedCounts: CleanupResult = {
    expiredAppointments: 4,
    releasedOrphanedSlots: 2,
  };
  const handler = createReservationCleanupCronHandler({
    getCronSecret: () => VALID_TEST_SECRET,
    runCleanup: async () => {
      cleanupCalls += 1;
      return expectedCounts;
    },
  });

  const state = await invokeCron(handler, makeReq(`Bearer ${VALID_TEST_SECRET}`));
  assert.equal(state.statusCode, 200);
  assert.equal(cleanupCalls, 1);
  assert.deepEqual(state.payload, {
    success: true,
    data: {
      expiredAppointments: 4,
      releasedOrphanedSlots: 2,
    },
  });
});

test("cleanup failure returns safe 500 without leaking internal error details", async () => {
  const handler = createReservationCleanupCronHandler({
    getCronSecret: () => VALID_TEST_SECRET,
    runCleanup: async () => {
      throw new Error("mongodb+srv://secret_user:secret_pass@cluster/internal");
    },
  });

  const originalError = console.error;
  const logged: string[] = [];
  console.error = (...args: unknown[]) => {
    logged.push(args.map(String).join(" "));
  };
  try {
    const state = await invokeCron(handler, makeReq(`Bearer ${VALID_TEST_SECRET}`));
    assert.equal(state.statusCode, 500);
    assert.deepEqual(state.payload, {
      success: false,
      message: "Reservation cleanup failed.",
      error: { code: "CLEANUP_FAILED" },
    });
    const combinedLogs = logged.join("\n");
    assert.ok(!combinedLogs.includes("secret_user"));
    assert.ok(!combinedLogs.includes("secret_pass"));
    assert.ok(!combinedLogs.includes("mongodb+srv://"));
  } finally {
    console.error = originalError;
  }
});

test("verifyCronBearerToken and parseOptionalCronSecret enforce length and format rules", () => {
  assert.equal(verifyCronBearerToken(`Bearer ${VALID_TEST_SECRET}`, VALID_TEST_SECRET), true);
  assert.equal(verifyCronBearerToken(`Bearer ${"c".repeat(32)}`, VALID_TEST_SECRET), false);
  assert.equal(verifyCronBearerToken(undefined, VALID_TEST_SECRET), false);

  assert.equal(parseOptionalCronSecret(undefined), undefined);
  assert.equal(parseOptionalCronSecret("   "), undefined);
  assert.throws(() => parseOptionalCronSecret("too-short-secret"));
  assert.equal(parseOptionalCronSecret(VALID_TEST_SECRET), VALID_TEST_SECRET);
});
