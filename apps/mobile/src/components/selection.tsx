import { normalizeReg } from "@crusherdesk/shared";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { CabinButton, CabinSheet, CabinText, Icon, type IconName, palette, type T } from "./cabin.tsx";

export function SelectField({
  title,
  icon,
  onPress,
  disabled,
  testID,
  empty,
}: {
  title: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  empty?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      style={[styles.field, empty && { borderStyle: "dashed" }, disabled && { opacity: 0.6 }]}
      android_ripple={{ color: palette.brandSoft }}
    >
      <Icon name={icon} color={palette.brand} />
      <CabinText strong style={{ flex: 1 }}>
        {title}
      </CabinText>
      <Icon name="chevron-down" color={palette.secondary} size={18} />
    </Pressable>
  );
}
type Option = { id: string; title: string; hint?: string };
export function SelectionSheet({
  t,
  title,
  options,
  choose,
  close,
  placeholder,
  plate,
  add,
  current,
  addLabel,
  testID,
}: {
  t: T;
  title: string;
  options: Option[];
  choose: (id: string) => void;
  close: () => void;
  placeholder?: string;
  plate?: boolean;
  add?: (term: string) => void;
  current?: string;
  addLabel?: string;
  testID?: string;
}) {
  const [search, setSearch] = useState("");
  const compact = (text: string) => text.replace(/[\s-]/g, "").toLowerCase();
  const query = compact(search);
  const matches = options.filter((o) => !query || compact(`${o.title} ${o.hint ?? ""}`).includes(query));
  const label = placeholder ?? t("common.search");
  const canAdd =
    add &&
    (!plate ||
      (!!normalizeReg(search) && !options.some((o) => normalizeReg(o.title) === normalizeReg(search))));
  return (
    <CabinSheet
      t={t}
      title={title}
      onClose={close}
      search={
        <View style={styles.search}>
          <Icon name="search" color={palette.secondary} size={19} />
          <TextInput
            testID={testID}
            autoCapitalize={plate ? "characters" : "words"}
            maxLength={plate ? 20 : 120}
            value={search}
            onChangeText={setSearch}
            style={styles.input}
            placeholder={label}
            accessibilityLabel={label}
            placeholderTextColor={palette.secondary}
          />
          {search.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("common.close")}
              hitSlop={10}
              onPress={() => setSearch("")}
            >
              <Icon name="x" size={18} />
            </Pressable>
          )}
        </View>
      }
      footer={
        canAdd && add ? (
          <CabinButton
            ghost
            icon="plus"
            title={addLabel ?? t("web.trips.usePlate")}
            onPress={() => add(search.trim())}
          />
        ) : undefined
      }
    >
      {matches.slice(0, 60).map((o) => (
        <Pressable
          key={o.id}
          accessibilityRole="button"
          accessibilityState={{ selected: o.id === current }}
          android_ripple={{ color: palette.brandSoft }}
          onPress={() => choose(o.id)}
          style={styles.row}
        >
          {plate && (
            <CabinText strong style={styles.plate}>
              {o.title}
            </CabinText>
          )}
          <View style={{ flex: 1 }}>
            {!plate && <CabinText strong>{o.title}</CabinText>}
            {!!o.hint && <CabinText style={styles.hint}>{o.hint}</CabinText>}
          </View>
          <Icon
            name={o.id === current ? "check" : "chevron-right"}
            color={o.id === current ? palette.brand : palette.secondary}
            size={18}
          />
        </Pressable>
      ))}
      {matches.length > 60 && (
        <CabinText>{t("cabin.morePartiesSearch", { n: matches.length - 60 })}</CabinText>
      )}
      {matches.length === 0 && <CabinText style={styles.hint}>{t("web.ops.noMatches")}</CabinText>}
    </CabinSheet>
  );
}
const styles = StyleSheet.create({
  field: {
    minHeight: 56,
    borderWidth: 1,
    borderColor: "#ccc",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  search: {
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderRadius: 12,
    borderColor: palette.border,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  input: { flex: 1, minHeight: 56, fontFamily: "CabinNoto", fontSize: 16, color: palette.text },
  row: {
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: palette.border,
    paddingVertical: 8,
    gap: 10,
  },
  plate: {
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
    fontSize: 14,
    maxWidth: "60%",
  },
  hint: { color: palette.secondary, fontSize: 14 },
});
