import type { StatusTone } from "@/components/ui/status-badge.tsx";
import type { Stage, Status } from "./api.ts";

export const STATUS: Record<Status, { label: string; tone: StatusTone }> = {
  trial: { label: "Trial", tone: "info" },
  active: { label: "Active", tone: "success" },
  grace: { label: "Grace", tone: "warning" },
  read_only: { label: "Read only", tone: "warning" },
  suspended: { label: "Suspended", tone: "danger" },
  closed: { label: "Closed", tone: "neutral" },
};

export const STAGES: { value: Stage; label: string }[] = [
  { value: "company_created", label: "Company" },
  { value: "plants_added", label: "Plants" },
  { value: "team_created", label: "Team" },
  { value: "masters_imported", label: "Masters" },
  { value: "live", label: "Live" },
];

export const stageLabel = (s: Stage) => STAGES.find((x) => x.value === s)?.label ?? s;

export const ROLE_LABEL = {
  owner: "Company Admin",
  partner: "Manager (partner)",
  operator: "Cabin operator",
  accountant: "Accountant",
} as const;

/** Native select styled like the kit's Input (the kit has no select primitive yet). */
export const selectClass =
  "admin-select h-11 w-full min-w-0 truncate rounded-xl border border-input bg-card pl-3 pr-10 text-[15px] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
