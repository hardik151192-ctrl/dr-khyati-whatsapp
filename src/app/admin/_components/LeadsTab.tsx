"use client";

import { AlarmClock, CalendarClock, Columns3, List, UserPlus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { filterLeads, isOverdue, pipelineStage, type LeadFilter, type PipelineStage } from "@/lib/admin/filters";
import type { LeadRow } from "@/lib/admin/types";
import { dateKeyIST, formatStampIST } from "@/lib/time";
import { Badge, cn, displayName, EmptyState, formatPhone, NudgeProgress, SegmentedControl, WhatsAppButton } from "./ui";

const FILTERS: { value: LeadFilter; label: string }[] = [
  { value: "today", label: "Today's Leads" },
  { value: "followup_today", label: "Today's Follow-up" },
  { value: "overdue", label: "Overdue Follow-ups" },
  { value: "all", label: "All Leads" },
];

const STAGES: { value: PipelineStage; label: string; icon: typeof Users }[] = [
  { value: "new", label: "New Lead", icon: UserPlus },
  { value: "nudged", label: "Nudge 1–2 Sent", icon: AlarmClock },
  { value: "followup", label: "Overdue / Manual Follow-up", icon: CalendarClock },
];

const lastMessage = (l: LeadRow) => (l.last_message_at ? formatStampIST(new Date(l.last_message_at)) : "–");

export function LeadsTab({ leads, now, onOpenPatient }: { leads: LeadRow[]; now: Date; onOpenPatient: (id: string) => void }) {
  const [filter, setFilter] = useState<LeadFilter>("today");
  const [view, setView] = useState<"list" | "pipeline">("list");
  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.value, filterLeads(leads, f.value, now).length])) as Record<LeadFilter, number>,
    [leads, now],
  );
  const rows = useMemo(() => filterLeads(leads, filter, now), [leads, filter, now]);
  const today = dateKeyIST(now);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <nav aria-label="Lead filters" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setFilter(f.value)}
              aria-pressed={filter === f.value}
              className={cn(
                "inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1.5 text-sm font-medium ring-1 ring-inset transition",
                filter === f.value
                  ? "bg-teal-600 text-white ring-teal-600"
                  : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50",
                f.value === "overdue" && counts.overdue > 0 && filter !== f.value && "text-amber-800 ring-amber-300",
              )}
            >
              {f.label}
              <span
                className={cn(
                  "rounded-full px-1.5 text-xs tabular-nums",
                  filter === f.value ? "bg-white/20" : "bg-slate-100 text-slate-600",
                )}
              >
                {counts[f.value]}
              </span>
            </button>
          ))}
        </nav>
        <SegmentedControl
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: "list", label: <><List className="size-4" aria-hidden /> List</> },
            { value: "pipeline", label: <><Columns3 className="size-4" aria-hidden /> Pipeline</> },
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <EmptyState icon={<Users className="size-8" />} title="No leads here" hint="New WhatsApp contacts appear automatically." />
      ) : view === "list" ? (
        <LeadList rows={rows} today={today} onOpenPatient={onOpenPatient} />
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {STAGES.map(({ value, label, icon: Icon }) => {
            const column = rows.filter((l) => pipelineStage(l, now) === value);
            return (
              <section key={value} className="rounded-xl bg-slate-50 p-3 ring-1 ring-inset ring-slate-200">
                <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-slate-700">
                  <span className="flex items-center gap-1.5">
                    <Icon className="size-4 text-teal-600" aria-hidden /> {label}
                  </span>
                  <span className="rounded-full bg-white px-2 text-xs tabular-nums text-slate-500 ring-1 ring-slate-200">
                    {column.length}
                  </span>
                </h3>
                <ul className="space-y-2">
                  {column.map((l) => (
                    <li key={l.id}>
                      <LeadCard lead={l} today={today} onOpenPatient={onOpenPatient} />
                    </li>
                  ))}
                  {column.length === 0 && <li className="py-4 text-center text-xs text-slate-400">Nobody here</li>}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function FollowUp({ lead, today }: { lead: LeadRow; today: string }) {
  if (!lead.follow_up_date) return null;
  const overdue = lead.follow_up_date < today;
  return (
    <Badge tone={overdue ? "red" : lead.follow_up_date === today ? "amber" : "slate"}>
      <CalendarClock className="size-3" aria-hidden />
      {overdue ? "Overdue " : "Follow-up "}
      {lead.follow_up_date}
    </Badge>
  );
}

function StatusChip({ lead, today }: { lead: LeadRow; today: string }) {
  if (lead.lead_status === "NEW_LEAD") return <Badge tone="teal">New lead</Badge>;
  if (lead.lead_status === "DROPPED_OFF") return <Badge tone={isOverdue(lead, today) ? "amber" : "slate"}>Dropped off</Badge>;
  return <Badge tone="green">{lead.lead_status === "BOOKED" ? "Booked" : "Returning"}</Badge>;
}

function LeadCard({ lead: l, today, onOpenPatient }: { lead: LeadRow; today: string; onOpenPatient: (id: string) => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpenPatient(l.id)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpenPatient(l.id))}
      className="cursor-pointer rounded-lg bg-white p-3 shadow-sm ring-1 ring-slate-200 transition hover:ring-teal-300 focus-visible:outline-2 focus-visible:outline-teal-600"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium text-slate-900">{displayName(l.full_name)}</p>
          <p className="text-sm text-slate-500">{formatPhone(l.phone)}</p>
        </div>
        <StatusChip lead={l} today={today} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-500">
        <span>Last message {lastMessage(l)}</span>
        <NudgeProgress count={l.nudge_count} />
        <FollowUp lead={l} today={today} />
      </div>
      <div className="mt-3">
        <WhatsAppButton phone={l.phone} compact />
      </div>
    </div>
  );
}

function LeadList({ rows, today, onOpenPatient }: { rows: LeadRow[]; today: string; onOpenPatient: (id: string) => void }) {
  return (
    <>
      {/* Phone: cards */}
      <ul className="space-y-2 md:hidden">
        {rows.map((l) => (
          <li key={l.id}>
            <LeadCard lead={l} today={today} onOpenPatient={onOpenPatient} />
          </li>
        ))}
      </ul>
      {/* Tablet and up: table */}
      <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:block">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th scope="col" className="px-4 py-3">Name</th>
              <th scope="col" className="px-4 py-3">Phone</th>
              <th scope="col" className="px-4 py-3">Last message (IST)</th>
              <th scope="col" className="px-4 py-3">Nudges</th>
              <th scope="col" className="px-4 py-3">Status</th>
              <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((l) => (
              <tr key={l.id} onClick={() => onOpenPatient(l.id)} className="cursor-pointer hover:bg-teal-50/40">
                <td className="px-4 py-3">
                  <button type="button" className="font-medium text-teal-800 hover:underline" onClick={() => onOpenPatient(l.id)}>
                    {displayName(l.full_name)}
                  </button>
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatPhone(l.phone)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{lastMessage(l)}</td>
                <td className="px-4 py-3"><NudgeProgress count={l.nudge_count} /></td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    <StatusChip lead={l} today={today} />
                    <FollowUp lead={l} today={today} />
                  </div>
                </td>
                <td className="px-4 py-3 text-right"><WhatsAppButton phone={l.phone} compact /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
