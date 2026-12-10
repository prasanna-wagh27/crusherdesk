import { ApiError } from "@crusherdesk/api-client";
import { useState } from "react";
import { Logo } from "@/components/layout/logo.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";
import { changePassword } from "@/lib/auth.ts";
import { errorText } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import { useReady, useSession } from "@/lib/session.tsx";

/** Operators may keep six digits; everyone else needs eight characters (same rule as the API). */
export const passwordFits = (role: string, password: string) =>
  password.length >= 8 || (role === "operator" && /^\d{6}$/.test(password));

/**
 * Shown before anything else while `/v1/me` says `must_change_password`: the password Outgrid
 * handed over is replaced by one only this person knows. The server clears the flag on success.
 */
export function ChangePasswordScreen() {
  const t = useT();
  const { api, identity } = useReady();
  const { signOut, refreshIdentity } = useSession();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (next !== again) return setError(t("web.password.mismatch"));
    if (!passwordFits(identity.role, next)) return setError(t("web.password.tooShort"));
    setPending(true);
    setError(null);
    try {
      await changePassword(api, current, next);
      await refreshIdentity();
    } catch (err) {
      setError(
        err instanceof ApiError && (err.status === 400 || err.status === 401)
          ? t("web.password.wrong")
          : errorText(t, err),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-surface px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex justify-center">
          <Logo className="scale-125" />
        </div>
        <Card className="p-6 md:p-8">
          <form onSubmit={submit} className="grid gap-5">
            <div>
              <h1 className="text-2xl font-bold tracking-[-0.02em]">{t("web.password.title")}</h1>
              <p className="mt-1 text-[15px] text-muted-foreground">{t("web.password.body")}</p>
            </div>
            <Field label={t("web.password.current")} htmlFor="pw-current">
              <Input
                id="pw-current"
                type="password"
                autoComplete="current-password"
                required
                autoFocus
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
              />
            </Field>
            <Field label={t("web.password.new")} htmlFor="pw-new" hint={t("web.password.hint")}>
              <Input
                id="pw-new"
                type="password"
                autoComplete="new-password"
                required
                value={next}
                onChange={(e) => setNext(e.target.value)}
              />
            </Field>
            <Field label={t("web.password.confirm")} htmlFor="pw-again">
              <Input
                id="pw-again"
                type="password"
                autoComplete="new-password"
                required
                value={again}
                onChange={(e) => setAgain(e.target.value)}
              />
            </Field>
            {error && (
              <p
                role="alert"
                className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-danger-strong"
              >
                {error}
              </p>
            )}
            <Button type="submit" size="xl" disabled={pending || !current || !next || !again}>
              {pending ? t("web.password.saving") : t("web.password.submit")}
            </Button>
            <Button type="button" variant="ghost" onClick={() => void signOut()}>
              {t("web.password.signOut")}
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
