import { qrModules } from "@crusherdesk/print";
import { useState } from "react";
import { Button, Field, FormDrawer, Input } from "@/components/ui/index.ts";
import { verifyTotp } from "@/lib/auth.ts";
import { errorText } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import { useReady, useSession } from "@/lib/session.tsx";

type Enrollment = { totpURI: string; backupCodes: string[]; secret: string };

export function OwnerTotp({ enrolled }: { enrolled: boolean }) {
  const t = useT();
  const { api } = useReady();
  const { refreshIdentity } = useSession();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<Enrollment>();
  const [codes, setCodes] = useState<string[]>();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const modules = setup ? qrModules(setup.totpURI) : [];

  function close() {
    if (busy) return;
    setOpen(false);
    setPassword("");
    setCode("");
    setSetup(undefined);
    setCodes(undefined);
    setError(undefined);
  }

  async function advance() {
    setBusy(true);
    setError(undefined);
    try {
      if (setup) {
        await verifyTotp(api, code);
        setCodes(setup.backupCodes);
        setSetup(undefined);
        setCode("");
        await refreshIdentity();
      } else {
        const response = await api.auth("two-factor/enable", "POST", { password });
        const next = await response.json();
        const secret = new URL(next.totpURI).searchParams.get("secret");
        if (!secret || !Array.isArray(next.backupCodes)) throw new Error("Invalid enrollment response");
        setSetup({ totpURI: next.totpURI, backupCodes: next.backupCodes, secret });
      }
    } catch (err) {
      setError(err);
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  function download() {
    if (!codes) return;
    const url = URL.createObjectURL(new Blob([`${codes.join("\n")}\n`], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "crusherdesk-recovery-codes.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="grid justify-items-start gap-2">
      <h2 className="font-bold">{t("web.ownerTotp.title")}</h2>
      {enrolled ? (
        <p>{t("web.ownerTotp.enabled")}</p>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)}>
          {t("web.ownerTotp.start")}
        </Button>
      )}
      {open && (
        <FormDrawer
          open
          title={t("web.ownerTotp.title")}
          onOpenChange={(value) => {
            if (!value) close();
          }}
        >
          {codes ? (
            <div className="grid gap-3">
              <p>{t("web.ownerTotp.keepCodes")}</p>
              <ul className="grid grid-cols-2 gap-2 font-mono">
                {codes.map((value) => (
                  <li key={value}>{value}</li>
                ))}
              </ul>
              <Button onClick={download}>{t("web.ownerTotp.download")}</Button>
              <Button variant="outline" disabled={busy} onClick={close}>
                {t("web.ownerTotp.done")}
              </Button>
            </div>
          ) : (
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (!busy) void advance();
              }}
            >
              {setup ? (
                <>
                  <p>{t("web.ownerTotp.scan")}</p>
                  <svg
                    role="img"
                    aria-label={t("web.ownerTotp.qr")}
                    className="w-52 bg-white"
                    viewBox={`-4 -4 ${modules.length + 8} ${modules.length + 8}`}
                  >
                    <path
                      fill="#000"
                      d={modules
                        .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x},${y}h1v1h-1z` : "")))
                        .join("")}
                    />
                  </svg>
                  <p className="break-all font-mono">{setup.secret}</p>
                  <Field label={t("web.ownerTotp.code")} htmlFor="owner-totp-code">
                    <Input
                      id="owner-totp-code"
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]{6}"
                      required
                      maxLength={6}
                    />
                  </Field>
                </>
              ) : (
                <Field label={t("web.login.password")} htmlFor="owner-totp-password">
                  <Input
                    id="owner-totp-password"
                    type="password"
                    value={password}
                    autoComplete="current-password"
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </Field>
              )}
              {error != null && <p role="alert">{errorText(t, error)}</p>}
              <Button type="submit" disabled={busy}>
                {t(setup ? "web.ownerTotp.verify" : "web.ownerTotp.start")}
              </Button>
            </form>
          )}
        </FormDrawer>
      )}
    </section>
  );
}
