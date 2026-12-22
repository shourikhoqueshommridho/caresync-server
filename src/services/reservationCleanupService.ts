import { Types } from "mongoose";
import { Appointment } from "../models/Appointment";
import { Slot } from "../models/Slot";
import {
  ACTIVE_APPOINTMENT_STATUSES,
  buildPendingPaymentExpiryFilter,
} from "../utils/appointmentLifecycle";

export interface CleanupResult {
  expiredAppointments: number;
  releasedOrphanedSlots: number;
}

const CLEANUP_BATCH_SIZE = 100;

async function releaseSlotIfOwned(
  slotId: Types.ObjectId,
  reservationToken: string,
): Promise<boolean> {
  // A confirmed/completed appointment must always keep its slot. This makes a
  // late cleanup sweep harmless even if a payment transition just completed.
  const activeAppointment = await Appointment.exists({
    slotId,
    status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
  });
  if (activeAppointment) {
    return false;
  }

  const result = await Slot.updateOne(
    {
      _id: slotId,
      status: "RESERVED",
      reservationToken,
    },
    {
      $set: { status: "AVAILABLE" },
      $unset: {
        reservationToken: 1,
        reservedAt: 1,
        reservationExpiresAt: 1,
      },
    },
  );

  return result.modifiedCount > 0;
}

/**
 * Releases an expired reservation or orphaned RESERVED hold for a single slot.
 * Safe to invoke lazily before booking attempts.
 */
export async function releaseExpiredReservationsForSlot(
  slotId: string,
  now = new Date(),
): Promise<void> {
  if (!Types.ObjectId.isValid(slotId)) {
    return;
  }

  const slotObjectId = new Types.ObjectId(slotId);

  // 1. Expire any overdue PENDING_PAYMENT appointment for this slot and release its token-owned hold.
  const expiredAppointment = await Appointment.findOneAndUpdate(
    buildPendingPaymentExpiryFilter({
      slotId: slotObjectId,
      reservationExpiresAt: { $lte: now },
    }),
    {
      $set: { status: "EXPIRED" },
    },
    {
      returnDocument: "after",
      projection: { slotId: 1, reservationToken: 1 },
    },
  ).select("+reservationToken");

  if (expiredAppointment?.reservationToken) {
    const stillExpired = await Appointment.exists({
      _id: expiredAppointment._id,
      status: "EXPIRED",
    });
    if (stillExpired) {
      await releaseSlotIfOwned(
        expiredAppointment.slotId,
        expiredAppointment.reservationToken,
      );
    }
    return;
  }

  // 2. Recover an orphaned RESERVED slot left behind by a crash between
  // Slot reservation and Appointment creation.
  const orphanedSlot = await Slot.findOne({
    _id: slotObjectId,
    status: "RESERVED",
    reservationExpiresAt: { $lte: now },
  }).select("+reservationToken");

  if (!orphanedSlot?.reservationToken) {
    return;
  }

  const hasActiveAppointment = await Appointment.exists({
    slotId: orphanedSlot._id,
    status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
  });

  if (!hasActiveAppointment) {
    await releaseSlotIfOwned(
      orphanedSlot._id as Types.ObjectId,
      orphanedSlot.reservationToken,
    );
  }
}

/**
 * Idempotent, MongoDB-backed sweep that recovers both expired PENDING_PAYMENT
 * appointments and orphaned RESERVED slots (including after server restarts).
 */
export async function cleanupExpiredReservations(
  now = new Date(),
): Promise<CleanupResult> {
  let expiredAppointments = 0;
  let releasedOrphanedSlots = 0;

  // Step 1: Transition expired PENDING_PAYMENT appointments to EXPIRED and release matching slots.
  const overdueAppointments = await Appointment.find(
    buildPendingPaymentExpiryFilter({ reservationExpiresAt: { $lte: now } }),
  )
    .select("_id")
    .limit(CLEANUP_BATCH_SIZE);

  for (const candidate of overdueAppointments) {
    const expired = await Appointment.findOneAndUpdate(
      buildPendingPaymentExpiryFilter({
        _id: candidate._id,
        reservationExpiresAt: { $lte: now },
      }),
      {
        $set: { status: "EXPIRED" },
      },
      {
        returnDocument: "after",
        projection: { slotId: 1, reservationToken: 1 },
      },
    ).select("+reservationToken");

    if (expired) {
      expiredAppointments += 1;
      const stillExpired = await Appointment.exists({
        _id: expired._id,
        status: "EXPIRED",
      });
      if (stillExpired && expired.reservationToken) {
        await releaseSlotIfOwned(expired.slotId, expired.reservationToken);
      }
    }
  }

  // Step 2: Release orphaned RESERVED slots with no active appointment (e.g., mid-request crash).
  const overdueSlots = await Slot.find({
    status: "RESERVED",
    reservationExpiresAt: { $lte: now },
  })
    .select("+reservationToken")
    .limit(CLEANUP_BATCH_SIZE);

  for (const slot of overdueSlots) {
    if (!slot.reservationToken) {
      continue;
    }

    const activeAppointmentExists = await Appointment.exists({
      slotId: slot._id,
      status: { $in: [...ACTIVE_APPOINTMENT_STATUSES] },
    });

    if (activeAppointmentExists) {
      continue;
    }

    const released = await releaseSlotIfOwned(
      slot._id as Types.ObjectId,
      slot.reservationToken,
    );
    if (released) {
      releasedOrphanedSlots += 1;
    }
  }

  return { expiredAppointments, releasedOrphanedSlots };
}
