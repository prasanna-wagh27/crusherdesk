import type { Db } from "@crusherdesk/db";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Auth } from "../auth.ts";
import { fileTokenKey } from "../files/tokens.ts";
import type { Jobs } from "../jobs.ts";
import { loadMember } from "../member.ts";
import { AttentionQuery, attention } from "../reports/attention.ts";
import { DashboardQuery, dashboard } from "../reports/dashboard.ts";
import { createExport, ExportBody, exportDownload, getExport } from "../reports/exports.ts";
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

/** Dashboard, Needs Attention, live reports and export jobs (docs/spec/calc-posting.md §20). */
export async function reportRoutes(
  base: FastifyInstance,
  opts: { db: Db; auth: Auth; jobs: Jobs; root: string; secret: string },
) {
  const app = base.withTypeProvider<ZodTypeProvider>();
  const files = { db: opts.db, root: opts.root, tokenKey: fileTokenKey(opts.secret) };
  const who = (req: Parameters<typeof loadMember>[1]) => loadMember(opts, req);

  app.get("/v1/dashboard", { schema: { querystring: DashboardQuery } }, async (req) =>
    dashboard(opts.db, await who(req), req.query),
  );
  app.get("/v1/attention", { schema: { querystring: AttentionQuery } }, async (req) =>
    attention(opts.db, await who(req), req.query),
  );

  app.get("/v1/reports/daily-sales", { schema: { querystring: DailySalesQuery } }, async (req) =>
    dailySales(opts.db, await who(req), req.query),
  );
  app.get("/v1/reports/material-sales", { schema: { querystring: MaterialSalesQuery } }, async (req) =>
    materialSales(opts.db, await who(req), req.query),
  );
  app.get("/v1/reports/dues-ageing", { schema: { querystring: DuesQuery } }, async (req) =>
    duesAgeing(opts.db, await who(req), req.query),
  );
  // `boulder-yield` is the spec's name (Fuel & Boulder §7) for the same Boulder Intake and Stock Summary.
  for (const path of ["/v1/reports/boulder-stock", "/v1/reports/boulder-yield"])
    app.get(path, { schema: { querystring: BoulderStockQuery } }, async (req) =>
      boulderStock(opts.db, await who(req), req.query),
    );
  app.get("/v1/reports/fuel", { schema: { querystring: FuelReportQuery } }, async (req) =>
    fuelReportOf(opts.db, await who(req), req.query),
  );
  app.get("/v1/reports/expenses", { schema: { querystring: ExpensesQuery } }, async (req) =>
    expensesReport(opts.db, await who(req), req.query),
  );
  app.get("/v1/reports/vehicle-freight", { schema: { querystring: VehicleFreightQuery } }, async (req) =>
    vehicleFreight(opts.db, await who(req), req.query),
  );
  app.get("/v1/reports/royalty-register", { schema: { querystring: RoyaltyQuery } }, async (req) =>
    royaltyRegister(opts.db, await who(req), req.query),
  );

  app.post("/v1/exports", { schema: { body: ExportBody } }, async (req, reply) =>
    reply.status(202).send(await createExport(opts.db, opts.jobs, await who(req), req.body, req.traceId)),
  );
  app.get("/v1/exports/:id", { schema: { params: z.object({ id: z.uuid() }) } }, async (req) =>
    getExport(opts.db, await who(req), req.params.id),
  );
  // The finished file (CA workbook or report PDF): a signed 10-minute link, requester or owner only.
  app.get("/v1/exports/:id/download", { schema: { params: z.object({ id: z.uuid() }) } }, async (req) =>
    exportDownload(files, await who(req), req.params.id),
  );
}
