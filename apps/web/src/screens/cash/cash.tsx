import type { ApiClient } from "@crusherdesk/api-client";
import { apiQuery, apiQueryKey } from "@crusherdesk/api-client/query";
import { businessDateIST, CashTransferKind, isDieselCategory, PAY_METHODS } from "@crusherdesk/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  Button,
  EmptyState,
  KpiCard,
  Money,
  Page,
  PageHeader,
  StatusBadge,
  TotpModal,
  useStepUp,
} from "@/components/ui/index.ts";
import { errorText } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import { allowed, mayClosePlant } from "@/lib/identity.ts";
import { usePlant } from "@/lib/plant.tsx";
import { useReady } from "@/lib/session.tsx";
import { invalidInput, PlantField, Select, scaled } from "../operations.tsx";
import { ProofInput } from "../proof.tsx";
import { RecordDrawer, Rows, TextField, upsert, useSaveRecords, value } from "../records.tsx";

type CashData = Awaited<ReturnType<ApiClient["cashbook"]>>;
type CashAction = "expenses" | "cash_transfers";

export function CashScreen({ closing = false }: { closing?: boolean }) {
  const t = useT();
  const { api, identity } = useReady();
  const { plants: selectedPlants } = usePlant();
  const plants = closing ? identity.plants.filter((p) => mayClosePlant(identity, p.id)) : selectedPlants;
  const cache = useQueryClient();
  const step = useStepUp();
  const [picked, setPicked] = useState("");
  const [date, setDate] = useState(() => businessDateIST(new Date()));
  const [count, setCount] = useState("");
  const [reason, setReason] = useState("");
  // Closing locks the day's cash; only the owner reopens it with a code, so it asks once more.
  const [confirmClose, setConfirmClose] = useState(false);
  const [params] = useSearchParams();
  const requested = params.get("entry");
  const [action, setAction] = useState<CashAction | undefined>(() =>
    !closing &&
    requested === "expense" &&
    selectedPlants.some((p) => allowed(identity, "expense.create", p.id))
      ? "expenses"
      : !closing &&
          requested === "handover" &&
          selectedPlants.some((p) => allowed(identity, "transfer.handover", p.id))
        ? "cash_transfers"
        : undefined,
  );
  const plant =
    plants.find((p) => p.id === picked) ?? plants.find((p) => p.id === selectedPlants[0]?.id) ?? plants[0];
  const query = { plant: plant?.id ?? "", date };
  const book = useQuery({
    ...apiQuery(api, ["cashbook", query], (a, o) => a.cashbook(query, o)),
    enabled: Boolean(plant && date && !closing),
  });
  const preview = useQuery({
    ...apiQuery(api, ["closing", query], (a, o) => a.closingPreview(query, o)),
    enabled: Boolean(plant && date && closing),
  });
  const refresh = () =>
    Promise.all(
      [["cashbook"], ["closing"], ["dashboard"], ["reports"]].map((key) =>
        cache.invalidateQueries({ queryKey: apiQueryKey(api, key) }),
      ),
    );
  const close = useMutation({
    mutationFn: (paise: number) =>
      api.closeDay({
        plant_id: plant!.id,
        business_date: date,
        counted_cash_paise: paise,
        difference_reason: reason.trim() || undefined,
      }),
    onSuccess: async () => {
      await refresh();
      setCount("");
      setReason("");
    },
  });
  const current = closing ? preview.data : book.data;
  const expected = preview.data?.expected_cash_paise;
  const counted = scaled(count, 2);
  const difference = counted !== undefined && expected !== undefined ? counted - expected : undefined;
  const today = businessDateIST(new Date());
  const error = closing ? preview.error : book.error;
  const canExpense = allowed(identity, "expense.create", plant?.id);
  const canTransfer =
    allowed(identity, "transfer.handover", plant?.id) || allowed(identity, "transfer.create", plant?.id);
  return (
    <Page>
      <PageHeader
        title={t(closing ? "nav.dayClosing" : "nav.cashbook")}
        actions={
          <div className="no-print flex flex-wrap gap-2">
            {closing ? (
              <Button variant="outline" onClick={() => window.print()} disabled={!current}>
                {t("web.work.print")}
              </Button>
            ) : (
              <>
                {canExpense && (
                  <Button
                    onClick={() => setAction("expenses")}
                    disabled={!plant || current?.closed || date !== today}
                  >
                    {t("web.cash.expense")}
                  </Button>
                )}
                {canTransfer && (
                  <Button
                    variant="outline"
                    onClick={() => setAction("cash_transfers")}
                    disabled={!plant || current?.closed || date !== today}
                  >
                    {t("web.cash.transfer")}
                  </Button>
                )}
                {identity.plantIds.some((id) => mayClosePlant(identity, id)) && (
                  <Button asChild variant="outline">
                    <Link to="/day-closing">{t("nav.dayClosing")}</Link>
                  </Button>
                )}
              </>
            )}
          </div>
        }
      />
      {plant ? (
        <>
          <div className="no-print grid gap-3 sm:grid-cols-2">
            <PlantField
              plants={plants}
              value={plant.id}
              onChange={(id) => {
                setPicked(id);
                setCount("");
                setReason("");
                close.reset();
              }}
            />
            <TextField
              name="date"
              type="date"
              label={t("challan.date")}
              value={date}
              max={today}
              onChange={(e) => {
                setDate(e.target.value);
                setCount("");
                setReason("");
                close.reset();
              }}
            />
          </div>
          {error && <EmptyState title={errorText(t, error)} />}
          {current && (
            <section className={closing ? "page-print-sheet grid gap-4" : "grid gap-4"}>
              {closing && (
                <p className="font-semibold">
                  {plant.name} · {date}
                </p>
              )}
              <div>
                <StatusBadge tone={current.closed ? "success" : "warning"}>
                  {t(current.closed ? "web.cash.closed" : "web.cash.open")}
                </StatusBadge>
              </div>
              {!closing && book.data && <CashRows data={book.data} />}
              {closing && preview.data && (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <KpiCard
                      label={t("web.cash.expected")}
                      value={
                        <Money paise={current.closed ? current.closing?.expected_cash_paise : expected} />
                      }
                    />
                    <KpiCard
                      label={t("web.cash.counted")}
                      value={<Money paise={current.closed ? current.closing?.counted_cash_paise : counted} />}
                    />
                    <KpiCard
                      label={t("web.cash.difference")}
                      value={
                        <Money paise={current.closed ? current.closing?.difference_paise : difference} />
                      }
                    />
                  </div>
                  {current.closed && current.closing?.difference_reason && (
                    <p>
                      {t("web.ops.reason")} · {current.closing.difference_reason}
                    </p>
                  )}
                  {current.closed && current.closing && allowed(identity, "day.reopen") && (
                    <Button
                      className="no-print self-start justify-self-start"
                      variant="outline"
                      onClick={() => {
                        const id = current.closing!.id;
                        step.ask(async (code) => {
                          await api.reopenDay(id, { totpCode: code });
                          await refresh();
                        });
                      }}
                    >
                      {t("web.cash.reopen")}
                    </Button>
                  )}
                  {!current.closed && (
                    <form
                      className="no-print grid gap-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (counted === undefined || (difference !== 0 && !reason.trim()) || close.isPending)
                          return;
                        if (!confirmClose) {
                          setConfirmClose(true);
                          return;
                        }
                        setConfirmClose(false);
                        close.mutate(counted);
                      }}
                    >
                      <TextField
                        name="count"
                        label={t("web.cash.counted")}
                        inputMode="decimal"
                        required
                        value={count}
                        onChange={(e) => {
                          setCount(e.target.value);
                          setConfirmClose(false);
                        }}
                      />
                      {difference !== undefined && difference !== 0 && (
                        <TextField
                          name="reason"
                          label={t("web.ops.reason")}
                          maxLength={200}
                          required
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                      )}
                      <Button
                        type="submit"
                        className="self-start justify-self-start"
                        disabled={
                          counted === undefined || (difference !== 0 && !reason.trim()) || close.isPending
                        }
                      >
                        {t(confirmClose ? "web.cash.confirmCloseYes" : "web.cash.close")}
                      </Button>
                      {confirmClose && (
                        <>
                          <p role="alert">{t("web.cash.confirmClose")}</p>
                          <Button
                            type="button"
                            variant="outline"
                            className="self-start justify-self-start"
                            onClick={() => setConfirmClose(false)}
                          >
                            {t("common.back")}
                          </Button>
                        </>
                      )}
                      {close.isError && <p role="alert">{errorText(t, close.error)}</p>}
                    </form>
                  )}
                </>
              )}
            </section>
          )}
          {(closing ? preview.isFetching && !current : book.isFetching && !current) && (
            <p role="status">{t("web.working")}</p>
          )}
          {action && (
            <CashRecord
              key={`${plant.id}:${action}`}
              plant={plant.id}
              entity={action}
              handoverDefault={requested === "handover"}
              onClose={() => setAction(undefined)}
            />
          )}
        </>
      ) : (
        <EmptyState title={t("web.trips.noPlant")} />
      )}
      <TotpModal {...step.modalProps} />
    </Page>
  );
}

export function CashRows({ data }: { data: CashData }) {
  const t = useT();
  const nonCash = [
    ...data.non_cash_payments.map((r) => ({
      ...r,
      detail: t(`web.cash.direction.${r.direction}`),
      signed: r.direction === "out" ? -r.amount_paise : r.amount_paise,
    })),
    ...data.non_cash_expenses.map((r) => ({ ...r, detail: r.category, signed: -r.amount_paise })),
    ...data.non_cash_fuel.map((r) => ({
      ...r,
      method: r.method ?? "upi",
      detail: t("web.diesel.title"),
      signed: -(r.amount_paise ?? 0),
    })),
  ];
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-4">
        <KpiCard label={t("web.ledger.opening")} value={<Money paise={data.opening_paise} />} />
        <KpiCard label={t("web.cash.in")} value={<Money paise={data.cash_in_paise} />} />
        <KpiCard label={t("web.cash.out")} value={<Money paise={data.cash_out_paise} />} />
        <KpiCard label={t("web.cash.inHand")} value={<Money paise={data.cash_in_hand_paise} />} />
      </div>
      <h2 className="font-bold">{t("payment.cash")}</h2>
      <Rows
        rows={data.postings}
        rowKey={(row) => row.source_id}
        columns={[
          {
            key: "source",
            header: t("web.ledger.entry"),
            cell: (r) =>
              r.category ??
              (r.kind
                ? [t(`web.cash.transfer.${r.kind}`), r.recipient_name].filter(Boolean).join(" · ")
                : t(`web.cash.direction.${r.direction ?? "in"}`)),
          },
          {
            key: "amount",
            header: t("common.amount"),
            align: "right",
            cell: (r) => <Money paise={r.amount_paise} />,
          },
        ]}
      />
      <h2 className="font-bold">{t("web.cash.nonCash")}</h2>
      <Rows
        rows={nonCash}
        rowKey={(r) => r.id}
        columns={[
          { key: "method", header: t("web.ops.method"), cell: (r) => t(`payment.${r.method}`) },
          { key: "source", header: t("web.ledger.entry"), cell: (r) => r.detail },
          {
            key: "amount",
            header: t("common.amount"),
            align: "right",
            cell: (r) => <Money paise={r.signed} />,
          },
        ]}
      />
    </>
  );
}

function CashRecord({
  entity,
  plant,
  onClose,
  handoverDefault,
}: {
  entity: CashAction;
  plant: string;
  onClose: () => void;
  handoverDefault?: boolean;
}) {
  const t = useT();
  const { identity } = useReady();
  const navigate = useNavigate();
  const diesel = allowed(identity, "fuel.create", plant);
  const [proof, setProof] = useState<File>();
  const save = useSaveRecords([["cashbook"], ["closing"], ["reports"], ["dashboard"]], onClose, proof);
  const [error, setError] = useState<unknown>();
  const expense = entity === "expenses";
  const kinds = CashTransferKind.options.filter((kind) =>
    allowed(identity, kind === "handover" ? "transfer.handover" : "transfer.create", plant),
  );
  const choices: readonly string[] = expense ? PAY_METHODS : kinds;
  const [method, setMethod] = useState(
    !expense && handoverDefault && choices.includes("handover") ? "handover" : (choices[0] ?? ""),
  );
  const [recipient, setRecipient] = useState("");
  const recipients = identity.plants.find((p) => p.id === plant)?.handoverRecipients ?? [];
  const handover = !expense && method === "handover";
  return (
    <RecordDrawer
      title={t(expense ? "web.cash.expense" : "web.cash.transfer")}
      onClose={onClose}
      busy={save.isPending}
      error={error ?? save.error}
      action={save.retrying ? t("web.ops.retry") : undefined}
      onSave={(form) => {
        // "Diesel" is not a plain expense any more: it opens the Diesel Log (spec §4.1).
        if (expense && diesel && isDieselCategory(value(form, "category"))) {
          navigate("/diesel");
          return;
        }
        const paise = scaled(value(form, "amount"), 2);
        const problems: Record<string, string> = {
          ...(!paise && { amount: "amount_required" }),
          ...(!method && { method: "required" }),
          ...(handover && !recipients.some((r) => r.id === recipient) && { recipient: "required" }),
          ...(expense && !value(form, "category") && { category: "required" }),
        };
        if (!save.retrying && Object.keys(problems).length) {
          setError(invalidInput(problems));
          return;
        }
        setError(undefined);
        save.mutate([
          upsert(entity, {
            plant_id: plant,
            device_at: new Date().toISOString(),
            amount_paise: paise,
            note: value(form, "note") || null,
            ...(expense
              ? { category: value(form, "category"), method }
              : { kind: method, to_user_id: handover ? recipient : null }),
          }),
        ]);
      }}
    >
      <fieldset disabled={save.retrying || save.isPending} className="grid gap-3">
        {expense && (
          <ProofInput
            onChange={setProof}
            required={identity.settings[plant]?.photoRequired?.expense && !save.retrying}
          />
        )}
        {expense && diesel && (
          <Button type="button" variant="outline" asChild>
            <Link to="/diesel">{t("web.diesel.useLog")}</Link>
          </Button>
        )}
        {expense && <TextField name="category" label={t("web.cash.category")} required maxLength={60} />}
        <Select
          label={t(expense ? "web.ops.method" : "web.cash.transfer")}
          name="method"
          value={method}
          options={choices.map((id) => ({
            id,
            label: t(expense ? `payment.${id}` : `web.cash.transfer.${id}`),
          }))}
          onChange={setMethod}
        />
        {handover && (
          <Select
            label={t("web.cash.recipient")}
            name="recipient"
            value={recipient}
            options={recipients.map(({ id, name }) => ({ id, label: name }))}
            onChange={setRecipient}
          />
        )}
        <TextField name="amount" inputMode="decimal" label={t("common.amount")} required />
        <TextField name="note" label={t("web.work.note")} maxLength={300} />
      </fieldset>
    </RecordDrawer>
  );
}
