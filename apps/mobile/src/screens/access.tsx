import type { Language } from "@crusherdesk/i18n";
import { operatorLanguage } from "@crusherdesk/i18n";
import { useEffect, useState, useSyncExternalStore } from "react";
import { KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { vault } from "../adapters/platform.android.ts";
import {
  BigNumericPad,
  BrandMark,
  CabinButton,
  CabinCard,
  CabinText,
  Icon,
  palette,
  Spinner,
  type T,
} from "../components/cabin.tsx";
import { Notice } from "../components/kit.tsx";
import { pinSetupStep } from "../core/pin.ts";
import { loginLanguageStore } from "../core/session.ts";

/** मराठी / हिंदी / English for the sign-in screens, kept on the phone. App.tsx's `loginText` reads it. */
export const loginLanguage = loginLanguageStore(vault);
/** Re-renders a sign-in screen when the language is loaded or changed; returns the language in use. */
const useLoginLanguage = () =>
  useSyncExternalStore(loginLanguage.subscribe, loginLanguage.current) ?? operatorLanguage;

const LANGUAGES: { id: Language; name: string; sub: string }[] = [
  { id: "en", name: "English", sub: "Continue in English" },
  { id: "mr", name: "मराठी", sub: "मराठीत सुरू ठेवा" },
  { id: "hi", name: "हिंदी", sub: "हिंदी में जारी रखें" },
];
const LANGUAGE_TITLE = "Choose your language · भाषा निवडा";
const LANGUAGE_BODY = "You can change this any time from Settings.\nहे तुम्ही सेटिंगमधून केव्हाही बदलू शकता.";
const TRANSLATE = "文A";

/** First screen after install (and from the Language link on login): one tap picks the language. */
export function LanguageScreen({
  current,
  choose,
}: {
  current: Language | null;
  choose: (id: Language) => void;
}) {
  return (
    <SafeAreaView style={styles.background}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <CabinCard style={styles.form}>
          <View style={styles.pinHead}>
            <BrandMark size={20} />
            <CabinText strong accessibilityRole="header" style={[styles.langTitle, styles.center]}>
              {LANGUAGE_TITLE}
            </CabinText>
            <CabinText style={[styles.muted, styles.center]}>{LANGUAGE_BODY}</CabinText>
          </View>
          {LANGUAGES.map((lang) => {
            const on = current === lang.id;
            return (
              <Pressable
                key={lang.id}
                testID={`cabin-login-lang-${lang.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                onPress={() => choose(lang.id)}
                style={[styles.langRow, on && styles.langRowOn]}
              >
                <View style={[styles.langMark, on && styles.langMarkOn]}>
                  <CabinText strong style={{ color: on ? "#FFFFFF" : palette.secondary, fontSize: 18 }}>
                    {TRANSLATE}
                  </CabinText>
                </View>
                <View style={styles.flex}>
                  <CabinText strong style={styles.langName}>
                    {lang.name}
                  </CabinText>
                  <CabinText style={styles.muted}>{lang.sub}</CabinText>
                </View>
                {on && (
                  <View style={styles.check}>
                    <Icon name="check" size={16} color="#FFFFFF" />
                  </View>
                )}
              </Pressable>
            );
          })}
        </CabinCard>
      </ScrollView>
    </SafeAreaView>
  );
}

/** +919822012345 → +91 98220 12345 */
const showPhone = (e164: string) => `+91 ${e164.slice(3, 8)} ${e164.slice(8)}`;

/**
 * Login with OTP first (मोबाईल नंबर → OTP पाठवा → 6 अंकी OTP), "Login with password" below it.
 * No company code: a phone in several companies picks one after signing in (CompanyScreen).
 */
export function LoginScreen({
  t,
  busy,
  message,
  challenge,
  otp,
  signIn,
  sendOtp,
  verifyOtp,
  changeNumber,
  verify,
  cancel,
}: {
  t: T;
  busy: boolean;
  message?: string;
  challenge: boolean;
  /** The number the OTP went to, and when it may be sent again (epoch ms). */
  otp?: { phone: string; resendAt: number };
  signIn: (id: string, password: string) => void;
  sendOtp: (id: string) => void;
  verifyOtp: (code: string) => void;
  changeNumber: () => void;
  verify: (code: string) => void;
  cancel: () => void;
}) {
  const language = useLoginLanguage();
  const picked = useSyncExternalStore(loginLanguage.subscribe, loginLanguage.current);
  const [loaded, setLoaded] = useState(false);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    void loginLanguage.ready.then(() => setLoaded(true));
  }, []);
  const [mode, setMode] = useState<"otp" | "password">("otp");
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  const resendAt = otp?.resendAt ?? 0;
  useEffect(() => {
    setOtpCode("");
    setClock(Date.now());
    if (resendAt <= Date.now()) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAt]);
  const resendIn = Math.max(0, Math.ceil((resendAt - clock) / 1000));
  const sent = mode === "otp" && otp !== undefined;
  const primary = challenge
    ? { title: "cabin.confirm", press: () => verify(code), off: code.length !== 6 }
    : mode === "password"
      ? { title: "cabin.signIn", press: () => signIn(id, password), off: !id || !password }
      : sent
        ? { title: "login.verifyOtp", press: () => verifyOtp(otpCode), off: otpCode.length !== 6 }
        : { title: "login.sendOtp", press: () => sendOtp(id), off: !id.trim() };
  if (!loaded) return <SafeAreaView style={styles.background} />;
  if (picking || picked === null)
    return (
      <LanguageScreen
        current={picked}
        choose={(id) => {
          setPicking(false);
          void loginLanguage.choose(id);
        }}
      />
    );
  return (
    <SafeAreaView style={styles.background}>
      <KeyboardAvoidingView style={styles.flex} behavior="height">
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
          <View style={styles.top}>
            <BrandMark />
            <CabinButton
              ghost
              testID="cabin-login-language"
              height={44}
              title={`${t("lang.label")}: ${LANGUAGES.find((l) => l.id === language)?.name ?? ""}  ▾`}
              onPress={() => setPicking(true)}
            />
          </View>
          <CabinCard style={styles.form}>
            <CabinText strong accessibilityRole="header" style={styles.title}>
              {t(challenge ? "cabin.authCode" : "cabin.signIn")}
            </CabinText>
            {challenge ? (
              <TextInput
                value={code}
                onChangeText={setCode}
                accessibilityLabel={t("cabin.authCode")}
                keyboardType="number-pad"
                maxLength={6}
                style={styles.input}
              />
            ) : (
              <>
                <CabinText style={styles.muted}>
                  {t(mode === "otp" ? "login.otpSubtitle" : "login.passwordSubtitle")}
                </CabinText>
                <TextInput
                  testID="cabin-login-id"
                  value={sent ? showPhone(otp.phone) : id}
                  onChangeText={setId}
                  editable={!sent}
                  accessibilityLabel={t("cabin.loginId")}
                  placeholder={t("cabin.loginId")}
                  placeholderTextColor={palette.faint}
                  keyboardType={mode === "otp" ? "phone-pad" : "default"}
                  autoComplete={mode === "otp" ? "tel" : "username"}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, sent && styles.inputDone]}
                />
                {mode === "password" && (
                  <TextInput
                    testID="cabin-login-password"
                    value={password}
                    onChangeText={setPassword}
                    accessibilityLabel={t("cabin.password")}
                    placeholder={t("cabin.password")}
                    placeholderTextColor={palette.faint}
                    secureTextEntry
                    autoCapitalize="none"
                    style={styles.input}
                  />
                )}
                {sent && (
                  <>
                    <CabinText style={styles.muted}>
                      {t("login.otpSent", { phone: showPhone(otp.phone) })}
                    </CabinText>
                    <TextInput
                      testID="cabin-login-otp"
                      value={otpCode}
                      onChangeText={(v) => setOtpCode(v.replace(/\D/g, "").slice(0, 6))}
                      accessibilityLabel={t("login.otp")}
                      placeholder={t("login.otp")}
                      placeholderTextColor={palette.faint}
                      keyboardType="number-pad"
                      textContentType="oneTimeCode"
                      autoComplete="sms-otp"
                      maxLength={6}
                      style={[styles.input, styles.otp]}
                    />
                  </>
                )}
              </>
            )}
            {!!message && (
              <CabinText accessibilityRole="alert" style={styles.error}>
                {message}
              </CabinText>
            )}
            <CabinButton
              tone="primary"
              height={56}
              testID="cabin-sign-in"
              title={t(busy ? "cabin.working" : primary.title)}
              onPress={primary.press}
              loading={busy}
              disabled={primary.off}
            />
            {challenge && (
              <CabinButton
                ghost
                title={t("common.cancel")}
                onPress={() => {
                  setCode("");
                  cancel();
                }}
              />
            )}
            {!challenge && sent && (
              <View style={styles.links}>
                <CabinButton
                  ghost
                  style={styles.flex}
                  testID="cabin-login-resend"
                  title={resendIn > 0 ? t("login.resendIn", { seconds: resendIn }) : t("login.resend")}
                  disabled={busy || resendIn > 0}
                  onPress={() => sendOtp(otp.phone)}
                />
                <CabinButton
                  ghost
                  style={styles.flex}
                  title={t("login.changeNumber")}
                  disabled={busy}
                  onPress={changeNumber}
                />
              </View>
            )}
            {!challenge && (
              <View style={styles.or}>
                <View style={styles.rule} />
                <CabinText style={styles.muted}>{t("login.or")}</CabinText>
                <View style={styles.rule} />
              </View>
            )}
            {!challenge && (
              <CabinButton
                testID="cabin-login-mode"
                title={t(mode === "otp" ? "login.withPassword" : "login.withOtp")}
                disabled={busy}
                onPress={() => {
                  setMode(mode === "otp" ? "password" : "otp");
                  setPassword("");
                  changeNumber();
                }}
              />
            )}
          </CabinCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function CompanyScreen({
  t,
  codes,
  busy,
  message,
  choose,
  cancel,
}: {
  t: T;
  codes: string[];
  busy: boolean;
  message?: string;
  choose: (code: string) => void;
  cancel: () => void;
}) {
  useLoginLanguage();
  return (
    <SafeAreaView style={styles.background}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <CabinCard style={styles.form}>
          <CabinText strong accessibilityRole="header" style={styles.title}>
            {t("cabin.companyRequired")}
          </CabinText>
          <CabinText>{t("cabin.companyBody")}</CabinText>
          {codes.map((code) => (
            <CabinButton
              key={code}
              tone="primary"
              testID={`cabin-company-${code}`}
              title={t("cabin.company", { code })}
              disabled={busy}
              onPress={() => choose(code)}
            />
          ))}
          {!!message && <Notice tone="danger" text={message} />}
          <CabinButton title={t("common.cancel")} onPress={cancel} />
        </CabinCard>
      </ScrollView>
    </SafeAreaView>
  );
}

/** Shown before the workspace while `/v1/me` says the handed-over password must be replaced. */
export function ChangePasswordScreen({
  t,
  busy,
  message,
  submit,
  signOut,
}: {
  t: T;
  busy: boolean;
  message?: string;
  submit: (current: string, next: string) => void;
  signOut: () => void;
}) {
  useLoginLanguage();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [local, setLocal] = useState("");
  const field = (id: string, label: string, value: string, set: (value: string) => void) => (
    <View style={styles.fieldBox}>
      <CabinText strong style={styles.fieldLabel}>
        {label}
      </CabinText>
      <TextInput
        testID={id}
        value={value}
        onChangeText={set}
        accessibilityLabel={label}
        secureTextEntry
        autoCapitalize="none"
        style={styles.input}
      />
    </View>
  );
  return (
    <SafeAreaView style={styles.background}>
      <KeyboardAvoidingView style={styles.flex} behavior="height">
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
          <CabinCard style={styles.form}>
            <CabinText strong accessibilityRole="header" style={styles.title}>
              {t("cabin.passwordTitle")}
            </CabinText>
            <CabinText>{t("cabin.passwordBody")}</CabinText>
            {field("cabin-password-current", t("cabin.passwordCurrent"), current, setCurrent)}
            {field("cabin-password-new", t("cabin.passwordNew"), next, setNext)}
            {field("cabin-password-again", t("cabin.passwordAgain"), again, setAgain)}
            {!!(local || message) && <Notice tone="danger" text={local || message || ""} />}
            <CabinButton
              tone="primary"
              testID="cabin-password-save"
              title={t(busy ? "cabin.working" : "cabin.passwordSave")}
              loading={busy}
              disabled={!current || !next || !again}
              onPress={() => {
                if (next !== again) return setLocal(t("cabin.passwordMismatch"));
                setLocal("");
                submit(current, next);
              }}
            />
            <CabinButton title={t("cabin.signOut")} onPress={signOut} />
          </CabinCard>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function PinScreen({
  t,
  setup,
  busy,
  error,
  submit,
  title,
  slow,
  forgot,
  cancel,
}: {
  t: T;
  setup: boolean;
  busy: boolean;
  error?: string;
  submit: (pin: string) => void;
  /** Overrides the unlock heading, e.g. "enter your current PIN" when changing it. */
  title?: string;
  /** A PIN saved by an older version takes up to a minute to check once. */
  slow?: boolean;
  forgot?: () => void;
  cancel?: () => void;
}) {
  const [entry, setEntry] = useState("");
  // Setup asks twice: the first entry is kept here and nothing is saved until the second matches.
  const [first, setFirst] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState("");
  // The 4th digit stays shown (all dots filled) while the PIN is checked, then clears for the next try.
  useEffect(() => {
    if (!busy) setEntry((old) => (old.length === 4 ? "" : old));
  }, [busy]);
  const shown = !busy && (mismatch || error);
  return (
    <SafeAreaView style={[styles.background, styles.canvas]}>
      <View style={styles.pin}>
        <View style={styles.pinHead}>
          <View style={styles.pinBrand}>
            <BrandMark size={20} />
          </View>
          <CabinText strong accessibilityRole="header" style={[styles.title, styles.center]}>
            {t(!setup ? (title ?? "cabin.pinUnlock") : first === null ? "cabin.pinSet" : "cabin.pinConfirm")}
          </CabinText>
          <CabinText style={[styles.muted, styles.center]}>{t("cabin.pinLength")}</CabinText>
        </View>
        <View accessibilityLabel={t("cabin.pinLength")} style={styles.dots}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={[styles.pinDot, i < entry.length && styles.pinDotOn]} />
          ))}
        </View>
        <View style={styles.pinMessage}>
          {busy && (
            <View style={styles.checking} accessibilityRole="progressbar">
              <Spinner size={22} />
              <CabinText style={styles.muted}>{t(slow ? "cabin.pinChecking" : "cabin.working")}</CabinText>
            </View>
          )}
          {!!shown && (
            <CabinText accessibilityRole="alert" style={[styles.error, styles.center]}>
              {shown}
            </CabinText>
          )}
        </View>
        <BigNumericPad
          t={t}
          decimal={false}
          onKey={(key) => {
            if (busy || entry.length >= 4) return;
            if (key === "⌫") return setEntry((old) => old.slice(0, -1));
            const next = entry + key;
            if (next.length < 4) return setEntry(next);
            // The 4th digit submits at once: no extra Confirm tap. The dots stay full while it is checked.
            if (!setup) {
              setEntry(next);
              return submit(next);
            }
            setEntry("");
            const step = pinSetupStep(first, next);
            setFirst(step.first);
            setMismatch(step.error ? t(step.error) : "");
            if (step.pin) submit(step.pin);
          }}
        />
        {(forgot || cancel) && (
          <View style={styles.pinLinks}>
            {forgot && <CabinButton ghost title={t("cabin.pinForgot")} disabled={busy} onPress={forgot} />}
            {cancel && <CabinButton ghost title={t("common.cancel")} disabled={busy} onPress={cancel} />}
          </View>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  background: { flex: 1, backgroundColor: palette.card },
  flex: { flex: 1 },
  center: { textAlign: "center" },
  scroll: { flexGrow: 1, padding: 16, gap: 16, justifyContent: "center" },
  top: { alignSelf: "center", width: "100%", maxWidth: 490, gap: 16, alignItems: "center" },
  langTitle: { fontSize: 20, lineHeight: 30 },
  langRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 72,
    padding: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
    backgroundColor: palette.card,
  },
  langRowOn: { borderColor: palette.brand, borderWidth: 2, backgroundColor: palette.brandSoft },
  langMark: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: palette.background,
    alignItems: "center",
    justifyContent: "center",
  },
  langMarkOn: { backgroundColor: palette.brand },
  langName: { fontSize: 18 },
  check: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: palette.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  form: { alignSelf: "center", width: "100%", maxWidth: 490, gap: 12, padding: 18 },
  title: { fontSize: 24, lineHeight: 34 },
  muted: { color: palette.secondary },
  fieldBox: { gap: 4 },
  fieldLabel: { fontSize: 14, color: palette.secondary },
  error: { color: palette.red },
  otp: { textAlign: "center", fontSize: 26, letterSpacing: 10 },
  input: {
    minHeight: 56,
    borderWidth: 1,
    borderColor: palette.input,
    borderRadius: 12,
    paddingHorizontal: 14,
    color: palette.text,
    fontSize: 18,
    backgroundColor: palette.card,
  },
  inputDone: { backgroundColor: palette.background, color: palette.secondary },
  links: { flexDirection: "row", gap: 8 },
  or: { flexDirection: "row", alignItems: "center", gap: 10 },
  rule: { flex: 1, height: 1, backgroundColor: palette.border },
  pin: {
    flex: 1,
    maxWidth: 420,
    width: "100%",
    alignSelf: "center",
    gap: 14,
    padding: 16,
    justifyContent: "center",
  },
  canvas: { backgroundColor: palette.background },
  pinHead: { alignItems: "center", gap: 6, marginBottom: 10 },
  pinBrand: { marginBottom: 18 },
  dots: { flexDirection: "row", justifyContent: "center", gap: 16 },
  pinDot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: palette.faint },
  pinDotOn: { backgroundColor: palette.brand, borderColor: palette.brand },
  pinMessage: { minHeight: 32, justifyContent: "center" },
  checking: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  pinLinks: { flexDirection: "row", justifyContent: "center", gap: 12 },
});
