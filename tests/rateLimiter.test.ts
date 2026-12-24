import assert from "node:assert/strict";
import type { Request, Response } from "express";
import { test } from "node:test";
import { parseUpstashRedisConfig } from "../src/config/env";
import {
  createRateLimiter,
  createUpstashRedisStore,
  getClientIp,
  getEmailKeyFragment,
  hashKeyFragment,
  type DistributedRateLimitStore,
  type RateLimitIncrementResult,
} from "../src/middlewares/rateLimiter";

interface ResponseState {
  statusCode: number;
  headers: Record<string, string>;
  payload: unknown;
  ended: boolean;
}

interface MockRedisEntry {
  count: number;
  expiresAt: number;
}

function createMockDistributedStore(clock: () => number): {
  store: DistributedRateLimitStore;
  recordedKeys: string[];
  entries: Map<string, MockRedisEntry>;
} {
  const entries = new Map<string, MockRedisEntry>();
  const recordedKeys: string[] = [];

  const store: DistributedRateLimitStore = {
    async increment(
      key: string,
      windowMs: number,
    ): Promise<RateLimitIncrementResult> {
      recordedKeys.push(key);
      // Simulate async network hop before atomic update (matches Redis single-threaded EVAL).
      await Promise.resolve();
      const now = clock();
      const existing = entries.get(key);
      if (!existing || existing.expiresAt <= now) {
        const entry: MockRedisEntry = { count: 1, expiresAt: now + windowMs };
        entries.set(key, entry);
        return { count: 1, ttlMs: windowMs };
      }

      existing.count += 1;
      return {
        count: existing.count,
        ttlMs: Math.max(0, existing.expiresAt - now),
      };
    },
  };

  return { store, recordedKeys, entries };
}

function makeReq(
  ip: string,
  body?: unknown,
  userId?: string,
): Request {
  return {
    ip,
    socket: { remoteAddress: ip },
    body,
    ...(userId !== undefined ? { user: { id: userId } } : {}),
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
    headersSent: false,
    writableEnded: false,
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

function invoke(
  handler: ReturnType<typeof createRateLimiter>,
  req: Request,
): {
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

async function invokeAsync(
  handler: ReturnType<typeof createRateLimiter>,
  req: Request,
): Promise<{
  state: ResponseState;
  nextCalls: number;
}> {
  const { response, state } = makeRes();
  let nextCalls = 0;
  const result: unknown = handler(req, response, () => {
    nextCalls += 1;
  });
  if (result instanceof Promise) {
    await result;
  }
  return { state, nextCalls };
}

test("authentication rate limit blocks requests over the configured maximum", () => {
  let now = 1_000;
  const handler = createRateLimiter(
    { keyPrefix: "auth:login", windowMs: 10_000, max: 3 },
    { clock: () => now, nodeEnv: "test", redisConfigured: false },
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
    { clock: () => now, nodeEnv: "test", redisConfigured: false },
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
    { clock: () => now, nodeEnv: "test", redisConfigured: false },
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

test("distributed store allows below limit, blocks over limit, and resets after expiry", async () => {
  let now = 10_000;
  const mock = createMockDistributedStore(() => now);
  const limiter = createRateLimiter(
    {
      keyPrefix: "ai-health-assistant",
      windowMs: 5_000,
      max: 2,
      message: "Too many AI assistant requests. Please wait a moment and try again.",
    },
    { clock: () => now, distributedStore: mock.store, nodeEnv: "production" },
  );

  assert.equal((await invokeAsync(limiter, makeReq("198.51.100.1"))).nextCalls, 1);
  assert.equal((await invokeAsync(limiter, makeReq("198.51.100.1"))).nextCalls, 1);

  const blocked = await invokeAsync(limiter, makeReq("198.51.100.1"));
  assert.equal(blocked.nextCalls, 0);
  assert.equal(blocked.state.statusCode, 429);
  assert.equal(blocked.state.headers["retry-after"], "5");
  assert.deepEqual(blocked.state.payload, {
    success: false,
    message: "Too many AI assistant requests. Please wait a moment and try again.",
    error: { code: "RATE_LIMITED" },
  });

  now = 15_001;
  assert.equal((await invokeAsync(limiter, makeReq("198.51.100.1"))).nextCalls, 1);
});

test("multiple middleware instances share the same distributed counter", async () => {
  const now = 20_000;
  const shared = createMockDistributedStore(() => now);

  const instanceA = createRateLimiter(
    { keyPrefix: "contact:submit", windowMs: 15 * 60 * 1000, max: 3 },
    { clock: () => now, distributedStore: shared.store, nodeEnv: "production" },
  );
  const instanceB = createRateLimiter(
    { keyPrefix: "contact:submit", windowMs: 15 * 60 * 1000, max: 3 },
    { clock: () => now, distributedStore: shared.store, nodeEnv: "production" },
  );

  assert.equal((await invokeAsync(instanceA, makeReq("203.0.113.10"))).nextCalls, 1);
  assert.equal((await invokeAsync(instanceB, makeReq("203.0.113.10"))).nextCalls, 1);
  assert.equal((await invokeAsync(instanceA, makeReq("203.0.113.10"))).nextCalls, 1);

  const blocked = await invokeAsync(instanceB, makeReq("203.0.113.10"));
  assert.equal(blocked.nextCalls, 0);
  assert.equal(blocked.state.statusCode, 429);
});

test("concurrent requests against distributed store cannot bypass the limit", async () => {
  const now = 30_000;
  const shared = createMockDistributedStore(() => now);

  const limiter = createRateLimiter(
    { keyPrefix: "auth:register", windowMs: 60_000, max: 3 },
    { clock: () => now, distributedStore: shared.store, nodeEnv: "production" },
  );

  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      invokeAsync(limiter, makeReq("192.0.2.55")),
    ),
  );

  const allowed = results.filter((r) => r.nextCalls === 1).length;
  const blocked = results.filter((r) => r.state.statusCode === 429).length;
  assert.equal(allowed, 3);
  assert.equal(blocked, 7);
});

test("distributed keys isolate IPs and authenticated admin users without storing raw PII", async () => {
  const now = 40_000;
  const shared = createMockDistributedStore(() => now);

  const adminLimiter = createRateLimiter(
    {
      keyPrefix: "admin-doctor-verification-write",
      windowMs: 15 * 60 * 1000,
      max: 1,
      keyFromRequest: (req) => `${getClientIp(req)}:${req.user?.id ?? "-"}`,
    },
    { clock: () => now, distributedStore: shared.store, nodeEnv: "production" },
  );

  // Same IP, two different admins must be isolated.
  assert.equal(
    (await invokeAsync(adminLimiter, makeReq("10.0.0.1", undefined, "admin-alpha"))).nextCalls,
    1,
  );
  assert.equal(
    (await invokeAsync(adminLimiter, makeReq("10.0.0.1", undefined, "admin-beta"))).nextCalls,
    1,
  );
  assert.equal(
    (await invokeAsync(adminLimiter, makeReq("10.0.0.1", undefined, "admin-alpha"))).state
      .statusCode,
    429,
  );

  // Same admin, different IP is isolated as well.
  assert.equal(
    (await invokeAsync(adminLimiter, makeReq("10.0.0.2", undefined, "admin-alpha"))).nextCalls,
    1,
  );

  // Login limiter hashes email in Redis keys.
  const loginLimiter = createRateLimiter(
    {
      keyPrefix: "auth:login",
      windowMs: 60_000,
      max: 5,
      keyFromRequest: getEmailKeyFragment,
    },
    { clock: () => now, distributedStore: shared.store, nodeEnv: "production" },
  );
  await invokeAsync(loginLimiter, makeReq("198.51.100.77", { email: "sensitive@example.com" }));

  for (const key of shared.recordedKeys) {
    assert.ok(!key.includes("10.0.0.1"), "Redis key must not contain raw IP");
    assert.ok(!key.includes("admin-alpha"), "Redis key must not contain raw admin user ID");
    assert.ok(!key.includes("sensitive@example.com"), "Redis key must not contain raw email");
  }
  const emailHash = hashKeyFragment("sensitive@example.com");
  assert.ok(shared.recordedKeys.some((k) => k.endsWith(`:${emailHash}`)));
});

test("Redis errors in production fail closed with 503 RATE_LIMIT_UNAVAILABLE", async () => {
  const failingStore: DistributedRateLimitStore = {
    async increment(): Promise<RateLimitIncrementResult> {
      throw new Error("Connection reset by peer");
    },
  };

  const limiter = createRateLimiter(
    { keyPrefix: "auth:login", windowMs: 60_000, max: 10 },
    { distributedStore: failingStore, nodeEnv: "production" },
  );

  const originalError = console.error;
  const logged: string[] = [];
  console.error = (...args: unknown[]) => {
    logged.push(args.map(String).join(" "));
  };
  try {
    const res = await invokeAsync(limiter, makeReq("203.0.113.99"));
    assert.equal(res.nextCalls, 0);
    assert.equal(res.state.statusCode, 503);
    assert.equal(res.state.headers["retry-after"], "30");
    assert.deepEqual(res.state.payload, {
      success: false,
      message: "Rate limiting service is temporarily unavailable. Please try again shortly.",
      error: { code: "RATE_LIMIT_UNAVAILABLE" },
    });
    assert.ok(logged.length >= 1);
  } finally {
    console.error = originalError;
  }
});

test("production never silently falls back to in-memory when Redis is unconfigured", async () => {
  const limiter = createRateLimiter(
    { keyPrefix: "auth:refresh", windowMs: 60_000, max: 60 },
    { nodeEnv: "production", redisConfigured: false },
  );

  const originalError = console.error;
  console.error = () => {
    // suppress expected test log
  };
  try {
    const res = await invokeAsync(limiter, makeReq("203.0.113.100"));
    assert.equal(res.nextCalls, 0);
    assert.equal(res.state.statusCode, 503);
    assert.equal(res.state.headers["retry-after"], "30");
    const payload = res.state.payload as { error?: { code?: string } };
    assert.equal(payload.error?.code, "RATE_LIMIT_UNAVAILABLE");
  } finally {
    console.error = originalError;
  }
});

test("development mode works without Redis", () => {
  const limiter = createRateLimiter(
    { keyPrefix: "contact:submit", windowMs: 60_000, max: 2 },
    { nodeEnv: "development", redisConfigured: false },
  );

  assert.equal(invoke(limiter, makeReq("127.0.0.1")).nextCalls, 1);
  assert.equal(invoke(limiter, makeReq("127.0.0.1")).nextCalls, 1);
  assert.equal(invoke(limiter, makeReq("127.0.0.1")).state.statusCode, 429);
});

test("createUpstashRedisStore sends atomic EVAL request with Bearer auth and parses result", async () => {
  const captured: { url: string; auth: string; body: unknown }[] = [];
  const mockHost = "mock-redis.local";
  const mockEndpoint = `https://${mockHost}`;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers = init?.headers as Record<string, string> | undefined;
    captured.push({
      url,
      auth: headers?.["Authorization"] ?? "",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    });
    return new Response(JSON.stringify({ result: [2, 4500] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const store = createUpstashRedisStore({
    url: `${mockEndpoint}/`,
    token: "mock-token-value",
    fetchImpl: mockFetch,
  });

  const result = await store.increment("caresync:rl:test:1000:abc", 5_000);
  assert.deepEqual(result, { count: 2, ttlMs: 4500 });
  assert.equal(captured.length, 1);
  assert.equal(captured[0]?.url, mockEndpoint);
  assert.equal(captured[0]?.auth, "Bearer mock-token-value");
  const cmd = captured[0]?.body as string[];
  assert.equal(cmd[0], "EVAL");
  assert.equal(cmd[2], "1");
  assert.equal(cmd[3], "caresync:rl:test:1000:abc");
  assert.equal(cmd[4], "5000");
});

test("parseUpstashRedisConfig validates partial, protocol, and credential rules", () => {
  const sampleHost = "redis.local";
  const validHttps = `https://${sampleHost}`;
  const insecureHttp = `http://${sampleHost}`;
  const embeddedCreds = `https://user:pass@${sampleHost}`;

  assert.deepEqual(parseUpstashRedisConfig(undefined, undefined, "production"), {});
  assert.throws(() =>
    parseUpstashRedisConfig(validHttps, undefined, "production"),
  );
  assert.throws(() =>
    parseUpstashRedisConfig(undefined, "some-token", "production"),
  );
  assert.throws(() =>
    parseUpstashRedisConfig(insecureHttp, "some-token", "production"),
  );
  assert.throws(() =>
    parseUpstashRedisConfig(embeddedCreds, "some-token", "production"),
  );

  const valid = parseUpstashRedisConfig(
    `${validHttps}/`,
    "some-token",
    "production",
  );
  assert.equal(valid.upstashRedisRestUrl, validHttps);
  assert.equal(valid.upstashRedisRestToken, "some-token");
});

test("createUpstashRedisStore accepts digit-only string counter and TTL values", async () => {
  const mockEndpoint = `https://${"mock-redis.local"}`;
  const mockFetch: typeof fetch = async () =>
    new Response(JSON.stringify({ result: ["3", "2500"] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  const store = createUpstashRedisStore({
    url: mockEndpoint,
    token: "mock-token-value",
    fetchImpl: mockFetch,
  });

  const result = await store.increment("caresync:rl:test:1000:str", 5_000);
  assert.deepEqual(result, { count: 3, ttlMs: 2500 });
});

test("createUpstashRedisStore rejects malformed responses, invalid counts, and invalid TTLs", async () => {
  const mockEndpoint = `https://${"mock-redis.local"}`;
  const invalidPayloads: unknown[] = [
    null,
    "not-an-object",
    { error: "ERR script error" },
    { result: "not-an-array" },
    { result: [1] },
    { result: [0, 1000] },
    { result: [-1, 1000] },
    { result: [1.5, 1000] },
    { result: ["abc", 1000] },
    { result: [null, 1000] },
    { result: [true, 1000] },
    { result: [1, null] },
    { result: [1, ""] },
    { result: [1, false] },
    { result: [1, {}] },
    { result: [1, -1] },
    { result: [1, 1.5] },
    { result: [1, "12ms"] },
    { result: [1, "NaN"] },
    { result: [1, "Infinity"] },
    { result: [1, Number.NaN] },
    { result: [1, Number.POSITIVE_INFINITY] },
  ];

  for (const payload of invalidPayloads) {
    const store = createUpstashRedisStore({
      url: mockEndpoint,
      token: "mock-token-value",
      fetchImpl: async () =>
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    });

    await assert.rejects(
      () => store.increment("caresync:rl:test:1000:bad", 5_000),
      `Expected rejection for payload: ${JSON.stringify(payload)}`,
    );
  }

  // Non-JSON response body
  const malformedJsonStore = createUpstashRedisStore({
    url: mockEndpoint,
    token: "mock-token-value",
    fetchImpl: async () =>
      new Response("not valid json{{{", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  });
  await assert.rejects(() =>
    malformedJsonStore.increment("caresync:rl:test:1000:json", 5_000),
  );

  // Middleware must fail closed with 503 RATE_LIMIT_UNAVAILABLE on malformed TTL.
  const badTtlStore = createUpstashRedisStore({
    url: mockEndpoint,
    token: "mock-token-value",
    fetchImpl: async () =>
      new Response(JSON.stringify({ result: [1, null] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  });
  const limiter = createRateLimiter(
    { keyPrefix: "auth:login", windowMs: 60_000, max: 10 },
    { distributedStore: badTtlStore, nodeEnv: "production" },
  );

  const originalError = console.error;
  console.error = () => {
    // suppress expected test log
  };
  try {
    const res = await invokeAsync(limiter, makeReq("203.0.113.101"));
    assert.equal(res.nextCalls, 0);
    assert.equal(res.state.statusCode, 503);
    assert.equal(res.state.headers["retry-after"], "30");
    const body = res.state.payload as { error?: { code?: string } };
    assert.equal(body.error?.code, "RATE_LIMIT_UNAVAILABLE");
  } finally {
    console.error = originalError;
  }
});

test("createUpstashRedisStore handles non-2xx HTTP responses and timeout AbortError with fail-closed 503", async () => {
  const mockEndpoint = `https://${"mock-redis.local"}`;

  // Non-2xx HTTP status
  const httpErrStore = createUpstashRedisStore({
    url: mockEndpoint,
    token: "mock-token-value",
    fetchImpl: async () =>
      new Response("Unauthorized", { status: 401 }),
  });

  // AbortError / timeout
  const timeoutStore = createUpstashRedisStore({
    url: mockEndpoint,
    token: "mock-token-value",
    timeoutMs: 25,
    fetchImpl: async (_input, init) =>
      new Promise<globalThis.Response>((_resolve, reject) => {
        const abortErr = new Error("The operation was aborted.");
        abortErr.name = "AbortError";
        const signal = init?.signal;
        if (!signal) {
          reject(new Error("Expected AbortSignal to be provided to fetch."));
          return;
        }
        if (signal.aborted) {
          reject(abortErr);
          return;
        }
        let settled = false;
        const onAbort = (): void => {
          if (settled) {
            return;
          }
          settled = true;
          clearTimeout(keepAlive);
          signal.removeEventListener("abort", onAbort);
          reject(abortErr);
        };
        // AbortSignal.timeout() uses an unref'd timer in Node.js; keep the event
        // loop alive until the abort event fires, and clear immediately on abort.
        const keepAlive = setTimeout(() => {
          if (settled) {
            return;
          }
          settled = true;
          signal.removeEventListener("abort", onAbort);
          reject(new Error("Expected AbortSignal.timeout to fire before fallback timer."));
        }, 250);
        signal.addEventListener("abort", onAbort, { once: true });
      }),
  });

  const originalError = console.error;
  console.error = () => {
    // suppress expected test logs
  };
  try {
    const httpLimiter = createRateLimiter(
      { keyPrefix: "auth:register", windowMs: 60_000, max: 5 },
      { distributedStore: httpErrStore, nodeEnv: "production" },
    );
    const httpRes = await invokeAsync(httpLimiter, makeReq("203.0.113.102"));
    assert.equal(httpRes.nextCalls, 0);
    assert.equal(httpRes.state.statusCode, 503);
    assert.equal(
      (httpRes.state.payload as { error?: { code?: string } }).error?.code,
      "RATE_LIMIT_UNAVAILABLE",
    );

    const timeoutLimiter = createRateLimiter(
      { keyPrefix: "auth:refresh", windowMs: 60_000, max: 60 },
      { distributedStore: timeoutStore, nodeEnv: "production" },
    );
    const timeoutRes = await invokeAsync(timeoutLimiter, makeReq("203.0.113.103"));
    assert.equal(timeoutRes.nextCalls, 0);
    assert.equal(timeoutRes.state.statusCode, 503);
    assert.equal(
      (timeoutRes.state.payload as { error?: { code?: string } }).error?.code,
      "RATE_LIMIT_UNAVAILABLE",
    );
  } finally {
    console.error = originalError;
  }
});

test("concurrent increment() calls through createUpstashRedisStore enforce atomic limits", async () => {
  const mockEndpoint = `https://${"mock-redis.local"}`;
  const counts = new Map<string, number>();

  const mockFetch: typeof fetch = async (_input, init) => {
    const cmd = JSON.parse(String(init?.body)) as string[];
    const key = cmd[3] ?? "";
    const ttl = Number(cmd[4] ?? "5000");
    const nextCount = (counts.get(key) ?? 0) + 1;
    counts.set(key, nextCount);
    return new Response(JSON.stringify({ result: [nextCount, ttl] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const store = createUpstashRedisStore({
    url: mockEndpoint,
    token: "mock-token-value",
    fetchImpl: mockFetch,
  });

  const limiter = createRateLimiter(
    { keyPrefix: "contact:submit", windowMs: 60_000, max: 2 },
    { distributedStore: store, nodeEnv: "production" },
  );

  const results = await Promise.all(
    Array.from({ length: 6 }, () =>
      invokeAsync(limiter, makeReq("198.51.100.88")),
    ),
  );

  const allowed = results.filter((r) => r.nextCalls === 1).length;
  const blocked = results.filter((r) => r.state.statusCode === 429).length;
  assert.equal(allowed, 2);
  assert.equal(blocked, 4);
});
