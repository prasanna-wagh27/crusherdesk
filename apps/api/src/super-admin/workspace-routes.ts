import type { Db } from "@crusherdesk/db";
import { AppError, PURGE_DRAIN_JOB, QUEUES } from "@crusherdesk/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import type { Redis } from "ioredis";
import { z } from "zod";
import {
  CancelBody,
  cancelInvoice,
  getInvoice,
  IssueBody,
  issueInvoice,
  ListInvoicesQuery,
  listInvoices,
  PreviewBody,
  previewInvoices,
} from "../billing/invoices.ts";
import {
  CreateBoulderBody,
  CreateRateBody,
  cancelEntry,
  createBoulderEntries,
  createBoulderRate,
  ListBoulderQuery,
  ListRatesQuery,
  listBoulderEntries,
  listBoulderRates,
  PatchBoulderBody,
  PatchRateBody,
  patchBoulderEntry,
  patchBoulderRate,
} from "../boulder/rest.ts";
import { CashbookQuery, cashbook } from "../cash/cashbook.ts";
import { CloseDayBody, closeDay, closingPreview, reopenDay } from "../cash/day-closing.ts";
import { LedgerQuery, partyLedger } from "../cash/ledger.ts";
import { insideRoot, readStream } from "../files/storage.ts";
import { fileTokenKey } from "../files/tokens.ts";
import {
  CreateFuelBody,
  CreateMachineryBody,
  cancelFuel,
  createFuelEntry,
  createMachinery,
  ListFuelQuery,
  ListMachineryQuery,
  listFuelEntries,
  listMachinery,
  PatchFuelBody,
  PatchMachineryBody,
  patchFuelEntry,
  patchMachinery,
} from "../fuel/rest.ts";
import { IMPORT_ENTITIES } from "../import/entities.ts";
import { applyOpeningDue, MAX_IMPORT_BYTES } from "../import/service.ts";
import { type Jobs, PURGE_FILES_OPTS } from "../jobs.ts";
import { MasterParams, MasterQuery, searchMasters } from "../masters/search.ts";
import { listMembers, UpdateMemberBody, updateMember } from "../members/members.ts";
import { challanPdf, invoicePdf } from "../pdf/service.ts";
import { getSettings, putSettings, SettingsBody } from "../plants/settings.ts";
import { BinQuery, IdsBody, listBin, purgeFromBin, restoreFromBin } from "../recycle/recycle-bin.ts";
import { AttentionQuery, attention } from "../reports/attention.ts";
import { DashboardQuery, dashboard } from "../reports/dashboard.ts";
import { createExport, ExportBody, getExport } from "../reports/exports.ts";
import {
  BoulderStockQuery,
  boulderStock,
  DailySalesQuery,
  DuesQuery,
  dailySales,
  duesAgeing,
  ExpensesQuery,
  expensesReport,
  FuelReportQuery,
  fuelReportOf,
  MaterialSalesQuery,
  materialSales,
  RoyaltyQuery,
  royaltyRegister,
  VehicleFreightQuery,
  vehicleFreight,
} from "../reports/reports.ts";
import { CreateTripBody, createTrip } from "../trips/create-trip.ts";
import {
  cancelTrip,
  ListTripsQuery,
  listTrips,
  lookupTrip,
  ReasonBody,
  RejectBody,
  rejectTrip,
} from "../trips/lifecycle.ts";
import { importCommit, importDryRun, markLive, readiness } from "./go-live.ts";
import {
  loadSuperAdmin,
  requireFresh2FA,
  requireRole,
  type SuperAdmin,
  type SuperAdminDeps,
} from "./session.ts";
import { adminCtx } from "./tx.ts";
import {
  applyWorkspaceOps,
  authorizeWorkspace,
  consoleDeviceId,
  isFinancialEntity,
  loadWorkspaceAccount,
  purgeActor,
  type WorkspaceAccount,
  WorkspaceOpsBody,
  type WorkspaceTx,
  workspaceAttachmentFile,
  workspaceDevices,
  workspaceExportFile,
  workspaceReader,
  workspaceWrite,
} from "./workspace.ts";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export interface WorkspaceDeps extends SuperAdminDeps {
  redis: Redis;
  jobs: Jobs;
  root: string;
  secret: string;
}

/**
 * /v1/super-admin/accounts/:id/{workspace/*, import/*, mark-live, readiness}. Every handler
 * resolves the super admin, loads the target company and applies the workspace RBAC before it
 * runs a Phase 1 service as that company's owner (workspace.ts). The X-Target-Account-Id lock
 * already ran in the onRequest hook.
 */
export async function workspaceRoutes(base: FastifyInstance, opts: WorkspaceDeps & { db: Db }) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const prefix = "/v1/super-admin/accounts/:id";
  const ws = `${prefix}/workspace`;
  const id = z.object({ id: z.uuid() });
  const sub = <S extends z.ZodRawShape>(extra: S) => z.object({ id: z.uuid(), ...extra });
  const db = opts.db;
  const files = { db, root: opts.root, tokenKey: fileTokenKey(opts.secret) };

  interface Opened {
    admin: SuperAdmin;
    account: WorkspaceAccount;
    ctx: ReturnType<typeof adminCtx>;
    reason: ReturnType<typeof authorizeWorkspace>;
  }
  type Access = { write: boolean; financial: boolean };
  const READ: Access = { write: false, financial: false };
  const EDIT: Access = { write: true, financial: false };
  const MONEY: Access = { write: true, financial: true };

  const open = async (req: FastifyRequest, access: Access): Promise<Opened> => {
    const admin = await loadSuperAdmin(opts, req);
    const account = await loadWorkspaceAccount(db, (req.params as { id: string }).id);
    const reason = authorizeWorkspace(admin, account, access, req);
    return { admin, account, ctx: adminCtx(admin, req), reason };
  };
  const stepUp = (o: Opened, req: FastifyRequest) => () => requireFresh2FA(opts, o.admin, req);

  /** A read through a Phase 1 service as the company's owner (no mutation, so no audit row). */
  const read = async <T>(
    req: FastifyRequest,
    fn: (r: { member: Awaited<ReturnType<typeof workspaceReader>>; account: WorkspaceAccount }) => Promise<T>,
  ) => {
    const o = await open(req, READ);
    return fn({ member: await workspaceReader(db, o.account), account: o.account });
  };

  /** A mutation: super_admin_tx around a Phase 1 service. `before` runs after RBAC, before the transaction. */
  const write = async <T>(
    req: FastifyRequest,
    access: Access,
    action: string,
    fn: (w: WorkspaceTx, o: Opened) => Promise<T>,
    metadata: Record<string, unknown> = {},
    before?: (o: Opened) => Promise<void>,
  ) => {
    const o = await open(req, access);
    await before?.(o);
    return workspaceWrite(
      { db, jobs: opts.jobs },
      o.ctx,
      o.account,
      o.reason,
      action,
      (w) => fn(w, o),
      metadata,
    );
  };

  // ------------------------------------------------------------ masters, settings, team
  app.get(
    `${ws}/masters/:entity`,
    { schema: { params: sub({ entity: MasterParams.shape.entity }), querystring: MasterQuery } },
    (req) => read(req, ({ member }) => searchMasters(db, member, req.params.entity, req.query)),
  );

  app.get(`${ws}/plants/:pid/settings`, { schema: { params: sub({ pid: z.uuid() }) } }, (req) =>
    read(req, ({ member }) => getSettings(db, member, req.params.pid)),
  );
  app.put(
    `${ws}/plants/:pid/settings`,
    { schema: { params: sub({ pid: z.uuid() }), body: SettingsBody } },
    (req) =>
      write(
        req,
        EDIT,
        "plant.settings",
        (w) => putSettings(w.db, w.member, req.params.pid, req.body, req.traceId),
        {
          plant_id: req.params.pid,
          fields: Object.keys(req.body),
        },
      ),
  );

  app.get(`${ws}/members`, { schema: { params: id } }, (req) =>
    read(req, ({ member }) => listMembers(db, member)),
  );
  app.put(
    `${ws}/members/:uid`,
    { schema: { params: sub({ uid: z.uuid() }), body: UpdateMemberBody } },
    (req) =>
      write(
        req,
        EDIT,
        "member.update",
        async (w, o) => {
          w.audit.set({ targetUserId: req.params.uid });
          return updateMember(w.db, w.member, req.params.uid, req.body, req.traceId, stepUp(o, req));
        },
        { fields: Object.keys(req.body) },
      ),
  );

  // Generic record ops: masters CRUD, opening dues, rates, trip edits, payments, cash and stock.
  app.post(`${ws}/ops`, { schema: { params: id, body: WorkspaceOpsBody } }, (req) => {
    const financial = req.body.ops.some((o) => isFinancialEntity(o.entity));
    return write(req, { write: true, financial }, "ops", (w) => applyWorkspaceOps(w, req.traceId, req.body), {
      entities: [...new Set(req.body.ops.map((o) => `${o.entity}.${o.action}`))],
      count: req.body.ops.length,
    });
  });

  // A customer's dated opening due (BRD FR-A3): the row and its posting, same as the Excel import.
  app.post(
    `${ws}/opening-dues`,
    {
      schema: {
        params: id,
        body: z
          .object({
            party_id: z.uuid(),
            plant_id: z.uuid().nullish(),
            due_date: z.iso.date(),
            amount_paise: z
              .number()
              .int()
              .refine((n) => n !== 0, "zero"),
            note: z.string().trim().max(300).nullish(),
          })
          .strict(),
      },
    },
    async (req, reply) =>
      reply.status(201).send(
        await write(
          req,
          MONEY,
          "opening_due",
          async (w) => ({
            id: await applyOpeningDue(w.tx, w.member, {
              party_id: req.body.party_id,
              plant_id: req.body.plant_id ?? null,
              due_date: req.body.due_date,
              amount_paise: req.body.amount_paise,
              note: req.body.note ?? null,
            }),
          }),
          { party_id: req.body.party_id },
        ),
      ),
  );

  // ------------------------------------------------------------ trips
  app.get(`${ws}/trips`, { schema: { params: id, querystring: ListTripsQuery } }, (req) =>
    read(req, ({ member }) => listTrips(db, member, req.query)),
  );
  app.get(
    `${ws}/trips/lookup`,
    { schema: { params: id, querystring: z.object({ challan_no: z.string().trim().min(1).max(30) }) } },
    (req) => read(req, ({ member }) => lookupTrip(db, member, req.query.challan_no)),
  );
  app.post(`${ws}/trips`, { schema: { params: id, body: CreateTripBody } }, async (req, reply) =>
    reply.status(201).send(
      await write(
        req,
        MONEY,
        "trip.create",
        async (w) =>
          createTrip(
            { db: w.db },
            { ...w.member, deviceId: await consoleDeviceId(w.tx, w.account) },
            req.body,
            req.traceId,
          ),
        {
          plant_id: req.body.plant_id,
        },
      ),
    ),
  );
  app.post(
    `${ws}/trips/:tid/cancel`,
    { schema: { params: sub({ tid: z.uuid() }), body: ReasonBody } },
    (req) =>
      write(
        req,
        MONEY,
        "trip.cancel",
        (w) => cancelTrip(w.db, w.member, req.params.tid, req.body.reason, req.traceId),
        {
          trip_id: req.params.tid,
        },
      ),
  );
  app.post(
    `${ws}/trips/:tid/reject`,
    { schema: { params: sub({ tid: z.uuid() }), body: RejectBody } },
    (req) =>
      write(
        req,
        MONEY,
        "trip.reject",
        (w) => rejectTrip(w.db, w.member, req.params.tid, req.body, req.traceId),
        {
          trip_id: req.params.tid,
          diverted_trip_id: req.body.diverted_trip_id ?? null,
        },
      ),
  );
  app.get(`${ws}/trips/:tid/pdf`, { schema: { params: sub({ tid: z.uuid() }) } }, async (req, reply) => {
    const o = await open(req, READ);
    const member = await workspaceReader(db, o.account);
    const r = await challanPdf(
      { db, jobs: opts.jobs, redis: opts.redis, files },
      member,
      req.params.tid,
      req.traceId,
    );
    return reply.status(r.code).send(r.body);
  });

  // ------------------------------------------------------------ boulder intake and rates
  app.get(`${ws}/boulder-entries`, { schema: { params: id, querystring: ListBoulderQuery } }, (req) =>
    read(req, ({ member }) => listBoulderEntries(db, member, req.query)),
  );
  app.post(`${ws}/boulder-entries`, { schema: { params: id, body: CreateBoulderBody } }, async (req, reply) =>
    reply
      .status(201)
      .send(
        await write(
          req,
          MONEY,
          "boulder.create",
          (w) => createBoulderEntries({ db: w.db }, w.member, req.body, req.traceId),
          { plant_id: req.body.plant_id, trips: req.body.trips },
        ),
      ),
  );
  app.patch(
    `${ws}/boulder-entries/:eid`,
    { schema: { params: sub({ eid: z.uuid() }), body: PatchBoulderBody } },
    (req) =>
      write(
        req,
        MONEY,
        "boulder.update",
        (w) => patchBoulderEntry({ db: w.db }, w.member, req.params.eid, req.body, req.traceId),
        { boulder_entry_id: req.params.eid, fields: Object.keys(req.body) },
      ),
  );
  app.post(
    `${ws}/boulder-entries/:eid/cancel`,
    { schema: { params: sub({ eid: z.uuid() }), body: ReasonBody } },
    (req) =>
      write(
        req,
        MONEY,
        "boulder.cancel",
        (w) => cancelEntry({ db: w.db }, w.member, req.params.eid, req.body.reason, req.traceId),
        { boulder_entry_id: req.params.eid },
      ),
  );
  app.get(`${ws}/boulder-rates`, { schema: { params: id, querystring: ListRatesQuery } }, (req) =>
    read(req, ({ member }) => listBoulderRates(db, member, req.query)),
  );
  app.post(`${ws}/boulder-rates`, { schema: { params: id, body: CreateRateBody } }, async (req, reply) =>
    reply
      .status(201)
      .send(
        await write(
          req,
          MONEY,
          "boulder.rate.create",
          (w) => createBoulderRate({ db: w.db }, w.member, req.body, req.traceId),
          { supplier_id: req.body.supplier_id },
        ),
      ),
  );
  app.patch(
    `${ws}/boulder-rates/:rid`,
    { schema: { params: sub({ rid: z.uuid() }), body: PatchRateBody } },
    (req) =>
      write(
        req,
        MONEY,
        "boulder.rate.update",
        (w) => patchBoulderRate({ db: w.db }, w.member, req.params.rid, req.body, req.traceId),
        { boulder_rate_id: req.params.rid, fields: Object.keys(req.body) },
      ),
  );

  // ------------------------------------------------------------ machinery and the diesel log
  app.get(`${ws}/machinery`, { schema: { params: id, querystring: ListMachineryQuery } }, (req) =>
    read(req, ({ member }) => listMachinery(db, member, req.query)),
  );
  app.post(`${ws}/machinery`, { schema: { params: id, body: CreateMachineryBody } }, async (req, reply) =>
    reply
      .status(201)
      .send(
        await write(
          req,
          EDIT,
          "machinery.create",
          (w) => createMachinery({ db: w.db }, w.member, req.body, req.traceId),
          { category: req.body.category },
        ),
      ),
  );
  app.patch(
    `${ws}/machinery/:mid`,
    { schema: { params: sub({ mid: z.uuid() }), body: PatchMachineryBody } },
    (req) =>
      write(
        req,
        EDIT,
        "machinery.update",
        (w) => patchMachinery({ db: w.db }, w.member, req.params.mid, req.body, req.traceId),
        { machinery_id: req.params.mid, fields: Object.keys(req.body) },
      ),
  );
  app.get(`${ws}/fuel/entries`, { schema: { params: id, querystring: ListFuelQuery } }, (req) =>
    read(req, ({ member }) => listFuelEntries(db, member, req.query)),
  );
  app.post(`${ws}/fuel/entries`, { schema: { params: id, body: CreateFuelBody } }, async (req, reply) =>
    reply
      .status(201)
      .send(
        await write(
          req,
          MONEY,
          "fuel.create",
          (w) => createFuelEntry({ db: w.db }, w.member, req.body, req.traceId),
          { plant_id: req.body.plant_id },
        ),
      ),
  );
  app.patch(
    `${ws}/fuel/entries/:fid`,
    { schema: { params: sub({ fid: z.uuid() }), body: PatchFuelBody } },
    (req) =>
      write(
        req,
        MONEY,
        "fuel.update",
        (w) => patchFuelEntry({ db: w.db }, w.member, req.params.fid, req.body, req.traceId),
        { fuel_entry_id: req.params.fid, fields: Object.keys(req.body) },
      ),
  );
  app.post(
    `${ws}/fuel/entries/:fid/cancel`,
    { schema: { params: sub({ fid: z.uuid() }), body: ReasonBody } },
    (req) =>
      write(
        req,
        MONEY,
        "fuel.cancel",
        (w) => cancelFuel({ db: w.db }, w.member, req.params.fid, req.body.reason, req.traceId),
        { fuel_entry_id: req.params.fid },
      ),
  );

  // ------------------------------------------------------------ billing
  app.post(`${ws}/invoices/preview`, { schema: { params: id, body: PreviewBody } }, (req) =>
    read(req, ({ member }) => previewInvoices(db, member, req.body)),
  );
  app.get(`${ws}/invoices`, { schema: { params: id, querystring: ListInvoicesQuery } }, (req) =>
    read(req, ({ member }) => listInvoices(db, member, req.query)),
  );
  app.get(`${ws}/invoices/:iid`, { schema: { params: sub({ iid: z.uuid() }) } }, (req) =>
    read(req, ({ member }) => getInvoice(db, member, req.params.iid)),
  );
  app.post(`${ws}/invoices`, { schema: { params: id, body: IssueBody } }, async (req, reply) =>
    reply
      .status(201)
      .send(
        await write(req, MONEY, "invoice.issue", (w) => issueInvoice(w.db, w.member, req.body, req.traceId)),
      ),
  );
  app.post(
    `${ws}/invoices/:iid/cancel`,
    { schema: { params: sub({ iid: z.uuid() }), body: CancelBody } },
    (req) =>
      write(
        req,
        MONEY,
        "invoice.cancel",
        (w) => cancelInvoice(w.db, w.member, req.params.iid, req.body.reason, req.traceId),
        {
          invoice_id: req.params.iid,
        },
      ),
  );
  // Reprint: the worker renders the invoice PDF (Marathi/English per the plant's challan language).
  app.get(`${ws}/invoices/:iid/pdf`, { schema: { params: sub({ iid: z.uuid() }) } }, async (req, reply) => {
    const o = await open(req, READ);
    const member = await workspaceReader(db, o.account);
    const r = await invoicePdf(
      { db, jobs: opts.jobs, redis: opts.redis, files },
      member,
      req.params.iid,
      req.traceId,
    );
    return reply.status(r.code).send(r.body);
  });

  // ------------------------------------------------------------ cash book & ledgers
  app.get(
    `${ws}/parties/:pid/ledger`,
    { schema: { params: sub({ pid: z.uuid() }), querystring: LedgerQuery } },
    (req) => read(req, ({ member }) => partyLedger(db, member, req.params.pid, req.query)),
  );
  app.get(`${ws}/cashbook`, { schema: { params: id, querystring: CashbookQuery } }, (req) =>
    read(req, ({ member }) => cashbook(db, member, req.query)),
  );
  app.get(`${ws}/day-closings`, { schema: { params: id, querystring: CashbookQuery } }, (req) =>
    read(req, ({ member }) => closingPreview(db, member, req.query)),
  );
  app.post(`${ws}/day-closings`, { schema: { params: id, body: CloseDayBody } }, async (req, reply) =>
    reply
      .status(201)
      .send(await write(req, MONEY, "day.close", (w) => closeDay(w.db, w.member, req.body, req.traceId))),
  );
  app.post(`${ws}/day-closings/:cid/reopen`, { schema: { params: sub({ cid: z.uuid() }) } }, (req) =>
    write(
      req,
      MONEY,
      "day.reopen",
      async (w) => reopenDay(w.db, w.member, req.params.cid, req.traceId),
      { closing_id: req.params.cid },
      async (o) => {
        await stepUp(o, req)();
      },
    ),
  );

  // ------------------------------------------------------------ recycle bin
  app.get(`${ws}/recycle-bin`, { schema: { params: id, querystring: BinQuery } }, (req) =>
    read(req, ({ member }) => listBin(db, member, req.query)),
  );
  app.post(`${ws}/recycle-bin/restore`, { schema: { params: id, body: IdsBody } }, (req) =>
    write(req, MONEY, "bin.restore", (w) => restoreFromBin(w.db, w.member, req.body.ids, req.traceId), {
      count: req.body.ids.length,
    }),
  );
  // Permanent purge: owner role, fresh authenticator code, and the file clean-up after commit.
  app.post(`${ws}/recycle-bin/purge`, { schema: { params: id, body: IdsBody } }, (req) =>
    write(
      req,
      MONEY,
      "bin.purge",
      async (w) => {
        const res = await purgeFromBin(
          w.db,
          { ...w.member, userId: await purgeActor(w.tx, w.account) },
          req.body.ids,
        );
        let files: "queued" | "none" = "none";
        if (res.pendingCleanup > 0) {
          await w.jobs.enqueue(
            QUEUES.purgeFiles,
            PURGE_DRAIN_JOB,
            { account_id: w.member.accountId },
            PURGE_FILES_OPTS,
          );
          files = "queued";
        }
        w.audit.set({ metadata: { purged: res.purged, by_entity: res.byEntity } });
        return { purged: res.purged, by_entity: res.byEntity, files };
      },
      {},
      async (o) => {
        requireRole(o.admin); // owner only
        await stepUp(o, req)();
      },
    ),
  );

  // ------------------------------------------------------------ reports & exports
  app.get(`${ws}/dashboard`, { schema: { params: id, querystring: DashboardQuery } }, (req) =>
    read(req, ({ member }) => dashboard(db, member, req.query)),
  );
  app.get(`${ws}/attention`, { schema: { params: id, querystring: AttentionQuery } }, (req) =>
    read(req, ({ member }) => attention(db, member, req.query)),
  );
  app.get(`${ws}/reports/daily-sales`, { schema: { params: id, querystring: DailySalesQuery } }, (req) =>
    read(req, ({ member }) => dailySales(db, member, req.query)),
  );
  app.get(
    `${ws}/reports/material-sales`,
    { schema: { params: id, querystring: MaterialSalesQuery } },
    (req) => read(req, ({ member }) => materialSales(db, member, req.query)),
  );
  app.get(`${ws}/reports/dues-ageing`, { schema: { params: id, querystring: DuesQuery } }, (req) =>
    read(req, ({ member }) => duesAgeing(db, member, req.query)),
  );
  for (const path of ["boulder-stock", "boulder-yield"])
    app.get(`${ws}/reports/${path}`, { schema: { params: id, querystring: BoulderStockQuery } }, (req) =>
      read(req, ({ member }) => boulderStock(db, member, req.query)),
    );
  app.get(`${ws}/reports/fuel`, { schema: { params: id, querystring: FuelReportQuery } }, (req) =>
    read(req, ({ member }) => fuelReportOf(db, member, req.query)),
  );
  app.get(`${ws}/reports/expenses`, { schema: { params: id, querystring: ExpensesQuery } }, (req) =>
    read(req, ({ member }) => expensesReport(db, member, req.query)),
  );
  app.get(
    `${ws}/reports/vehicle-freight`,
    { schema: { params: id, querystring: VehicleFreightQuery } },
    (req) => read(req, ({ member }) => vehicleFreight(db, member, req.query)),
  );
  app.get(`${ws}/reports/royalty-register`, { schema: { params: id, querystring: RoyaltyQuery } }, (req) =>
    read(req, ({ member }) => royaltyRegister(db, member, req.query)),
  );

  app.post(`${ws}/exports`, { schema: { params: id, body: ExportBody } }, async (req, reply) =>
    reply.status(202).send(
      await write(
        req,
        EDIT,
        "export.create",
        (w) => createExport(w.db, w.jobs, w.member, req.body, req.traceId),
        {
          report: req.body.report,
        },
      ),
    ),
  );
  app.get(`${ws}/exports/:eid`, { schema: { params: sub({ eid: z.uuid() }) } }, (req) =>
    read(req, async ({ member, account }) => ({
      ...(await getExport(db, member, req.params.eid)),
      download_url: `/v1/super-admin/accounts/${account.id}/workspace/exports/${req.params.eid}/download`,
    })),
  );
  // The finished file, named {company_code}_… (CA workbook: {company_code}_{plant}_{fy}_CA.xlsx).
  app.get(
    `${ws}/exports/:eid/download`,
    { schema: { params: sub({ eid: z.uuid() }) } },
    async (req, reply) => {
      const o = await open(req, READ);
      const file = await workspaceExportFile(db, o.account, req.params.eid);
      const path = insideRoot(opts.root, file.storageKey);
      if (path === null) throw new AppError("internal");
      return reply
        .header("content-type", file.mime)
        .header("content-disposition", `attachment; filename="${file.filename}"`)
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .send(readStream(path));
    },
  );

  // A rendered invoice or challan PDF (the reprint link of the Billing tab), named {company_code}_….
  app.get(
    `${ws}/attachments/:aid/download`,
    { schema: { params: sub({ aid: z.uuid() }) } },
    async (req, reply) => {
      const o = await open(req, READ);
      const file = await workspaceAttachmentFile(db, o.account, req.params.aid);
      const path = insideRoot(opts.root, file.storageKey);
      if (path === null) throw new AppError("internal");
      return reply
        .header("content-type", file.mime)
        .header("content-disposition", `attachment; filename="${file.filename}"`)
        .header("cache-control", "private, no-store")
        .header("x-content-type-options", "nosniff")
        .send(readStream(path));
    },
  );

  // ------------------------------------------------------------ devices
  app.get(`${ws}/devices`, { schema: { params: id } }, async (req) => {
    const o = await open(req, READ);
    return workspaceDevices(db, o.account);
  });

  // ------------------------------------------------------------ onboarding steps 4 and 6
  app.addContentTypeParser(
    [XLSX, "application/octet-stream"],
    { parseAs: "buffer", bodyLimit: MAX_IMPORT_BYTES },
    (_req, body, done) => done(null, body),
  );
  app.post(
    `${prefix}/import/dry-run`,
    {
      bodyLimit: MAX_IMPORT_BYTES,
      schema: { params: id, querystring: z.object({ entity: z.enum(IMPORT_ENTITIES) }) },
    },
    async (req, reply) => {
      const o = await open(req, EDIT);
      return reply
        .status(201)
        .send(
          await importDryRun(
            { db, jobs: opts.jobs },
            o.ctx,
            o.account,
            o.reason,
            req.query.entity,
            req.body as Buffer,
          ),
        );
    },
  );
  app.post(
    `${prefix}/import/commit`,
    { schema: { params: id, body: z.object({ import_id: z.uuid() }).strict() } },
    async (req) => {
      const o = await open(req, MONEY);
      return importCommit({ db, jobs: opts.jobs }, o.ctx, o.account, o.reason, req.body.import_id);
    },
  );
  app.get(`${prefix}/readiness`, { schema: { params: id } }, async (req) => {
    const o = await open(req, READ);
    return readiness(db, o.account);
  });
  app.post(`${prefix}/mark-live`, { schema: { params: id } }, async (req) => {
    const o = await open(req, EDIT);
    requireRole(o.admin, "onboarding");
    return markLive({ db, jobs: opts.jobs }, o.ctx, o.account, o.reason);
  });
}
