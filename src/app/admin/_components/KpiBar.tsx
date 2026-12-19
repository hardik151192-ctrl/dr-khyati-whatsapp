import { CalendarCheck, IndianRupee, PhoneCall, UserPlus } from "lucide-react";
import type { Kpis } from "@/lib/admin/types";
import { formatINR } from "./ui";

/** Monthly capacity shown on the bookings card (spec: "X / 200"). */
export const MONTHLY_BOOKING_TARGET = 200;

export function KpiBar({ kpis }: { kpis: Kpis }) {
  const cards = [
    { label: "Today's Calls", value: String(kpis.todays_calls), icon: PhoneCall, hint: "Confirmed for today (IST)" },
    {
      label: "Monthly Bookings",
      value: `${kpis.monthly_bookings} / ${MONTHLY_BOOKING_TARGET}`,
      icon: CalendarCheck,
      hint: "Confirmed + completed this month",
      progress: Math.min(1, kpis.monthly_bookings / MONTHLY_BOOKING_TARGET),
    },
    { label: "Monthly Revenue", value: formatINR(kpis.monthly_revenue_inr), icon: IndianRupee, hint: "Paid this month" },
    { label: "Unbooked Leads", value: String(kpis.unbooked_leads), icon: UserPlus, hint: "New + dropped off" },
  ];
  return (
    <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map(({ label, value, icon: Icon, hint, progress }) => (
        <div key={label} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
            <span className="rounded-lg bg-teal-50 p-1.5 text-teal-700">
              <Icon className="size-4" aria-hidden />
            </span>
          </div>
          <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
          {progress !== undefined ? (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
              <div className="h-full rounded-full bg-teal-500" style={{ width: `${progress * 100}%` }} />
            </div>
          ) : (
            <p className="mt-1 text-xs text-slate-500">{hint}</p>
          )}
        </div>
      ))}
    </section>
  );
}
