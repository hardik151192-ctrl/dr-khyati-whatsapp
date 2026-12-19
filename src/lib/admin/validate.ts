import { fromDateKeyIST } from "../time";

/** Checks dashboard form input before it reaches the database. */

export type SettingsInput = {
  slot_duration_mins: number;
  clinic_contact_number: string;
};

export type FeesInput = {
  new_case_fee_inr: number;
  followup_fee_inr: number;
};

/** Razorpay takes ₹1 and up; the ceiling catches a slipped extra zero or two. */
export const FEE_MIN_INR = 1;
export const FEE_MAX_INR = 100000;

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function wholeNumber(value: unknown, label: string, min: number, max: number): Result<number> {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim());
  if (!Number.isInteger(n) || n < min || n > max) {
    return { ok: false, error: `${label} must be a whole number from ${min} to ${max}.` };
  }
  return { ok: true, value: n };
}

/**
 * Booking fees in whole rupees. A field left out keeps its value from
 * `current`, so the API can change one fee at a time.
 */
export function parseFees(input: Record<string, unknown>, current?: FeesInput): Result<FeesInput> {
  const given = (key: keyof FeesInput) => input[key] !== undefined && input[key] !== null && input[key] !== "";
  if (!given("new_case_fee_inr") && !given("followup_fee_inr")) {
    return { ok: false, error: "Give new_case_fee_inr and/or followup_fee_inr." };
  }
  const value = {} as FeesInput;
  for (const [key, label] of [
    ["new_case_fee_inr", "New case fee"],
    ["followup_fee_inr", "Follow-up fee"],
  ] as const) {
    if (!given(key)) {
      if (!current) return { ok: false, error: `${label} is required.` };
      value[key] = current[key];
      continue;
    }
    const n = wholeNumber(input[key], `${label} (₹)`, FEE_MIN_INR, FEE_MAX_INR);
    if (!n.ok) return n;
    value[key] = n.value;
  }
  return { ok: true, value };
}

export function parseSettings(input: Record<string, unknown>): Result<SettingsInput> {
  const slot = wholeNumber(input.slot_duration_mins, "Slot duration", 5, 120);
  if (!slot.ok) return slot;
  const contact = String(input.clinic_contact_number ?? "").trim();
  if (!/^\+?[0-9][0-9 \-]{6,18}[0-9]$/.test(contact)) {
    return { ok: false, error: "Clinic contact number should look like +91 98765 43210." };
  }
  return {
    ok: true,
    value: {
      slot_duration_mins: slot.value,
      clinic_contact_number: contact,
    },
  };
}

export const MAX_NOTES = 5000;

export function parseNotes(
  notes: unknown,
  followUpDate: unknown,
): Result<{ doctor_notes: string | null; follow_up_date: string | null }> {
  const text = String(notes ?? "").trim();
  if (text.length > MAX_NOTES) return { ok: false, error: `Notes are limited to ${MAX_NOTES} characters.` };
  const date = String(followUpDate ?? "").trim();
  if (date && !fromDateKeyIST(date)) return { ok: false, error: "Follow-up date is not a valid date." };
  return { ok: true, value: { doctor_notes: text || null, follow_up_date: date || null } };
}
