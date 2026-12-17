import { normalizeReg } from "@crusherdesk/shared";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import {
  CabinButton,
  CabinSheet,
  CabinText,
  Icon,
  type IconName,
  palette,
  type T,
  type ToneName,
  tones,
} from "./cabin.tsx";
import { IconTile } from "./kit.tsx";

/**
 * A dropdown: a labelled box showing the current choice; tapping it opens a SelectionSheet.
 * Empty boxes have a dashed orange border so the next thing to fill stands out.
 */
export function SelectField({
  title,
  icon,
  onPress,
  disabled,
  testID,
  empty,
  label,
  tone = "brand",
  hint,
}: {
  title: string;
  icon: IconName;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  empty?: boolean;
  /** Small caption above the value (Vehicle, Supplier). */
  label?: string;
  tone?: ToneName;
  /** Grey line under the value (phone, last trip). */
  hint?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ? `${label}: ${title}` : title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      testID={testID}
      onPress={onPress}
      style={[styles.field, empty && styles.fieldEmpty, disabled && { opacity: 0.55 }]}
      android_ripple={{ color: palette.brandSoft }}
    >
      <IconTile icon={icon} tone={tone} solid={!empty} size={40} />
      <View style={{ flex: 1 }}>
        {!!label && <CabinText style={styles.caption}>{label}</CabinText>}
        <CabinText strong numberOfLines={2} style={empty ? { color: palette.brand } : undefined}>
          {title}
        </CabinText>
        {!!hint && (
          <CabinText numberOfLines={1} style={styles.hint}>
            {hint}
          </CabinText>
        )}
      </View>
      <Icon name="chevron-down" color={empty ? palette.brand : palette.secondary} size={20} />
    </Pressable>
  );
}

export type SelectOption = { id: string; title: string; hint?: string; icon?: IconName; tone?: ToneName };

/**
 * The list behind a dropdown: search on top, one row per choice, the picked one ticked and tinted.
 * With `add`, an orange "Add new" button sits at the bottom, and a search that finds nothing offers
 * to add what was typed.
 */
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
  empty,
  icon,
  searchable = true,
}: {
  t: T;
  title: string;
  options: SelectOption[];
  choose: (id: string) => void;
  close: () => void;
  placeholder?: string;
  plate?: boolean;
  /** Called with the search text. For plates, only a new valid plate can be added. */
  add?: (term: string) => void;
  current?: string;
  addLabel?: string;
  testID?: string;
  /** Shown when there is nothing at all to choose and nothing can be added (ask the office). */
  empty?: string;
  /** Icon for rows without their own. */
  icon?: IconName;
  /** A short fixed list (transaction types) needs no search box. */
  searchable?: boolean;
}) {
  const [search, setSearch] = useState("");
  const compact = (text: string) => text.replace(/[\s-]/g, "").toLowerCase();
  const query = compact(search);
  const matches = options.filter((o) => !query || compact(`${o.title} ${o.hint ?? ""}`).includes(query));
  const label = placeholder ?? t("common.search");
  const plateOk =
    !!normalizeReg(search) && !options.some((o) => normalizeReg(o.title) === normalizeReg(search));
  const canAdd = !!add && (!plate || plateOk);
  const addTitle =
    plate && plateOk
      ? t("mobile.add.plate", { plate: normalizeReg(search) ?? search.trim() })
      : search.trim() && !matches.length
        ? t("mobile.add.named", { name: search.trim() })
        : (addLabel ?? t("mobile.add.new"));
  const addButton =
    canAdd && add ? (
      <CabinButton
        tone="primary"
        icon="plus"
        height={58}
        title={addTitle}
        onPress={() => add(search.trim())}
      />
    ) : undefined;
  return (
    <CabinSheet
      t={t}
      title={title}
      onClose={close}
      search={
        searchable && (
          <View style={styles.search}>
            <Icon name="search" color={palette.brand} size={19} />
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
        )
      }
      footer={matches.length > 0 && addButton ? <View style={styles.footer}>{addButton}</View> : undefined}
    >
      {matches.slice(0, 80).map((o) => {
        const on = o.id === current;
        const [strong] = tones[o.tone ?? "brand"];
        return (
          <Pressable
            key={o.id}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            android_ripple={{ color: palette.brandSoft }}
            onPress={() => choose(o.id)}
            style={[styles.row, on && styles.rowOn]}
          >
            {plate ? (
              <View style={[styles.plate, on && { borderColor: palette.brand }]}>
                <CabinText strong style={styles.plateText}>
                  {o.title}
                </CabinText>
              </View>
            ) : (
              (o.icon ?? icon) && <IconTile icon={(o.icon ?? icon)!} tone={o.tone} size={38} solid={on} />
            )}
            <View style={{ flex: 1 }}>
              {!plate && (
                <CabinText strong numberOfLines={2} style={on ? { color: strong } : undefined}>
                  {o.title}
                </CabinText>
              )}
              {!!o.hint && <CabinText style={styles.hint}>{o.hint}</CabinText>}
            </View>
            <Icon
              name={on ? "check-circle" : "chevron-right"}
              color={on ? palette.brand : palette.secondary}
              size={20}
            />
          </Pressable>
        );
      })}
      {matches.length > 80 && (
        <CabinText style={styles.hint}>{t("cabin.morePartiesSearch", { n: matches.length - 80 })}</CabinText>
      )}
      {matches.length === 0 && (
        <View style={styles.empty}>
          <IconTile icon={search ? "search" : (icon ?? "inbox")} tone="amber" size={52} />
          <CabinText strong style={styles.emptyText}>
            {search ? t("mobile.add.notFound", { name: search.trim() }) : (empty ?? t("mobile.add.none"))}
          </CabinText>
          {addButton}
          {!addButton && !!add && plate && !!search && (
            <CabinText style={styles.hint}>{t("mobile.add.plateHint")}</CabinText>
          )}
        </View>
      )}
    </CabinSheet>
  );
}
const styles = StyleSheet.create({
  field: {
    minHeight: 64,
    borderWidth: 1.5,
    borderColor: palette.border,
    backgroundColor: palette.card,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
  },
  fieldEmpty: { borderStyle: "dashed", borderColor: palette.brand, backgroundColor: palette.brandSoft },
  caption: { fontSize: 13, color: palette.secondary },
  search: {
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 14,
    borderWidth: 1.5,
    borderRadius: 12,
    borderColor: palette.brand,
    backgroundColor: palette.brandSoft,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  input: { flex: 1, minHeight: 56, fontFamily: "CabinNoto", fontSize: 16, color: palette.text },
  row: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 8,
    gap: 12,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.card,
  },
  rowOn: { borderColor: palette.brand, borderWidth: 1.5, backgroundColor: palette.brandSoft },
  plate: {
    borderWidth: 2,
    borderColor: "#1A1A1A",
    backgroundColor: "#FFD84D",
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    maxWidth: "70%",
  },
  plateText: { fontSize: 16, letterSpacing: 0.5, color: "#1A1A1A" },
  hint: { color: palette.secondary, fontSize: 14 },
  empty: { alignItems: "center", gap: 12, paddingVertical: 24, paddingHorizontal: 8 },
  emptyText: { textAlign: "center", fontSize: 16 },
  footer: { padding: 12, borderTopWidth: 1, borderTopColor: palette.border },
});
