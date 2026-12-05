import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { caSheets, type Db, schema, withTenantWrite } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { and, eq } from "drizzle-orm";
import { insideRoot } from "./purge-files.ts";
import { buildXlsx } from "./xlsx.ts";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * `export` queue: builds the CA workbook (FR-D5) for a job the API recorded, writes it under the
 * files root, and flips the job to done. A failure leaves status `failed`, never a half file.
 */
export async function runCaExport(db: Db, filesRoot: string, data: { job_id: string; account_id: string }) {
  const accountId = data.account_id;
  const job = await withTenantWrite(db, accountId, async (tx) => {
    const [j] = await tx
      .select()
      .from(schema.exportJobs)
      .where(and(eq(schema.exportJobs.accountId, accountId), eq(schema.exportJobs.id, data.job_id)));
    if (j)
      await tx.update(schema.exportJobs).set({ status: "running" }).where(eq(schema.exportJobs.id, j.id));
    return j;
  });
  if (!job) throw new Error("export_job_missing");
  const p = job.params as { plant_ids: string[]; from: string; to: string };
  try {
    const sheets = await withTenantWrite(db, accountId, (tx) =>
      caSheets(tx, { accountId, plantIds: p.plant_ids, from: p.from, to: p.to }),
    );
    const bytes = buildXlsx(sheets);
    const attachmentId = newId();
    const key = `${accountId}/exports/${job.id}.xlsx`;
    const path = insideRoot(filesRoot, key);
    if (path === null) throw new Error("storage_key_outside_root");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    await withTenantWrite(db, accountId, async (tx) => {
      await tx.insert(schema.attachments).values({
        id: attachmentId,
        accountId,
        ownerType: "export",
        ownerId: job.id,
        kind: "xlsx",
        storageKey: key,
        bytes: bytes.length,
        mime: XLSX_MIME,
        status: "uploaded",
        uploadedAt: new Date(),
      });
      await tx
        .update(schema.exportJobs)
        .set({ status: "done", attachmentId })
        .where(eq(schema.exportJobs.id, job.id));
    });
    return { attachmentId, bytes: bytes.length, sheets: sheets.length };
  } catch (err) {
    await withTenantWrite(db, accountId, (tx) =>
      tx.update(schema.exportJobs).set({ status: "failed" }).where(eq(schema.exportJobs.id, job.id)),
    );
    throw err;
  }
}
