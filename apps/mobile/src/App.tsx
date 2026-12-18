import type { Me } from "@crusherdesk/api-client";
import { operatorLanguage, translator } from "@crusherdesk/i18n";
import { drainFileCleanup, rejectedCount, unsentCount } from "@crusherdesk/sync";
import Feather from "@expo/vector-icons/Feather";
import { useFonts } from "expo-font";
import { useCallback, useEffect, useRef, useState } from "react";
import { StatusBar, Text, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { databases, imageFiles, nativeFetch, vault } from "./adapters/platform.android.ts";
import { CabinButton, Loading, PageGuard } from "./components/cabin.tsx";
import { GluestackUIProvider } from "./components/ui/gluestack-ui-provider/index.tsx";
import { PIN_READ_MS, withinTime } from "./core/pin.ts";
import {
  type CabinSession,
  CompanyRequired,
  readPin,
  replicaScope,
  resetReplica,
  revoked,
  sessionService,
} from "./core/session.ts";
import { ChangePasswordScreen, CompanyScreen, LoginScreen, loginLanguage } from "./screens/access.tsx";
import { Workspace } from "./screens/workspace.tsx";

const apiUrl = process.env.EXPO_PUBLIC_API_URL;
const origin = (() => {
  try {
    const url = new URL(apiUrl ?? "");
    if (url.username || url.password || !(url.protocol === "https:" || (__DEV__ && url.protocol === "http:")))
      return null;
    return url.origin;
  } catch {
    return null;
  }
})();
const service = origin ? sessionService(origin, vault, databases, nativeFetch) : null;
const loginText = (key: string, vars?: Record<string, string | number>) =>
  translator(loginLanguage.current() ?? operatorLanguage)(key, vars);

export function App() {
  const [fontsReady, fontError] = useFonts({
    CabinNoto: require("../assets/NotoSansDevanagari-Regular.ttf"),
    CabinNotoMedium: require("../assets/NotoSansDevanagari-Medium.ttf"),
    CabinNotoSemi: require("../assets/NotoSansDevanagari-SemiBold.ttf"),
    CabinNotoBold: require("../assets/NotoSansDevanagari-Bold.ttf"),
    InterRegular: require("../assets/Inter-Regular.ttf"),
    InterMedium: require("../assets/Inter-Medium.ttf"),
    InterSemiBold: require("../assets/Inter-SemiBold.ttf"),
    InterBold: require("../assets/Inter-Bold.ttf"),
    ...Feather.font,
  });
  const [attempt, setAttempt] = useState(0);
  return (
    <SafeAreaProvider>
      {/* The app is edge-to-edge on a white header: dark status bar icons keep the clock and battery visible. */}
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
      {fontsReady || fontError ? (
        <GluestackUIProvider mode="light">
          {/* Last line of defence: a drawing error shows Try again instead of closing the app. */}
          <PageGuard t={loginText} resetKey={String(attempt)} home={() => setAttempt((n) => n + 1)} retry>
            <Access key={attempt} retry={() => setAttempt((n) => n + 1)} />
          </PageGuard>
        </GluestackUIProvider>
      ) : (
        <View className="flex-1 items-center justify-center bg-background p-4">
          <Text className="text-base text-foreground">{loginText("cabin.working")}</Text>
        </View>
      )}
    </SafeAreaProvider>
  );
}

function Access({ retry }: { retry: () => void }) {
  const [session, setSession] = useState<CabinSession>();
  const [booting, setBooting] = useState(true);
  const [challenge, setChallenge] = useState(false);
  const [companies, setCompanies] = useState<string[]>();
  const [otp, setOtp] = useState<{ phone: string; resendAt: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(service ? "" : "cabin.setup");
  const inFlight = useRef(false);

  useEffect(() => {
    let live = true;
    if (!service) {
      setBooting(false);
      return;
    }
    const work = service.resume();
    // A stuck secure-storage read must not leave an endless spinner: after the wait, Try again
    // remounts this screen. A late result is closed because this mount is no longer live.
    void withinTime(work, PIN_READ_MS)
      .then((saved) => {
        if (saved && live) setSession(saved);
        else saved?.close();
      })
      .catch((error: unknown) => {
        if (!live) return;
        setError(
          error instanceof Error && error.message === "cabin.pinSlow" ? "cabin.bootSlow" : "cabin.setup",
        );
        void work.then((late) => late?.close()).catch(() => undefined);
      })
      .finally(() => {
        if (live) setBooting(false);
      });
    return () => {
      live = false;
    };
  }, []);

  const leave = useCallback(
    async (current: CabinSession, reason: "revoked" | "expired" | "scope" | "logout", scope?: Me) => {
      // Signing out erases the phone for the next account, so it waits until nothing is left to upload.
      // The sign-out sheet already hides the button then; this guards every other way in.
      // Turned-down entries already sit on the owner's Needs Attention; only owners and partners clear them here.
      const role = current.me.membership.role;
      const turnedDown = role === "owner" || role === "partner" ? 0 : rejectedCount(current.db);
      if (reason === "logout" && unsentCount(current.db) - turnedDown > 0) {
        setError("cabin.signOutBlocked");
        return;
      }
      setBusy(true);
      setSession(undefined);
      setError(reason === "revoked" ? "cabin.deviceRevoked" : reason === "scope" ? "cabin.scopeChanged" : "");
      try {
        if (reason === "scope" && scope) {
          resetReplica(current.db, scope);
          await drainFileCleanup(current.db, imageFiles(current.device.id).remove);
          setSession({ ...current, me: scope });
        } else await service?.leave(current, reason === "revoked" || reason === "logout");
      } catch {
        // A failed sign-out must not hide the error screen; leave() closes the session either way.
        if (reason === "scope") await service?.leave(current, false).catch(() => undefined);
        setError("cabin.setup");
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  function authenticate(action: () => Promise<CabinSession | undefined>) {
    if (inFlight.current || !service) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    void action()
      .then(async (current) => {
        if (current) {
          try {
            await withinTime(readPin(current.vault), PIN_READ_MS);
          } catch (error) {
            current.close();
            throw error;
          }
          setChallenge(false);
          setCompanies(undefined);
          setOtp(undefined);
          setSession(current);
        }
      })
      .catch((error: unknown) => {
        if (error instanceof CompanyRequired) {
          setChallenge(false);
          setCompanies(error.codes);
          return;
        }
        setError(
          revoked(error)
            ? "cabin.deviceRevoked"
            : error instanceof Error && /^(cabin|login)\./.test(error.message)
              ? error.message
              : "cabin.authFailed",
        );
      })
      .finally(() => {
        inFlight.current = false;
        setBusy(false);
      });
  }

  if (booting) return <Loading text={loginText("cabin.working")} />;
  if (error === "cabin.bootSlow")
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-background p-4">
        <Text className="text-center text-base text-foreground">{loginText(error)}</Text>
        <CabinButton tone="primary" title={loginText("web.retry")} onPress={retry} />
      </View>
    );
  if (session?.me.user.mustChangePassword)
    return (
      <ChangePasswordScreen
        t={loginText}
        busy={busy}
        message={error ? loginText(error) : undefined}
        submit={(current, next) => authenticate(() => service!.changePassword(session, current, next))}
        signOut={() => void leave(session, "logout")}
      />
    );
  if (session) return <Workspace key={replicaScope(session.me)} session={session} leave={leave} />;
  if (companies)
    return (
      <CompanyScreen
        t={loginText}
        codes={companies}
        busy={busy || !service}
        message={error ? loginText(error) : undefined}
        choose={(code) => authenticate(() => service!.chooseCompany(code))}
        cancel={() => {
          setCompanies(undefined);
          setError("");
        }}
      />
    );
  return (
    <LoginScreen
      t={loginText}
      challenge={challenge}
      busy={busy || !service}
      message={error ? loginText(error) : undefined}
      signIn={(id, password) =>
        authenticate(async () => {
          const result = await service!.signIn(id, password);
          if (result.kind === "ready") return result.session;
          setChallenge(true);
        })
      }
      otp={otp}
      sendOtp={(id) =>
        authenticate(async () => {
          const sent = await service!.sendOtp(id);
          setOtp({ phone: sent.phone, resendAt: Date.now() + sent.resendIn * 1000 });
          return undefined;
        })
      }
      verifyOtp={(code) =>
        authenticate(async () => {
          const result = await service!.verifyOtp(otp!.phone, code);
          if (result.kind === "ready") return result.session;
          setChallenge(true);
        })
      }
      changeNumber={() => {
        setOtp(undefined);
        setError("");
      }}
      verify={(code) => authenticate(() => service!.verify(code))}
      cancel={() => {
        setChallenge(false);
        setError("");
      }}
    />
  );
}
