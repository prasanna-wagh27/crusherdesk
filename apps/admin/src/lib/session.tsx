import { ApiError } from "@crusherdesk/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type AdminUser, type Role, sa } from "./api.ts";

export function useAdmin() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return (await sa<{ admin: AdminUser }>("GET", "/auth/me")).admin;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return async () => {
    await sa("POST", "/auth/logout").catch(() => undefined);
    qc.clear();
    qc.setQueryData(["me"], null);
  };
}

/** Mirrors the server's RBAC so the console hides what a role cannot do; the API still decides. */
export const can = (role: Role | undefined, ...roles: Role[]) =>
  role === "owner" || (!!role && roles.includes(role));
