import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { test } from "node:test";
import {
  createRateLimiter,
  getClientIp,
  getEmailKeyFragment,
} from "../src/middlewares/rateLimiter";

interface ResponseState {
  statusCode: number;
  headers: Record<string, string>;
  payload: unknown;
  ended: boolean;
}

function makeReq(ip: string, body?: unknown): Request {
  return {
    ip,
    socket: { remoteAddress: ip },
    body,
  } as unknown as Request;
}

function makeRes(): { response: Response; state: ResponseState } {
  const state: ResponseState = {
    statusCode: 200,
    headers: {},
    payload: undefined,
    ended: false,
  };
  const response = {
    setHeader(name: string, value: string): void {
      state.headers[name.toLowerCase()] = value;
    },
    status(code: number): unknown {
      state.statusCode = code;
      return response;
    },
    json(payload: unknown): unknown {
      state.payload = payload;
      return response;
    },
    end(): unknown {
      state.ended = true;
      return response;
    },
  } as unknown as Response;
  return { response, state };
}

function invoke(handler: ReturnType<typeof createRateLimiter>, req: Request): {
  state: ResponseState;
  nextCalls: number;
} {
  const { response, state } = makeRes();
  let nextCalls = 0;
  handler(req, response, () => {
    nextCalls += 1;
  });
  return { state, nextCalls };
}

test("authentication rate limit blocks requests over the configured maximum", () => {
  let now = 1_000;
  const handler = createRateLimiter(
    { keyPrefix: "auth:login", windowMs: 10_000, max: 3 },
    { clock: () => now },
  );

  assert.equal(invoke(handler, makeReq("10.0.0.1")).nextCalls, 1);
  assert.equal(invoke(handler, makeReq("10.0.0.1")).nextCalls, 1);
  assert.equal(invoke(handler, makeReq("10.0.0.1")).nextCalls, 1);

  const blocked = invoke(handler, makeReq("10.0.0.1"));
  assert.equal(blocked.nextCalls, 0);
  assert.equal(blocked.state.statusCode, 429);
  assert.equal(blocked.state.headers["retry-after"], "9");
  const payload = blocked.state.payload as { error?: { code?: string } };
  assert.equal(payload.error?.code, "RATE_LIMITED");
});

test("rate limit resets after the window elapses and keys are isolated", () => {
  let now = 1_000;
  const handler = createRateLimiter(
    { keyPrefix: "auth:register", windowMs: 1_000, max: 2 },
    { clock: () => now },
  );

  assert.equal(invoke(handler, makeReq("10.0.0.1")).nextCalls, 1);
  assert.equal(invoke(handler, makeReq("10.0.0.1")).nextCalls, 1);
  assert.equal(invoke(handler, makeReq("10.0.0.1")).state.statusCode, 429);

  // A different client has its own bucket.
  assert.equal(invoke(handler, makeReq("10.0.0.2")).nextCalls, 1);

  now = 2_001;
  assert.equal(invoke(handler, makeReq("10.0.0.1")).nextCalls, 1);
});

test("login limiter keys on email so rotating IPs cannot bypass the limit", () => {
  let now = 5_000;
  const limiter = createRateLimiter(
    {
      keyPrefix: "auth:login",
      windowMs: 10_000,
      max: 2,
      keyFromRequest: getEmailKeyFragment,
    },
    { clock: () => now },
  );

  assert.equal(
    invoke(limiter, makeReq("1.1.1.1", { email: " User@Example.com " })).nextCalls,
    1,
  );
  assert.equal(
    invoke(limiter, makeReq("2.2.2.2", { email: "user@example.com" })).nextCalls,
    1,
  );
  assert.equal(
    invoke(limiter, makeReq("3.3.3.3", { email: "USER@EXAMPLE.COM" })).state.statusCode,
    429,
  );
  // A different account is not affected.
  assert.equal(
    invoke(limiter, makeReq("1.1.1.1", { email: "other@example.com" })).nextCalls,
    1,
  );
});

test("getClientIp prefers proxy-resolved req.ip and falls back to socket address", () => {
  const proxiedReq = {
    ip: "203.0.113.42",
    socket: { remoteAddress: "10.0.0.5" },
  } as unknown as Request;
  assert.equal(getClientIp(proxiedReq), "203.0.113.42");

  const directReq = {
    ip: undefined,
    socket: { remoteAddress: "127.0.0.1" },
  } as unknown as Request;
  assert.equal(getClientIp(directReq), "127.0.0.1");
});
