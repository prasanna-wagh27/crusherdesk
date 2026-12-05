import { AppError, can } from "@crusherdesk/shared";
import type { Member } from "../member.ts";

/** Money dashboards and Needs Attention are for owner and partner; Hide Money and other roles never get them. */
export function assertDashboardViewer(member: Member): void {
  if (
    !(member.role === "owner" || member.role === "partner") ||
    !can(member, "reports.view") ||
    member.hideMoney
  )
    throw new AppError("forbidden");
}
