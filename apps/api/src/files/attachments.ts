import { rename } from "node:fs/promises";
import type { Readable } from "node:stream";
import { type Db, schema, type Tx, withTenant, withTenantWrite } from "@crusherdesk/db";
import { AppError, can, newId } from "@crusherdesk/shared";
import { and, eq, getTableName, isNull } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Member } from "../member.ts";
import { plantWorkflows } from "../plants/workflows.ts";
import { assertExportReadable } from "../reports/export-access.ts";
import { EXT, head, insideRoot, matchesMime, remove, sizeOf, TooLargeError, writeStream } from "./storage.ts";
import {
  DOWNLOAD_TOKEN_TTL_S,
  signFileToken,
  type TokenPurpose,
  UPLOAD_TOKEN_TTL_S,
  verifyFileToken,
} from "./tokens.ts";

// Photos and generated files (docs/spec/logging-security.md §22): upload and download only through
// the API, with tokens valid 5 and 10 minutes, checked against role, plant and Hide Money.

/** Server-side ceiling for one uploaded file. */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const UPLOAD_MIMES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
/** Records a device may attach to. Invoices, exports and statements are written by the worker only. */
export const UPLOAD_OWNER_TYPES = ["trip", "slip", "pass", "boulder", "fuel", "expense", "payment"] as const;

/** Attachment owners that carry money: invisible to Hide Money members and to non-money roles. */
const MONEY_OWNERS = new Set(["invoice", "export", "statement", "payment", "expense"]);
/** Typed rows each owner type points at, to check the plant of an attachment against its record. */
const UPLOAD_NEEDS: Record<string, Parameters<typeof can>[1][]> = {
  trip: ["trip.create", "trip.edit.own", "trip.edit.any"],
  slip: ["trip.create", "trip.edit.own", "trip.edit.any"],
  pass: ["trip.create", "trip.edit.own", "trip.edit.any"],
  expense: ["expense.create"],
  payment: ["payment.in.create", "payment.in.gate", "payment.out.create"],
};

const OWNER_TABLES: Record<string, PgTable & { id: never; accountId: never; plantId: never }> = {
  trip: schema.trips as never,
  slip: schema.trips as never,
  pass: schema.royaltyPasses as never,
  boulder: schema.boulderEntries as never,
  fuel: schema.fuelEntries as never,
  expense: schema.expenses as never,
  payment: schema.payments as never,
};

export const UploadBody = z.object({
  /** A device may choose the id so a queued photo keeps its identity across retries. */
  id: z.uuid().optional(),
  owner_type: z.enum(UPLOAD_OWNER_TYPES),
  owner_id: z.uuid(),
  plant_id: z.uuid(),
  kind: z.string().trim().min(1).max(30),
  mime: z.enum(UPLOAD_MIMES),
  bytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
});

export interface FilesDeps {
  db: Db;
  root: string;
  tokenKey: Buffer;
}

type AttachmentRow = typeof schema.attachments.$inferSelect;

const tokenError = () => new AppError("unauthorized", { reason: "token_invalid" });

/** The storage key '<account>/<yyyy>/<mm>/<id>.<ext>' under the files root. */
function storageKey(accountId: string, id: string, mime: string, now = new Date()): string {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${accountId}/${yyyy}/${mm}/${id}.${EXT[mime]}`;
}

function pathOf(deps: FilesDeps, key: string): string {
  const path = insideRoot(deps.root, key);
  if (path === null) throw new AppError("internal"); // a key we wrote ourselves never leaves the root
  return path;
}

export async function ownAttachment(tx: Tx, member: Member, id: string) {
  const [att] = await tx
    .select()
    .from(schema.attachments)
    .where(
      and(
        eq(schema.attachments.accountId, member.accountId),
        eq(schema.attachments.id, id),
        isNull(schema.attachments.deletedAt),
      ),
    );
  if (!att) throw new AppError("not_found", { entity: "attachment" });
  return att;
}

/** POST /v1/uploads: records a pending attachment and returns a 5-minute upload token. */
export async function createUpload(deps: FilesDeps, member: Member, b: z.infer<typeof UploadBody>) {
  if (!member.plantIds.includes(b.plant_id)) throw new AppError("forbidden");
  const id = b.id ?? newId();
  const att = await withTenantWrite(deps.db, member.accountId, async (tx) => {
    if (b.owner_type === "boulder") {
      const settings = await plantWorkflows(tx, member, b.plant_id);
      if (!settings.boulderIntake || !can(member, "boulder.create", b.plant_id))
        throw new AppError("forbidden");
    }
    if (b.owner_type === "fuel" && !can(member, "fuel.create", b.plant_id)) throw new AppError("forbidden");
    // Only someone who may create that kind of record may attach a file to it.
    const needs = UPLOAD_NEEDS[b.owner_type];
    if (needs && !needs.some((perm) => can(member, perm, b.plant_id))) throw new AppError("forbidden");
    // The record may not have synced yet (a photo can overtake its trip); when it has, plants must agree.
    const table = OWNER_TABLES[b.owner_type]!;
    const [purged] = await tx
      .select({ id: schema.tombstones.entityId })
      .from(schema.tombstones)
      .where(
        and(
          eq(schema.tombstones.accountId, member.accountId),
          eq(schema.tombstones.entity, getTableName(table)),
          eq(schema.tombstones.entityId, b.owner_id),
        ),
      );
    if (purged) throw new AppError("not_found", { entity: b.owner_type });
    const [owner] = await tx
      .select({ plantId: table.plantId })
      .from(table)
      .where(and(eq(table.accountId, member.accountId), eq(table.id, b.owner_id)));
    if (owner && (owner.plantId as unknown as string) !== b.plant_id)
      throw new AppError("not_found", { entity: b.owner_type });

    const [existing] = await tx
      .select()
      .from(schema.attachments)
      .where(and(eq(schema.attachments.accountId, member.accountId), eq(schema.attachments.id, id)));
    if (existing) {
      // Same upload asked for again (retry): only the uploader, only while it is still pending.
      if (
        existing.status !== "pending" ||
        existing.createdBy !== member.userId ||
        existing.deletedAt ||
        existing.plantId !== b.plant_id ||
        existing.ownerType !== b.owner_type ||
        existing.ownerId !== b.owner_id ||
        existing.kind !== b.kind ||
        existing.mime !== b.mime
      )
        throw new AppError("duplicate_key", { fields: ["body/id"] });
      return existing;
    }
    const [created] = await tx
      .insert(schema.attachments)
      .values({
        id,
        accountId: member.accountId,
        plantId: b.plant_id,
        ownerType: b.owner_type,
        ownerId: b.owner_id,
        kind: b.kind,
        storageKey: storageKey(member.accountId, id, b.mime),
        mime: b.mime,
        status: "pending",
        createdBy: member.userId,
        updatedBy: member.userId,
      })
      .returning();
    return created!;
  });
  const token = signFileToken(
    deps.tokenKey,
    { purpose: "upload", attachmentId: att.id, accountId: member.accountId, userId: member.userId },
    UPLOAD_TOKEN_TTL_S,
  );
  return {
    id: att.id,
    upload_url: `/v1/files/${att.id}?token=${token}`,
    expires_in_s: UPLOAD_TOKEN_TTL_S,
    max_bytes: MAX_UPLOAD_BYTES,
  };
}

function claimsFor(deps: FilesDeps, member: Member, id: string, token: string, purpose: TokenPurpose) {
  const c = verifyFileToken(deps.tokenKey, token);
  if (
    !c ||
    c.purpose !== purpose ||
    c.attachmentId !== id ||
    c.accountId !== member.accountId ||
    c.userId !== member.userId
  )
    throw tokenError();
}

function assertUploader(member: Member, att: AttachmentRow) {
  if (att.createdBy !== member.userId || !att.plantId || !member.plantIds.includes(att.plantId))
    throw new AppError("not_found", { entity: "attachment" });
}

function assertPending(att: AttachmentRow) {
  if (att.status !== "pending") throw new AppError("locked", { reason: "already_confirmed" });
}

/**
 * PUT /v1/files/:id: streams the body to the files root. The token proves the upload was asked
 * for; the session proves who is sending it. Over 2 MB, or content that does not look like the
 * declared type, removes what was written and fails.
 */
export async function putFile(
  deps: FilesDeps,
  member: Member,
  id: string,
  token: string,
  body: Readable,
  declaredBytes: number | null,
) {
  claimsFor(deps, member, id, token, "upload");
  const att = await withTenant(deps.db, member.accountId, (tx) => ownAttachment(tx, member, id));
  assertUploader(member, att);
  assertPending(att);
  const path = pathOf(deps, att.storageKey);

  let upload: Awaited<ReturnType<typeof writeStream>>;
  try {
    // A declared length over the limit is refused without reading; otherwise count while streaming.
    if (declaredBytes !== null && declaredBytes > MAX_UPLOAD_BYTES) throw new TooLargeError();
    upload = await writeStream(path, body, MAX_UPLOAD_BYTES);
  } catch (err) {
    if (err instanceof TooLargeError) {
      throw Object.assign(new Error("file_too_large"), { statusCode: 413, code: "file_too_large" });
    }
    throw err;
  }
  const { temporary, bytes } = upload;
  try {
    if (bytes === 0 || !matchesMime(att.mime ?? "", await head(temporary))) {
      throw new AppError("validation", {
        fields: ["body"],
        keys: [bytes === 0 ? "empty_file" : "mime_mismatch"],
      });
    }
    await withTenantWrite(deps.db, member.accountId, async (tx) => {
      const current = await ownAttachment(tx, member, id);
      assertUploader(member, current);
      assertPending(current);
      await tx
        .update(schema.attachments)
        .set({ bytes, updatedBy: member.userId })
        .where(and(eq(schema.attachments.accountId, member.accountId), eq(schema.attachments.id, id)));
      await rename(temporary, path);
    });
  } finally {
    await remove(temporary);
  }
  return { id, bytes };
}

/** POST /v1/uploads/:id/confirm: the file is on disk and complete; from now on it can be read and linked. */
export async function confirmUpload(deps: FilesDeps, member: Member, id: string) {
  return withTenantWrite(deps.db, member.accountId, async (tx) => {
    const att = await ownAttachment(tx, member, id);
    assertUploader(member, att);
    if (att.status === "uploaded") return { id, status: "uploaded", bytes: att.bytes }; // retry-safe
    assertPending(att);
    const size = await sizeOf(pathOf(deps, att.storageKey));
    if (size === null || size === 0 || size !== att.bytes)
      throw new AppError("validation", { fields: ["id"], keys: ["file_missing"] });
    await tx
      .update(schema.attachments)
      .set({ status: "uploaded", uploadedAt: new Date(), updatedBy: member.userId })
      .where(and(eq(schema.attachments.accountId, member.accountId), eq(schema.attachments.id, id)));
    return { id, status: "uploaded", bytes: att.bytes };
  });
}

/**
 * May this member read this attachment? Same account (404 otherwise), a plant they work in (404),
 * and for money-carrying files a money role that is not Hide Money; an expense or payment
 * photo is also visible to the person who took it. Exports go to whoever asked for them or the owner.
 */
export async function assertReadable(tx: Tx, member: Member, att: AttachmentRow) {
  const notFound = () => new AppError("not_found", { entity: "attachment" });
  if (att.status !== "uploaded") throw notFound();
  if (att.plantId && !member.plantIds.includes(att.plantId)) throw notFound();
  if (att.ownerType === "export") {
    const [job] = await tx
      .select()
      .from(schema.exportJobs)
      .where(
        and(eq(schema.exportJobs.accountId, member.accountId), eq(schema.exportJobs.attachmentId, att.id)),
      );
    assertExportReadable(member, job);
    return;
  }

  if (att.ownerType === "invoice") {
    if (member.hideMoney) throw new AppError("forbidden", { reason: "hide_money" });
    if (!att.plantId || !can(member, "invoice.create", att.plantId)) throw new AppError("forbidden");
    return;
  }
  const money = MONEY_OWNERS.has(att.ownerType) || att.kind.endsWith("_money");
  if (!money) return;
  if (member.hideMoney) throw new AppError("forbidden", { reason: "hide_money" });
  if (att.createdBy === member.userId && (att.ownerType === "expense" || att.ownerType === "payment")) return;
  if (!can(member, "reports.view")) throw new AppError("forbidden");
}

/** GET /v1/attachments/:id without a token: checks access and hands back a 10-minute link. */
export async function attachmentLink(deps: FilesDeps, member: Member, id: string) {
  const att = await withTenant(deps.db, member.accountId, async (tx) => {
    const a = await ownAttachment(tx, member, id);
    await assertReadable(tx, member, a);
    return a;
  });
  const token = signFileToken(
    deps.tokenKey,
    { purpose: "download", attachmentId: id, accountId: member.accountId, userId: member.userId },
    DOWNLOAD_TOKEN_TTL_S,
  );
  return {
    id,
    kind: att.kind,
    mime: att.mime,
    bytes: att.bytes,
    url: `/v1/attachments/${id}?token=${token}`,
    expires_in_s: DOWNLOAD_TOKEN_TTL_S,
  };
}

/** GET /v1/attachments/:id?token=: the link is re-checked against today's role and plants, then streamed. */
export async function openAttachment(deps: FilesDeps, member: Member, id: string, token: string) {
  claimsFor(deps, member, id, token, "download");
  const att = await withTenant(deps.db, member.accountId, async (tx) => {
    const a = await ownAttachment(tx, member, id);
    await assertReadable(tx, member, a);
    return a;
  });
  return { path: pathOf(deps, att.storageKey), mime: att.mime ?? "application/octet-stream", kind: att.kind };
}
