import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { ConsoleRoutes } from "../src/app.tsx";
import type { Role } from "../src/lib/api.ts";

const render = (role: Role, path: string) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <ConsoleRoutes role={role} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe("console routes", () => {
  it("shows a no-access page instead of a screen the role cannot use", () => {
    const html = render("support", "/team");
    expect(html).toContain("No access");
    expect(html).toContain("(support)");
  });

  it("shows no access for a billing user on the support desk and on deep owner pages", () => {
    expect(render("billing", "/support")).toContain("No access");
    expect(render("onboarding", "/audit")).toContain("No access");
  });

  it("shows a not-found page for an unknown path, for every role", () => {
    expect(render("owner", "/does-not-exist")).toContain("Page not found");
    expect(render("support", "/companies/x/y")).toContain("Page not found");
  });

  it("does not block a screen the role may open", () => {
    const html = render("onboarding", "/companies/new");
    expect(html).not.toContain("No access");
    expect(html).not.toContain("Page not found");
  });
});
