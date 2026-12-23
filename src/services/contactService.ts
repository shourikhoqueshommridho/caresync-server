import { Types } from "mongoose";
import { ContactMessage } from "../models/ContactMessage";
import type {
  ContactCategory,
  ContactMessageStatus,
  ContactSubmissionResponseData,
  CreateContactMessageInput,
} from "../types/contact";
import { AppError } from "../utils/appError";

export interface PersistedContactRecord {
  _id: Types.ObjectId | string;
  category: ContactCategory;
  status: ContactMessageStatus;
  createdAt: Date;
}

export type ContactMessageCreator = (
  input: CreateContactMessageInput,
) => Promise<PersistedContactRecord>;

const defaultCreator: ContactMessageCreator = async (input) => {
  const created = await ContactMessage.create({
    fullName: input.fullName,
    email: input.email,
    subject: input.subject,
    message: input.message,
    category: input.category,
    status: "NEW",
  });

  return {
    _id: created._id as Types.ObjectId,
    category: created.category,
    status: created.status,
    createdAt: created.createdAt,
  };
};

export async function createContactMessage(
  input: CreateContactMessageInput,
  creator: ContactMessageCreator = defaultCreator,
): Promise<ContactSubmissionResponseData> {
  let saved: PersistedContactRecord;
  try {
    saved = await creator(input);
  } catch {
    // Do not leak internal database details or log message content.
    throw new AppError(
      "Unable to save your message right now. Please try again later.",
      500,
      "CONTACT_PERSISTENCE_FAILED",
    );
  }

  return {
    id: saved._id.toString(),
    category: saved.category,
    status: saved.status,
    createdAt: saved.createdAt.toISOString(),
  };
}
