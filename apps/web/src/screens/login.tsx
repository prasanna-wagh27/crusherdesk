import { useState } from "react";
import { LanguageSwitcher } from "@/components/layout/language-switcher.tsx";
import { Logo } from "@/components/layout/logo.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";
import { TotpModal } from "@/components/ui/totp-modal.tsx";
import { errorText, isBadLogin } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import { useSession } from "@/lib/session.tsx";

export function LoginScreen() {
  const t = useT();
  const { signIn, verifyTotp, reload } = useSession();
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const next = await signIn(id.trim(), password);
      if (next === "totp") setNeedsCode(true);
      else reload();
    } catch (err) {
      setError(isBadLogin(err) ? t("web.login.invalid") : errorText(t, err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid min-h-dvh place-items-center bg-surface px-4 py-10">
      <div className="fixed top-4 right-4">
        <LanguageSwitcher />
      </div>
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <Logo className="scale-125" />
          <p className="text-[15px] text-body">{t("app.tagline")}</p>
        </div>
        <Card className="p-6 md:p-8">
          <form onSubmit={submit} className="grid gap-5">
            <div>
              <h1 className="text-2xl font-bold tracking-[-0.02em]">{t("web.login.title")}</h1>
              <p className="mt-1 text-[15px] text-muted-foreground">{t("web.login.subtitle")}</p>
            </div>
            <Field label={t("web.login.id")} htmlFor="login-id">
              <Input
                id="login-id"
                value={id}
                onChange={(e) => setId(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                autoFocus
              />
            </Field>
            <Field label={t("web.login.password")} htmlFor="login-password">
              <Input
                id="login-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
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
            <Button type="submit" size="xl" disabled={pending || !id.trim() || !password}>
              {pending ? t("web.login.signingIn") : t("web.login.submit")}
            </Button>
          </form>
        </Card>
      </div>
      <TotpModal
        open={needsCode}
        onOpenChange={setNeedsCode}
        title={t("web.totp.title")}
        description={t("web.login.totpBody")}
        onConfirm={async (code) => {
          await verifyTotp(code);
          reload();
        }}
      />
    </div>
  );
}
