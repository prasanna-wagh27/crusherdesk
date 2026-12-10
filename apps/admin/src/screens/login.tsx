import { type AdminUser, errorMessage, sa } from "@admin/lib/api.ts";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Field } from "@/components/ui/controls.tsx";
import { Input } from "@/components/ui/input.tsx";

/** Email + password, then the authenticator code. Nothing is stored in the browser but the cookie. */
export function LoginScreen() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (!challenge) {
        const r = await sa<{ challenge: string }>("POST", "/auth/login", { email, password });
        setPassword("");
        setChallenge(r.challenge);
      } else {
        const r = await sa<{ admin: AdminUser }>("POST", "/auth/verify-totp", { challenge, code });
        qc.setQueryData(["me"], r.admin);
      }
    } catch (err) {
      setError(errorMessage(err));
      if (challenge) setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-surface px-4">
      <Card className="w-full max-w-sm p-6">
        <h1 className="text-2xl font-bold tracking-[-0.02em]">CrusherDesk Admin</h1>
        <p className="mt-1 text-sm text-muted-foreground">Outgrid staff only.</p>
        <form onSubmit={submit} className="mt-6 flex flex-col gap-4">
          {!challenge ? (
            <>
              <Field label="Email" htmlFor="email">
                <Input
                  id="email"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
              <Field label="Password" htmlFor="password">
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            </>
          ) : (
            <Field label="Authenticator code" htmlFor="code" hint="6 digits from your authenticator app">
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                className="tnum text-center text-xl tracking-[0.4em]"
              />
            </Field>
          )}
          {error && (
            <p role="alert" className="text-sm font-medium text-danger-strong">
              {error}
            </p>
          )}
          <Button type="submit" size="lg" disabled={busy}>
            {challenge ? "Verify" : "Continue"}
          </Button>
          {challenge && (
            <Button type="button" variant="ghost" onClick={() => setChallenge(null)}>
              Back
            </Button>
          )}
        </form>
      </Card>
    </main>
  );
}
