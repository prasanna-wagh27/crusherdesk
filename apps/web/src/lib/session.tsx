import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { createWebApi } from "./api.ts";
import * as auth from "./auth.ts";
import type { Identity } from "./identity.ts";

export type SessionState =
  | { status: "loading" }
  | { status: "anonymous" }
  | { status: "error"; error: unknown }
  | { status: "ready"; user: auth.SessionUser; identity: Identity; deviceId: string; api: ApiClient };

interface SessionContextValue {
  state: SessionState;
  /** For the login screen, before there is a device. */
  anonymousApi: ApiClient;
  signIn: (id: string, password: string) => Promise<auth.SignInResult>;
  verifyTotp: (code: string) => Promise<void>;
  signOut: () => Promise<void>;
  reload: () => void;
  refreshIdentity: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const isUnknownDevice = (e: unknown) =>
  e instanceof ApiError && e.status === 401 && e.details.reason === "unknown_device";

/** Cookie → user → this browser's device → who the user is. One flight at a time (React StrictMode runs effects twice). */
let flight: Promise<SessionState> | null = null;

async function bootstrap(anon: ApiClient): Promise<SessionState> {
  const user = await auth.currentUser(anon);
  if (!user) return { status: "anonymous" };
  for (let attempt = 0; ; attempt++) {
    const deviceId = await auth.ensureDevice(createWebApi(`${user.id}:setup`), user.id);
    const api = createWebApi(`${user.id}:${deviceId}`, deviceId);
    try {
      const identity = await auth.loadIdentity(api);
      return { status: "ready", user, identity, deviceId, api };
    } catch (e) {
      // Recover a browser ID after a database reset. A revoked ID remains revoked.
      if (attempt === 0 && isUnknownDevice(e)) {
        auth.forgetDevice(user.id);
        continue;
      }
      throw e;
    }
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const anonymousApi = useMemo(() => createWebApi("anonymous"), []);
  const queries = useQueryClient();
  const [state, setState] = useState<SessionState>({ status: "loading" });
  const { status } = state;

  useEffect(() => {
    if (status !== "loading") return;
    let active = true;
    flight ??= bootstrap(anonymousApi).catch((error): SessionState => ({ status: "error", error }));
    const current = flight;
    void current.then((next) => {
      if (active) setState(next);
      if (flight === current) flight = null;
    });
    return () => {
      active = false;
    };
  }, [anonymousApi, status]);

  const reload = useCallback(() => {
    flight = null;
    setState({ status: "loading" });
  }, []);

  const refreshIdentity = useCallback(async () => {
    if (state.status !== "ready") return;
    const api = state.api;
    const identity = await auth.loadIdentity(api);
    setState((current) =>
      current.status === "ready" && current.api === api ? { ...current, identity } : current,
    );
  }, [state]);

  const value = useMemo<SessionContextValue>(
    () => ({
      state,
      anonymousApi,
      signIn: (id, password) => auth.signIn(anonymousApi, id, password),
      verifyTotp: (code) => auth.verifyTotp(anonymousApi, code),
      signOut: async () => {
        await auth.signOut(anonymousApi).catch(() => undefined);
        queries.clear();
        setState({ status: "anonymous" });
      },
      reload,
      refreshIdentity,
    }),
    [state, anonymousApi, queries, reload, refreshIdentity],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}

/** For screens behind the login gate: the session is ready there. */
export function useReady() {
  const { state } = useSession();
  if (state.status !== "ready") throw new Error("useReady outside a signed-in session");
  return state;
}
