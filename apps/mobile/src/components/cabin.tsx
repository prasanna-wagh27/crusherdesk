import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  StyleSheet,
  type TextProps,
  View,
  type ViewProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { EngineState } from "../core/engine.ts";
import { Button, Card, Text } from "./ui/primitives.tsx";

export const palette = {
  background: "#F1F5F9",
  card: "#FFFFFF",
  border: "#CBD5E1",
  text: "#0F172A",
  secondary: "#334155",
  brand: "#CC4E00",
  green: "#166534",
  red: "#991B1B",
  amber: "#92400E",
};
export type T = (key: string, vars?: Record<string, string | number>) => string;
type Tone = "primary" | "secondary" | "success" | "danger" | "warning";

export function CabinText({ strong, style, ...props }: TextProps & { strong?: boolean }) {
  return <Text {...props} style={[styles.text, strong && styles.bold, style]} />;
}
export function CabinButton({
  title,
  hint,
  onPress,
  disabled,
  tone = "secondary",
  selected,
  style,
  label,
  height = 56,
  lines = 1,
  testID,
}: {
  title: string;
  hint?: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: Tone;
  selected?: boolean;
  style?: ViewProps["style"];
  label?: string;
  height?: number;
  lines?: number;
  testID?: string;
}) {
  const colored = Boolean((selected || tone !== "secondary") && !disabled);
  return (
    <Button
      testID={testID}
      variant={selected ? "primary" : tone}
      accessibilityLabel={label}
      accessibilityState={{ disabled, selected }}
      onPress={onPress}
      disabled={disabled}
      style={[{ minHeight: height }, style]}
    >
      <CabinText strong numberOfLines={lines} className={colored ? "text-center text-white" : "text-center"}>
        {title}
      </CabinText>
      {!!hint && (
        <CabinText numberOfLines={1} className={colored ? "text-white" : "text-secondary"}>
          {hint}
        </CabinText>
      )}
    </Button>
  );
}

export function CabinCard(props: ViewProps) {
  return <Card {...props} />;
}

export function ChipRow({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.chipRow}
      contentContainerStyle={styles.chips}
    >
      {children}
    </ScrollView>
  );
}

const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];
export function BigNumericPad({
  onKey,
  decimal,
  t,
}: {
  onKey: (key: string) => void;
  decimal: boolean;
  t: T;
}) {
  return (
    <View style={styles.keypad}>
      {[0, 3, 6, 9].map((first) => (
        <View key={first} style={styles.keyRow}>
          {keys.slice(first, first + 3).map((key) => (
            <Button
              key={key}
              testID={`cabin-key-${key}`}
              className="h-14 flex-1 px-0 active:bg-border"
              accessibilityLabel={key === "⌫" ? t("cabin.backspace") : key === "." ? t("cabin.decimal") : key}
              accessibilityState={{ disabled: key === "." && !decimal }}
              disabled={key === "." && !decimal}
              onPress={() => onKey(key)}
            >
              <CabinText strong style={styles.digit}>
                {key}
              </CabinText>
            </Button>
          ))}
        </View>
      ))}
    </View>
  );
}

export function StatusPill({
  title,
  tone,
  onPress,
  testID,
}: {
  title: string;
  tone: Tone;
  onPress: () => void;
  testID: string;
}) {
  return (
    <CabinButton
      testID={testID}
      title={title}
      tone={tone}
      onPress={onPress}
      lines={2}
      style={[styles.pill, { flex: tone === "warning" ? 1.4 : 1 }]}
    />
  );
}

export function ScreenShell({
  t,
  printOnline,
  state,
  onPrinter,
  onSupport,
  place,
  children,
}: {
  t: T;
  printOnline: boolean;
  state: EngineState;
  onPrinter: () => void;
  onSupport: () => void;
  /** Active company and plant; `onSwitch` only when the login has 2+ plants. */
  place?: { company: string; plant: string; onSwitch?: () => void };
  children: ReactNode;
}) {
  const where = place ? [place.company, place.plant].filter(Boolean).join(" · ") : "";
  return (
    <SafeAreaView style={styles.shell}>
      {!!where &&
        (place?.onSwitch ? (
          <CabinButton
            testID="cabin-plant-switch"
            title={`${where}  ▾`}
            label={t("cabin.choosePlant")}
            onPress={place.onSwitch}
            style={styles.place}
          />
        ) : (
          <CabinText testID="cabin-place" strong numberOfLines={1} style={styles.placeText}>
            {where}
          </CabinText>
        ))}
      <View style={styles.indicators}>
        <StatusPill
          testID="cabin-printer-status"
          title={t(printOnline ? "cabin.printerConnected" : "cabin.printerDisconnected")}
          tone={printOnline ? "success" : "danger"}
          onPress={onPrinter}
        />
        <StatusPill
          testID="cabin-sync-status"
          title={
            state.online && state.pending === 0
              ? t("cabin.synced")
              : t("cabin.waiting", { count: state.pending })
          }
          tone={state.online && state.pending === 0 ? "success" : "warning"}
          onPress={onSupport}
        />
      </View>
      {/* SDK 54 is edge-to-edge: the window no longer shrinks for the keyboard, so long forms move up here. */}
      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        {children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function CabinSheet({
  title,
  t,
  onClose,
  children,
}: {
  title: string;
  t: T;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={styles.overlay}>
        <KeyboardAvoidingView behavior="padding" style={styles.lift}>
          <View style={styles.sheet} accessibilityViewIsModal>
            <View style={styles.sheetHead}>
              <CabinText strong accessibilityRole="header" style={styles.heading}>
                {title}
              </CabinText>
              <CabinButton title="×" label={t("common.close")} onPress={onClose} style={styles.close} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
              {children}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}
const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: palette.background },
  flex: { flex: 1 },
  text: { fontFamily: "CabinNoto", fontSize: 16, fontVariant: ["tabular-nums"], includeFontPadding: false },
  bold: { fontFamily: "CabinNotoBold" },
  chipRow: { flexGrow: 0, flexShrink: 0, minHeight: 56 },
  chips: { alignItems: "center", gap: 5, paddingHorizontal: 2 },
  keypad: { flexShrink: 0, gap: 3 },
  keyRow: { flexDirection: "row", gap: 4 },
  digit: { fontSize: 24, lineHeight: 32 },
  pill: { borderRadius: 10, paddingHorizontal: 3 },
  indicators: { flexDirection: "row", height: 56, paddingHorizontal: 6, gap: 5 },
  place: { marginHorizontal: 6, marginTop: 4, borderRadius: 10 },
  placeText: { paddingHorizontal: 12, paddingTop: 8, paddingBottom: 2 },
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "#00000088" },
  lift: { flex: 1, justifyContent: "flex-end" },
  sheet: {
    maxHeight: "92%",
    backgroundColor: palette.card,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: palette.border,
  },
  sheetHead: {
    minHeight: 64,
    paddingHorizontal: 13,
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    justifyContent: "space-between",
  },
  heading: { flex: 1, fontSize: 20 },
  close: { width: 56 },
  sheetBody: { padding: 12, gap: 8 },
});
