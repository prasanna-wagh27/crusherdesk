import { useEffect } from "react";
import { Navigate, Route, Routes } from "react-router";
import { AppShell } from "@/components/layout/app-shell.tsx";
import { RequireNav } from "@/components/layout/hide-money.tsx";
import { ToastProvider } from "@/components/ui/toast.tsx";
import { useLang } from "@/lib/i18n.tsx";
import { NAV } from "@/lib/nav.ts";
import { PlantProvider } from "@/lib/plant.tsx";
import { useReady, useSession } from "@/lib/session.tsx";
import { MastersScreen } from "@/screens/admin/masters.tsx";
import { RecycleScreen } from "@/screens/admin/recycle.tsx";
import { DevicesScreen, MembersScreen, SettingsScreen } from "@/screens/admin/settings.tsx";
import { SupportScreen } from "@/screens/admin/support.tsx";
import { BillingScreen } from "@/screens/billing/billing.tsx";
import { CashScreen } from "@/screens/cash/cash.tsx";
import { ChangePasswordScreen } from "@/screens/change-password.tsx";
import { CompanySelectScreen } from "@/screens/company-select.tsx";
import { CustomersScreen } from "@/screens/customers/customers.tsx";
import { DashboardScreen } from "@/screens/dashboard/dashboard.tsx";
import { DieselScreen } from "@/screens/diesel/diesel.tsx";
import { LoginScreen } from "@/screens/login.tsx";
import { ReportsScreen } from "@/screens/reports/reports.tsx";
import { StockScreen } from "@/screens/stock/stock.tsx";
import { ComingSoon, NotFound, SessionError, Splash } from "@/screens/system.tsx";
import { TripsScreen } from "@/screens/trips/trips.tsx";

/**
 * Where each screen plugs in. A destination in lib/nav.ts that has no entry here shows <ComingSoon>:
 * to build one (customers, cash book, …), add `customers: <CustomersScreen />` and set `built: true` in nav.ts.
 * Visibility (role, permission, Hide Money) is decided by nav.ts, so a screen never repeats those checks.
 */
const SCREENS: Record<string, React.ReactNode> = {
  dashboard: <DashboardScreen />,
  trips: <TripsScreen />,
  "new-trip": <TripsScreen />,
  billing: <BillingScreen />,
  customers: <CustomersScreen />,
  cashbook: <CashScreen />,
  "day-closing": <CashScreen closing />,
  stock: <StockScreen />,
  royalty: <StockScreen royalty />,
  diesel: <DieselScreen />,
  reports: <ReportsScreen />,
  masters: <MastersScreen />,
  "recycle-bin": <RecycleScreen />,
  settings: <SettingsScreen />,
  members: <MembersScreen />,
  devices: <DevicesScreen />,
  support: <SupportScreen />,
};

function Ready() {
  const { identity } = useReady();
  const { setFallback } = useLang();
  // Operators read Marathi unless they pick another language (ux-print.md §25).
  useEffect(() => {
    setFallback(identity.language);
    return () => setFallback(undefined);
  }, [identity.language, setFallback]);
  // Outgrid handed this password over: nothing else opens until the person has chosen their own.
  if (identity.mustChangePassword) return <ChangePasswordScreen />;
  return (
    <PlantProvider>
      <ToastProvider>
        <AppShell />
      </ToastProvider>
    </PlantProvider>
  );
}

function Gate() {
  const { state } = useSession();
  switch (state.status) {
    case "loading":
      return <Splash />;
    case "anonymous":
      return <LoginScreen />;
    case "company":
      return <CompanySelectScreen userId={state.userId} codes={state.codes} />;
    case "error":
      return <SessionError error={state.error} />;
    case "ready":
      return <Ready />;
  }
}

export function App() {
  return (
    <Routes>
      <Route element={<Gate />}>
        {NAV.map((item) => (
          <Route
            key={item.id}
            path={item.href === "/" ? undefined : item.href}
            index={item.href === "/"}
            element={
              <RequireNav id={item.id}>
                <ScreenFor id={item.id} />
              </RequireNav>
            }
          />
        ))}
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="/index.html" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function ScreenFor({ id }: { id: string }) {
  const { t } = useLang();
  const item = NAV.find((n) => n.id === id)!;
  return SCREENS[id] ?? <ComingSoon title={t(item.labelKey)} />;
}
