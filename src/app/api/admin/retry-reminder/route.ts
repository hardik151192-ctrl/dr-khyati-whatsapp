import { getReminderTarget, markReminderSent } from "@/lib/admin/data";
import { preCallReminder } from "@/lib/jobs/notify";
import { logEvent } from "@/lib/supabase";
import { getAdmin } from "@/lib/supabase-auth";

/**
 * POST { appointment_id }: re-sends appointment_ready_5min now.
 * The proxy already turns away visitors who are not signed in; this checks again.
 */
export async function POST(request: Request): Promise<Response> {
  if (!(await getAdmin())) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { appointment_id?: unknown } | null;
  const id = typeof body?.appointment_id === "string" ? body.appointment_id : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "appointment_id is required" }, { status: 400 });

  const appt = await getReminderTarget(id);
  if (!appt) return Response.json({ error: "Appointment not found" }, { status: 404 });
  if (appt.status !== "CONFIRMED" && appt.status !== "RESCHEDULED") {
    return Response.json({ error: "Only confirmed appointments get reminders" }, { status: 409 });
  }

  const ids = { patientId: appt.patient.id, entityId: appt.id };
  try {
    await preCallReminder({
      patientId: appt.patient.id,
      phone: appt.patient.phone,
      fullName: appt.patient.full_name,
      start: new Date(appt.slot_start),
    });
  } catch (error) {
    await logEvent("MANUAL_REMINDER_FAILED", { booking_code: appt.booking_code, error: String(error) }, ids);
    return Response.json({ error: "WhatsApp did not accept the reminder. See Settings › Logs." }, { status: 502 });
  }
  await markReminderSent(appt.id);
  await logEvent("MANUAL_REMINDER_RETRIED", { booking_code: appt.booking_code }, ids);
  return Response.json({ ok: true });
}
