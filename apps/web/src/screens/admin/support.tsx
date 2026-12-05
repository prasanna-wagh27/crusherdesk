import type { ApiClient } from "@crusherdesk/api-client";
import { newId } from "@crusherdesk/shared";
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  Button,
  EmptyState,
  Field,
  Page,
  PageHeader,
  Segmented,
  StatusBadge,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";

type Report = Parameters<ApiClient["openSupportCase"]>[0];
const categories = ["print", "totals", "missing", "stuck", "other"] as const;
const times = ["now", "morning", "yesterday"] as const;

export function SupportScreen() {
  const t = useT();
  const { api } = useReady();
  const { choice } = usePlant();
  const [category, setCategory] = useState<Report["category"]>("other");
  const [when, setWhen] = useState<(typeof times)[number]>("now");
  const [note, setNote] = useState("");
  const pending = useRef<Report | undefined>(undefined);
  const send = useMutation({
    mutationFn: (report: Report) => api.openSupportCase(report),
    onSuccess: () => {
      pending.current = undefined;
      setNote("");
    },
  });
  return (
    <Page>
      <PageHeader title={t("web.support.title")} />
      {send.data ? (
        <EmptyState
          title={t("web.support.receipt", { number: send.data.case_no })}
          action={
            <Button variant="outline" onClick={() => send.reset()}>
              {t("web.support.another")}
            </Button>
          }
        />
      ) : (
        <form
          className="grid max-w-xl gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (send.isPending) return;
            const now = new Date();
            const ist = new Date(now.getTime() + 19_800_000);
            if (when === "yesterday") ist.setUTCDate(ist.getUTCDate() - 1);
            if (when !== "now") ist.setUTCHours(8, 0, 0, 0);
            const happened =
              when === "now" ? now : new Date(Math.min(now.getTime(), ist.getTime() - 19_800_000));
            pending.current ??= {
              id: newId(),
              category,
              happened_at: happened.toISOString(),
              screen: "support",
              plant_id: choice === "all" ? undefined : choice,
              note: note.trim() || undefined,
            };
            send.mutate(pending.current);
          }}
        >
          <fieldset disabled={send.isPending || pending.current !== undefined} className="grid gap-4">
            <legend className="mb-3 font-semibold">{t("web.support.category")}</legend>
            <div className="flex flex-wrap gap-2">
              {categories.map((id) => (
                <Button
                  key={id}
                  variant={category === id ? "default" : "outline"}
                  onClick={() => setCategory(id)}
                  aria-pressed={category === id}
                >
                  {t(`web.support.category.${id}`)}
                </Button>
              ))}
            </div>
            <Segmented
              value={when}
              onChange={setWhen}
              options={times.map((id) => ({ value: id, label: t(`web.support.when.${id}`) }))}
            />
            <Field label={t("web.work.note")} htmlFor="support-note" hint={t("web.support.noteHint")}>
              <textarea
                id="support-note"
                maxLength={200}
                rows={2}
                className="w-full rounded-xl border bg-card p-3"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
          </fieldset>
          {send.isError && <StatusBadge tone="warning">{errorText(t, send.error)}</StatusBadge>}
          <Button type="submit" disabled={send.isPending} className="justify-self-start">
            {t(send.isPending ? "web.working" : send.isError ? "web.ops.retry" : "web.support.send")}
          </Button>
        </form>
      )}
    </Page>
  );
}
