export const CONSULTATION_MODES = ["video", "in-person"] as const;
export type ConsultationMode = (typeof CONSULTATION_MODES)[number];

export const SUPPORTED_CURRENCIES = ["USD", "BDT", "EUR", "GBP"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export const SLOT_STATUSES = ["AVAILABLE", "RESERVED", "BOOKED", "BLOCKED"] as const;
export type SlotStatus = (typeof SLOT_STATUSES)[number];

export const APPOINTMENT_STATUSES = [
  "PENDING_PAYMENT",
  "CONFIRMED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
  "EXPIRED",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const TRANSITIONABLE_APPOINTMENT_STATUSES = [
  "IN_PROGRESS",
  "COMPLETED",
] as const;
export type TransitionableAppointmentStatus =
  (typeof TRANSITIONABLE_APPOINTMENT_STATUSES)[number];

export const PAYMENT_STATUSES = [
  "UNPAID",
  "PENDING",
  "PAID",
  "FAILED",
  "REFUNDED",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface SafeSlot {
  id: string;
  operatorId: string;
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  startAt: string;
  endAt: string;
  consultationModes: ConsultationMode[];
  fee: number;
  feeMinorUnits: number;
  currency: SupportedCurrency;
  status: SlotStatus;
  reservationExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SafeAppointment {
  id: string;
  patientId: string;
  operatorId: string;
  slotId: string;
  consultationMode: ConsultationMode;
  consultationModes?: ConsultationMode[];
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  startAt: string;
  endAt: string;
  patientName: string;
  patientEmail: string;
  patientPhone: string;
  reason: string;
  fee: number;
  feeMinorUnits: number;
  currency: SupportedCurrency;
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  reservationExpiresAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSlotInput {
  date: string;
  startTime: string;
  endTime: string;
  timezone: string;
  startAt: Date;
  endAt: Date;
  consultationModes: ConsultationMode[];
  fee: number;
  feeMinorUnits: number;
  currency: SupportedCurrency;
}

export interface SlotListQuery {
  operatorId?: string;
  date?: string;
  status?: SlotStatus;
  page: number;
  limit: number;
}

export interface CreateAppointmentInput {
  operatorId: string;
  slotId: string;
  consultationMode: ConsultationMode;
  consultationModes?: ConsultationMode[];
  date: string;
  startTime: string;
  patientName: string;
  patientEmail: string;
  patientPhone: string;
  reason: string;
}

export interface TransitionAppointmentStatusInput {
  status: TransitionableAppointmentStatus;
}

export interface AppointmentListQuery {
  page: number;
  limit: number;
  status?: AppointmentStatus;
  date?: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface SlotListResponseData {
  slots: SafeSlot[];
  pagination: PaginationMeta;
}

export interface SlotResponseData {
  slot: SafeSlot;
}

export interface AppointmentListResponseData {
  appointments: SafeAppointment[];
  pagination: PaginationMeta;
}

export interface AppointmentResponseData {
  appointment: SafeAppointment;
}
