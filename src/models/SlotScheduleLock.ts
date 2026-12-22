import { Schema, model, type HydratedDocument, type Types } from "mongoose";

export interface ISlotScheduleLock {
  operatorId: Types.ObjectId;
  date: string; // YYYY-MM-DD
  lockOwner: string;
  lockUntil: Date;
  // Monotonic fencing token. Incremented atomically on every successful
  // acquisition so a holder of an older token can never renew, release, or
  // validate a write after a newer request has taken over the lease.
  fence: number;
}

export type SlotScheduleLockDocument = HydratedDocument<ISlotScheduleLock>;

const slotScheduleLockSchema = new Schema<ISlotScheduleLock>(
  {
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    date: {
      type: String,
      required: true,
      match: [/^\d{4}-\d{2}-\d{2}$/, "Date must use YYYY-MM-DD format."],
    },
    lockOwner: {
      type: String,
      required: true,
    },
    lockUntil: {
      type: Date,
      required: true,
    },
    fence: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "Fence token cannot be negative."],
      validate: {
        validator: (value: number) => Number.isSafeInteger(value),
        message: "Fence token must be a safe integer.",
      },
    },
  },
  {
    versionKey: false,
  },
);

// Guarantees at most one serialization lock document per operator per date.
slotScheduleLockSchema.index({ operatorId: 1, date: 1 }, { unique: true });

export const SlotScheduleLock = model<ISlotScheduleLock>(
  "SlotScheduleLock",
  slotScheduleLockSchema,
);
