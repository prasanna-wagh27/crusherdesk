"use client";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import { useMemo } from "react";
import { toast } from "sonner";
import { EmptyState, Page, PageHeader } from "@/components/page-bits";
import { TripRow } from "@/components/trip-bits";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { deletedTrips } from "@/lib/calc";
import { formatDate, formatDateTime } from "@/lib/format";
import { useLang, useT } from "@/lib/i18n";
import { useApp } from "@/lib/store";
import { OwnerOnly } from "./cashbook";

export function RecycleBinScreen() {
  const role = useApp((s) => s.ui.role);
  return role === "owner" ? <RecycleBin /> : <OwnerOnly />;
}

/** Deleted trips, newest first, with the reason given. The owner can put a trip back. */
function RecycleBin() {
  const t = useT();
  const lang = useLang();
  const plant = useApp((s) => s.ui.plant);
  const trips = useApp((s) => s.trips);
  const restoreTrip = useApp((s) => s.restoreTrip);
  const deleted = useMemo(() => deletedTrips(trips, plant), [trips, plant]);

  return (
    <Page>
      <PageHeader title={t("nav.recycleBin")} sub={t("bin.sub")} />
      <Card>
        {deleted.length === 0 ? (
          <EmptyState>{t("bin.empty")}</EmptyState>
        ) : (
          <ul className="divide-y">
            {deleted.map((trip) => (
              <li key={trip.id}>
                <TripRow trip={trip} />
                <div className="-mt-1.5 flex flex-wrap items-center justify-between gap-2 px-5 pb-3.5 text-sm">
                  <span className="min-w-0 text-body">
                    {t("bin.when", {
                      date: formatDate(trip.createdAt, lang),
                      at: formatDateTime(trip.deletedAt!, lang),
                    })}
                    {trip.deleteReason && <> · {trip.deleteReason}</>}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      restoreTrip(trip.id);
                      toast.success(t("trips.restored"));
                    }}
                  >
                    <ArrowCounterClockwiseIcon className="size-4" />
                    {t("bin.restore")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}
