import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BigNumericPad, CabinButton, CabinCard, CabinText, palette, type T } from "../components/cabin.tsx";

export function LoginScreen({
  t,
  busy,
  message,
  challenge,
  signIn,
  verify,
  cancel,
}: {
  t: T;
  busy: boolean;
  message?: string;
  challenge: boolean;
  signIn: (id: string, password: string) => void;
  verify: (code: string) => void;
  cancel: () => void;
}) {
  const [id, setId] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  return (
    <SafeAreaView style={styles.background}>
      <KeyboardAvoidingView style={styles.flex} behavior="height">
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
          <CabinCard style={styles.form}>
            <CabinText strong accessibilityRole="header" style={styles.title}>
              {t("app.name")}
            </CabinText>
            <CabinText strong>{t(challenge ? "cabin.authCode" : "cabin.signIn")}</CabinText>
            {!challenge ? (
              <>
                <TextInput
                  testID="cabin-login-id"
                  value={id}
                  onChangeText={setId}
                  accessibilityLabel={t("cabin.loginId")}
                  placeholder={t("cabin.loginId")}
                  placeholderTextColor={palette.secondary}
                  autoCapitalize="none"
                  style={styles.input}
                />
                <TextInput
                  testID="cabin-login-password"
                  value={password}
                  onChangeText={setPassword}
                  accessibilityLabel={t("cabin.password")}
                  placeholder={t("cabin.password")}
                  placeholderTextColor={palette.secondary}
                  secureTextEntry
                  autoCapitalize="none"
                  style={styles.input}
                />
              </>
            ) : (
              <TextInput
                value={code}
                onChangeText={setCode}
                accessibilityLabel={t("cabin.authCode")}
                keyboardType="number-pad"
                maxLength={6}
                style={styles.input}
              />
            )}
            {!!message && <CabinText accessibilityRole="alert">{message}</CabinText>}
            <CabinButton
              tone="primary"
              testID="cabin-sign-in"
              title={t(busy ? "cabin.working" : challenge ? "cabin.confirm" : "cabin.signIn")}
              onPress={() => {
                if (challenge) verify(code);
                else signIn(id, password);
              }}
              disabled={busy || (challenge ? code.length !== 6 : !id || !password)}
            />
            {challenge && (
              <CabinButton
                title={t("common.cancel")}
                onPress={() => {
                  setCode("");
                  cancel();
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
          {!!message && <CabinText accessibilityRole="alert">{message}</CabinText>}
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
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [local, setLocal] = useState("");
  const field = (id: string, label: string, value: string, set: (value: string) => void) => (
    <TextInput
      testID={id}
      value={value}
      onChangeText={set}
      accessibilityLabel={label}
      placeholder={label}
      placeholderTextColor={palette.secondary}
      secureTextEntry
      autoCapitalize="none"
      style={styles.input}
    />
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
            {!!(local || message) && <CabinText accessibilityRole="alert">{local || message}</CabinText>}
            <CabinButton
              tone="primary"
              testID="cabin-password-save"
              title={t(busy ? "cabin.working" : "cabin.passwordSave")}
              disabled={busy || !current || !next || !again}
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
}: {
  t: T;
  setup: boolean;
  busy: boolean;
  error?: string;
  submit: (pin: string) => void;
}) {
  const [entry, setEntry] = useState("");
  return (
    <SafeAreaView style={styles.background}>
      <View style={styles.pin}>
        <CabinText strong accessibilityRole="header" style={styles.title}>
          {t(setup ? "cabin.pinSet" : "cabin.pinUnlock")}
        </CabinText>
        <CabinText accessibilityLabel={t("cabin.pinLength")} style={styles.bullets}>
          {"●".repeat(entry.length) || "—"}
        </CabinText>
        {!!error && <CabinText accessibilityRole="alert">{error}</CabinText>}
        <BigNumericPad
          t={t}
          decimal={false}
          onKey={(key) => {
            if (busy || key === ".") return;
            setEntry((old) => (key === "⌫" ? old.slice(0, -1) : old.length < 6 ? old + key : old));
          }}
        />
        <CabinButton
          title={t("cabin.confirm")}
          tone="primary"
          disabled={entry.length < 4 || busy}
          onPress={() => {
            submit(entry);
            setEntry("");
          }}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  background: { flex: 1, backgroundColor: palette.background },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, padding: 16, justifyContent: "center" },
  form: { alignSelf: "center", width: "100%", maxWidth: 490, gap: 13, padding: 16 },
  title: { fontSize: 25, lineHeight: 34 },
  input: {
    minHeight: 56,
    borderWidth: 1.5,
    borderColor: palette.border,
    borderRadius: 8,
    padding: 9,
    color: palette.text,
    fontSize: 16,
    backgroundColor: palette.card,
  },
  pin: {
    flex: 1,
    maxWidth: 490,
    width: "100%",
    alignSelf: "center",
    gap: 13,
    padding: 12,
    justifyContent: "center",
  },
  bullets: { minHeight: 48, textAlign: "center", fontSize: 28, letterSpacing: 8 },
});
