import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  Button,
  FormDrawer,
  Money,
  Page,
  PageHeader,
  StatusBadge,
  TotpModal,
  useStepUp,
  useToast,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useFormat, useT } from "@/lib/i18n.tsx";
import { allowed } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import { Rows } from "../records.tsx";

export function RecycleScreen() {
  const t = useT();
  const f = useFormat();
  const { api, identity } = useReady();
  const { choice } = usePlant();
  const cache = useQueryClient();
  const toast = useToast();
  const step = useStepUp();
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<string[]>();
  const plant = choice === "all" ? undefined : choice;
  const bin = useQuery(apiQuery(api, ["bin", plant], (a, o) => a.recycleBin({ plant, limit: 200 }, o)));
  const rows = bin.data?.items ?? [];
  const selection = rows.filter((row) => selected.includes(row.id));
  const ids = selection.map((r) => r.id);
  const refresh = async (message: string) => {
    await Promise.all(
      [["bin"], ["trips"], ["masters"], ["reports"], ["cashbook"], ["closing"], ["dashboard"]].map((key) =>
        cache.invalidateQueries({ queryKey: apiQueryKey(api, key) }),
      ),
    );
    setSelected([]);
    toast.show(message);
  };
  const restore = useMutation({
    mutationFn: (items: string[]) => api.restoreRecords(items),
    onSuccess: ({ restored }) => refresh(t("web.bin.restored", { count: restored })),
  });
  const canPurge = allowed(identity, "record.purge");
  return (
    <Page>
      <PageHeader
        title={t("nav.recycleBin")}
        actions={
          <>
            <Button disabled={!ids.length || restore.isPending} onClick={() => restore.mutate(ids)}>
              {t("web.bin.restore")}
            </Button>
            {canPurge && (
              <Button
                variant="destructive"
                disabled={!ids.length || selection.some((r) => !r.purgeable) || restore.isPending}
                onClick={() => setReview(ids)}
              >
                {t("web.bin.purge")}
              </Button>
            )}
          </>
        }
      />
      {restore.isError && <p role="alert">{errorText(t, restore.error)}</p>}
      <Rows
        rows={rows}
        rowKey={(r) => r.id}
        loading={bin.isPending}
        error={bin.error}
        columns={[
          {
            key: "select",
            header: t("web.ops.select"),
            cell: (r) => (
              <input
                type="checkbox"
                className="size-5"
                checked={selected.includes(r.id)}
                aria-label={r.ref ?? t(`web.entity.${r.entity}`)}
                onChange={(e) =>
                  setSelected((all) => (e.target.checked ? [...all, r.id] : all.filter((id) => id !== r.id)))
                }
              />
            ),
          },
          { key: "ref", header: t("web.ledger.reference"), cell: (r) => r.ref ?? "—" },
          { key: "type", header: t("web.work.recordType"), cell: (r) => t(`web.entity.${r.entity}`) },
          { key: "deleted", header: t("web.bin.deleted"), cell: (r) => f.dateTime(r.deleted_at) },
          {
            key: "amount",
            header: t("common.amount"),
            align: "right",
            cell: (r) => <Money paise={r.amount_paise} />,
          },
          {
            key: "status",
            header: t("web.ops.status"),
            cell: (r) => (
              <StatusBadge tone={r.billed ? "danger" : "neutral"}>
                {t(r.billed ? "web.bin.billed" : r.purgeable ? "web.bin.eligible" : "web.bin.restoreOnly")}
              </StatusBadge>
            ),
          },
        ]}
      />
      {review && (
        <FormDrawer
          open
          title={t("web.bin.purge")}
          onOpenChange={(open) => {
            if (!open) setReview(undefined);
          }}
          footer={
            <Button
              size="lg"
              variant="destructive"
              onClick={() => {
                const requested = review;
                setReview(undefined);
                step.ask(async (code) => {
                  const { purged } = await api.purgeRecords(requested, { totpCode: code });
                  await refresh(t("web.bin.purged", { count: purged }));
                });
              }}
            >
              {t("web.bin.continue")}
            </Button>
          }
        >
          <p className="font-semibold">{t("web.bin.count", { count: review.length })}</p>
          <p className="mt-2">{t("web.bin.legal")}</p>
        </FormDrawer>
      )}
      <TotpModal {...step.modalProps} />
    </Page>
  );
}
