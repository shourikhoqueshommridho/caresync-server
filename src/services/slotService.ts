import crypto from "node:crypto";
import { Types } from "mongoose";
import { Slot, toSafeSlot } from "../models/Slot";
import { SlotScheduleLock } from "../models/SlotScheduleLock";
import { User } from "../models/User";
import type {
  CreateSlotInput,
  SlotListQuery,
  SlotListResponseData,
  SlotResponseData,
} from "../types/booking";
import { AppError } from "../utils/appError";
import { isLeaseExpired } from "../utils/scheduleLock";

// The lease is deliberately much longer than the maximum expected critical
// section. A background timer renews it during long operations, and every write
// is preceded/followed by a compare-and-set validation of (owner, fence, lease).
// Even if a renewal is missed, a stale owner's fence can never match the token
// issued to the request that takes over the lease.
const LOCK_LEASE_MS = 30_000;
const LOCK_RENEW_INTERVAL_MS = 10_000;
const LOCK_MAX_ATTEMPTS = 12;
const LOCK_RETRY_BASE_DELAY_MS = 25;

// Slots in these statuses occupy the operator's time interval.
// BLOCKED slots are excluded from active overlap blocking (administrative blocks).
const OCCUPIED_SLOT_STATUSES = ["AVAILABLE", "RESERVED", "BOOKED"] as const;

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ScheduleLease {
  readonly owner: string;
  readonly fence: number;
  /** Revalidates ownership and extends the lease. Throws when fenced out. */
  renew(): Promise<void>;
  /** Conditionally releases only this owner/fence generation. */
  release(): Promise<void>;
  isLost(): boolean;
}

export async function acquireScheduleLock(
  operatorId: Types.ObjectId,
  date: string,
): Promise<ScheduleLease> {
  const owner = crypto.randomUUID();

  let fence: number | undefined;
  for (let attempt = 0; attempt < LOCK_MAX_ATTEMPTS; attempt += 1) {
    const now = new Date();

    try {
      const acquired = await SlotScheduleLock.findOneAndUpdate(
        {
          operatorId,
          date,
          $or: [{ lockUntil: { $lte: now } }, { lockUntil: { $exists: false } }],
        },
        {
          $set: { lockOwner: owner, lockUntil: new Date(now.getTime() + LOCK_LEASE_MS) },
          // $inc on a legacy document with no fence field creates fence = 1.
          $inc: { fence: 1 },
        },
        {
          upsert: true,
          returnDocument: "after",
        },
      );

      if (acquired && acquired.lockOwner === owner && typeof acquired.fence === "number") {
        fence = acquired.fence;
        break;
      }
    } catch (error) {
      // Concurrent upsert against the unique { operatorId, date } index.
      if (!isDuplicateKeyError(error)) {
        throw error;
      }
    }

    await sleep(LOCK_RETRY_BASE_DELAY_MS * (attempt + 1));
  }

  if (fence === undefined) {
    throw new AppError(
      "Schedule is currently being updated by another request. Please try again.",
      409,
      "SCHEDULE_LOCK_BUSY",
    );
  }

  const acquiredFence = fence;
  let lost = false;

  // renew() and release() are serialized so a release can never be re-extended
  // by a renewal that was already in flight.
  let tail: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation, operation);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  const renew = (): Promise<void> =>
    enqueue(async () => {
      const now = new Date();
      const renewed = await SlotScheduleLock.findOneAndUpdate(
        {
          operatorId,
          date,
          lockOwner: owner,
          fence: acquiredFence,
          lockUntil: { $gt: now },
        },
        { $set: { lockUntil: new Date(now.getTime() + LOCK_LEASE_MS) } },
        { returnDocument: "after" },
      );

      if (!renewed || isLeaseExpired(renewed.lockUntil, new Date())) {
        lost = true;
        throw new AppError(
          "Schedule lock ownership was lost while updating the schedule. No changes were made.",
          409,
          "SCHEDULE_LOCK_LOST",
        );
      }
    });

  const release = (): Promise<void> =>
    enqueue(async () => {
      // Conditional on the exact generation: a stale owner can never release a
      // lock that a newer request now owns. The fence counter is retained on the
      // document (we do not delete it) so it stays monotonic for this schedule.
      await SlotScheduleLock.updateOne(
        { operatorId, date, lockOwner: owner, fence: acquiredFence },
        { $set: { lockUntil: new Date(0) } },
      );
    });

  return {
    owner,
    fence: acquiredFence,
    renew,
    release,
    isLost: () => lost,
  };
}

export async function createOperatorSlot(
  operatorId: string,
  input: CreateSlotInput,
): Promise<SlotResponseData> {
  const operatorObjectId = new Types.ObjectId(operatorId);
  const lease = await acquireScheduleLock(operatorObjectId, input.date);

  const renewalTimer = setInterval(() => {
    void lease.renew().catch(() => {
      // The failure already marks the lease as lost; the next validation throws.
    });
  }, LOCK_RENEW_INTERVAL_MS);
  renewalTimer.unref();

  try {
    // Validate ownership and push the expiry forward immediately before the
    // critical section. If another request took over, we stop here and write
    // nothing at all.
    await lease.renew();

    // Serialized by the per-(operatorId, date) fenced lease: concurrent requests
    // cannot bypass interval overlap detection.
    const overlappingSlot = await Slot.findOne({
      operatorId: operatorObjectId,
      date: input.date,
      status: { $in: OCCUPIED_SLOT_STATUSES },
      startTime: { $lt: input.endTime },
      endTime: { $gt: input.startTime },
    }).select("startTime endTime status");

    if (overlappingSlot) {
      throw new AppError(
        `Slot overlaps with an existing ${overlappingSlot.status} slot (${overlappingSlot.startTime}–${overlappingSlot.endTime}).`,
        409,
        "SLOT_OVERLAP",
      );
    }

    const slot = await Slot.create({
      operatorId: operatorObjectId,
      date: input.date,
      startTime: input.startTime,
      endTime: input.endTime,
      timezone: input.timezone,
      startAt: input.startAt,
      endAt: input.endAt,
      consultationModes: input.consultationModes,
      fee: input.fee,
      feeMinorUnits: input.feeMinorUnits,
      currency: input.currency,
      status: "AVAILABLE",
      scheduleFence: lease.fence,
    });

    try {
      // Post-write fencing check. If ownership changed during the insert, remove
      // exactly the document we created (identified by both id and fence) so a
      // stale owner can never leave an overlapping slot behind.
      await lease.renew();
    } catch (fencingError) {
      await Slot.deleteOne({ _id: slot._id, scheduleFence: lease.fence });
      throw fencingError;
    }

    return { slot: toSafeSlot(slot) };
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw new AppError(
        "A slot with the same date and time already exists for your account.",
        409,
        "SLOT_ALREADY_EXISTS",
      );
    }
    throw error;
  } finally {
    clearInterval(renewalTimer);
    await lease.release();
  }
}

export async function listPublicAvailableSlots(
  query: SlotListQuery,
): Promise<SlotListResponseData> {
  const filter: Record<string, unknown> = {
    status: "AVAILABLE",
    startAt: { $gt: new Date() },
  };

  if (query.date !== undefined) {
    filter["date"] = query.date;
  }

  if (query.operatorId !== undefined) {
    const operator = await User.findById(query.operatorId).select(
      "role isActive operatorApprovalStatus",
    );
    if (
      !operator ||
      operator.role !== "OPERATOR" ||
      !operator.isActive ||
      operator.operatorApprovalStatus !== "APPROVED"
    ) {
      throw new AppError(
        "Requested operator was not found or is not approved.",
        404,
        "OPERATOR_NOT_AVAILABLE",
      );
    }
    filter["operatorId"] = new Types.ObjectId(query.operatorId);
  } else {
    const approvedOperators = await User.find({
      role: "OPERATOR",
      isActive: true,
      operatorApprovalStatus: "APPROVED",
    }).select("_id");

    const approvedIds = approvedOperators.map((doc) => doc._id);
    if (approvedIds.length === 0) {
      return {
        slots: [],
        pagination: {
          page: query.page,
          limit: query.limit,
          total: 0,
          totalPages: 0,
          hasNextPage: false,
          hasPrevPage: false,
        },
      };
    }
    filter["operatorId"] = { $in: approvedIds };
  }

  const skip = (query.page - 1) * query.limit;
  const [slots, total] = await Promise.all([
    Slot.find(filter)
      .sort({ startAt: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit),
    Slot.countDocuments(filter),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    slots: slots.map(toSafeSlot),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: totalPages > 0 && query.page < totalPages,
      hasPrevPage: query.page > 1 && totalPages > 0,
    },
  };
}

export async function listOperatorOwnSlots(
  operatorId: string,
  query: SlotListQuery,
): Promise<SlotListResponseData> {
  const filter: Record<string, unknown> = {
    operatorId: new Types.ObjectId(operatorId),
  };

  if (query.date !== undefined) {
    filter["date"] = query.date;
  }

  if (query.status !== undefined) {
    filter["status"] = query.status;
  }

  const skip = (query.page - 1) * query.limit;
  const [slots, total] = await Promise.all([
    Slot.find(filter)
      .sort({ startAt: 1, _id: 1 })
      .skip(skip)
      .limit(query.limit),
    Slot.countDocuments(filter),
  ]);

  const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

  return {
    slots: slots.map(toSafeSlot),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages,
      hasNextPage: totalPages > 0 && query.page < totalPages,
      hasPrevPage: query.page > 1 && totalPages > 0,
    },
  };
}
