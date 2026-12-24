import assert from "node:assert/strict";
import type { NextFunction, Request, Response } from "express";
import { test } from "node:test";
import { isAvatarUploadRequest } from "../src/app";
import { createUploadMyProfileAvatarHandler } from "../src/controllers/profileController";
import { createRateLimiter, getClientIp } from "../src/middlewares/rateLimiter";
import type { AuthenticatedUser } from "../src/types/auth";
import type { SelfProfile } from "../src/types/profile";
import { AppError } from "../src/utils/appError";
import {
  MAX_AVATAR_BYTES,
  detectImageMimeFromMagicBytes,
  uploadAvatarToImgBB,
  validateAvatarUploadInput,
  validateHostedAvatarUrl,
} from "../src/utils/avatarUpload";

// Minimal valid magic-byte payloads
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const WEBP_BYTES = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP", "ascii"),
  Buffer.from("VP8 ", "ascii"),
]);

const TEST_USER: AuthenticatedUser = {
  id: "user-123",
  email: "patient@example.com",
  role: "PATIENT",
};

const TEST_API_KEY = "super-secret-imgbb-key-never-leak";
const MOCK_IMAGE_HOST = "mock-cdn.local";

function makeProfile(userId: string, profileImage: string): SelfProfile {
  return {
    id: userId,
    name: "Test User",
    email: "patient@example.com",
    role: "PATIENT",
    isActive: true,
    profileImage,
    specialties: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function makeRes(): {
  response: Response;
  state: { statusCode: number; headers: Record<string, string>; payload: unknown };
} {
  const state = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    payload: undefined as unknown,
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
  } as unknown as Response;
  return { response, state };
}

async function runHandler(
  handler: ReturnType<typeof createUploadMyProfileAvatarHandler>,
  req: Request,
): Promise<{ statusCode: number; payload: unknown; error: unknown }> {
  const { response, state } = makeRes();
  let capturedError: unknown = undefined;
  const next: NextFunction = (err?: unknown) => {
    capturedError = err;
  };
  const result: unknown = handler(req, response, next);
  if (result instanceof Promise) {
    await result;
  }
  return {
    statusCode: state.statusCode,
    payload: state.payload,
    error: capturedError,
  };
}

test("unauthenticated avatar upload fails with 401 before checking API key or body", async () => {
  let uploadCalled = false;
  const handler = createUploadMyProfileAvatarHandler({
    getApiKey: () => TEST_API_KEY,
    uploadAvatar: async () => {
      uploadCalled = true;
      return `https://${MOCK_IMAGE_HOST}/test/avatar.jpg`;
    },
  });

  const req = { body: {} } as unknown as Request;
  const { error } = await runHandler(handler, req);
  assert.ok(error instanceof AppError);
  assert.equal(error.statusCode, 401);
  assert.equal(error.code, "UNAUTHORIZED");
  assert.equal(uploadCalled, false);
});

test("missing IMGBB_API_KEY fails closed with 503", async () => {
  const handler = createUploadMyProfileAvatarHandler({
    getApiKey: () => undefined,
  });

  const req = {
    user: TEST_USER,
    body: {
      imageBase64: JPEG_BYTES.toString("base64"),
      mimeType: "image/jpeg",
      fileName: "avatar.jpg",
    },
  } as unknown as Request;

  const { error } = await runHandler(handler, req);
  assert.ok(error instanceof AppError);
  assert.equal(error.statusCode, 503);
  assert.equal(error.code, "IMAGE_UPLOAD_NOT_CONFIGURED");
});

test("accepts valid JPEG, PNG, and WebP images and updates only req.user.id", async () => {
  const cases: { bytes: Buffer; mimeType: string; fileName: string; ext: string }[] = [
    { bytes: JPEG_BYTES, mimeType: "image/jpeg", fileName: "../../evil/photo.png", ext: ".jpg" },
    { bytes: PNG_BYTES, mimeType: "image/png", fileName: "pic.png", ext: ".png" },
    { bytes: WEBP_BYTES, mimeType: "image/webp", fileName: "pic.webp", ext: ".webp" },
  ];

  for (const sample of cases) {
    let savedUserId = "";
    let uploadedFileName = "";
    const hostedUrl = `https://${MOCK_IMAGE_HOST}/abc/avatar${sample.ext}`;

    const handler = createUploadMyProfileAvatarHandler({
      getApiKey: () => TEST_API_KEY,
      uploadAvatar: async ({ payload }) => {
        uploadedFileName = payload.fileName;
        return hostedUrl;
      },
      saveProfileAvatar: async (user, avatarUrl) => {
        savedUserId = user.id;
        return makeProfile(user.id, avatarUrl);
      },
    });

    const req = {
      user: TEST_USER,
      body: {
        userId: "attacker-target-user-id",
        imageBase64: sample.bytes.toString("base64"),
        mimeType: sample.mimeType,
        fileName: sample.fileName,
      },
    } as unknown as Request;

    const { statusCode, payload, error } = await runHandler(handler, req);
    assert.equal(error, undefined);
    assert.equal(statusCode, 200);
    assert.equal(savedUserId, TEST_USER.id);
    assert.ok(uploadedFileName.endsWith(sample.ext));
    assert.ok(!uploadedFileName.includes(".."));
    const serialized = JSON.stringify(payload);
    assert.ok(!serialized.includes(TEST_API_KEY));
  }
});

test("rejects invalid base64, empty payload, spoofed MIME, SVG, HTML, executables, and oversized images", () => {
  assert.equal(detectImageMimeFromMagicBytes(JPEG_BYTES), "image/jpeg");
  assert.equal(detectImageMimeFromMagicBytes(PNG_BYTES), "image/png");
  assert.equal(detectImageMimeFromMagicBytes(WEBP_BYTES), "image/webp");
  assert.equal(
    detectImageMimeFromMagicBytes(Buffer.from("<svg xmlns='test'></svg>")),
    null,
  );
  assert.equal(
    detectImageMimeFromMagicBytes(Buffer.from("<!DOCTYPE html><script>alert(1)</script>")),
    null,
  );
  assert.equal(
    detectImageMimeFromMagicBytes(Buffer.from([0x4d, 0x5a, 0x90, 0x00])), // MZ executable
    null,
  );

  // Empty
  assert.throws(
    () => validateAvatarUploadInput({ imageBase64: "   ", mimeType: "image/jpeg" }),
    (err: unknown) => err instanceof AppError && err.statusCode === 400,
  );

  // Invalid Base64
  assert.throws(
    () => validateAvatarUploadInput({ imageBase64: "not-valid-base64!!!", mimeType: "image/jpeg" }),
    (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.code === "INVALID_BASE64",
  );

  // Spoofed MIME (PNG bytes declared as JPEG)
  assert.throws(
    () =>
      validateAvatarUploadInput({
        imageBase64: PNG_BYTES.toString("base64"),
        mimeType: "image/jpeg",
      }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 400 && err.code === "IMAGE_MIME_MISMATCH",
  );

  // SVG / HTML / EXE disguised as image/png
  for (const raw of [
    Buffer.from("<svg></svg>"),
    Buffer.from("<html><body>xss</body></html>"),
    Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]),
  ]) {
    assert.throws(
      () =>
        validateAvatarUploadInput({
          imageBase64: raw.toString("base64"),
          mimeType: "image/png",
        }),
      (err: unknown) =>
        err instanceof AppError && err.statusCode === 400 && err.code === "INVALID_IMAGE_FORMAT",
    );
  }

  // Oversized (> 2 MB)
  const oversized = Buffer.concat([JPEG_BYTES, Buffer.alloc(MAX_AVATAR_BYTES)]);
  assert.throws(
    () =>
      validateAvatarUploadInput({
        imageBase64: oversized.toString("base64"),
        mimeType: "image/jpeg",
      }),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === 413 && err.code === "IMAGE_TOO_LARGE",
  );
});

test("uploadAvatarToImgBB handles upstream errors, timeouts, and invalid URLs without leaking secrets", async () => {
  const payload = validateAvatarUploadInput({
    imageBase64: JPEG_BYTES.toString("base64"),
    mimeType: "image/jpeg",
    fileName: "avatar.jpg",
  });

  // Non-2xx response with secret-like upstream text
  await assert.rejects(
    () =>
      uploadAvatarToImgBB({
        apiKey: TEST_API_KEY,
        payload,
        fetchImpl: async () =>
          new Response(JSON.stringify({ error: { message: `bad key ${TEST_API_KEY}` } }), {
            status: 400,
          }),
      }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 502 &&
      !err.message.includes(TEST_API_KEY),
  );

  // Timeout / AbortError (referenced keepAlive timer so Node event loop stays alive)
  await assert.rejects(
    () =>
      uploadAvatarToImgBB({
        apiKey: TEST_API_KEY,
        payload,
        timeoutMs: 25,
        fetchImpl: async (_input, init) =>
          new Promise<globalThis.Response>((_resolve, reject) => {
            const abortErr = new Error("Aborted");
            abortErr.name = "AbortError";
            const signal = init?.signal;
            if (!signal) {
              reject(new Error("Missing signal"));
              return;
            }
            if (signal.aborted) {
              reject(abortErr);
              return;
            }
            let settled = false;
            const onAbort = (): void => {
              if (settled) return;
              settled = true;
              clearTimeout(keepAlive);
              signal.removeEventListener("abort", onAbort);
              reject(abortErr);
            };
            const keepAlive = setTimeout(() => {
              if (settled) return;
              settled = true;
              signal.removeEventListener("abort", onAbort);
              reject(new Error("Timeout did not fire"));
            }, 250);
            signal.addEventListener("abort", onAbort, { once: true });
          }),
      }),
    (err: unknown) => err instanceof AppError && err.statusCode === 504,
  );

  // Rejects non-HTTPS, credentialed, >500 char, and javascript: URLs
  for (const badUrl of [
    `http://${MOCK_IMAGE_HOST}/abc/avatar.jpg`,
    `https://user:pass@${MOCK_IMAGE_HOST}/abc/avatar.jpg`,
    `https://${MOCK_IMAGE_HOST}/${"a".repeat(500)}.jpg`,
    "javascript:alert(1)",
  ]) {
    assert.throws(
      () => validateHostedAvatarUrl(badUrl),
      (err: unknown) => err instanceof AppError && err.statusCode === 502,
    );
  }
});

test("avatar upload rate limiter blocks requests over 10 per 15m per IP + user", () => {
  const now = 1_000_000;
  const limiter = createRateLimiter(
    {
      keyPrefix: "profile:avatar-upload",
      windowMs: 15 * 60 * 1000,
      max: 10,
      keyFromRequest: (req) => `${getClientIp(req)}:${req.user?.id ?? "-"}`,
    },
    { clock: () => now, nodeEnv: "test", redisConfigured: false },
  );

  const req = {
    ip: "10.0.0.1",
    socket: { remoteAddress: "10.0.0.1" },
    user: TEST_USER,
  } as unknown as Request;

  let nextCalls = 0;
  for (let i = 0; i < 10; i += 1) {
    const { response } = makeRes();
    limiter(req, response, () => {
      nextCalls += 1;
    });
  }
  assert.equal(nextCalls, 10);

  const { response, state } = makeRes();
  limiter(req, response, () => {
    nextCalls += 1;
  });
  assert.equal(nextCalls, 10);
  assert.equal(state.statusCode, 429);
});

test("rejects non-canonical Base64 with modified padding bits", () => {
  const canonical = Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString("base64");
  assert.equal(canonical, "/9j/4A==");
  // Flip an unused trailing padding bit ('A' = 000000 -> 'B' = 000001) while keeping "==" intact.
  const nonCanonical = "/9j/4B==";
  assert.notEqual(nonCanonical, canonical);
  assert.deepEqual(Buffer.from(nonCanonical, "base64"), Buffer.from(canonical, "base64"));

  assert.throws(
    () =>
      validateAvatarUploadInput({
        imageBase64: nonCanonical,
        mimeType: "image/jpeg",
      }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === "INVALID_BASE64",
  );
});

test("isAvatarUploadRequest normalizes trailing slashes and case variants", () => {
  assert.equal(isAvatarUploadRequest("POST", "/api/profile/me/avatar"), true);
  assert.equal(isAvatarUploadRequest("POST", "/api/profile/me/avatar/"), true);
  assert.equal(isAvatarUploadRequest("POST", "/api/profile/me/avatar///"), true);
  assert.equal(isAvatarUploadRequest("post", "/API/Profile/Me/Avatar/"), true);

  assert.equal(isAvatarUploadRequest("GET", "/api/profile/me/avatar"), false);
  assert.equal(isAvatarUploadRequest("PATCH", "/api/profile/me"), false);
  assert.equal(isAvatarUploadRequest("POST", "/api/profile/me"), false);
  assert.equal(isAvatarUploadRequest("POST", "/api/profile/me/avatar/extra"), false);
});

test("uploadAvatarToImgBB sends API key in FormData body (not query string) and rejects invalid/unsuccessful JSON", async () => {
  const payload = validateAvatarUploadInput({
    imageBase64: JPEG_BYTES.toString("base64"),
    mimeType: "image/jpeg",
    fileName: "avatar.jpg",
  });

  let capturedUrl = "";
  let capturedKey: FormDataEntryValue | null = null;
  let capturedImageIsBlob = false;
  let capturedImageSize = 0;

  const hostedUrl = await uploadAvatarToImgBB({
    apiKey: TEST_API_KEY,
    payload,
    fetchImpl: async (input, init) => {
      capturedUrl = typeof input === "string" ? input : input.toString();
      assert.ok(init?.body instanceof FormData);
      capturedKey = init.body.get("key");
      const imageEntry = init.body.get("image");
      if (imageEntry instanceof Blob) {
        capturedImageIsBlob = true;
        capturedImageSize = imageEntry.size;
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: { url: `https://${MOCK_IMAGE_HOST}/ok/avatar.jpg` },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  });

  assert.equal(hostedUrl, `https://${MOCK_IMAGE_HOST}/ok/avatar.jpg`);
  assert.ok(!capturedUrl.includes("key="));
  assert.ok(!capturedUrl.includes(TEST_API_KEY));
  assert.equal(capturedKey, TEST_API_KEY);
  assert.equal(capturedImageIsBlob, true);
  assert.equal(capturedImageSize, payload.buffer.length);

  // Unsuccessful JSON response ({ success: false })
  await assert.rejects(
    () =>
      uploadAvatarToImgBB({
        apiKey: TEST_API_KEY,
        payload,
        fetchImpl: async () =>
          new Response(
            JSON.stringify({ success: false, error: { message: `leaked ${TEST_API_KEY}` } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 502 &&
      !err.message.includes(TEST_API_KEY),
  );

  // Malformed non-JSON response
  await assert.rejects(
    () =>
      uploadAvatarToImgBB({
        apiKey: TEST_API_KEY,
        payload,
        fetchImpl: async () =>
          new Response(`upstream crash ${TEST_API_KEY}`, {
            status: 200,
            headers: { "Content-Type": "text/plain" },
          }),
      }),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 502 &&
      !err.message.includes(TEST_API_KEY),
  );
});
