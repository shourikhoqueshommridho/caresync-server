import assert from "node:assert/strict";
import type { NextFunction, Request, Response } from "express";
import { test } from "node:test";
import { env } from "../src/config/env";
import { corsMiddleware, parseAllowedOrigins } from "../src/middlewares/cors";
import { AppError } from "../src/utils/appError";

interface ResState {
  headers: Record<string, string>;
  statusCode: number;
  ended: boolean;
}

function makeReq(origin: string | undefined, method: string): Request {
  return {
    headers: origin === undefined ? {} : { origin },
    method,
  } as unknown as Request;
}

function invoke(req: Request): { state: ResState; error: unknown; nextCalls: number; ended: boolean } {
  const state: ResState = { headers: {}, statusCode: 200, ended: false };
  let error: unknown;
  let nextCalls = 0;
  const res = {
    setHeader(name: string, value: string): void {
      state.headers[name.toLowerCase()] = value;
    },
    status(code: number): unknown {
      state.statusCode = code;
      return res;
    },
    end(): void {
      state.ended = true;
    },
  } as unknown as Response;
  const next = ((err?: unknown) => {
    if (err !== undefined) {
      error = err;
    } else {
      nextCalls += 1;
    }
  }) as NextFunction;

  corsMiddleware(req, res, next);
  return { state, error, nextCalls, ended: state.ended };
}

const configuredOrigin = (env.clientUrl.split(",")[0] ?? "").trim().replace(/\/+$/, "");

test("configured origin is allowed for normal requests", () => {
  const result = invoke(makeReq(configuredOrigin, "GET"));
  assert.equal(result.nextCalls, 1);
  assert.equal(result.error, undefined);
  assert.equal(result.state.headers["access-control-allow-origin"], configuredOrigin);
  assert.equal(result.state.headers["access-control-allow-credentials"], "true");
  assert.equal(result.state.headers["vary"], "Origin");
});

test("trailing slash on an allowed origin is normalized", () => {
  const result = invoke(makeReq(`${configuredOrigin}/`, "POST"));
  assert.equal(result.nextCalls, 1);
  assert.equal(result.error, undefined);
});

test("allowed preflight is short-circuited with 204", () => {
  const result = invoke(makeReq(configuredOrigin, "OPTIONS"));
  assert.equal(result.nextCalls, 0);
  assert.equal(result.error, undefined);
  assert.equal(result.state.statusCode, 204);
  assert.equal(result.ended, true);
});

test("disallowed origins are rejected for every method, not just OPTIONS", () => {
  for (const method of ["GET", "POST", "OPTIONS"]) {
    const result = invoke(makeReq("https://evil.example.com", method));
    assert.equal(result.nextCalls, 0, `${method} must not continue`);
    assert.ok(result.error instanceof AppError, `${method} must produce AppError`);
    assert.equal((result.error as AppError).code, "CORS_ORIGIN_FORBIDDEN");
    assert.equal((result.error as AppError).statusCode, 403);
    assert.equal(result.state.headers["access-control-allow-origin"], undefined);
  }
});

test("requests without an Origin header are unaffected", () => {
  const result = invoke(makeReq(undefined, "GET"));
  assert.equal(result.nextCalls, 1);
  assert.equal(result.error, undefined);
  assert.equal(result.state.headers["access-control-allow-origin"], undefined);
});

test("parseAllowedOrigins supports multiple origins and strips wildcards", () => {
  const allowed = parseAllowedOrigins(
    "https://app.example.com/, https://admin.example.com, *, https://*.example.com",
  );
  assert.deepEqual(allowed, [
    "https://app.example.com",
    "https://admin.example.com",
  ]);
});
