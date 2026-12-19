import { getBookingFees, updateBookingFees } from "@/lib/admin/data";
import { parseFees } from "@/lib/admin/validate";
import { getAdmin } from "@/lib/supabase-auth";

/**
 * Booking amounts (whole rupees) that the WhatsApp bot quotes and charges.
 *
 *   GET  /api/admin/booking-fees  -> { new_case_fee_inr, followup_fee_inr, currency }
 *   PUT  /api/admin/booking-fees  { new_case_fee_inr?, followup_fee_inr? }
 *
 * PUT (or PATCH) changes the fees given and keeps the other. The new amount
 * applies to bookings priced from now on; payment links already sent keep theirs.
 * Only the signed-in doctor may call this (the proxy checks too).
 */

const unauthorized = () => Response.json({ error: "Unauthorized" }, { status: 401 });
const view = (fees: { new_case_fee_inr: number; followup_fee_inr: number }) => ({ ...fees, currency: "INR" });

export async function GET(): Promise<Response> {
  if (!(await getAdmin())) return unauthorized();
  try {
    return Response.json(view(await getBookingFees()));
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Could not load fees" }, { status: 500 });
  }
}

export async function PUT(request: Request): Promise<Response> {
  if (!(await getAdmin())) return unauthorized();
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Send a JSON object" }, { status: 400 });
  }
  try {
    const parsed = parseFees(body as Record<string, unknown>, await getBookingFees());
    if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
    const result = await updateBookingFees(parsed.value);
    return Response.json({ ...view(result.after), changed: result.changed, previous: result.before });
  } catch (error) {
    console.error(error);
    return Response.json({ error: "Could not save fees" }, { status: 500 });
  }
}

export const PATCH = PUT;
