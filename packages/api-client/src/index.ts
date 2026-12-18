import { ERROR_HTTP_STATUS, type ErrorCode, newId } from "@crusherdesk/shared";
import type { z } from "zod";
import type {
  CancelBody,
  cancelInvoice,
  getInvoice,
  IssueBody,
  issueInvoice,
  ListInvoicesQuery,
  listInvoices,
  PreviewBody,
  previewInvoices,
} from "../../../apps/api/src/billing/invoices.ts";
import type {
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
} from "../../../apps/api/src/boulder/rest.ts";
import type { CashbookQuery, cashbook } from "../../../apps/api/src/cash/cashbook.ts";
import type {
  CloseDayBody,
  closeDay,
  closingPreview,
  reopenDay,
} from "../../../apps/api/src/cash/day-closing.ts";
import type { LedgerQuery, partyLedger } from "../../../apps/api/src/cash/ledger.ts";
import type {
  BlockOut,
  listDevices,
  registerDevice,
  revokeDevice,
} from "../../../apps/api/src/devices/devices.ts";
import type { IngestResult } from "../../../apps/api/src/diag/ingest.ts";
import type {
  attachmentLink,
  confirmUpload,
  createUpload,
  putFile,
  UploadBody,
} from "../../../apps/api/src/files/attachments.ts";
import type {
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
} from "../../../apps/api/src/fuel/rest.ts";
import type { commitImport, dryRun } from "../../../apps/api/src/import/service.ts";
import type { MasterQuery, searchMasters } from "../../../apps/api/src/masters/search.ts";
import type { getMe } from "../../../apps/api/src/member.ts";
import type {
  CreateMemberBody,
  createMember,
  listMembers,
  resetOperatorPassword,
  UpdateMemberBody,
  updateMember,
} from "../../../apps/api/src/members/members.ts";
import type { getOcr, OcrBody, requestOcr } from "../../../apps/api/src/ocr/service.ts";
import type {
  challanPdf,
  invoicePdf,
  requestStatement,
  StatementBody,
} from "../../../apps/api/src/pdf/service.ts";
import type { CreatePlantBody, createPlant } from "../../../apps/api/src/plants/plants.ts";
import type { getSettings, putSettings, SettingsBody } from "../../../apps/api/src/plants/settings.ts";
import type { BinQuery, listBin, restoreFromBin } from "../../../apps/api/src/recycle/recycle-bin.ts";
import type { AttentionQuery, attention } from "../../../apps/api/src/reports/attention.ts";
import type { DashboardQuery, dashboard } from "../../../apps/api/src/reports/dashboard.ts";
import type {
  createExport,
  ExportBody,
  exportDownload,
  getExport,
} from "../../../apps/api/src/reports/exports.ts";
import type {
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
} from "../../../apps/api/src/reports/reports.ts";
import type { CaseBody, openCase } from "../../../apps/api/src/support/cases.ts";
import type { PullQuery, pullRows } from "../../../apps/api/src/sync/pull.ts";
import type { PushBody, pushOps } from "../../../apps/api/src/sync/push.ts";
import type { CreateTripBody, createTrip } from "../../../apps/api/src/trips/create-trip.ts";
import type {
  cancelTrip,
  ListTripsQuery,
  listTrips,
  lookupTrip,
  markPrinted,
  ReasonBody,
  RejectBody,
  rejectTrip,
  SignBody,
  signTrip,
} from "../../../apps/api/src/trips/lifecycle.ts";
import type {
  BinTripBody,
  binTrip,
  EditTripBody,
  editTrip,
  RestoreTripBody,
  restoreTrip,
} from "../../../apps/api/src/trips/trip-change-routes.ts";
import type { tripHistory } from "../../../apps/api/src/trips/trip-changes.ts";

export type { BlockOut, IngestResult };

type Wire<T> = T extends Date
  ? string
  : T extends readonly (infer U)[]
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;
type Result<F extends (...args: never[]) => unknown> = Wire<Awaited<ReturnType<F>>>;
export type SyncOperation = z.input<typeof PushBody>["ops"][number];
export type SyncResult = Result<typeof pushOps>["results"][number];
export type Me = Result<typeof getMe>;
export type Trip = Result<typeof listTrips>["trips"][number];
export type TripCreate = z.input<typeof CreateTripBody>;
export type TripEdit = z.input<typeof EditTripBody>;
export type TripHistory = Result<typeof tripHistory>;
/** `server_at` is missing from servers older than the phone clock fix. */
export type PullPage = Omit<Result<typeof pullRows>, "server_at"> & { server_at?: string };
export type UploadRequest = z.input<typeof UploadBody>;
export type PhotoUploadResult = Result<typeof createUpload>;

export interface RequestOptions {
  signal?: AbortSignal;
  traceId?: string;
  totpCode?: string;
}
type StepUp = RequestOptions & { totpCode: string };
export interface ClientOptions {
  baseUrl: string;
  /** Identify the session's account, user and device for TanStack Query cache isolation. */
  cacheScope: string;
  /** `companyCode` picks the company when one login belongs to several (x-company-code). */
  session?: () => { token?: string; deviceId?: string; companyCode?: string | null };
  fetch?: typeof fetch;
  traceId?: () => string;
}

/**
 * One phone, several companies: the API answers 403 `company_code_required` with the codes to
 * choose from. Returns them, or null for any other error.
 */
export function companyCodesRequired(error: unknown): string[] | null {
  if (!(error instanceof ApiError) || error.status !== 403) return null;
  if (error.details.reason !== "company_code_required") return null;
  const codes = error.details.company_codes;
  return Array.isArray(codes) && codes.every((c) => typeof c === "string") ? (codes as string[]) : null;
}

/**
 * Login with OTP refusals (POST /v1/auth/otp/send and /verify) → the `login.*` message key the
 * screen shows, or null for any other error.
 */
export function otpErrorKey(error: unknown): string | null {
  if (!(error instanceof ApiError)) return null;
  const reason = error.details.reason;
  const keys = Array.isArray(error.details.keys) ? error.details.keys : [];
  if (reason === "not_registered") return "login.notRegistered";
  if (reason === "otp_cooldown") return "login.otpWait";
  if (reason === "otp_locked") return "login.otpLocked";
  if (reason === "password_locked") return "login.passwordLocked";
  if (keys.includes("otp_invalid")) return "login.otpInvalid";
  if (error.code === "validation") return "login.mobileInvalid";
  if (
    typeof reason === "string" &&
    [
      "otp_ip_limit",
      "daily_unique_limit",
      "otp_not_configured",
      "otp_send_failed",
      "otp_verify_failed",
    ].includes(reason)
  )
    return "login.otpBusy";
  return null;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | "http_error";
  readonly messageKey: string;
  readonly details: Record<string, unknown>;
  readonly traceId: string;
  readonly retryAfterMs: number | null;

  constructor(
    status: number,
    code: ApiError["code"],
    messageKey: string,
    details: ApiError["details"],
    traceId: string,
    retryAfterMs: number | null,
  ) {
    super(messageKey);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.messageKey = messageKey;
    this.details = details;
    this.traceId = traceId;
    this.retryAfterMs = retryAfterMs;
  }
}
type Query = Record<string, unknown>;
type Method = "GET" | "POST" | "PUT" | "PATCH";
type Binary = ArrayBuffer | Blob;
const segment = encodeURIComponent;

export function createApiClient(options: ClientOptions) {
  const base = new URL(options.baseUrl);
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);

  async function request(
    method: Method,
    path: string,
    opts: RequestOptions = {},
    query?: Query,
    body?: string | Binary,
    mediaType?: string,
    encoding?: "gzip",
  ) {
    const url = new URL(path, base);
    if (url.origin !== base.origin)
      throw new TypeError("CrusherDesk request must stay on the configured origin");
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }
    const traceId = opts.traceId ?? (options.traceId ?? newId)();
    const headers = new Headers({ "x-trace-id": traceId });
    const session = options.session?.();
    if (session?.deviceId) headers.set("x-device-id", session.deviceId);
    if (session?.token) headers.set("authorization", `Bearer ${session.token}`);
    if (session?.companyCode) headers.set("x-company-code", session.companyCode);
    if (opts.totpCode) headers.set("x-totp-code", opts.totpCode);
    if (mediaType) headers.set("content-type", mediaType);
    if (encoding) headers.set("content-encoding", encoding);
    const response = await fetcher(url, {
      method,
      headers,
      body,
      signal: opts.signal,
      credentials: "include",
      redirect: "error",
    });
    if (response.ok) return response;
    const error = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    const code =
      typeof error?.code === "string" && Object.hasOwn(ERROR_HTTP_STATUS, error.code)
        ? (error.code as ErrorCode)
        : "http_error";
    const retry = response.headers.get("retry-after");
    throw new ApiError(
      response.status,
      code,
      typeof error?.message_key === "string" ? error.message_key : `errors.${code}`,
      error?.details && typeof error.details === "object" ? (error.details as Record<string, unknown>) : {},
      response.headers.get("x-trace-id") ?? traceId,
      retry === null
        ? null
        : Math.max(0, Number.isNaN(Number(retry)) ? Date.parse(retry) - Date.now() : Number(retry) * 1000) ||
            null,
    );
  }
  const get = async <T>(path: string, query: Query | undefined, opts?: RequestOptions): Promise<T> =>
    (await request("GET", path, opts, query)).json() as Promise<T>;
  const send = async <T>(
    method: "POST" | "PUT" | "PATCH",
    path: string,
    body: unknown,
    opts?: RequestOptions,
  ): Promise<T> =>
    (
      await request(
        method,
        path,
        opts,
        undefined,
        body === undefined ? undefined : JSON.stringify(body),
        body === undefined ? undefined : "application/json",
      )
    ).json() as Promise<T>;
  const raw = async <T>(
    method: "POST" | "PUT",
    path: string,
    body: Binary,
    mime: string,
    opts?: RequestOptions,
  ): Promise<T> => (await request(method, path, opts, undefined, body, mime)).json() as Promise<T>;

  return {
    cacheScope: options.cacheScope,
    auth: (path: string, method: "GET" | "POST" = "GET", body?: unknown, opts?: RequestOptions) => {
      const target = new URL(`/v1/auth/${path}`, base);
      if (!target.pathname.startsWith("/v1/auth/")) throw new TypeError("Invalid Better Auth route");
      // The bearer token is in the response headers. The Better Auth caller owns the auth payload.
      return request(
        method,
        target.href,
        opts,
        undefined,
        body === undefined ? undefined : JSON.stringify(body),
        body === undefined ? undefined : "application/json",
      );
    },
    health: (opts?: RequestOptions) => get<{ status: "ok" }>("/healthz", undefined, opts),
    readiness: (opts?: RequestOptions) =>
      get<{ status: "ok"; checks: { db: "ok"; valkey: "ok" } }>("/readyz", undefined, opts),
    openApi: (opts?: RequestOptions) =>
      get<{ openapi: string; paths: Record<string, unknown> }>("/v1/openapi.json", undefined, opts),
    me: (opts?: RequestOptions) => get<Me>("/v1/me", undefined, opts),
    setLanguage: (language: "mr" | "hi" | "en", opts?: RequestOptions) =>
      send<{ language: typeof language }>("PUT", "/v1/me/language", { language }, opts),
    invoices: (query: z.input<typeof ListInvoicesQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof listInvoices>>("/v1/invoices", query, opts),
    listDevices: (opts?: RequestOptions) =>
      get<{ devices: Result<typeof listDevices> }>("/v1/devices", undefined, opts),
    registerDevice: (body: Parameters<typeof registerDevice>[2], opts?: RequestOptions) =>
      send<Result<typeof registerDevice>>("POST", "/v1/devices/register", body, opts),
    revokeDevice: (id: string, opts: StepUp) =>
      send<Result<typeof revokeDevice>>("POST", `/v1/devices/${segment(id)}/revoke`, undefined, opts),
    topUp: (seriesId: string, opts?: RequestOptions) =>
      send<{ block: BlockOut }>("POST", "/v1/numbering/blocks", { series_id: seriesId }, opts),
    push: (ops: SyncOperation[], opts?: RequestOptions) =>
      send<Result<typeof pushOps>>("POST", "/v1/sync/push", { ops }, opts),
    pull: (query: { cursor?: number; limit?: number } = {}, opts?: RequestOptions) =>
      get<PullPage>("/v1/sync/pull", query satisfies z.input<typeof PullQuery>, opts),
    openSupportCase: (body: z.input<typeof CaseBody>, opts?: RequestOptions) =>
      send<Result<typeof openCase>>("POST", "/v1/support/cases", body, opts),
    diagnostics: (data: Binary, caseId?: string, opts?: RequestOptions) =>
      request("POST", "/v1/diag/batch", opts, { case: caseId }, data, "application/x-ndjson", "gzip").then(
        (result) => result.json() as Promise<IngestResult>,
      ),
    upload: (body: UploadRequest, opts?: RequestOptions) =>
      send<PhotoUploadResult>("POST", "/v1/uploads", body, opts),
    putFile: (path: string, bytes: Binary, mime: UploadRequest["mime"], opts?: RequestOptions) =>
      raw<Result<typeof putFile>>("PUT", path, bytes, mime, opts),
    confirmUpload: (id: string, opts?: RequestOptions) =>
      send<Result<typeof confirmUpload>>("POST", `/v1/uploads/${segment(id)}/confirm`, undefined, opts),
    attachment: (id: string, opts?: RequestOptions) =>
      get<Result<typeof attachmentLink>>(`/v1/attachments/${segment(id)}`, undefined, opts),
    downloadFile: (path: string, opts?: RequestOptions) =>
      request("GET", path, opts).then((result) => result.arrayBuffer()),
    searchMasters: (
      entity: Parameters<typeof searchMasters>[2],
      query: z.input<typeof MasterQuery> = {},
      opts?: RequestOptions,
    ) => get<Result<typeof searchMasters>>(`/v1/masters/${segment(entity)}`, query, opts),
    importWorkbook: (entity: Parameters<typeof dryRun>[2], data: Binary, opts?: RequestOptions) =>
      raw<Result<typeof dryRun>>(
        "POST",
        `/v1/import/${segment(entity)}`,
        data,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        opts,
      ),
    purgeRecords: (ids: string[], opts: StepUp) =>
      send<{ purged: number; by_entity: Record<string, number>; files: "queued" | "none" | "pending" }>(
        "POST",
        "/v1/recycle-bin/purge",
        { ids },
        opts,
      ),
    restoreRecords: (
      ids: string[],
      reason?: z.input<typeof RestoreTripBody>["reason"],
      opts?: RequestOptions,
    ) => send<Result<typeof restoreFromBin>>("POST", "/v1/recycle-bin/restore", { ids, reason }, opts),
    reopenDay: (id: string, opts: StepUp) =>
      send<Result<typeof reopenDay>>("POST", `/v1/day-closings/${segment(id)}/reopen`, undefined, opts),
    lookupTrip: (challanNo: string, opts?: RequestOptions) =>
      get<Result<typeof lookupTrip>>("/v1/trips/lookup", { challan_no: challanNo }, opts),
    trips: (query: z.input<typeof ListTripsQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof listTrips>>("/v1/trips", query, opts),
    cashbook: (query: z.input<typeof CashbookQuery>, opts?: RequestOptions) =>
      get<Result<typeof cashbook>>("/v1/cashbook", query, opts),
    closingPreview: (query: z.input<typeof CashbookQuery>, opts?: RequestOptions) =>
      get<Result<typeof closingPreview>>("/v1/day-closings", query, opts),
    partyLedger: (id: string, query: z.input<typeof LedgerQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof partyLedger>>(`/v1/parties/${segment(id)}/ledger`, query, opts),
    invoice: (id: string, opts?: RequestOptions) =>
      get<Result<typeof getInvoice>>(`/v1/invoices/${segment(id)}`, undefined, opts),
    recycleBin: (query: z.input<typeof BinQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof listBin>>("/v1/recycle-bin", query, opts),
    dashboard: (query: z.input<typeof DashboardQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof dashboard>>("/v1/dashboard", query, opts),
    attention: (query: z.input<typeof AttentionQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof attention>>("/v1/attention", query, opts),
    dailySales: (query: z.input<typeof DailySalesQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof dailySales>>("/v1/reports/daily-sales", query, opts),
    materialSales: (query: z.input<typeof MaterialSalesQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof materialSales>>("/v1/reports/material-sales", query, opts),
    duesAgeing: (query: z.input<typeof DuesQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof duesAgeing>>("/v1/reports/dues-ageing", query, opts),
    boulderStock: (query: z.input<typeof BoulderStockQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof boulderStock>>("/v1/reports/boulder-stock", query, opts),
    boulderEntries: (query: z.input<typeof ListBoulderQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof listBoulderEntries>>("/v1/boulder-entries", query, opts),
    createBoulderEntries: (body: z.input<typeof CreateBoulderBody>, opts?: RequestOptions) =>
      send<Result<typeof createBoulderEntries>>("POST", "/v1/boulder-entries", body, opts),
    patchBoulderEntry: (id: string, body: z.input<typeof PatchBoulderBody>, opts?: RequestOptions) =>
      send<Result<typeof patchBoulderEntry>>("PATCH", `/v1/boulder-entries/${segment(id)}`, body, opts),
    cancelBoulderEntry: (id: string, body: z.input<typeof ReasonBody>, opts?: RequestOptions) =>
      send<Result<typeof cancelEntry>>("POST", `/v1/boulder-entries/${segment(id)}/cancel`, body, opts),
    fuelEntries: (query: z.input<typeof ListFuelQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof listFuelEntries>>("/v1/fuel/entries", query, opts),
    createFuelEntry: (body: z.input<typeof CreateFuelBody>, opts?: RequestOptions) =>
      send<Result<typeof createFuelEntry>>("POST", "/v1/fuel/entries", body, opts),
    patchFuelEntry: (id: string, body: z.input<typeof PatchFuelBody>, opts?: RequestOptions) =>
      send<Result<typeof patchFuelEntry>>("PATCH", `/v1/fuel/entries/${segment(id)}`, body, opts),
    cancelFuelEntry: (id: string, body: z.input<typeof ReasonBody>, opts?: RequestOptions) =>
      send<Result<typeof cancelFuel>>("POST", `/v1/fuel/entries/${segment(id)}/cancel`, body, opts),
    machinery: (query: z.input<typeof ListMachineryQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof listMachinery>>("/v1/machinery", query, opts),
    createMachinery: (body: z.input<typeof CreateMachineryBody>, opts?: RequestOptions) =>
      send<Result<typeof createMachinery>>("POST", "/v1/machinery", body, opts),
    patchMachinery: (id: string, body: z.input<typeof PatchMachineryBody>, opts?: RequestOptions) =>
      send<Result<typeof patchMachinery>>("PATCH", `/v1/machinery/${segment(id)}`, body, opts),
    fuelReport: (query: z.input<typeof FuelReportQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof fuelReportOf>>("/v1/reports/fuel", query, opts),
    boulderRates: (query: z.input<typeof ListRatesQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof listBoulderRates>>("/v1/boulder-rates", query, opts),
    createBoulderRate: (body: z.input<typeof CreateRateBody>, opts?: RequestOptions) =>
      send<Result<typeof createBoulderRate>>("POST", "/v1/boulder-rates", body, opts),
    patchBoulderRate: (id: string, body: z.input<typeof PatchRateBody>, opts?: RequestOptions) =>
      send<Result<typeof patchBoulderRate>>("PATCH", `/v1/boulder-rates/${segment(id)}`, body, opts),
    expenses: (query: z.input<typeof ExpensesQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof expensesReport>>("/v1/reports/expenses", query, opts),
    vehicleFreight: (query: z.input<typeof VehicleFreightQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof vehicleFreight>>("/v1/reports/vehicle-freight", query, opts),
    royaltyRegister: (query: z.input<typeof RoyaltyQuery> = {}, opts?: RequestOptions) =>
      get<Result<typeof royaltyRegister>>("/v1/reports/royalty-register", query, opts),
    exportStatus: (id: string, opts?: RequestOptions) =>
      get<Result<typeof getExport>>(`/v1/exports/${segment(id)}`, undefined, opts),
    exportDownload: (id: string, opts?: RequestOptions) =>
      get<Result<typeof exportDownload>>(`/v1/exports/${segment(id)}/download`, undefined, opts),
    plantSettings: (id: string, opts?: RequestOptions) =>
      get<Result<typeof getSettings>>(`/v1/plants/${segment(id)}/settings`, undefined, opts),
    members: (opts?: RequestOptions) => get<Result<typeof listMembers>>("/v1/members", undefined, opts),
    ocrStatus: (id: string, opts?: RequestOptions) =>
      get<Result<typeof getOcr>>(`/v1/ocr/${segment(id)}`, undefined, opts),
    invoicePdf: (id: string, opts?: RequestOptions) =>
      get<Result<typeof invoicePdf>["body"]>(`/v1/invoices/${segment(id)}/pdf`, undefined, opts),
    challanPdf: (id: string, opts?: RequestOptions) =>
      get<Result<typeof challanPdf>["body"]>(`/v1/trips/${segment(id)}/pdf`, undefined, opts),
    createTrip: (body: z.input<typeof CreateTripBody>, opts?: RequestOptions) =>
      send<Result<typeof createTrip>>("POST", "/v1/trips", body, opts),
    signTrip: (id: string, body: z.input<typeof SignBody>, opts?: RequestOptions) =>
      send<Result<typeof signTrip>>("POST", `/v1/trips/${segment(id)}/sign`, body, opts),
    markPrinted: (id: string, opts?: RequestOptions) =>
      send<Result<typeof markPrinted>>("POST", `/v1/trips/${segment(id)}/mark-printed`, undefined, opts),
    cancelTrip: (id: string, body: z.input<typeof ReasonBody>, opts?: RequestOptions) =>
      send<Result<typeof cancelTrip>>("POST", `/v1/trips/${segment(id)}/cancel`, body, opts),
    rejectTrip: (id: string, body: z.input<typeof RejectBody>, opts?: RequestOptions) =>
      send<Result<typeof rejectTrip>>("POST", `/v1/trips/${segment(id)}/reject`, body, opts),
    editTrip: (id: string, body: z.input<typeof EditTripBody>, opts?: RequestOptions) =>
      send<Result<typeof editTrip>>("PATCH", `/v1/trips/${segment(id)}`, body, opts),
    binTrip: (id: string, body: z.input<typeof BinTripBody>, opts?: RequestOptions) =>
      send<Result<typeof binTrip>>("POST", `/v1/trips/${segment(id)}/bin`, body, opts),
    restoreTrip: (id: string, body: z.input<typeof RestoreTripBody>, opts?: RequestOptions) =>
      send<Result<typeof restoreTrip>>("POST", `/v1/trips/${segment(id)}/restore`, body, opts),
    tripHistory: (id: string, opts?: RequestOptions) =>
      get<Result<typeof tripHistory>>(`/v1/trips/${segment(id)}/history`, undefined, opts),
    closeDay: (body: z.input<typeof CloseDayBody>, opts?: RequestOptions) =>
      send<Result<typeof closeDay>>("POST", "/v1/day-closings", body, opts),
    previewInvoice: (body: z.input<typeof PreviewBody>, opts?: RequestOptions) =>
      send<Result<typeof previewInvoices>>("POST", "/v1/invoices/preview", body, opts),
    issueInvoice: (body: z.input<typeof IssueBody>, opts?: RequestOptions) =>
      send<Result<typeof issueInvoice>>("POST", "/v1/invoices", body, opts),
    cancelInvoice: (id: string, body: z.input<typeof CancelBody>, opts?: RequestOptions) =>
      send<Result<typeof cancelInvoice>>("POST", `/v1/invoices/${segment(id)}/cancel`, body, opts),
    createExport: (body: z.input<typeof ExportBody>, opts?: RequestOptions) =>
      send<Result<typeof createExport>>("POST", "/v1/exports", body, opts),
    createPlant: (body: z.input<typeof CreatePlantBody>, opts?: RequestOptions) =>
      send<Result<typeof createPlant>>("POST", "/v1/plants", body, opts),
    putPlantSettings: (id: string, body: z.input<typeof SettingsBody>, opts?: RequestOptions) =>
      send<Result<typeof putSettings>>("PUT", `/v1/plants/${segment(id)}/settings`, body, opts),
    createMember: (body: z.input<typeof CreateMemberBody>, opts?: RequestOptions) =>
      send<Result<typeof createMember>>("POST", "/v1/members", body, opts),
    updateMember: (id: string, body: z.input<typeof UpdateMemberBody>, opts?: RequestOptions) =>
      send<Result<typeof updateMember>>("PUT", `/v1/members/${segment(id)}`, body, opts),
    resetOperatorPassword: (id: string, opts?: RequestOptions) =>
      send<Result<typeof resetOperatorPassword>>(
        "POST",
        `/v1/members/${segment(id)}/reset-password`,
        undefined,
        opts,
      ),
    requestOcr: (body: z.input<typeof OcrBody>, opts?: RequestOptions) =>
      send<Result<typeof requestOcr>>("POST", "/v1/ocr", body, opts),
    requestStatement: (id: string, body: z.input<typeof StatementBody>, opts?: RequestOptions) =>
      send<Result<typeof requestStatement>>("POST", `/v1/parties/${segment(id)}/statement`, body, opts),
    commitImport: (id: string, opts?: RequestOptions) =>
      send<Result<typeof commitImport>>("POST", `/v1/import/${segment(id)}/commit`, undefined, opts),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
