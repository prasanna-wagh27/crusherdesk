import { schema, type Tx } from "@crusherdesk/db";
import { AppError } from "@crusherdesk/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Member } from "../member.ts";

export async function plantWorkflows(tx: Tx, member: Member, plant: string) {
  const s = schema.plantSettings;
  const [settings] = await tx
    .select()
    .from(s)
    .where(and(eq(s.accountId, member.accountId), eq(s.plantId, plant)));
  if (!settings) throw new AppError("not_found", { entity: "plant" });
  return settings;
}

/**
 * A required proof photo must be uploaded first. A phone whose storage paused photos, or whose photo
 * could never upload (given up by the photo queue), sends `photo_skipped`: the entry is accepted with
 * the `photo_skipped` flag for the owner's Needs Attention. The flag means nothing for optional photos.
 */
export async function requireProof(
  tx: Tx,
  member: Member,
  plant: string,
  required: unknown,
  ownerType: "trip" | "payment" | "expense" | "boulder" | "fuel",
  ownerId: string,
  skipped = false,
): Promise<string[]> {
  if ((required as Record<string, unknown> | null)?.[ownerType] !== true) return [];
  const a = schema.attachments;
  const [proof] = await tx
    .select({ id: a.id })
    .from(a)
    .where(
      and(
        eq(a.accountId, member.accountId),
        eq(a.plantId, plant),
        eq(a.ownerType, ownerType),
        eq(a.ownerId, ownerId),
        eq(a.status, "uploaded"),
        inArray(a.mime, ["image/jpeg", "image/png", "image/webp"]),
        isNull(a.deletedAt),
      ),
    )
    .limit(1);
  if (proof) return [];
  if (skipped) return ["photo_skipped"];
  throw new AppError("validation", { keys: ["photo_required"] });
}
