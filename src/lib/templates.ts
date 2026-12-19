/**
 * Message templates approved in WhatsApp Manager. Names, {{n}} order and
 * buttons must match what was submitted to Meta; see CLAUDE.md "WhatsApp templates".
 */
export const TEMPLATE_LANGUAGE = process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || "en";

export const TEMPLATES = {
  /** {{1}} name, {{2}} booking ID, {{3}} case ID, {{4}} date and time (IST). Quick reply: Reschedule */
  bookingConfirmed: "booking_confirmed_dr_khyati",
  /** {{1}} name, {{2}} booking ID, {{3}} new date and time (IST) */
  rescheduled: "booking_rescheduled_dr_khyati",
  /** {{1}} name, {{2}} time (IST) */
  ready5min: "appointment_ready_5min",
  /** {{1}} name. Optional quick reply: Book Now */
  healthNudge: "health_nudge_followup",
} as const;
