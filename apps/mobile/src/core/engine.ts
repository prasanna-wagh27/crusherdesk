import type { Me } from "@crusherdesk/api-client";
import { can, newId } from "@crusherdesk/shared";
import {
  clockKnown,
  createSyncLoop,
  DIAGNOSTICS_INTERVAL_MS,
  discardRejected,
  drainFileCleanup,
  type PhotoFiles,
  pendingCount,
  queuePhoto,
  recordDiagnostics,
  rejectedCount,
  rejectedOps,
  retryRejected,
  type StorageCapacity,
  SYNC_INTERVAL_MS,
  storageGuard,
  trustedNow,
  uploadDiagnostics,
  uploadPhotos,
} from "@crusherdesk/sync";
import { addMedia, queueCase, sendCases, syncMedia } from "./background.ts";
import { cleanupReceipts, rates } from "./catalog.ts";
import {
  type CabinSession,
  LANGUAGE_PENDING,
  pendingLanguage,
  replicaScope,
  revoked,
  type SupportCase,
  sessionExpired,
  VERSION,
} from "./session.ts";
import { type Draft, missingPhotos, type Plant, type Receipt, saveTrip, TripIssue } from "./trip.ts";

export interface EngineState {
  online: boolean;
  pending: number;
  /** Entries the server turned down; kept on the phone until retried or removed. */
  rejected: number;
  initializing: boolean;
  storageWarning: boolean;
  /** True on a phone that has never synced: entries are dated from its own clock until it does. */
  clockUnknown?: boolean;
  stockWarning?: boolean;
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
    defaultUnit:
      settings?.defaultUnit === "ton" || settings?.defaultUnit === "cft" ? settings.defaultUnit : "brass",
    photoRequired: settings?.photoRequired as Record<string, boolean> | undefined,
    boulderIntake: settings?.boulderIntake,
    boulderSlipPrint: settings?.boulderSlipPrint === true,
    boulderTonsPerBrassMilli:
      typeof settings?.boulderTonsPerBrassMilli === "number" ? settings.boulderTonsPerBrassMilli : 4500,
    rejectedLoadTracking: settings?.rejectedLoadTracking,
  }));
}
export function cabinEngine(input: {
  session: CabinSession;
  files: Files;
  onChange: (state: EngineState) => void;
  onIdentity: (me: Me) => void;
  onClosing?: () => void;
  onExit: (reason: ExitReason, scope?: Me) => Promise<void>;
  now?: () => number;
}) {
  const { session, files } = input;
  const { db, api } = session;
  // Entries are dated from the server's time, never the phone's own date (third pass #4).
  const now = input.now ?? (() => trustedNow(db));
  const sessionId = newId();
  let active = true;
  let connected = false;
  let healthy = true;
  let storageFailed = false;
  let initializing = db.state("cursor") === undefined;
  let syncing: Promise<void> | undefined;
  let rerun = false;
  let background: Promise<void> | undefined;
  let nextDiag = 0;
  const fileJobs = new Set<Promise<unknown>>();
  let stockWarning = false;
  const loop = createSyncLoop(
    db,
    {
      ...api,
      push: async (...args) => {
        const result = await api.push(...args);
        if (result.results.some((row) => row.flags?.includes("oversell_warning"))) stockWarning = true;
        return result;
      },
    },
    {
      historyDays: () => session.me.membership.historyDays,
      numberBlocks: () =>
        session.me.membership.plantIds.some((id) => can(session.me.membership, "trip.create", id)),
      // The same rule the server applies to top-ups (devices.ts), so a plant this login can't enter at
      // never answers `forbidden` and marks sync unhealthy on every tick.
      numberSeries: (series) =>
        can(
          session.me.membership,
          series.kind === "boulder_in" ? "boulder.create" : "trip.create",
          series.plant_id,
        ),
      now,
    },
  );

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
      rejected: rejectedCount(db),
      initializing,
      storageWarning: storage.warn || storageFailed,
      clockUnknown: !clockKnown(db),
      stockWarning,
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

  function exit(reason: ExitReason, scope?: Me) {
    if (!active) return;
    active = false;
    clearInterval(timer);
    input.onClosing?.();
    // Schedule teardown after current handlers return, so no worker awaits itself.
    void Promise.resolve().then(async () => {
      await Promise.allSettled([syncing, background, ...fileJobs]);
      if (scope) await input.onExit(reason, scope);
      else await input.onExit(reason);
    });
  }

  const preparePhoto = async (photo: string, owner: Parameters<typeof queuePhoto>[4], traceId: string) => {
    const result = await queuePhoto(db, files, files.capacity(), photo, owner, { traceId, now: now() });
    if (!result.id) throw new TripIssue("cabin.photosPaused");
    return result.id;
  };

  function track<T>(work: Promise<T>) {
    const job = work.finally(() => {
      fileJobs.delete(job);
      update();
      void tick();
    });
    fileJobs.add(job);
    return job;
  }

  const queuedPhotos = () =>
    db.one<{ count: number }>("SELECT count(*) AS count FROM photo_queue")?.count ?? 0;

  /** Sync again once the current run ends, e.g. when an uploaded photo frees the ops held behind it. */
  function again() {
    if (syncing) rerun = true;
    else void tick();
  }

  function auxiliary() {
    if (!background && active && connected) {
      background = (async () => {
        await drainFileCleanup(db, (id, path) => files.remove(id, path));
        const queued = queuedPhotos();
        const errors = await uploadPhotos(db, api, files, now());
        // A photo that could never upload was given up so its entry still syncs: keep a technical trace.
        for (const failed of errors.filter((e) => e.gaveUp))
          buffer({
            evt: "db.write",
            lvl: "warn",
            session_id: sessionId,
            entity_ids: [failed.id],
            data: { entity: "photo_queue", op: "give_up" },
          });
        const lost = errors.find(({ error }) => revoked(error) || sessionExpired(error));
        if (lost) throw lost.error;
        if (queuedPhotos() < queued && pendingCount(db) > 0) again();
        // Each queue runs on its own: one failing must not keep the others (diagnostics) from running.
        let failure: unknown;
        const steps = [
          () => syncMedia(db, api, now()),
          () => sendCases(db, api, now()),
          async () => {
            if (now() < nextDiag) return;
            nextDiag = now() + DIAGNOSTICS_INTERVAL_MS;
            await uploadDiagnostics(db, api, now());
          },
        ];
        for (const step of steps) {
          try {
            await step();
          } catch (error) {
            if (revoked(error) || sessionExpired(error)) throw error;
            failure ??= error;
          }
        }
        if (failure) throw failure;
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
          exit("scope", me);
          return;
        }
        const local = pendingLanguage(db);
        session.me = local ? { ...me, user: { ...me.user, language: local } } : me;
        const encoded = JSON.stringify(session.me);
        if (db.state("cabin.identity") !== encoded) {
          db.setState("cabin.identity", encoded);
          input.onIdentity(session.me);
        }
        // Photos first: ops that carry a photo stay in the outbox until it has uploaded.
        auxiliary();
        await loop();
        cleanupReceipts(db);
        // Keep data sync independent of the preference endpoint. Retry on the next tick.
        const selected = pendingLanguage(db);
        if (selected && active) {
          try {
            const result = await api.setLanguage(selected);
            if (result.language === selected && pendingLanguage(db) === selected)
              db.setState(LANGUAGE_PENDING, "");
          } catch {
            /* The local choice remains authoritative until acknowledged. */
          }
        }
        initializing = false;
        healthy = true;
        auxiliary();
      })()
        .catch(fault)
        .finally(() => {
          syncing = undefined;
          update();
          if (rerun) {
            rerun = false;
            void tick();
          }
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
    chooseLanguage(language: "mr" | "hi" | "en") {
      if (!active) return;
      const next = { ...session.me, user: { ...session.me.user, language } };
      db.transaction(() => {
        db.setState(LANGUAGE_PENDING, language);
        db.setState("cabin.identity", JSON.stringify(next));
      });
      session.me = next;
      update();
      void tick();
    },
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
    create(draft: Draft, plant: Plant, photo?: string, gatePhoto?: string) {
      return track(
        (async () => {
          if (!active) throw new TripIssue("cabin.saveBlocked");
          const membership = session.me.membership;
          if (!can(membership, "trip.create", plant.id)) throw new TripIssue("cabin.authFailed");
          if (draft.gate && !can(membership, "payment.in.gate", plant.id))
            throw new TripIssue("cabin.authFailed");
          // A phone too full for photos still saves: the required photo is waived and the server flags it.
          let paused = true;
          try {
            paused = !storageGuard(files.capacity()).photosAllowed;
          } catch {
            // Unknown capacity reads as full, the same as update().
          }
          const skipped = {
            trip: !!plant.photoRequired?.trip && !photo && paused,
            gate: !!draft.gate && !!plant.photoRequired?.payment && !gatePhoto && paused,
          };
          const missing = missingPhotos({
            draft,
            required: plant.photoRequired,
            photosAllowed: !paused,
            photo,
            gatePhoto,
          });
          if (missing.trip || missing.gate) throw new TripIssue("cabin.photoRequired");
          const id = newId();
          const gateId = newId();
          const traceId = newId();
          const payment =
            draft.gate && gatePhoto
              ? await preparePhoto(
                  gatePhoto,
                  { owner_type: "payment", owner_id: gateId, plant_id: plant.id, kind: "receipt" },
                  traceId,
                )
              : undefined;
          const tripPhoto =
            photo && plant.photoRequired?.trip
              ? await preparePhoto(
                  photo,
                  { owner_type: "trip", owner_id: id, plant_id: plant.id, kind: "weigh_slip" },
                  traceId,
                )
              : undefined;
          if (!active) throw new TripIssue("cabin.saveBlocked");
          const receipt = saveTrip(db, session.device.code, {
            draft,
            id,
            traceId,
            gateId,
            proof: [tripPhoto, payment].filter((value): value is string => Boolean(value)),
            gateProof: payment ? [payment] : undefined,
            photoSkipped: skipped,
            plant,
            hideMoney: membership.hideMoney,
            canOverrideCredit: can(membership, "credit.override", plant.id),
            canDiscount: can(membership, "trip.price", plant.id),
            rates: membership.hideMoney ? [] : rates(db, plant.id),
            now: new Date(now()),
          });
          technical("trip.save", receipt.traceId, receipt.id);
          if (tripPhoto) addMedia(db, "ocr", receipt.id, tripPhoto, receipt.traceId);
          else if (photo)
            void track(
              preparePhoto(
                photo,
                { owner_type: "trip", owner_id: id, plant_id: plant.id, kind: "weigh_slip" },
                traceId,
              )
                .then((attachment) => addMedia(db, "ocr", receipt.id, attachment, receipt.traceId))
                .catch(() => technical("photo.capture", receipt.traceId, receipt.id)),
            );
          update();
          void tick();
          return receipt;
        })(),
      );
    },
    sign(trip: { id: string; plant_id: string }, photo?: string) {
      if (
        !active ||
        !can(session.me.membership, "trip.sign", trip.plant_id) ||
        !session.me.membership.plantIds.includes(trip.plant_id)
      )
        throw new TripIssue("cabin.forbidden");
      return track(
        (async () => {
          const traceId = newId();
          const attachment = photo
            ? await preparePhoto(
                photo,
                { owner_type: "slip", owner_id: trip.id, plant_id: trip.plant_id, kind: "signed_slip" },
                traceId,
              )
            : null;
          return addMedia(db, "sign", trip.id, attachment, traceId);
        })(),
      );
    },
    dismissStockWarning() {
      stockWarning = false;
      update();
    },
    preparePhoto,
    async scanPass(plant: string, photo: string) {
      const id = newId();
      const traceId = newId();
      const attachment = await preparePhoto(
        photo,
        { owner_type: "pass", owner_id: id, plant_id: plant, kind: "digitp" },
        traceId,
      );
      const job = addMedia(db, "digitp", id, attachment, traceId);
      db.setState(`cabin.digitp:${plant}`, JSON.stringify({ job, id }));
      update();
      void tick();
      return { job, id };
    },
    passFields(job: string) {
      const row = db.one<{ fields: string | null }>("SELECT fields FROM cabin_media WHERE id = ?", job);
      return row?.fields
        ? (JSON.parse(row.fields) as { pass_no?: string; brass?: number; pass_type?: string })
        : undefined;
    },
    expensePhoto(expense: { id: string; traceId: string }, plant: string, photo: string) {
      return track(
        preparePhoto(
          photo,
          { owner_type: "expense", owner_id: expense.id, plant_id: plant, kind: "bill" },
          expense.traceId,
        ),
      );
    },
    mediaState: (id: string) =>
      db.one<{ state: string }>("SELECT state FROM cabin_media WHERE id = ?", id)?.state,
    printResult,
    report(body: SupportCase) {
      queueCase(db, body);
      db.setState("cabin.lastCase", body.id);
      auxiliary();
    },
    lastCase: () => db.state("cabin.lastCase") || undefined,
    rejectedEntries: () => rejectedOps(db),
    retryRejected(opId: string) {
      retryRejected(db, opId, new Date(now()));
      update();
      void tick();
    },
    discardRejected(opId: string) {
      discardRejected(db, opId);
      update();
    },
    clearLastCase: () => db.setState("cabin.lastCase", ""),
    caseNumber: (id: string) => db.state(`cabin.case:${id}`),
  };
}

export type Engine = ReturnType<typeof cabinEngine>;
export type { Receipt };
