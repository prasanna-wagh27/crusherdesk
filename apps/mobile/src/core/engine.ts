import type { Me } from "@crusherdesk/api-client";
import { can, newId } from "@crusherdesk/shared";
import {
  createSyncLoop,
  DIAGNOSTICS_INTERVAL_MS,
  drainFileCleanup,
  type PhotoFiles,
  pendingCount,
  queuePhoto,
  recordDiagnostics,
  type StorageCapacity,
  SYNC_INTERVAL_MS,
  storageGuard,
  uploadDiagnostics,
  uploadPhotos,
} from "@crusherdesk/sync";
import { cleanupReceipts, rates } from "./catalog.ts";
import {
  type CabinSession,
  replicaScope,
  revoked,
  type SendCase,
  type SupportCase,
  sessionExpired,
  VERSION,
} from "./session.ts";
import { type Draft, type Plant, type Receipt, saveTrip, TripIssue } from "./trip.ts";

export interface EngineState {
  online: boolean;
  pending: number;
  initializing: boolean;
  storageWarning: boolean;
  photosAllowed: boolean;
}
export interface Files extends PhotoFiles {
  capacity(): StorageCapacity;
}
type ExitReason = "revoked" | "expired" | "scope";

export function plantsFrom(me: Me): Plant[] {
  return me.plants.map(({ id, code, name, address, mode, stateCode, settings }) => ({
    id,
    code,
    name,
    address,
    mode: mode === "brass_only" ? "brass_only" : "weighbridge",
    state: stateCode,
    gst: settings?.gstEnabled === true,
    royaltyMode: settings?.royaltyMode ?? "off",
    billRoyalty: settings?.royaltyAsBillLine === true,
    printAmounts: settings?.printAmounts === true,
    language: settings?.challanLang === "hi" || settings?.challanLang === "en" ? settings.challanLang : "mr",
    copies: settings?.copies && settings.copies >= 1 && settings.copies <= 3 ? settings.copies : 1,
    paper: settings?.paper ?? "58mm",
  }));
}
export function cabinEngine(input: {
  session: CabinSession;
  files: Files;
  onChange: (state: EngineState) => void;
  onIdentity: (me: Me) => void;
  onClosing?: () => void;
  onExit: (reason: ExitReason) => Promise<void>;
  now?: () => number;
}) {
  const { session, files } = input;
  const { db, api } = session;
  const now = input.now ?? Date.now;
  const sessionId = newId();
  let active = true;
  let connected = false;
  let healthy = true;
  let storageFailed = false;
  let initializing = db.state("cursor") === undefined;
  let syncing: Promise<void> | undefined;
  let background: Promise<void> | undefined;
  let nextDiag = 0;
  const fileJobs = new Set<Promise<unknown>>();
  const loop = createSyncLoop(db, api, { historyDays: () => session.me.membership.historyDays, now });

  function update() {
    if (!active) return;
    let storage = { warn: false, photosAllowed: false };
    try {
      storage = storageGuard(files.capacity());
    } catch {
      storage.warn = true;
    }
    input.onChange({
      online: connected && healthy,
      pending: pendingCount(db),
      initializing,
      storageWarning: storage.warn || storageFailed,
      photosAllowed: storage.photosAllowed,
    });
  }

  function buffer(event: Parameters<typeof recordDiagnostics>[1][number]) {
    try {
      recordDiagnostics(db, [event], now());
    } catch {
      // A full disk can prevent diagnostics after a trip is already committed.
      storageFailed = true;
    }
  }

  function technical(action: "trip.save" | "photo.capture", traceId: string, entity: string) {
    buffer({
      evt: "action.tap",
      lvl: "info",
      trace_id: traceId,
      session_id: sessionId,
      entity: "trips",
      entity_ids: [entity],
      app_version: VERSION,
      data: { action },
    });
  }

  function printResult(ok: boolean, traceId: string, id: string) {
    if (!active) return;
    buffer({
      evt: "print.result",
      lvl: ok ? "info" : "warn",
      trace_id: traceId,
      session_id: sessionId,
      entity: "trips",
      entity_ids: [id],
      app_version: VERSION,
      data: { ok, code: ok ? "ok" : "printer_offline" },
    });
    update();
    void tick();
  }

  function fault(error: unknown) {
    if (!active) return;
    const reason = revoked(error) ? "revoked" : sessionExpired(error) ? "expired" : undefined;
    if (reason) exit(reason);
    else {
      healthy = false;
      update();
    }
  }

  function exit(reason: ExitReason) {
    if (!active) return;
    active = false;
    clearInterval(timer);
    input.onClosing?.();
    // Schedule teardown after current handlers return, so no worker awaits itself.
    void Promise.resolve().then(async () => {
      await Promise.allSettled([syncing, background, ...fileJobs]);
      await input.onExit(reason);
    });
  }

  async function sendCases(send: SendCase) {
    for (const row of db.all<{ id: string; data: string }>("SELECT id, data FROM cabin_cases")) {
      const receipt = await send(JSON.parse(row.data) as SupportCase);
      db.transaction(() => {
        db.setState(`cabin.case:${row.id}`, receipt.case_no);
        db.run("DELETE FROM cabin_cases WHERE id = ?", row.id);
      });
    }
  }

  function auxiliary() {
    if (!background && active && connected) {
      background = (async () => {
        await drainFileCleanup(db, (id, path) => files.remove(id, path));
        const errors = await uploadPhotos(db, api, files, now());
        const lost = errors.find(({ error }) => revoked(error) || sessionExpired(error));
        if (lost) throw lost.error;
        await sendCases((report) => api.openSupportCase(report));
        if (now() >= nextDiag) {
          nextDiag = now() + DIAGNOSTICS_INTERVAL_MS;
          await uploadDiagnostics(db, api, now());
        }
      })()
        .catch(fault)
        .finally(() => {
          background = undefined;
          update();
        });
    }
  }

  function tick() {
    if (!connected || !active) return Promise.resolve();
    if (!syncing) {
      syncing = (async () => {
        const me = await api.me();
        if (replicaScope(me) !== replicaScope(session.me)) {
          exit("scope");
          return;
        }
        session.me = me;
        const encoded = JSON.stringify(me);
        if (db.state("cabin.identity") !== encoded) {
          db.setState("cabin.identity", encoded);
          input.onIdentity(me);
        }
        await loop();
        cleanupReceipts(db);
        initializing = false;
        healthy = true;
        auxiliary();
      })()
        .catch(fault)
        .finally(() => {
          syncing = undefined;
          update();
        });
    }
    return syncing;
  }

  const timer = setInterval(() => {
    void tick();
  }, SYNC_INTERVAL_MS);
  return {
    get active() {
      return active;
    },
    tick,
    network(online: boolean) {
      connected = online;
      update();
      if (online) void tick();
    },
    update,
    async stop() {
      active = false;
      clearInterval(timer);
      await Promise.allSettled([syncing, background, ...fileJobs]);
    },
    create(draft: Draft, plant: Plant, photo?: string) {
      if (!active) throw new TripIssue("cabin.signIn");
      const membership = session.me.membership;
      if (!can(membership, "trip.create")) throw new TripIssue("cabin.authFailed");
      if (draft.gate && !can(membership, "payment.in.gate")) throw new TripIssue("cabin.authFailed");
      const receipt = saveTrip(db, session.device.code, {
        draft,
        plant,
        hideMoney: membership.hideMoney,
        canOverrideCredit: can(membership, "credit.override"),
        rates: membership.hideMoney ? [] : rates(db, plant.id),
        now: new Date(now()),
      });
      technical("trip.save", receipt.traceId, receipt.id);
      if (photo) {
        let job: Promise<unknown>;
        job = (async () => {
          const capacity = files.capacity();
          await queuePhoto(
            db,
            files,
            capacity,
            photo,
            { owner_type: "trip", owner_id: receipt.id, plant_id: plant.id, kind: "weigh_slip" },
            { traceId: receipt.traceId },
          );
        })()
          .catch(() => technical("photo.capture", receipt.traceId, receipt.id))
          .finally(() => {
            fileJobs.delete(job);
            update();
          });
        fileJobs.add(job);
      }
      update();
      void tick();
      return receipt;
    },
    printResult,
    report(body: SupportCase) {
      db.run("INSERT OR IGNORE INTO cabin_cases (id, data) VALUES (?, ?)", body.id, JSON.stringify(body));
      auxiliary();
    },
    caseNumber: (id: string) => db.state(`cabin.case:${id}`),
  };
}

export type Engine = ReturnType<typeof cabinEngine>;
export type { Receipt };
