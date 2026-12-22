import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseClientUrl,
  parseCookieSameSite,
  parseTrustProxy,
} from "../src/config/env";
import {
  buildRefreshCookieOptions,
  getClearRefreshCookieOptions,
  getRefreshCookieOptions,
} from "../src/utils/cookie";

test("development cookie options keep local HTTP working with Lax", () => {
  const options = buildRefreshCookieOptions({
    nodeEnv: "development",
    sameSite: "lax",
    maxAgeMs: 60_000,
  });

  assert.equal(options.httpOnly, true);
  assert.equal(options.secure, false);
  assert.equal(options.sameSite, "lax");
  assert.equal(options.path, "/api/auth");
  assert.equal(options.maxAge, 60_000);
});

test("production cookie options always set Secure for both Lax and None", () => {
  const laxOptions = buildRefreshCookieOptions({
    nodeEnv: "production",
    sameSite: "lax",
    maxAgeMs: 120_000,
  });
  assert.equal(laxOptions.httpOnly, true);
  assert.equal(laxOptions.secure, true);
  assert.equal(laxOptions.sameSite, "lax");
  assert.equal(laxOptions.path, "/api/auth");
  assert.equal(laxOptions.maxAge, 120_000);

  const crossOriginOptions = buildRefreshCookieOptions({
    nodeEnv: "production",
    sameSite: "none",
    maxAgeMs: 120_000,
  });
  assert.equal(crossOriginOptions.httpOnly, true);
  assert.equal(crossOriginOptions.secure, true);
  assert.equal(crossOriginOptions.sameSite, "none");
  assert.equal(crossOriginOptions.path, "/api/auth");
});

test("sameSite=none forces Secure=true even outside production", () => {
  const options = buildRefreshCookieOptions({
    nodeEnv: "development",
    sameSite: "none",
    maxAgeMs: 10_000,
  });
  assert.equal(options.secure, true);
  assert.equal(options.sameSite, "none");
});

test("clear refresh cookie options match set options without maxAge", () => {
  const setOptions = getRefreshCookieOptions(300_000);
  const clearOptions = getClearRefreshCookieOptions();

  assert.equal(clearOptions.httpOnly, setOptions.httpOnly);
  assert.equal(clearOptions.secure, setOptions.secure);
  assert.equal(clearOptions.sameSite, setOptions.sameSite);
  assert.equal(clearOptions.path, setOptions.path);
  assert.equal("maxAge" in clearOptions, false);
});

test("parseCookieSameSite validates accepted values strictly", () => {
  assert.equal(parseCookieSameSite(undefined), "lax");
  assert.equal(parseCookieSameSite("  "), "lax");
  assert.equal(parseCookieSameSite("lax"), "lax");
  assert.equal(parseCookieSameSite("STRICT"), "strict");
  assert.equal(parseCookieSameSite(" None "), "none");

  assert.throws(
    () => parseCookieSameSite("cross-site"),
    /Invalid COOKIE_SAME_SITE value/,
  );
  assert.throws(
    () => parseCookieSameSite("true"),
    /Invalid COOKIE_SAME_SITE value/,
  );
});

test("parseClientUrl fails fast in production when missing, wildcard, or invalid", () => {
  assert.equal(parseClientUrl(undefined, "development"), "http://localhost:3000");
  assert.equal(parseClientUrl("", "test"), "http://localhost:3000");

  assert.throws(
    () => parseClientUrl(undefined, "production"),
    /Missing required environment variable: CLIENT_URL/,
  );
  assert.throws(
    () => parseClientUrl("   ", "production"),
    /Missing required environment variable: CLIENT_URL/,
  );
  assert.throws(
    () => parseClientUrl("*", "production"),
    /wildcard origins are not allowed/,
  );
  assert.throws(
    () => parseClientUrl("https://*.example.com", "production"),
    /wildcard origins are not allowed/,
  );
  assert.throws(
    () => parseClientUrl("not-a-valid-origin", "production"),
    /expected a valid http:\/\/ or https:\/\/ origin URL/,
  );
  assert.equal(
    parseClientUrl(
      "https://app.example.com/, https://admin.example.com/",
      "production",
    ),
    "https://app.example.com,https://admin.example.com",
  );
});

test("parseTrustProxy defaults safely for Render and rejects unsafe true", () => {
  assert.equal(parseTrustProxy(undefined, "production"), 1);
  assert.equal(parseTrustProxy(undefined, "development"), false);
  assert.equal(parseTrustProxy(undefined, "test"), false);
  assert.equal(parseTrustProxy("false", "production"), false);
  assert.equal(parseTrustProxy("0", "production"), false);
  assert.equal(parseTrustProxy("2", "production"), 2);
  assert.equal(parseTrustProxy("loopback", "production"), "loopback");

  assert.throws(
    () => parseTrustProxy("true", "production"),
    /trusts arbitrary proxies/,
  );
  assert.throws(
    () => parseTrustProxy("99", "production"),
    /Invalid TRUST_PROXY value/,
  );
});
