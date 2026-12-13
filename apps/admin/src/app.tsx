import { canOpen } from "@admin/lib/access.ts";
import type { Role } from "@admin/lib/api.ts";
import { useAdmin, useLogout } from "@admin/lib/session.tsx";
import { AuditScreen } from "@admin/screens/audit.tsx";
import { CompaniesScreen } from "@admin/screens/companies.tsx";
import { CompanyScreen } from "@admin/screens/company.tsx";
import { DealersScreen } from "@admin/screens/dealers.tsx";
import { DiagnosticsScreen } from "@admin/screens/diagnostics.tsx";
import { FleetScreen } from "@admin/screens/fleet.tsx";
import { JobsScreen } from "@admin/screens/jobs.tsx";
import { LoginScreen } from "@admin/screens/login.tsx";
import { NewCompanyScreen } from "@admin/screens/onboarding.tsx";
import { OtpScreen } from "@admin/screens/otp.tsx";
import { OverviewScreen } from "@admin/screens/overview.tsx";
import { SupportScreen } from "@admin/screens/support.tsx";
import { TeamScreen } from "@admin/screens/team.tsx";
import { SignOutIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { Link, NavLink, Route, Routes } from "react-router";
import { Button } from "@/components/ui/button.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { cn } from "@/lib/utils.ts";

const NAV: { to: string; label: string }[] = [
  { to: "/", label: "Overview" },
  { to: "/companies", label: "Companies" },
  { to: "/dealers", label: "Dealers" },
  { to: "/support", label: "Support" },
  { to: "/diagnostics", label: "Diagnostics" },
  { to: "/otp", label: "WhatsApp OTP" },
  { to: "/fleet", label: "Fleet" },
  { to: "/jobs", label: "Jobs" },
  { to: "/team", label: "Team" },
  { to: "/audit", label: "Audit log" },
];

const SCREENS: { path: string; element: ReactNode }[] = [
  { path: "/", element: <OverviewScreen /> },
  { path: "/companies", element: <CompaniesScreen /> },
  { path: "/companies/new", element: <NewCompanyScreen /> },
  { path: "/companies/:id", element: <CompanyScreen /> },
  { path: "/dealers", element: <DealersScreen /> },
  { path: "/support", element: <SupportScreen /> },
  { path: "/diagnostics", element: <DiagnosticsScreen /> },
  { path: "/otp", element: <OtpScreen /> },
  { path: "/fleet", element: <FleetScreen /> },
  { path: "/jobs", element: <JobsScreen /> },
  { path: "/team", element: <TeamScreen /> },
  { path: "/audit", element: <AuditScreen /> },
];

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="mx-auto grid max-w-xl gap-3 px-4 py-16 text-center">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-muted-foreground">{body}</p>
      <Link to="/" className="font-semibold text-primary underline">
        Back to the overview
      </Link>
    </main>
  );
}

export function NoAccess({ role }: { role: Role }) {
  return (
    <Notice
      title="No access"
      body={`Your console role (${role}) cannot open this screen. Ask an owner if you need it.`}
    />
  );
}

export function NotFound() {
  return <Notice title="Page not found" body="This console page does not exist." />;
}

/** The console's routes for one role: screens the role cannot use show a notice instead of failing calls. */
export function ConsoleRoutes({ role }: { role: Role }) {
  return (
    <Routes>
      {SCREENS.map((s) => (
        <Route
          key={s.path}
          path={s.path}
          element={canOpen(role, s.path) ? s.element : <NoAccess role={role} />}
        />
      ))}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

export function App() {
  const me = useAdmin();
  const logout = useLogout();
  if (me.isPending) return <Skeleton className="m-8 h-32" />;
  if (!me.data) return <LoginScreen />;
  const admin = me.data;
  const link = ({ isActive }: { isActive: boolean }) =>
    cn(
      "rounded-lg px-3 py-2 text-sm font-semibold whitespace-nowrap",
      isActive ? "bg-muted text-foreground" : "text-muted-foreground",
    );
  return (
    <div className="min-h-dvh bg-surface">
      {/* Below ~1000px the links wrap onto more lines instead of running off the screen. */}
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b bg-card px-4 py-2 md:px-8">
        <span className="font-bold">CrusherDesk Admin</span>
        <div className="flex items-center gap-2 text-sm min-[1000px]:order-last">
          <span className="hidden md:inline">
            {admin.name} · <span className="text-muted-foreground">{admin.role}</span>
          </span>
          <Button variant="ghost" size="icon-sm" aria-label="Sign out" onClick={logout}>
            <SignOutIcon />
          </Button>
        </div>
        <nav
          aria-label="Console"
          className="flex w-full flex-wrap items-center gap-1 min-[1000px]:w-auto min-[1000px]:flex-1"
        >
          {NAV.filter((n) => canOpen(admin.role, n.to)).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === "/" || n.to === "/companies"} className={link}>
              {n.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <ConsoleRoutes role={admin.role} />
    </div>
  );
}
