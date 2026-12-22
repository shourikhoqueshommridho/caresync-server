/**
 * Pure helpers for the MongoDB-backed schedule lock. They are intentionally
 * framework/database free so the ownership and fencing rules can be unit tested
 * without a live MongoDB instance. The actual enforcement is done by the
 * conditional updates in slotService; these helpers document and test the same
 * predicates.
 */

export interface LeaseSnapshot {
  lockOwner: string;
  fence: number;
  lockUntil: Date;
}

export function isLeaseExpired(lockUntil: Date | undefined | null, now: Date): boolean {
  return !lockUntil || lockUntil.getTime() <= now.getTime();
}

export function isLeaseOwnedBy(
  lock: Pick<LeaseSnapshot, "lockOwner" | "fence" | "lockUntil"> | null | undefined,
  owner: string,
  fence: number,
  now: Date,
): boolean {
  return (
    lock != null &&
    lock.lockOwner === owner &&
    lock.fence === fence &&
    lock.lockUntil.getTime() > now.getTime()
  );
}

export function nextLeaseExpiry(now: Date, leaseMs: number): Date {
  return new Date(now.getTime() + leaseMs);
}
