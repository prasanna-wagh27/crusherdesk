import { type ApiClient, ApiError, type Trip } from "@crusherdesk/api-client";
import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import { ERROR_HTTP_STATUS, newId, TRIP_STATUSES } from "@crusherdesk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import {
  Button,
  DataTable,
  EmptyState,
  Field,
  FormDrawer,
  Input,
  Money,
  Page,
  PageHeader,
  StatusBadge,
  useToast,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { allowed } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import { QueryFailure, Select } from "../operations.tsx";
import { RecordDrawer, TextField, upsert, useSaveRecords } from "../records.tsx";
import { tripEditOps } from "./trip-edit.ts";
import { TripEntry } from "./trip-entry.tsx";
import { useTripPrint } from "./trip-slip.tsx";

const LIMIT = 30;
type Status = Trip["status"];
const tone = {
  entered: "warning",
  printed: "info",
  signed: "success",
  billed: "success",
  cancelled: "danger",
  rejected: "danger",
} as const;

export function TripsScreen() {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { choice, plants } = usePlant();
  const dispatchPlants = plants.filter((p) => allowed(identity, "trip.create", p.id));
  const toast = useToast();
  const cache = useQueryClient();
  const [offset, setOffset] = useState(0);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [vehicle, setVehicle] = useState("");
  const [challan, setChallan] = useState("");
  const [status, setStatus] = useState<Status | "">("");
  const [trip, setTrip] = useState<Trip | null>(null);
  const [flags, setFlags] = useState<string[]>([]);
  const filter = {
    plant: choice === "all" ? undefined : choice,
    from: from || undefined,
    to: to || undefined,
    vehicle: vehicle.trim() || undefined,
    challan_no: challan.trim() || undefined,
    status: status || undefined,
  };
  const list = useQuery({
    ...apiQuery(api, ["trips", filter, offset], (a, opts) =>
      a.trips({ ...filter, offset, limit: LIMIT }, opts),
    ),
    enabled: !from || !to || from <= to,
  });
  const entry = pathname.endsWith("/new") && dispatchPlants.length > 0;
  const open = (row: Trip) => {
    setTrip(row);
    setFlags([]);
  };
  const invalidateTrips = () => cache.invalidateQueries({ queryKey: apiQueryKey(api, ["trips"]) });

  return (
    <Page>
      <PageHeader
        title={t("nav.trips")}
        actions={
          dispatchPlants.length > 0 && (
            <Button size="lg" onClick={() => navigate("/trips/new")}>
              {t("nav.newTrip")}
            </Button>
          )
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label={t("web.ops.from")} htmlFor="trip-from">
          <Input
            id="trip-from"
            type="date"
            value={from}
            max={to || undefined}
            onChange={(e) => {
              setFrom(e.target.value);
              setOffset(0);
            }}
          />
        </Field>
        <Field label={t("web.ops.to")} htmlFor="trip-to">
          <Input
            id="trip-to"
            type="date"
            value={to}
            min={from || undefined}
            onChange={(e) => {
              setTo(e.target.value);
              setOffset(0);
            }}
          />
        </Field>
        <Field label={t("challan.challanNo")} htmlFor="trip-number">
          <Input
            id="trip-number"
            value={challan}
            maxLength={30}
            onChange={(e) => {
              setChallan(e.target.value);
              setOffset(0);
            }}
          />
        </Field>
        <Field label={t("web.trips.vehicle")} htmlFor="trip-vehicle">
          <Input
            id="trip-vehicle"
            value={vehicle}
            maxLength={20}
            onChange={(e) => {
              setVehicle(e.target.value);
              setOffset(0);
            }}
          />
        </Field>
        <Select
          label={t("web.ops.status")}
          value={status}
          placeholder={t("web.ops.all")}
          onChange={(id) => {
            setStatus(id as Status | "");
            setOffset(0);
          }}
          options={TRIP_STATUSES.map((id) => ({ id, label: t(`web.trips.status.${id}`) }))}
        />
      </div>
      {from && to && from > to ? (
        <EmptyState title={t("web.ops.dateRange")} />
      ) : list.isError ? (
        <QueryFailure
          error={list.error}
          retry={() => {
            void list.refetch();
          }}
        />
      ) : (
        <div className="rounded-2xl border bg-card">
          <DataTable
            rows={list.data?.trips ?? []}
            loading={list.isPending}
            rowKey={(row) => row.id}
            empty={<EmptyState title={t("web.trips.empty")} />}
            mobileRow={(row) => (
              <button
                type="button"
                className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-surface"
                onClick={() => open(row)}
              >
                <span className="grid min-w-0 gap-0.5">
                  <span className="font-semibold">{row.challanNo ?? t("web.trips.pendingNumber")}</span>
                  <span className="truncate text-sm">{row.partyName}</span>
                  <span className="text-sm text-muted-foreground">
                    {row.vehicleReg ?? t("challan.customerVehicle")} · {f.date(row.businessDate)}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  {!identity.hideMoney && (
                    <span className="font-semibold">
                      <Money paise={row.totalPaise} />
                    </span>
                  )}
                  <StatusBadge tone={tone[row.status]}>{t(`web.trips.status.${row.status}`)}</StatusBadge>
                </span>
              </button>
            )}
            columns={[
              {
                key: "no",
                header: t("challan.challanNo"),
                cell: (row) => (
                  <Button size="sm" variant="ghost" onClick={() => open(row)}>
                    {row.challanNo ?? t("web.trips.pendingNumber")}
                  </Button>
                ),
              },
              { key: "date", header: t("challan.date"), cell: (row) => f.date(row.businessDate) },
              {
                key: "vehicle",
                header: t("web.trips.vehicle"),
                cell: (row) => row.vehicleReg ?? t("challan.customerVehicle"),
              },
              { key: "party", header: t("web.trips.customer"), cell: (row) => row.partyName },
              {
                key: "plant",
                header: t("plant.label"),
                cell: (row) => identity.plants.find((p) => p.id === row.plantId)?.name,
              },
              {
                key: "status",
                header: t("web.ops.status"),
                cell: (row) => (
                  <StatusBadge tone={tone[row.status]}>{t(`web.trips.status.${row.status}`)}</StatusBadge>
                ),
              },
              ...(identity.hideMoney
                ? []
                : [
                    {
                      key: "total",
                      header: t("challan.total"),
                      cell: (row: Trip) => <Money paise={row.totalPaise} />,
                    },
                  ]),
            ]}
          />
        </div>
      )}
      {(offset > 0 || list.data?.has_more) && (
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={offset === 0} onClick={() => setOffset(offset - LIMIT)}>
            {t("web.ops.previous")}
          </Button>
          <Button variant="outline" disabled={!list.data?.has_more} onClick={() => setOffset(offset + LIMIT)}>
            {t("web.ops.next")}
          </Button>
        </div>
      )}
      {allowed(identity, "trip.sign") && <FindUnsigned />}
      {entry && plants.length > 0 && (
        <TripEntry
          plants={dispatchPlants}
          onClose={() => navigate("/trips")}
          onSaved={(row, warnings) => {
            setTrip(row);
            setFlags(warnings);
            void invalidateTrips();
            toast.show(t("web.trips.saved"));
            navigate("/trips");
          }}
        />
      )}
      {entry && plants.length === 0 && <EmptyState title={t("web.trips.noPlant")} />}
      {trip && (
        <TripDetails
          key={trip.id}
          trip={trip}
          flags={flags}
          onChange={(row) => {
            setTrip(row);
            void invalidateTrips();
          }}
          onClose={() => setTrip(null)}
        />
      )}
    </Page>
  );
}

function FindUnsigned() {
  const t = useT();
  const { api } = useReady();
  const cache = useQueryClient();
  const [number, setNumber] = useState("");
  const [opened, setOpened] = useState(false);
  const lookup = useMutation({ mutationFn: (value: string) => api.lookupTrip(value) });
  const sign = useMutation({
    mutationFn: (id: string) => api.signTrip(id, {}),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: apiQueryKey(api, ["trips"]) });
    },
  });
  return (
    <>
      <Button
        className="self-start"
        variant="outline"
        onClick={() => {
          setOpened(true);
          lookup.reset();
          sign.reset();
        }}
      >
        {t("web.trips.findUnsigned")}
      </Button>
      {opened && (
        <FormDrawer open title={t("web.trips.findUnsigned")} onOpenChange={setOpened}>
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              sign.reset();
              if (number.trim()) lookup.mutate(number.trim());
            }}
          >
            <Field label={t("challan.challanNo")} htmlFor="unsigned-number">
              <Input
                id="unsigned-number"
                value={number}
                maxLength={30}
                onChange={(e) => {
                  setNumber(e.target.value);
                  lookup.reset();
                  sign.reset();
                }}
              />
            </Field>
            <Button disabled={!number.trim() || lookup.isPending} type="submit">
              {t("web.ops.find")}
            </Button>
          </form>
          {lookup.data && (
            <div className="mt-4 grid gap-3">
              <p>
                {lookup.data.challan_no} · {lookup.data.vehicle_reg ?? t("challan.customerVehicle")} ·{" "}
                {lookup.data.party_name}
              </p>
              {sign.isSuccess ? (
                <StatusBadge tone="success">{t("web.trips.status.signed")}</StatusBadge>
              ) : (
                <Button onClick={() => sign.mutate(lookup.data.id)} disabled={sign.isPending}>
                  {t("web.trips.markSigned")}
                </Button>
              )}
            </div>
          )}
          {(lookup.isError || sign.isError) && <p role="alert">{errorText(t, lookup.error ?? sign.error)}</p>}
        </FormDrawer>
      )}
    </>
  );
}

type TripAction = "markPrinted" | "markSigned" | "cancel" | "reject";
async function changeTrip(
  api: ApiClient,
  id: string,
  action: TripAction,
  reason: string,
  diversion?: string,
) {
  if (action === "markPrinted") return api.markPrinted(id);
  if (action === "markSigned") return api.signTrip(id, {});
  if (action === "cancel") return (await api.cancelTrip(id, { reason })).trip;
  return (await api.rejectTrip(id, { reason, diverted_trip_id: diversion })).trip;
}

function TripDetails({
  trip,
  flags,
  onChange,
  onClose,
}: {
  trip: Trip;
  flags: string[];
  onChange: (trip: Trip) => void;
  onClose: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const { identity, api } = useReady();
  const [exit, setExit] = useState<"cancel" | "reject" | null>(null);
  const [reason, setReason] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editing, setEditing] = useState(false);
  const [diversionSearch, setDiversionSearch] = useState("");
  const [diversion, setDiversion] = useState("");
  const [reprint, setReprint] = useState<"58mm" | "80mm" | "a4">();
  const pendingPrint = useRef<ReturnType<typeof upsert> | undefined>(undefined);
  const candidates = useQuery({
    ...apiQuery(api, ["trip-diversion", trip.plantId, diversionSearch], (a, o) =>
      a.trips({ plant: trip.plantId, challan_no: diversionSearch.trim(), limit: 15 }, o),
    ),
    enabled: exit === "reject" && Boolean(diversionSearch.trim()),
  });
  const remove = useSaveRecords([["trips"], ["bin"], ["reports"], ["dashboard"]], onClose);
  const job = useTripPrint();
  const action = useMutation({
    mutationFn: (name: TripAction) => changeTrip(api, trip.id, name, reason.trim(), diversion || undefined),
    onSuccess: (updated) => {
      onChange(updated);
      setExit(null);
      setReason("");
      setDiversion("");
      setDiversionSearch("");
    },
  });
  const print = useMutation({
    mutationFn: async (paper: "58mm" | "80mm" | "a4") => {
      if (trip.status === "entered") return job.print(trip, paper);
      pendingPrint.current ??= upsert("trips", { print_only: true }, trip.id);
      const { results } = await api.push([pendingPrint.current]);
      const result = results[0];
      pendingPrint.current = undefined;
      if (!result || result.code || result.status === "rejected") {
        const code = result?.code ?? "internal";
        throw new ApiError(ERROR_HTTP_STATUS[code], code, `errors.${code}`, {}, "", null);
      }
      const copy = {
        ...trip,
        version: result.version ?? trip.version,
        reprintCount: Math.min(99, trip.reprintCount + 1),
      };
      onChange(copy);
      setReprint(undefined);
      await job.print(copy, paper);
    },
  });
  const canPrint =
    allowed(identity, "trip.create", trip.plantId) || allowed(identity, "invoice.create", trip.plantId);
  function requestPrint(paper: "58mm" | "80mm" | "a4") {
    if (trip.status === "entered") print.mutate(paper);
    else setReprint(paper);
  }
  const live = trip.status !== "cancelled" && trip.status !== "rejected";
  const editable =
    allowed(identity, "trip.edit.any", trip.plantId) ||
    (trip.createdBy === identity.userId && allowed(identity, "trip.edit.own", trip.plantId));
  const printable = live && trip.challanNo !== null;
  if (editing) return <TripEdit trip={trip} onClose={() => setEditing(false)} onSaved={onClose} />;
  return (
    <>
      <FormDrawer
        open
        title={trip.challanNo ?? t("web.trips.pendingNumber")}
        description={`${trip.partyName} · ${trip.vehicleReg ?? t("challan.customerVehicle")} · ${f.date(trip.businessDate)}`}
        onOpenChange={(open) => {
          if (!open && !action.isPending && !print.isPending) onClose();
        }}
      >
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            <StatusBadge tone={tone[trip.status]}>{t(`web.trips.status.${trip.status}`)}</StatusBadge>
            {flags
              .filter((flag) =>
                ["duplicate_trip_warning", "pass_short", "credit_override", "oversell_warning"].includes(
                  flag,
                ),
              )
              .map((flag) => (
                <StatusBadge key={flag} tone="warning">
                  {t(`web.trips.flag.${flag}`)}
                </StatusBadge>
              ))}
          </div>
          <DataTable
            rows={trip.items}
            rowKey={(r) => r.id}
            columns={[
              { key: "material", header: t("web.trips.material"), cell: (r) => r.materialName },
              {
                key: "quantity",
                header: t("challan.qty"),
                cell: (r) => `${f.qty(r.qtyMilli)} ${t(`units.${r.unit}`)}`,
              },
              ...(identity.hideMoney
                ? []
                : [
                    {
                      key: "total",
                      header: t("challan.amount"),
                      cell: (r: Trip["items"][number]) => <Money paise={r.totalPaise} />,
                    },
                  ]),
            ]}
          />
          {!identity.hideMoney && (
            <p className="text-lg font-bold">
              {t("challan.total")} <Money paise={trip.totalPaise} />
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {printable &&
              canPrint &&
              [
                ...new Set<"80mm" | "58mm" | "a4">([
                  identity.settings[trip.plantId]?.paper ?? "80mm",
                  "80mm",
                  "a4",
                ]),
              ].map((paper, index) => (
                <Button
                  key={paper}
                  variant={index === 0 ? "default" : "outline"}
                  disabled={print.isPending}
                  onClick={() => requestPrint(paper)}
                >
                  {t(
                    paper === "a4"
                      ? "web.trips.printA4"
                      : paper === "58mm"
                        ? "web.trips.print58"
                        : "web.trips.print80",
                  )}
                </Button>
              ))}
            {printable && trip.status === "entered" && canPrint && (
              <Button disabled={action.isPending} onClick={() => action.mutate("markPrinted")}>
                {t("web.trips.markPrinted")}
              </Button>
            )}
            {live && !trip.signedAt && allowed(identity, "trip.sign", trip.plantId) && (
              <Button
                variant="secondary"
                disabled={action.isPending}
                onClick={() => action.mutate("markSigned")}
              >
                {t("web.trips.markSigned")}
              </Button>
            )}
            {live && editable && !trip.invoiceId && (
              <>
                <Button variant="outline" onClick={() => setEditing(true)}>
                  {t("web.work.edit")}
                </Button>
                <Button
                  variant="outline"
                  disabled={action.isPending}
                  onClick={() => {
                    setExit("cancel");
                    setReason("");
                    action.reset();
                  }}
                >
                  {t("web.trips.cancel")}
                </Button>
                {identity.settings[trip.plantId]?.rejectedLoadTracking && (
                  <Button
                    variant="outline"
                    disabled={action.isPending}
                    onClick={() => {
                      setExit("reject");
                      setReason("");
                      action.reset();
                    }}
                  >
                    {t("web.trips.reject")}
                  </Button>
                )}
              </>
            )}
            {!trip.invoiceId && !identity.hideMoney && allowed(identity, "record.delete") && (
              <Button variant="outline" onClick={() => setConfirmDelete(true)}>
                {t("web.bin.deleteTrip")}
              </Button>
            )}
          </div>
          {reprint && (
            <div className="grid gap-2">
              <p>{t("web.trips.reprintConfirm")}</p>
              <Button disabled={print.isPending} onClick={() => print.mutate(reprint)}>
                {t("web.trips.reprint")}
              </Button>
              <Button
                variant="outline"
                disabled={print.isPending || pendingPrint.current !== undefined}
                onClick={() => setReprint(undefined)}
              >
                {t("common.cancel")}
              </Button>
            </div>
          )}
          {exit && (
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (reason.trim() && (exit !== "reject" || !diversionSearch.trim() || diversion))
                  action.mutate(exit);
              }}
            >
              <Field label={t("web.ops.reason")} htmlFor="trip-reason">
                <Input
                  id="trip-reason"
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                />
              </Field>
              {exit === "reject" && (
                <>
                  <Field label={t("web.trips.diversionSearch")} htmlFor="diverted-challan">
                    <Input
                      id="diverted-challan"
                      value={diversionSearch}
                      maxLength={20}
                      onChange={(e) => {
                        setDiversionSearch(e.target.value);
                        setDiversion("");
                      }}
                    />
                  </Field>
                  {candidates.data && (
                    <Select
                      label={t("web.trips.diversion")}
                      value={diversion}
                      onChange={setDiversion}
                      options={[
                        ...candidates.data.trips
                          .filter(
                            (candidate) =>
                              candidate.id !== trip.id &&
                              candidate.challanNo &&
                              !["cancelled", "rejected"].includes(candidate.status),
                          )
                          .map((candidate) => ({
                            id: candidate.id,
                            label: `${candidate.challanNo} · ${candidate.partyName}`,
                          })),
                      ]}
                    />
                  )}
                  {candidates.isError && <p role="alert">{errorText(t, candidates.error)}</p>}
                </>
              )}
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  !reason.trim() ||
                  action.isPending ||
                  (exit === "reject" && Boolean(diversionSearch.trim()) && !diversion)
                }
              >
                {t(`web.trips.${exit}`)}
              </Button>
            </form>
          )}
          {confirmDelete && (
            <div className="grid gap-2 border-t pt-3">
              <p>{t("trips.deleteSub")}</p>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate([
                    {
                      op_id: newId(),
                      entity: "trips",
                      entity_id: trip.id,
                      action: "delete",
                      base_version: trip.version,
                    },
                  ])
                }
              >
                {t(remove.retrying ? "web.ops.retry" : "web.bin.confirmDelete")}
              </Button>
              {remove.isError && <p role="alert">{errorText(t, remove.error)}</p>}
            </div>
          )}
          {(action.isError || print.isError) && (
            <p role="alert">{errorText(t, action.error ?? print.error)}</p>
          )}
        </div>
      </FormDrawer>
      {job.document}
    </>
  );
}

function TripEdit({ trip, onClose, onSaved }: { trip: Trip; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const { identity } = useReady();
  // Rate and discount are for members with trip.price; operators edit quantities and weights only.
  const pricing = !identity.hideMoney && allowed(identity, "trip.price", trip.plantId);
  const [error, setError] = useState<unknown>();
  const save = useSaveRecords([["trips"], ["reports"], ["dashboard"], ["attention"]], onSaved);
  return (
    <RecordDrawer
      title={t("web.work.edit")}
      onClose={onClose}
      error={error ?? save.error}
      busy={save.isPending}
      action={save.retrying ? t("web.ops.retry") : undefined}
      onSave={(form) => {
        let ops: ReturnType<typeof tripEditOps>;
        try {
          ops = tripEditOps(trip, form, !pricing, save.retrying);
        } catch (invalid) {
          setError(invalid);
          return;
        }
        setError(undefined);
        save.mutate(ops);
      }}
    >
      <fieldset className="grid gap-3" disabled={save.isPending || save.retrying}>
        {trip.grossKg !== null && (
          <>
            <TextField
              name="gross"
              label={t("cabin.gross")}
              inputMode="numeric"
              defaultValue={trip.grossKg}
              required
            />
            <TextField
              name="tare"
              label={t("cabin.tare")}
              inputMode="numeric"
              defaultValue={trip.tareKg ?? ""}
              required
            />
          </>
        )}
        {trip.items.map((item) => (
          <div key={item.id} className="grid gap-2">
            <TextField
              name={item.id}
              label={`${item.materialName} · ${t(`units.${item.unit}`)}`}
              inputMode="decimal"
              defaultValue={item.qtyMilli / 1000}
              required
            />
            {pricing && (
              <TextField
                name={`rate-${item.id}`}
                label={t("web.trips.rate")}
                inputMode="decimal"
                defaultValue={(item.ratePaise ?? 0) / 100}
                required
              />
            )}
          </div>
        ))}
        {pricing && (
          <TextField
            name="discount"
            label={t("challan.discount")}
            inputMode="decimal"
            defaultValue={(trip.discountPaise ?? 0) / 100}
            required
          />
        )}
      </fieldset>
    </RecordDrawer>
  );
}
