import { Types } from "mongoose";
import { Appointment } from "../models/Appointment";
import { Slot, toSafeSlot, type SlotDocument } from "../models/Slot";
import type { SlotResponseData } from "../types/booking";
import { AppError } from "../utils/appError";
import { ACTIVE_APPOINTMENT_STATUSES } from "../utils/appointmentLifecycle";
import { validateUpdateSlotInput } from "../utils/slotManagementValidator";
import { acquireScheduleLock } from "./slotService";

const OCCUPIED_SLOT_STATUSES = ["AVAILABLE", "RESERVED", "BOOKED"] as const;
const MUTABLE_SLOT_STATUSES = ["AVAILABLE", "BLOCKED"] as const;

async function loadManageableSlot(operatorId: Types.ObjectId, slotId: string): Promise<SlotDocument> {
  const slot = await Slot.findById(slotId);
  if (!slot) {
    throw new AppError("Slot not found.", 404, "SLOT_NOT_FOUND");
  }
  if (slot.operatorId.toString() !== operatorId.toString()) {
    throw new AppError("You can only manage your own slots.", 403, "FORBIDDEN");
  }
  if (!(MUTABLE_SLOT_STATUSES as readonly string[]).includes(slot.status)) {
    throw new AppError(
      `Slots in status "${slot.status}" cannot be modified or deactivated.`,
      409,
      "SLOT_NOT_MUTABLE",
    );
  }
  const activeAppointment = await Appointment.exists({
    slotId: slot._id,
    status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
  });
  if (activeAppointment) {
    throw new AppError("This slot has an active appointment and cannot be modified.", 409, "SLOT_HAS_APPOINTMENT");
  }
  return slot;
}

function originalValues(slot: SlotDocument): Record<string, unknown> {
  return {
    startTime: slot.startTime,
    endTime: slot.endTime,
    timezone: slot.timezone,
    startAt: slot.startAt,
    endAt: slot.endAt,
    fee: slot.fee,
    feeMinorUnits: slot.feeMinorUnits,
    consultationModes: [...slot.consultationModes],
    status: slot.status,
    ...(slot.scheduleFence !== undefined ? { scheduleFence: slot.scheduleFence } : {}),
  };
}

interface FencedUpdateOptions {
  buildSet: (fence: number) => Record<string, unknown>;
  /** Runs after lease validation and before the write, inside the critical section. */
  beforeWrite: () => Promise<void>;
}

async function runFencedUpdate(
  slot: SlotDocument,
  operatorId: Types.ObjectId,
  options: FencedUpdateOptions,
): Promise<SlotResponseData> {
  const lease = await acquireScheduleLock(operatorId, slot.date);
  const timer = setInterval(() => {
    void lease.renew().catch(() => undefined);
  }, 10_000);
  timer.unref();

  const previous = originalValues(slot);
  try {
    await lease.renew();
    await options.beforeWrite();

    const updated = await Slot.findOneAndUpdate(
      {
        _id: slot._id,
        operatorId,
        status: { $in: [...MUTABLE_SLOT_STATUSES] },
      },
      { $set: options.buildSet(lease.fence) },
      { new: true, runValidators: true },
    );
    if (!updated) {
      throw new AppError("Slot is no longer available for modification.", 409, "SLOT_NOT_MUTABLE");
    }

    try {
      await lease.renew();
    } catch (error) {
      // Restore only this generation's write. A newer owner's fence prevents
      // the conditional restore from touching their data.
      const restore: Record<string, unknown> = { $set: previous };
      if (slot.scheduleFence === undefined) {
        restore["$unset"] = { scheduleFence: 1 };
      }
      await Slot.updateOne({ _id: slot._id, scheduleFence: lease.fence }, restore);
      throw error;
    }

    return { slot: toSafeSlot(updated) };
  } finally {
    clearInterval(timer);
    await lease.release();
  }
}

async function assertNoOverlap(
  operatorId: Types.ObjectId,
  slot: SlotDocument,
  startTime: string,
  endTime: string,
): Promise<void> {
  const overlapping = await Slot.findOne({
    operatorId,
    date: slot.date,
    _id: { $ne: slot._id },
    status: { $in: [...OCCUPIED_SLOT_STATUSES] },
    startTime: { $lt: endTime },
    endTime: { $gt: startTime },
  }).select("startTime endTime");
  if (overlapping) {
    throw new AppError(
      `Slot overlaps with an existing slot (${overlapping.startTime}–${overlapping.endTime}).`,
      409,
      "SLOT_OVERLAP",
    );
  }
}

export async function updateOperatorSlot(
  operatorId: string,
  slotId: string,
  body: unknown,
): Promise<SlotResponseData> {
  const operatorObjectId = new Types.ObjectId(operatorId);
  const slot = await loadManageableSlot(operatorObjectId, slotId);
  const input = validateUpdateSlotInput(body, slot.date);
  if (Object.keys(input).length === 0) {
    throw new AppError("No updatable fields were provided.", 400, "VALIDATION_ERROR");
  }

  const timeChanged = input.startTime !== undefined || input.endTime !== undefined;
  const newStart = input.startTime ?? slot.startTime;
  const newEnd = input.endTime ?? slot.endTime;

  return runFencedUpdate(slot, operatorObjectId, {
    buildSet: (fence) => ({ ...input, scheduleFence: fence }),
    beforeWrite: async () => {
      if (timeChanged) {
        await assertNoOverlap(operatorObjectId, slot, newStart, newEnd);
      }
    },
  });
}

/** Safe alternative to hard deletion: deactivate an available slot only. */
export async function deactivateOperatorSlot(
  operatorId: string,
  slotId: string,
): Promise<SlotResponseData> {
  const operatorObjectId = new Types.ObjectId(operatorId);
  const slot = await loadManageableSlot(operatorObjectId, slotId);

  return runFencedUpdate(slot, operatorObjectId, {
    buildSet: (fence) => ({ status: "BLOCKED", scheduleFence: fence }),
    beforeWrite: async () => undefined,
  });
}
