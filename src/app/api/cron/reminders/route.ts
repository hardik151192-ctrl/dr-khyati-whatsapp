import { timingSafeEqual } from "node:crypto";
import { runReminderJobs } from "@/lib/jobs/reminders";

export const maxDuration = 60;

/**
 * The 2-minute job: expire holds, pre-call reminders, health nudges.
 * Call with `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sends this itself).
 */
async function handle(request: Request): Promise<Response> {
  if (!authorized(request.headers.get("authorization"))) {
    return new Response("Unauthorized", { status: 401 });
  }
  return Response.json(await runReminderJobs());
}

export const GET = handle;
export const POST = handle;

function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(header);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
