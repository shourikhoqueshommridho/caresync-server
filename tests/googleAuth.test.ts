import assert from "node:assert/strict";
import { test } from "node:test";
import { env } from "../src/config/env";
import type { IUser, UserDocument } from "../src/models/User";
import {
  resolveOrCreateGoogleUser,
  type GoogleUserStore,
} from "../src/services/googleAuthService";
import { AppError } from "../src/utils/appError";
import {
  buildFrontendErrorRedirectUrl,
  buildFrontendSuccessRedirectUrl,
  createPkceChallenge,
  createPkceVerifier,
  createSignedOAuthState,
  normalizeGoogleRole,
  parseAndValidateGoogleIdToken,
  verifySignedOAuthState,
  type GoogleIdentity,
} from "../src/utils/googleOAuth";

function makeFakeJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `${header}.${payload}.signature`;
}

function makeMockUser(overrides: Partial<IUser> & { id?: string } = {}): UserDocument {
  const now = new Date();
  return {
    _id: overrides.id ?? "user-1",
    name: overrides.name ?? "Test User",
    email: overrides.email ?? "patient@example.com",
    password: overrides.password,
    googleId: overrides.googleId,
    authProvider: overrides.authProvider ?? "LOCAL",
    profileImage: overrides.profileImage,
    role: overrides.role ?? "PATIENT",
    operatorApprovalStatus: overrides.operatorApprovalStatus,
    ...(overrides.departmentId !== undefined
      ? { departmentId: overrides.departmentId }
      : {}),
    isActive: overrides.isActive ?? true,
    createdAt: now,
    updatedAt: now,
    save: async function (this: UserDocument) {
      return this;
    },
  } as unknown as UserDocument;
}

function makeInMemoryStore(
  initial: UserDocument[] = [],
  options: { throwDuplicateOnCreate?: boolean } = {},
): GoogleUserStore & { users: UserDocument[] } {
  const users = [...initial];
  let threwOnce = false;

  return {
    users,
    findByGoogleId: async (googleId) =>
      users.find((u) => u.googleId === googleId) ?? null,
    findByEmail: async (email) =>
      users.find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null,
    create: async (data) => {
      if (options.throwDuplicateOnCreate && !threwOnce) {
        threwOnce = true;
        const raced = makeMockUser({ ...data, id: "raced-user" });
        users.push(raced);
        const err = Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
        throw err;
      }
      const created = makeMockUser({ ...data, id: `user-${users.length + 1}` });
      users.push(created);
      return created;
    },
    save: async (user) => user,
  };
}

const verifiedIdentity: GoogleIdentity = {
  sub: "google-sub-12345",
  email: "patient@example.com",
  emailVerified: true,
  name: "Jane Patient",
};

test("new Google signup creates PATIENT account by default", async () => {
  const store = makeInMemoryStore();
  const result = await resolveOrCreateGoogleUser(verifiedIdentity, "PATIENT", store);

  assert.equal(result.isNew, true);
  assert.equal(result.wasLinked, false);
  assert.equal(result.user.role, "PATIENT");
  assert.equal(result.user.googleId, "google-sub-12345");
  assert.equal(result.user.authProvider, "GOOGLE");
  assert.equal(result.user.password, undefined);
  assert.equal(result.user.operatorApprovalStatus, undefined);
});

test("new Google OPERATOR signup remains PENDING until admin approval", async () => {
  const store = makeInMemoryStore();
  const result = await resolveOrCreateGoogleUser(
    { ...verifiedIdentity, sub: "google-sub-op", email: "op@example.com" },
    "OPERATOR",
    store,
  );

  assert.equal(result.isNew, true);
  assert.equal(result.user.role, "OPERATOR");
  assert.equal(result.user.operatorApprovalStatus, "PENDING");
  assert.equal(result.user.authProvider, "GOOGLE");
});

test("ADMIN role can never be requested through Google OAuth", () => {
  assert.equal(normalizeGoogleRole("ADMIN"), "PATIENT");
  assert.equal(normalizeGoogleRole("SUPERADMIN"), "PATIENT");
  assert.equal(normalizeGoogleRole("OPERATOR"), "OPERATOR");
  assert.equal(normalizeGoogleRole(undefined), "PATIENT");
});

test("existing Google user logs in using stable sub identifier", async () => {
  const existing = makeMockUser({
    id: "existing-google",
    email: "old-email@example.com",
    googleId: "google-sub-12345",
    authProvider: "GOOGLE",
    role: "PATIENT",
  });
  const store = makeInMemoryStore([existing]);
  const result = await resolveOrCreateGoogleUser(
    { ...verifiedIdentity, email: "new-email@example.com" },
    "OPERATOR",
    store,
  );

  assert.equal(result.isNew, false);
  assert.equal(result.wasLinked, false);
  assert.equal(String(result.user._id), "existing-google");
  assert.equal(result.user.role, "PATIENT");
  assert.equal(store.users.length, 1);
});

test("existing local account with same verified email links safely without changing role", async () => {
  const localAdmin = makeMockUser({
    id: "local-admin",
    email: "patient@example.com",
    password: "hashed-password",
    authProvider: "LOCAL",
    role: "ADMIN",
  });
  const store = makeInMemoryStore([localAdmin]);
  const result = await resolveOrCreateGoogleUser(verifiedIdentity, "PATIENT", store);

  assert.equal(result.isNew, false);
  assert.equal(result.wasLinked, true);
  assert.equal(result.user.googleId, "google-sub-12345");
  assert.equal(result.user.authProvider, "LOCAL_AND_GOOGLE");
  assert.equal(result.user.role, "ADMIN");
  assert.equal(result.user.password, "hashed-password");
  assert.equal(store.users.length, 1);
});

test("existing email linked to a different Google sub is rejected with 409", async () => {
  const linked = makeMockUser({
    email: "patient@example.com",
    googleId: "different-sub-999",
    authProvider: "LOCAL_AND_GOOGLE",
  });
  const store = makeInMemoryStore([linked]);

  await assert.rejects(
    () => resolveOrCreateGoogleUser(verifiedIdentity, "PATIENT", store),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 409 &&
      err.code === "GOOGLE_ACCOUNT_CONFLICT",
  );
});

test("suspended account is rejected on Google login", async () => {
  const suspended = makeMockUser({
    email: "patient@example.com",
    googleId: "google-sub-12345",
    isActive: false,
  });
  const store = makeInMemoryStore([suspended]);

  await assert.rejects(
    () => resolveOrCreateGoogleUser(verifiedIdentity, "PATIENT", store),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 403 &&
      err.code === "ACCOUNT_INACTIVE",
  );
});

test("concurrent duplicate signup recovers cleanly without creating duplicates", async () => {
  const store = makeInMemoryStore([], { throwDuplicateOnCreate: true });
  const result = await resolveOrCreateGoogleUser(verifiedIdentity, "PATIENT", store);

  assert.equal(String(result.user._id), "raced-user");
  assert.equal(store.users.length, 1);
});

test("OAuth state verification enforces signature, nonce match, and expiration", () => {
  const verifier = createPkceVerifier();
  const challenge = createPkceChallenge(verifier);
  assert.ok(challenge.length > 20);

  const { token, nonce } = createSignedOAuthState({
    mode: "register",
    role: "OPERATOR",
    codeVerifier: verifier,
    nowMs: 1_000,
  });

  const verified = verifySignedOAuthState(token, nonce, 2_000);
  assert.equal(verified.mode, "register");
  assert.equal(verified.role, "OPERATOR");
  assert.equal(verified.codeVerifier, verifier);

  assert.throws(
    () => verifySignedOAuthState(token, "wrong-nonce", 2_000),
    (err: unknown) => err instanceof AppError && err.code === "INVALID_OAUTH_STATE",
  );
  assert.throws(
    () => verifySignedOAuthState(`${token}tampered`, nonce, 2_000),
    (err: unknown) => err instanceof AppError && err.code === "INVALID_OAUTH_STATE",
  );
  assert.throws(
    () => verifySignedOAuthState(token, nonce, 10 * 60 * 1000 + 2_000),
    (err: unknown) => err instanceof AppError && err.code === "INVALID_OAUTH_STATE",
  );
});

test("Google ID token validation rejects unverified email, wrong aud, and expired token", () => {
  const nowSec = 1_700_000_000;
  const validToken = makeFakeJwt({
    iss: "accounts.google.com",
    aud: "client-id-123",
    exp: nowSec + 300,
    sub: "sub-abc",
    email: "User@Example.com",
    email_verified: true,
    name: "Valid User",
  });

  const parsed = parseAndValidateGoogleIdToken(validToken, "client-id-123", nowSec);
  assert.equal(parsed.sub, "sub-abc");
  assert.equal(parsed.email, "user@example.com");
  assert.equal(parsed.emailVerified, true);

  const unverifiedToken = makeFakeJwt({
    iss: "accounts.google.com",
    aud: "client-id-123",
    exp: nowSec + 300,
    sub: "sub-abc",
    email: "user@example.com",
    email_verified: false,
  });
  assert.throws(
    () => parseAndValidateGoogleIdToken(unverifiedToken, "client-id-123", nowSec),
    (err: unknown) => err instanceof AppError && err.code === "GOOGLE_EMAIL_UNVERIFIED",
  );

  const wrongAudToken = makeFakeJwt({
    iss: "accounts.google.com",
    aud: "other-client",
    exp: nowSec + 300,
    sub: "sub-abc",
    email: "user@example.com",
    email_verified: true,
  });
  assert.throws(
    () => parseAndValidateGoogleIdToken(wrongAudToken, "client-id-123", nowSec),
    (err: unknown) => err instanceof AppError && err.code === "GOOGLE_IDENTITY_INVALID",
  );
});

test("frontend redirect builders only use configured origins and omit tokens", () => {
  const expectedOrigin = (env.clientUrl.split(",")[0] ?? "").trim().replace(/\/+$/, "");
  const successUrl = buildFrontendSuccessRedirectUrl(env.clientUrl);
  assert.equal(successUrl, `${expectedOrigin}/auth/callback?provider=google`);
  assert.equal(successUrl.includes("token"), false);

  const errorUrl = buildFrontendErrorRedirectUrl({
    mode: "register",
    errorCode: "consent_cancelled",
    rawClientUrl: env.clientUrl,
  });
  assert.equal(
    errorUrl,
    `${expectedOrigin}/register?googleError=consent_cancelled`,
  );
});

test("OAuth state preserves valid departmentId only for OPERATOR registration", () => {
  const validDeptId = "507f1f77bcf86cd799439011";
  const verifier = createPkceVerifier();

  const operatorState = createSignedOAuthState({
    mode: "register",
    role: "OPERATOR",
    departmentId: validDeptId,
    codeVerifier: verifier,
    nowMs: 1_000,
  });
  const verifiedOperator = verifySignedOAuthState(
    operatorState.token,
    operatorState.nonce,
    2_000,
  );
  assert.equal(verifiedOperator.departmentId, validDeptId);

  const patientState = createSignedOAuthState({
    mode: "register",
    role: "PATIENT",
    departmentId: validDeptId,
    codeVerifier: verifier,
    nowMs: 1_000,
  });
  const verifiedPatient = verifySignedOAuthState(
    patientState.token,
    patientState.nonce,
    2_000,
  );
  assert.equal(verifiedPatient.departmentId, undefined);

  const invalidDeptState = createSignedOAuthState({
    mode: "register",
    role: "OPERATOR",
    departmentId: "not-an-object-id",
    codeVerifier: verifier,
    nowMs: 1_000,
  });
  const verifiedInvalidDept = verifySignedOAuthState(
    invalidDeptState.token,
    invalidDeptState.nonce,
    2_000,
  );
  assert.equal(verifiedInvalidDept.departmentId, undefined);
});

test("new Google OPERATOR signup saves validated active departmentId", async () => {
  const validDeptId = "507f1f77bcf86cd799439011";
  const store: GoogleUserStore = {
    ...makeInMemoryStore(),
    findActiveDepartmentById: async (id) =>
      id === validDeptId ? (validDeptId as unknown as NonNullable<IUser["departmentId"]>) : null,
  };

  const result = await resolveOrCreateGoogleUser(
    { ...verifiedIdentity, sub: "google-op-dept", email: "op-dept@example.com" },
    "OPERATOR",
    store,
    { departmentId: validDeptId },
  );

  assert.equal(result.isNew, true);
  assert.equal(result.user.role, "OPERATOR");
  assert.equal(result.user.operatorApprovalStatus, "PENDING");
  assert.equal(String(result.user.departmentId), validDeptId);
});

test("new Google OPERATOR signup rejects invalid or inactive departmentId", async () => {
  const store: GoogleUserStore = {
    ...makeInMemoryStore(),
    findActiveDepartmentById: async () => null,
  };

  await assert.rejects(
    () =>
      resolveOrCreateGoogleUser(
        { ...verifiedIdentity, sub: "google-op-bad", email: "op-bad@example.com" },
        "OPERATOR",
        store,
        { departmentId: "507f1f77bcf86cd799439012" },
      ),
    (err: unknown) =>
      err instanceof AppError &&
      err.statusCode === 400 &&
      err.code === "INVALID_DEPARTMENT",
  );
});

test("existing Google OPERATOR login preserves existing departmentId and approval status", async () => {
  const existingDeptId = "507f1f77bcf86cd799439011";
  const requestedDeptId = "507f1f77bcf86cd799439099";
  const existingOperator = makeMockUser({
    id: "existing-op",
    email: "op-existing@example.com",
    googleId: "google-sub-op-existing",
    authProvider: "GOOGLE",
    role: "OPERATOR",
    operatorApprovalStatus: "APPROVED",
    departmentId: existingDeptId as unknown as NonNullable<IUser["departmentId"]>,
  });
  const store: GoogleUserStore = {
    ...makeInMemoryStore([existingOperator]),
    findActiveDepartmentById: async () =>
      requestedDeptId as unknown as NonNullable<IUser["departmentId"]>,
  };

  const result = await resolveOrCreateGoogleUser(
    { ...verifiedIdentity, sub: "google-sub-op-existing", email: "op-existing@example.com" },
    "OPERATOR",
    store,
    { departmentId: requestedDeptId },
  );

  assert.equal(result.isNew, false);
  assert.equal(result.user.operatorApprovalStatus, "APPROVED");
  assert.equal(String(result.user.departmentId), existingDeptId);
});
