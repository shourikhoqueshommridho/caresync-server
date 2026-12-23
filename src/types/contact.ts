export const CONTACT_CATEGORIES = [
  "APPOINTMENT_SUPPORT",
  "PAYMENT_ISSUES",
  "TECHNICAL_SUPPORT",
  "GENERAL_INQUIRY",
] as const;

export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];

export const CONTACT_MESSAGE_STATUSES = [
  "NEW",
  "IN_REVIEW",
  "RESOLVED",
] as const;

export type ContactMessageStatus = (typeof CONTACT_MESSAGE_STATUSES)[number];

export interface CreateContactMessageInput {
  fullName: string;
  email: string;
  subject: string;
  message: string;
  category: ContactCategory;
}

export interface ContactSubmissionResponseData {
  id: string;
  category: ContactCategory;
  status: ContactMessageStatus;
  createdAt: string;
}
