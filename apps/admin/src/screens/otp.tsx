import { ErrorLine, Section } from "@admin/components/common.tsx";
import { sa } from "@admin/lib/api.ts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Page, PageHeader } from "@/components/ui/page-header.tsx";
import { useToast } from "@/components/ui/toast.tsx";

interface Health {
  provider: "whatsapp" | "minimoth";
  cost_per_otp_inr: number;
  configured: boolean;
  daily: { unique: number; limit: number; pct: number; alert_80_pct: boolean };
  month: { key: string; sent: number; delivered: number; failed: number; est_cost_inr: number };
  recent_errors: { at: string; code: string; title: string }[];
}

/** OTP rail (WhatsApp or MiniMoth): the unique-recipient gauge, monthly spend, errors and a test send. */
export function OtpScreen() {
  const qc = useQueryClient();
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const health = useQuery({
    queryKey: ["otp-health"],
    queryFn: () => sa<Health>("GET", "/otp/health"),
    refetchInterval: 60_000,
  });
  const test = useMutation({
    mutationFn: () => sa("POST", "/otp/test-send", { phone }),
    onSuccess: () => {
      toast.show("Test code sent");
      setPhone("");
      qc.invalidateQueries({ queryKey: ["otp-health"] });
    },
  });
  const h = health.data;
  const pct = Math.min(h?.daily.pct ?? 0, 100);
  const minimoth = h?.provider === "minimoth";
  return (
    <Page>
      <PageHeader
        title="OTP"
        sub={
          minimoth ? "MiniMoth generates and checks the code" : "Meta Cloud API on Outgrid's dedicated number"
        }
        actions={
          h && (
            <Badge variant={minimoth ? "info" : "success"} data-testid="otp-provider">
              {h.provider} · ₹{h.cost_per_otp_inr} per OTP
            </Badge>
          )
        }
      />
      <ErrorLine error={health.error} />
      {h && !h.configured && (
        <p role="alert" className="rounded-xl bg-warning/10 p-3 text-sm font-semibold">
          {minimoth
            ? "MiniMoth is not configured: set MINIMOTH_API_KEY on the API."
            : "WhatsApp is not configured: set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN on the API."}
        </p>
      )}
      <Section
        title="Unique recipients, last 24 hours"
        action={
          h?.daily.alert_80_pct && <Badge variant="warning">80% reached: verify the business with Meta</Badge>
        }
      >
        <div className="grid gap-2 p-5">
          <div
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Daily unique recipients"
            className="h-4 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={`h-full ${h?.daily.alert_80_pct ? "bg-warning" : "bg-primary"}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="tnum text-sm">
            <span className="text-2xl font-bold">{h?.daily.unique ?? "—"}</span> of {h?.daily.limit ?? "—"} (
            {h?.daily.pct ?? 0}%)
          </p>
        </div>
      </Section>
      <Section title={`This month (${h?.month.key ?? ""})`}>
        <dl className="tnum grid gap-4 p-5 md:grid-cols-4">
          {(
            [
              ["Sent", h?.month.sent],
              ...(minimoth ? [] : ([["Delivered", h?.month.delivered]] as const)),
              ["Failed", h?.month.failed],
              ["Estimated cost", h ? `₹${h.month.est_cost_inr.toFixed(2)}` : undefined],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="text-2xl font-bold">{value ?? "—"}</dd>
            </div>
          ))}
        </dl>
      </Section>
      <Section title="Recent errors">
        <ul className="divide-y">
          {h?.recent_errors.map((e) => (
            <li
              key={`${e.at}-${e.code}`}
              className="flex flex-wrap justify-between gap-2 px-5 py-2.5 text-sm"
            >
              <span>
                <span className="font-mono font-semibold">{e.code}</span> {e.title}
              </span>
              <span className="tnum text-muted-foreground">{new Date(e.at).toLocaleString("en-IN")}</span>
            </li>
          ))}
          {h?.recent_errors.length === 0 && (
            <li className="px-5 py-3 text-sm text-muted-foreground">No errors recorded.</li>
          )}
        </ul>
      </Section>
      <Section title="Send a test code">
        <form
          className="flex flex-wrap items-end gap-3 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            test.mutate();
          }}
        >
          <div className="grid gap-1 text-sm font-semibold">
            <label htmlFor="otp-phone">Indian mobile number</label>
            <Input
              id="otp-phone"
              inputMode="tel"
              placeholder="+91 98XXXXXXXX"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={test.isPending || phone.trim().length < 10}>
            Send test code
          </Button>
          <p className="basis-full text-sm text-muted-foreground">
            A test counts against the daily unique-recipient quota.
          </p>
          <ErrorLine error={test.error} />
        </form>
      </Section>
    </Page>
  );
}
