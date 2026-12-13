import { otpErrorKey } from "@crusherdesk/api-client";
import { useEffect, useState } from "react";
import { LanguageSwitcher } from "@/components/layout/language-switcher.tsx";
import { Logo } from "@/components/layout/logo.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { FormDrawer } from "@/components/ui/form-drawer.tsx";
import { Input } from "@/components/ui/input.tsx";
import { TotpModal } from "@/components/ui/totp-modal.tsx";
import { toPhoneE164 } from "@/lib/auth.ts";
import { errorText, isBadLogin } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import { useSession } from "@/lib/session.tsx";

/** +919822012345 → +91 98220 12345 */
const showPhone = (e164: string) => `+91 ${e164.slice(3, 8)} ${e164.slice(8)}`;

/**
 * Login with OTP is the default (Mobile Number → Send OTP → 6-digit code); "Login with password"
 * below it keeps the password login. No company code here: one with several companies picks one
 * after signing in, as with a password.
 */
export function LoginScreen() {
  const t = useT();
  const { signIn, verifyTotp, sendLoginOtp, verifyLoginOtp, reload, anonymousApi } = useSession();
  const [mode, setMode] = useState<"otp" | "password">("otp");
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [otpPhone, setOtpPhone] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsCode, setNeedsCode] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [backupCode, setBackupCode] = useState("");
  const [backupError, setBackupError] = useState(false);

  async function recover(e: React.FormEvent) {
    e.preventDefault();
    if (pending || !backupCode.trim()) return;
    setPending(true);
    setBackupError(false);
    try {
      await anonymousApi.auth("two-factor/verify-backup-code", "POST", { code: backupCode.trim() });
      reload();
    } catch {
      setBackupError(true);
    } finally {
      setPending(false);
      setBackupCode("");
    }
  }

  const resendIn = Math.max(0, Math.ceil((resendAt - clock) / 1000));
  useEffect(() => {
    if (resendAt <= Date.now()) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  async function run(action: () => Promise<void>, fallback: (err: unknown) => string) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      const key = otpErrorKey(err);
      setError(key ? t(key) : fallback(err));
    } finally {
      setPending(false);
    }
  }

  const sendOtp = (phone: string) =>
    run(
      async () => {
        const { resendIn: wait } = await sendLoginOtp(phone);
        setOtpPhone(phone);
        setOtp("");
        setResendAt(Date.now() + wait * 1000);
        setClock(Date.now());
      },
      (err) => errorText(t, err),
    );

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (mode === "password") {
      void run(
        async () => {
          const next = await signIn(id.trim(), password);
          if (next === "totp") setNeedsCode(true);
          else reload();
        },
        (err) => (isBadLogin(err) ? t("web.login.invalid") : errorText(t, err)),
      );
      return;
    }
    if (!otpPhone) {
      const phone = toPhoneE164(id);
      if (!phone) return setError(t("login.mobileInvalid"));
      void sendOtp(phone);
      return;
    }
    void run(
      async () => {
        const next = await verifyLoginOtp(otpPhone, otp);
        if (next === "totp") setNeedsCode(true);
        else reload();
      },
      (err) => errorText(t, err),
    );
  }

  function switchMode() {
    setMode((m) => (m === "otp" ? "password" : "otp"));
    setOtpPhone(null);
    setOtp("");
    setPassword("");
    setError(null);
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
              <p className="mt-1 text-[15px] text-muted-foreground">
                {t(mode === "otp" ? "login.otpSubtitle" : "web.login.passwordSubtitle")}
              </p>
            </div>
            <Field label={t(mode === "otp" ? "login.mobile" : "web.login.mobileOrEmail")} htmlFor="login-id">
              <Input
                id="login-id"
                value={id}
                onChange={(e) => setId(e.target.value)}
                type={mode === "otp" ? "tel" : "text"}
                inputMode={mode === "otp" ? "tel" : undefined}
                autoComplete={mode === "otp" ? "tel-national" : "username"}
                autoCapitalize="none"
                spellCheck={false}
                readOnly={mode === "otp" && otpPhone !== null}
                required
                autoFocus
              />
            </Field>
            {mode === "otp" && otpPhone && (
              <>
                <p className="-mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                  <span>{t("login.otpSent", { phone: showPhone(otpPhone) })}</span>
                  <button
                    type="button"
                    className="font-semibold text-primary hover:underline"
                    onClick={() => {
                      setOtpPhone(null);
                      setOtp("");
                      setError(null);
                    }}
                  >
                    {t("login.changeNumber")}
                  </button>
                </p>
                <Field label={t("login.otp")} htmlFor="login-otp">
                  <Input
                    id="login-otp"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    className="text-center text-xl tracking-[0.4em]"
                    required
                    autoFocus
                  />
                </Field>
              </>
            )}
            {mode === "password" && (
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
            )}
            {error && (
              <p
                role="alert"
                className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-danger-strong"
              >
                {error}
              </p>
            )}
            <Button
              type="submit"
              size="xl"
              disabled={
                pending ||
                !id.trim() ||
                (mode === "password" ? !password : otpPhone !== null && otp.length !== 6)
              }
            >
              {mode === "password"
                ? t(pending ? "web.login.signingIn" : "web.login.submit")
                : otpPhone === null
                  ? t(pending ? "login.sendingOtp" : "login.sendOtp")
                  : t(pending ? "web.login.signingIn" : "login.verifyOtp")}
            </Button>
            {mode === "otp" && otpPhone && (
              <Button
                type="button"
                variant="ghost"
                disabled={pending || resendIn > 0}
                onClick={() => void sendOtp(otpPhone)}
              >
                {resendIn > 0 ? t("login.resendIn", { seconds: resendIn }) : t("login.resend")}
              </Button>
            )}
            <div className="border-t border-border pt-4 text-center">
              <Button type="button" variant="link" onClick={switchMode} disabled={pending}>
                {t(mode === "otp" ? "login.withPassword" : "login.withOtp")}
              </Button>
            </div>
          </form>
        </Card>
      </div>
      <TotpModal
        open={needsCode}
        onOpenChange={setNeedsCode}
        title={t("web.totp.title")}
        description={t("web.login.totpBody")}
        alternate={{
          label: t("web.ownerTotp.useBackup"),
          select: () => {
            setNeedsCode(false);
            setBackupError(false);
            setRecovery(true);
          },
        }}
        onConfirm={async (code) => {
          await verifyTotp(code);
          reload();
        }}
      />
      {recovery && (
        <FormDrawer
          open
          title={t("web.ownerTotp.useBackup")}
          onOpenChange={(open) => {
            if (open || pending) return;
            setRecovery(false);
            setBackupCode("");
            setNeedsCode(true);
          }}
        >
          <form className="grid gap-3" onSubmit={recover}>
            <Field label={t("web.ownerTotp.backupCode")} htmlFor="backup-code">
              <Input
                id="backup-code"
                value={backupCode}
                onChange={(e) => setBackupCode(e.target.value)}
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </Field>
            {backupError && <p role="alert">{t("web.ownerTotp.backupFailed")}</p>}
            <Button type="submit" disabled={pending || !backupCode.trim()}>
              {t("web.totp.confirm")}
            </Button>
          </form>
        </FormDrawer>
      )}
    </div>
  );
}
