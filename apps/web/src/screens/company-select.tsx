import { BuildingsIcon } from "@phosphor-icons/react";
import { Logo } from "@/components/layout/logo.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { useT } from "@/lib/i18n.tsx";
import { useSession } from "@/lib/session.tsx";

/**
 * One phone is a user in several companies: the API answered `403 company_code_required` with the
 * codes. The choice is remembered for this browser and sent as `x-company-code` on every request.
 */
export function CompanySelectScreen({ userId, codes }: { userId: string; codes: string[] }) {
  const t = useT();
  const { chooseCompany, signOut } = useSession();
  return (
    <div className="grid min-h-dvh place-items-center bg-surface px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex justify-center">
          <Logo className="scale-125" />
        </div>
        <Card className="grid gap-5 p-6 md:p-8">
          <div>
            <h1 className="text-2xl font-bold tracking-[-0.02em]">{t("web.company.title")}</h1>
            <p className="mt-1 text-[15px] text-muted-foreground">{t("web.company.body")}</p>
          </div>
          <ul className="grid gap-3">
            {codes.map((code) => (
              <li key={code}>
                <Button
                  size="xl"
                  variant="outline"
                  className="w-full justify-start font-mono text-lg"
                  onClick={() => chooseCompany(userId, code)}
                >
                  <BuildingsIcon /> {t("web.company.code", { code })}
                </Button>
              </li>
            ))}
          </ul>
          <Button type="button" variant="ghost" onClick={() => void signOut()}>
            {t("web.company.signOut")}
          </Button>
        </Card>
      </div>
    </div>
  );
}
