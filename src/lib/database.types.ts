/** Mirrors supabase/schema.sql. Update both together. */

export type LeadStatus = "NEW_LEAD" | "DROPPED_OFF" | "BOOKED" | "RETURNING";
export type VisitType = "NEW_CASE" | "FOLLOW_UP";
export type AppointmentStatus =
  | "PENDING_PAYMENT"
  | "CONFIRMED"
  | "RESCHEDULED"
  | "COMPLETED"
  | "EXPIRED";
export type ConfirmPaymentResult = "CONFIRMED" | "ALREADY_PROCESSED" | "NEEDS_NEW_SLOT" | "NOT_FOUND";
export type RescheduleResult = "OK" | "LIMIT_REACHED" | "TOO_LATE" | "SLOT_TAKEN" | "NOT_ALLOWED";

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Patient = {
  id: string;
  phone: string;
  full_name: string | null;
  age: number | null;
  gender: "M" | "F" | null;
  lead_status: LeadStatus;
  nudge_count: number;
  follow_up_date: string | null; // "2026-12-31"
  doctor_notes: string | null;
  last_message_at: string | null;
  last_nudge_at: string | null;
  bot_muted: boolean;
  created_at: string;
};

export type Case = {
  id: string;
  patient_id: string;
  case_number: string;
  opened_at: string;
  expires_at: string;
  status: "ACTIVE" | "EXPIRED";
};

export type Appointment = {
  id: string;
  booking_code: string; // "DKP-1001", assigned by the database
  patient_id: string;
  case_id: string | null;
  visit_type: VisitType;
  slot_start: string;
  slot_end: string;
  symptoms: string | null;
  has_report: boolean;
  status: AppointmentStatus;
  reschedule_count: number;
  razorpay_link_id: string | null;
  razorpay_payment_id: string | null;
  amount_inr: number;
  calendar_event_id: string | null;
  reminder_24h_sent: boolean;
  reminder_5m_sent: boolean;
  created_at: string;
};

export type BotSession = {
  phone: string;
  current_step: string | null;
  temp_data: Json;
  updated_at: string;
};

export type BotSettings = {
  id: number;
  bot_active: boolean;
  new_case_fee_inr: number;
  followup_fee_inr: number;
  slot_duration_mins: number;
  clinic_contact_number: string | null;
  working_days: number[];
  work_start: string;
  work_end: string;
};

export type AuditLog = {
  id: number;
  patient_id: string | null;
  entity_id: string | null;
  event_type: string;
  payload: Json | null;
  created_at: string;
};

export type WebhookEvent = {
  source: "whatsapp" | "razorpay";
  event_id: string;
  received_at: string;
};

type Relation<Column extends string, Target extends string> = {
  foreignKeyName: string;
  columns: [Column];
  isOneToOne: false;
  referencedRelation: Target;
  referencedColumns: ["id"];
};

type Table<Row, Required extends keyof Row, Relationships extends Relation<string, string>[] = []> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Row>;
  Update: Partial<Row>;
  Relationships: Relationships;
};

export type Database = {
  public: {
    Tables: {
      patients: Table<Patient, "phone">;
      cases: Table<Case, "patient_id" | "case_number", [Relation<"patient_id", "patients">]>;
      appointments: Table<
        Appointment,
        "patient_id" | "visit_type" | "slot_start" | "slot_end" | "amount_inr",
        [Relation<"patient_id", "patients">, Relation<"case_id", "cases">]
      >;
      bot_sessions: Table<BotSession, "phone">;
      bot_settings: Table<BotSettings, never>;
      audit_logs: Table<AuditLog, "event_type", [Relation<"patient_id", "patients">]>;
      webhook_events: Table<WebhookEvent, "source" | "event_id">;
    };
    Views: Record<never, never>;
    Functions: {
      capture_lead: {
        Args: { p_phone: string; p_profile_name?: string | null };
        Returns: { patient_id: string; is_new: boolean }[];
      };
      active_case: { Args: { p_patient_id: string }; Returns: string | null };
      expire_stale_holds: { Args: Record<never, never>; Returns: number };
      hold_slot: {
        Args: {
          p_patient_id: string;
          p_case_id: string | null;
          p_visit_type: VisitType;
          p_slot_start: string;
          p_slot_end: string;
          p_symptoms: string | null;
          p_has_report: boolean;
          p_amount_inr: number;
        };
        Returns: string | null;
      };
      confirm_payment: {
        Args: { p_appointment_id: string; p_payment_id: string };
        Returns: ConfirmPaymentResult;
      };
      claim_due_reminders: {
        Args: { p_limit?: number };
        Returns: {
          appointment_id: string;
          patient_id: string;
          phone: string;
          full_name: string | null;
          booking_code: string;
          slot_start: string;
        }[];
      };
      admin_kpis: {
        Args: { p_now?: string };
        Returns: { todays_calls: number; monthly_bookings: number; monthly_revenue_inr: number; unbooked_leads: number }[];
      };
      claim_due_nudges: {
        Args: { p_limit?: number };
        Returns: { patient_id: string; phone: string; full_name: string | null; nudge_number: number }[];
      };
      reschedule_appointment: {
        Args: { p_appointment_id: string; p_slot_start: string; p_slot_end: string };
        Returns: RescheduleResult;
      };
    };
  };
};
