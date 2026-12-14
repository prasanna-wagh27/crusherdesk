import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough, Readable } from "node:stream";
import { schema } from "@crusherdesk/db";
import { newId } from "@crusherdesk/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { putFile } from "../src/files/attachments.ts";
import { writeStream } from "../src/files/storage.ts";
import { fileTokenKey, signFileToken } from "../src/files/tokens.ts";
import {
  addMember,
  addPlant,
  as,
  type Client,
  call,
  client,
  createTenant,
  type Harness,
  type Json,
  startHarness,
  type Tenant,
} from "./support.ts";

// Uploads, the raw PUT and signed downloads (docs/spec/logging-security.md §22).

let h: Harness;
let A: Tenant;
let B: Tenant;
let owner: Client;
let operator: Client;
let hideOp: Client;
let accountantC: Client;
let otherOwner: Client;
let plantB: string;
const key = fileTokenKey("test-secret-test-secret-test-secret-0003");

// Smallest things that start like a JPEG / PNG / PDF.
const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(2000, 7),
  Buffer.from([0xff, 0xd9]),
]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);

beforeAll(async () => {
  h = await startHarness();
  A = await createTenant(h, "Files A", "+919800001001", "F1");
  B = await createTenant(h, "Files B", "+919800001002", "F2");
  plantB = await addPlant(h, A, "F3");
  await addMember(h, A, { phone: "+919800001011", role: "operator", plantIds: [A.plantId] });
  await addMember(h, A, { phone: "+919800001012", role: "operator", plantIds: [A.plantId], hideMoney: true });
  await addMember(h, A, { phone: "+919800001013", role: "accountant", plantIds: [A.plantId, plantB] });
  owner = await client(h, A.ownerPhone);
  operator = await client(h, "+919800001011");
  hideOp = await client(h, "+919800001012");
  accountantC = await client(h, "+919800001013");
  otherOwner = await client(h, B.ownerPhone);
});
afterAll(() => h.close());

const put = (c: Client, url: string, body: Buffer | Readable, type = "image/jpeg") =>
  h.app.inject({
    method: "PUT",
    url,
    headers: { ...c.headers, "content-type": type },
    payload: body as never,
  });

const request = (c: Client, over: Json = {}) =>
  call(h, c, "POST", "/v1/uploads", {
    owner_type: "trip",
    owner_id: newId(),
    plant_id: A.plantId,
    kind: "photo",
    mime: "image/jpeg",
    bytes: JPEG.length,
    ...over,
  });

/** Request + PUT + confirm; returns the attachment id. */
async function uploaded(c: Client, over: Json = {}, body = JPEG): Promise<string> {
  const up = await request(c, over);
  expect(up.statusCode).toBe(201);
  const { id, upload_url } = up.json();
  expect((await put(c, upload_url, body, over.mime ?? "image/jpeg")).statusCode).toBe(200);
  expect((await call(h, c, "POST", `/v1/uploads/${id}/confirm`)).statusCode).toBe(200);
  return id;
}

describe("upload flow", () => {
  it("request → PUT → confirm → signed link → bytes, stored under the files root outside any web root", async () => {
    const up = await request(operator);
    expect(up.statusCode).toBe(201);
    const { id, upload_url, expires_in_s, max_bytes } = up.json();
    expect(expires_in_s).toBe(300);
    expect(max_bytes).toBe(2 * 1024 * 1024);
    expect(upload_url).toMatch(new RegExp(`^/v1/files/${id}\\?token=`));

    const putRes = await put(operator, upload_url, JPEG);
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json()).toEqual({ id, bytes: JPEG.length });

    const [att] = await as(h, A, (tx) => tx.select().from(schema.attachments));
    expect(att?.status).toBe("pending");
    expect(att?.storageKey).toMatch(new RegExp(`^${A.accountId}/\\d{4}/\\d{2}/${id}\\.jpg$`));
    expect((await stat(join(h.filesRoot, att!.storageKey))).size).toBe(JPEG.length);

    // not readable before confirm
    expect((await call(h, operator, "GET", `/v1/attachments/${id}`)).statusCode).toBe(404);
    const conf = await call(h, operator, "POST", `/v1/uploads/${id}/confirm`);
    expect(conf.json()).toMatchObject({ id, status: "uploaded", bytes: JPEG.length });
    // confirming twice is harmless
    expect((await call(h, operator, "POST", `/v1/uploads/${id}/confirm`)).statusCode).toBe(200);

    const link = await call(h, operator, "GET", `/v1/attachments/${id}`);
    expect(link.statusCode).toBe(200);
    expect(link.json()).toMatchObject({ id, mime: "image/jpeg", expires_in_s: 600 });
    const file = await h.app.inject({ method: "GET", url: link.json().url, headers: operator.headers });
    expect(file.statusCode).toBe(200);
    expect(file.headers["content-type"]).toBe("image/jpeg");
    expect(file.headers["cache-control"]).toBe("private, no-store");
    expect(file.rawPayload.equals(JPEG)).toBe(true);
    expect((await readFile(join(h.filesRoot, att!.storageKey))).equals(JPEG)).toBe(true);
  });

  it("asking again with the same id re-issues the token while pending; a confirmed id is taken", async () => {
    const id = newId();
    const owner_id = newId();
    expect((await request(operator, { id, owner_id })).statusCode).toBe(201);
    expect((await request(operator, { id, owner_id })).statusCode).toBe(201);
    expect((await request(operator, { id, owner_id, kind: "other" })).json().code).toBe("duplicate_key");
    expect((await request(owner, { id, owner_id })).json().code).toBe("duplicate_key");
    const done = await uploaded(operator);
    expect((await request(operator, { id: done })).json().code).toBe("duplicate_key");
  });

  it("keeps the confirmed bytes when an in-flight retry finishes later", async () => {
    const { id, upload_url } = (await request(owner)).json();
    expect((await put(owner, upload_url, JPEG)).statusCode).toBe(200);
    const members = {
      accountId: A.accountId,
      userId: A.ownerUserId,
      role: "owner" as const,
      plantIds: [A.plantId],
      historyDays: null,
      hideMoney: false,
      permissions: {},
      twoFactor: false,
      accountStatus: "active",
      deviceId: owner.deviceId,
      deviceCode: owner.code,
    };
    const body = new PassThrough();
    const token = new URL(upload_url, "http://localhost").searchParams.get("token")!;
    const retry = putFile({ db: h.dbh.db, root: h.filesRoot, tokenKey: key }, members, id, token, body, null);
    const [att] = await as(h, A, (tx) =>
      tx.select().from(schema.attachments).where(eq(schema.attachments.id, id)),
    );
    const path = join(h.filesRoot, att!.storageKey);
    await vi.waitFor(async () =>
      expect(await readdir(join(path, ".."))).toContainEqual(expect.stringMatching(/\.part$/)),
    );
    expect((await call(h, owner, "POST", `/v1/uploads/${id}/confirm`)).statusCode).toBe(200);
    body.end(Buffer.concat([JPEG, Buffer.from([0])]));
    await expect(retry).rejects.toMatchObject({ code: "locked" });
    expect(await readFile(path)).toEqual(JPEG);
    expect((await readdir(join(path, ".."))).filter((entry) => entry.endsWith(".part"))).toEqual([]);
  });

  it("cleans up only its own temporary file when the upload source aborts", async () => {
    const path = join(h.filesRoot, "batch", "photo.jpg");
    const first = new PassThrough();
    const pending = writeStream(path, first, 20);
    await vi.waitFor(async () => expect(await readdir(join(h.filesRoot, "batch"))).toHaveLength(1));
    const completed = await writeStream(path, Readable.from([Buffer.from("image")]), 20);
    first.destroy();
    await expect(pending).rejects.toThrow("Upload aborted");
    expect(await readFile(completed.temporary, "utf8")).toBe("image");
    expect(await readdir(join(h.filesRoot, "batch"))).toHaveLength(1);
  });

  it("refuses a photo queued before its trip was purged", async () => {
    const owner_id = newId();
    await as(h, A, (tx) =>
      tx.insert(schema.tombstones).values({ accountId: A.accountId, entity: "trips", entityId: owner_id }),
    );
    expect((await request(owner, { owner_id, owner_type: "slip" })).statusCode).toBe(404);
  });

  it("refuses a declared size over 2 MB and types that are not photos or PDFs", async () => {
    const big = await request(operator, { bytes: 2 * 1024 * 1024 + 1 });
    expect(big.statusCode).toBe(400);
    expect(big.json()).toMatchObject({ code: "validation", details: { fields: ["body/bytes"] } });
    expect((await request(operator, { mime: "text/html" })).statusCode).toBe(400);
    expect((await request(operator, { owner_type: "invoice" })).statusCode).toBe(400); // worker-only owner
  });

  it("stops a body over 2 MB, with or without a Content-Length, and leaves no file behind", async () => {
    const up = (await request(operator)).json();
    const sized = await put(operator, up.upload_url, Buffer.alloc(2 * 1024 * 1024 + 1, 1));
    expect(sized.statusCode).toBe(413);
    expect(sized.json().code).toBe("validation");

    // chunked: no Content-Length, so the limit is enforced while streaming
    const chunks = Readable.from(
      (function* () {
        yield JPEG;
        for (let i = 0; i < 3; i++) yield Buffer.alloc(1024 * 1024, 2);
      })(),
    );
    const streamed = await put(operator, up.upload_url, chunks);
    expect(streamed.statusCode).toBe(413);
    const [att] = await as(h, A, (tx) => tx.select().from(schema.attachments));
    const dir = join(h.filesRoot, att!.storageKey.split("/").slice(0, 3).join("/"));
    const left = await readdir(dir).catch(() => []);
    expect(left.filter((f) => f.startsWith(up.id))).toEqual([]);
    expect((await call(h, operator, "POST", `/v1/uploads/${up.id}/confirm`)).json().details.keys).toEqual([
      "file_missing",
    ]);
  });

  it("rejects content that is not the declared type, and an empty body", async () => {
    const up = (await request(operator)).json();
    const wrong = await put(operator, up.upload_url, PNG, "image/jpeg");
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().details.keys).toEqual(["mime_mismatch"]);
    const empty = await put(operator, up.upload_url, Buffer.alloc(0));
    expect(empty.statusCode).toBe(400);
    expect((await call(h, operator, "POST", `/v1/uploads/${up.id}/confirm`)).statusCode).toBe(400);
  });

  it("a confirmed file cannot be overwritten", async () => {
    const up = (await request(operator)).json();
    await put(operator, up.upload_url, JPEG);
    await call(h, operator, "POST", `/v1/uploads/${up.id}/confirm`);
    const again = await put(operator, up.upload_url, JPEG);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("locked");
  });
});

describe("tokens", () => {
  it("an expired, tampered, wrong-purpose or someone else's token is unauthorized", async () => {
    const up = (await request(operator)).json();
    const claims = { purpose: "upload" as const, attachmentId: up.id, accountId: A.accountId, userId: "x" };
    const me = (await as(h, A, (tx) => tx.select().from(schema.attachments))).find((a) => a.id === up.id)!;
    const real = { ...claims, userId: me.createdBy! };
    const bad = [
      signFileToken(key, real, -10), // expired
      signFileToken(key, { ...real, purpose: "download" }, 300), // wrong purpose
      signFileToken(key, { ...real, userId: newId() }, 300), // another user
      signFileToken(key, { ...real, accountId: B.accountId }, 300), // another account
      `${signFileToken(key, real, 300)}x`, // bad signature
      "garbage",
      `${signFileToken(key, real, 300)}.extra`,
    ];
    for (const t of bad) {
      const res = await put(
        operator,
        `/v1/files/${up.id}?token=${encodeURIComponent(t).padEnd(24, "0")}`,
        JPEG,
      );
      expect([401, 400]).toContain(res.statusCode);
      if (res.statusCode === 401) expect(res.json().details.reason).toBe("token_invalid");
    }
    // a token for another attachment id
    const other = signFileToken(key, { ...real, attachmentId: newId() }, 300);
    expect((await put(operator, `/v1/files/${up.id}?token=${other}`, JPEG)).statusCode).toBe(401);
    // the genuine one works
    expect(
      (await put(operator, `/v1/files/${up.id}?token=${signFileToken(key, real, 300)}`, JPEG)).statusCode,
    ).toBe(200);
  });

  it("a download link is not an upload token and does not work for another user", async () => {
    const id = await uploaded(operator);
    const { url } = (await call(h, operator, "GET", `/v1/attachments/${id}`)).json();
    expect((await h.app.inject({ method: "GET", url, headers: owner.headers })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "GET", url, headers: operator.headers })).statusCode).toBe(200);
    expect((await put(operator, url.replace("/attachments/", "/files/"), JPEG)).statusCode).toBe(401);
  });
});

describe("who may read what", () => {
  it("account B asking for account A's attachment, or its token, gets 404 / 401", async () => {
    const id = await uploaded(owner);
    expect((await call(h, otherOwner, "GET", `/v1/attachments/${id}`)).statusCode).toBe(404);
    expect((await call(h, otherOwner, "POST", `/v1/uploads/${id}/confirm`)).statusCode).toBe(404);
    const { url } = (await call(h, owner, "GET", `/v1/attachments/${id}`)).json();
    expect((await h.app.inject({ method: "GET", url, headers: otherOwner.headers })).statusCode).toBe(401);
  });

  it("a member outside the attachment's plant gets 404; uploading for a plant you are not in is 403", async () => {
    const id = await uploaded(owner, { plant_id: plantB });
    expect((await call(h, operator, "GET", `/v1/attachments/${id}`)).statusCode).toBe(404);
    expect((await call(h, accountantC, "GET", `/v1/attachments/${id}`)).statusCode).toBe(200);
    expect((await request(operator, { plant_id: plantB })).statusCode).toBe(403);
  });

  it("an owner record in another plant than the upload says is not found", async () => {
    const passId = newId();
    await as(h, A, (tx) =>
      tx.insert(schema.royaltyPasses).values({
        id: passId,
        accountId: A.accountId,
        plantId: plantB,
        passNo: "P-1",
        brassMilli: 1000,
        captureMethod: "typed",
      } as never),
    );
    expect(
      (await request(owner, { owner_type: "pass", owner_id: passId, plant_id: A.plantId })).statusCode,
    ).toBe(404);
    expect(
      (await request(owner, { owner_type: "pass", owner_id: passId, plant_id: plantB })).statusCode,
    ).toBe(201);
  });

  it("Hide Money members read trip photos but not money files; non-money roles are refused invoices", async () => {
    const trip = await uploaded(hideOp);
    expect((await call(h, hideOp, "GET", `/v1/attachments/${trip}`)).statusCode).toBe(200);

    const mk = async (ownerType: string, kind: string, createdBy: string | null = null) => {
      const id = newId();
      await as(h, A, (tx) =>
        tx.insert(schema.attachments).values({
          id,
          accountId: A.accountId,
          plantId: A.plantId,
          ownerType,
          ownerId: newId(),
          kind,
          storageKey: `${A.accountId}/2026/12/${id}.pdf`,
          bytes: 10,
          mime: "application/pdf",
          status: "uploaded",
          createdBy,
        }),
      );
      return id;
    };
    const invoice = await mk("invoice", "pdf");
    const challan = await mk("trip", "challan_pdf_money");
    for (const id of [invoice, challan]) {
      const hm = await call(h, hideOp, "GET", `/v1/attachments/${id}`);
      expect(hm.statusCode).toBe(403);
      expect(hm.json().details.reason).toBe("hide_money");
      expect((await call(h, operator, "GET", `/v1/attachments/${id}`)).statusCode).toBe(403);
      expect((await call(h, accountantC, "GET", `/v1/attachments/${id}`)).statusCode).toBe(200);
      expect((await call(h, owner, "GET", `/v1/attachments/${id}`)).statusCode).toBe(200);
    }
  });

  it("the typist can read their own expense photo; a payment screenshot is hidden from Hide Money", async () => {
    const mine = await uploaded(operator, { owner_type: "expense" });
    expect((await call(h, operator, "GET", `/v1/attachments/${mine}`)).statusCode).toBe(200);
    expect((await call(h, hideOp, "GET", `/v1/attachments/${mine}`)).statusCode).toBe(403);
    const theirs = await uploaded(owner, { owner_type: "payment" });
    expect((await call(h, operator, "GET", `/v1/attachments/${theirs}`)).statusCode).toBe(403);
  });

  it("an export file goes to whoever asked for it, and the owner", async () => {
    const jobId = newId();
    const attId = newId();
    await as(h, A, async (tx) => {
      await tx.insert(schema.attachments).values({
        id: attId,
        accountId: A.accountId,
        plantId: null,
        ownerType: "export",
        ownerId: jobId,
        kind: "xlsx",
        storageKey: `${A.accountId}/exports/${jobId}.xlsx`,
        bytes: 5,
        mime: "application/octet-stream",
        status: "uploaded",
      });
      await tx.insert(schema.exportJobs).values({
        id: jobId,
        accountId: A.accountId,
        requestedBy: (await tx.select().from(schema.users))[0]!.id,
        report: "ca_export",
        params: { plant_ids: [A.plantId] },
        status: "done",
        attachmentId: attId,
      });
    });
    expect((await call(h, owner, "GET", `/v1/attachments/${attId}`)).statusCode).toBe(200);
    expect((await call(h, accountantC, "GET", `/v1/attachments/${attId}`)).statusCode).toBe(404);
  });

  it("checks current export plants and permissions when issuing or opening a signed link", async () => {
    const requester = (await call(h, accountantC, "GET", "/v1/me")).json().user.id;
    const job = newId();
    const att = newId();
    const storageKey = `${att}.xlsx`;
    await writeFile(join(h.filesRoot, storageKey), "workbook");
    await as(h, A, async (tx) => {
      await tx.insert(schema.attachments).values({
        id: att,
        accountId: A.accountId,
        ownerType: "export",
        ownerId: job,
        kind: "xlsx",
        status: "uploaded",
        storageKey,
        mime: "application/octet-stream",
      });
      await tx.insert(schema.exportJobs).values({
        id: job,
        accountId: A.accountId,
        attachmentId: att,
        requestedBy: requester,
        report: "ca_export",
        params: { plant_ids: [plantB] },
        status: "done",
      });
    });
    const route = `/v1/attachments/${att}`;
    const link = (await call(h, accountantC, "GET", route)).json().url;
    const open = () => call(h, accountantC, "GET", link);
    expect((await open()).statusCode).toBe(200);
    const change = (values: { plantIds?: string[]; permissions?: Record<string, boolean> }) =>
      as(h, A, (tx) =>
        tx.update(schema.memberships).set(values).where(eq(schema.memberships.userId, requester)),
      );
    await change({ plantIds: [A.plantId] });
    expect((await call(h, accountantC, "GET", route)).statusCode).toBe(404);
    expect((await open()).statusCode).toBe(404);
    await change({ plantIds: [A.plantId, plantB], permissions: { exports: false } });
    expect((await call(h, accountantC, "GET", route)).statusCode).toBe(403);
    expect((await open()).statusCode).toBe(403);
  });

  it("needs a session at all", async () => {
    expect((await h.app.inject({ method: "GET", url: `/v1/attachments/${newId()}` })).statusCode).toBe(401);
  });
});

describe("who may attach a file to which record", () => {
  it("needs the right to create that kind of record", async () => {
    // accountants don't make trips or expenses; operators don't take office payments but do gate cash
    expect((await request(accountantC, { owner_type: "trip" })).statusCode).toBe(403);
    expect((await request(accountantC, { owner_type: "expense" })).statusCode).toBe(403);
    expect((await request(accountantC, { owner_type: "payment" })).statusCode).toBe(201);
    expect((await request(operator, { owner_type: "expense" })).statusCode).toBe(201);
    expect((await request(operator, { owner_type: "payment" })).statusCode).toBe(201);
    expect((await request(operator, { owner_type: "trip" })).statusCode).toBe(201);
    expect((await request(owner, { owner_type: "pass" })).statusCode).toBe(201);
  });
});
