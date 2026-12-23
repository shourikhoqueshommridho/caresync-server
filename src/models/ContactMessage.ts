import { Schema, model, type HydratedDocument } from "mongoose";
import {
  CONTACT_CATEGORIES,
  CONTACT_MESSAGE_STATUSES,
  type ContactCategory,
  type ContactMessageStatus,
} from "../types/contact";

export interface IContactMessage {
  fullName: string;
  email: string;
  subject: string;
  message: string;
  category: ContactCategory;
  status: ContactMessageStatus;
  createdAt: Date;
  updatedAt: Date;
}

export type ContactMessageDocument = HydratedDocument<IContactMessage>;

const contactMessageSchema = new Schema<IContactMessage>(
  {
    fullName: {
      type: String,
      required: [true, "Full name is required."],
      trim: true,
      minlength: [2, "Full name must be at least 2 characters."],
      maxlength: [100, "Full name cannot exceed 100 characters."],
    },
    email: {
      type: String,
      required: [true, "Email address is required."],
      lowercase: true,
      trim: true,
      maxlength: [254, "Email address cannot exceed 254 characters."],
    },
    subject: {
      type: String,
      required: [true, "Subject is required."],
      trim: true,
      minlength: [3, "Subject must be at least 3 characters."],
      maxlength: [150, "Subject cannot exceed 150 characters."],
    },
    message: {
      type: String,
      required: [true, "Message is required."],
      trim: true,
      minlength: [10, "Message must be at least 10 characters."],
      maxlength: [2000, "Message cannot exceed 2000 characters."],
    },
    category: {
      type: String,
      enum: CONTACT_CATEGORIES,
      default: "GENERAL_INQUIRY",
      required: true,
    },
    status: {
      type: String,
      enum: CONTACT_MESSAGE_STATUSES,
      default: "NEW",
      required: true,
      index: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret["__v"];
        return ret;
      },
    },
  },
);

contactMessageSchema.index({ status: 1, createdAt: -1 });

export const ContactMessage = model<IContactMessage>("ContactMessage", contactMessageSchema);
