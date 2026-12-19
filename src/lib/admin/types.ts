import type { AppointmentStatus, AuditLog, BotSettings, LeadStatus, Patient, VisitType } from "../database.types";

/** Shapes the dashboard sends to the browser: only what the screens show. */

export type Kpis = {
  todays_calls: number;
  monthly_bookings: number;
  monthly_revenue_inr: number;
  unbooked_leads: number;
};

export type AppointmentRow = {
  id: string;
  booking_code: string;
  status: AppointmentStatus;
  visit_type: VisitType;
  slot_start: string;
  slot_end: string;
  symptoms: string | null;
  has_report: boolean;
  reschedule_count: number;
  amount_inr: number;
  paid: boolean;
  reminder_5m_sent: boolean;
  case_number: string | null;
  patient: Pick<Patient, "id" | "full_name" | "phone" | "age" | "gender">;
};

export type LeadRow = {
  id: string;
  full_name: string | null;
  phone: string;
  lead_status: LeadStatus;
  nudge_count: number;
  follow_up_date: string | null;
  last_message_at: string | null;
  last_nudge_at: string | null;
  created_at: string;
};

export type LogRow = AuditLog & { patient: { full_name: string | null; phone: string } | null };

export type PatientDetails = {
  patient: Patient;
  activeCase: { case_number: string; opened_at: string; expires_at: string } | null;
  appointments: Pick<AppointmentRow, "id" | "booking_code" | "status" | "visit_type" | "slot_start" | "amount_inr">[];
  timeline: LogRow[];
};

export type DashboardData = {
  now: string; // server time the data was loaded, so every filter agrees on "today"
  kpis: Kpis;
  appointments: AppointmentRow[];
  leads: LeadRow[];
  settings: BotSettings;
  logs: LogRow[];
};

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };
