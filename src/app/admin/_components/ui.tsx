import { MessageCircle } from "lucide-react";
import type { AppointmentStatus, VisitType } from "@/lib/database.types";

/** Small presentational pieces shared by the dashboard tabs. */

export const cn = (...classes: (string | false | null | undefined)[]) => classes.filter(Boolean).join(" ");

export type Tone = "teal" | "green" | "amber" | "red" | "slate" | "blue" | "violet";

const TONES: Record<Tone, string> = {
  teal: "bg-teal-50 text-teal-800 ring-teal-200",
  green: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  slate: "bg-slate-100 text-slate-700 ring-slate-200",
  blue: "bg-sky-50 text-sky-800 ring-sky-200",
  violet: "bg-violet-50 text-violet-800 ring-violet-200",
};

export function Badge({ tone = "slate", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

const STATUS: Record<AppointmentStatus, { label: string; tone: Tone }> = {
  CONFIRMED: { label: "Confirmed", tone: "green" },
  RESCHEDULED: { label: "Rescheduled", tone: "blue" },
  PENDING_PAYMENT: { label: "Awaiting payment", tone: "amber" },
  COMPLETED: { label: "Completed", tone: "slate" },
  EXPIRED: { label: "Expired", tone: "red" },
};

export function StatusBadge({ status, paid }: { status: AppointmentStatus; paid?: boolean }) {
  if (status === "EXPIRED" && paid) return <Badge tone="violet">Paid · needs new slot</Badge>;
  const s = STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function VisitBadge({ type, caseNumber }: { type: VisitType; caseNumber: string | null }) {
  return (
    <Badge tone={type === "NEW_CASE" ? "teal" : "violet"}>
      {type === "NEW_CASE" ? "New Case" : "Follow-Up"}
      {caseNumber && <span className="font-mono opacity-80">· {caseNumber}</span>}
    </Badge>
  );
}

export function NudgeProgress({ count }: { count: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-600" title={`${count} of 2 nudges sent`}>
      <span className="flex gap-0.5">
        {[0, 1].map((i) => (
          <span key={i} className={cn("h-1.5 w-4 rounded-full", i < count ? "bg-teal-500" : "bg-slate-200")} />
        ))}
      </span>
      {Math.min(count, 2)}/2
    </span>
  );
}

export function WhatsAppButton({ phone, label = "Open WhatsApp", compact }: { phone: string; label?: string; compact?: boolean }) {
  return (
    <a
      href={`https://wa.me/${phone}`}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 font-medium text-white shadow-sm hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600",
        compact ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-sm",
      )}
    >
      <MessageCircle className="size-4" aria-hidden />
      {label}
    </a>
  );
}

export const buttonClass = (variant: "primary" | "secondary" | "ghost" = "secondary", size: "sm" | "md" = "md") =>
  cn(
    "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600",
    size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-3 py-2 text-sm",
    variant === "primary" && "bg-teal-600 text-white shadow-sm hover:bg-teal-700",
    variant === "secondary" && "bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50",
    variant === "ghost" && "text-slate-600 hover:bg-slate-100",
  );

export const inputClass =
  "block w-full rounded-lg border-0 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-inset focus:ring-teal-600";

export const displayName = (name: string | null | undefined) => name?.trim() || "Unknown";

export const genderLabel = (g: "M" | "F" | null | undefined) => (g === "M" ? "M" : g === "F" ? "F" : "–");

/** "919876543210" -> "+91 98765 43210" */
export const formatPhone = (phone: string) =>
  phone.length === 12 && phone.startsWith("91") ? `+91 ${phone.slice(2, 7)} ${phone.slice(7)}` : `+${phone}`;

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
export const formatINR = (amount: number) => inr.format(amount);

export function EmptyState({ icon, title, hint }: { icon: React.ReactNode; title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center">
      <div className="mb-3 text-slate-400">{icon}</div>
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {hint && <p className="mt-1 text-sm text-slate-500">{hint}</p>}
    </div>
  );
}

export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: React.ReactNode }[];
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-slate-100 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition",
            value === o.value ? "bg-white text-teal-700 shadow-sm" : "text-slate-600 hover:text-slate-900",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
