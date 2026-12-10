import { can, useAdmin, useLogout } from "@admin/lib/session.tsx";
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
import { NavLink, Route, Routes } from "react-router";
import { Button } from "@/components/ui/button.tsx";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import { cn } from "@/lib/utils.ts";

export function App() {
  const me = useAdmin();
  const logout = useLogout();
  if (me.isPending) return <Skeleton className="m-8 h-32" />;
  if (!me.data) return <LoginScreen />;
  const admin = me.data;
  const link = ({ isActive }: { isActive: boolean }) =>
    cn(
      "rounded-lg px-3 py-2 text-sm font-semibold",
      isActive ? "bg-muted text-foreground" : "text-muted-foreground",
    );
  return (
    <div className="min-h-dvh bg-surface">
      <header className="flex items-center justify-between gap-3 border-b bg-card px-4 py-2 md:px-8">
        <nav className="flex items-center gap-1">
          <span className="mr-3 font-bold">CrusherDesk Admin</span>
          <NavLink to="/" end className={link}>
            Overview
          </NavLink>
          <NavLink to="/companies" end className={link}>
            Companies
          </NavLink>
          {can(admin.role, "onboarding", "billing") && (
            <NavLink to="/dealers" className={link}>
              Dealers
            </NavLink>
          )}
          {can(admin.role, "support") && (
            <>
              <NavLink to="/support" className={link}>
                Support
              </NavLink>
              <NavLink to="/diagnostics" className={link}>
                Diagnostics
              </NavLink>
              <NavLink to="/otp" className={link}>
                WhatsApp OTP
              </NavLink>
              <NavLink to="/fleet" className={link}>
                Fleet
              </NavLink>
              <NavLink to="/jobs" className={link}>
                Jobs
              </NavLink>
            </>
          )}
          {can(admin.role) && (
            <>
              <NavLink to="/team" className={link}>
                Team
              </NavLink>
              <NavLink to="/audit" className={link}>
                Audit log
              </NavLink>
            </>
          )}
        </nav>
        <div className="flex items-center gap-2 text-sm">
          <span className="hidden md:inline">
            {admin.name} · <span className="text-muted-foreground">{admin.role}</span>
          </span>
          <Button variant="ghost" size="icon-sm" aria-label="Sign out" onClick={logout}>
            <SignOutIcon />
          </Button>
        </div>
      </header>
      <Routes>
        <Route path="/" element={<OverviewScreen />} />
        <Route path="/companies" element={<CompaniesScreen />} />
        <Route path="/companies/new" element={<NewCompanyScreen />} />
        <Route path="/companies/:id" element={<CompanyScreen />} />
        <Route path="/dealers" element={<DealersScreen />} />
        <Route path="/support" element={<SupportScreen />} />
        <Route path="/diagnostics" element={<DiagnosticsScreen />} />
        <Route path="/otp" element={<OtpScreen />} />
        <Route path="/fleet" element={<FleetScreen />} />
        <Route path="/jobs" element={<JobsScreen />} />
        <Route path="/team" element={<TeamScreen />} />
        <Route path="/audit" element={<AuditScreen />} />
        <Route path="*" element={<OverviewScreen />} />
      </Routes>
    </div>
  );
}
