export const PRESCRIPTION_ELIGIBLE_APPOINTMENT_STATUSES = [
  "IN_PROGRESS",
  "COMPLETED",
] as const;

export const CONSULTATION_NOTE_ELIGIBLE_APPOINTMENT_STATUSES = [
  "IN_PROGRESS",
  "COMPLETED",
] as const;

export const MAX_PRESCRIPTION_MEDICINES = 30;

export interface PrescriptionMedicine {
  name: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions?: string;
}

export interface CreatePrescriptionInput {
  diagnosis: string;
  medicines: PrescriptionMedicine[];
  additionalAdvice?: string;
}

export interface SafePrescription {
  id: string;
  appointmentId: string;
  patientId: string;
  operatorId: string;
  diagnosis: string;
  medicines: PrescriptionMedicine[];
  additionalAdvice?: string;
  prescribedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface PrescriptionDetailData {
  prescription: SafePrescription;
  patient: {
    name: string;
  };
  doctor: {
    name: string;
    designation?: string;
  };
  appointment: {
    id: string;
    date: string;
    startTime: string;
    endTime: string;
    timezone: string;
    consultationMode: string;
    status: string;
  };
}

export interface CreateConsultationNoteInput {
  chiefComplaint: string;
  symptoms: string;
  clinicalObservations: string;
  diagnosis: string;
  treatmentPlan: string;
  followUpInstructions: string;
  additionalNotes?: string;
}

export interface SafeConsultationNote {
  id: string;
  appointmentId: string;
  patientId: string;
  operatorId: string;
  chiefComplaint: string;
  symptoms: string;
  clinicalObservations: string;
  diagnosis: string;
  treatmentPlan: string;
  followUpInstructions: string;
  additionalNotes?: string;
  consultationDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConsultationNoteDetailData {
  note: SafeConsultationNote;
  patient: {
    name: string;
  };
  doctor: {
    name: string;
    designation?: string;
  };
  appointment: {
    id: string;
    date: string;
    startTime: string;
    endTime: string;
    timezone: string;
    consultationMode: string;
    status: string;
  };
}

export interface ConsultationNotePdfData extends ConsultationNoteDetailData {
  documentNumber: string;
  generatedAt: string;
}
