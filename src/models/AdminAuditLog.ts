import { Schema, model, type ClientSession, type HydratedDocument, type Types } from "mongoose";

export interface IAdminAuditLog {
  actorId: Types.ObjectId;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

export type AdminAuditLogDocument = HydratedDocument<IAdminAuditLog>;

const adminAuditLogSchema = new Schema<IAdminAuditLog>(
  {
    actorId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    action: {
      type: String,
      required: true,
      trim: true,
      maxlength: [100, "Action is too long."],
    },
    targetType: {
      type: String,
      required: true,
      trim: true,
      maxlength: [50, "Target type is too long."],
    },
    targetId: {
      type: String,
      required: true,
      trim: true,
      maxlength: [100, "Target id is too long."],
    },
    details: {
      type: Schema.Types.Mixed,
    },
  },
  { timestamps: true },
);

adminAuditLogSchema.index({ createdAt: -1 });
adminAuditLogSchema.index({ actorId: 1, createdAt: -1 });

export const AdminAuditLog = model<IAdminAuditLog>("AdminAuditLog", adminAuditLogSchema);

export async function recordAdminAction(
  actorId: Types.ObjectId,
  action: string,
  targetType: string,
  targetId: string,
  details?: Record<string, unknown>,
  session?: ClientSession,
): Promise<void> {
  const entry: IAdminAuditLog = {
    actorId,
    action,
    targetType,
    targetId,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  if (details !== undefined) {
    entry.details = details;
  }
  if (session) {
    await AdminAuditLog.create([entry], { session });
  } else {
    await AdminAuditLog.create(entry);
  }
}
