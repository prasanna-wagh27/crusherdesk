import { ErrorLine, Section } from "@admin/components/common.tsx";
import { sa } from "@admin/lib/api.ts";
import type { FailedJob, Jobs } from "@admin/lib/ops.ts";
import { CheckCircleIcon } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { type Column, DataTable } from "@/components/ui/data-table.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { KpiCard } from "@/components/ui/kpi-card.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { useToast } from "@/components/ui/toast.tsx";

/** BullMQ queues, failed jobs (no tenant payload) with a safe single-job retry, and OCR volume. */
export function JobsScreen() {
  const qc = useQueryClient();
  const toast = useToast();
  const jobs = useQuery({
    queryKey: ["jobs"],
    queryFn: () => sa<Jobs>("GET", "/jobs"),
    refetchInterval: 30_000,
  });
  const retry = useMutation({
    mutationFn: (j: FailedJob) => sa("POST", `/jobs/${j.queue}/${encodeURIComponent(j.id)}/retry`),
    onSuccess: () => {
      toast.show("Job queued again");
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
  });
  const d = jobs.data;
  const columns: Column<FailedJob>[] = [
    { key: "id", header: "Job", cell: (j) => <span className="font-mono text-xs">{j.id}</span> },
    { key: "q", header: "Queue", cell: (j) => <span className="font-mono">{j.queue}</span> },
    {
      key: "err",
      header: "Error",
      cell: (j) => <span className="break-words text-danger-strong">{j.error || "—"}</span>,
    },
    { key: "n", header: "Attempts", cell: (j) => <span className="tnum">{j.attempts}</span>, align: "right" },
    {
      key: "at",
      header: "Failed",
      cell: (j) => (
        <span className="tnum">{j.failed_at ? new Date(j.failed_at).toLocaleString("en-IN") : "—"}</span>
      ),
    },
    {
      key: "act",
      header: "",
      cell: (j) => (
        <Button
          size="sm"
          variant="outline"
          aria-label={`Retry ${j.id}`}
          disabled={retry.isPending}
          onClick={() => retry.mutate(j)}
        >
          Retry
        </Button>
      ),
    },
  ];
  return (
    <Page>
      <PageHeader title="Jobs & OCR" sub="Background queues: PDFs, OCR, nightly checks and log retention" />
      <ErrorLine error={jobs.error ?? retry.error} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="queues">
        {d?.queues.map((q) => (
          <KpiCard
            key={q.queue}
            label={q.queue}
            value={q.failed}
            tone={q.failed > 0 ? "danger" : "success"}
            sub={`failed · ${q.waiting} waiting · ${q.active} active · ${q.completed} done`}
          />
        ))}
      </div>
      <Card>
        <h2 className="px-5 pt-4 text-lg font-bold">Failed jobs</h2>
        <p className="px-5 pb-2 text-sm text-muted-foreground">
          Only the job id, queue, error text and counters are shown; job payloads stay private.
        </p>
        <DataTable
          columns={columns}
          rows={d?.failed ?? []}
          rowKey={(j) => `${j.queue}:${j.id}`}
          loading={jobs.isPending}
          empty={<EmptyState icon={CheckCircleIcon} title="No failed jobs" />}
        />
      </Card>
      <Section title={`OCR, last ${d?.ocr.days ?? 7} days`}>
        <div className="grid gap-4 p-5 md:grid-cols-3">
          <KpiCard label="Scans" value={d?.ocr.total} loading={jobs.isPending} />
          <KpiCard label="Failed" value={d?.ocr.failed} loading={jobs.isPending} />
          <KpiCard
            label="Error rate"
            value={d?.ocr.failure_pct == null ? "—" : `${d.ocr.failure_pct}%`}
            tone={d?.ocr.failure_pct != null && d.ocr.failure_pct >= 20 ? "danger" : undefined}
            loading={jobs.isPending}
          />
        </div>
        <ul className="divide-y text-sm">
          {d?.ocr.daily.map((day) => (
            <li key={day.day} className="tnum flex justify-between px-5 py-2">
              <span>{day.day}</span>
              <span>
                {day.total} scans · {day.low_confidence} low confidence · {day.failed} failed
              </span>
            </li>
          ))}
          {d?.ocr.daily.length === 0 && <li className="px-5 py-3 text-muted-foreground">No scans yet.</li>}
        </ul>
      </Section>
    </Page>
  );
}
