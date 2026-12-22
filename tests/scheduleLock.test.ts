import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isLeaseExpired,
  isLeaseOwnedBy,
  nextLeaseExpiry,
} from "../src/utils/scheduleLock";

const now = new Date("2026-06-15T12:00:00.000Z");

test("lease expiry treats missing and past deadlines as expired", () => {
  assert.equal(isLeaseExpired(undefined, now), true);
  assert.equal(isLeaseExpired(null, now), true);
  assert.equal(isLeaseExpired(new Date(now.getTime() - 1), now), true);
  assert.equal(isLeaseExpired(new Date(now.getTime()), now), true);
  assert.equal(isLeaseExpired(new Date(now.getTime() + 1), now), false);
});

test("ownership requires the exact owner AND fence and a live lease", () => {
  const lock = { lockOwner: "owner-a", fence: 3, lockUntil: new Date(now.getTime() + 5000) };
  assert.equal(isLeaseOwnedBy(lock, "owner-a", 3, now), true);
  assert.equal(isLeaseOwnedBy(lock, "owner-b", 3, now), false);
  // A stale owner of a previous generation must be fenced out even if they kept
  // the same owner string (and especially when the fence was incremented).
  assert.equal(isLeaseOwnedBy(lock, "owner-a", 2, now), false);
  assert.equal(isLeaseOwnedBy(null, "owner-a", 3, now), false);

  const expired = { ...lock, lockUntil: new Date(now.getTime() - 1) };
  assert.equal(isLeaseOwnedBy(expired, "owner-a", 3, now), false);
});

test("renewal extends the deadline from the supplied clock", () => {
  assert.equal(nextLeaseExpiry(now, 30_000).toISOString(), "2026-06-15T12:00:30.000Z");
});
