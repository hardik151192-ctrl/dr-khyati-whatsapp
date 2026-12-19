"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import {
  completeAppointment,
  loadAuditLogs,
  loadPatientDetails,
  saveClinicSettings,
  updateBookingFees,
  savePatientNotes,
  setBotActive,
} from "@/lib/admin/data";
import type { ActionResult, LogRow, PatientDetails } from "@/lib/admin/types";
import { parseFees, parseNotes, parseSettings } from "@/lib/admin/validate";
import { authClient, getAdmin } from "@/lib/supabase-auth";

/**
 * Server actions for /admin. Each one checks the signed-in user itself:
 * a server action is a public POST endpoint, whatever the UI shows.
 */

async function requireAdmin(): Promise<void> {
  if (!(await getAdmin())) redirect("/admin/login");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const failure = (error: unknown): ActionResult => {
  console.error("Admin action failed", error);
  return { ok: false, error: "Something went wrong. Please try again." };
};

// --- Login --------------------------------------------------------------------

export type LoginState = { error?: string; email?: string };

/** Turns a Supabase sign-in error into a sentence the doctor can act on. */
function loginErrorMessage(error: { code?: string; status?: number; message?: string } | null): string {
  switch (error?.code) {
    case "invalid_credentials":
      return "Wrong email or password.";
    case "email_not_confirmed":
      return "This account's email is not confirmed yet. In Supabase › Authentication › Users, add the user again with \"Auto Confirm User\" ticked.";
    case "user_banned":
      return "This account is blocked in Supabase.";
    case "over_request_rate_limit":
      return "Too many tries. Wait a minute and try again.";
  }
  if (error?.status === 401 || /api key/i.test(error?.message ?? "")) {
    return "Supabase rejected the app's key. Check NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local, then restart npm run dev.";
  }
  if (!error?.status) {
    return "Could not reach Supabase. Check NEXT_PUBLIC_SUPABASE_URL in .env.local and your internet, then restart npm run dev.";
  }
  return "Sign-in failed. The exact reason is shown in the terminal running the app.";
}

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return { error: "Enter your email and password.", email };

  const supabase = await authClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    // The real reason goes to the server terminal; the page gets a plain one.
    console.error("[login] Supabase refused sign-in:", error?.code ?? "", error?.status ?? "", error?.message ?? "no user");
    return { error: loginErrorMessage(error), email };
  }

  // Same rule as getAdmin(), checked on the user Supabase just signed in.
  if (data.user.email?.toLowerCase() !== process.env.ADMIN_EMAIL?.trim().toLowerCase()) {
    await supabase.auth.signOut();
    return { error: "This account does not have access to the clinic dashboard.", email };
  }
  redirect("/admin");
}

export async function logout(): Promise<void> {
  await (await authClient()).auth.signOut();
  redirect("/admin/login");
}

// --- Appointments and patients ------------------------------------------------

export async function markCompleted(appointmentId: string): Promise<ActionResult> {
  await requireAdmin();
  if (!UUID.test(appointmentId)) return { ok: false, error: "Unknown appointment." };
  try {
    const done = await completeAppointment(appointmentId);
    if (!done) return { ok: false, error: "Only confirmed or rescheduled appointments can be marked completed." };
    refresh();
    return { ok: true, message: "Marked as completed." };
  } catch (error) {
    return failure(error);
  }
}

export async function getPatientDetails(patientId: string): Promise<PatientDetails | null> {
  await requireAdmin();
  if (!UUID.test(patientId)) return null;
  return loadPatientDetails(patientId);
}

export async function saveNotes(patientId: string, notes: string, followUpDate: string): Promise<ActionResult> {
  await requireAdmin();
  if (!UUID.test(patientId)) return { ok: false, error: "Unknown patient." };
  const parsed = parseNotes(notes, followUpDate);
  if (!parsed.ok) return parsed;
  try {
    await savePatientNotes(patientId, parsed.value);
    refresh();
    return { ok: true, message: "Notes saved." };
  } catch (error) {
    return failure(error);
  }
}

// --- Settings -----------------------------------------------------------------

export async function toggleBot(active: boolean): Promise<ActionResult> {
  await requireAdmin();
  try {
    await setBotActive(active);
    refresh();
    return { ok: true, message: active ? "Bot is active." : "Bot is paused." };
  } catch (error) {
    return failure(error);
  }
}

export async function saveSettings(input: Record<string, string>): Promise<ActionResult> {
  await requireAdmin();
  const parsed = parseSettings(input);
  if (!parsed.ok) return parsed;
  try {
    await saveClinicSettings(parsed.value);
    refresh();
    return { ok: true, message: "Settings saved." };
  } catch (error) {
    return failure(error);
  }
}

export async function saveFees(input: Record<string, string>): Promise<ActionResult> {
  await requireAdmin();
  const parsed = parseFees(input);
  if (!parsed.ok) return parsed;
  try {
    const result = await updateBookingFees(parsed.value);
    refresh();
    return { ok: true, message: result.changed ? "Booking fees saved." : "Fees are unchanged." };
  } catch (error) {
    return failure(error);
  }
}

export async function getAuditLogs(eventType: string): Promise<LogRow[]> {
  await requireAdmin();
  return loadAuditLogs(/^[A-Z0-9_]{1,64}$/.test(eventType) ? eventType : undefined);
}
