import { ApiError } from "@crusherdesk/api-client";
import { ShieldCheckIcon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { errorText, stepUpReason } from "@/lib/errors.ts";
import { type TFunction, useT } from "@/lib/i18n.tsx";
import { Button } from "./button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog.tsx";
import { Input } from "./input.tsx";

const CODE = /^\d{6}$/;

function totpMessage(t: TFunction, error: unknown): string {
  const reason = stepUpReason(error);
  if (reason) return t(`web.totp.error.${reason}`);
  if (error instanceof ApiError && error.code === "rate_limited") return t("web.totp.error.rate_limited");
  return errorText(t, error);
}

/**
 * Step-up 2FA: owner actions that need a fresh authenticator code (revoke device, reopen a day,
 * purge, role change) and the second step of login. The code goes out with the one request it
 * confirms (`x-totp-code`; the API client takes it as `{ totpCode }`) and is never stored.
 * `onConfirm` should throw to keep the modal open; the message comes from the API's reason.
 */
export function TotpModal({
  open,
  onOpenChange,
  onConfirm,
  title,
  description,
  confirmLabel,
  alternate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (code: string) => Promise<unknown>;
  title?: string;
  description?: string;
  confirmLabel?: string;
  alternate?: { label: string; select: () => void };
}) {
  const t = useT();
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setCode("");
      setError(null);
    }
  }, [open]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!CODE.test(code) || pending) return;
    setPending(true);
    setError(null);
    try {
      await onConfirm(code);
      onOpenChange(false);
    } catch (err) {
      setError(totpMessage(t, err));
      setCode("");
      input.current?.focus();
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.focus();
        }}
      >
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <span className="mb-1 grid size-11 place-items-center rounded-2xl bg-primary-soft text-primary">
              <ShieldCheckIcon weight="duotone" className="size-6" />
            </span>
            <DialogTitle>{title ?? t("web.totp.title")}</DialogTitle>
            <DialogDescription>{description ?? t("web.totp.body")}</DialogDescription>
          </DialogHeader>
          <Input
            ref={input}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label={t("web.totp.code")}
            aria-invalid={error !== null}
            placeholder="••••••"
            className="tnum h-14 text-center text-2xl font-bold tracking-[0.5em]"
          />
          {error && (
            <p role="alert" className="text-sm font-medium text-danger-strong">
              {error}
            </p>
          )}
          {alternate && (
            <Button type="button" variant="outline" disabled={pending} onClick={alternate.select}>
              {alternate.label}
            </Button>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => onOpenChange(false)}
              disabled={pending}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" size="lg" disabled={!CODE.test(code) || pending}>
              {pending ? t("web.working") : (confirmLabel ?? t("web.totp.confirm"))}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** `ask(run)` opens the modal; `run(code)` makes the real request with `{ totpCode: code }`. */
export function useStepUp() {
  const [run, setRun] = useState<{ fn: (code: string) => Promise<unknown> } | null>(null);
  return {
    ask: (fn: (code: string) => Promise<unknown>) => setRun({ fn }),
    modalProps: {
      open: run !== null,
      onOpenChange: (open: boolean) => {
        if (!open) setRun(null);
      },
      onConfirm: (code: string) => (run ? run.fn(code) : Promise.resolve()),
    },
  };
}
