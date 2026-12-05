import { LockKeyIcon, SignpostIcon, WarningCircleIcon, WrenchIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button.tsx";
import { EmptyState } from "@/components/ui/empty-state.tsx";
import { Page } from "@/components/ui/page-header.tsx";
import { errorText, traceOf } from "@/lib/errors.ts";
import { useT } from "@/lib/i18n.tsx";
import { useSession } from "@/lib/session.tsx";

/** First paint while the cookie, device and identity resolve. */
export function Splash() {
  const t = useT();
  return (
    <div className="grid min-h-dvh place-items-center">
      <p role="status" className="text-[15px] font-medium text-muted-foreground">
        {t("app.loading")}
      </p>
    </div>
  );
}

/** The session could not be opened: no network, or the login has no access to any plant. */
export function SessionError({ error }: { error: unknown }) {
  const t = useT();
  const { reload, signOut } = useSession();
  const trace = traceOf(error);
  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <EmptyState
        icon={WarningCircleIcon}
        title={errorText(t, error)}
        action={
          <div className="flex flex-col items-center gap-3">
            <div className="flex gap-2">
              <Button onClick={reload}>{t("web.retry")}</Button>
              <Button variant="outline" onClick={() => void signOut()}>
                {t("role.logout")}
              </Button>
            </div>
            {trace && (
              <p className="tnum text-xs text-muted-foreground">{t("web.reference", { id: trace })}</p>
            )}
          </div>
        }
      />
    </div>
  );
}

/** A destination from the nav whose screen is a later build step; swap `element` in app.tsx to build it. */
export function ComingSoon({ title }: { title: string }) {
  const t = useT();
  return (
    <Page>
      <EmptyState icon={WrenchIcon} title={title}>
        {t("common.comingSoon")}
      </EmptyState>
    </Page>
  );
}

export function NotFound() {
  const t = useT();
  return (
    <Page>
      <EmptyState
        icon={SignpostIcon}
        title={t("web.notFound")}
        action={
          <Button asChild>
            <Link to="/">{t("nav.home")}</Link>
          </Button>
        }
      />
    </Page>
  );
}

export function Forbidden() {
  const t = useT();
  return (
    <Page>
      <EmptyState icon={LockKeyIcon} title={t("web.error.forbidden")} />
    </Page>
  );
}
