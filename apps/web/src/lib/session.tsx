import { type ApiClient, ApiError } from "@crusherdesk/api-client";
import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
}

const SessionContext = createContext<SessionContextValue | null>(null);

const isUnknownDevice = (e: unknown) =>
  e instanceof ApiError &&
  e.status === 401 &&
  (e.details.reason === "unknown_device" || e.code === "device_revoked");

/** Cookie → user → this browser's device → who the user is. One flight at a time (React StrictMode runs effects twice). */
let flight: Promise<SessionState> | null = null;

async function bootstrap(anon: ApiClient): Promise<SessionState> {
  const user = await auth.currentUser(anon);
  if (!user) return { status: "anonymous" };
  for (let attempt = 0; ; attempt++) {
    const deviceId = await auth.ensureDevice(createWebApi(`${user.id}:setup`), user.id);
    const api = createWebApi(`${user.id}:${deviceId}`, deviceId);
    try {
      const identity = await auth.loadIdentity(api, user.id);
      return { status: "ready", user, identity, deviceId, api };
    } catch (e) {
      // A device row the server no longer knows (revoked, or the database was reset): register a new one once.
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
  const [_tick, setTick] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    flight ??= bootstrap(anonymousApi).catch((error): SessionState => ({ status: "error", error }));
    const current = flight;
    current.then((s) => {
      if (mounted.current) setState(s);
      if (flight === current) flight = null;
    });
    return () => {
      mounted.current = false;
    };
  }, [anonymousApi]);

  const reload = useCallback(() => {
    flight = null;
    setState({ status: "loading" });
    setTick((n) => n + 1);
  }, []);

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
    }),
    [state, anonymousApi, queries, reload],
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
