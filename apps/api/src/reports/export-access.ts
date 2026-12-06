import type { schema } from "@crusherdesk/db";
import { AppError, can } from "@crusherdesk/shared";
import type { Member } from "../member.ts";

export function assertExporter(member: Member) {
  if (!can(member, "exports") || member.hideMoney) throw new AppError("forbidden");
}

export function assertExportReadable(
  member: Member,
  job: typeof schema.exportJobs.$inferSelect | undefined,
): asserts job is typeof schema.exportJobs.$inferSelect {
  assertExporter(member);
  const plants = (job?.params as { plant_ids?: string[] } | undefined)?.plant_ids;
  if (
    !job ||
    (member.role !== "owner" && job.requestedBy !== member.userId) ||
    !plants?.length ||
    plants.some((plant) => !member.plantIds.includes(plant))
  )
    throw new AppError("not_found", { entity: "export" });
}
